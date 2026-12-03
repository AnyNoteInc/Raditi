import { diagramKey } from '@repo/db'
import { DomainError } from '@repo/domain'
import { diagramLimits, type ArtifactDiagramRenderResponse } from '@repo/domain/artifacts'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DiagramRenders, DrawSlots } from './diagram-renders.ts'

// The pictures of diagrams core draws (docs/plan/113-document-diagrams.md, СД3–СД5, СД8): two at a
// time in the process, a timeout never kept, a publication drawing within its budget.

const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'

interface Row {
  workspaceId: string
  sourceSha256: string
  engine: string
  ok: boolean
  svg: string | null
  width: number | null
  height: number | null
  reason: string | null
  errorLine: number | null
  errorMessage: string | null
  createdAt: Date
}

/** The cache and the outbox of a test: what is kept stays kept, as in PostgreSQL. */
function fakeDb(initial: Row[] = []) {
  const rows = new Map(initial.map((row) => [row.sourceSha256, row]))
  const outbox: { type: string; payload: unknown; dedupeKey: string }[] = []
  return {
    rows,
    outbox,
    chatDiagramRender: {
      findUnique: vi.fn(
        async (args: { where: { workspaceId_sourceSha256: { sourceSha256: string } } }) =>
          rows.get(args.where.workspaceId_sourceSha256.sourceSha256) ?? null,
      ),
      findMany: vi.fn(async (args: { where: { sourceSha256: { in: string[] } } }) =>
        args.where.sourceSha256.in.flatMap((key) => {
          const row = rows.get(key)
          return row ? [row] : []
        }),
      ),
      createMany: vi.fn(async (args: { data: Partial<Row>[] }) => {
        for (const row of args.data)
          if (!rows.has(row.sourceSha256!))
            rows.set(row.sourceSha256!, { ...keptRow(row.sourceSha256!), ...row })
        return { count: args.data.length }
      }),
    },
    outboxEvent: {
      createMany: vi.fn(
        async (args: { data: { type: string; payload: unknown; dedupeKey: string }[] }) => {
          outbox.push(...args.data)
          return { count: args.data.length }
        },
      ),
    },
  }
}

function keptRow(key: string): Row {
  return {
    workspaceId,
    sourceSha256: key,
    engine: 'mermaid',
    ok: true,
    svg: '<svg/>',
    width: 40,
    height: 30,
    reason: null,
    errorLine: null,
    errorMessage: null,
    createdAt: new Date(),
  }
}

const picture: ArtifactDiagramRenderResponse = {
  ok: true,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>',
  width: 40,
  height: 30,
  type: 'flowchart-v2',
}

const flow = (n: number) => `flowchart LR\n  A${n} --> B`
const markdownOf = (count: number) =>
  Array.from({ length: count }, (_, n) => `Схема ${n}:\n\n\`\`\`mermaid\n${flow(n)}\n\`\`\``).join(
    '\n\n',
  )

const quiet = () => ({ log: vi.fn(), warn: vi.fn() })

/** A browser worker that never answers: a draw ends only when its signal aborts. */
const hangingDraw = () =>
  vi.fn(
    (_request: unknown, options?: { signal?: AbortSignal }) =>
      new Promise<ArtifactDiagramRenderResponse>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason))
      }),
  )

/** A work that holds its place until it is let go. */
function held() {
  let release!: () => void
  const done = new Promise<void>((resolve) => (release = resolve))
  return { work: () => done, release }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('DrawSlots', () => {
  it('takes a waiter whose signal aborts out of the line, and gives the place to the next (СД8)', async () => {
    const slots = new DrawSlots(1)
    const first = held()
    const running = slots.run(first.work)
    const controller = new AbortController()
    const late = vi.fn(async () => 'late')
    const waiting = slots.run(late, controller.signal)
    const next = vi.fn(async () => 'next')
    const after = slots.run(next)
    const reason = new Error('deadline')
    controller.abort(reason)
    await expect(waiting).rejects.toBe(reason)
    first.release()
    await running
    expect(await after).toBe('next')
    expect(late).not.toHaveBeenCalled()
    // Still one place: a second work waits for the first.
    const third = held()
    const holding = slots.run(third.work)
    const fourth = vi.fn(async () => 'fourth')
    const queued = slots.run(fourth)
    expect(fourth).not.toHaveBeenCalled()
    third.release()
    await holding
    expect(await queued).toBe('fourth')
  })

  it('runs nothing for a signal aborted already, and takes no place', async () => {
    const slots = new DrawSlots(1)
    const work = vi.fn(async () => 'work')
    const reason = new Error('deadline')
    await expect(slots.run(work, AbortSignal.abort(reason))).rejects.toBe(reason)
    expect(work).not.toHaveBeenCalled()
    expect(await slots.run(async () => 'free')).toBe('free')
  })
})

describe('DiagramRenders.keep', () => {
  it('draws at most two diagrams at once in the whole process (СД4)', async () => {
    const db = fakeDb()
    let running = 0
    let most = 0
    const waiting: (() => void)[] = []
    const draw = vi.fn(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise<void>((resolve) => waiting.push(resolve))
      running -= 1
      return picture
    })
    // Two of them, as the processor and a publication each have one: the places are the process's.
    const a = new DiagramRenders({ db: db as never, draw })
    const b = new DiagramRenders({ db: db as never, draw })
    const all = Promise.all(
      [0, 1, 2, 3, 4].map((n) =>
        (n % 2 ? a : b).keep({ workspaceId, engine: 'mermaid', source: flow(n) }),
      ),
    )
    // Two draw; the third starts only when one of them gives its place back, and so on.
    for (let released = 0; released < 5; released++) {
      await vi.waitFor(() => expect(waiting).toHaveLength(Math.min(2, 5 - released)))
      expect(running).toBe(waiting.length)
      waiting.shift()!()
    }
    expect(await all).toEqual(['drawn', 'drawn', 'drawn', 'drawn', 'drawn'])
    expect(most).toBe(2)
    expect(draw).toHaveBeenCalledTimes(5)
  })

  it('keeps a picture and an error of the text, never a timeout (СД5)', async () => {
    const db = fakeDb()
    const responses: ArtifactDiagramRenderResponse[] = [
      { ok: false, reason: 'timeout', line: null, message: 'Timed out' },
      { ok: false, reason: 'parse', line: 2, message: 'Parse error on line 2' },
      picture,
    ]
    const draw = vi.fn(async () => responses.shift()!)
    const renders = new DiagramRenders({ db: db as never, draw, slots: new DrawSlots(2) })
    const job = { workspaceId, engine: 'mermaid' as const, source: flow(1) }
    expect(await renders.keep(job)).toBe('not_kept')
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
    // The next ask draws it again: the text is not wrong, the pool was cold.
    expect(await renders.keep(job)).toBe('failed')
    expect(db.rows.get(diagramKey('mermaid', flow(1)))).toMatchObject({ ok: false, errorLine: 2 })
    expect(await renders.keep({ ...job, source: flow(2) })).toBe('drawn')
    expect(draw).toHaveBeenCalledWith({ workspaceId, engine: 'mermaid', source: flow(2) })
  })

  it('draws nothing kept already — the text with a trailing newline too', async () => {
    const db = fakeDb([keptRow(diagramKey('plantuml', 'Alice -> Bob'))])
    const draw = vi.fn(async () => picture)
    const renders = new DiagramRenders({ db: db as never, draw, slots: new DrawSlots(2) })
    expect(await renders.keep({ workspaceId, engine: 'plantuml', source: 'Alice -> Bob\n' })).toBe(
      'kept',
    )
    expect(draw).not.toHaveBeenCalled()
  })

  it('skips a blank text, and every text without a browser worker, warning once', async () => {
    const logger = quiet()
    const db = fakeDb()
    const renders = new DiagramRenders({ db: db as never, draw: null, logger })
    const job = { workspaceId, engine: 'mermaid' as const, source: flow(1) }
    expect(await renders.keep(job)).toBe('skipped')
    expect(await renders.keep({ ...job, source: flow(2) })).toBe('skipped')
    expect(logger.warn).toHaveBeenCalledOnce()
    const draw = vi.fn(async () => picture)
    expect(
      await new DiagramRenders({ db: db as never, draw }).keep({ ...job, source: ' \n ' }),
    ).toBe('skipped')
    expect(draw).not.toHaveBeenCalled()
  })

  it('lets a draw that throws go up, keeping nothing', async () => {
    const db = fakeDb()
    const draw = vi.fn(async () => {
      throw new DomainError('RENDER_BUSY', 'busy', 503)
    })
    const renders = new DiagramRenders({ db: db as never, draw, slots: new DrawSlots(2) })
    await expect(
      renders.keep({ workspaceId, engine: 'mermaid', source: flow(1) }),
    ).rejects.toMatchObject({ code: 'RENDER_BUSY' })
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
  })

  it('ends a draw under way when its signal aborts, keeps nothing and gives its place back (СД5, СД8)', async () => {
    const db = fakeDb()
    const draw = hangingDraw()
    const renders = new DiagramRenders({ db: db as never, draw, slots: new DrawSlots(1) })
    const controller = new AbortController()
    const job = { workspaceId, engine: 'mermaid' as const, source: flow(1) }
    const drawing = renders.keep(job, { signal: controller.signal })
    await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce())
    expect(draw.mock.calls[0]![1]?.signal).toBe(controller.signal)
    const reason = new Error('deadline')
    controller.abort(reason)
    await expect(drawing).rejects.toBe(reason)
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
    // The only place is free again: a job of the queue draws the text.
    draw.mockResolvedValueOnce(picture)
    expect(await renders.keep(job)).toBe('drawn')
    expect(draw).toHaveBeenLastCalledWith({ workspaceId, engine: 'mermaid', source: flow(1) })
  })
})

describe('DiagramRenders.pictures', () => {
  it('reads nothing for a text without diagrams', async () => {
    const db = fakeDb()
    const draw = vi.fn(async () => picture)
    const pictureOf = await new DiagramRenders({ db: db as never, draw }).pictures({
      workspaceId,
      markdown: '# Отчёт\n\n```js\nconsole.log(1)\n```',
    })
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).toBeNull()
    expect(db.chatDiagramRender.findMany).not.toHaveBeenCalled()
    expect(draw).not.toHaveBeenCalled()
  })

  it('draws the missing diagrams before the page, at most publishDraws, and queues the rest (СД8)', async () => {
    const count = diagramLimits.publishDraws + 3
    const db = fakeDb([keptRow(diagramKey('mermaid', flow(0)))])
    const draw = vi.fn(async () => picture)
    const pictureOf = await new DiagramRenders({
      db: db as never,
      draw,
      logger: quiet(),
      slots: new DrawSlots(2),
    }).pictures({ workspaceId, markdown: markdownOf(count) })
    // The first was kept; twelve of the others are drawn now, in their order.
    expect(draw).toHaveBeenCalledTimes(diagramLimits.publishDraws)
    expect(
      draw.mock.calls.map((call) => (call as unknown as [{ source: string }])[0].source),
    ).toEqual(Array.from({ length: diagramLimits.publishDraws }, (_, n) => flow(n + 1)))
    for (let n = 0; n <= diagramLimits.publishDraws; n++)
      // The tree of the page gives the text with its last newline.
      expect(pictureOf({ engine: 'mermaid', source: `${flow(n)}\n` })).toMatchObject({ width: 40 })
    for (let n = diagramLimits.publishDraws + 1; n < count; n++)
      expect(pictureOf({ engine: 'mermaid', source: flow(n) })).toBeNull()
    expect(db.outbox.map((row) => [row.type, (row.payload as { source: string }).source])).toEqual(
      [count - 2, count - 1].map((n) => ['diagram.draw', flow(n)]),
    )
  })

  it('starts no draw after publishMs, and queues what is left (СД8)', async () => {
    vi.useFakeTimers()
    const db = fakeDb()
    // Every draw takes 20 seconds: at 0, 20 and 40 they start; at 45 the time is out — the third
    // one, answered anyway, is kept.
    const draw = vi.fn(async () => {
      vi.advanceTimersByTime(20_000)
      return picture
    })
    const pictureOf = await new DiagramRenders({
      db: db as never,
      draw,
      logger: quiet(),
      slots: new DrawSlots(2),
    }).pictures({ workspaceId, markdown: markdownOf(6) })
    expect(draw).toHaveBeenCalledTimes(Math.ceil(diagramLimits.publishMs / 20_000))
    expect(pictureOf({ engine: 'mermaid', source: flow(2) })).not.toBeNull()
    expect(pictureOf({ engine: 'mermaid', source: flow(3) })).toBeNull()
    expect(db.outbox.map((row) => (row.payload as { source: string }).source)).toEqual([
      flow(3),
      flow(4),
      flow(5),
    ])
  })

  it('stops waiting for a place at publishMs: the page goes out on time, its diagrams queued (СД8)', async () => {
    vi.useFakeTimers()
    const logger = quiet()
    const db = fakeDb()
    const slots = new DrawSlots(1)
    // A job of the queue holds the only place past the publication's budget.
    const job = held()
    const jobDone = slots.run(job.work)
    const draw = vi.fn(async () => picture)
    let published = false
    const publishing = new DiagramRenders({ db: db as never, draw, logger, slots })
      .pictures({ workspaceId, markdown: markdownOf(3) })
      .finally(() => {
        published = true
      })
    await vi.advanceTimersByTimeAsync(diagramLimits.publishMs - 1)
    expect(published).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const pictureOf = await publishing
    expect(draw).not.toHaveBeenCalled()
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).toBeNull()
    expect(db.outbox.map((row) => (row.payload as { source: string }).source)).toEqual([
      flow(0),
      flow(1),
      flow(2),
    ])
    expect(logger.warn).toHaveBeenCalledWith('diagram_publish_draw_failed reason=deadline')
    // The publication left the line: the place the job gives back goes on to the next draw.
    job.release()
    await jobDone
    const renders = new DiagramRenders({ db: db as never, draw, slots })
    expect(await renders.keep({ workspaceId, engine: 'mermaid', source: flow(0) })).toBe('drawn')
  })

  it('ends a draw under way at publishMs and keeps nothing of it (СД5, СД8)', async () => {
    vi.useFakeTimers()
    const db = fakeDb()
    const draw = hangingDraw()
    const publishing = new DiagramRenders({
      db: db as never,
      draw,
      logger: quiet(),
      slots: new DrawSlots(2),
    }).pictures({ workspaceId, markdown: markdownOf(2) })
    await vi.advanceTimersByTimeAsync(diagramLimits.publishMs)
    const pictureOf = await publishing
    expect(draw).toHaveBeenCalledOnce()
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).toBeNull()
    expect(db.outbox.map((row) => (row.payload as { source: string }).source)).toEqual([
      flow(0),
      flow(1),
    ])
  })

  it('stops drawing at a draw that throws, still giving what is drawn and queuing the rest', async () => {
    const logger = quiet()
    const db = fakeDb()
    const draw = vi
      .fn<() => Promise<ArtifactDiagramRenderResponse>>()
      .mockResolvedValueOnce(picture)
      .mockRejectedValueOnce(new DomainError('RENDER_BUSY', 'busy', 503))
      .mockResolvedValue(picture)
    const pictureOf = await new DiagramRenders({
      db: db as never,
      draw,
      logger,
      slots: new DrawSlots(2),
    }).pictures({ workspaceId, markdown: markdownOf(4) })
    expect(draw).toHaveBeenCalledTimes(2)
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).not.toBeNull()
    expect(pictureOf({ engine: 'mermaid', source: flow(1) })).toBeNull()
    expect(db.outbox.map((row) => (row.payload as { source: string }).source)).toEqual([
      flow(1),
      flow(2),
      flow(3),
    ])
    expect(logger.warn).toHaveBeenCalledWith('diagram_publish_draw_failed reason=RENDER_BUSY')
  })

  it('without a browser worker draws and asks nothing, and gives what is kept', async () => {
    const db = fakeDb([keptRow(diagramKey('mermaid', flow(1)))])
    const pictureOf = await new DiagramRenders({ db: db as never, draw: null }).pictures({
      workspaceId,
      markdown: markdownOf(3),
    })
    expect(pictureOf({ engine: 'mermaid', source: flow(1) })).not.toBeNull()
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).toBeNull()
    expect(db.outbox).toEqual([])
  })

  it('never throws: a cache that cannot be read leaves every diagram code', async () => {
    const logger = quiet()
    const db = fakeDb()
    db.chatDiagramRender.findMany.mockRejectedValue(new Error('connection lost'))
    const pictureOf = await new DiagramRenders({
      db: db as never,
      draw: vi.fn(async () => picture),
      logger,
    }).pictures({ workspaceId, markdown: markdownOf(2) })
    expect(pictureOf({ engine: 'mermaid', source: flow(0) })).toBeNull()
    expect(logger.warn).toHaveBeenCalledWith('diagram_pictures_failed reason=unknown')
  })
})
