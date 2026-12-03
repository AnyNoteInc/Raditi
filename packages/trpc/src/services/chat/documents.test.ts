import { diagramKey, type PrismaClient } from '@repo/db'
import { documentViewLimits } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import type { ChatContext } from './context.ts'
import { issuePageView, readChatImage, readDocumentDiagram, readDocumentText } from './documents.ts'
import { pageKeys, readPageView } from './page-tokens.ts'

const userId = 'user-1'
const taskId = '0199a3f2-0000-7000-8000-0000000000b1'
const fileId = '0199a3f2-0000-8000-8000-0000000000f1'
const workspaceId = '0199a3f2-0000-7000-8000-0000000000a1'

function setup(name: string, body: Uint8Array, task = true) {
  const db = {
    task: { findFirst: vi.fn(async () => (task ? { id: taskId, workspaceId } : null)) },
    taskEvent: {
      findFirst: vi.fn(async () => ({
        payload: { v: 1, fileId, name, sizeBytes: body.byteLength },
      })),
    },
  } as unknown as Pick<PrismaClient, 'task' | 'taskEvent'>
  const storage = {
    get: vi.fn(async () =>
      (async function* () {
        yield body
      })(),
    ),
  }
  return { db, storage }
}

const keys = pageKeys('a-secret-of-the-pages-that-is-long-enough')
const chat = {
  pageViews: { origin: 'https://pages.example', appUrl: 'https://app.example', keys },
} as unknown as ChatContext

describe('issuePageView (docs/plan/67, Д3)', () => {
  it('signs five minutes of a page of the chat for the user', async () => {
    const { db } = setup('Отчёт.html', new Uint8Array(1))
    const { url, expiresAt } = await issuePageView(db, chat, { userId, taskId, fileId }, 1000)
    expect(url).toMatch(/^https:\/\/pages\.example\/v\/[\w-]+\.[\w-]+$/)
    expect(expiresAt).toBe(new Date(1000 + 300_000).toISOString())
    expect(readPageView(keys.view, url.split('/v/')[1]!, 1000)).toEqual({
      taskId,
      fileId,
      userId,
      expiresAt: 301_000,
    })
  })

  it('refuses a file that is no page, a chat of someone else and pages that are off', async () => {
    await expect(
      issuePageView(setup('a.md', new Uint8Array(1)).db, chat, { userId, taskId, fileId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      issuePageView(setup('a.html', new Uint8Array(1), false).db, chat, { userId, taskId, fileId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      issuePageView(
        setup('a.html', new Uint8Array(1)).db,
        { ...chat, pageViews: null },
        {
          userId,
          taskId,
          fileId,
        },
      ),
    ).rejects.toMatchObject({ code: 'PAGES_UNAVAILABLE' })
  })
})

describe('readDocumentText (docs/plan/67, Д5)', () => {
  it('reads the text of a Markdown document and tells bytes that are not UTF-8', async () => {
    const ok = setup('Статья.md', new TextEncoder().encode('# Статья'))
    await expect(readDocumentText(ok.db, ok.storage, { userId, taskId, fileId })).resolves.toEqual({
      readable: true,
      text: '# Статья',
      truncated: false,
    })
    const bad = setup('Статья.md', Uint8Array.from([0xcf, 0xf0]))
    await expect(
      readDocumentText(bad.db, bad.storage, { userId, taskId, fileId }),
    ).resolves.toEqual({
      readable: false,
    })
    const page = setup('a.html', new Uint8Array(1))
    await expect(
      readDocumentText(page.db, page.storage, { userId, taskId, fileId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('readChatImage (docs/plan/67, Д5)', () => {
  it('serves a picture by its bytes and never an SVG named as a picture', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
    const ok = setup('схема.png', png)
    const image = await readChatImage(ok.db, ok.storage, { userId, taskId, fileId })
    expect(image?.type).toBe('image/png')
    expect(Array.from(image!.bytes)).toEqual(Array.from(png))
    const svg = setup('схема.png', new TextEncoder().encode('<svg onload="alert(1)"/>'))
    await expect(readChatImage(svg.db, svg.storage, { userId, taskId, fileId })).resolves.toBeNull()
    const named = setup('схема.svg', png)
    await expect(
      readChatImage(named.db, named.storage, { userId, taskId, fileId }),
    ).resolves.toBeNull()
  })
})

describe('readDocumentDiagram (docs/plan/113, СД1, СД6)', () => {
  const flow = 'flowchart LR\n  A --> B'
  const text = `# Схема\n\n\`\`\`mermaid\n${flow}\n\`\`\`\n\n\`\`\`plantuml\nAlice -> Bob\n\`\`\`\n`
  const now = new Date('2026-12-03T10:00:00Z')

  function withCache(name: string, body: string | Uint8Array, kept: unknown = null, task = true) {
    const { db, storage } = setup(
      name,
      typeof body === 'string' ? new TextEncoder().encode(body) : body,
      task,
    )
    const cache = {
      chatDiagramRender: { findUnique: vi.fn(async () => kept) },
      outboxEvent: { createMany: vi.fn(async () => ({ count: 1 })) },
    }
    return { db: Object.assign(db, cache) as never, storage, cache }
  }

  it('asks core to draw the text it read itself, in the chat’s workspace, and shows a kept picture', async () => {
    const drawing = withCache('схема.md', text)
    await expect(
      readDocumentDiagram(drawing.db, drawing.storage, { userId, taskId, fileId, index: 1, now }),
    ).resolves.toEqual({ state: 'drawing' })
    expect(drawing.cache.chatDiagramRender.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_sourceSha256: {
          workspaceId,
          sourceSha256: diagramKey('plantuml', 'Alice -> Bob'),
        },
      },
    })
    const [written] = drawing.cache.outboxEvent.createMany.mock.calls[0] as unknown as [
      { data: { type: string; payload: unknown }[] },
    ]
    expect(written.data[0]).toMatchObject({
      type: 'diagram.draw',
      payload: { workspaceId, engine: 'plantuml', source: 'Alice -> Bob' },
    })

    const drawn = withCache('схема.md', text, {
      ok: true,
      svg: '<svg/>',
      width: 40,
      height: 30,
      errorLine: null,
    })
    await expect(
      readDocumentDiagram(drawn.db, drawn.storage, { userId, taskId, fileId, index: 0, now }),
    ).resolves.toEqual({ state: 'drawn', svg: '<svg/>', width: 40, height: 30 })
    expect(drawn.cache.outboxEvent.createMany).not.toHaveBeenCalled()
  })

  it('answers NOT_FOUND for someone else’s chat, a file that is no Markdown, a place with no diagram', async () => {
    for (const [name, index, task] of [
      ['схема.md', 0, false],
      ['схема.html', 0, true],
      ['схема.md', 2, true],
    ] as const) {
      const { db, storage, cache } = withCache(name, text, null, task)
      await expect(
        readDocumentDiagram(db, storage, { userId, taskId, fileId, index, now }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(cache.outboxEvent.createMany).not.toHaveBeenCalled()
    }
    const binary = withCache('схема.md', Uint8Array.from([0xcf, 0xf0]))
    await expect(
      readDocumentDiagram(binary.db, binary.storage, { userId, taskId, fileId, index: 0, now }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('draws no diagram a text shown in part cuts off, and does draw one closed before the cut', async () => {
    const filler = 'а'.repeat(documentViewLimits.markdownBytes)
    const cut = withCache(
      'схема.md',
      `\`\`\`mermaid\n${flow}\n\`\`\`\n\n\`\`\`mermaid\n${filler}\n\`\`\`\n`,
    )
    await expect(
      readDocumentDiagram(cut.db, cut.storage, { userId, taskId, fileId, index: 1, now }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      readDocumentDiagram(cut.db, cut.storage, { userId, taskId, fileId, index: 0, now }),
    ).resolves.toEqual({ state: 'drawing' })
  })
})
