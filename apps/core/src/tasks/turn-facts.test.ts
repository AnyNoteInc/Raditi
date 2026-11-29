import { describe, expect, it, vi } from 'vitest'

import {
  hostOf,
  sourceUrlsOf,
  TurnFacts,
  turnFactsOf,
  webSearchResultHash,
  type ChangedFrame,
} from './turn-facts.ts'

// The facts of the platform below an answer (docs/plan/101-harness-reliability.md, С2, ОН13): the
// comparison is pure; the writer reads the database and never throws.

const at = (second: number) => new Date(Date.UTC(2026, 10, 28, 12, 0, second))
const frame = (patch: Partial<ChangedFrame> = {}): ChangedFrame => ({
  kind: 'slides',
  changedAt: at(10),
  checkedAt: at(20),
  problems: 0,
  ...patch,
})
const evidence = (
  urls: string[],
  patch: { opened?: string[]; found?: string[]; given?: string[] } = {},
) => ({
  urls,
  given: new Set(patch.given ?? []),
  opened: new Set(patch.opened ?? []),
  // The result addresses this turn's search found, hashed as mcp keeps them (finding B).
  found: new Set((patch.found ?? []).map((url) => webSearchResultHash(url)!)),
  browsed: false,
})

describe('hostOf', () => {
  it('reads the host of an http(s) address as the comparison does', () => {
    expect(hostOf('https://WWW.Example.org./a?q=1')).toBe('example.org')
    expect(hostOf('http://data.iea.org/x')).toBe('data.iea.org')
    expect(hostOf('ftp://example.org/')).toBeNull()
    expect(hostOf('не адрес')).toBeNull()
  })
})

describe('sourceUrlsOf', () => {
  it('takes the links of Markdown and plain text, distinct, without fragments and final dots', () => {
    expect(
      sourceUrlsOf([
        'По данным [IEA](https://www.iea.org/reports/x#p2) и https://www.iea.org/reports/x.',
        'См. также <https://wef.org/a>, (https://ria.ru/b).',
      ]),
    ).toEqual(['https://www.iea.org/reports/x', 'https://wef.org/a', 'https://ria.ru/b'])
  })

  it('leaves out what a block only loads, and the platform’s own hosts', () => {
    expect(
      sourceUrlsOf(
        [
          '<img src="https://images.example.com/a.png"><a href="https://source.example.com/r">x</a>',
          '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
          '<div style="background: url(https://cdn.example.com/bg.jpg)"></div>',
          '![график](https://img.example.com/c.png) https://kofe.pages.raditi.ru/ https://raditi.ru/chats',
        ],
        ['raditi.ru'],
      ),
    ).toEqual(['https://source.example.com/r'])
  })
})

describe('turnFactsOf', () => {
  it('says nothing when every changed frame was checked after its change and no link is unopened', () => {
    expect(
      turnFactsOf({
        frames: [frame(), frame()],
        sources: evidence(['https://www.iea.org/r'], { opened: ['iea.org'] }),
      }),
    ).toBeNull()
    expect(turnFactsOf({ frames: [], sources: null })).toBeNull()
  })

  it('counts a frame changed after its check, or never checked, as unchecked', () => {
    expect(
      turnFactsOf({
        frames: [
          frame(),
          frame({ checkedAt: at(5) }),
          frame({ checkedAt: null, problems: null }),
          frame({ problems: 2 }),
        ],
        sources: null,
      }),
    ).toEqual({
      v: 1,
      layout: { unit: 'slide', changed: 4, checked: 2, flagged: 1 },
      sources: null,
    })
  })

  it('names the frames by the kind of their artifacts', () => {
    const unit = (kinds: string[]) =>
      turnFactsOf({
        frames: kinds.map((kind) => frame({ kind, checkedAt: null })),
        sources: null,
      })?.layout?.unit
    expect(unit(['canvas'])).toBe('screen')
    expect(unit(['image'])).toBe('picture')
    expect(unit(['slides', 'canvas'])).toBe('frame')
  })

  it('counts the links whose host the agent did not open', () => {
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(
          ['https://www.iea.org/r', 'https://wef.org/a', 'https://wef.org/b', 'https://ria.ru/c'],
          { opened: ['iea.org'] },
        ),
      }),
    ).toEqual({ v: 1, layout: null, sources: { unopened: 3, snippet: 0 } })
  })

  it('tells an unopened link known from the results only when this turn found that address (plan 102, finding B)', () => {
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(['https://wef.org/a'], { found: ['https://www.wef.org/a/'] }),
      }),
    ).toEqual({ v: 1, layout: null, sources: { unopened: 0, snippet: 1 } })
    // A search with results does not make every link a snippet: a guessed address stays unopened.
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(['https://wef.org/a', 'https://wef.org/guessed', 'https://ria.ru/c'], {
          found: ['https://wef.org/a', 'https://ria.ru/other'],
        }),
      }),
    ).toEqual({ v: 1, layout: null, sources: { unopened: 2, snippet: 1 } })
  })

  it('never counts an address the client gave in a request as unopened (plan 102, И3)', () => {
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(['https://kofe.example.ru/menu', 'https://wef.org/a'], {
          given: ['https://kofe.example.ru/menu'],
        }),
      }),
    ).toEqual({ v: 1, layout: null, sources: { unopened: 1, snippet: 0 } })
    // Only the address itself: another page of the same site is the agent's own source.
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(['https://kofe.example.ru/menu'], {
          given: ['https://kofe.example.ru/menu'],
          found: ['https://kofe.example.ru/menu'],
        }),
      }),
    ).toBeNull()
    expect(
      turnFactsOf({
        frames: [],
        sources: evidence(['https://kofe.example.ru/prices'], {
          given: ['https://kofe.example.ru/menu'],
        }),
      }),
    ).toEqual({ v: 1, layout: null, sources: { unopened: 1, snippet: 0 } })
  })

  it('tells nothing of the links of a turn that opened pages in the cloud browser', () => {
    expect(
      turnFactsOf({
        frames: [],
        sources: { ...evidence(['https://wef.org/a']), browsed: true },
      }),
    ).toBeNull()
  })
})

describe('TurnFacts', () => {
  /** A database that answers each raw query by the words of its statement. */
  function database(answers: {
    frames?: unknown[]
    message?: string | null
    blocks?: string[]
    calls?: unknown[]
    hosts?: string[]
    commands?: string[]
    requests?: string[]
    found?: string[]
    told?: boolean
    audited?: boolean
  }) {
    const created: unknown[] = []
    const db = {
      taskTurn: { findFirst: vi.fn(async () => ({ id: 'turn-1' })) },
      taskEvent: {
        findMany: vi.fn(async () => [
          ...(answers.told ? [{ payload: { v: 1, layout: null } }] : []),
          ...(answers.audited ? [{ payload: { v: 1, claims: [{ kind: 'unsourced' }] } }] : []),
        ]),
        create: vi.fn(async (input: unknown) => {
          created.push(input)
          return { id: 2n }
        }),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join('?')
        if (sql.includes('WITH RECURSIVE')) return answers.frames ?? []
        if (sql.includes("'feed.request'"))
          return (answers.requests ?? []).map((text) => ({ text }))
        if (sql.includes("'feed.result'"))
          return answers.message === undefined ? [] : [{ message: answers.message }]
        if (sql.includes('chat_document_sections s'))
          return (answers.blocks ?? []).map((text) => ({ text }))
        if (sql.includes("'command'"))
          return (answers.commands ?? []).map((command) => ({ command }))
        if (sql.includes("o.ev ? 'host'")) return (answers.hosts ?? []).map((host) => ({ host }))
        if (sql.includes('web_search_calls'))
          return (answers.found ?? []).map((url) => ({ hash: webSearchResultHash(url) }))
        return answers.calls ?? []
      }),
    }
    return { db, created }
  }

  it('writes one row with the counts, no address and no text', async () => {
    const { db, created } = database({
      frames: [
        { kind: 'slides', changed_at: at(10), checked_at: at(20), problems: 0 },
        { kind: 'slides', changed_at: at(30), checked_at: at(20), problems: 0 },
      ],
      message: 'Источники: https://www.iea.org/r и https://wef.org/secret-path?q=запрос.',
      blocks: ['curl https://ria.ru/x'],
      hosts: ['iea.org'],
      commands: ['curl -s https://ria.ru/x'],
      found: ['https://ria.ru/other'],
    })
    const facts = new TurnFacts({ db: db as never, ownHosts: ['raditi.ru'] })
    await facts.tell('task-1', 3)
    expect(created).toEqual([
      {
        data: {
          taskId: 'task-1',
          turnId: 'turn-1',
          type: 'feed.facts',
          payload: {
            v: 1,
            layout: { unit: 'slide', changed: 2, checked: 1, flagged: 0 },
            sources: { unopened: 1, snippet: 0 },
            turn: 3,
          },
          clientVisible: true,
        },
        select: { id: true },
      },
    ])
    expect(JSON.stringify(created)).not.toContain('wef')
  })

  it('names a link the search of this turn found as a snippet, others as unopened; says nothing after the cloud browser', async () => {
    const searched = database({
      message: 'Источники: https://wef.org/r и https://wef.org/guessed.',
      found: ['https://www.wef.org/r'],
    })
    await new TurnFacts({ db: searched.db as never }).tell('task-1', 2)
    expect(searched.created).toMatchObject([
      { data: { payload: { v: 1, layout: null, sources: { unopened: 1, snippet: 1 } } } },
    ])
    // No result of this turn names it (the query reads this turn's rows): just not opened.
    const earlier = database({ message: 'Источник: https://wef.org/r.' })
    await new TurnFacts({ db: earlier.db as never }).tell('task-1', 2)
    expect(earlier.created).toMatchObject([
      { data: { payload: { sources: { unopened: 1, snippet: 0 } } } },
    ])
    // The cloud browser of an earlier turn may have opened it: no addresses are kept, no claim.
    const browsed = database({
      message: 'Источник: https://wef.org/r.',
      calls: [{ tool: 'web_open', ok: true, code: null }],
    })
    await new TurnFacts({ db: browsed.db as never }).tell('task-1', 2)
    expect(browsed.created).toEqual([])
  })

  it('leaves out the addresses the client gave in the requests of the chat (И3)', async () => {
    const { db, created } = database({
      message: 'По вашей ссылке https://kofe.example.ru/menu/ и по https://wef.org/r.',
      requests: ['Посмотрите меню: https://kofe.example.ru/menu/, сделайте карточки.'],
    })
    await new TurnFacts({ db: db as never }).tell('task-1', 2)
    expect(created).toMatchObject([
      { data: { payload: { v: 1, layout: null, sources: { unopened: 1, snippet: 0 } } } },
    ])
    const only = database({
      message: 'Сделал по https://kofe.example.ru/menu/.',
      requests: ['Вот меню https://kofe.example.ru/menu/'],
    })
    await new TurnFacts({ db: only.db as never }).tell('task-1', 2)
    expect(only.created).toEqual([])
  })

  it('writes nothing when all is checked, or when the turn has its row already', async () => {
    const quiet = database({
      frames: [{ kind: 'canvas', changed_at: at(10), checked_at: at(10), problems: 0 }],
      message: 'Готово.',
    })
    await new TurnFacts({ db: quiet.db as never }).tell('task-1', 1)
    expect(quiet.created).toEqual([])

    const told = database({ frames: [{ kind: 'canvas', changed_at: at(10), checked_at: null }] })
    await new TurnFacts({ db: told.db as never }).tell('task-1', 1)
    expect(told.created).toHaveLength(1)
    const again = database({
      frames: [{ kind: 'canvas', changed_at: at(10), checked_at: null }],
      told: true,
    })
    await new TurnFacts({ db: again.db as never }).tell('task-1', 1)
    expect(again.created).toEqual([])
    expect(again.db.$queryRaw).not.toHaveBeenCalled()
    // A row of the audit of claims (plan 101, К3) does not stand for this line.
    const audited = database({
      frames: [{ kind: 'canvas', changed_at: at(10), checked_at: null }],
      audited: true,
    })
    await new TurnFacts({ db: audited.db as never }).tell('task-1', 1)
    expect(audited.created).toHaveLength(1)
  })

  it('never throws, and logs only the name of the error', async () => {
    const warn = vi.fn()
    const { db } = database({})
    db.$queryRaw.mockRejectedValue(new TypeError('relation "x" does not exist: secret'))
    await expect(
      new TurnFacts({ db: db as never, logger: { warn } }).tell('task-1', 1),
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith('turn_facts_failed task=task-1 turn=1 reason=TypeError')
  })
})
