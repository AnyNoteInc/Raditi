import { createHash } from 'node:crypto'

import { DIAGRAM_DRAW_JOB, DIAGRAM_DRAW_QUEUE, diagramDrawJobSchema } from '@repo/domain'
import {
  artifactRenderLimits,
  messageDiagrams,
  normalizeDiagramFor,
  type ArtifactDiagramRenderResponse,
  type DiagramEngine,
  type DiagramView,
} from '@repo/domain/artifacts'

import type { ChatDiagramRender, PrismaClient } from './generated/prisma/client.ts'
import { enqueueOutbox, type OutboxWriter } from './outbox.ts'

// The pictures of diagrams, whoever shows them (docs/plan/113-document-diagrams.md, СД2, СД3, СД5):
// answers of the chat, sections of documents, files `.md`, pages for reading. One cache of a
// workspace — `chat_diagram_renders`, keyed by the SHA-256 of the engine and the normalised text —
// since the key is of the content, not of its place. Not renamed: the release goes without downtime.

/**
 * How long one job of a diagram stands for its text (docs/plan/91-chat-diagrams.md, Д5). A job that
 * drew nothing — no browser worker, or its attempts spent while the worker was down — must not leave
 * the diagram undrawn for good: once the window passes, the next ask puts the job again.
 */
export const DIAGRAM_RETRY_MS = 2 * 60_000

/** The window of `now`: a part of the dedupe key of a diagram job. */
export const diagramRetryWindow = (now: Date) => Math.floor(now.getTime() / DIAGRAM_RETRY_MS)

/** A row of the cache: a picture, or the error of its text. */
export type DiagramRenderRow = ChatDiagramRender

/** What a person is shown of a kept picture or error; null — none kept yet. */
export function keptDiagramView(
  kept: {
    ok: boolean
    svg: string | null
    width: number | null
    height: number | null
    errorLine: number | null
  } | null,
): Exclude<DiagramView, { state: 'drawing' }> | null {
  if (kept?.ok && kept.svg && kept.width && kept.height)
    return { state: 'drawn', svg: kept.svg, width: kept.width, height: kept.height }
  if (kept && !kept.ok) return { state: 'failed', line: kept.errorLine }
  return null
}

/**
 * The key of a text: the engine and what it would see, hashed. Trailing blanks are not part of it
 * (СД2): the tree of a document holds a block's text with its last newline, `messageDiagrams` without,
 * and both must find the same picture. Leading blank lines stay: PlantUML counts them in its errors.
 */
export function diagramKey(engine: DiagramEngine, source: string): string {
  return createHash('sha256')
    .update(`${engine}\n${normalizeDiagramFor(engine, source.trimEnd()).trimEnd()}`)
    .digest('hex')
}

/**
 * Whether a text may be drawn at all: one of only blanks is no diagram, and one past the bound of the
 * renderer never gets a picture — neither is asked for, nor waited for.
 */
export const drawableDiagram = (source: string): boolean =>
  source.trim() !== '' && source.length <= artifactRenderLimits.diagramChars

type Db = Pick<PrismaClient, 'chatDiagramRender'>

/** Where a text is kept: its workspace and its `diagramKey`. */
export interface DiagramRenderKey {
  workspaceId: string
  key: string
}

/**
 * Keeps a picture or an error of a text, once: a second one of the same text is the same. A timeout
 * is not kept (СД5) — the pool was cold or busy, not the text wrong — so the next window draws it
 * again. True — the cache holds a result of the text now (written here or before); false — not kept.
 */
export async function saveDiagramRender(
  db: Db,
  input: DiagramRenderKey & { engine: DiagramEngine; result: ArtifactDiagramRenderResponse },
): Promise<boolean> {
  const { result } = input
  if (!result.ok && result.reason === 'timeout') return false
  await db.chatDiagramRender.createMany({
    data: [
      {
        workspaceId: input.workspaceId,
        sourceSha256: input.key,
        engine: input.engine,
        ok: result.ok,
        ...(result.ok
          ? { svg: result.svg, width: result.width, height: result.height }
          : { reason: result.reason, errorLine: result.line, errorMessage: result.message }),
      },
    ],
    skipDuplicates: true,
  })
  return true
}

/** The kept picture or error of a text; null — none yet. */
export async function diagramRenderOf(
  db: Db,
  input: DiagramRenderKey,
): Promise<DiagramRenderRow | null> {
  return db.chatDiagramRender.findUnique({
    where: {
      workspaceId_sourceSha256: { workspaceId: input.workspaceId, sourceSha256: input.key },
    },
  })
}

/** The kept pictures and errors of many texts of a workspace, in one query: by key. */
export async function diagramRendersOf(
  db: Db,
  input: { workspaceId: string; keys: readonly string[] },
): Promise<Map<string, DiagramRenderRow>> {
  const keys = [...new Set(input.keys)]
  if (keys.length === 0) return new Map()
  const rows = await db.chatDiagramRender.findMany({
    where: { workspaceId: input.workspaceId, sourceSha256: { in: keys } },
  })
  return new Map(rows.map((row) => [row.sourceSha256, row]))
}

/**
 * Asks core to draw a text (СД3): one job per text of a workspace and window — the same diagram in
 * many places is drawn once, and asked again after `DIAGRAM_RETRY_MS` when it is still not drawn.
 * Only the server calls it, with a text it read itself after checking the reader's access. False —
 * a job of this window already stands.
 */
export async function enqueueDiagramDraw(
  tx: OutboxWriter,
  input: DiagramRenderKey & { engine: DiagramEngine; source: string; now: Date },
): Promise<boolean> {
  const payload = diagramDrawJobSchema.parse({
    workspaceId: input.workspaceId,
    engine: input.engine,
    source: input.source,
  })
  return enqueueOutbox(tx, {
    topic: DIAGRAM_DRAW_QUEUE,
    type: DIAGRAM_DRAW_JOB,
    payload,
    dedupeKey: `${DIAGRAM_DRAW_JOB}:${input.workspaceId}:${input.key}:${diagramRetryWindow(input.now)}`,
  })
}

/** A picture ready to stand in a page: the clean SVG and its size. */
export interface DiagramPicture {
  svg: string
  width: number
  height: number
}

/** Jobs one look at a text puts at most: a document of many diagrams asks for the rest next time. */
const MAX_ENQUEUE = 20

/**
 * The kept pictures of the diagrams of a Markdown text (СД7–СД9): for a page for reading, a version
 * of the tab «Документы» or a publication from the cabinet. `picture` finds the picture of a block by
 * its text — any text the tree gives, trailing newline or not; null — not drawn, or its text is wrong:
 * the block stays code. `pending` — the drawable texts of the Markdown with nothing kept yet. With
 * `enqueue`, core is asked to draw them (at most `maxEnqueue`).
 */
export async function markdownDiagramPictures(
  db: Db & OutboxWriter,
  input: {
    workspaceId: string
    markdown: string
    now?: Date
    enqueue: boolean
    maxEnqueue?: number
  },
): Promise<{
  picture: (diagram: { engine: DiagramEngine; source: string }) => DiagramPicture | null
  pending: number
}> {
  const { workspaceId, now = new Date(), maxEnqueue = MAX_ENQUEUE } = input
  const texts = new Map<string, { engine: DiagramEngine; source: string }>()
  for (const diagram of messageDiagrams(input.markdown))
    if (drawableDiagram(diagram.source))
      texts.set(diagramKey(diagram.engine, diagram.source), diagram)
  const kept = await diagramRendersOf(db, { workspaceId, keys: [...texts.keys()] })
  const missing = [...texts].filter(([key]) => !kept.has(key))
  if (input.enqueue)
    for (const [key, diagram] of missing.slice(0, Math.max(0, maxEnqueue)))
      await enqueueDiagramDraw(db, { workspaceId, key, now, ...diagram })
  return {
    picture: ({ engine, source }) => {
      const view = keptDiagramView(kept.get(diagramKey(engine, source)) ?? null)
      return view?.state === 'drawn'
        ? { svg: view.svg, width: view.width, height: view.height }
        : null
    },
    pending: missing.length,
  }
}
