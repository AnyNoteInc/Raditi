import { DomainError, type ChatDiagramJob } from '@repo/domain'
import { messageDiagrams, type DiagramEngine, type DiagramView } from '@repo/domain/artifacts'

import { accessibleTasks } from './chat-access.ts'
import {
  diagramKey,
  diagramRenderOf,
  enqueueDiagramDraw,
  keptDiagramView,
} from './diagram-renders.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import type { OutboxWriter } from './outbox.ts'

// The pictures of the diagrams in the answers of the chat (docs/plan/91-chat-diagrams.md, Д3–Д5):
// kept by the SHA-256 of the engine and the normalised text within the workspace, in the cache all
// diagrams share (`diagram-renders.ts`; docs/plan/113-document-diagrams.md, СД2). The cabinet names a
// row of the feed and the place of a diagram in it — never the text: the server reads the text of
// the answer itself, so the cabinet is no open renderer.

/** The rows of the feed that hold the agent's answer. */
const ANSWER_ROWS = ['feed.result', 'feed.question']

/**
 * The agent's words of a row of the feed (СД13): a question of the agent keeps its whole
 * `client_message` as `intro`; a result and a question about the browser keep theirs as `message`.
 */
function answerTextOf(type: string, payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null
  const { kind, intro, message } = payload as { kind?: unknown; intro?: unknown; message?: unknown }
  const text = type === 'feed.question' && kind === 'agent' ? intro : message
  return typeof text === 'string' ? text : null
}

/** A diagram of an answer: its text, its engine, the workspace of its page and its key. */
export interface ChatDiagramSource {
  workspaceId: string
  engine: DiagramEngine
  source: string
  /** `diagramKey` of the text, computed once. */
  key: string
}

/**
 * The diagram at `index` of a row of the chat; null — none. With `userId`, only of a chat that
 * reader may open, in the same query.
 */
export async function chatDiagramSource(
  db: Pick<PrismaClient, 'taskEvent'>,
  job: ChatDiagramJob,
  userId?: string,
): Promise<ChatDiagramSource | null> {
  const row = await db.taskEvent.findFirst({
    where: {
      id: BigInt(job.row),
      taskId: job.taskId,
      clientVisible: true,
      type: { in: ANSWER_ROWS },
      task: userId === undefined ? { deletedAt: null } : accessibleTasks(userId),
    },
    select: { type: true, payload: true, task: { select: { workspaceId: true } } },
  })
  const text = row ? answerTextOf(row.type, row.payload) : null
  if (!row || text === null) return null
  const diagram = messageDiagrams(text)[job.index]
  if (!diagram || diagram.source.trim() === '') return null
  return {
    workspaceId: row.task.workspaceId,
    ...diagram,
    key: diagramKey(diagram.engine, diagram.source),
  }
}

/** What the chat shows of a diagram: for people only the line of an error. */
export type ChatDiagramView = DiagramView

/**
 * The picture of a diagram of an answer for a reader of the chat: kept — shown; none yet — core is
 * asked to draw its text (`diagram.draw`, СД3), and the chat asks again. A chat the reader may not
 * open, a row that is no answer or a place with no diagram is NOT_FOUND alike.
 */
export async function readChatDiagram(
  db: Pick<PrismaClient, 'taskEvent' | 'chatDiagramRender'> & OutboxWriter,
  input: ChatDiagramJob & { userId: string; now?: Date },
): Promise<ChatDiagramView> {
  const { userId, now = new Date(), ...job } = input
  const diagram = await chatDiagramSource(db, job, userId)
  if (!diagram) throw new DomainError('NOT_FOUND', 'No such diagram in this chat', 404)
  const kept = keptDiagramView(await diagramRenderOf(db, diagram))
  if (kept) return kept
  await enqueueDiagramDraw(db, { ...diagram, now })
  return { state: 'drawing' }
}
