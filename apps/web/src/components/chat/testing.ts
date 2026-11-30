import { serverCommandIds } from '@repo/domain/chat/chat-commands'
import type { FeedAgentCommandId, FeedCommandId, TaskStatus } from '@repo/domain'

import type { CommandVerdict, DialogFeed, FeedHead, FeedRow } from './chat-types'

// Answers of `task.feed` for the component tests: a dialog of the kofeinya «Крошка» whose agent
// changes the price of a cappuccino. And the rules of the page as a browser of a given width reads
// them (`declared`): jsdom applies no media query.

export const TASK_ID = '0199a3f2-5d1c-7b3e-9c41-2f6a8d0e4b17'
export const SITE_ID = '0199a3f2-0000-7000-8000-000000000001'
export const AUTHOR_ID = '0199a3f2-0000-7000-8000-0000000000a1'
export const REQUEST_ID = '0199a3f2-0000-7000-8000-0000000000b1'
export const CANDIDATE_ID = '0199a3f2-0000-7000-8000-0000000000c1'
export const RELEASE_ID = '0199a3f2-0000-7000-8000-0000000000d1'

/**
 * Every command available, or refused with the reasons given. «Отменить выпуск» and «Попробовать
 * ещё» are listed only when they are named (`{ undo: null }` — available): a dialog that installed
 * nothing, or has no failure to retry, does not list them (dialog-view.tsx).
 */
export function verdicts(
  refused: Partial<Record<CommandVerdict['id'], CommandVerdict['refusal']>> = {},
): CommandVerdict[] {
  const closed = { turn_undo: 'nothing_to_undo', turn_redo: 'nothing_to_redo', ...refused } as const
  return serverCommandIds.map((id) => {
    const refusal = closed[id] ?? null
    return { id, available: refusal === null, refusal }
  })
}

export function taskHead(patch: Partial<FeedHead> = {}): FeedHead {
  return {
    id: TASK_ID,
    title: 'Поменять цену капучино',
    status: 'queued',
    attempt: 1,
    turnNo: 0,
    waiting: null,
    held: false,
    canRetry: false,
    workingSince: '2026-10-17T09:00:00.000Z',
    runningSince: null,
    requirements: { repository: false, browser: false },
    effort: 'high',
    model: 'glm-5.3',
    project: null,
    quick: false,
    ...patch,
  }
}

export function feedAnswer(
  patch: Partial<Omit<DialogFeed, 'task'>> & { status?: TaskStatus; task?: Partial<FeedHead> } = {},
): DialogFeed {
  const { status, task, ...rest } = patch
  return {
    task: taskHead({ ...(status ? { status } : {}), ...task }),
    browser: null,
    commands: verdicts(),
    events: [],
    cursor: '0',
    more: false,
    ...rest,
  }
}

let at = Date.parse('2026-10-17T09:00:00.000Z')
/** The time of the next row: a minute after the one before. */
const nextAt = () => new Date((at += 60_000)).toISOString()

export function requestRow(id: string, text = 'Поменяйте цену капучино на 290 ₽'): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.request',
    kind: 'first',
    text,
    authorId: AUTHOR_ID,
    requestId: REQUEST_ID,
  }
}

export function stepRow(id: string, turn: number, step: 'work' | 'save' = 'work'): FeedRow {
  return { id, at: nextAt(), type: 'feed.step', turn, attempt: 1, step }
}

export function resultRow(
  id: string,
  turn: number,
  message = 'Поменял цену капучино на 290 ₽.',
): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.result',
    turn,
    message,
    site: 'unchanged',
    next: 'awaiting_approval',
    filesChanged: null,
    changeType: 'content',
    needsApproval: true,
    risk: 'low',
  }
}

export function candidateRow(id: string, turn: number, revision = 1): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.candidate',
    turn,
    revision,
    version: 'v1.4.0',
    bump: 'minor',
    files: { added: 1, modified: 2, deleted: 0 },
    media: 1,
    records: 3,
  }
}

export function agentQuestionRow(
  id: string,
  turn: number,
  questions = ['Какую цену поставить?'],
): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.question',
    kind: 'agent',
    turn,
    intro: 'Уточните, пожалуйста.',
    questions: questions.map((text) => ({ text, options: [] })),
  }
}

export function ceilingRow(id: string, turn: number, reason: 'step' | 'credits' = 'step'): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.question',
    kind: 'ceiling',
    turn,
    reason,
    spent: 18,
    held: 20,
    left: 2,
  }
}

export function commandRow(id: string, command: FeedCommandId): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.request',
    kind: 'command',
    command,
    authorId: AUTHOR_ID,
    requestId: REQUEST_ID,
  }
}

/** A command the agent carries out (docs/plan/61-chats-first.md, §5.2). */
export function agentCommandRow(id: string, command: FeedAgentCommandId = 'init'): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.request',
    kind: 'agent_command',
    command,
    authorId: AUTHOR_ID,
    requestId: REQUEST_ID,
  }
}

/** A scheduled task the agent created at the end of a turn (docs/plan/82-scheduled-tasks.md, Зп35). */
export const SCHEDULE_ID = '0199a3f2-0000-7000-8000-0000000000a7'

export function scheduleChangeRow(
  id: string,
  patch: Partial<Extract<FeedRow, { type: 'feed.schedule_change' }>> = {},
): Extract<FeedRow, { type: 'feed.schedule_change' }> {
  return {
    id,
    at: nextAt(),
    type: 'feed.schedule_change',
    action: 'created',
    scheduleId: SCHEDULE_ID,
    name: 'Сводка курсов',
    instructions: 'Пришли курс доллара, евро и юаня по ЦБ и насколько он изменился со вчера.',
    triggers: [{ kind: 'weekdays', time: '08:00' }],
    timezone: 'Europe/Moscow',
    nextRunAt: '2026-11-16T05:00:00.000Z',
    effort: 'low',
    notify: true,
    ...patch,
  }
}

/** A change of a task the agent reserved that did not come true (Зп35). */
export function scheduleLeftRow(
  id: string,
  patch: Partial<Extract<FeedRow, { type: 'feed.schedule_left' }>> = {},
): Extract<FeedRow, { type: 'feed.schedule_left' }> {
  return {
    id,
    at: nextAt(),
    type: 'feed.schedule_left',
    action: 'create',
    name: 'Идеи для постов',
    reason: 'limit',
    ...patch,
  }
}

/** An email the agent sent to the chat author (docs/plan/107-agent-mail.md, Пч5). */
export function mailSentRow(
  id: string,
  patch: Partial<Extract<FeedRow, { type: 'feed.mail_sent' }>> = {},
): Extract<FeedRow, { type: 'feed.mail_sent' }> {
  return {
    id,
    at: nextAt(),
    type: 'feed.mail_sent',
    reservedId: '0199a000-0000-7000-8000-0000000000d1',
    subject: 'Отчёт о продажах за неделю',
    preview: 'Здравствуйте! Выручка за неделю выросла на 12 %…',
    ...patch,
  }
}

/** An email the agent reserved that was not sent (Пч4). */
export function mailLeftRow(
  id: string,
  patch: Partial<Extract<FeedRow, { type: 'feed.mail_left' }>> = {},
): Extract<FeedRow, { type: 'feed.mail_left' }> {
  return { id, at: nextAt(), type: 'feed.mail_left', reason: 'limit', ...patch }
}

/** A pass that failed and left the chat open: the client writes «продолжи» (28.10.2026). */
export function failureRow(id: string, turn: number): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.failure',
    turn,
    code: 'technical',
    site: 'unchanged',
    credits: 'returned',
    next: 'awaiting_user',
  }
}

/** The candidate head of a dialog that waits with revision 1. */
export const candidateHead = {
  id: CANDIDATE_ID,
  revision: 1,
  status: 'current' as const,
  counts: { files: { added: 1, modified: 2, deleted: 0 }, media: 1, records: 3 },
  proposedVersion: 'v1.4.0',
  checks: { pending: 0, passed: 2, failed: 0, stale: 0 },
}

// A task in the browser (docs/plan/57-browser-tasks.md): the agent adds a news post on the site of
// the kofeinya through its admin pages, and the client signs in there when asked.

export const SESSION_ID = '0199a3f2-0000-7000-8000-0000000000e1'
export const ATTACHMENT_ID = '0199a3f2-0000-7000-8000-0000000000f1'

/** The head of a task in the browser with its open session, under the agent. */
export function browserAnswer(
  patch: Omit<NonNullable<Parameters<typeof feedAnswer>[0]>, 'browser'> & {
    browser?: Partial<FeedBrowserHead> | null
  } = {},
): DialogFeed {
  const { browser, task, ...rest } = patch
  return feedAnswer({
    status: 'running',
    commands: verdicts(
      Object.fromEntries(
        serverCommandIds.filter((id) => id !== 'cancel').map((id) => [id, 'busy' as const]),
      ),
    ),
    ...rest,
    task: {
      title: 'Новость о летней веранде',
      turnNo: 1,
      runningSince: '2026-10-17T09:01:00.000Z',
      requirements: { repository: false, browser: true },
      ...task,
    },
    browser:
      browser === null
        ? null
        : {
            sessionId: SESSION_ID,
            status: 'ready',
            controller: 'agent',
            help: null,
            closeReason: null,
            ...browser,
          },
  })
}

export type FeedBrowserHead = NonNullable<DialogFeed['browser']>

export function browserQuestionRow(
  id: string,
  turn: number,
  reason: 'login' | 'captcha' | 'confirm' | 'other' | 'control' | 'unconfirmed' = 'login',
  message?: string,
): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.question',
    kind: 'browser',
    turn,
    reason,
    ...(message === undefined ? {} : { message }),
  }
}

export function resumeRow(id: string): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.request',
    kind: 'resume',
    authorId: AUTHOR_ID,
    requestId: REQUEST_ID,
  }
}

/** The result of a task in the browser: one post the platform read on the site. */
export function browserResultRow(id: string, turn: number): FeedRow {
  return {
    id,
    at: nextAt(),
    type: 'feed.result',
    turn,
    message: 'Опубликовал новость о летней веранде.',
    site: 'changed',
    next: 'done',
    filesChanged: null,
    changeType: 'content',
    needsApproval: false,
    risk: 'low',
    objects: [
      {
        kind: 'post',
        title: 'Открыли летнюю веранду',
        status: 'published',
        url: 'https://kroshka.example/novosti/veranda/',
        editUrl: 'https://kroshka.example/wp-admin/post.php?post=128&action=edit',
      },
    ],
  }
}

/**
 * The value of `property` that the rules of the page give `element` on a screen `width` px wide:
 * of the rules whose selector matches it — at the top level, or in a media query of a `min-width`
 * the width reaches —, the last one says it, as the cascade decides between rules of one weight.
 * MUI lets a menu item shrink to its content from `sm` up by a media query of its own, which a
 * browser applies and jsdom does not: a test reads the height a browser would give it.
 */
export function declared(element: Element, property: string, width: number): string | null {
  let value: string | null = null
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        const least = /^\(min-width:\s*(\d+)px\)$/.exec(rule.media.mediaText.trim())
        if (least !== null && Number(least[1]) <= width) visit(rule.cssRules)
      } else if (rule instanceof CSSStyleRule) {
        const own = rule.style.getPropertyValue(property)
        if (own !== '' && element.matches(rule.selectorText)) value = own
      }
    }
  }
  for (const sheet of Array.from(document.styleSheets)) visit(sheet.cssRules)
  return value
}
