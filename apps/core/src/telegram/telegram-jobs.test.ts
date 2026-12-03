import { Buffer } from 'node:buffer'

import { DomainError } from '@repo/domain'
import type { DiagramPngRequest, DiagramPngResponse } from '@repo/domain/artifacts'
import { UnrecoverableError } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'

import {
  TELEGRAM_UPDATE_TRIES,
  TelegramDiagramPending,
  TelegramJobs,
  type TelegramJobsDeps,
} from './telegram-jobs.ts'

const TASK = '019a8f00-0000-7000-8000-000000000001'
const TURN = '019a8f00-0000-7000-8000-000000000002'
const WORKSPACE = '019a8f00-0000-7000-8000-000000000003'
/** The 8 bytes of the signature of a PNG and four more. */
const PNG_BASE64 = 'iVBORw0KGgoAAQID'

type Update = { update_id: number }

/** The tables TelegramJobs reads, in memory, and a Bot API that records what it is asked. */
function harness(options: {
  updates?: Update[]
  taken?: number[]
  session?: { externalChatId: string | null; telegramTopicId: number | null } | null
  events?: { id: bigint; type: string; payload: unknown }[]
  /** The artifacts the rows `feed.artifact` name (plan 88, Ар55). */
  artifacts?: {
    id: string
    title: string
    ownerUserId: string | null
    deletedAt: Date | null
    takenDownAt: Date | null
  }[]
  topics?: boolean
  /** The Telegram account of the chat was unlinked since. */
  unlinked?: boolean
  web?: (update: Update) => number
  status?: string
  /** The events of the journal of the turn (`turn.output`). */
  output?: unknown[]
  progressId?: number | null
  edit?: (text: string) => { ok: boolean; description?: string }
  send?: (body: Record<string, unknown>) => {
    ok: boolean
    errorCode?: number
    description?: string
  }
  /**
   * The browser worker drawing the PNG of a kept diagram (docs/plan/113, СД15); null — none
   * configured. Absent — one that answers a small PNG.
   */
  png?: ((request: DiagramPngRequest) => Promise<DiagramPngResponse>) | null
  /** The row `chatDiagramSource` reads (a `feed.result` or a `feed.question`); absent — none. */
  diagramRow?: { type: string; payload: unknown } | null
  /** The kept pictures and errors of the diagrams, by nothing: every key finds them. */
  kept?: {
    ok: boolean
    svg: string | null
    width: number | null
    height: number | null
    errorLine: number | null
  } | null
  photo?: () => { ok: boolean; errorCode?: number; description?: string }
  /** The clock of core; absent — the real one. */
  now?: Date
}) {
  const taken = new Set((options.taken ?? []).map(BigInt))
  const session =
    options.session === null
      ? null
      : {
          id: 's1',
          channel: 'telegram',
          telegramProgressId: options.progressId ?? (null as number | null),
          telegramProgressChain: null as string | null,
          ...(options.session ?? { externalChatId: '42', telegramTopicId: null }),
        }
  const edits: { messageId: number; text: string }[] = []
  const deleted: number[] = []
  const later: { chain?: string; tick?: number }[] = []
  const gone: unknown[] = []
  const sent: { chatId: string; text: string; threadId?: number; keyboard?: unknown }[] = []
  const photos: { chatId: string; bytes: Uint8Array; fileName: string; opts: unknown }[] = []
  const outbox: { type: string; payload: unknown; dedupeKey?: string }[] = []
  const queued: unknown[] = []
  const posted: number[] = []
  const prisma = {
    telegramUpdate: {
      findFirst: vi.fn(async () => {
        const max = [...taken].sort((a, b) => (a < b ? 1 : -1))[0]
        return max === undefined ? null : { updateId: max }
      }),
      createMany: vi.fn(async ({ data }: { data: { updateId: bigint }[] }) => {
        for (const row of data) taken.add(row.updateId)
        return { count: data.length }
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    task: {
      findUnique: vi.fn(async () => ({
        workspaceId: WORKSPACE,
        deletedAt: null,
        title: 'Заголовок',
        chatSession: session,
        createdById: 'u1',
      })),
      findUniqueOrThrow: vi.fn(async () => ({
        siteId: null,
        status: options.status ?? 'running',
        chatSession: session,
      })),
    },
    taskTurn: { findUnique: vi.fn(async () => ({ id: TURN })) },
    taskEvent: {
      findFirst: vi.fn(async ({ where }: { where: { type: string | { in: string[] } } }) => {
        // The row of a diagram (`chatDiagramSource`): an answer of the agent.
        if (typeof where.type === 'object')
          return options.diagramRow
            ? { ...options.diagramRow, task: { workspaceId: WORKSPACE } }
            : null
        return where.type === 'turn.output'
          ? options.output === undefined
            ? null
            : { payload: { events: options.output } }
          : { createdAt: new Date(Date.now() - 65_000) }
      }),
      findMany: vi.fn(async () =>
        (options.events ?? []).map((event) => ({
          ...event,
          createdAt: new Date('2026-11-15T09:00:00Z'),
        })),
      ),
    },
    channelIdentity: {
      findUnique: vi.fn(async () => (options.unlinked ? null : { userId: 'u1' })),
    },
    artifact: { findMany: vi.fn(async () => options.artifacts ?? []) },
    chatDiagramRender: {
      findUnique: vi.fn(async () => options.kept ?? null),
      findMany: vi.fn(async ({ where }: { where: { sourceSha256: { in: string[] } } }) =>
        options.kept
          ? where.sourceSha256.in.map((key) => ({ ...options.kept, sourceSha256: key }))
          : [],
      ),
    },
    outboxEvent: {
      createMany: vi.fn(
        async ({ data }: { data: { type: string; payload: unknown; dedupeKey?: string }[] }) => {
          // A row of the same key is skipped, as `skipDuplicates` does.
          const fresh = data.filter((row) => !outbox.some((had) => had.dedupeKey === row.dedupeKey))
          outbox.push(...fresh)
          return { count: fresh.length }
        },
      ),
    },
    chatSession: {
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (session) Object.assign(session, data)
        return session
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { telegramProgressChain?: string }
          data: Record<string, unknown>
        }) => {
          if (!session) return { count: 0 }
          if (
            where.telegramProgressChain !== undefined &&
            session.telegramProgressChain !== where.telegramProgressChain
          )
            return { count: 0 }
          Object.assign(session, data)
          return { count: 1 }
        },
      ),
    },
  }
  const bot = {
    call: vi.fn(async (_method: string, body: Record<string, unknown> | undefined) => {
      const offset = (body?.offset as number | undefined) ?? 0
      return {
        ok: true as const,
        result: (options.updates ?? []).filter((u) => u.update_id >= offset),
      }
    }),
    getMe: vi.fn(async () => ({
      ok: true as const,
      result: {
        id: 1,
        is_bot: true,
        first_name: 'Радити',
        has_topics_enabled: options.topics ?? false,
      },
    })),
    sendMessage: vi.fn(
      async (chatId: number | string, text: string, opts: Record<string, unknown> = {}) => {
        const answer = options.send?.({ chatId, text, ...opts }) ?? { ok: true }
        if (!answer.ok)
          return {
            ok: false as const,
            description: answer.description ?? 'Bad Request',
            errorCode: answer.errorCode,
          }
        sent.push({
          chatId: String(chatId),
          text,
          ...(opts.threadId === undefined ? {} : { threadId: opts.threadId as number }),
          ...(opts.inlineKeyboard === undefined ? {} : { keyboard: opts.inlineKeyboard }),
        })
        return { ok: true as const, result: { message_id: sent.length } }
      },
    ),
    sendPhoto: vi.fn(
      async (
        chatId: number | string,
        photo: { bytes: Uint8Array; fileName: string },
        opts: Record<string, unknown> = {},
      ) => {
        const answer = options.photo?.() ?? { ok: true }
        if (!answer.ok)
          return {
            ok: false as const,
            description: answer.description ?? 'Bad Request',
            errorCode: answer.errorCode,
          }
        photos.push({ chatId: String(chatId), ...photo, opts })
        return { ok: true as const, result: { message_id: 100 + photos.length } }
      },
    ),
    answerCallbackQuery: vi.fn(async () => ({ ok: true as const, result: true })),
    editMessageText: vi.fn(async (_chat: string, messageId: number, text: string) => {
      const answer = options.edit?.(text) ?? { ok: true }
      if (!answer.ok)
        return {
          ok: false as const,
          description: answer.description ?? 'Bad Request',
          errorCode: 400,
        }
      edits.push({ messageId, text })
      return { ok: true as const, result: true }
    }),
    deleteMessage: vi.fn(async (_chat: string, messageId: number) => {
      deleted.push(messageId)
      return { ok: true as const, result: true }
    }),
    sendChatAction: vi.fn(async () => ({ ok: true as const, result: true })),
    deleteForumTopic: vi.fn(async () => ({ ok: true as const, result: true })),
    createForumTopic: vi.fn(async () => ({
      ok: true as const,
      result: { message_thread_id: 77, name: 'Заголовок' },
    })),
  }
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const update = JSON.parse(String(init?.body)) as Update & { raditi_topic_gone?: unknown }
    if (update.raditi_topic_gone !== undefined) {
      gone.push(update.raditi_topic_gone)
      return new Response('{}', { status: 200 })
    }
    posted.push(update.update_id)
    expect((init?.headers as Record<string, string>)['x-telegram-bot-api-secret-token']).toBe(
      's'.repeat(40),
    )
    const status = options.web?.(update) ?? 200
    if (status === 200) taken.add(BigInt(update.update_id))
    return new Response('{}', { status })
  })
  const jobs = new TelegramJobs({
    prisma: prisma as unknown as TelegramJobsDeps['prisma'],
    bot: bot as unknown as TelegramJobsDeps['bot'],
    intake: { url: 'http://web:3000/api/webhooks/telegram', secret: 's'.repeat(40) },
    appUrl: 'https://raditi.example.ru',
    fetch: fetch as unknown as typeof globalThis.fetch,
    logger: { log: vi.fn(), warn: vi.fn() },
    later: async (job) => {
      later.push(job)
    },
    diagrams:
      options.png === null
        ? null
        : { png: vi.fn(options.png ?? (async () => ({ png: PNG_BASE64, width: 52, height: 42 }))) },
    queueDiagram: async (job) => {
      queued.push(job)
    },
    ...(options.now === undefined ? {} : { now: () => options.now! }),
  })
  return {
    jobs,
    prisma,
    bot,
    sent,
    photos,
    outbox,
    queued,
    posted,
    taken,
    session,
    edits,
    deleted,
    later,
    gone,
  }
}

describe('TelegramJobs.poll', () => {
  it('asks Telegram for the updates after the largest one taken and posts each to web in order', async () => {
    const h = harness({
      updates: [{ update_id: 10 }, { update_id: 11 }, { update_id: 12 }],
      taken: [10],
    })
    expect(await h.jobs.poll()).toBe(2)
    expect(h.bot.call).toHaveBeenCalledWith(
      'getUpdates',
      expect.objectContaining({
        offset: 11,
        timeout: 0,
        allowed_updates: ['message', 'callback_query'],
      }),
      expect.anything(),
    )
    expect(h.posted).toEqual([11, 12])
  })

  it('waits for web as long as it is away, and gives up only an update web cannot read', async () => {
    let away = true
    const h = harness({
      updates: [{ update_id: 5 }, { update_id: 6 }],
      web: () => (away ? 503 : 200),
    })
    // A deploy or the database away: the words of the client wait, however many ticks it takes.
    for (let i = 0; i < TELEGRAM_UPDATE_TRIES * 3; i++) expect(await h.jobs.poll()).toBe(0)
    expect(h.taken.has(5n)).toBe(false)
    away = false
    expect(await h.jobs.poll()).toBe(2)

    const broken = harness({
      updates: [{ update_id: 7 }, { update_id: 8 }],
      web: (u) => (u.update_id === 7 ? 400 : 200),
    })
    for (let i = 1; i < TELEGRAM_UPDATE_TRIES; i++) expect(await broken.jobs.poll()).toBe(0)
    // The last answer keeps it as taken, so the next ones go on.
    expect(await broken.jobs.poll()).toBe(1)
    expect(broken.taken.has(7n)).toBe(true)
    expect(broken.posted.at(-1)).toBe(8)
  })
})

describe('TelegramJobs.send', () => {
  it('sends the words escaped, to the topic of the task, after the spinner of the press', async () => {
    const h = harness({ session: { externalChatId: '42', telegramTopicId: 9 } })
    await h.jobs.send({
      chatId: '42',
      taskId: TASK,
      text: 'a <b> & c',
      pressId: 'p1',
      buttons: [[{ text: 'Остановить', data: `stop:${TASK}` }]],
    })
    expect(h.bot.answerCallbackQuery).toHaveBeenCalledWith('p1')
    expect(h.sent).toEqual([
      {
        chatId: '42',
        text: 'a &lt;b&gt; &amp; c',
        threadId: 9,
        keyboard: [[{ text: 'Остановить', callback_data: `stop:${TASK}` }]],
      },
    ])
  })

  it('gives up a client who blocked the bot and sends without a topic Telegram lost', async () => {
    const blocked = harness({
      send: () => ({
        ok: false,
        errorCode: 403,
        description: 'Forbidden: bot was blocked by the user',
      }),
    })
    await expect(blocked.jobs.send({ chatId: '42', text: 'x' })).rejects.toBeInstanceOf(
      UnrecoverableError,
    )
    // The client deleted the topic in Telegram: web is told, so the chat goes in the cabinet too.
    const lost = harness({
      session: { externalChatId: '42', telegramTopicId: 9 },
      send: (body) =>
        body.threadId === 9
          ? { ok: false, errorCode: 400, description: 'Bad Request: message thread not found' }
          : { ok: true },
    })
    await lost.jobs.send({ chatId: '42', taskId: TASK, text: 'x' })
    expect(lost.sent).toEqual([])
    expect(lost.gone).toEqual([{ chat_id: '42', thread_id: 9 }])
  })
})

describe('TelegramJobs.deliver', () => {
  const result = {
    id: 1n,
    type: 'feed.result',
    payload: {
      v: 1,
      turn: 2,
      message: 'Поменял **заголовок**.',
      site: 'changed',
      next: 'done',
      filesChanged: null,
      changeType: 'content',
      needsApproval: false,
      risk: 'low',
    },
  }

  it('sends the rows of the pass in the words of the cabinet, with the way to the chat', async () => {
    const h = harness({ events: [result] })
    expect(await h.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 })).toBe(
      'sent',
    )
    expect(h.prisma.taskEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ turnId: TURN, clientVisible: true }),
      }),
    )
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]!.text).toContain('Поменял <b>заголовок</b>.')
    expect(h.sent[0]!.keyboard).toEqual([
      [{ text: 'Открыть в кабинете', url: `https://raditi.example.ru/chats/${TASK}` }],
    ])
  })

  it('tells the rows of memory too (docs/plan/84-projects.md, ПР18)', async () => {
    const h = harness({
      events: [
        result,
        {
          id: 3n,
          type: 'feed.memory_change',
          payload: {
            v: 1,
            action: 'proposed',
            entryId: '0199a3f2-0000-7000-8000-0000000e0001',
            kind: 'preference',
            text: 'Блоки сезонных товаров — под шапкой',
          },
        },
      ],
    })
    await h.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 })
    expect(h.prisma.taskEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: { in: expect.arrayContaining(['feed.memory_change', 'feed.memory_left']) },
        }),
      }),
    )
    expect(h.sent.at(-1)?.text).toContain(
      'Агент предлагает запомнить: Блоки сезонных товаров — под шапкой',
    )
  })

  it('tells a change of the look with the way to the cabinet (docs/plan/109-appearance.md, §C.6)', async () => {
    const card = (id: bigint, payload: Record<string, unknown>) => ({
      id,
      type: 'feed.appearance_change',
      payload: {
        v: 1,
        changeId: `0199a3f2-0000-7000-8000-0000000c000${id}`,
        areas: [],
        preset: null,
        scheme: null,
        background: null,
        swatches: null,
        adjusted: 0,
        ...payload,
      },
    })
    const swatches = {
      light: ['#fff8ec', '#fffcf5', '#2f8f5b', '#241710'],
      dark: ['#241710', '#352217', '#2fd4a3', '#fff1de'],
    }
    const h = harness({
      events: [
        result,
        card(3n, {
          outcome: 'applied',
          areas: ['scheme', 'colors'],
          scheme: 'dark',
          background: { kind: 'solid' },
          swatches,
        }),
        card(4n, {
          outcome: 'proposed',
          reason: 'not_asked',
          areas: ['background'],
          background: { kind: 'motion', preset: 'aurora' },
          swatches,
        }),
        card(5n, { outcome: 'left', reason: 'failed' }),
      ],
    })
    await h.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 })
    expect(h.prisma.taskEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: { in: expect.arrayContaining(['feed.appearance_change']) },
        }),
      }),
    )
    const text = h.sent.map((sent) => sent.text).join('\n')
    expect(text).toContain(
      'Оформление кабинета изменено: тёмная схема и цвета. Вернуть как было можно в кабинете.',
    )
    expect(text).toContain(
      'Агент предлагает новое оформление кабинета. Посмотреть и применить можно в кабинете.',
    )
    expect(text).toContain('Оформление не изменено: ответ агента оборвался.')
    expect(h.sent.at(-1)?.keyboard).toEqual([
      [{ text: 'Открыть в кабинете', url: `https://raditi.example.ru/chats/${TASK}` }],
    ])
  })

  it('names an artifact only of the chat’s own client, another’s as «Артефакт обновлён» (plan 88, Ар55)', async () => {
    const own = '0199a3f2-0000-7000-8000-0000000a0001'
    const foreign = '0199a3f2-0000-7000-8000-0000000a0002'
    const gone = '0199a3f2-0000-7000-8000-0000000a0003'
    const row = (id: bigint, artifactId: string, kind: string, created: boolean) => ({
      id,
      type: 'feed.artifact',
      payload: { v: 1, artifactId, kind, created },
    })
    const h = harness({
      events: [
        result,
        row(3n, own, 'slides', true),
        row(4n, foreign, 'document', false),
        row(5n, gone, 'document', false),
      ],
      artifacts: [
        { id: own, title: 'Прайс', ownerUserId: 'u1', deletedAt: null, takenDownAt: null },
        { id: foreign, title: 'Чужой план', ownerUserId: 'u2', deletedAt: null, takenDownAt: null },
        {
          id: gone,
          title: 'Удалённый',
          ownerUserId: 'u1',
          deletedAt: new Date(),
          takenDownAt: null,
        },
      ],
    })
    await h.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 })
    const text = h.sent.at(-1)?.text ?? ''
    expect(text).toContain('Создана презентация «Прайс»')
    expect(text).not.toContain('Чужой план')
    expect(text).not.toContain('Удалённый')
    expect(text.match(/Артефакт обновлён/g)).toHaveLength(2)
  })

  it('offers «Продолжить» for the question of the ceiling and skips a chat not bound to Telegram', async () => {
    const h = harness({
      events: [
        {
          id: 2n,
          type: 'feed.question',
          payload: { v: 1, kind: 'ceiling', turn: 3, reason: 'step', spent: 12, held: 15, left: 3 },
        },
      ],
    })
    await h.jobs.deliver({ taskId: TASK, kind: 'limit', attempt: 1, turnNo: 3 })
    expect(h.sent.at(-1)?.keyboard).toEqual([
      [{ text: 'Продолжить', callback_data: `go:${TASK}` }],
      [{ text: 'Открыть в кабинете', url: `https://raditi.example.ru/chats/${TASK}` }],
    ])
    // A Telegram account unlinked since gets nothing of the chat (rule 1).
    const unlinked = harness({ unlinked: true, events: [result] })
    expect(
      await unlinked.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 }),
    ).toBe('skipped')
    expect(unlinked.sent).toEqual([])
    const unbound = harness({ session: null, events: [result] })
    expect(
      await unbound.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 }),
    ).toBe('skipped')
    expect(unbound.sent).toEqual([])
  })
})

describe('TelegramJobs.deliver of a row told alone (docs/plan/82-scheduled-tasks.md, Зп35)', () => {
  it('sends only that row, keeps the message of the work, and finds no row of another kind', async () => {
    const h = harness({ progressId: 9 })
    h.prisma.taskEvent.findFirst.mockResolvedValueOnce({
      id: 31n,
      type: 'feed.schedule_left',
      payload: { v: 1, action: 'create', name: 'Сводка заявок', reason: 'limit' },
      createdAt: new Date('2026-11-15T09:00:00Z'),
    } as never)
    expect(
      await h.jobs.deliver({
        taskId: TASK,
        kind: 'answered',
        attempt: 1,
        turnNo: 2,
        eventId: '31',
      }),
    ).toBe('sent')
    expect(h.prisma.taskEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 31n,
          taskId: TASK,
          clientVisible: true,
          type: {
            in: ['feed.schedule_change', 'feed.schedule_left', 'feed.mail_sent', 'feed.mail_left'],
          },
        },
      }),
    )
    // The rows of the pass are not read again, and the message of the next pass stands.
    expect(h.prisma.taskEvent.findMany).not.toHaveBeenCalled()
    expect(h.bot.deleteMessage).not.toHaveBeenCalled()
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]!.text).toContain('Задачу не удалось сохранить')
    expect(h.sent[0]!.keyboard).toEqual([
      [{ text: 'Открыть в кабинете', url: `https://raditi.example.ru/chats/${TASK}` }],
    ])

    const none = harness({})
    none.prisma.taskEvent.findFirst.mockResolvedValueOnce(null as never)
    expect(
      await none.jobs.deliver({
        taskId: TASK,
        kind: 'answered',
        attempt: 1,
        turnNo: 2,
        eventId: '32',
      }),
    ).toBe('skipped')
    expect(none.sent).toEqual([])
  })
})

describe('TelegramJobs.deliver of an email of the agent (docs/plan/107-agent-mail.md, Пч5)', () => {
  const told = async (type: string, payload: Record<string, unknown>) => {
    const h = harness({})
    h.prisma.taskEvent.findFirst.mockResolvedValueOnce({
      id: 41n,
      type,
      payload,
      createdAt: new Date('2026-11-30T09:00:00Z'),
    } as never)
    expect(
      await h.jobs.deliver({
        taskId: TASK,
        kind: 'answered',
        attempt: 1,
        turnNo: 2,
        eventId: '41',
      }),
    ).toBe('sent')
    expect(h.sent).toHaveLength(1)
    return h.sent[0]!.text
  }

  it('tells the email sent in one line, its subject escaped, never the address', async () => {
    const text = await told('feed.mail_sent', {
      v: 1,
      reservedId: '0199a000-0000-7000-8000-0000000000e1',
      subject: 'Цены <b>новые</b> & скидки',
      preview: 'Здравствуйте! Вот новые цены.',
    })
    expect(text).toBe(
      '✉️ Письмо «Цены &lt;b&gt;новые&lt;/b&gt; &amp; скидки» уходит на вашу почту.',
    )
    expect(text).not.toContain('@')
  })

  it('tells why an email was not sent', async () => {
    expect(await told('feed.mail_left', { v: 1, reason: 'limit' })).toBe(
      'Письмо не отправлено: исчерпан суточный лимит писем.',
    )
  })
})

describe('TelegramJobs.topic', () => {
  it('opens a topic for a chat of a bot with topics and keeps it, once', async () => {
    const h = harness({ topics: true })
    expect(await h.jobs.topic({ taskId: TASK })).toBe('opened')
    expect(h.bot.createForumTopic).toHaveBeenCalledWith('42', 'Заголовок')
    expect(h.sent[0]).toMatchObject({ threadId: 77, text: 'Чат «Заголовок». Отвечу здесь.' })
    expect(await h.jobs.topic({ taskId: TASK })).toBe('skipped')
  })

  it('opens none when the bot has no topics in private chats', async () => {
    const h = harness({ topics: false })
    expect(await h.jobs.topic({ taskId: TASK })).toBe('skipped')
    expect(h.bot.createForumTopic).not.toHaveBeenCalled()
  })
})

describe('TelegramJobs.progress', () => {
  const search = [{ type: 'tool_call', tool: 'raditi_search_web', ok: true }]

  it('sends the message of the work once, then edits it with what the agent does, every few seconds', async () => {
    const h = harness({ output: search })
    expect(await h.jobs.progress({ taskId: TASK })).toBe('ticked')
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]!.text).toMatch(/Агент работает · 1 мин 0[45] с\nИщет в интернете/u)
    expect(h.session!.telegramProgressId).toBe(1)
    expect(h.bot.sendChatAction).toHaveBeenCalledWith('42', 'typing', undefined)
    const next = h.later.at(-1)!
    expect(next).toMatchObject({ taskId: TASK, tick: 1, chain: h.session!.telegramProgressChain })
    expect(await h.jobs.progress({ taskId: TASK, ...next })).toBe('ticked')
    expect(h.sent).toHaveLength(1)
    expect(h.edits).toEqual([{ messageId: 1, text: expect.stringMatching(/Ищет в интернете/u) }])
  })

  it('says the plan of the work when the agent last wrote its list, escaped (docs/plan/89, ТД9)', async () => {
    const h = harness({
      output: [
        ...search,
        {
          type: 'todo_list',
          items: [
            { text: 'Собрали цены', status: 'completed' },
            { text: 'Сверяем <цены> & скидки', status: 'in_progress' },
            { text: 'Публикуем страницу', status: 'pending' },
          ],
        },
        {
          type: 'usage',
          usage: { inputUncached: 10, cacheRead: 0, cacheWrite: 0, output: 2, reasoning: 0 },
        },
      ],
    })
    expect(await h.jobs.progress({ taskId: TASK })).toBe('ticked')
    expect(h.sent[0]!.text).toMatch(
      /\nПлан: сделано 1 из 3 · сейчас: Сверяем &lt;цены&gt; &amp; скидки$/u,
    )
  })

  it('stops an older run when a newer one takes the message over, and deletes the message when the pass ends', async () => {
    const h = harness({ output: search })
    await h.jobs.progress({ taskId: TASK })
    const older = h.later.at(-1)!
    await h.jobs.progress({ taskId: TASK })
    expect(await h.jobs.progress({ taskId: TASK, ...older })).toBe('skipped')
    const done = harness({ status: 'awaiting_user', progressId: 5 })
    done.session!.telegramProgressChain = '019a8f00-0000-7000-8000-0000000000cc'
    expect(
      await done.jobs.progress({
        taskId: TASK,
        chain: '019a8f00-0000-7000-8000-0000000000cc',
        tick: 3,
      }),
    ).toBe('stopped')
    expect(done.deleted).toEqual([5])
    expect(done.later).toEqual([])
  })

  it('deletes the message of the work before the answer of the pass', async () => {
    const h = harness({
      progressId: 3,
      events: [
        {
          id: 1n,
          type: 'feed.result',
          payload: {
            v: 1,
            turn: 2,
            message: 'Готово.',
            site: 'changed',
            next: 'done',
            filesChanged: null,
            changeType: 'content',
            needsApproval: false,
            risk: 'low',
          },
        },
      ],
    })
    h.session!.telegramProgressChain = '019a8f00-0000-7000-8000-0000000000dd'
    await h.jobs.deliver({ taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 })
    expect(h.deleted).toEqual([3])
    expect(h.session!.telegramProgressChain).toBeNull()
    expect(h.sent.at(-1)?.text).toContain('Готово.')
  })
})

describe('TelegramJobs.forget', () => {
  it('deletes the topic of a chat deleted in the cabinet, and lets a gone topic be', async () => {
    const h = harness({})
    expect(await h.jobs.forget({ chatId: '42', threadId: 9 })).toBe('deleted')
    expect(h.bot.deleteForumTopic).toHaveBeenCalledWith('42', 9)
    h.bot.deleteForumTopic.mockResolvedValueOnce({
      ok: false,
      description: 'Bad Request: message thread not found',
      errorCode: 400,
    } as never)
    expect(await h.jobs.forget({ chatId: '42', threadId: 9 })).toBe('skipped')
  })
})

// A diagram in Telegram as a picture (docs/plan/113-document-diagrams.md, СД15).
describe('the diagrams of an answer in Telegram', () => {
  const flow = 'flowchart LR\n  A[Заявка] --> B{Есть товар?}'
  const answer = [
    'Вот как идёт заказ:',
    '',
    '```mermaid',
    flow,
    '```',
    '',
    'И кто кому пишет:',
    '',
    '```plantuml',
    'Клиент -> Магазин : Заказ',
    '```',
  ].join('\n')
  const resultRow = (message: string) => ({
    id: 7n,
    type: 'feed.result',
    payload: {
      v: 1,
      turn: 2,
      message,
      site: 'none',
      next: 'done',
      filesChanged: null,
      changeType: 'content',
      needsApproval: false,
      risk: 'low',
    },
  })
  const question = {
    id: 8n,
    type: 'feed.question',
    payload: {
      v: 1,
      kind: 'agent',
      turn: 2,
      intro: `Так подойдёт?\n\n\`\`\`mermaid\n${flow}\n\`\`\``,
      questions: [{ text: 'Оставить так?', options: ['Да', 'Нет'] }],
    },
  }
  const pass = { taskId: TASK, kind: 'answered' as const, attempt: 1, turnNo: 2 }

  const NOW = new Date('2026-12-03T10:00:00Z')

  it('says where each diagram is, asks core to draw them and puts the pictures after the text', async () => {
    const h = harness({ events: [resultRow(answer), question], now: NOW })
    expect(await h.jobs.deliver(pass)).toBe('sent')
    const text = h.sent.map((sent) => sent.text).join('\n')
    expect(text).toContain('Вот как идёт заказ:')
    expect(text).toContain('Схема 1 — картинкой ниже.')
    expect(text).toContain('И кто кому пишет:')
    expect(text).toContain('Схема 2 — картинкой ниже.')
    // A question of the agent with its one diagram.
    expect(text).toContain('Так подойдёт?\n\nСхема — картинкой ниже.')
    expect(text).not.toMatch(/flowchart|Клиент -&gt;|<pre>/)
    // Each row waits for its pictures from when its text was sent (СД15).
    expect(h.queued).toEqual([
      { taskId: TASK, row: '7', index: 0, of: 2, since: NOW.getTime() },
      { taskId: TASK, row: '8', index: 0, of: 1, since: NOW.getTime() },
    ])
    // Not drawn yet: core is asked to draw each text once, in this window.
    expect(h.outbox.map((row) => [row.type, (row.payload as { engine: string }).engine])).toEqual([
      ['diagram.draw', 'mermaid'],
      ['diagram.draw', 'plantuml'],
    ])
    expect(h.outbox[0]!.payload).toEqual({
      workspaceId: WORKSPACE,
      engine: 'mermaid',
      source: flow,
    })
  })

  it('puts no picture when the text did not get through', async () => {
    const h = harness({
      events: [resultRow(answer)],
      send: () => ({ ok: false, errorCode: 502, description: 'Bad Gateway' }),
    })
    await expect(h.jobs.deliver(pass)).rejects.toThrow('sendMessage')
    expect(h.queued).toEqual([])
    const gone = harness({
      events: [resultRow(answer)],
      session: { externalChatId: '42', telegramTopicId: 9 },
      send: () => ({
        ok: false,
        errorCode: 400,
        description: 'Bad Request: message thread not found',
      }),
    })
    expect(await gone.jobs.deliver(pass)).toBe('skipped')
    expect(gone.queued).toEqual([])
  })

  it('leaves the diagrams as their text without a browser worker, as before', async () => {
    const h = harness({ events: [resultRow(answer)], png: null })
    await h.jobs.deliver(pass)
    const text = h.sent.map((sent) => sent.text).join('\n')
    expect(text).toContain('<pre><code class="language-mermaid">flowchart LR')
    expect(text).not.toContain('картинкой ниже')
    expect(h.queued).toEqual([])
    expect(h.outbox).toEqual([])
  })

  it('asks for nothing a cache already holds, and leaves a blank diagram as written', async () => {
    const h = harness({
      events: [
        resultRow('Пусто:\n\n```mermaid\n\n```\n\nСхема:\n\n```mermaid\nflowchart LR\n  A\n```'),
      ],
      kept: { ok: true, svg: '<svg/>', width: 10, height: 5, errorLine: null },
      now: NOW,
    })
    await h.jobs.deliver(pass)
    const text = h.sent.map((sent) => sent.text).join('\n')
    expect(text).toContain('Схема 2 — картинкой ниже.')
    expect(text).not.toContain('Схема 1 — картинкой ниже.')
    expect(h.outbox).toEqual([])
    expect(h.queued).toEqual([{ taskId: TASK, row: '7', index: 0, of: 2, since: NOW.getTime() }])
  })

  const kept = {
    ok: true,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 5" width="10" height="5"/>',
    width: 10,
    height: 5,
    errorLine: null,
  }
  const diagramRow = { type: 'feed.result', payload: resultRow(answer).payload }

  it('sends the PNG of a kept picture with «Схема N» under it, to the topic, and no next of the last', async () => {
    const png = vi.fn(async () => ({ png: PNG_BASE64, width: 52, height: 42 }))
    const h = harness({
      session: { externalChatId: '42', telegramTopicId: 9 },
      diagramRow,
      kept,
      png,
    })
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 1, of: 2 }, false)).toBe('photo')
    expect(png).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      svg: kept.svg,
      width: 10,
      height: 5,
    })
    expect(h.photos).toHaveLength(1)
    expect(h.photos[0]).toMatchObject({
      chatId: '42',
      fileName: 'diagram-2.png',
      opts: { caption: 'Схема 2', threadId: 9 },
    })
    expect(Buffer.from(h.photos[0]!.bytes).toString('base64')).toBe(PNG_BASE64)
    expect(h.sent).toEqual([])
    expect(h.queued).toEqual([])
  })

  it('puts the next diagram of the row once one was sent, with the start of the wait of the row', async () => {
    const h = harness({ diagramRow, kept })
    const since = NOW.getTime()
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2, since }, false)).toBe(
      'photo',
    )
    expect(h.photos[0]!.opts).toMatchObject({ caption: 'Схема 1' })
    expect(h.queued).toEqual([{ taskId: TASK, row: '7', index: 1, of: 2, since }])
  })

  it('sends the line of the error and the text of a diagram that did not parse', async () => {
    const h = harness({
      diagramRow,
      kept: { ok: false, svg: null, width: null, height: null, errorLine: 2 },
    })
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2 }, false)).toBe('error')
    expect(h.photos).toEqual([])
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]!.text).toBe(
      'Схему 1 не удалось нарисовать: ошибка в строке 2.\n\n' +
        '<pre><code class="language-mermaid">flowchart LR\n  A[Заявка] --&gt; B{Есть товар?}</code></pre>',
    )
    expect(h.queued).toEqual([{ taskId: TASK, row: '7', index: 1, of: 2 }])
    const lineless = harness({
      diagramRow: question,
      kept: { ok: false, svg: null, width: null, height: null, errorLine: null },
    })
    await lineless.jobs.diagram({ taskId: TASK, row: '8', index: 0, of: 1 }, false)
    expect(lineless.sent[0]!.text).toMatch(
      /^Схему не удалось нарисовать: в тексте ошибка\.\n\n<pre>/,
    )
  })

  it('asks core to draw a picture not kept yet and waits for it by a retry', async () => {
    const h = harness({ diagramRow })
    await expect(
      h.jobs.diagram({ taskId: TASK, row: '7', index: 1, of: 2 }, false),
    ).rejects.toBeInstanceOf(TelegramDiagramPending)
    expect(h.outbox).toHaveLength(1)
    expect(h.outbox[0]).toMatchObject({
      type: 'diagram.draw',
      payload: { workspaceId: WORKSPACE, engine: 'plantuml', source: 'Клиент -> Магазин : Заказ' },
    })
    expect(h.sent).toEqual([])
    expect(h.photos).toEqual([])
    expect(h.queued).toEqual([])
  })

  it('sends the text of a diagram still not drawn on the last try, then the next one', async () => {
    const h = harness({ diagramRow })
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2 }, true)).toBe('text')
    expect(h.outbox).toEqual([])
    expect(h.sent[0]!.text).toBe(
      'Схему 1 не получилось нарисовать. Её текст:\n\n' +
        '<pre><code class="language-mermaid">flowchart LR\n  A[Заявка] --&gt; B{Есть товар?}</code></pre>',
    )
    expect(h.queued).toEqual([{ taskId: TASK, row: '7', index: 1, of: 2 }])
  })

  it('tries the PNG again while the worker is away, and sends the text on the last try', async () => {
    const away = async () => {
      throw new Error('worker away')
    }
    const h = harness({ diagramRow, kept, png: away })
    await expect(
      h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, false),
    ).rejects.toThrow('worker away')
    expect(h.sent).toEqual([])
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, true)).toBe('text')
    expect(h.sent[0]!.text).toMatch(/^Схему не получилось нарисовать\. Её текст:/)
  })

  it('sends the text at once of a picture wider than a PNG is drawn, never asking the worker', async () => {
    const png = vi.fn(async () => ({ png: PNG_BASE64, width: 52, height: 42 }))
    const h = harness({ diagramRow, kept: { ...kept, width: 22_000 }, png })
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2 }, false)).toBe('text')
    expect(png).not.toHaveBeenCalled()
    expect(h.sent[0]!.text).toMatch(/^Схему 1 не получилось нарисовать\. Её текст:/)
    expect(h.queued).toEqual([{ taskId: TASK, row: '7', index: 1, of: 2 }])
  })

  it('sends the text at once of a picture the worker refuses as a wrong request or too large', async () => {
    for (const refusal of [
      new DomainError('BAD_REQUEST', 'Invalid diagram PNG request', 400),
      new DomainError('RENDER_TOO_LARGE', 'The browser worker refused the request', 413),
    ]) {
      const h = harness({
        diagramRow,
        kept,
        png: async () => {
          throw refusal
        },
      })
      expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, false)).toBe('text')
      expect(h.sent[0]!.text).toMatch(/^Схему не получилось нарисовать\. Её текст:/)
    }
    // A busy renderer may be free by the next try.
    const busy = harness({
      diagramRow,
      kept,
      png: async () => {
        throw new DomainError('RENDER_BUSY', 'The browser worker refused the request', 503)
      },
    })
    await expect(
      busy.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, false),
    ).rejects.toThrow('refused')
    expect(busy.sent).toEqual([])
  })

  it('sends the text of a picture Telegram refused, and gives up a client who blocked the bot', async () => {
    const refused = harness({
      diagramRow,
      kept,
      photo: () => ({
        ok: false,
        errorCode: 400,
        description: 'Bad Request: PHOTO_INVALID_DIMENSIONS',
      }),
    })
    expect(await refused.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, false)).toBe(
      'text',
    )
    const blocked = harness({
      diagramRow,
      kept,
      photo: () => ({ ok: false, errorCode: 403, description: 'Forbidden: bot was blocked' }),
    })
    await expect(
      blocked.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 1 }, false),
    ).rejects.toBeInstanceOf(UnrecoverableError)
  })

  it('sends nothing to a chat no longer in Telegram, and passes over a diagram that is gone', async () => {
    const unlinked = harness({ diagramRow, kept, unlinked: true })
    expect(await unlinked.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2 }, false)).toBe(
      'skipped',
    )
    expect(unlinked.queued).toEqual([])
    const missing = harness({ diagramRow: null, kept })
    expect(await missing.jobs.diagram({ taskId: TASK, row: '7', index: 0, of: 2 }, false)).toBe(
      'skipped',
    )
    expect(missing.photos).toEqual([])
    expect(missing.queued).toEqual([{ taskId: TASK, row: '7', index: 1, of: 2 }])
  })

  it('sends the text when the browser worker is gone since the text was sent', async () => {
    const h = harness({ diagramRow, kept, png: null })
    expect(await h.jobs.diagram({ taskId: TASK, row: '7', index: 1, of: 2 }, false)).toBe('text')
    expect(h.sent[0]!.text).toContain(
      '<pre><code class="language-plantuml">Клиент -&gt; Магазин : Заказ',
    )
  })
})
