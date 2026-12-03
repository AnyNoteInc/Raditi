import { describe, expect, it, vi } from 'vitest'

import { ChatDiagram } from './chat-diagram.ts'

// A diagram of an answer in the chat by the old job `chat.diagram` (docs/plan/91-chat-diagrams.md,
// Д3–Д5), drawn through DiagramRenders (docs/plan/113-document-diagrams.md, СД3).

const taskId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'
const message =
  'Вот так:\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n```plantuml\nAlice -> Bob\n```'

function dbWith(text: string | null) {
  return {
    taskEvent: {
      findFirst: vi.fn(async () =>
        text === null
          ? null
          : { type: 'feed.result', payload: { message: text }, task: { workspaceId } },
      ),
    },
  }
}

describe('a diagram of the chat drawn by core', () => {
  it('hands the diagram at its place in the answer, by its engine, to DiagramRenders', async () => {
    const db = dbWith(message)
    const renders = { keep: vi.fn(async () => 'drawn' as const) }
    await new ChatDiagram({ db: db as never, renders }).run({ taskId, row: '42', index: 1 })
    expect(renders.keep).toHaveBeenCalledWith({
      workspaceId,
      source: 'Alice -> Bob',
      engine: 'plantuml',
    })
    expect(db.taskEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 42n, taskId, clientVisible: true }),
      }),
    )
  })

  it('does nothing for a row gone or a place with no diagram', async () => {
    const renders = { keep: vi.fn(async () => 'drawn' as const) }
    const job = { taskId, row: '42', index: 0 }
    await new ChatDiagram({ db: dbWith(null) as never, renders }).run(job)
    await new ChatDiagram({ db: dbWith(message) as never, renders }).run({ ...job, index: 2 })
    expect(renders.keep).not.toHaveBeenCalled()
  })

  it('lets a draw that failed fail the job', async () => {
    const renders = { keep: vi.fn(async () => Promise.reject(new Error('RENDER_BUSY'))) }
    await expect(
      new ChatDiagram({ db: dbWith(message) as never, renders }).run({
        taskId,
        row: '42',
        index: 0,
      }),
    ).rejects.toThrow('RENDER_BUSY')
  })
})
