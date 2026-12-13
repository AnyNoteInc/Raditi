import {
  mailDailyLimit,
  mailEmailUnverified,
  mailNoRecipient,
  mailTurnLimit,
  type MailReservationPayload,
} from '@repo/domain'
import { describe, expect, it } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import {
  MAIL_ARGUMENTS_INVALID,
  MAIL_SEND_FAILED,
  McpMailService,
  type McpMailStore,
} from './mail-service.ts'

const scope: McpTurnAccess = {
  keyId: '01960000-0000-7000-8000-000000000001',
  taskId: '01960000-0000-7000-8000-000000000002',
  workspaceId: '01960000-0000-7000-8000-000000000003',
  sessionId: 'synthetic',
  turn: 4,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
  builtinMcp: ['mail'],
}
const letter = {
  subject: 'Сводка за неделю',
  body: '# Итоги\n\n- заказов: 12\n- **выручка** растёт',
}

function service(store: Partial<McpMailStore> = {}) {
  const reserved: {
    workspaceId: string
    taskId: string
    turnNo: number
    letter: MailReservationPayload
  }[] = []
  const mail = new McpMailService({
    store: {
      enabled: async () => true,
      reserve: async (input) => {
        reserved.push(input)
        return { reservationId: 'r-1' }
      },
      ...store,
    },
  })
  return { mail, reserved }
}

describe('McpMailService.send (plan 107, Пч2, Пч3)', () => {
  it('keeps the requested files in order without accepting data, URLs or paths', async () => {
    const { mail, reserved } = service()
    const attachments = [{ file: 'Отчёт.docx' }, { attachmentId: scope.taskId }]
    expect(await mail.send(scope, { ...letter, attachments })).toMatchObject({ ok: true })
    expect(reserved[0]?.letter).toEqual({ ...letter, attachments })
    for (const extra of [
      { content: 'data' },
      { url: 'https://example.org/1.pdf' },
      { file: '/a.csv' },
    ]) {
      expect(await mail.send(scope, { ...letter, attachments: [extra] })).toEqual(
        MAIL_ARGUMENTS_INVALID,
      )
    }
    expect(reserved).toHaveLength(1)
  })

  it('reserves the letter of the turn and says it leaves after the answer', async () => {
    const { mail, reserved } = service()
    const answer = await mail.send(scope, { subject: '  Сводка за неделю ', body: letter.body })
    expect(answer).toMatchObject({ ok: true, reservationId: 'r-1', status: 'queued' })
    expect(reserved).toEqual([
      { workspaceId: scope.workspaceId, taskId: scope.taskId, turnNo: 4, letter },
    ])
    // Never an address in the answer.
    expect(JSON.stringify(answer)).not.toContain('@')
  })

  it.each([
    ['MAIL_NO_RECIPIENT', mailNoRecipient],
    ['MAIL_EMAIL_UNVERIFIED', mailEmailUnverified],
    ['MAIL_TURN_LIMIT', mailTurnLimit],
    ['MAIL_DAILY_LIMIT', mailDailyLimit],
  ])('answers the refusal %s as ok: false with its code', async (code, refusal) => {
    const { mail } = service({
      reserve: async () => {
        throw refusal()
      },
    })
    const answer = await mail.send(scope, letter)
    expect(answer).toEqual({ ok: false, code, message: refusal().message })
  })

  it('refuses with MAIL_OFF when the switch was turned off mid-turn, reserving nothing', async () => {
    const { mail, reserved } = service({ enabled: async () => false })
    expect(await mail.send(scope, letter)).toMatchObject({ ok: false, code: 'MAIL_OFF' })
    expect(reserved).toEqual([])
  })

  it('refuses wrong arguments without reaching the store', async () => {
    const { mail, reserved } = service()
    for (const args of [
      { ...letter, to: 'someone@example.com' },
      { subject: 'Строка\r\nBcc: x@example.com', body: 'Текст' },
      { subject: 'Тема', body: '' },
      { subject: 'x'.repeat(201), body: 'Текст' },
      undefined,
    ])
      expect(await mail.send(scope, args)).toEqual(MAIL_ARGUMENTS_INVALID)
    expect(reserved).toEqual([])
  })

  it('answers an unexpected failure with a generic code, never its details', async () => {
    const { mail } = service({
      reserve: async () => {
        throw new Error('connection to postgres://user:secret@db failed for client@example.com')
      },
    })
    const answer = await mail.send(scope, letter)
    expect(answer).toEqual(MAIL_SEND_FAILED)
    expect(JSON.stringify(answer)).not.toContain('secret')
  })
})
