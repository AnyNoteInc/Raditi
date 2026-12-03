import { describe, expect, it, vi } from 'vitest'

import { diagramDrawJobSchema } from '@repo/domain'

import { chatDiagramSource, readChatDiagram } from './chat-diagrams.ts'
import { DIAGRAM_RETRY_MS, diagramKey } from './diagram-renders.ts'

// A diagram of the chat asked again after its window (docs/plan/91-chat-diagrams.md, Д5): a job
// that drew nothing must not leave the diagram undrawn for good. The job carries the text the server
// read (docs/plan/113-document-diagrams.md, СД3).

const taskId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'
const userId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a62'

const MERMAID = '```mermaid\nflowchart LR\n  A --> B\n```'

function fakeDb(row: { type?: string; payload: unknown } = { payload: { message: MERMAID } }) {
  return {
    taskEvent: {
      findFirst: vi.fn(async () => ({
        type: row.type ?? 'feed.result',
        payload: row.payload,
        task: { workspaceId },
      })),
    },
    chatDiagramRender: { findUnique: vi.fn(async () => null) },
    outboxEvent: { createMany: vi.fn(async () => ({ count: 1 })) },
  }
}

type Written = { data: { type: string; payload: unknown; dedupeKey: string }[] }
const writtenOf = (db: ReturnType<typeof fakeDb>) =>
  db.outboxEvent.createMany.mock.calls.map((call) => (call as unknown as [Written])[0].data[0]!)

describe('a diagram of the chat not drawn yet', () => {
  it('is asked once within a window and again after it, as diagram.draw with its text', async () => {
    const db = fakeDb()
    const input = { taskId, row: '42', index: 0, userId }
    const at = new Date('2026-11-25T12:00:10.000Z')
    for (const now of [
      at,
      new Date(at.getTime() + 30_000),
      new Date(at.getTime() + DIAGRAM_RETRY_MS),
    ])
      expect(await readChatDiagram(db as never, { ...input, now })).toEqual({ state: 'drawing' })
    // The reader's access is part of the one query of the row.
    expect(db.taskEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          task: expect.objectContaining({ workspace: { members: { some: { userId } } } }),
        }),
      }),
    )
    const [first, second, third] = writtenOf(db).map((row) => row.dedupeKey)
    expect(first).toBe(second)
    expect(third).not.toBe(first)
    const key = diagramKey('mermaid', 'flowchart LR\n  A --> B')
    expect(first).toMatch(new RegExp(`^diagram\\.draw:${workspaceId}:${key}:\\d+$`))
    const [job] = writtenOf(db)
    expect(job!.type).toBe('diagram.draw')
    expect(diagramDrawJobSchema.parse(job!.payload)).toEqual({
      workspaceId,
      engine: 'mermaid',
      source: 'flowchart LR\n  A --> B',
    })
  })

  it('is NOT_FOUND for a chat the reader may not open, and asks nothing', async () => {
    const db = fakeDb()
    db.taskEvent.findFirst.mockResolvedValueOnce(null as never)
    await expect(
      readChatDiagram(db as never, { taskId, row: '42', index: 0, userId }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(db.outboxEvent.createMany).not.toHaveBeenCalled()
  })

  it('shows a kept picture and asks nothing', async () => {
    const db = fakeDb()
    db.chatDiagramRender.findUnique.mockResolvedValueOnce({
      ok: true,
      svg: '<svg/>',
      width: 10,
      height: 20,
      errorLine: null,
    } as never)
    expect(await readChatDiagram(db as never, { taskId, row: '42', index: 0, userId })).toEqual({
      state: 'drawn',
      svg: '<svg/>',
      width: 10,
      height: 20,
    })
    expect(db.outboxEvent.createMany).not.toHaveBeenCalled()
  })
})

// docs/plan/113-document-diagrams.md, СД13: a question of the agent keeps its words as `intro`.
describe('the words of a row of the feed', () => {
  const job = { taskId, row: '42', index: 0 }

  it('reads the intro of a question of the agent', async () => {
    const db = fakeDb({
      type: 'feed.question',
      payload: {
        v: 1,
        kind: 'agent',
        turn: 1,
        intro: `Схема:\n\n${MERMAID}`,
        questions: [{ text: 'Так?', options: [] }],
      },
    })
    expect(await chatDiagramSource(db as never, job)).toEqual({
      workspaceId,
      engine: 'mermaid',
      source: 'flowchart LR\n  A --> B',
      key: diagramKey('mermaid', 'flowchart LR\n  A --> B'),
    })
  })

  it('reads the message of a question about the browser and of a result, never the other field', async () => {
    const browser = fakeDb({
      type: 'feed.question',
      payload: { v: 1, kind: 'browser', turn: 1, reason: 'login', message: MERMAID },
    })
    expect(await chatDiagramSource(browser as never, job)).toMatchObject({ engine: 'mermaid' })
    const agentMessage = fakeDb({
      type: 'feed.question',
      payload: { kind: 'agent', intro: 'Без схемы', message: MERMAID },
    })
    expect(await chatDiagramSource(agentMessage as never, job)).toBeNull()
    const resultIntro = fakeDb({ type: 'feed.result', payload: { intro: MERMAID } })
    expect(await chatDiagramSource(resultIntro as never, job)).toBeNull()
    const ceiling = fakeDb({ type: 'feed.question', payload: { kind: 'ceiling', turn: 1 } })
    expect(await chatDiagramSource(ceiling as never, job)).toBeNull()
  })
})
