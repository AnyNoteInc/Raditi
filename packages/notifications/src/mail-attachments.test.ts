import { randomUUID } from 'node:crypto'

import { agentMailLimits, attachmentKey, chatFileKey, turnInboxPath } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { deliverNotification } from './deliver.ts'
import { prepareMailAttachments, type MailFileDeps } from './mail-attachments.ts'

const taskId = randomUUID()
const workspaceId = randomUUID()
const attachmentId = randomUUID()
const fileId = randomUUID()
const name = 'Смета.csv'
const scope = { taskId, workspaceId, turn: 2, inboxPaths: [turnInboxPath(attachmentId, name)!] }
const letter = {
  to: 'owner@example.org',
  subject: 'Документы',
  body: 'Файлы во вложении.',
  chatUrl: `https://example.org/chats/${taskId}`,
  settingsUrl: 'https://example.org/settings',
}
const uploaded = { attachmentId }
const generated = { file: 'Итоги.pdf' }
const csv = Buffer.from('Итого,2500')
const pdf = Buffer.from('%PDF-1.7\n%binary\0\n%%EOF')
const refuses = (text: string) =>
  text.includes('private-value') ? ('client_value' as const) : null

function fixture() {
  const objects = new Map([
    [attachmentKey(workspaceId, attachmentId), csv],
    [chatFileKey(taskId, fileId), pdf],
  ])
  const get = vi.fn(async (_bucket: string, key: string) => {
    const bytes = objects.get(key)
    if (!bytes) return null
    return (async function* () {
      yield bytes.subarray(0, 2)
      yield bytes.subarray(2)
    })()
  })
  const row = {
    id: attachmentId,
    fileName: name,
    workspaceId,
    s3Key: attachmentKey(workspaceId, attachmentId),
    sizeBytes: csv.length,
    contentType: 'text/csv',
  }
  const event = { payload: { v: 1, name: generated.file, fileId, sizeBytes: pdf.length } }
  const taskTurn = { findFirst: vi.fn().mockResolvedValue({ id: randomUUID() }) }
  const taskEvent = { findMany: vi.fn().mockResolvedValue([event]) }
  const attachment = { findFirst: vi.fn().mockResolvedValue(row) }
  const db = { taskTurn, taskEvent, attachment } as unknown as MailFileDeps['db']
  const sendMail = vi.fn().mockResolvedValue(undefined)
  const deps = { db, storage: { get }, mailer: { sendMail } }
  const deliver = (attachments: unknown) =>
    deliverNotification({ type: 'agent.letter', payload: { ...letter, attachments } }, deps)
  return { deps, taskTurn, taskEvent, attachment, row, event, get, objects, deliver, sendMail }
}

describe('the checked files of a letter', () => {
  it('resolves only a bound upload that was available to the turn', async () => {
    const { deps, attachment, row, get } = fixture()
    const prepare = () => prepareMailAttachments(deps, scope, [uploaded], refuses)
    expect(
      await prepareMailAttachments(deps, { ...scope, inboxPaths: [] }, [uploaded], refuses),
    ).toBe('attachment')
    for (const other of [
      null,
      { ...row, workspaceId: randomUUID() },
      { ...row, s3Key: 'other' },
      { ...row, contentType: 'image/jpeg' },
    ]) {
      attachment.findFirst.mockResolvedValueOnce(other)
      expect(await prepare()).toBe('attachment')
    }
    expect(attachment.findFirst).toHaveBeenCalledWith({
      where: { taskId, id: attachmentId, status: 'bound' },
    })
    expect(get).not.toHaveBeenCalled()
  })

  it('rejects an ambiguous previous file and keeps the lookup in earlier completed turns', async () => {
    const { taskEvent, event, deps, get } = fixture()
    taskEvent.findMany.mockResolvedValue([event, event])
    expect(
      await prepareMailAttachments(deps, scope, [{ previousFile: generated.file }], refuses),
    ).toBe('attachment')
    expect(taskEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          taskId,
          clientVisible: true,
          type: 'feed.file',
          turn: {
            taskId,
            turnNo: { lt: 2 },
            status: 'completed',
            undoneAt: null,
            rejectedAt: null,
          },
        }),
      }),
    )
    expect(get).not.toHaveBeenCalled()
  })

  it('refuses the combined size before fetching the file that crosses the limit', async () => {
    const { deps, event, get } = fixture()
    event.payload.sizeBytes = agentMailLimits.attachmentBytes
    expect(await prepareMailAttachments(deps, scope, [uploaded, generated], refuses)).toBe(
      'attachment_size',
    )
    expect(get).toHaveBeenCalledOnce()
  })

  it('stops on a missing, oversized, truncated or mislabeled object', async () => {
    const { deps, objects } = fixture()
    const key = chatFileKey(taskId, fileId)
    objects.delete(key)
    const prepare = () => prepareMailAttachments(deps, scope, [generated], refuses)
    expect(await prepare()).toBe('attachment')
    for (const invalid of [Buffer.concat([pdf, pdf]), pdf.subarray(1), Buffer.alloc(pdf.length)]) {
      objects.set(key, invalid)
      expect(await prepare()).toBe('attachment')
    }
  })

  it('checks the whole text, binary bytes and names for secrets', async () => {
    const { deps, event, objects, row } = fixture()
    const prepare = () => prepareMailAttachments(deps, scope, [uploaded, generated], refuses)
    for (const text of ['private-value', 'sk-rdt-' + 'a'.repeat(33), 'Пароль: Qwerty123']) {
      const bytes = Buffer.from(text)
      row.sizeBytes = bytes.length
      objects.set(row.s3Key, bytes)
      expect(await prepare()).toBe('secret')
    }
    row.sizeBytes = csv.length
    objects.set(row.s3Key, csv)
    const bytes = Buffer.concat([pdf, Buffer.from('private-value')])
    event.payload.sizeBytes = bytes.length
    objects.set(chatFileKey(taskId, fileId), bytes)
    expect(await prepare()).toBe('secret')
    event.payload.name = 'mcp_' + 'a'.repeat(34) + '.pdf'
    objects.delete(chatFileKey(taskId, fileId))
    expect(await prepareMailAttachments(deps, scope, [{ file: event.payload.name }], refuses)).toBe(
      'secret',
    )
  })

  it('rejects invalid text beyond the signature prefix', async () => {
    const { deps, objects, row } = fixture()
    const bytes = Buffer.concat([Buffer.alloc(5000, 65), Buffer.of(0xff)])
    row.sizeBytes = bytes.length
    objects.set(row.s3Key, bytes)
    expect(await prepareMailAttachments(deps, scope, [uploaded], refuses)).toBe('attachment')
  })

  it('does not prepare a cancelled or rejected pass, including uploads', async () => {
    const { deps, taskTurn, get } = fixture()
    taskTurn.findFirst.mockResolvedValue(null)
    expect(await prepareMailAttachments(deps, scope, [uploaded], refuses)).toBe('failed')
    expect(get).not.toHaveBeenCalled()
  })

  it('does not send any part of a job if the last file changed, then retries the original bytes', async () => {
    const { deps, objects, deliver, sendMail } = fixture()
    const refs = await prepareMailAttachments(deps, scope, [generated, uploaded], refuses)
    expect(refs).toMatchObject({ files: [{ source: { fileId } }, { source: { attachmentId } }] })
    objects.set(attachmentKey(workspaceId, attachmentId), Buffer.alloc(csv.length, 65))
    await expect(deliver(refs)).rejects.toThrow('missing or changed')
    expect(sendMail).not.toHaveBeenCalled()
    objects.set(attachmentKey(workspaceId, attachmentId), csv)
    await deliver(refs)
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      kind: 'agent-letter',
      to: letter.to,
      data: {
        subject: letter.subject,
        body: letter.body,
        chatUrl: letter.chatUrl,
        settingsUrl: letter.settingsUrl,
      },
      attachments: [
        { filename: generated.file, contentType: 'application/pdf', content: pdf },
        { filename: name, contentType: 'text/csv', content: csv },
      ],
    })
  })

  it('requires the verified author and the same upload when delivering', async () => {
    const { deps, deliver, taskTurn, attachment, sendMail } = fixture()
    const refs = await prepareMailAttachments(deps, scope, [uploaded], refuses)
    taskTurn.findFirst.mockResolvedValueOnce(null)
    await expect(deliver(refs)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(taskTurn.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          task: expect.objectContaining({
            workspaceId,
            deletedAt: null,
            status: { not: 'cancelled' },
            createdBy: { email: letter.to, emailVerified: true },
          }),
        }),
      }),
    )
    attachment.findFirst.mockResolvedValueOnce(null)
    await expect(deliver(refs)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(sendMail).not.toHaveBeenCalled()
  })

  it('does not accept a raw object key or silently strip malformed attachments from the job', async () => {
    const { deliver, sendMail, get } = fixture()
    await expect(deliver({ ...scope, files: [{ key: 'other' }] })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    expect(sendMail).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })
})
