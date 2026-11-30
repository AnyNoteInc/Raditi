import type { PrismaClient } from '@repo/db'
import { describe, expect, it, vi } from 'vitest'

import {
  activityLimits,
  draftAnswer,
  draftLookBack,
  readTurnActivity,
  shownActivity,
} from './activity.ts'

const userId = '0199a3f2-0000-7000-8000-0000000000a1'
const taskId = '0199a3f2-0000-7000-8000-0000000000b1'

type Row = { id: bigint; payload: unknown }

const turnId = '0199a3f2-0000-7000-8000-0000000000c1'

/** `rows` are the rows of the turn; `turnless` — rows of the journal written without its id. */
function setup(rows: Row[], options: { task?: boolean; turn?: boolean; turnless?: Row[] } = {}) {
  const db = {
    task: { findFirst: vi.fn(async () => (options.task === false ? null : { id: taskId })) },
    taskTurn: {
      findUnique: vi.fn(async () => (options.turn === false ? null : { id: turnId })),
    },
    taskEvent: {
      // The rows of the source past the bound of `id`, in the order asked.
      findMany: vi.fn(
        async ({
          take,
          where,
          orderBy,
        }: {
          take: number
          where: { turnId: unknown; id?: { gt?: bigint; lt?: bigint } }
          orderBy?: { id: 'asc' | 'desc' }
        }) => {
          const source = where.turnId === null ? (options.turnless ?? []) : rows
          const { gt, lt } = where.id ?? {}
          const within = source.filter(
            (row) => (gt === undefined || row.id > gt) && (lt === undefined || row.id < lt),
          )
          const ordered = orderBy?.id === 'desc' ? [...within].reverse() : within
          return ordered.slice(0, take)
        },
      ),
    },
  }
  const read = (after = '0') =>
    readTurnActivity(db as unknown as Pick<PrismaClient, 'task' | 'taskEvent' | 'taskTurn'>, {
      userId,
      taskId,
      turn: 2,
      after,
    })
  return { db, read }
}

const output = (id: bigint, events: unknown[]): Row => ({
  id,
  payload: { turn: 2, phase: 'output', cursor: { stdout: 1, stderr: 0 }, events },
})

describe('readTurnActivity', () => {
  it('reads the turn rows of the journal after the cursor, for a member of the task', async () => {
    const { db, read } = setup([])
    await read('41')
    expect(db.task.findFirst.mock.calls[0]).toEqual([
      expect.objectContaining({
        where: expect.objectContaining({
          id: taskId,
          workspace: { members: { some: { userId } } },
        }),
      }),
    ])
    expect(db.taskTurn.findUnique.mock.calls[0]).toEqual([
      expect.objectContaining({ where: { taskId_turnNo: { taskId, turnNo: 2 } } }),
    ])
    expect(db.taskEvent.findMany.mock.calls).toEqual([
      [
        expect.objectContaining({
          where: { turnId, type: 'turn.output', id: { gt: 41n } },
          orderBy: { id: 'asc' },
        }),
      ],
      [
        expect.objectContaining({
          where: {
            taskId,
            turnId: null,
            type: 'turn.output',
            id: { gt: 41n },
            payload: { path: ['turn'], equals: 2 },
          },
          orderBy: { id: 'asc' },
        }),
      ],
    ])
  })

  it('reads the rows written without the id of their turn by its number, in the order of ids', async () => {
    const { db, read } = setup([output(8n, [{ type: 'message', text: 'Второй.' }])], {
      turnless: [output(3n, [{ type: 'message', text: 'Первый.' }])],
    })
    expect(await read()).toEqual({
      events: [
        { id: '3:0', type: 'message', text: 'Первый.' },
        { id: '8:0', type: 'message', text: 'Второй.' },
      ],
      cursor: '8',
      more: false,
    })
    // A turn without its row in `task_turns`: only by the number.
    const without = setup([], {
      turn: false,
      turnless: [output(4n, [{ type: 'message', text: 'Старый.' }])],
    })
    expect((await without.read()).events).toEqual([{ id: '4:0', type: 'message', text: 'Старый.' }])
    expect(without.db.taskEvent.findMany).toHaveBeenCalledOnce()
    expect(db.taskEvent.findMany).toHaveBeenCalledTimes(2)
  })

  it('answers someone else’s task as one that does not exist', async () => {
    await expect(setup([], { task: false }).read()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('gives messages, reasoning, commands, tool calls, files and questions, and nothing else', async () => {
    const { read } = setup([
      output(7n, [
        { type: 'started', nativeSessionId: 'ses_1' },
        { type: 'message', text: 'Смотрю тему сайта.' },
        { type: 'command', command: 'ls wp-content/themes', exitCode: 0 },
        { type: 'tool_call', tool: 'raditi_site_info', ok: true },
        { type: 'reasoning', text: 'Look at the theme first.' },
        { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } },
      ]),
      output(9n, [
        { type: 'file_change', path: 'wp-content/themes/a/style.css', change: 'update' },
        { type: 'command', command: 'php -l x.php', exitCode: 255 },
        // The operator-only details of a call (plan 101, С1) never reach the client.
        {
          type: 'tool_call',
          tool: 'raditi_wp_rest',
          ok: false,
          code: 'http_404',
          durationMs: 1200,
          host: 'example.com',
        },
        { type: 'question', text: 'Какой цвет?', options: ['Синий'] },
        { type: 'failed', reason: 'provider said 500' },
        { type: 'completed' },
      ]),
    ])
    expect(await read()).toEqual({
      events: [
        { id: '7:1', type: 'message', text: 'Смотрю тему сайта.' },
        { id: '7:2', type: 'command', command: 'ls wp-content/themes', exitCode: 0 },
        { id: '7:3', type: 'tool_call', tool: 'raditi_site_info', ok: true },
        { id: '7:4', type: 'reasoning', text: 'Look at the theme first.' },
        { id: '9:0', type: 'file_change', path: 'wp-content/themes/a/style.css', change: 'update' },
        { id: '9:1', type: 'command', command: 'php -l x.php', exitCode: 255 },
        { id: '9:2', type: 'tool_call', tool: 'raditi_wp_rest', ok: false },
        { id: '9:3', type: 'question', text: 'Какой цвет?', options: ['Синий'] },
      ],
      cursor: '9',
      more: false,
    })
  })

  it('passes over an event that does not read and a row without events, and moves past them', async () => {
    const { read } = setup([
      output(3n, [{ type: 'message', text: 42 }, { type: 'command' }]),
      { id: 4n, payload: null },
      output(5n, [{ type: 'message', text: 'Готово.' }]),
    ])
    expect(await read()).toEqual({
      events: [{ id: '5:0', type: 'message', text: 'Готово.' }],
      cursor: '5',
      more: false,
    })
  })

  it('keeps the cursor where it was when there is nothing new', async () => {
    expect(await setup([]).read('12')).toEqual({ events: [], cursor: '12', more: false })
  })

  it('ends a page at its row limit and after the row that fills it', async () => {
    const many = Array.from({ length: activityLimits.rows + 1 }, (_, index) =>
      output(BigInt(index + 1), [{ type: 'message', text: `шаг ${index}` }]),
    )
    const page = await setup(many).read()
    expect(page.events).toHaveLength(activityLimits.rows)
    expect(page.cursor).toBe(String(activityLimits.rows))
    expect(page.more).toBe(true)

    const full = Array.from({ length: activityLimits.events }, () => ({
      type: 'command',
      command: 'true',
      exitCode: 0,
    }))
    const filled = await setup([
      output(1n, full),
      output(2n, [{ type: 'message', text: 'дальше' }]),
    ]).read()
    expect(filled.events).toHaveLength(activityLimits.events)
    expect(filled).toMatchObject({ cursor: '1', more: true })

    const long = 'а'.repeat(activityLimits.text)
    const wordy = await setup([
      output(1n, [{ type: 'message', text: long.slice(0, 20_000) }]),
      ...Array.from({ length: 20 }, (_, index) =>
        output(BigInt(index + 2), [{ type: 'message', text: long.slice(0, 20_000) }]),
      ),
    ]).read()
    expect(wordy.more).toBe(true)
    expect(wordy.events.length).toBeLessThan(21)

    const thoughts = await setup(
      Array.from({ length: 21 }, (_, index) =>
        output(BigInt(index + 1), [{ type: 'reasoning', text: long.slice(0, 20_000) }]),
      ),
    ).read()
    expect(thoughts.more).toBe(true)
    expect(thoughts.events.length).toBeLessThan(21)
  })
})

describe('the plan of the agent in its work (docs/plan/89-agent-todos.md, ТД8)', () => {
  const list = [
    { text: 'Найти шапку сайта', status: 'completed' },
    { text: 'Поменять телефон', status: 'in_progress' },
    { text: 'Проверить страницу', status: 'pending' },
  ] as const

  it('gives each list whole, with what the driver left out', async () => {
    const { read } = setup([
      output(3n, [
        { type: 'todo_list', items: list.slice(0, 2) },
        { type: 'message', text: 'Меняю телефон.' },
      ]),
      output(4n, [{ type: 'todo_list', items: list, omitted: { completed: 4, other: 1 } }]),
      output(5n, [{ type: 'todo_list', items: [] }]),
    ])
    expect(await read()).toEqual({
      events: [
        { id: '3:0', type: 'todo_list', items: list.slice(0, 2) },
        { id: '3:1', type: 'message', text: 'Меняю телефон.' },
        { id: '4:0', type: 'todo_list', items: list, omitted: { completed: 4, other: 1 } },
        { id: '5:0', type: 'todo_list', items: [] },
      ],
      cursor: '5',
      more: false,
    })
  })

  it('passes over a list the event schema does not take', async () => {
    const { read } = setup([
      output(1n, [
        { type: 'todo_list', items: [{ text: 'Шаг', status: 'waiting' }] },
        { type: 'todo_list', items: [{ text: '', status: 'pending' }] },
        { type: 'todo_list', items: [{ text: 'я'.repeat(301), status: 'pending' }] },
        { type: 'todo_list', items: list, omitted: { completed: -1, other: 0 } },
      ]),
    ])
    expect(await read()).toEqual({ events: [], cursor: '1', more: false })
  })

  it('counts the words of the items toward the text of a page', async () => {
    const item = (index: number) => ({ text: `${index}`.padEnd(300, 'я'), status: 'pending' })
    const long = Array.from({ length: 50 }, (_, index) => item(index))
    // 50 × 300 units a row: a page of 256 KiB holds 17 such rows and ends after the 18th.
    const rows = Array.from({ length: 30 }, (_, index) =>
      output(BigInt(index + 1), [{ type: 'todo_list', items: long }]),
    )
    const page = await setup(rows).read()
    expect(page.more).toBe(true)
    expect(page.events).toHaveLength(18)
    expect(page.cursor).toBe('18')
  })
})

describe('shownActivity', () => {
  it('does not repeat the turn’s result object as words of the agent', () => {
    expect(
      shownActivity({
        type: 'message',
        text: '{"summary":"x","client_message":"Готово","change_type":"none"}',
      }),
    ).toBeNull()
    expect(shownActivity({ type: 'message', text: '   ' })).toBeNull()
    expect(shownActivity({ type: 'message', text: 'Проверяю.' })).toEqual({
      type: 'message',
      text: 'Проверяю.',
    })
  })
})

describe('drafts of the agent', () => {
  it('gives a draft of words and of a thought as it is', () => {
    expect(shownActivity({ type: 'draft', kind: 'text', text: 'Открываю сайт' })).toEqual({
      type: 'draft',
      kind: 'text',
      text: 'Открываю сайт',
    })
    expect(shownActivity({ type: 'draft', kind: 'reasoning', text: 'Let me open' })).toEqual({
      type: 'draft',
      kind: 'reasoning',
      text: 'Let me open',
    })
  })

  it('gives of a result being written only the words of its answer so far', () => {
    const draft = (text: string) => shownActivity({ type: 'draft', kind: 'text', text })
    expect(draft('{"summary":"Открыл')).toBeNull()
    expect(draft('```json\n{"summary":"x"')).toBeNull()
    expect(draft('{"summary":"x","client_message":"Сайт \\"УКК\\" открыт.\\nНа гл')).toEqual({
      type: 'draft',
      kind: 'answer',
      text: 'Сайт "УКК" открыт.\nНа гл',
    })
    // A cut escape at the end is left out, a whole \u one is read.
    expect(draftAnswer('{"client_message":"Готово \\u0410\\')).toBe('Готово А')
    expect(draftAnswer('{"client_message":"Готово","x":1}')).toBe('Готово')
    expect(draftAnswer('{"client_message":')).toBeNull()
  })

  it('keeps of a page only the draft nothing came after', async () => {
    const { read } = setup([
      output(1n, [{ type: 'draft', kind: 'reasoning', text: 'Let' }]),
      output(2n, [{ type: 'draft', kind: 'reasoning', text: 'Let me' }]),
      output(3n, [{ type: 'reasoning', text: 'Let me open it.' }]),
      output(4n, [{ type: 'draft', kind: 'text', text: 'Откры' }]),
    ])
    const page = await read()
    expect(page.events).toEqual([
      { id: '3:0', type: 'reasoning', text: 'Let me open it.' },
      { id: '4:0', type: 'draft', kind: 'text', text: 'Откры' },
    ])
    expect(page.cursor).toBe('4')
  })
})

describe('drafts in pieces (plan 101, Б8)', () => {
  const piece = (kind: 'text' | 'reasoning', from: number, text: string) => ({
    type: 'draft',
    kind,
    from,
    text,
  })

  it('joins the pieces of a part on a page into its text', async () => {
    const { read } = setup([
      output(1n, [piece('reasoning', 0, 'Let ')]),
      output(2n, [piece('reasoning', 4, 'me ')]),
      output(3n, [piece('reasoning', 7, 'open it')]),
    ])
    expect((await read()).events).toEqual([
      { id: '3:0', type: 'draft', kind: 'reasoning', text: 'Let me open it' },
    ])
  })

  it('looks back past the cursor for the start of the part a page ends on', async () => {
    const { db, read } = setup([
      output(1n, [{ type: 'message', text: 'Готово.' }]),
      output(2n, [piece('text', 0, 'Открываю ')]),
      output(3n, [{ type: 'usage', inputTokens: 1, outputTokens: 1 }]),
      output(4n, [piece('text', 9, 'сайт ')]),
      output(5n, [piece('text', 14, 'клиента')]),
    ])
    const page = await read('4')
    expect(page.events).toEqual([
      { id: '5:0', type: 'draft', kind: 'text', text: 'Открываю сайт клиента' },
    ])
    expect(page.cursor).toBe('5')
    // The look-back reads down from the row of the first piece on the page, newest first.
    expect(db.taskEvent.findMany.mock.calls.at(-1)?.[0]).toMatchObject({
      where: { id: { lt: 5n } },
      orderBy: { id: 'desc' },
      take: draftLookBack.rows,
    })
  })

  it('gives the answer of a result written in pieces, never the object', async () => {
    const head = '{"summary":"x","client_message":"Сайт '
    const { read } = setup([
      output(1n, [piece('text', 0, head)]),
      output(2n, [piece('text', head.length, 'открыт')]),
    ])
    expect((await read('1')).events).toEqual([
      { id: '2:0', type: 'draft', kind: 'answer', text: 'Сайт открыт' },
    ])
  })

  it('starts again from a piece after a gap: a thought from there, words not at all', async () => {
    const thought = setup([
      output(1n, [piece('reasoning', 0, 'Let ')]),
      output(2n, [piece('reasoning', 9, 'open it')]),
    ])
    expect((await thought.read()).events).toEqual([
      { id: '2:0', type: 'draft', kind: 'reasoning', text: 'open it' },
    ])
    const words = setup([output(2n, [piece('text', 30, '"client_message":"x')])])
    expect((await words.read()).events).toEqual([])
  })

  it('never joins a piece across the finished event of an earlier part', async () => {
    const { read } = setup([
      output(1n, [piece('text', 0, 'Готово.')]),
      output(2n, [{ type: 'message', text: 'Готово.' }]),
      output(3n, [piece('text', 7, ' Ещё')]),
    ])
    expect((await read('2')).events).toEqual([])
  })

  it('reads a draft without an offset, journaled before, as the whole text', async () => {
    const { read } = setup([
      output(1n, [{ type: 'draft', kind: 'text', text: 'Откры' }]),
      output(2n, [piece('text', 5, 'ваю')]),
    ])
    expect((await read('1')).events).toEqual([
      { id: '2:0', type: 'draft', kind: 'text', text: 'Открываю' },
    ])
  })

  it('drops the draft once the page shows a later event', async () => {
    const { read } = setup([
      output(1n, [piece('text', 0, 'Открываю')]),
      output(2n, [{ type: 'tool_call', tool: 'webfetch', ok: true }]),
    ])
    expect((await read()).events).toEqual([
      { id: '2:0', type: 'tool_call', tool: 'webfetch', ok: true },
    ])
  })
})
