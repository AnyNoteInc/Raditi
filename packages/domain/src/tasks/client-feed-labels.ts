import { pluralRu } from '../plural.ts'
import type { PreviewUnavailableReason, VersionBump } from './feed-history.ts'
import type { ScheduleChangeAction, ScheduleLeftReason } from '../schedule/feed.ts'
import type {
  FeedRedoPayload,
  FeedRewindPayload,
  FeedBrowserReason,
  FeedCancelledBy,
  FeedCeilingReason,
  FeedCommandId,
  FeedCreditsState,
  FeedEditPayload,
  FeedFailurePayload,
  FeedFileLeftPayload,
  FeedObjectKind,
  FeedObjectStatus,
  FeedReleaseOutcome,
  FeedReleaseReason,
  FeedResultPayload,
  FeedUpdateOutcome,
  FeedUndoReason,
  FeedStep,
  TaskWaitingReason,
} from './client-feed.ts'
import type { FeedFailureCode } from './client-feed-failures.ts'
import type { TaskStatus } from './task-status.ts'
import {
  repoActionText,
  repoLeftTexts,
  type RepoActionKind,
  type RepoActionState,
} from '../repo/feed.ts'
import { vkRefusalText } from '../vk/errors.ts'
import type { AppearanceArea } from '../appearance/feed.ts'
import { backgroundKindNames, motionPresetNames, patternNames } from '../appearance/catalog.ts'
import { appearancePresets } from '../appearance/presets.ts'
import type {
  AppearancePresetId,
  AppearanceScheme,
  BackgroundKind,
  MotionPresetId,
  PatternId,
} from '../appearance/schema.ts'
import type { VkActionKind, VkActionState } from '../vk/feed.ts'
import type { MailLeftReason } from '../agent-mail/feed.ts'
import { agentMailLimits } from '../agent-mail/limits.ts'

export type { MailLeftReason, VkActionKind, VkActionState }
// The line of the platform below an answer (`feed.facts`, plan 101, С2): its words live with it.
export { feedFactsText } from './feed-facts.ts'

/**
 * What the platform itself says in a dialog — the catalogue the feed design calls
 * `feed-texts.ts` (docs/research/2026-10-client-feed/feed-design.md: «Подписи статусов»,
 * «Что такое „шаг“», «Причины сбоя для клиента» — the phrases about the site and the credits,
 * «Версии записей», «Экраны, которых нет на макетах»). The failure reasons live next door, in
 * client-feed-failures.ts.
 *
 * A feed row stores a code; the Russian text is chosen here when the row is shown, so a
 * corrected wording also reaches old rows. The texts are for the web cabinet and, later, for
 * Telegram: no markup, nothing but words. Besides the plural of a noun (`plural.ts`, which
 * imports nothing), types only are imported, so the module carries no other runtime dependency.
 */

export { pluralRu }

// Thousands are set apart with a no-break space, so a number never wraps: «2 500».
const groupDigits = (count: number): string =>
  String(Math.trunc(count)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

// ---------------------------------------------------------------------------------------------
// Statuses and stages
// ---------------------------------------------------------------------------------------------

/** The word of a status in the header of a dialog and in the list — spec §7. */
export const taskStatusLabel: Readonly<Record<TaskStatus, string>> = Object.freeze({
  queued: 'Подготовка агента',
  preparing: 'Подготовка агента',
  running: 'Агент работает',
  awaiting_user: 'Нужен ваш ответ',
  awaiting_approval: 'Ждёт вашего решения',
  deploying: 'Выкладываем',
  verifying: 'Проверяем',
  done: 'Готово',
  failed: 'Не получилось',
  rolled_back: 'Вернули как было',
  cancelled: 'Отменено',
})

/**
 * The word of a dialog that waits for nothing — the agent answered and asked no question
 * (`awaiting_user` after a `feed.result`; owner's answer of 26.10.2026: «ожидает ввода также не
 * нужно», a chat like Claude Code) — in place of «Нужен ваш ответ»; the list has no hint for it.
 */
export const taskAnsweredLabel = 'Агент ответил'

/**
 * The same dialog right after `/undo`: it waits for nothing either, but the answer it would name
 * was just taken back (docs/plan/61-chats-first.md, §9, question 18: a text the owner has not seen).
 */
export const taskRewoundLabel = 'Запрос отменён'

/**
 * The word of an open dialog whose last pass failed (owner's request of 06.11.2026: «не вноси в
 * ждёт вашего подтверждения… просто помечай, что упало с ошибкой»): in place of «Нужен ваш ответ»
 * and «Ждёт вашего решения», which are for a question and a decision. The list has no hint for it.
 */
export const taskFailedLabel = 'Ошибка'

/** The second line of a dialog in the list; null — the status has none. */
export const taskStatusListHint: Readonly<Record<TaskStatus, string | null>> = Object.freeze({
  queued: null,
  preparing: null,
  running: null,
  awaiting_user: 'Ответьте агенту',
  awaiting_approval: 'Посмотрите и примените',
  deploying: null,
  verifying: null,
  done: null,
  failed: null,
  rolled_back: null,
  cancelled: null,
})

/**
 * Groups of the list: `awaiting` gathers `awaiting_user` and `awaiting_approval`, except a dialog
 * the agent answered and one whose last pass failed.
 */
export const taskListGroupLabel = Object.freeze({
  awaiting: 'Ждёт вашего решения',
  today: 'Сегодня',
  earlier: 'Ранее',
})

/** Nouns: the same words read as «in progress» and as «done». */
export const feedStepLabel: Readonly<Record<FeedStep, string>> = Object.freeze({
  code: 'Загружаем код проекта',
  work: 'Работа над задачей',
  save: 'Сохранение работы',
  site: 'Работа с содержимым сайта',
  files: 'Правки в файлах сайта',
})

// ---------------------------------------------------------------------------------------------
// The live block: drawn from the head of the task, never stored
// ---------------------------------------------------------------------------------------------

const FEED_QUEUED_TEXT =
  'Агент скоро возьмётся за работу. Страницу можно закрыть — результат появится в этом чате.'

/** Why the task waits in the queue, by `tasks.waiting`. */
export const feedWaitingText: Readonly<Record<TaskWaitingReason, string>> = Object.freeze({
  agents:
    'Ваша задача в очереди: сейчас все мощности ИИ-агента заняты. Начнём, как только возьмёмся — результат появится в этом чате.',
  site: 'На сайте сейчас идёт другая работа. Начнём, когда она закончится.',
})

/**
 * The text of the live block of a `queued` task. A chat without a site waits for nobody's work
 * on one: what its lease is held by is its own pass ending.
 */
export const feedQueuedText = (waiting: TaskWaitingReason | null, withSite = true): string =>
  waiting === null || (waiting === 'site' && !withSite)
    ? FEED_QUEUED_TEXT
    : feedWaitingText[waiting]

/**
 * The text under the heading of the live block. `deploying`, `verifying` and `rolled_back`
 * have none: their block is the status label alone.
 */
export const feedLiveText = Object.freeze({
  preparing: 'Готовим рабочее место для агента. На сайте пока ничего не меняется.',
  running:
    'Агент работает в своём изолированном облаке. Обычно это занимает до 20 минут. Страницу можно закрыть — результат появится в этом чате.',
  /** `held` of the head while the task is `running`: in place of the stages and the timer. */
  held: 'При работе с сайтом произошёл сбой, мы его разбираем. Страницу можно закрыть — результат появится в этом чате.',
  /** The same of a chat without a site (docs/plan/61-chats-first.md, К18). */
  heldNoSite:
    'Произошёл сбой, мы его разбираем. Страницу можно закрыть — результат появится в этом чате.',
  /** A task in the browser while the agent works in it (docs/plan/57-browser-tasks.md). */
  browser:
    'Агент работает в браузере задачи — за ним можно наблюдать. Страницу можно закрыть — результат появится в этом чате.',
  /** A task in the browser while the customer controls it. */
  browserControl: 'Вы управляете браузером, агент ждёт.',
})

/** Time of work as the timer shows it: «2 мин 14 с»; under a minute — «14 с». */
export function feedDurationText(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const minutes = Math.floor(whole / 60)
  const rest = `${whole % 60} с`
  return minutes === 0 ? rest : `${minutes} мин ${rest}`
}

/** The one line a finished turn folds its stages into. */
export const feedWorkedText = (seconds: number): string =>
  `Агент работал ${feedDurationText(seconds)}`

// ---------------------------------------------------------------------------------------------
// Outcomes: what is known about the site and about the credits
// ---------------------------------------------------------------------------------------------

type EndedSite = FeedFailurePayload['site']
type ResultSite = FeedResultPayload['site']

/**
 * The second sentence of a failure and of a cancellation, by the trusted `site`; null — a chat
 * without a site, where nothing was done in its browser, has none.
 */
export const feedEndedSiteText: Readonly<Record<EndedSite, string | null>> = Object.freeze({
  unchanged: 'На сайте ничего не изменилось.',
  restored: 'Правки, которые агент успел внести, мы вернули — сайт такой же, как до задачи.',
  check:
    'Часть правок могла остаться на сайте. Откройте сайт и проверьте; если что-то не так — напишите нам.',
  none: null,
  elsewhere: 'То, что агент сделал на других сайтах, осталось.',
})

const SITE_MAY_HAVE_CHANGED =
  'Часть правок могла попасть на сайт. Откройте сайт и проверьте; если что-то не так — напишите нам.'

/**
 * The line about the site under «Готово»; null — the agent answered without changing it, or the
 * chat has no site.
 */
export const feedDoneSiteText: Readonly<Record<ResultSite, string | null>> = Object.freeze({
  unchanged: null,
  changed: 'Правка уже на сайте.',
  check: SITE_MAY_HAVE_CHANGED,
  none: null,
})

/** The line about the site on the «Что изменится» card of `awaiting_approval`. */
export const feedApprovalSiteText: Readonly<Record<ResultSite, string | null>> = Object.freeze({
  unchanged: 'На сайте пока ничего не изменилось.',
  changed: 'Правки текста уже на сайте. Изменения в файлах ждут вашего решения.',
  check: SITE_MAY_HAVE_CHANGED,
  none: null,
})

/**
 * What stays after `/undo`, by what the whole task left (`feed.rewind`): the second sentence of its
 * row; null — nothing.
 */
const feedRewindSiteText: Readonly<Record<FeedRewindPayload['site'], string | null>> =
  Object.freeze({
    unchanged: null,
    check: 'То, что агент сделал на сайте через браузер, осталось: проверьте сайт.',
    none: null,
    elsewhere: feedEndedSiteText.elsewhere,
  })

/** The row of `/undo` in the feed. */
export function feedRewindText(row: Pick<FeedRewindPayload, 'files' | 'site'>): string {
  const undone = row.files ? 'Переписка и файлы возвращены.' : 'Последний запрос отменён.'
  const site = feedRewindSiteText[row.site]
  return site === null ? undone : `${undone} ${site}`
}

/** The row of `/redo` in the feed. */
export const feedRedoText = (row: Pick<FeedRedoPayload, 'files'>): string =>
  row.files ? 'Отменённый запрос и его файлы возвращены.' : 'Отменённый запрос возвращён.'

/**
 * The row after the files of a turn when not all of them came (`feed.file_left`): what the agent
 * said of its files may not be so. It says what to ask for, and never why — a refusal may be a
 * secret the agent copied into a file.
 */
export function feedFileLeftText(row: Pick<FeedFileLeftPayload, 'reason' | 'count'>): string {
  const ask = 'Попросите агента сделать файл ещё раз: одним файлом, с обычным названием, без папок.'
  if (row.reason === 'refused') return `Файлы агента не удалось приложить к чату. ${ask}`
  const left =
    row.count > 0
      ? `${groupDigits(row.count)} ${pluralRu(row.count, 'файл', 'файла', 'файлов')} из подготовленных агентом не удалось приложить к чату.`
      : 'Часть файлов агента не удалось приложить к чату.'
  return `${left} ${ask}`
}

/**
 * A page the agent named did not get its version (`feed.page_left`, docs/plan/69-pages.md, Ст6):
 * the address the agent gave answers nothing new. Never why: a refusal may be a secret.
 */
export function feedPageLeftText(row: {
  reason: 'missing' | 'refused' | 'failed' | 'changed'
  of?: 'file' | 'change' | undefined
}): string {
  if (row.of === 'file')
    return row.reason === 'missing'
      ? 'Общий файл сайта не удалось сохранить: его не оказалось среди файлов агента. Попросите агента положить файл ещё раз.'
      : 'Общий файл сайта не удалось сохранить. Попросите агента положить файл ещё раз.'
  if (row.of === 'change' && row.reason !== 'changed')
    return 'Агент не смог изменить страницу, как собирался: на ней ничего не поменялось. Попросите его повторить.'
  if (row.reason === 'changed')
    return 'Страница изменилась, пока агент работал, и его правка к ней не применилась. Попросите агента перечитать страницу и повторить.'
  if (row.reason === 'missing')
    return 'Страницу не удалось опубликовать: её файла не оказалось среди файлов агента. Попросите его опубликовать страницу ещё раз.'
  return 'Страницу не удалось опубликовать. Попросите агента опубликовать её ещё раз.'
}

/**
 * What the agent did to a page at the end of its turn (`feed.page_change`,
 * docs/plan/73-pages-sites.md, Дер27): «Агент перенёс в корзину «Цены» и 3 вложенные страницы».
 */
export function feedPageChangeText(row: {
  title: string
  change: 'trashed' | 'restored' | 'updated'
  pages: number
}): string {
  const below = row.pages - 1
  const more =
    below > 0
      ? ` и ${groupDigits(below)} ${pluralRu(below, 'вложенную страницу', 'вложенные страницы', 'вложенных страниц')}`
      : ''
  if (row.change === 'trashed')
    return `Агент перенёс в корзину «${row.title}»${more}. 30 дней её можно вернуть.`
  if (row.change === 'restored') return `Агент вернул из корзины «${row.title}»${more}.`
  return `Агент изменил страницу «${row.title}».`
}

/**
 * What the end of a pass did with a note of memory (`feed.memory_change`, docs/plan/84-projects.md,
 * ПР18, §4.4): «Запомнено: …», or a proposal the client saves or drops in the cabinet.
 */
export function feedMemoryChangeText(row: {
  action: 'saved' | 'proposed' | 'updated' | 'update_proposed' | 'forgotten' | 'forget_proposed'
  text: string
}): string {
  switch (row.action) {
    case 'saved':
      return `Запомнено: ${row.text}`
    case 'proposed':
      return `Агент предлагает запомнить: ${row.text}`
    case 'updated':
      return `Запись памяти изменена: ${row.text}`
    case 'update_proposed':
      return `Агент предлагает изменить запись: ${row.text}`
    case 'forgotten':
      return `Забыто: ${row.text}`
    case 'forget_proposed':
      return `Агент предлагает забыть: ${row.text}`
  }
}

/**
 * A note of memory the end of a pass did not keep (`feed.memory_left`, ПР18): never its text — it
 * may be a secret.
 */
export function feedMemoryLeftText(row: {
  action: 'save' | 'update' | 'forget'
  reason: 'secret' | 'limit' | 'version' | 'not_found' | 'off' | 'failed'
}): string {
  const head =
    row.action === 'save'
      ? 'Не запомнено'
      : row.action === 'update'
        ? 'Запись памяти не изменена'
        : 'Запись памяти не забыта'
  const why = {
    secret: 'похоже, в записи пароль, ключ или значение переменной',
    limit: 'в памяти уже 40 записей — удалите ненужные',
    version: 'запись уже изменили — попросите агента посмотреть память снова',
    not_found: 'такой записи в памяти этого чата больше нет',
    off: 'память агента выключена в настройках',
    failed: 'попросите агента повторить',
  }[row.reason]
  return `${head}: ${why}.`
}

/**
 * What a turn left in the chat's branch (`feed.repo_changes`, docs/plan/84-projects.md, ПР26): the
 * line of the card «Изменения в ветке» — the branch and «N файлов · +A −D».
 */
export function feedRepoChangesText(row: {
  branch: string
  files: number
  additions: number
  deletions: number
}): string {
  const files = pluralRu(row.files, 'файл', 'файла', 'файлов')
  return `Изменения в ветке ${row.branch}: ${row.files} ${files} · +${row.additions} −${row.deletions}`
}

/** Changes a turn did not keep (`feed.repo_left`, ПР12): the paths without values. */
export function feedRepoLeftText(row: {
  reason: keyof typeof repoLeftTexts
  paths?: readonly string[]
}): string {
  const paths = row.paths?.length ? `: ${row.paths.join(', ')}` : ''
  return `${repoLeftTexts[row.reason]}${paths}.`
}

/** The agent proposes a merge request (`feed.repo_proposal`, ПР14). */
export function feedRepoProposalText(row: { title: string }): string {
  return `Агент предлагает открыть запрос на слияние: «${row.title}»`
}

/** What a button of the client did (`feed.repo_action`, ПР13). */
export function feedRepoActionText(row: { kind: RepoActionKind; state: RepoActionState }): string {
  // The row has no adapter to write the number with (`!37`, `#37`, ПР3): the card links it.
  return `${repoActionText(row, null)}.`
}

/** The card of a VK proposal (`feed.vk_proposal`, docs/plan/99-vk-community.md, §3.3). */
export function feedVkProposalText(row: {
  kind: VkActionKind
  community: string
  publishAt?: string | null
}): string {
  if (row.kind === 'reply')
    return `Агент подготовил ответ на комментарий в группе «${row.community}»`
  return row.publishAt
    ? `Агент подготовил отложенную запись для группы «${row.community}»`
    : `Агент подготовил запись для группы «${row.community}»`
}

const vkActionDone: Readonly<Record<VkActionKind, string>> = Object.freeze({
  post: 'Запись опубликована во ВКонтакте',
  reply: 'Ответ опубликован во ВКонтакте',
})

/** What the button of a VK card did (`feed.vk_action`). */
export function feedVkActionText(row: {
  kind: VkActionKind
  state: VkActionState
  publishAt?: string | undefined
  error?: string | undefined
}): string {
  switch (row.state) {
    case 'queued':
    case 'running':
      return 'Публикуем во ВКонтакте…'
    case 'done':
      return row.publishAt ? 'Запись запланирована во ВКонтакте.' : `${vkActionDone[row.kind]}.`
    case 'lost':
      return row.kind === 'reply'
        ? 'Не знаем, вышел ли ответ: ВКонтакте не ответил. Проверьте комментарии, прежде чем отвечать снова.'
        : 'Не знаем, вышла ли запись: ВКонтакте не ответил. Проверьте группу, прежде чем публиковать снова.'
    case 'failed': {
      const reason = row.error === undefined ? null : vkRefusalText(row.error)
      return reason === null
        ? 'Не получилось опубликовать во ВКонтакте.'
        : `Не опубликовано: ${reason}.`
    }
  }
}

/**
 * The title of the card of a scheduled task the agent changed at the end of its turn
 * (`feed.schedule_change`, docs/plan/82-scheduled-tasks.md, Зп35).
 */
export const feedScheduleChangeTitle: Readonly<Record<ScheduleChangeAction, string>> =
  Object.freeze({
    created: 'Запланированная задача создана',
    updated: 'Запланированная задача изменена',
    paused: 'Запланированная задача приостановлена',
    resumed: 'Запланированная задача возобновлена',
    deleted: 'Запланированная задача удалена',
  })

/** The card in one line, for a note and a channel: «Запланированная задача создана: «Отчёт»». */
export const feedScheduleChangeText = (row: {
  action: ScheduleChangeAction
  name: string
}): string => `${feedScheduleChangeTitle[row.action]}: «${row.name}»`

/**
 * Why a change of a task did not come true (`feed.schedule_left`, Зп35). «20» is
 * `scheduleLimits.activePerWorkspace`: this module imports types only, a test holds the two equal.
 */
export const feedScheduleLeftReasonText: Readonly<Record<ScheduleLeftReason, string>> =
  Object.freeze({
    forbidden: 'нет прав в этом рабочем пространстве',
    limit: 'включено 20 задач — больше нельзя',
    not_found: 'задачи уже нет',
    text_refused: 'в инструкции нельзя оставлять пароли и ключи',
    name_refused: 'в названии нельзя оставлять пароли и ключи',
    invalid: 'расписание не подходит',
    placeholder: 'в инструкции остался текст в квадратных скобках',
    failed: 'ответ агента оборвался',
  })

/** «Задачу не удалось сохранить: <причина>» — the card offers «Настроить вручную». */
export const feedScheduleLeftText = (row: { reason: ScheduleLeftReason }): string =>
  `Задачу не удалось сохранить: ${feedScheduleLeftReasonText[row.reason]}`

/**
 * An email the agent sent to the chat author (`feed.mail_sent`, docs/plan/107-agent-mail.md, Пч5):
 * never the address — it is always the author's own verified email.
 */
export const feedMailSentTitle = 'Письмо уходит на вашу почту'

/** The row in one line, for a note and a channel: «Письмо «Отчёт» уходит на вашу почту.» */
export function feedMailSentText(row: {
  subject: string
  attachmentNames?: readonly string[]
}): string {
  const letter = `Письмо «${row.subject}» уходит на вашу почту.`
  const count = row.attachmentNames?.length
  if (!count) return letter
  return `${letter} В нём ${count} ${pluralRu(count, 'вложение', 'вложения', 'вложений')}.`
}

/** Why a reserved email was not sent (`feed.mail_left`, Пч4): never its words. */
export const feedMailLeftReasonText: Readonly<Record<MailLeftReason, string>> = Object.freeze({
  secret: 'в письме нашлись данные, похожие на пароль или ключ',
  unverified: 'почта не подтверждена — подтвердите её в настройках аккаунта',
  limit: 'исчерпан суточный лимит писем',
  off: 'отправка писем выключена в разделе настроек «Встроенные MCP»',
  attachment: 'не удалось прикрепить файл. Проверьте его формат и доступность в чате',
  attachment_size: `общий размер вложений превышает ${agentMailLimits.attachmentBytes / 1024 / 1024} МБ. Уменьшите файлы или отправьте их по отдельности`,
  failed: 'ответ агента оборвался или произошла ошибка',
})

export const feedMailLeftTitle = 'Письмо не отправлено'

/** «Письмо не отправлено: <причина>.» */
export const feedMailLeftText = (row: { reason: MailLeftReason }): string =>
  `${feedMailLeftTitle}: ${feedMailLeftReasonText[row.reason]}.`

/** A document the agent set up (`feed.doc`, Ст22), until the card of slice 69.9. */
export const feedDocText = (): string => 'Агент пишет документ'

/**
 * Sections the end of a turn sent back to placeholders (`feed.doc_left`, Ст19): the agent writes
 * them again. Never why: a refusal may be a secret.
 */
export function feedDocLeftText(row: { sections: number }): string {
  const one = pluralRu(row.sections, 'one', 'few', 'many') === 'one'
  const count = `${row.sections} ${pluralRu(row.sections, 'раздел', 'раздела', 'разделов')}`
  return one
    ? `${count} документа не прошёл проверку и снова пуст. Попросите агента написать его ещё раз.`
    : `${count} документа не прошли проверку и снова пусты. Попросите агента написать их ещё раз.`
}

/**
 * Writes of a turn in an artifact the check sent back (`feed.artifact_left`, docs/plan/88-
 * artifacts.md, Ар19): the text before them stays. Never why: a refusal may be a secret.
 */
export function feedArtifactLeftText(row: { blocks: number }): string {
  const one = pluralRu(row.blocks, 'one', 'few', 'many') === 'one'
  const count = `${row.blocks} ${pluralRu(row.blocks, 'правка', 'правки', 'правок')}`
  return one
    ? `${count} агента в артефакте не прошла проверку: там остался прежний текст. Попросите агента сделать её ещё раз.`
    : `${count} агента в артефакте не прошли проверку: там остался прежний текст. Попросите агента сделать их ещё раз.`
}

/** The names of the kinds in a line of Telegram, by the registry of `@repo/domain/artifacts`. */
const artifactKindWords: Readonly<
  Record<string, { word: string; gender: 'masculine' | 'feminine' | 'neuter' }>
> = Object.freeze({
  document: { word: 'документ', gender: 'masculine' },
  canvas: { word: 'холст', gender: 'masculine' },
  slides: { word: 'презентация', gender: 'feminine' },
  image: { word: 'изображение', gender: 'neuter' },
})

/**
 * An artifact the turn created or changed (`feed.artifact`) as Telegram tells it (docs/plan/88-
 * artifacts.md, Ар55): by its title only when it is the client's own — `title` null — of another,
 * or gone: «Артефакт обновлён», no title, no file.
 */
export function feedArtifactTelegramText(row: {
  kind: string
  created: boolean
  title: string | null
}): string {
  if (row.title === null) return 'Артефакт обновлён'
  // A kind that left the list (docs/plan/93-artifacts-trim.md) is an «артефакт».
  const { word, gender } = artifactKindWords[row.kind] ?? { word: 'артефакт', gender: 'masculine' }
  const done = row.created
    ? { masculine: 'Создан', feminine: 'Создана', neuter: 'Создано' }[gender]
    : { masculine: 'Обновлён', feminine: 'Обновлена', neuter: 'Обновлено' }[gender]
  return `${done} ${word} «${row.title}»`
}

/** A page the agent published (`feed.page`): its title and version. */
export const feedPageText = (row: { title: string; version: number }): string =>
  `Страница «${row.title}», версия v${row.version}`

/** The row of the client's edit of a file in «Терминал» (06.11.2026), by its outcome. */
export function feedEditText(row: Pick<FeedEditPayload, 'path' | 'outcome' | 'revision'>): string {
  switch (row.outcome) {
    case 'saved':
      return `Вы изменили файл ${row.path}. Изменение сохранено в чате: агент продолжит с ним, а на сайт оно попадёт командой /release.`
    case 'conflict':
      return `Файл ${row.path} не сохранён: за это время агент изменил его. Откройте файл заново и повторите правку.`
    case 'refused':
      return `Файл ${row.path} не сохранён: его менять нельзя — он вне рабочей копии агента, защищён правилами сайта или лежит в медиатеке.`
    case 'failed':
      return `Файл ${row.path} не сохранён. Попробуйте ещё раз.`
  }
}

/** Shown when `filesChanged` of a result is a number. */
export const feedFilesChangedText = (count: number): string =>
  `Изменено файлов: ${groupDigits(count)}`

/**
 * The third sentence of a failure and of a cancellation, by the trusted `credits`: what the pass
 * that ended so had set aside came back — the passes before it were charged when they ended
 * (owner's answer of 26.10.2026), so the sentence is about this request, not the whole dialog.
 */
export const feedCreditsText: Readonly<Record<FeedCreditsState, string>> = Object.freeze({
  returned: 'За этот запрос кредиты не списаны.',
  expired: 'Отложенные кредиты были из прошлого периода тарифа и в новый не переносятся.',
})

/** null — no sentence: nothing is promised that the code has not done. */
export const feedCreditsSentence = (credits: FeedCreditsState | null): string | null =>
  credits === null ? null : feedCreditsText[credits]

// ---------------------------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------------------------

/** Why the task was stopped, by `by` of the row. */
export const feedCancelledText: Readonly<Record<FeedCancelledBy, string>> = Object.freeze({
  not_available:
    'Эта задача требует изменений в файлах сайта, а применять их из кабинета пока нельзя.',
  queue_timeout: 'Не смогли взяться за задачу за сутки и отменили её.',
  customer: 'Вы остановили задачу.',
  declined: 'Вы решили не применять изменения.',
  stopped: 'Вы остановили задачу.',
  no_answer: 'Задача отменена: мы не дождались ответа.',
})

/** The last line of the plate of a task cancelled after a day in the queue. */
export const FEED_QUEUE_TIMEOUT_CLOSING = 'Отправьте задачу снова, когда будет удобно.'

/** A participant whose account no longer exists. */
export const FEED_REMOVED_AUTHOR = 'Участник'

/**
 * The reason on the «Отменено» plate. `stoppedBy` is the name of another participant who
 * stopped the task: given only when the workspace has several and the author is not the
 * reader. null — a way of cancelling this code does not know: the plate stands alone.
 */
export function feedCancelledSentence(
  by: FeedCancelledBy | null,
  stoppedBy?: string,
): string | null {
  if (by === null) return null
  // The sentence brings its own full stop: «Иван П.» must not end in two.
  const name = stoppedBy?.trim().replace(/[.\s]+$/u, '') ?? ''
  if ((by === 'customer' || by === 'stopped') && name !== '') return `Задачу остановил(а) ${name}.`
  return feedCancelledText[by]
}

// ---------------------------------------------------------------------------------------------
// The platform's question about credits (`feed.question`, kind `ceiling`)
// ---------------------------------------------------------------------------------------------

/** «37 кредитов», «1 кредит», «2 500 кредитов» — the number with its noun. */
export const creditsCountText = (count: number): string =>
  `${groupDigits(count)} ${pluralRu(count, 'кредит', 'кредита', 'кредитов')}`

const spentText = (count: number): string =>
  `${pluralRu(count, 'ушёл', 'ушло', 'ушло')} ${creditsCountText(count)}`

/** The three numbers of a `ceiling` row, in credits. */
export interface FeedCeilingNumbers {
  reason: FeedCeilingReason
  /** Spent on the task. */
  spent: number
  /** Held for it. */
  held: number
  /** Left of the hold. */
  left: number
}

/**
 * What billing knows when the question is shown; a row stores none of it. Each part is
 * optional, and a sentence that needs a missing part is left out.
 */
export interface FeedCeilingOffer {
  /** `step`: how many credits the next attempt would hold. No longer told (КР5–КР8). */
  nextHold?: number
  /** `credits`: the pack on sale; `price` is the amount as shown, without the currency sign. */
  pack?: { credits: number; price: string }
  /** `credits`: the next period starts before the wait ends; `date` as shown («18 октября»). */
  renewal?: { date: string; credits: number }
}

/**
 * What stopping does to the money: every pass is charged when it ends (owner's answer of
 * 26.10.2026), so the work done up to the question stays charged, and what a task in the browser
 * did is on the site already — the sentence promises neither a refund nor an undo (28.10.2026).
 */
const NOTHING_MORE_IF_STOPPED = 'Если остановить задачу, больше ничего не спишем.'

/**
 * The text of the platform's question — docs/research/2026-10-credits/credits-design.md §5.2,
 * cases B1 (`step`), B2, B2б and B3 (`credits`), B4 (`gift`) and B6 (`attempts`).
 */
export function feedCeilingText(
  question: FeedCeilingNumbers,
  offer: FeedCeilingOffer = {},
): string {
  // Since 10.11.2026 a reserve is one credit and bounds nothing (КР5–КР8): the question tells
  // what the task spent, not what was set aside for it. `held` and `left` stay in the row.
  const { spent } = question
  const sentences: string[] = []
  switch (question.reason) {
    case 'step':
      sentences.push(
        `Задача оказалась большой: на неё уже ${spentText(spent)}, и проход дошёл до своего технического предела.`,
        'Продолжить?',
        'Спишем только то, что уйдёт на работу.',
      )
      sentences.push('Если остановиться, больше ничего не спишем.')
      break
    case 'credits':
      sentences.push(
        `Кредиты закончились посреди задачи: на неё ${spentText(spent)}.`,
        'Работа сохранена.',
      )
      if (offer.pack)
        sentences.push(
          `Купите пакет — ${creditsCountText(offer.pack.credits)} за ${offer.pack.price} ₽ — и продолжим с того же места.`,
        )
      if (offer.renewal)
        sentences.push(
          `Или дождитесь ${offer.renewal.date}: начислим ${creditsCountText(offer.renewal.credits)} по тарифу, и задачу можно будет продолжить.`,
        )
      sentences.push(NOTHING_MORE_IF_STOPPED)
      break
    case 'gift':
      sentences.push(
        `Кредиты закончились посреди задачи: на неё ${spentText(spent)}.`,
        'Работа сохранена.',
        'Выберите тариф — и продолжим с того же места.',
        NOTHING_MORE_IF_STOPPED,
      )
      break
    case 'attempts':
      sentences.push(
        `Задача оказалась слишком большой: на неё уже ${spentText(spent)}.`,
        'Её лучше разбить на части или передать специалисту.',
        NOTHING_MORE_IF_STOPPED,
      )
      break
  }
  return sentences.join(' ')
}

/** The buttons of the question: the way on, when there is one, and the way out. */
export const feedCeilingButtons: Readonly<
  Record<FeedCeilingReason, { readonly next: string; readonly stop: string }>
> = Object.freeze({
  step: { next: 'Продолжить', stop: 'Остановиться' },
  credits: { next: 'Купить пакет', stop: 'Остановить задачу' },
  gift: { next: 'Выбрать тариф', stop: 'Остановить задачу' },
  attempts: { next: 'Передать специалисту', stop: 'Остановить задачу' },
})

// ---------------------------------------------------------------------------------------------
// Rows the reader cannot show as they are, and the customer's own presses
// ---------------------------------------------------------------------------------------------

/** What a row reads as when it is not the customer's words or the agent's. */
export const feedRowText = Object.freeze({
  /** `newer`: a type, a version or a question this page does not know yet. */
  newer: 'Здесь появилось новое сообщение. Обновите страницу, чтобы его увидеть.',
  /** `unreadable`: a reload would not help, and the text does not advise one. */
  unreadable: 'Не удалось показать это сообщение. Напишите нам, если оно важно.',
  /** `feed.request` of the kind `retry`. */
  retry: 'Вы попросили попробовать ещё раз',
  /** `feed.request` of the kind `continue`: «Продолжить» after a question about credits. */
  continue: 'Вы попросили продолжить работу',
  /** `feed.request` of the kind `resume`: «Продолжить работу агента» in the browser. */
  resume: 'Вы вернули управление агенту',
  /** `feed.request` of the kind `interrupt`: «Отправить сейчас» (docs/plan/75, ВВ4). */
  interrupt: 'Вы прервали агента, чтобы отправить новое сообщение',
  /** `feed.request` of a kind added later, when it carries no text. */
  otherRequest: 'Вы продолжили задачу.',
})

/** Titles of the cards and plates of the feed. */
export const feedCardTitle = Object.freeze({
  question: 'Вопрос агента',
  result: taskStatusLabel.done,
  /** A result that left the dialog open (`next: 'awaiting_user'`): the task has not ended. */
  answer: 'Ответ агента',
  approval: 'Что изменится',
  failure: taskStatusLabel.failed,
  cancelled: taskStatusLabel.cancelled,
  rolledBack: taskStatusLabel.rolled_back,
})

/** The lines of the agent's question card and of the field under it. */
export const feedQuestionText = Object.freeze({
  /** Under the card. */
  waiting: 'Агент продолжит, когда вы ответите.',
  /** Under the card when there are several questions. */
  oneMessage: 'Ответьте одним сообщением.',
  placeholder: 'Ваш ответ',
  send: 'Ответить',
  /** An answer to a question that already has one. */
  answered: 'На этот вопрос уже ответили.',
})

/**
 * The last sentence of a failure card when the dialog kept its candidate (`feed.failure` with
 * `next: 'awaiting_approval'`). What can be done with the changes is the candidate card's to say.
 */
export const feedFailureKeptText = 'Изменения, готовые до этого, мы сохранили.'

/**
 * The last sentence of a failure card when the dialog stays open (`feed.failure` with `next:
 * 'awaiting_user'`, owner's decision of 28.10.2026): the client writes, and the agent goes on.
 */
export const feedFailureOpenText =
  'Чат не закрыт: напишите «продолжи», и агент продолжит с того места, где остановился.'

/**
 * That sentence for a failure of this code, or null: notes that could no longer be read (88.18в)
 * stopped a pass that never started, and «продолжи» would not bring them back.
 */
export const feedFailureOpenTextOf = (code: FeedFailureCode): string | null =>
  code === 'notes_unavailable' ? null : feedFailureOpenText

/**
 * The last sentence of a result that left the dialog open (`feed.result` with `next:
 * 'awaiting_user'`, owner's decision of 26.10.2026): nothing to release, the client writes on.
 */
export const feedResultOpenText = 'Если нужно что-то ещё, напишите — агент продолжит в этом чате.'

/** The lines next to «Попробовать ещё» on the failure card. */
export const feedRetryText = Object.freeze({
  button: 'Попробовать ещё',
  hint: 'Повторная попытка может стоить больше кредитов.',
  /** The code allowed a retry, but the counted attempts are spent. */
  noAttempts: 'Больше попыток для этой задачи нет. Начните новый чат или напишите нам.',
})

/** The input area of a dialog. */
export const feedInputText = Object.freeze({
  /** The hint of the field while the agent works; read from the field itself. */
  disabled: 'Написать можно будет, когда агент закончит или задаст вопрос.',
  /** In place of the field when the task has ended. */
  finished: 'Чат завершён. Чтобы попросить что-то ещё, начните новый.',
  newDialog: 'Новый чат',
  /** The two standing lines under the field. */
  mistakes: 'ИИ может допускать ошибки. Проверяйте важное.',
  noSecrets: 'Не отправляйте в чат пароли и ключи: доступы задаются в разделе «Переменные»',
  /** The refusal `TASK_TEXT_HAS_SECRET`: the text stays in the field. */
  secret:
    'Похоже, в сообщении есть пароль или ключ. Не отправляйте их в чат — доступы задаются в разделе «Переменные»',
})

/** The message is longer than `limit` characters (`feedLimits.requestText`). */
export const feedTooLongText = (limit: number): string =>
  `Сообщение слишком длинное — сократите его до ${Math.trunc(limit)} знаков`

/** States of the feed itself and of the list of dialogs. */
export const feedStateText = Object.freeze({
  /** A poll failed: what is shown stays. */
  pollFailed: 'Не удалось обновить чат. Пробуем ещё раз…',
  /** The button after three failed polls. */
  refresh: 'Обновить',
  listFailed: 'Не удалось загрузить чаты.',
  listRetry: 'Повторить',
  /** The link of the «not found» screen. */
  toProjects: 'К проектам',
  openSite: 'Открыть сайт',
})

// ---------------------------------------------------------------------------------------------
// A candidate, the preview and the release (docs/plan/53-chat-preview-release.md)
// ---------------------------------------------------------------------------------------------

/** «1.4.0»: a version as the client reads it, without the letter of the tag. */
export const feedVersionText = (tag: string): string => tag.replace(/^v/, '')

/** Why this number is proposed. */
export const feedVersionBumpLabel: Readonly<Record<VersionBump, string>> = Object.freeze({
  patch: 'Исправления',
  minor: 'Новые возможности',
  major: 'Крупные изменения',
})

/** The card of a pass that left changes (`feed.candidate`). */
export const feedCandidateText = Object.freeze({
  title: 'Изменения готовы',
  hint: 'Посмотрите их в предпросмотре справа. Если всё в порядке, выпустите новую версию сайта.',
  /** Under the card while the dialog waits: words start a new pass on top of these changes. */
  revise: 'Если нужно что-то поправить, напишите — агент продолжит с этого места.',
  release: 'Выпустить новую версию',
})

/** «Предлагаем выпустить как версию 1.4.0». */
export const feedCandidateVersionText = (tag: string): string =>
  `Предлагаем выпустить как версию ${feedVersionText(tag)}`

/** Shown when a candidate changes records of the site. */
export const feedRecordsChangedText = (count: number): string =>
  `Изменится записей на сайте: ${groupDigits(count)}`

/** Shown when a candidate adds media files. */
export const feedMediaAddedText = (count: number): string =>
  `Добавится медиафайлов: ${groupDigits(count)}`

/** The customer's own command, as the feed shows it (`feed.request` of the kind `command`). */
export const feedCommandText: Readonly<Record<FeedCommandId, string>> = Object.freeze({
  release: 'Вы попросили выпустить новую версию',
  preview: 'Вы открыли предпросмотр',
  reset: 'Вы сбросили данные предпросмотра',
  update: 'Вы попросили обновить рабочую копию',
  cancel: 'Вы отменили чат',
  undo: 'Вы попросили отменить выпуск',
  init: 'Вы попросили описать проект для агента',
  compact: 'Вы попросили сжать переписку',
  turn_undo: 'Вы попросили отменить последний запрос',
  turn_redo: 'Вы попросили вернуть отменённый запрос',
})

/** `feed.decision` of the kind `release`. */
export const feedDecisionText = (tag: string): string =>
  `Вы решили выпустить версию ${feedVersionText(tag)}.`

/** The title of the plate of a release by its outcome. */
export const feedReleaseTitle: Readonly<Record<FeedReleaseOutcome, string>> = Object.freeze({
  installed: 'Версия установлена',
  rolled_back: taskStatusLabel.rolled_back,
  failed: 'Версию не установили',
  unknown: 'Проверяем сайт',
  refused: 'Выпуск не начат',
})

/** The first sentence of the plate. */
export function feedReleaseText(outcome: FeedReleaseOutcome, tag: string): string {
  const version = feedVersionText(tag)
  switch (outcome) {
    case 'installed':
      return `Версия ${version} установлена на сайт.`
    case 'rolled_back':
      return `Версию ${version} установить не удалось, и мы вернули сайт к прежнему состоянию.`
    case 'failed':
      return `Версию ${version} установить не удалось. Выпуск ничего не изменил на сайте.`
    case 'unknown':
      return `Не удалось подтвердить, что версия ${version} установлена. Мы разбираемся; пока не закончим, новые версии на сайт не выкладываются.`
    case 'refused':
      return `Выпуск версии ${version} не начат. Выпуск ничего не изменил на сайте.`
  }
}

/** The second sentence: why it ended so; null in `reason` — none. */
export const feedReleaseReasonText: Readonly<Record<FeedReleaseReason, string>> = Object.freeze({
  conflict:
    'На сайте за это время изменились те же файлы или записи. Обновите рабочую копию и проверьте изменения ещё раз.',
  outdated: 'Сайт изменился после начала чата. Обновите рабочую копию и выпустите версию снова.',
  not_started: 'Установка не началась вовремя. Попробуйте выпустить версию ещё раз.',
  site_check: 'После установки сайт не прошёл проверку.',
  technical: 'Произошёл технический сбой.',
  not_allowed: 'Выпускать версии могут только владелец и администраторы рабочего пространства.',
  checks_failed:
    'Проверки изменений не прошли. Откройте вкладку «Проверки», попросите исправить ошибки и выпустите версию снова.',
  site_inactive:
    'Сайт сейчас не подключён к Радити. Возобновите подключение и выпустите версию снова.',
  client_variable:
    'В изменениях записей есть значение переменной окружения сайта. Попросите убрать его и выпустите версию снова.',
  site_broken_before:
    'Сайт не отвечал как обычно ещё до установки, поэтому мы ничего на нём не меняли. Проверьте, что сайт открывается, и выпустите версию снова.',
  plugin_outdated:
    'Модуль «Радити» на сайте устарел и не умеет переносить такие изменения базы данных. Напишите нам — поможем обновить модуль.',
  slug_taken:
    'На сайте уже есть страница с адресом, который выбрал агент. Попросите агента выбрать другой адрес и выпустите версию снова.',
  values_unavailable:
    'Не удалось показать изменения базы данных перед выпуском. Напишите в чат, чтобы агент собрал изменения заново, и выпустите версию снова.',
  created_id_in_code:
    'В коде изменений указан номер новой страницы из предпросмотра, а на сайте у неё будет другой номер. Попросите агента ссылаться на новую страницу по её адресу и выпустите версию снова.',
  site_unreachable:
    'Модуль «Радити» на сайте не ответил, поэтому мы не смогли сверить изменения базы данных. Проверьте, что сайт открывается, и выпустите версию снова.',
})

/**
 * What a rollback left on the site (`feed.release.kept`): new tables and columns stay — the
 * version before does not use them, and removing them would take what the site wrote into them;
 * a new page or post of the release stays too when someone changed it after the release or
 * something of the site already stands on it (comments, a menu item). The count is all the row
 * keeps — not which kind of record, nor why —, so the words name both. Empty — nothing.
 */
export function feedReleaseKeptText(
  kept: { records: number; tables: number } | undefined,
): string[] {
  if (!kept) return []
  return [
    kept.tables > 0
      ? 'Новые таблицы и поля базы данных остались на сайте: прежняя версия их не использует, а удаление стёрло бы то, что сайт успел в них записать.'
      : null,
    kept.records === 1
      ? 'Страница или запись, которую добавил выпуск, осталась на сайте: после выпуска её изменили или к ней уже что-то добавили, поэтому мы её не убрали. Если она не нужна, удалите её в админке.'
      : kept.records > 1
        ? `Страницы и записи, которые добавил выпуск, остались на сайте (${groupDigits(kept.records)}): после выпуска их изменили или к ним уже что-то добавили, поэтому мы их не убрали. Если они не нужны, удалите их в админке.`
        : null,
  ].filter((line): line is string => line !== null)
}

// ---------------------------------------------------------------------------------------------
// «Отменить выпуск» (docs/plan/53, «Отмена выпуска»)
// ---------------------------------------------------------------------------------------------

/** The press of the client (`feed.undo`, stage `confirmed`). */
export const feedUndoConfirmedText = (undone: string): string =>
  `Вы решили отменить выпуск ${feedVersionText(undone)}.`

/** The title of the plate of an undo by its outcome. */
export const feedUndoTitle: Readonly<Record<FeedReleaseOutcome, string>> = Object.freeze({
  installed: 'Выпуск отменён',
  rolled_back: 'Выпуск не отменили',
  failed: 'Выпуск не отменили',
  unknown: 'Проверяем сайт',
  refused: 'Отмена не начата',
})

/** The first sentence of the plate: `undone` — the version undone, `version` — the undo's own. */
export function feedUndoText(
  outcome: FeedReleaseOutcome,
  versions: { undone: string; version: string; returnsTo: string },
): string {
  const undone = feedVersionText(versions.undone)
  switch (outcome) {
    case 'installed':
      return `Сайт вернулся к версии ${feedVersionText(versions.returnsTo)}; теперь на нём версия ${feedVersionText(versions.version)}.`
    case 'rolled_back':
      return `Вернуть версию ${feedVersionText(versions.returnsTo)} не удалось, и сайт остался на версии ${undone}.`
    case 'failed':
      return `Отменить выпуск ${undone} не удалось. Отмена ничего не изменила на сайте.`
    case 'unknown':
      return `Не удалось подтвердить, что выпуск ${undone} отменён. Мы разбираемся; пока не закончим, новые версии на сайт не выкладываются.`
    case 'refused':
      return `Отмена выпуска ${undone} не начата. Отмена ничего не изменила на сайте.`
  }
}

/** The second sentence of an undo that did not end `installed`. */
export function feedUndoReasonText(reason: FeedUndoReason): string {
  switch (reason) {
    case 'conflict':
      return 'Пока мы готовили возврат, на сайте изменились файлы или записи, которые менял выпуск. Откройте «Отменить выпуск» ещё раз — мы проверим заново.'
    case 'undo_outdated':
    case 'outdated':
      return 'После этого выпуска на сайт установили другую версию.'
    case 'site_check':
      return 'После возврата сайт не прошёл проверку.'
    case 'site_broken_before':
      return 'Сайт не отвечал как обычно ещё до возврата, поэтому мы ничего на нём не меняли. Проверьте, что сайт открывается, и отмените выпуск снова.'
    case 'not_allowed':
      return 'Отменять выпуски могут только владелец и администраторы рабочего пространства.'
    case 'site_inactive':
      return 'Сайт сейчас не подключён к Радити. Возобновите подключение и отмените выпуск снова.'
    case 'site_unreachable':
      return 'Модуль «Радити» на сайте не ответил, поэтому мы не смогли сверить записи. Проверьте, что сайт открывается, и отмените выпуск снова.'
    case 'plugin_outdated':
      return feedReleaseReasonText.plugin_outdated
    case 'not_started':
      return 'Возврат не начался вовремя. Попробуйте отменить выпуск ещё раз.'
    default:
      return feedReleaseReasonText.technical
  }
}

/**
 * What an installed undo left as the site holds it: records someone changed or removed after the
 * release, new pages the site built on since. null — none.
 */
export function feedUndoKeptText(kept: number): string | null {
  return kept > 0
    ? `Не вернули записей: ${groupDigits(kept)} — после выпуска их изменили на сайте или к ним уже что-то добавили.`
    : null
}

/** The title of the plate of `feed.update`: an «Обновить» with no revision, a failed `/undo`, `/redo`. */
export const feedUpdateTitle: Readonly<Record<FeedUpdateOutcome, string>> = Object.freeze({
  emptied: 'Изменения уже на сайте',
  conflict: 'Рабочую копию не обновили',
  current: 'Рабочая копия уже обновлена',
  withdrawn: 'Рабочую копию не обновили',
  failed: 'Рабочую копию не обновили',
  rewind_failed: 'Запрос не отменён',
  redo_failed: 'Запрос не возвращён',
})

/** What came of the command; `conflicts` — files of the dialog the site changed too. */
export function feedUpdateText(outcome: FeedUpdateOutcome, conflicts: number): string {
  switch (outcome) {
    case 'emptied':
      return 'Все изменения этого чата уже есть на сайте, выпускать их не нужно.'
    case 'conflict':
      return `На сайте за это время изменились те же места, что и в этом чате${conflicts > 0 ? ` (файлов: ${groupDigits(conflicts)})` : ''}, поэтому изменения не переносятся на новую версию сайта сами. Отмените этот чат и опишите задачу в новом — агент сделает её на новой версии сайта.`
    case 'current':
      return 'Изменения этого чата уже собраны на последней версии сайта.'
    case 'withdrawn':
      return 'Вы написали в чат, пока мы обновляли рабочую копию, поэтому её не обновили. Когда агент закончит, попросите обновить её снова.'
    case 'failed':
      return 'Произошёл технический сбой. Попробуйте обновить рабочую копию ещё раз позже.'
    case 'rewind_failed':
      return 'Не получилось отменить последний запрос: переписка и файлы остались как были.'
    case 'redo_failed':
      return 'Не получилось вернуть отменённый запрос: он остался отменённым.'
  }
}

/** The panel to the right of a dialog. */
export const previewPanelText = Object.freeze({
  preview: 'Предпросмотр',
  files: 'Файлы',
  database: 'База данных',
  checks: 'Проверки',
  openInNewTab: 'Открыть в новой вкладке',
  /** While the preview is built or rebuilt. */
  building: 'Готовим предпросмотр…',
  /** The preview stopped after days without a look; opening it builds it again. */
  expired:
    'Предпросмотр остановлен, потому что его давно не открывали. Откройте его снова — мы его подготовим.',
  failed: 'Не удалось подготовить предпросмотр. Попробуйте сбросить его данные или напишите нам.',
  /** The browser keeps no cookie of the gateway inside the cabinet's frame (Т35): a tab will. */
  frameRefused:
    'Этот браузер не открывает предпросмотр внутри кабинета. Откройте его в новой вкладке.',
})

/** Why there is no preview, by `unavailable_reason` (Р4, Р16): said plainly, never drawn. */
export const previewUnavailableText: Readonly<Record<PreviewUnavailableReason, string>> =
  Object.freeze({
    no_database:
      'Предпросмотр недоступен: у нас нет доступа к базе данных сайта. Изменения в файлах можно посмотреть на вкладке «Файлы».',
    no_core: 'Предпросмотр недоступен: в копии сайта нет файлов, без которых он не запускается.',
    not_supported: 'Для сайтов этого типа предпросмотр пока не работает.',
    boot_failed:
      'Предпросмотр не запустился: сайт не заработал в нашей копии. На настоящий сайт это не влияет.',
    version_unsupported: 'Предпросмотр недоступен: такую версию сайта мы не поддерживаем.',
    no_layout:
      'Предпросмотр недоступен: мы не смогли прочитать, как устроены папки сайта. Попробуйте позже.',
  })

// ---------------------------------------------------------------------------------------------
// A task in the browser (docs/plan/57-browser-tasks.md, Б15–Б24)
// ---------------------------------------------------------------------------------------------

/** The buttons of the browser of a task; the texts below name them. */
export const feedBrowserButtons = Object.freeze({
  take: 'Взять управление',
  resume: 'Продолжить работу агента',
  stop: 'Остановить',
})

const RESUME = `«${feedBrowserButtons.resume}»`

/** The title of a `browser` question by its reason. */
export const feedBrowserQuestionTitle: Readonly<Record<FeedBrowserReason, string>> = Object.freeze({
  login: 'Нужно войти на сайт',
  captcha: 'Нужно пройти проверку',
  confirm: 'Нужно ваше подтверждение',
  other: 'Нужна ваша помощь',
  control: 'Вы управляете браузером',
  unconfirmed: 'Результат не подтверждён',
})

/**
 * What the customer is asked to do, by the reason. The agent's own words of the request, when
 * the row has them, are shown under this text.
 */
export const feedBrowserQuestionText: Readonly<Record<FeedBrowserReason, string>> = Object.freeze({
  login: `Агенту нужно, чтобы вы вошли в админку сайта. Войдите в браузере задачи и нажмите ${RESUME}. Пароль агент не увидит.`,
  captcha: `Сайт просит подтвердить, что вы не робот. Пройдите проверку в браузере задачи и нажмите ${RESUME}.`,
  confirm: `Сайт просит подтверждения — например, код из письма или сообщения. Подтвердите в браузере задачи и нажмите ${RESUME}.`,
  other: `Агенту нужна ваша помощь в браузере задачи. Когда закончите, нажмите ${RESUME}.`,
  control: `Пока браузером управляете вы, агент не работает. Когда закончите, нажмите ${RESUME} или напишите, что сделать дальше.`,
  unconfirmed:
    'Агент закончил, но мы не нашли на сайте сохранённого результата. Проверьте сайт в браузере задачи и напишите агенту, что сделать дальше.',
})

/**
 * A chat without a project has no admin pages of a site to sign in to (docs/plan/61-chats-first.md,
 * К18). `unconfirmed` is an old row's: nothing writes that reason now, and a chat without a project
 * has no such rows. The other reasons name no site of the client's.
 */
const feedBrowserQuestionNoSiteText: Partial<Readonly<Record<FeedBrowserReason, string>>> =
  Object.freeze({
    login: `Агенту нужно, чтобы вы вошли на сайт в браузере задачи. Войдите там и нажмите ${RESUME}. Пароль агент не увидит.`,
  })

/** The words of a browser question, in a chat with a site or without one. */
export const feedBrowserQuestionTextOf = (reason: FeedBrowserReason, withSite: boolean): string =>
  (withSite ? undefined : feedBrowserQuestionNoSiteText[reason]) ?? feedBrowserQuestionText[reason]

/** An object of the site in a result, a failure or a cancellation, by its kind. */
export const feedObjectKindLabel: Readonly<Record<FeedObjectKind, string>> = Object.freeze({
  post: 'Запись',
  page: 'Страница',
})

/** The state the platform read on the site. */
export const feedObjectStatusLabel: Readonly<Record<FeedObjectStatus, string>> = Object.freeze({
  published: 'Опубликовано',
  scheduled: 'Запланировано',
  draft: 'Черновик',
  pending: 'Ждёт проверки',
  private: 'Скрыто от посетителей',
  trashed: 'В корзине',
  missing: 'Нет на сайте',
  unconfirmed: 'Состояние не подтверждено',
})

/** The lines around the objects of a row. */
export const feedObjectText = Object.freeze({
  /** Above the objects of a result. */
  result: 'Что на сайте',
  /** Above the objects of a failure or a cancellation: what the platform found there. */
  ended: 'Что сейчас на сайте',
  /** An object without a title. */
  untitled: 'Без названия',
  /** A kind this page does not know. */
  otherKind: 'Объект',
  open: 'Открыть на сайте',
  edit: 'Открыть в редакторе',
})

/**
 * What a change of the cabinet's look touched, in words (`feed.appearance_change`,
 * docs/plan/109-appearance.md, §C.4): «оформление «Море», тёмная схема и фон «Сияние»». Built from
 * the enums of the row alone — never from the agent's words. Empty — nothing to name.
 */
export function appearanceChangeLabel(row: {
  areas: readonly AppearanceArea[]
  preset: AppearancePresetId | null
  scheme: AppearanceScheme | null
  background: {
    kind: BackgroundKind
    preset?: MotionPresetId | undefined
    pattern?: PatternId | undefined
  } | null
}): string {
  const parts: string[] = []
  for (const area of row.areas) {
    switch (area) {
      case 'reset':
        parts.push('оформление Радити')
        break
      case 'preset':
        if (row.preset !== null && !row.areas.includes('reset'))
          parts.push(`готовое оформление «${appearancePresets[row.preset].name}»`)
        break
      case 'scheme':
        parts.push(
          row.scheme === 'dark'
            ? 'тёмная схема'
            : row.scheme === 'light'
              ? 'светлая схема'
              : row.scheme === 'system'
                ? 'схема как в системе'
                : 'схема как выбрано на устройстве',
        )
        break
      case 'background': {
        const bg = row.background
        if (bg === null) parts.push('фон')
        else if (bg.kind === 'motion' && bg.preset)
          parts.push(`фон «${motionPresetNames[bg.preset]}»`)
        else if (bg.kind === 'pattern' && bg.pattern)
          parts.push(`фон «${patternNames[bg.pattern]}»`)
        else parts.push(`фон «${backgroundKindNames[bg.kind]}»`)
        break
      }
      default:
        parts.push(appearanceAreaWords[area])
    }
  }
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]}`
}

const appearanceAreaWords = {
  colors: 'цвета',
  text: 'шрифты',
  shape: 'форма карточек и кнопок',
  focus: 'рамка фокуса',
  motion: 'движение интерфейса',
  chat: 'вид сообщений',
  frame: 'поля вокруг карточек',
} as const

/** The line of a change of the look in an export and in Telegram (§C.4, §C.6). */
export function feedAppearanceChangeText(row: {
  outcome: 'applied' | 'proposed' | 'left'
  reason?: 'not_asked' | 'other_person' | 'failed' | 'invalid' | 'image_gone' | 'off' | undefined
  areas: readonly AppearanceArea[]
  preset: AppearancePresetId | null
  scheme: AppearanceScheme | null
  background: {
    kind: BackgroundKind
    preset?: MotionPresetId | undefined
    pattern?: PatternId | undefined
  } | null
}): string {
  const what = appearanceChangeLabel(row)
  const tail = what === '' ? '.' : `: ${what}.`
  if (row.outcome === 'applied') return `Оформление кабинета изменено${tail}`
  if (row.outcome === 'proposed') return `Агент предлагает новое оформление кабинета${tail}`
  switch (row.reason) {
    case 'invalid':
      return 'Оформление не изменено: настройки не прошли проверку.'
    case 'image_gone':
      return 'Оформление не изменено: картинку фона удалили.'
    case 'off':
      return 'Оформление не изменено: вы запретили агенту его менять.'
    case 'other_person':
      return 'Оформление не изменено: менять его может только автор чата.'
    default:
      return 'Оформление не изменено: ответ агента оборвался.'
  }
}
