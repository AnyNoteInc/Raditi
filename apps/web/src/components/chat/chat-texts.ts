import { taskRewoundLabel } from '@repo/domain/tasks/client-feed-labels'

import { plural } from '@/lib/plural'

import type { DialogListItem } from './chat-types'

import { MISSING_DOCUMENT } from '@repo/doc-render/markdown'

// What the screens of a dialog say beyond the catalogue of the feed
// (packages/domain/src/tasks/client-feed-labels.ts): the words of the controls, the panel beside
// the dialog, the list and the release. Russian, on «вы», without the platform's own terms
// (rule 10). The rows of the feed, the statuses and the commands take their words from the
// catalogue; nothing here restates them.

/**
 * The tabs of the preview and of the changes beside the dialog (docs/plan/59-dialog-tools-panel.md);
 * the panel itself and its strip speak with `toolText`.
 */
export const paneText = Object.freeze({
  frameTitle: 'Предпросмотр сайта с изменениями чата',
  /** The dialog has ended and its preview with it. */
  destroyed: 'Чат закрыт, и его предпросмотр остановлен.',
  /** A preview that stopped while its tab was open is opened again by the client (И10). */
  reopen: 'Открыть предпросмотр',
  reset: 'Сбросить данные предпросмотра',
  loadFailed: 'Не удалось загрузить изменения.',
  retry: 'Повторить',
  /** A candidate that the site moved on under. */
  stale: 'Сайт изменился после того, как эти изменения были готовы. Обновите рабочую копию.',
})

export const filesText = Object.freeze({
  files: 'Файлы',
  media: 'Медиафайлы',
  none: 'Файлы сайта не изменятся.',
  back: 'Ко всем файлам',
  loading: 'Загружаем изменения файла…',
  binary: 'Это не текстовый файл: его изменения здесь не показать.',
  tooLarge: 'Изменения файла слишком большие, чтобы показать их здесь.',
  missing: 'Не удалось найти изменения этого файла.',
  /** Read before the lines of a diff: the colour is not the only sign. */
  legend: 'Строки со знаком «+» добавятся, со знаком «−» — уйдут.',
  added: 'Добавлено:',
  removed: 'Удалено:',
})

/** The change of a file, as its badge says it. */
export const fileChangeLabel = Object.freeze({
  added: 'Новый',
  modified: 'Изменён',
  deleted: 'Удалён',
})

export const databaseText = Object.freeze({
  none: 'База данных сайта не изменится.',
  note: 'Так изменится база данных сайта, когда вы выпустите версию.',
  /** A plan without a description of its values (recorded before them, or taken back). */
  noValues:
    'Значения этих изменений сейчас не показать, поэтому выпустить их нельзя. Напишите в чат, чтобы агент собрал изменения заново.',
  /** The cards of the plan do not fit even shortened: nothing is shown or released. */
  oversize:
    'Изменений базы данных слишком много, чтобы показать их здесь, поэтому выпустить их нельзя. Попросите агента разделить работу на несколько чатов.',
  /** Something of a card is shortened. */
  shortened: 'Показано не всё изменение. Полностью его видно в предпросмотре.',
  /** A plan with new records or tables: what a failed release leaves. */
  returnNote:
    'Если версия не пройдёт проверку после установки, мы вернём сайт как было. Новые таблицы и поля останутся в базе данных: прежняя версия их не использует, а удаление стёрло бы то, что сайт успеет в них записать. Новая страница уйдёт в корзину, если её никто не изменил.',
  was: 'было',
  becomes: 'станет',
  notSet: 'не задано',
  title: 'Заголовок',
  excerpt: 'Описание',
  text: 'Текст',
  markupOnly: 'В тексте изменилось только оформление.',
  fieldMarkupOnly: 'изменилось только оформление',
  replaced: 'Текст заменён целиком.',
  linksAdded: 'Новые ссылки',
  linksRemoved: 'Убраны ссылки',
  linksIn: 'Ссылки в тексте',
  published: 'Будет опубликована сразу.',
  draft: 'Сохранится черновиком: опубликовать её можно в админке.',
  maybeEmpty: 'может быть пустым',
  defaultValue: 'по умолчанию',
  defaultNow: 'по умолчанию — время записи',
  newTable: (table: string) => `Новая таблица в базе данных сайта «${table}»`,
  newColumns: (table: string) => `В таблицу «${table}» добавятся поля`,
  /** A non-unique index: what it is for, in the client's words. */
  index: (columns: string) => `Быстрый поиск по полям: ${columns}`,
  uniqueIndex: (columns: string) => `Значения полей ${columns} не повторяются`,
  /** The words of a card the description refused, by its reason. */
  refused: {
    client_variable:
      'В этом изменении есть значение переменной окружения сайта. Такое изменение выпустить нельзя: попросите агента переделать его.',
    too_many_links:
      'В этом изменении слишком много ссылок, чтобы показать их все. Такое изменение выпустить нельзя: попросите агента разделить его на части.',
    not_additive:
      'Это изменение структуры базы данных не только добавляет поля. Такое изменение выпустить нельзя: попросите агента переделать его.',
  },
})

/** The record a card is about, by the type of its reference: a page or a blog post. */
export const dbRecordWord = (type: string): string => (type === 'page' ? 'Страница' : 'Запись')

/** «Новая страница «Цены» по адресу /prices/» — a new record, its title and its address. */
export const dbNewRecordText = (type: string, title: string, slug: string): string =>
  type === 'page'
    ? `Новая страница «${title}» по адресу /${slug}/`
    : `Новая запись блога «${title}», адрес — ${slug}`

/** The words of the fields a text change writes: «заголовок и текст». */
export const dbFieldWords = Object.freeze({
  title: 'заголовок',
  content: 'текст',
  excerpt: 'описание',
})

/** A text of a table by a key the server sent: only the table's own keys, never its prototype's. */
export function ownText(table: Readonly<Record<string, string>>, key: string): string | null {
  return Object.hasOwn(table, key) ? (table[key] ?? null) : null
}

/** The checks of a candidate, by `candidate_checks.kind`. */
const checkKindLabel: Readonly<Record<string, string>> = Object.freeze({
  php_lint: 'Файлы без ошибок в коде',
  preview_smoke: 'Сайт открывается в предпросмотре',
  agent_browser: 'Проверка агента в браузере',
})

/** The name of a check; a kind added later — «Проверка». */
export const checkKindText = (kind: string): string => ownText(checkKindLabel, kind) ?? 'Проверка'

export const checksText = Object.freeze({
  none: 'Проверок пока нет.',
  /** The screenshot the agent's browser took when it checked the changes (Р22). */
  screenshot: 'Снимок экрана, который сделал агент при проверке',
})

/**
 * What «Проверки» says when the preview runs otherwise than the site (Р2, Р18): another version
 * of PHP, or extensions the site has and the preview lacks. Empty — nothing to say.
 */
export function runtimeMatchText(match: {
  production: string
  preview: string | null
  missing: readonly string[]
}): string[] {
  const parts: string[] = []
  if (match.preview !== null && match.preview !== match.production)
    parts.push(
      `Предпросмотр работает на PHP ${match.preview}, а сайт — на PHP ${match.production}. Проверки в предпросмотре могут пройти не так, как пройдут на сайте.`,
    )
  if (match.missing.length > 0)
    parts.push(
      `На сайте есть расширения PHP, которых нет в предпросмотре: ${match.missing.join(', ')}. То, что от них зависит, в предпросмотре может не работать.`,
    )
  return parts
}

/** Where the cabinet reads the screenshot of a check (apps/web/src/app/api/tasks/…). */
export const checkScreenshotUrl = (taskId: string, checkId: string): string =>
  `/api/tasks/${encodeURIComponent(taskId)}/checks/${encodeURIComponent(checkId)}/screenshot`

/** The step a release reports, in words; another step — none (read with `ownText`). */
export const releaseStepText: Readonly<Record<string, string>> = Object.freeze({
  conflicts: 'Проверяем, не изменился ли сайт',
  backup: 'Делаем резервную копию',
  files: 'Устанавливаем файлы',
  db: 'Обновляем записи сайта',
  verify: 'Проверяем сайт',
  rollback: 'Возвращаем как было',
  reverify: 'Проверяем сайт после возврата',
})

export const releaseText = Object.freeze({
  title: 'Выпустить новую версию',
  loading: 'Готовим выпуск…',
  facts: 'Что войдёт в версию',
  agentSaid: 'Что сделал агент',
  database: 'Изменения базы данных',
  /** A bulk plan (rule 4) or a shortened description: the client looks at every change first. */
  reviewBulk: (count: number) =>
    `Это массовое изменение: ${count} ${plural(count, 'изменение', 'изменения', 'изменений')} базы данных. Посмотрите их все перед выпуском.`,
  reviewShortened:
    'Часть изменений базы данных показана не полностью. Посмотрите их в предпросмотре перед выпуском.',
  reviewed: 'Я посмотрел(а) все изменения базы данных',
  checks: 'Проверки',
  version: 'Номер версии',
  proposed: 'предлагаем',
  installed: (version: string) => `Сейчас на сайте версия ${version}.`,
  firstRelease: 'Это первая версия, которую выпустит Радити.',
  safety:
    'Перед установкой мы сохраним резервную копию. Если сайт после установки не пройдёт проверку, вернём его как было.',
  confirm: (version: string) => `Выпустить версию ${version}`,
  keep: 'Не выпускать',
  /** The candidate has no counted changes the platform could read. */
  noFacts: 'Изменения есть, но подсчитать их не получилось.',
  /** «Версия 1.4.0: устанавливаем на сайт» — a release under way, in the head of the dialog. */
  progress: (version: string, words: string) =>
    `Версия ${version}: ${words.charAt(0).toLocaleLowerCase('ru')}${words.slice(1)}`,
  /** The number was confirmed before for these very changes, and that release has ended. */
  used: (version: string) =>
    `Номер ${version} уже использовали для этих изменений. Выберите номер ещё раз.`,
})

/** «Отменить выпуск» (docs/plan/53, «Отмена выпуска»): the button, the window, the head. */
export const undoText = Object.freeze({
  button: 'Отменить выпуск',
  /** Under the button of the card of the installed version. */
  until: (when: string) => `Можно отменить до ${when}.`,
  title: (version: string) => `Отменить выпуск ${version}?`,
  loading: 'Проверяем, что можно вернуть…',
  slow: 'Не удалось проверить сайт. Попробуйте ещё раз.',
  failed: {
    site_unreachable:
      'Модуль «Радити» на сайте не ответил, поэтому мы не смогли проверить записи. Проверьте, что сайт открывается, и попробуйте ещё раз.',
    repository: 'Не удалось прочитать версии сайта. Попробуйте ещё раз немного позже.',
    technical: 'Произошёл технический сбой. Попробуйте ещё раз немного позже.',
  },
  retry: 'Повторить',
  returns: (returnsTo: string, version: string, undone: string) =>
    `Сайт вернётся к версии ${returnsTo}, кроме того, что изменили на сайте после выпуска. Возврат выйдет как новая версия ${version}, а номер ${undone} останется в истории.`,
  files: 'Файлы',
  back: (count: number) => `Вернутся к прежнему виду: ${count}`,
  removed: (count: number) => `Удалятся файлы, которые добавил выпуск: ${count}`,
  restored: (count: number) => `Вернутся файлы, которые выпуск удалил: ${count}`,
  mediaKept: (count: number) => `Медиафайлы, которые добавил выпуск, останутся на сайте: ${count}`,
  more: (count: number) => `и ещё ${count}`,
  noFiles: 'Файлы сайта менять не нужно.',
  records: 'Записи сайта',
  noRecords: 'Выпуск не менял записи сайта.',
  notes: [
    'Новые заказы, заявки и комментарии не тронем: данные, которые сайт записал сам после выпуска, останутся.',
    'Перед возвратом сделаем свежую резервную копию.',
    'Отмена бесплатна. Кредиты, списанные за этот чат, не возвращаются.',
  ],
  /** Said when anyone acted in the browser of the chat: a release did not carry that. */
  browserStays: 'То, что агент сделал на сайте через браузер, останется.',
  safety: (undone: string) =>
    `Если после возврата сайт не пройдёт проверку, вернём версию ${undone}.`,
  nothing: 'Всё, что изменил выпуск, на сайте уже изменили после него — возвращать нечего.',
  review: (count: number) =>
    `Вернётся записей: ${count}. Это массовое изменение — посмотрите их все перед отменой.`,
  reviewed: 'Я посмотрел(а) все записи, которые вернутся',
  confirm: (returnsTo: string) => `Вернуть версию ${returnsTo}`,
  keep: 'Не отменять',
  /** The confirmation was taken before, and that undo has ended: the number is spent. */
  used: (version: string) =>
    `Номер ${version} уже использовали для отмены. Мы предложим следующий — проверьте и подтвердите ещё раз.`,
  /** «Отмена выпуска 1.4.0: устанавливаем на сайт» — in the head while the undo goes on. */
  progress: (version: string, words: string) =>
    `Отмена выпуска ${version}: ${words.charAt(0).toLocaleLowerCase('ru')}${words.slice(1)}`,
  /** The live block of a closed dialog while its undo goes on. */
  live: (version: string) => `Отменяем выпуск ${version}`,
  /** The dialog in the list. */
  running: 'Отменяем выпуск',
  installed: 'Выпуск отменён',
})

export const cancelText = Object.freeze({
  title: 'Отменить чат?',
  /**
   * What the cancelling leads to: `changes` — the chat holds changes that go nowhere now; `onSite`
   * — its agent can have written on the site through the browser of a project.
   */
  body: ({ changes, onSite }: { changes: boolean; onSite: boolean }) =>
    [
      'Чат завершится, а агент остановится, если ещё работает.',
      ...(changes ? ['Подготовленные изменения на сайт не попадут.'] : []),
      ...(onSite ? ['То, что он уже сделал на сайте, останется: проверьте сайт.'] : []),
    ].join(' '),
  confirm: 'Отменить чат',
  keep: 'Не отменять',
})

/** The list of files `@` opens in the field (docs/plan/78-file-mentions.md). */
export const mentionText = Object.freeze({
  label: 'Файлы проекта',
  preparing: 'Готовим список файлов…',
  none: 'У проекта нет файлов в рабочей копии.',
  nothing: 'Нет такого файла.',
  folder: (path: string) => `Папка ${path}`,
  /** An artifact in the list of `@` (docs/plan/88-artifacts.md, Ар47). */
  artifact: (title: string) => `Артефакт «${title}»`,
  artifactMark: 'Артефакт',
  /** The list of `@` that names artifacts too. */
  withArtifacts: 'Файлы и артефакты',
  /** «Артефакт…» in the menu «+» of the field (Ар47). */
  addArtifact: 'Артефакт…',
  addArtifactHint: 'Назвать артефакт агенту — через «@»',
  /** Read when the list opens. */
  opened: 'Файлы проекта. Стрелки — выбрать, Enter — вставить, Escape — закрыть.',
})

export const paletteText = Object.freeze({
  label: 'Команды',
  open: 'Команды',
  /** Read when the list opens: what is in it and how to move. */
  opened: (count: number, word: string) =>
    `${count} ${word}. Стрелки вверх и вниз — выбор, Enter — выполнить, Escape — закрыть.`,
  unavailable: 'Недоступна',
  /** The group of the enabled skills of the account (docs/plan/97-skills.md, Нв18). */
  skills: 'Навыки',
})

export const composerText = Object.freeze({
  /** Under the field of a chat that goes on (docs/plan/108-chat-models.md). */
  disclaimer: 'Радити — ИИ и может ошибаться.',
  label: 'Сообщение',
  newPlaceholder: 'Что нужно сделать?',
  revisionPlaceholder: 'Что поправить?',
  send: 'Отправить',
  /** The field while a release is installed on the site. */
  releasing: 'Написать можно будет, когда установка закончится.',
  /** The field after «Остановить», until core has ended the task. */
  stopping: 'Останавливаем задачу…',
  /**
   * «+» of the field, first in its row, and its menu: files for the message (owner's request of
   * 19.11.2026, in place of the paperclip). «+» in the head of a dialog is its tools
   * (docs/plan/59-dialog-tools-panel.md, И15).
   */
  attach: 'Прикрепить файлы',
  /** A command typed on «Новый чат»: there is no chat to run it in yet. */
  commandsInDialog: 'Команды работают внутри чата. Сначала напишите, что нужно сделать.',
  /** A command typed in full that cannot be run now, and the server gave no reason. */
  commandUnavailable: 'Эта команда сейчас недоступна.',
  /** The button in place of «Отправить» while the agent works: the same as `/cancel`. */
  stop: 'Остановить',
  /** The field of a dialog that has ended. */
  finished: 'Чат завершён',
})

/** The queue of a chat (docs/plan/75-chat-input-output.md, ВВ1–ВВ4). */
export const queueText = Object.freeze({
  title: 'Сообщения в очереди',
  /** The field while the agent works: what is written waits for it. */
  placeholder: 'Напишите ещё — агент прочитает, когда закончит',
  /** The send button while the agent works and the field has words. */
  queue: 'Поставить в очередь',
  hint: 'В очереди — агент прочитает, когда закончит',
  waitingHint: 'Эти сообщения не ушли агенту',
  edit: 'Изменить',
  editLabel: 'Сообщение в очереди',
  save: 'Сохранить',
  cancel: 'Отмена',
  remove: 'Убрать',
  sendNow: 'Отправить сейчас',
  send: 'Отправить',
})

/** «Изменить» under the client's last message (docs/plan/75-chat-input-output.md, ВВ25). */
export const messageEditText = Object.freeze({
  edit: 'Изменить',
  label: 'Изменить сообщение',
  hint: 'Прежний ответ агента на это сообщение отменится, и агент ответит на новый текст.',
  cancel: 'Отмена',
  send: 'Отправить',
})

/** A long message of the client stands at ten lines until it is opened (owner's request of 19.11.2026). */
export const messageClampText = Object.freeze({
  more: 'Показать полностью',
  less: 'Свернуть',
})

/** «Скопировать текст» of a message (owner's request of 14.11.2026). */
export const copyText = Object.freeze({
  copy: 'Скопировать текст',
  copied: 'Скопировано',
  code: 'Скопировать код',
})

/** A diagram in an answer of the agent (docs/plan/91-chat-diagrams.md, Д1). */
export const chatDiagramText = Object.freeze({
  slow: 'Схема рисуется дольше обычного. Пока — её текст, картинка появится сама.',
  alt: 'Схема из ответа агента',
  fileName: 'Схема',
})

/** «Результаты» beside the chat: what the agent made in it (owner's request of 14.11.2026). */
export const resultsText = Object.freeze({
  title: 'Результаты',
  show: 'Показать результаты',
  hide: 'Скрыть результаты',
  writing: (written: number, total: number) =>
    total === 0 ? 'пишется' : `пишется · ${written} из ${total}`,
  version: (version: number) => `v${version}`,
  open: (title: string) => `Открыть «${title}»`,
  download: (name: string) => `Скачать файл «${name}»`,
})

const steps = (count: number) => `${count} ${plural(count, 'шаг', 'шага', 'шагов')}`

/**
 * «План работы» (docs/plan/89-agent-todos.md, §6, ТД1): the agent's plan of its work beside the
 * chat, over the field on a narrow screen, and in «Ход работы». The items are the agent's own
 * words; a list it wrote without a Russian word is told by its count alone (ТД11).
 */
export const todoText = Object.freeze({
  title: 'План работы',
  /** The head of the card by its state (§6.1); in `working` it is the title itself. */
  head: Object.freeze({
    carried: 'С прошлого раза',
    allDone: 'План выполнен',
    waiting: 'Ждём вашего ответа',
    stopped: 'Остановлено',
    failed: 'Работа прервалась',
    abandoned: 'Агент отменил этот план',
  }),
  done: (done: number, total: number) => `Сделано ${done} из ${total}`,
  /** «План выполнен · 5 из 5». */
  of: (done: number, total: number) => `${done} из ${total}`,
  /** A list not in Russian: where the agent is, without its words. */
  step: (step: number, total: number) => `Шаг ${step} из ${total}`,
  current: 'Сейчас',
  unfinished: 'не закончено',
  /** Items the agent's list had over what the chat shows: the rest of its tail… */
  more: (count: number) => `и ещё ${steps(count)}`,
  /** …and the completed ones of its head. */
  hiddenDone: (count: number) =>
    `${count} ${plural(count, 'выполненный шаг', 'выполненных шага', 'выполненных шагов')} ${plural(count, 'не показан', 'не показаны', 'не показаны')}`,
  collapse: 'Свернуть план работы',
  expand: 'Развернуть план работы',
  /** The name of the list of the plan, which scrolls in itself (§6.4). */
  steps: 'Шаги плана работы',
  /** What a screen reader hears after the words of an item. */
  status: Object.freeze({
    pending: 'впереди',
    in_progress: 'сейчас',
    completed: 'сделано',
    cancelled: 'пропущено',
    unfinished: 'не закончено',
  }),
  item: (text: string, status: string) => `${text}, ${status}`,
  /** The line over the field: «Сделано 2 из 5 · Сейчас: готовим текст страницы». */
  strip: (count: string, current: string | null) =>
    current === null ? count : `${count} · Сейчас: ${current}`,
  /** A count after the words of a state: «С прошлого раза · сделано 3 из 5». */
  after: (label: string, count: string) =>
    `${label} · ${count.charAt(0).toLowerCase()}${count.slice(1)}`,
  /**
   * The line of «Ход работы»: «План работы · сделано 2 из 5 · Готовим текст страницы» — the item
   * at work then, without «сейчас»: the line is history.
   */
  activity: (done: number, total: number, current: string | null) =>
    `План работы · сделано ${done} из ${total}${current === null ? '' : ` · ${current}`}`,
  activityStep: (step: number, total: number) => `План работы · шаг ${step} из ${total}`,
  activityAbandoned: 'План работы · агент отменил этот план',
  /** The agent cleared its list (§7, `[]`): the card goes away, «Ход работы» says why. */
  activityCleared: 'План работы · агент убрал план',
  /** The icon in the head of the chat, by what the column beside it holds. */
  side: Object.freeze({
    both: Object.freeze({
      show: 'Показать план и результаты',
      hide: 'Скрыть план и результаты',
    }),
    plan: Object.freeze({ show: 'Показать план работы', hide: 'Скрыть план работы' }),
  }),
})

/** The section «Чаты» and its screens (docs/plan/61-chats-first.md, §5.13). */
export const chatsText = Object.freeze({
  title: 'Чаты',
  /** The action of the list (owner's request of 19.11.2026): «Создать», read aloud as a chat. */
  newChat: 'Создать',
  newChatLabel: 'Создать чат',
  /** «+» beside a project folder in «По проектам»: a new chat with that project chosen. */
  newProjectChat: (projectName: string) => `Новый чат в проекте «${projectName}»`,
  back: 'К чатам',
  /** «Показывать чаты» (owner's request of 19.11.2026, after docs/plan/61, К23). */
  groupButton: 'Группировка чатов',
  groupTitle: 'Показывать чаты',
  groupList: 'Одним списком',
  groupProjects: 'По проектам',
  /** A closed folder that holds a chat waiting for the client. */
  attention: 'Есть чаты, которые ждут вас',
  noProject: 'Без проекта',
})

export const listText = Object.freeze({
  empty: 'Чатов пока нет. Напишите, что нужно сделать — чат появится здесь.',
  /** The head of the list and «Архив» (docs/plan/75-chat-input-output.md, ВВ21). */
  pinned: 'Закреплённые',
  archive: 'Архив',
  archiveOpen: 'Показать архив',
  archiveClose: 'Скрыть архив',
  archiveEmpty: 'В архиве пока нет чатов.',
  search: 'Найти чат',
  searchClear: 'Очистить поиск',
  searchEmpty: 'Ничего не нашлось. Ищем по названиям чатов и по вашим сообщениям.',
  searchLoading: 'Ищем',
  /** A chat of the search that is in «Архив». */
  inArchive: 'в архиве',
  // The chat goes on in Telegram too (docs/plan/80-telegram.md, 80.6).
  inTelegram: 'в Telegram',
  more: 'Показать ещё',
  untitled: 'Чат без названия',
  loading: 'Загружаем чаты',
  /**
   * The branch of a chat of a project in its row (docs/plan/84-projects.md, §4.8, ревью P9): what
   * waits for the client first, then its merge request, then where the branch stands.
   */
  repo: Object.freeze({
    unsent: 'изменения не отправлены',
    requestOpen: 'запрос на слияние открыт',
    requestDraft: 'черновик запроса на слияние',
    merged: 'принято в основную ветку',
    requestClosed: 'запрос на слияние закрыт',
    pushed: 'отправлено в ветку',
  }),
})

/** The hint of a row of a chat of a project about its branch (§4.8); null — nothing to say. */
export function listRepoHint(repo: DialogListItem['repo']): string | null {
  if (repo === null) return null
  const words = listText.repo
  if (!repo.sent) return words.unsent
  const request = repo.request?.state
  if (request === 'open') return words.requestOpen
  if (request === 'draft') return words.requestDraft
  if (request === 'merged' || repo.state === 'merged') return words.merged
  if (request === 'closed' || repo.state === 'closed') return words.requestClosed
  return repo.state === 'pushed' ? words.pushed : null
}

/**
 * Scheduled tasks in the chats (docs/plan/82-scheduled-tasks.md, Зп35, Зп43): the label of a chat
 * of a run, the sign of its row in the list and the cards of the feed.
 */
export const scheduleChatText = Object.freeze({
  /** How the run began: under the name of its chat, «По расписанию · <название задачи>». */
  trigger: Object.freeze({ schedule: 'По расписанию', manual: 'Запуск вручную' }),
  /** The stopwatch of a row of the list, to a screen reader. */
  listSign: Object.freeze({
    schedule: 'Запуск запланированной задачи по расписанию',
    manual: 'Запуск запланированной задачи вручную',
  }),
  /** The card of a task the agent created or changed. */
  card: (name: string) => `Запланированная задача «${name}»`,
  nextRun: (when: string) => `Следующий запуск: ${when}`,
  paused: 'На паузе',
  effort: (level: string) => `Размышление: ${level}`,
  notifyOn: 'Уведомит, когда выполнится',
  notifyOff: 'Без уведомления о выполнении',
  showInstructions: 'Показать инструкцию',
  hideInstructions: 'Скрыть инструкцию',
  runNow: 'Запустить сейчас',
  edit: 'Изменить',
  openTask: 'Открыть задачу',
  /**
   * The names of the card's buttons to a screen reader: the words shown, then the task — the
   * last message has «Изменить» of its own, and a chat may hold several cards.
   */
  runNowLabel: (name: string) => `Запустить сейчас задачу «${name}»`,
  editLabel: (name: string) => `Изменить задачу «${name}»`,
  openTaskLabel: (name: string) => `Открыть задачу «${name}»`,
  /** A change the agent could not make: the client sets the task up in «Расписание» (Зп35). */
  setUpByHand: 'Настроить вручную',
})

export const dialogText = Object.freeze({
  notFound: 'Такого чата нет',
  notFoundHint: 'Возможно, его открыли по старой ссылке. Все чаты — в списке.',
  toList: 'К чатам',
  loading: 'Загружаем чат',
  showChanges: 'Посмотреть изменения',
  stoppedHint: 'Останавливаем работу агента…',
  /** The steps of a finished turn, unfolded. */
  stages: 'Этапы работы',
})

/**
 * «Ход работы»: what the agent wrote, ran and changed in a turn, as it goes (owner's decision of
 * 26.10.2026). The commands, the names of tools and the paths are the agent's own, shown as they
 * are; the words around them are these.
 */
export const activityText = Object.freeze({
  title: 'Ход работы',
  loading: 'Загружаем ход работы…',
  failed: 'Не удалось загрузить ход работы. Попробуем ещё раз.',
  more: 'Загружаем дальше…',
  /** The model's own words before it acts (`/thinking`): raw, often English. */
  reasoning: 'Размышления агента',
  reasoningOpen: 'Размышления агента — показать три строки',
  reasoningClose: 'Размышления агента — свернуть в одну строку',
  /** What the agent is thinking or writing right now, as it comes. */
  thinkingNow: 'Агент размышляет…',
  answering: 'Агент пишет ответ…',
  tool: 'Инструмент',
  question: 'Вопрос',
  toolDone: (ok: boolean) => (ok ? 'выполнен' : 'ошибка'),
  file: Object.freeze({
    add: 'Добавлен файл',
    update: 'Изменён файл',
    delete: 'Удалён файл',
  }),
})

/** A command of the agent in «Ход работы» and its window (owner's request of 09.11.2026). */
export const commandText = Object.freeze({
  title: 'Команда',
  input: 'Команда',
  output: 'Вывод',
  close: 'Закрыть',
  /** How a command ended: its exit code, as the agent's CLI reported it. */
  exit: (code: number | null): string | null =>
    code === null ? null : code === 0 ? 'выполнена' : `ошибка, код ${code}`,
  open: (command: string) => `Команда ${command} — открыть вывод`,
  moreLines: (count: number) => `… ещё ${count} ${plural(count, 'строка', 'строки', 'строк')}`,
  cutShort: '… вывод длинный',
  cut: 'Вывод длинный: здесь его начало и конец, середина пропущена.',
  noOutput: 'Команда ничего не вывела.',
  noOutputKnown:
    'Вывода этой команды нет: агент выполнял её до того, как чат начал его показывать.',
})

/** Files attached to a message (docs/plan/57-browser-tasks.md, Б26). */
export const attachmentText = Object.freeze({
  /** The item of «Прикрепить файлы» that opens the dialog of the system. */
  upload: 'Загрузить файл',
  /** Under it: a file can be pasted into the field as well. */
  pasteHint: (keys: string) => `Или вставьте его в поле: ${keys} — или перетащите сюда`,
  /** Over the field while a file is dragged onto it (docs/plan/75-chat-input-output.md, ВВ22). */
  drop: 'Отпустите, чтобы прикрепить',
  /** «Прикрепить файлы» of a field that takes no files: in a dialog that has ended. */
  none: 'К этому сообщению файлы не прикрепить.',
  list: 'Файлы к сообщению',
  sent: 'Файлы сообщения',
  uploading: (percent: number) => `Загружаем… ${percent} %`,
  progress: (name: string) => `Загрузка ${name}`,
  failed: 'Не загрузилось.',
  retry: 'Повторить',
  retryNamed: (name: string) => `Повторить загрузку ${name}`,
  removeNamed: (name: string) => `Убрать ${name}`,
  cancelNamed: (name: string) => `Отменить загрузку ${name}`,
  /** The picture of a chosen photo: a press opens it, before the message is sent (06.11.2026). */
  openNamed: (name: string) => `Открыть фото ${name}`,
  close: 'Закрыть',
  /** The send button waits for the files. */
  wait: 'Дождитесь загрузки файлов',
  /** A file failed: the message waits until it is sent again or taken out. */
  fix: 'Повторите или уберите файлы, которые не загрузились',
  unnamed: 'Файл',
})

/** The way a new dialog works on the site (docs/plan/57-browser-tasks.md, Б9). */
/** How hard the model thinks, chosen when a dialog starts (owner's request of 26.10.2026). */
export const effortText = Object.freeze({
  label: 'Размышление',
  low: 'Низкое',
  high: 'Высокое',
  max: 'Максимальное',
  /** What each level is for: under its name in the menu. */
  lowHint: 'Быстрее и дешевле — для простых правок',
  highHint: 'Для большинства задач',
  maxHint: 'Дольше и дороже — для сложных задач',
  /** The level of a dialog that goes on changes from the agent's next turn. */
  changed: 'Уровень размышления изменится со следующего шага агента',
  /** `/models` while the level cannot be changed. */
  locked: 'Уровень можно поменять, пока чат ждёт вас.',
  /** The same menu of a chat that has ended: it will not wait for anyone again. */
  ended: 'Чат завершён: уровень уже не поменять.',
  /** The switch of `/thinking` under the levels (owner's request of 15.11.2026). */
  showThinking: 'Показывать размышления',
  showThinkingHint: 'Ход мыслей агента в ленте — то же, что /thinking',
})

/**
 * The model of a chat (docs/plan/108-chat-models.md): what each is for, under its name in the menu,
 * and the levels of reasoning in its submenu, as the owner approved them on 30.11.2026.
 */
export const modelText = Object.freeze({
  label: 'Модель',
  notes: Object.freeze({
    'glm-5.3': 'Для сложной работы: сайты, документы, код',
    'glm-5.3-flashx': 'Самая быстрая для коротких правок и ответов',
    'glm-5.3-flash': 'Экономная для простых задач',
    'glm-4.7-flash': 'Бесплатная: черновики и простые задачи, медленнее остальных',
  }),
  /** The free model (docs/plan/111-free-model.md): its mark beside the name. */
  free: 'Бесплатно',
  /** A paid model while the client has no credits (БМ2). */
  needsCredits: 'Нужны кредиты: выберите тариф в разделе «Тарифы»',
  /** A chat keeps to the free model or to the paid ones (БМ4). */
  paidInNewChat: 'Платные модели — в новом чате',
  freeInNewChat: 'Бесплатная модель — в новом чате',
  effortIntro:
    'Чем глубже размышление, тем тщательнее ответ, но он дольше и расходует больше кредитов.',
  recommended: 'Рекомендуется',
  /** A model that cannot run at the chosen level now (`task.models`). */
  unavailable: 'Сейчас недоступна на этом уровне размышления',
  maxWarning: 'расход в 2 раза и больше',
  /** The model of a dialog that goes on changes from the agent's next turn. */
  changed: 'Модель сменится со следующего шага агента',
  locked: 'Модель и размышление можно поменять, пока чат ждёт вас.',
})

/** What the commands of the page say (docs/plan/61-chats-first.md, §5.14). */
export const clientCommandText = Object.freeze({
  themes: 'Оформление',
  light: 'Светлая',
  dark: 'Тёмная',
  system: 'Как в системе',
  detailsShown: 'Подробности работы показаны',
  detailsHidden: 'Подробности работы скрыты',
  /** `/details` is off, and `/thinking` holds the lines of finished turns open all the same. */
  detailsHeldOpen: 'Строки работы останутся открытыми, пока показаны размышления агента',
  thinkingShown: 'Размышления агента показаны',
  thinkingHidden: 'Размышления агента скрыты',
  exported: 'Переписка сохранена',
})

/** The answer to `/init` kept as the hints for the agent (docs/plan/61-chats-first.md, К31). */
export const agentNotesText = Object.freeze({
  button: 'Сохранить в подсказки агенту',
  title: 'Подсказки агенту',
  body: 'Агент читает подсказки в каждом запросе этого проекта как сведения о проекте. Поправьте текст, если нужно.',
  field: 'Подсказки',
  hint: 'Не пишите сюда пароли и коды.',
  current: 'Сейчас в подсказках',
  replaces: 'Новый текст заменит их. Что нужно оставить, перенесите в поле.',
  keep: 'Не сохранять',
  confirm: 'Сохранить',
  saved: 'Подсказки сохранены',
})

/**
 * What is done with a dialog as a whole (owner's request of 26.10.2026): its menu in the list and
 * in its head, the name written in place, the confirmation of «Удалить».
 */
export const dialogMenuText = Object.freeze({
  open: 'Действия с чатом',
  /** docs/plan/75-chat-input-output.md, ВВ21. */
  pin: 'Закрепить',
  unpin: 'Открепить',
  archive: 'В архив',
  unarchive: 'Из архива',
  rename: 'Переименовать',
  remove: 'Удалить',
  name: 'Название чата',
  removeTitle: 'Удалить чат?',
  /** What the deletion leads to. */
  removeBody:
    'Чат пропадёт из списка. Если агент ещё работает, он остановится, а отложенные кредиты вернутся.',
  /** The box under it, checked as the confirmation opens. */
  removeArtifacts: 'Удалить и артефакты этого чата',
  removeArtifactsHint: 'Они попадут в корзину артефактов, их можно вернуть в течение 30 дней.',
  removeConfirm: 'Удалить',
  removeKeep: 'Оставить',
})

export const taskWayText = Object.freeze({
  /** The site's address is not https in production: the words of TASK_NOT_ACCEPTED browser_insecure. */
  insecure:
    'В браузере агент работает только с сайтами, которые открываются по защищённому адресу. Адрес сайта в кабинете поменять нельзя: добавьте сайт заново с адресом, который начинается с https://.',
  /**
   * The reminder under the field: keys and passwords go to «Настройки → Переменные», where every
   * chat of the workspace gets them (docs/plan/83-remove-projects.md, БП4); a sign-in to a site is
   * typed in the browser's own window, never in the chat.
   */
  noSecrets:
    'Не отправляйте в чат пароли и ключи: сохраните их в «Настройки → Переменные» или войдите сами в окне браузера',
})

/** The browser of a task beside its dialog (docs/plan/57-browser-tasks.md, Б12–Б17, Б27, Б29). */
export const browserText = Object.freeze({
  /** The name of the browser among the tools of the dialog (docs/plan/59, И7). */
  view: 'Браузер',
  toolbar: 'Управление браузером',
  canvas: 'Страница сайта в браузере задачи',
  status: {
    /** No session: the browser starts only when the agent needs it. */
    notStarted: 'Не запускался',
    connecting: 'Подключение',
    agent: 'Работает агент',
    waiting: 'Ждём вас',
    /** The agent answered and asked nothing: the browser waits for no one (26.10.2026). */
    idle: 'Агент ответил',
    /** The same after `/undo`: the answer was taken back. */
    rewound: taskRewoundLabel,
    user: 'Управляете вы',
    reconnecting: 'Переподключение',
    error: 'Ошибка',
    closed: 'Сессия закрыта',
    finished: 'Агент закончил',
  },
  viewOnly: 'Только просмотр',
  otherTab: 'Управление в другой вкладке',
  /** Beside the buttons of the control after «Остановить», until core has ended the task. */
  stopping: composerText.stopping,
  fullscreen: 'Во весь экран',
  exitFullscreen: 'Свернуть',
  fullscreenHint: 'Нажмите Esc, чтобы выйти из полноэкранного режима',
  more: 'Ещё',
  windowSize: 'Размер окна браузера',
  windowSizeLocked: 'Размер окна можно изменить, когда управляете вы.',
  /** Under the panel of a phone with a window of a computer (docs/plan/85, ТР11). */
  mobileHint: 'На телефоне легче смотреть мобильную версию сайта.',
  mobileHintAction: 'Мобильная версия',
  mobileHintClose: 'Скрыть подсказку',
  size: (width: number, height: number) => `${width} × ${height}`,
  tabs: 'Вкладки',
  tabOf: (index: number, count: number) => `Вкладка ${index} из ${count}`,
  untitledTab: 'Без названия',
  address: 'Адрес страницы',
  go: 'Перейти',
  reload: 'Обновить страницу',
  manualHint:
    'Агент не видит страницу, пока управляете вы. Пароль вводите прямо здесь. Чтобы вернуться к кнопкам, дважды нажмите Esc.',
  keyboard: 'Клавиатура',
  keyboardInput: 'Ввод на страницу',
  connecting: 'Подключаемся к браузеру…',
  starting: 'Браузер откроется, когда понадобится агенту.',
  neverStarted: 'Браузер в этом чате не запускался.',
  reconnecting: 'Связь прервалась. Переподключаемся…',
  reconnectingNote:
    'Агент продолжает работу — прервался только показ страницы. Пока что на экране последний кадр.',
  failed: 'Не удалось показать браузер',
  failedNote: 'Работа агента от этого не останавливается: результат появится в чате.',
  retry: 'Повторить',
  closed: 'Браузер закрыт',
  closedIdle: 'Браузер закрыт: 30 минут без действий',
  closedExpired: 'Браузер закрыт по времени',
  closedCrashed: 'Браузер закрылся из-за сбоя',
  closedNote:
    'Чтобы продолжить, напишите агенту в чате — браузер откроется заново. Войти на сайт, возможно, придётся снова.',
  finishedNote: 'Агент закончил работу в браузере. Результат — в чате.',
  help: {
    login: 'Войдите на сайт',
    captcha: 'Пройдите проверку',
    confirm: 'Подтвердите действие',
    other: 'Агенту нужна ваша помощь',
  },
  helpNote: 'Нажмите «Взять управление» и сделайте это сами — прямо на этой странице.',
  helpSecret:
    'Пока управляете вы, агент не видит страницу и то, что вы вводите. Пароль не пишите в чат.',
  /**
   * While the client controls: the plate in the feed and the live block. It names no place: the
   * browser is beside the dialog only while the client keeps it open (docs/plan/59, И12).
   */
  controlPlate: 'Управляете вы. Агент ждёт. Когда закончите, нажмите «Продолжить работу агента».',
  refused: {
    agent_in_control: 'Сейчас браузером управляет агент.',
    not_holder:
      'Браузером управляют в другой вкладке. Нажмите «Взять управление», чтобы управлять здесь.',
    not_ready: 'Агент заканчивает действие на странице. Подождите несколько секунд.',
    address_denied: 'На эту страницу агенту и вам переходить нельзя.',
    /** The same refusal in a chat without a project: the browser has no site to keep to. */
    address_denied_public:
      'Этот адрес не открыть: браузер открывает только публичные сайты по https://.',
    busy: 'Слишком много действий сразу. Подождите немного.',
    other: 'Это действие сейчас не выполнить.',
  },
  dialog: {
    title: 'Страница спрашивает',
    note: 'Сейчас управляете вы, поэтому отвечаете вы. Пока работает агент, на такие вопросы отвечает он.',
    stay: 'Остаться',
    leave: 'Покинуть',
    ok: 'ОК',
    cancel: 'Отмена',
    answer: 'Ответ странице',
    leaveQuestion: 'Покинуть страницу? Изменения могут не сохраниться.',
  },
  chooser: {
    title: 'Выберите файл для загрузки на сайт',
    note: 'Страница просит файл. Выберите из вложений задачи или загрузите новый.',
    files: 'Вложения задачи',
    none: 'У задачи пока нет вложений.',
    newNote: 'Новый файл тоже сохранится во вложениях задачи.',
    upload: 'Загрузить новый',
    cancel: 'Отмена',
    confirm: 'Загрузить на сайт',
    loading: 'Загружаем вложения…',
    loadFailed: 'Не удалось загрузить вложения задачи.',
    meta: (type: string, size: string) => `${type} · ${size}`,
  },
})

/** The links of an object a task in the browser left on the site (Б23, Б24). */
export const objectLinkText = Object.freeze({
  open: (kind: 'post' | 'page' | null) =>
    kind === 'page' ? 'Открыть страницу' : kind === 'post' ? 'Открыть запись' : 'Открыть на сайте',
  edit: 'Изменить в админке',
})

const TOOLS = 'Инструменты'

/**
 * The tools of a dialog beside it (docs/plan/59-dialog-tools-panel.md, И4–И20): «+» and its menu,
 * the panel with the tabs of the open tools, the marks of the tiles and what a tab of the changes
 * says before them. A tool is named by the words of its own panel — the browser's and those of the
 * catalogue (`previewPanelText`); only the menu names the files together with their changes (И7).
 */
export const toolText = Object.freeze({
  /** «+» in the head of the dialog and at the end of the tabs, and the title of its menu (И4, И5). */
  label: TOOLS,
  /** «+» with its dot (И13): what is new behind it, after the name. */
  labelWith: (note: string) => `${TOOLS} — ${note}`,
  /** Why «+» bears the dot, the most pressing first (И13). */
  dot: Object.freeze({
    browser: 'браузер ждёт вас',
    results: 'есть новый результат',
  }),
  /** The landmark beside the dialog (И20). */
  panel: 'Инструменты чата',
  /** The strip of the tabs of the open tools (И7). */
  tabs: 'Открытые инструменты',
  /** The edge of the panel that is dragged (И20). */
  separator: 'Ширина панели',
  /** Closes every tab at once: the panel steps aside, the dialog takes the width (И8). */
  hide: 'Скрыть панель',
  /** Back from the area of a tool on a narrow screen: closes every tab (И14). */
  back: 'К чату',
  /** The sheet of the menu below `lg` closes under a finger too (И14). */
  closeMenu: 'Закрыть меню',
  /** The hint of the cross of a tab; the cross itself is hidden from a screen reader (И7). */
  closeTab: (name: string) => `Закрыть вкладку «${name}»`,
  /** The name of the browser on its tab; an artifact or a file is named by its title (Ар44). */
  tab: Object.freeze({
    browser: browserText.view,
  }),
  /** The name of the browser in the menu. */
  item: Object.freeze({
    browser: browserText.view,
  }),
  /** The groups of the menu «+» (Ар44, board B-chat-list). */
  groups: Object.freeze({
    tools: 'Инструменты',
    made: 'Сделано в чате',
    mentioned: 'Упомянуто в чате',
    project: 'Из проекта',
    files: 'Файлы чата',
  }),
  /** «Ещё N ▾»: the tabs that do not fit the strip (Ар44). */
  more: (count: number) => `Ещё ${count}`,
  moreLabel: (count: number) => `Ещё ${count} вкладок`,
  /** The marks on the right of the tiles (И5); a browser that holds a session says who drives it. */
  mark: Object.freeze({
    open: 'Открыто',
    /** The tool is the dialog's, what it shows is not there yet. */
    notYet: 'пока нет',
    /** The dialog has ended without it. */
    none: 'нет',
    /** The session of the browser holds none any more. */
    browserClosed: 'Закрыт',
    /** Open, but its tab stands in «Ещё» (Ар44). */
    inMore: 'В «Ещё»',
  }),
})

/**
 * The words of the documents the agent made (docs/plan/67-agent-documents.md, Д4–Д8): the tab
 * «Документы» and the cards of the feed. Never «HTML» or «Markdown» (rule 10), and never «страница»:
 * a document of the chat is a document, both kinds alike; a page is what the client may publish
 * one as (plan 69, owner's answer of 13.11.2026).
 */
export const documentText = Object.freeze({
  // A document is a document, whichever kind: a page is what the client publishes (plan 69).
  kind: Object.freeze({ page: 'Документ', markdown: 'Документ' }),
  /** An artifact of the chat whose title is not read yet (docs/plan/88-artifacts.md, Ар44). */
  artifact: 'Артефакт',
  version: (number: number) => `версия ${number}`,
  versionOf: (number: number, all: number) => `Версия ${number} из ${all}`,
  open: 'Открыть',
  openLabel: (title: string) => `Открыть документ «${title}»`,
  download: 'Скачать',
  downloadLabel: (title: string) => `Скачать документ «${title}»`,
  group: (count: number) => `Документы · ${count}`,
  all: (count: number) => `Все документы (${count})`,
  list: 'Документы чата',
  search: 'Найти документ',
  nothingFound: 'Ничего не нашлось.',
  fresh: 'новое',
  versions: (count: number) => `${count} ${plural(count, 'версия', 'версии', 'версий')}`,
  refresh: 'Обновить',
  fullscreen: 'На весь экран',
  leaveFullscreen: 'Выйти из полноэкранного режима',
  newTab: 'Открыть в новой вкладке',
  /** «Открыть как артефакт» of a `.md`, `.html` or `.svg` file (docs/plan/88-artifacts.md, Ар3). */
  openAsArtifact: 'Открыть как артефакт',
  openAsArtifactFailed: 'Не удалось открыть файл как артефакт.',
  publish: 'Опубликовать как страницу',
  contents: 'Оглавление',
  source: 'Текст',
  rendered: 'Оформление',
  copy: 'Скопировать текст',
  copied: 'Текст скопирован.',
  title: 'Название документа',
  frame: (title: string) => `Документ «${title}»`,
  loading: 'Открываем документ…',
  failed: 'Не удалось открыть документ.',
  retry: 'Повторить',
  unreadable: 'Не удалось прочитать документ. Его можно скачать.',
  large: 'Документ большой для просмотра: здесь только его начало, текстом. Целиком — в файле.',
  pagesOff: 'Этот документ здесь сейчас не открывается. Его можно скачать.',
  missing: MISSING_DOCUMENT,
  empty: 'Документов пока нет. Они появятся здесь, когда агент их подготовит.',
  noContents: 'В документе нет разделов.',
})
