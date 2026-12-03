import {
  diagramKey,
  diagramRenderOf,
  diagramRendersOf,
  drawableDiagram,
  markdownDiagramPictures,
  saveDiagramRender,
  type DiagramPicture,
  type PrismaClient,
} from '@repo/db'
import { isDomainError, type DiagramDrawJob } from '@repo/domain'
import { diagramLimits, messageDiagrams, type DiagramEngine } from '@repo/domain/artifacts'

import type { DiagramDraw } from './diagram-draw.ts'

// The pictures of diagrams core draws (docs/plan/113-document-diagrams.md, СД3–СД5, СД8): a job of
// `diagram.draw` the cabinet's server put after it checked the reader's access, the old job of an
// answer of the chat, and the diagrams of a page the agent publishes. Every draw goes through the
// browser worker, at most `diagramLimits.drawsAtOnce` at a time in this process: the render pool is
// small and shared with frames and exports (СД4). A result is kept in the cache all diagrams share
// (СД2); a timeout is not (СД5), so a later ask draws it again.

/** What became of one text: kept before, nothing to draw, drawn, its error kept, or not kept. */
export type DiagramKeepOutcome = 'kept' | 'skipped' | 'drawn' | 'failed' | 'not_kept'

/** The picture of a block of a page by its text; null — the block stays code. */
export type DiagramPictureOf = (diagram: {
  engine: DiagramEngine
  source: string
}) => DiagramPicture | null

const none: DiagramPictureOf = () => null

/**
 * A tiny queue of places: at most `size` works at once, the rest wait in their order. A place a
 * work gives back goes to the first waiting one, never to a newcomer. A signal that aborts takes
 * its waiter out of the line (it rejects with the signal's reason, its work never runs): a
 * publication past its budget stops waiting behind the jobs of the queue (СД8).
 */
export class DrawSlots {
  #free: number
  readonly #waiting: (() => void)[] = []

  constructor(size: number) {
    this.#free = size
  }

  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    if (this.#free > 0) this.#free -= 1
    else await this.#wait(signal)
    try {
      return await work()
    } finally {
      const next = this.#waiting.shift()
      if (next) next()
      else this.#free += 1
    }
  }

  /** Waits for a place given back; an abort leaves the line, so no place goes to it. */
  #wait(signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const take = () => {
        signal?.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        const at = this.#waiting.indexOf(take)
        if (at !== -1) this.#waiting.splice(at, 1)
        reject(signal?.reason)
      }
      this.#waiting.push(take)
      signal?.addEventListener('abort', leave, { once: true })
    })
  }
}

/** The places of the whole process (СД4): every DiagramRenders of core shares them. */
const processSlots = new DrawSlots(diagramLimits.drawsAtOnce)

export interface DiagramRendersDependencies {
  db: Pick<PrismaClient, 'chatDiagramRender' | 'outboxEvent'>
  /** The browser worker; null — not configured: nothing is drawn, the diagrams stay code. */
  draw: DiagramDraw | null
  logger?: { log(message: string): void; warn(message: string): void }
  /** The places of the draws; the process's own by default (a test brings its own). */
  slots?: DrawSlots
}

/** Plain class: the stand loads it from its sources. */
export class DiagramRenders {
  readonly #deps: DiagramRendersDependencies
  readonly #slots: DrawSlots
  #warnedNoDraw = false

  constructor(deps: DiagramRendersDependencies) {
    this.#deps = deps
    this.#slots = deps.slots ?? processSlots
  }

  /**
   * Draws a text and keeps its result, unless one is kept already. A draw that throws (the pool
   * busy, the worker down) goes up: its job fails, and the next window's ask puts it again. A
   * signal — the deadline of a publication (СД8) — ends the wait for a place and the draw under
   * way alike: it goes up as a throw, so nothing of an aborted draw is kept (СД5).
   */
  async keep(
    job: DiagramDrawJob,
    options: { signal?: AbortSignal } = {},
  ): Promise<DiagramKeepOutcome> {
    const { db, draw } = this.#deps
    const { signal } = options
    const { workspaceId, engine, source } = job
    if (!drawableDiagram(source)) return 'skipped'
    const key = diagramKey(engine, source)
    if (await diagramRenderOf(db, { workspaceId, key })) return 'kept'
    if (draw === null) {
      if (!this.#warnedNoDraw)
        this.#deps.logger?.warn('A diagram was asked for, and no browser worker draws it')
      this.#warnedNoDraw = true
      return 'skipped'
    }
    const result = await this.#slots.run(async () => {
      // Another job or publication may have drawn it while this one waited for its place.
      if (await diagramRenderOf(db, { workspaceId, key })) return null
      const request = { workspaceId, source, engine }
      return signal ? draw(request, { signal }) : draw(request)
    }, signal)
    if (result === null) return 'kept'
    if (!(await saveDiagramRender(db, { workspaceId, key, engine, result }))) return 'not_kept'
    return result.ok ? 'drawn' : 'failed'
  }

  /**
   * The pictures of a page the agent publishes (СД8): the diagrams not drawn yet are drawn first,
   * one after another — at most `publishDraws`, all within `publishMs` — and whatever is still
   * missing is asked of the queue, so the next publication finds it. A draw that throws stops the
   * drawing. Never throws: a diagram that cannot be read stays code.
   */
  async pictures(input: {
    workspaceId: string
    markdown: string
    now?: Date
  }): Promise<DiagramPictureOf> {
    const { db, draw, logger } = this.#deps
    const { workspaceId, markdown, now = new Date() } = input
    try {
      const missing = draw === null ? [] : await this.#missing(workspaceId, markdown)
      const tried = await this.#drawWithinBudget(
        workspaceId,
        missing.slice(0, diagramLimits.publishDraws),
      )
      if (missing.length > 0)
        logger?.log(`diagram_publish_draws missing=${missing.length} tried=${tried}`)
      // Read again: what was drawn now is in the cache; the rest is asked of the queue.
      const { picture } = await markdownDiagramPictures(db, {
        workspaceId,
        markdown,
        now,
        enqueue: missing.length > 0,
      })
      return picture
    } catch (error) {
      logger?.warn(
        `diagram_pictures_failed reason=${isDomainError(error) ? error.code : 'unknown'}`,
      )
      return none
    }
  }

  /**
   * Draws the texts of a publication one after another under one deadline of `publishMs` (СД8).
   * The deadline ends the wait for a place too: the places are the process's, shared with every
   * job of `diagram.draw` the worker of the queue took, so without it one diagram could wait
   * minutes behind them, and the end of a turn and the sweep with it. A draw that throws, or the
   * deadline, stops the drawing; what is left stays code and is asked of the queue. Returns how
   * many were drawn or found kept.
   */
  async #drawWithinBudget(
    workspaceId: string,
    texts: { engine: DiagramEngine; source: string }[],
  ): Promise<number> {
    if (texts.length === 0) return 0
    const deadline = new AbortController()
    const timer = setTimeout(() => {
      deadline.abort(new Error('The publication ran out of its time for diagrams'))
    }, diagramLimits.publishMs)
    let tried = 0
    try {
      for (const diagram of texts) {
        if (deadline.signal.aborted) break
        try {
          await this.keep({ workspaceId, ...diagram }, { signal: deadline.signal })
          tried += 1
        } catch (error) {
          this.#deps.logger?.warn(
            `diagram_publish_draw_failed reason=${failureReason(error, deadline.signal)}`,
          )
          break
        }
      }
    } finally {
      clearTimeout(timer)
    }
    return tried
  }

  /** The drawable texts of a Markdown with nothing kept yet, each once, in their order. */
  async #missing(
    workspaceId: string,
    markdown: string,
  ): Promise<{ engine: DiagramEngine; source: string }[]> {
    const texts = new Map<string, { engine: DiagramEngine; source: string }>()
    for (const diagram of messageDiagrams(markdown))
      if (drawableDiagram(diagram.source))
        texts.set(diagramKey(diagram.engine, diagram.source), diagram)
    const kept = await diagramRendersOf(this.#deps.db, { workspaceId, keys: [...texts.keys()] })
    return [...texts].flatMap(([key, diagram]) => (kept.has(key) ? [] : [diagram]))
  }
}

/** Why a draw of a publication stopped, for the log: its deadline, a code, or nothing known. */
function failureReason(error: unknown, deadline: AbortSignal): string {
  if (deadline.aborted) return 'deadline'
  return isDomainError(error) ? error.code : 'unknown'
}
