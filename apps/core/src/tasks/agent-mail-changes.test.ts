import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { AgentMailChanges, type AgentMailChangesDependencies } from './agent-mail-changes.ts'

// The letters of a turn (docs/plan/107-agent-mail.md, Пч3–Пч8), over a database of fakes.

const taskId = randomUUID()
const workspaceId = randomUUID()
const userId = randomUUID()
const APP_URL = 'https://raditi.ru'

interface Letter {
  id: string
  workspaceId: string
  userId: string
  payload: unknown
  outcome: string | null
  reason?: string
  createdAt: Date
}

interface Options {
  enabled?: boolean
  verified?: boolean
  author?: string | null
  sentToday?: number
  telegram?: boolean
  outboxFails?: boolean
}

const letterOf = (payload: unknown): Letter => ({
  id: randomUUID(),
  workspaceId,
  userId,
  payload,
  outcome: null,
  createdAt: new Date(),
})

const good = (subject = 'Сводка за неделю', body = 'Продажи выросли на 12%.') =>
  letterOf({ subject, body })

function setup(letters: Letter[], options: Options = {}) {
  const feed: { type: string; payload: unknown }[] = []
  const outbox: { topic: string; type: string; payload: unknown; dedupeKey?: string }[] = []
  const logs: string[] = []
  let eventId = 0n
  const mailReservation = {
    findMany: async ({ where }: { where: { outcome: null } }) =>
      letters.filter((row) => row.outcome === where.outcome),
    updateMany: async ({
      where,
      data,
    }: {
      where: { id?: string | { in: string[] }; outcome: null }
      data: { outcome: string; reason: string }
    }) => {
      const ids =
        typeof where.id === 'string'
          ? [where.id]
          : where.id
            ? where.id.in
            : letters.map((l) => l.id)
      const rows = letters.filter((row) => row.outcome === null && ids.includes(row.id))
      for (const row of rows) Object.assign(row, { outcome: data.outcome, reason: data.reason })
      return { count: rows.length }
    },
    count: async ({ where }: { where: { outcome?: string } }) =>
      where.outcome === 'done'
        ? (options.sentToday ?? 0) + letters.filter((row) => row.outcome === 'done').length
        : 0,
  }
  const client = {
    mailReservation,
    $executeRaw: async () => 0,
    outboxEvent: {
      createMany: async ({
        data,
      }: {
        data: { topic: string; type: string; payload: unknown; dedupeKey?: string }[]
      }) => {
        if (options.outboxFails && data[0]?.topic === 'notifications') throw new Error('down')
        const fresh = data.filter(
          (row) => !outbox.some((seen) => seen.dedupeKey && seen.dedupeKey === row.dedupeKey),
        )
        outbox.push(...fresh)
        return { count: fresh.length }
      },
    },
    taskEvent: {
      create: async ({ data }: { data: { type: string; payload: unknown } }) => {
        feed.push({ type: data.type, payload: data.payload })
        eventId += 1n
        return { id: eventId }
      },
    },
    task: {
      findUnique: async ({ select }: { select: Record<string, unknown> }) => {
        if ('createdBy' in select)
          return {
            createdBy:
              options.author === null
                ? null
                : {
                    id: options.author ?? userId,
                    email: 'owner@example.ru',
                    emailVerified: options.verified ?? true,
                  },
          }
        if ('chatSession' in select)
          return { chatSession: { channel: options.telegram ? 'telegram' : 'web' } }
        return { attempt: 1 }
      },
    },
    taskTurn: { findFirst: async () => ({ id: 'turn-1' }) },
    workspaceBuiltinMcp: {
      findMany: async () => (options.enabled === false ? [{ server: 'mail', enabled: false }] : []),
    },
  }
  // A transaction rolls back what it wrote when it throws, as PostgreSQL does.
  const $transaction = async (run: (tx: typeof client) => Promise<unknown>) => {
    const saved = {
      letters: letters.map((row) => ({ ...row })),
      feed: feed.length,
      outbox: outbox.length,
    }
    try {
      return await run(client)
    } catch (error) {
      saved.letters.forEach((row, i) => Object.assign(letters[i]!, row))
      feed.length = saved.feed
      outbox.length = saved.outbox
      throw error
    }
  }
  const db = { ...client, $transaction } as unknown as AgentMailChangesDependencies['db']
  const changes = new AgentMailChanges({
    db,
    appUrl: APP_URL,
    logger: { log: (line) => logs.push(line), warn: (line) => logs.push(line) },
  })
  return { changes, feed, outbox, logs }
}

const allowAll = () => null

describe('AgentMailChanges.apply', () => {
  it('sends a letter of a completed turn to the outbox and tells it in the chat, once', async () => {
    const letter = good()
    const { changes, feed, outbox } = setup([letter])
    await changes.apply(taskId, 2, allowAll)
    await changes.apply(taskId, 2, allowAll)

    expect(letter).toMatchObject({ outcome: 'done', reason: 'sent' })
    expect(outbox).toEqual([
      {
        topic: 'notifications',
        type: 'agent.letter',
        payload: {
          to: 'owner@example.ru',
          subject: 'Сводка за неделю',
          body: 'Продажи выросли на 12%.',
          chatUrl: `${APP_URL}/chats/${taskId}`,
          settingsUrl: `${APP_URL}/settings/builtin-mcp`,
        },
        dedupeKey: `agent.letter:${letter.id}`,
      },
    ])
    expect(feed).toEqual([
      {
        type: 'feed.mail_sent',
        payload: {
          v: 1,
          reservedId: letter.id,
          subject: 'Сводка за неделю',
          preview: 'Продажи выросли на 12%.',
        },
      },
    ])
  })

  it('sends the letters of a turn in the order reserved', async () => {
    const first = good('Первое')
    const second = good('Второе')
    const { changes, outbox } = setup([first, second])
    await changes.apply(taskId, 1, allowAll)
    expect(outbox.map((row) => (row.payload as { subject: string }).subject)).toEqual([
      'Первое',
      'Второе',
    ])
  })

  it.each([
    ['a key of the turn in the subject', good('rdt_turn_key'), 'turn'],
    [
      'a value of the client in the body',
      good('Отчёт', 'пароль от сайта: zz-client-value'),
      'value',
    ],
    ['the shape of a password', good('Доступы', 'Пароль: Qwerty123!x'), null],
    ['a private key', good('Ключ', '-----BEGIN RSA PRIVATE KEY-----\nabc'), null],
    [
      'a password deep in a long body',
      good('Отчёт', `${'Обычный текст. '.repeat(600)} Пароль: Xk9#mP2$vL ${'И ещё. '.repeat(600)}`),
      null,
    ],
  ])('refuses %s as a secret and tells no word of it', async (_case, letter, marker) => {
    const refuses = (text: string) =>
      marker === 'turn' && text.includes('rdt_turn_key')
        ? ('turn_key' as const)
        : marker === 'value' && text.includes('zz-client-value')
          ? ('client_value' as const)
          : null
    const { changes, feed, outbox, logs } = setup([letter])
    await changes.apply(taskId, 1, refuses)

    expect(letter).toMatchObject({ outcome: 'refused', reason: 'secret' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'secret' } }])
    expect(logs.join('\n')).not.toMatch(/Пароль|PRIVATE|owner@example/u)
  })

  it('sends a long body without a secret: it is read in pieces', async () => {
    const letter = good('Отчёт', 'Обычный текст отчёта. '.repeat(800).trim())
    const { changes, outbox } = setup([letter])
    await changes.apply(taskId, 1, allowAll)
    expect(letter.outcome).toBe('done')
    expect(outbox).toHaveLength(1)
  })

  it('refuses when «Почта» was turned off since the turn reserved it', async () => {
    const letter = good()
    const { changes, feed, outbox } = setup([letter], { enabled: false })
    await changes.apply(taskId, 1, allowAll)
    expect(letter).toMatchObject({ outcome: 'refused', reason: 'off' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'off' } }])
  })

  it.each([
    ['not verified', { verified: false }],
    ['gone', { author: null }],
    ['someone else now', { author: randomUUID() }],
  ] as const)('refuses when the address of the author is %s', async (_case, options) => {
    const letter = good()
    const { changes, feed, outbox } = setup([letter], options)
    await changes.apply(taskId, 1, allowAll)
    expect(letter).toMatchObject({ outcome: 'refused', reason: 'unverified' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'unverified' } }])
  })

  it('refuses a letter over the daily limit, counting the ones of this turn it sent', async () => {
    const first = good('Первое')
    const second = good('Второе')
    const { changes, feed, outbox } = setup([first, second], { sentToday: 19 })
    await changes.apply(taskId, 1, allowAll)
    expect(first.outcome).toBe('done')
    expect(second).toMatchObject({ outcome: 'refused', reason: 'limit' })
    expect(outbox).toHaveLength(1)
    expect(feed.map((row) => row.type)).toEqual(['feed.mail_sent', 'feed.mail_left'])
    expect(feed[1]?.payload).toEqual({ v: 1, reason: 'limit' })
  })

  it('closes every letter failed when the values of the client could not be read', async () => {
    const letter = good()
    const { changes, feed, outbox } = setup([letter])
    await changes.apply(taskId, 1, null)
    expect(letter).toMatchObject({ outcome: 'failed', reason: 'unchecked' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'failed' } }])
  })

  it('closes a letter whose payload is not one failed', async () => {
    const letter = letterOf({ subject: 'Тема', body: 'Текст', to: 'evil@example.ru' })
    const { changes, feed, outbox } = setup([letter])
    await changes.apply(taskId, 1, allowAll)
    expect(letter).toMatchObject({ outcome: 'failed', reason: 'invalid' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'failed' } }])
  })

  it('rolls the letter back when the outbox fails, and tells it failed', async () => {
    const letter = good()
    const { changes, feed, outbox } = setup([letter], { outboxFails: true })
    await changes.apply(taskId, 1, allowAll)
    expect(letter).toMatchObject({ outcome: 'failed', reason: 'failed' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([{ type: 'feed.mail_left', payload: { v: 1, reason: 'failed' } }])
  })

  it('sends each row to a chat bound to Telegram, on its own', async () => {
    const sent = good()
    const refused = good('Доступы', 'Пароль: Qwerty123!x')
    const { changes, outbox } = setup([sent, refused], { telegram: true })
    await changes.apply(taskId, 3, allowAll)
    const telegram = outbox.filter((row) => row.topic === 'telegram')
    expect(telegram.map((row) => row.payload)).toEqual([
      { taskId, kind: 'answered', attempt: 1, turnNo: 3, eventId: '1' },
      { taskId, kind: 'answered', attempt: 1, turnNo: 3, eventId: '2' },
    ])
  })

  it('writes nothing for a chat not bound to Telegram', async () => {
    const { changes, outbox } = setup([good()])
    await changes.apply(taskId, 1, allowAll)
    expect(outbox.filter((row) => row.topic === 'telegram')).toEqual([])
  })

  it('logs codes only, never the address or the words of a letter', async () => {
    const { changes, logs } = setup([good('Секретная тема', 'Текст письма')])
    await changes.apply(taskId, 1, allowAll)
    expect(logs.join('\n')).not.toMatch(/owner@example|Секретная|Текст письма/u)
  })
})

describe('AgentMailChanges.fail', () => {
  it('closes the letters of a failed pass unsent and tells each, once', async () => {
    const first = good()
    const second = good()
    const { changes, feed, outbox } = setup([first, second])
    await changes.fail(taskId, 4)
    await changes.fail(taskId, 4)
    expect(first).toMatchObject({ outcome: 'failed', reason: 'failed' })
    expect(second).toMatchObject({ outcome: 'failed', reason: 'failed' })
    expect(outbox).toEqual([])
    expect(feed).toEqual([
      { type: 'feed.mail_left', payload: { v: 1, reason: 'failed' } },
      { type: 'feed.mail_left', payload: { v: 1, reason: 'failed' } },
    ])
  })

  it('tells nothing of a pass without letters', async () => {
    const { changes, feed } = setup([])
    await changes.fail(taskId, 4)
    await changes.apply(taskId, 4, allowAll)
    expect(feed).toEqual([])
  })
})
