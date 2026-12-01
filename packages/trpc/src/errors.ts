import {
  accountSkillRefusalTexts,
  appearanceRefusalTexts,
  skillInvalidText,
  attachmentRefusalText,
  attachmentRefusals,
  chatCommandRefusals,
  chatCommandRefusalText,
  FEED_REQUEST_TEXT_LIMIT,
  feedInputText,
  feedTooLongText,
  isDomainError,
  memoryRefusalTexts,
  gitConnectionRefusalTexts,
  repoCiRunTexts,
  repoProviderKinds,
  repoPushRefusalTexts,
  repoReauthText,
  repoRefusalTexts,
  vkRefusalTexts,
  projectFileRefusals,
  projectFileRefusalText,
  projectRefusalTexts,
  projectSpaceFullText,
  type ProjectFileRefusal,
  scheduleForbidden,
  scheduledRunReasons,
  scheduledRunReasonText,
  scheduleInPast,
  scheduleLimitReached,
  scheduleChangeLimitReached,
  scheduleNotFound,
  scheduleConfirmChanged,
  scheduleNeedsClient,
  scheduleProjectGone,
  scheduleRunBusy,
  scheduleTemplatePlaceholder,
  scheduleTooOften,
  taskRefusalDetailsSchema,
  type AttachmentRefusal,
  type ChatCommandRefusal,
  type DomainError,
  type RepoProviderKind,
  type TaskRefusalDetails,
} from '@repo/domain'
import { artifactHoldTexts, artifactRefusalTexts } from '@repo/domain/artifacts'
import { TRPCError, type TRPC_ERROR_CODE_KEY } from '@trpc/server'

/** Shown instead of the real message of an unexpected failure: it may name tables or hosts. */
export const INTERNAL_ERROR_MESSAGE = 'Что-то пошло не так. Попробуйте ещё раз немного позже'
export const INVALID_INPUT_MESSAGE = 'Проверьте введённые данные'
const UNAVAILABLE_MESSAGE = 'Действие сейчас недоступно'
const SERVICE_DOWN_MESSAGE = 'Сервис временно недоступен. Попробуйте ещё раз немного позже'

/** DomainError code of consentedProcedure: the web sends the user to accept the documents. */
export const CONSENT_REQUIRED = 'CONSENT_REQUIRED'
export const CONSENT_REQUIRED_MESSAGE = 'Примите обновлённые документы, чтобы продолжить'

/** Client text for every tRPC code: what the user sees when nothing more specific is known. */
const MESSAGE_BY_TRPC_CODE: Readonly<Record<TRPC_ERROR_CODE_KEY, string>> = {
  PARSE_ERROR: INVALID_INPUT_MESSAGE,
  BAD_REQUEST: INVALID_INPUT_MESSAGE,
  UNPROCESSABLE_CONTENT: INVALID_INPUT_MESSAGE,
  UNSUPPORTED_MEDIA_TYPE: INVALID_INPUT_MESSAGE,
  PAYLOAD_TOO_LARGE: 'Слишком большой объём данных',
  UNAUTHORIZED: 'Войдите, чтобы продолжить',
  PAYMENT_REQUIRED: 'Для этого действия нужна оплата',
  FORBIDDEN: 'Недостаточно прав',
  NOT_FOUND: 'Не нашли то, что вы ищете',
  METHOD_NOT_SUPPORTED: UNAVAILABLE_MESSAGE,
  CONFLICT: UNAVAILABLE_MESSAGE,
  PRECONDITION_FAILED: UNAVAILABLE_MESSAGE,
  PRECONDITION_REQUIRED: UNAVAILABLE_MESSAGE,
  TOO_MANY_REQUESTS: 'Слишком много запросов. Подождите немного и попробуйте снова',
  TIMEOUT: 'Не дождались ответа. Попробуйте ещё раз',
  CLIENT_CLOSED_REQUEST: 'Запрос отменён',
  NOT_IMPLEMENTED: 'Эта возможность ещё в разработке',
  INTERNAL_SERVER_ERROR: INTERNAL_ERROR_MESSAGE,
  BAD_GATEWAY: SERVICE_DOWN_MESSAGE,
  SERVICE_UNAVAILABLE: SERVICE_DOWN_MESSAGE,
  GATEWAY_TIMEOUT: SERVICE_DOWN_MESSAGE,
}

const SPLIT_TASK = 'Попробуйте разбить задачу на несколько небольших'
const SAVE_FAILED = 'Не удалось сохранить работу агента'

/**
 * Client text per DomainError code. Domain messages are English and meant for the logs;
 * a code the user may meet gets its Russian text here or in MESSAGE_FROM_DETAILS below, any
 * other shows the text of its tRPC code.
 */
const MESSAGE_BY_DOMAIN_CODE: Readonly<Record<string, string>> = {
  // The refusals of artifacts (docs/plan/88-artifacts.md, §7.2), as the client reads them.
  ...artifactRefusalTexts,
  BAD_REQUEST: INVALID_INPUT_MESSAGE,
  FORBIDDEN: 'Недостаточно прав',
  NOT_FOUND: 'Не нашли то, что вы ищете',
  CONFLICT: UNAVAILABLE_MESSAGE,
  NOT_IMPLEMENTED: 'Эта возможность ещё в разработке',
  [CONSENT_REQUIRED]: CONSENT_REQUIRED_MESSAGE,
  // Projects and the project of a chat (docs/plan/84-projects.md, §4.4): the domain's texts.
  ...projectRefusalTexts,
  // The memory of a project and of the account (ПР18).
  ...memoryRefusalTexts,
  // The repository of a project and the git connections (84.17).
  ...repoRefusalTexts,
  ...repoPushRefusalTexts,
  ...repoCiRunTexts,
  ...gitConnectionRefusalTexts,
  // The skills of an account (docs/plan/97-skills.md).
  ...accountSkillRefusalTexts,
  // The built-in MCP servers and VK communities (docs/plan/99-vk-community.md).
  ...vkRefusalTexts,
  // The look of the cabinet (docs/plan/109-appearance.md, §E.6).
  ...appearanceRefusalTexts,
  BUILTIN_MCP_UNAVAILABLE: 'Сейчас нельзя подключить ключ. Попробуйте немного позже',
  BUILTIN_MCP_NOT_ALLOWED: 'Менять встроенные MCP могут только владелец и администраторы',
  BUILTIN_MCP_NEEDS_KEY: 'Чтобы включить ВКонтакте, подключите группу по ключу доступа',
  // Tariffs and their payment: what the customer can do next. Why a bank declined a payment
  // is told by the order itself (paymentFailureText of @repo/billing), not by these.
  BILLING_PAYMENTS_NOT_CONFIGURED: 'Оплата сейчас недоступна. Попробуйте ещё раз немного позже',
  BILLING_PLAN_NOT_FOUND: 'Этот тариф сейчас не продаётся. Обновите страницу и выберите другой',
  BILLING_SUBSCRIPTION_EXISTS: 'Тариф уже оформлен. Обновите страницу, чтобы увидеть его',
  BILLING_PAYMENT_DECLINED:
    'Платёж не прошёл. Попробуйте ещё раз или выберите другой способ оплаты',
  BILLING_PAYMENT_IN_PROGRESS:
    'Предыдущий платёж ещё обрабатывается. Подождите пару минут и обновите страницу',
  BILLING_PACK_NEEDS_SUBSCRIPTION:
    'Пакет кредитов можно купить только при действующем тарифе. Сначала оформите или оплатите тариф',
  BILLING_ORDER_NOT_FOUND:
    'Не нашли такой заказ. Проверьте ссылку или откройте «Тарифы» в настройках',
  // The saved payment method and auto-renewal: the page behind the refusal is out of date.
  BILLING_NO_LIVE_SUBSCRIPTION:
    'У вас нет действующего тарифа. Обновите страницу, чтобы увидеть, что изменилось',
  BILLING_NOTHING_TO_CHANGE: 'Это уже сделано. Обновите страницу, чтобы увидеть изменения',
  // The shop takes one-time payments only (YOOKASSA_AUTOPAYMENTS=off).
  BILLING_AUTO_RENEWAL_UNAVAILABLE:
    'Автопродление пока недоступно. Оформите тариф без него: он будет действовать месяц',
  // The tariff of the next period.
  BILLING_ALREADY_ON_PLAN:
    'Этот тариф у вас уже есть или уже выбран на следующий период. Обновите страницу, чтобы увидеть изменения',
  BILLING_SUBSCRIPTION_PAST_DUE:
    'Сначала оплатите тариф: последнее списание не прошло. Откройте «Тарифы» и нажмите «Оплатить сейчас»',
  // A task that is not queued: no credits to reserve, or all of them set aside for tasks in
  // work, the tariff credits of the day taken, no paid tariff and nothing left of the gift and
  // the pack.
  BILLING_NOT_ENOUGH_CREDITS:
    'Лимиты закончились: кредитов не хватает, чтобы начать задачу. Купите пакет кредитов, дождитесь начисления по тарифу или начните новый чат на бесплатной модели',
  BILLING_CREDITS_HELD:
    'Все кредиты отложены под задачи в работе. Дождитесь, пока они закончатся, или купите пакет кредитов',
  BILLING_DAILY_LIMIT_REACHED:
    'Кредиты по тарифу на сегодня закончились. Завтра их снова можно будет тратить, а продолжить сегодня можно с пакетом кредитов — подробности в разделе «Использование»',
  BILLING_TASK_NEEDS_SUBSCRIPTION:
    'Кредиты закончились. Чтобы ставить задачи дальше, выберите или оплатите тариф в разделе «Тарифы» либо начните новый чат на бесплатной модели',
  // The free model (docs/plan/111-free-model.md): its turns of the day, and the model of a chat
  // that cannot change between free and paid.
  FREE_MODEL_DAILY_LIMIT:
    'На сегодня бесплатные запросы к агенту закончились. Продолжить можно завтра или в новом чате на платной модели — для неё нужны кредиты, их дают тарифы в разделе «Тарифы»',
  CHAT_MODEL_LOCKED:
    'В этом чате модель не меняется между бесплатной и платными. Начните новый чат с нужной моделью',
  // No usable credit rate: the platform's own state, nothing the customer can pay or change.
  BILLING_CREDIT_RATE_MISSING:
    'Задачи сейчас не принимаются: мы обновляем расчёт кредитов. Попробуйте ещё раз немного позже',
  // Size and count limits of a turn (spec §8): what the client can do about them.
  PUBLICATION_TOO_LARGE: `Изменения получились слишком большими, и мы не можем их сохранить. ${SPLIT_TASK}`,
  SNAPSHOT_TOO_LARGE: `Работа агента заняла слишком много места, и мы не можем её сохранить. ${SPLIT_TASK}`,
  REPOSITORY_TOO_LARGE:
    'Файлы сайта занимают слишком много места, и агент пока не может с ними работать',
  REPOSITORY_UNSUPPORTED:
    'Часть файлов сайта агент пока не умеет обрабатывать: ярлыки, вложенные проекты или файлы с необычными именами. Напишите нам — поможем разобраться',
  // The agent's changes broke a publication rule (spec §8, §10): nothing was saved.
  PUBLICATION_FORBIDDEN:
    'Агент попытался изменить файлы, которые менять нельзя. Изменения не сохранены',
  PUBLICATION_SECRET: 'В изменениях нашлось что-то похожее на пароль или ключ — мы их не сохранили',
  // Turn and snapshot failures (P1, P2).
  SNAPSHOT_NOT_WRITTEN: `${SAVE_FAILED}. Попробуйте ещё раз`,
  SNAPSHOT_SAVE_FAILED: `${SAVE_FAILED}. Мы проверим, что случилось, а до тех пор новые задачи для этого сайта недоступны`,
  SNAPSHOT_LOAD_FAILED:
    'Не удалось восстановить прошлую работу агента. Попробуйте ещё раз немного позже',
  TURN_INTERRUPTED: 'Работа агента остановлена. Если вы её не отменяли, попробуйте ещё раз',
  TURN_EXEC_FAILED: 'Агент не смог закончить работу. Попробуйте ещё раз',
  TURN_OUTPUT_REJECTED: 'Не удалось принять результат работы агента. Попробуйте ещё раз',
  TURN_OUTPUT_TOO_LARGE: `Агент написал слишком много, и мы остановили его работу. ${SPLIT_TASK}`,
  DRIVER_PREPARE_INVALID:
    'Не удалось подготовить агента к работе. Попробуйте ещё раз немного позже',
  LEASE_LOST: 'Работа агента прервана. Попробуйте ещё раз',
  SITE_BUSY: 'С сайтом сейчас идёт другая работа. Попробуйте ещё раз, когда она закончится',
  // Every recovery hold, including ones that clear on their own; no notification exists yet (P12).
  SITE_HELD:
    'С прошлой работой на сайте произошёл сбой, мы её заканчиваем. Попробуйте ещё раз немного позже',
  SANDBOX_COMMAND_FAILED:
    'Агент не смог выполнить работу из-за технического сбоя. Попробуйте ещё раз немного позже',
  // The runner VM did not take the turn or lost touch with it; recovery lost the agent (P2).
  RUNNER_UNAVAILABLE:
    'Не получается связаться с агентом из-за технического сбоя. Попробуйте ещё раз немного позже',
  EXEC_LOST: 'Работа агента прервалась из-за технического сбоя. Попробуйте ещё раз',
  GIT_OPERATION_FAILED:
    'Не удалось получить или сохранить файлы сайта. Попробуйте ещё раз немного позже',
  // A dialog, its preview and the release of its changes (docs/plan/53-chat-preview-release.md).
  CHAT_NOT_CONFIGURED: 'Чаты сейчас недоступны. Попробуйте ещё раз немного позже',
  // The domain of pages is not set up here (docs/plan/67-agent-documents.md, Д3).
  PAGES_UNAVAILABLE: 'Этот документ сейчас не открывается. Скачайте файл',
  // «Опубликовать по ссылке» and «Опубликовать как страницу» (docs/plan/69-pages.md, Ст25, Ст32).
  PAGES_OFF: 'Публикация страниц сейчас недоступна',
  DOC_NOT_READY: 'Документ ещё пишется: опубликовать можно, когда агент его допишет',
  PAGE_NOT_PUBLISHABLE: 'Опубликовать страницей можно только документ .html или .md',
  PAGE_CONTENT_REFUSED: 'Эту страницу опубликовать нельзя. Попросите агента её исправить',
  PAGE_TAKEN_DOWN: 'Эта страница снята. Верните её в разделе «Страницы», чтобы опубликовать снова',
  PAGE_LIMIT: 'Достигнут предел публикаций страниц. Попробуйте позже',
  PAGE_BUSY: 'Агент сейчас публикует эту страницу. Опубликуйте её, когда он закончит ответ',
  // The trash of «Страницы» (docs/plan/73-pages-sites.md, Дер2, Дер3).
  PAGE_DELETED:
    'Эта страница в корзине. Верните её в разделе «Страницы», чтобы снова с ней работать',
  PAGE_NOT_DELETED: 'Сначала удалите страницу, потом её можно удалить навсегда',
  PAGE_PATH_TAKEN: 'Этот адрес уже занят другой страницей сайта',
  PAGE_NAME_TAKEN: 'Это имя уже занято другим сайтом. Выберите другое',
  PAGE_NAME_INVALID: 'Имя — от 3 до 25 латинских букв, цифр и дефисов, без служебных слов',
  PAGE_NAME_NEEDS_PLAN: 'Своё имя сайта доступно на тарифах «Бизнес» и «Агентство»',
  PAGE_HAS_CHILDREN: 'Внутри этой страницы есть другие страницы',
  PAGE_PARENT_MISSING: 'Такой страницы-родителя в сайте нет',
  PAGE_PARENT_DELETED: 'Сначала верните страницу, в которую вложена эта',
  PAGE_PATH_TOO_DEEP: 'Так страницы окажутся слишком глубоко: не больше 8 уровней',
  PAGE_SITE_LIMIT:
    'На вашем тарифе больше сайтов не создать. Удалите ненужный сайт или перейдите на тариф выше',
  PAGE_FORBIDDEN: 'Менять страницы может владелец или администратор рабочего пространства',
  PAGE_VERSION_CHANGED:
    'У этой страницы уже появилась новая версия. Посмотрите её и опубликуйте ещё раз, если нужно',
  // «Запланированные задачи» (docs/plan/82-scheduled-tasks.md): the domain words them for the client already.
  SCHEDULE_NOT_FOUND: scheduleNotFound().message,
  SCHEDULE_FORBIDDEN: scheduleForbidden().message,
  SCHEDULE_TOO_OFTEN: scheduleTooOften().message,
  SCHEDULE_IN_PAST: scheduleInPast().message,
  SCHEDULE_TEMPLATE_PLACEHOLDER: scheduleTemplatePlaceholder().message,
  SCHEDULE_RUN_BUSY: scheduleRunBusy().message,
  SCHEDULE_PROJECT_GONE: scheduleProjectGone().message,
  SCHEDULE_NEEDS_CLIENT: scheduleNeedsClient().message,
  SCHEDULE_CONFIRM_CHANGED: scheduleConfirmChanged().message,
  SCHEDULE_LIMIT: scheduleLimitReached().message,
  SCHEDULE_CHANGE_LIMIT: scheduleChangeLimitReached().message,
  SCHEDULE_RUN_REFUSED: 'Задача не запустилась. Попробуйте ещё раз немного позже',
  // The Transit key of the workspace was not made before the task (docs/plan/57, Б32).
  WORKSPACE_KEY_UNAVAILABLE:
    'Не удалось начать задание из-за технического сбоя. Попробуйте ещё раз немного позже',
  TASK_NOT_ACCEPTED: 'Задания для этого сайта сейчас не принимаются',
  TASK_ID_INVALID: 'Не удалось начать чат. Обновите страницу и попробуйте ещё раз',
  TASK_TEXT_EMPTY: 'Напишите, что нужно сделать на сайте',
  TASK_TEXT_TOO_LONG: feedTooLongText(FEED_REQUEST_TEXT_LIMIT),
  TASK_TEXT_HAS_SECRET: feedInputText.secret,
  TASK_TEXT_INVALID:
    'В сообщении есть символы, которые мы не можем сохранить. Уберите их и отправьте снова',
  TELEGRAM_OFF: 'Telegram здесь пока не подключён',
  TELEGRAM_LINK_TOO_MANY: 'Ссылок за час получено слишком много. Попробуйте позже',
  TASK_BUSY:
    'Подождите: агент ещё работает. Написать можно будет, когда он закончит или задаст вопрос',
  TASK_FINISHED: 'Чат завершён. Чтобы попросить что-то ещё, начните новый',
  // The client's own instructions to the agent (docs/plan/76-agent-instructions.md, И3).
  AGENT_INSTRUCTIONS_TOO_LONG: 'Инструкции длиннее 2000 знаков. Сократите их',
  AGENT_INSTRUCTIONS_SECRET:
    'В инструкциях похоже на пароль или ключ. Уберите его: инструкции уходят агенту в каждом чате',
  // The queue of a chat (docs/plan/75-chat-input-output.md, ВВ1–ВВ4).
  TASK_NOT_BUSY: 'Агент уже закончил — отправьте сообщение ещё раз',
  TASK_QUEUE_FULL: 'В очереди уже 10 сообщений. Дождитесь, пока агент возьмёт их',
  TASK_QUEUE_GONE: 'Это сообщение уже ушло агенту',
  TASK_CONTINUE_REQUIRED:
    'Кредиты, отложенные на эту работу, закончились. Нажмите «Продолжить», чтобы агент работал дальше',
  TASK_NOTHING_TO_CONTINUE:
    'Продолжать нечего: чат не ждёт вашего решения. Обновите страницу, чтобы увидеть, что изменилось',
  TASK_ATTEMPTS_EXHAUSTED:
    'Эту задачу больше нельзя продолжить: на неё ушли все заходы, которые даются одной задаче. Начните новый чат или напишите нам',
  CHAT_COMMAND_UNAVAILABLE:
    'Эта команда сейчас недоступна. Обновите страницу, чтобы увидеть, что изменилось',
  RELEASE_IN_PROGRESS: 'Сейчас выпускается новая версия сайта. Дождитесь, пока выпуск закончится',
  // A task in the cloud browser and the files of messages (docs/plan/57-browser-tasks.md).
  TASK_NOTHING_TO_RESUME:
    'Продолжать нечего: задание не ждёт ваших действий. Обновите страницу, чтобы увидеть, что изменилось',
  BROWSER_UNAVAILABLE: 'Работа в браузере сейчас недоступна. Попробуйте ещё раз немного позже',
  ATTACHMENT_NOT_READY:
    'Не все файлы готовы к отправке. Дождитесь, пока они загрузятся, или прикрепите их заново',
  ATTACHMENT_REFUSED: 'Этот файл прикрепить нельзя',
  ATTACHMENT_SENT: 'Этот файл уже отправлен в чат, удалить его нельзя',
  ATTACHMENTS_LIMIT:
    'Слишком много файлов ждут отправки. Отправьте или удалите их и попробуйте снова',
  AGENT_SKILL_NOT_ALLOWED: 'Менять навыки агента могут только владелец и администраторы',
  AGENT_SKILL_NAME_INVALID:
    'Имя навыка — латинские буквы, цифры и дефис, до 32 знаков, начинается с буквы. Исправьте его и попробуйте снова',
  AGENT_SKILL_URL_INVALID:
    'Укажите адрес сервера MCP, который начинается с https://, без логина, ключа и параметров после знака «?». Адреса из цифр и внутренние имена не подходят',
  AGENT_SKILL_EXISTS: 'Навык с таким именем уже есть. Выберите другое имя',
  AGENT_SKILL_LIMIT: 'Добавить больше навыков нельзя. Удалите ненужный и попробуйте снова',
  AGENT_SKILL_NOT_FOUND: 'Такого навыка нет. Обновите страницу',
  AGENT_SKILL_BUILTIN: 'Навык платформы нельзя удалить, его можно только выключить',
  // MCP servers with a key (docs/plan/81-mcp-server-credentials.md).
  AGENT_SKILL_HEADER_INVALID:
    'Имя заголовка — латинские буквы, цифры и дефис, а ключ — от 8 знаков, одной строкой, без русских букв. Исправьте и попробуйте снова',
  AGENT_SKILL_AUTH_UNAVAILABLE:
    'Сейчас нельзя подключить сервер с ключом. Попробуйте немного позже',
  AGENT_SKILL_CHECK_FAILED: 'Сервер не ответил как сервер MCP. Проверьте адрес и попробуйте снова',
  AGENT_SKILL_KEYLESS: 'У этого сервера нет ключа, который можно заменить',
  WORKSPACE_ENV_NOT_ALLOWED: 'Переменные могут менять только владелец и администраторы',
  WORKSPACE_ENV_NAME_INVALID:
    'Имя переменной может состоять только из заглавных латинских букв, цифр и знака подчёркивания и должно начинаться с буквы. Исправьте его и сохраните снова',
  WORKSPACE_ENV_NAME_RESERVED: 'Это имя занято платформой. Выберите другое имя переменной',
  WORKSPACE_ENV_VALUE_INVALID:
    'Значение не должно быть пустым или слишком длинным. Проверьте, что вы вставили его целиком',
  WORKSPACE_ENV_LIMIT:
    'Переменных уже 64 — больше добавить нельзя. Удалите ненужную и попробуйте снова',
  WORKSPACE_ENV_CHANGED: 'Переменную только что изменили. Обновите страницу и попробуйте ещё раз',
}

const CODE_BY_HTTP_STATUS: Readonly<Record<number, TRPC_ERROR_CODE_KEY>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  408: 'TIMEOUT',
  409: 'CONFLICT',
  412: 'PRECONDITION_FAILED',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE_CONTENT',
  428: 'PRECONDITION_REQUIRED',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
}

export function trpcCodeForStatus(httpStatus: number): TRPC_ERROR_CODE_KEY {
  return (
    CODE_BY_HTTP_STATUS[httpStatus] ?? (httpStatus >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST')
  )
}

/** One of three forms of a word by the number before it: 1 кредит, 2 кредита, 5 кредитов. */
function plural(count: number, one: string, few: string, many: string): string {
  const tens = count % 100
  const units = count % 10
  if (tens >= 11 && tens <= 14) return many
  if (units === 1) return one
  return units >= 2 && units <= 4 ? few : many
}

/** «2 500»: a count of credits, its thousands held together like those of a sum of money. */
const counted = (count: number) =>
  String(count).replace(/\B(?=(\d{3})+$)/g, String.fromCharCode(0xa0))

/**
 * The details of a refused task (`taskRefusal` of @repo/domain), when the error carries them
 * whole: the reason, the three numbers and, with a refusal by the day, the day. They never
 * leave the server; a sentence is built from them here.
 */
function refusalOf(details: unknown): TaskRefusalDetails | null {
  const parsed = taskRefusalDetailsSchema.safeParse(details)
  return parsed.success ? parsed.data : null
}

const CHOOSE_PLAN = 'Выберите тариф в разделе «Тарифы» или начните новый чат на бесплатной модели'

/** `details.reason` of a refusal, when it is a string. */
function reasonOf(details: unknown): string | null {
  const { reason }: { reason?: unknown } =
    typeof details === 'object' && details !== null ? details : {}
  return typeof reason === 'string' ? reason : null
}

/** `details.refusal` of a refused command of the chat, when it is one the chat knows. */
function commandRefusalOf(details: unknown): ChatCommandRefusal | null {
  const { refusal }: { refusal?: unknown } =
    typeof details === 'object' && details !== null ? details : {}
  return chatCommandRefusals.find((known) => known === refusal) ?? null
}

/**
 * Why a task is refused without a paid tariff, by the reason of the refusal: what is told
 * first, before the way out. A reason that is not here is told in the general words of its
 * code.
 */
function withoutTariff({ reason, spendable, needed }: TaskRefusalDetails): string | null {
  switch (reason) {
    case 'gift_spent':
      return 'Кредиты закончились.'
    case 'gift_below_start': {
      const left = plural(spendable, 'Остался', 'Осталось', 'Осталось')
      const gift = plural(spendable, 'кредит', 'кредита', 'кредитов')
      return `${left} ${counted(spendable)} ${gift}, а на новую задачу нужно не меньше ${counted(needed)}.`
    }
    default:
      return null
  }
}

/**
 * Client texts that name a number from the details of their DomainError. The text never
 * depends on the details being there: without the number it says the same in general words.
 */
const PAGE_REFUSAL_TEXT: Readonly<Record<string, string>> = {
  too_large: 'Эта страница слишком большая, чтобы её опубликовать. Попросите агента её сократить',
  not_utf8: 'Это не текстовый документ: страницей его опубликовать нельзя',
  password_form:
    'В странице есть поле пароля, которое отправляет его на другой адрес: такую страницу опубликовать нельзя. Попросите агента это исправить',
  embedded_token:
    'В странице есть то, что похоже на ключ или пароль: показывать это всем нельзя. Попросите агента убрать это',
  turn_key:
    'В странице есть то, что похоже на ключ или пароль: показывать это всем нельзя. Попросите агента убрать это',
  client_value:
    'В странице есть значение одной из ваших переменных: показывать его всем нельзя. Попросите агента убрать это',
}

const PAGE_LIMIT_TEXT: Readonly<Record<string, string>> = {
  publishesPerHour: 'За последний час опубликовано слишком много страниц. Попробуйте через час',
  pagesPerWorkspace:
    'Достигнут предел страниц в рабочем пространстве. Снятые страницы тоже считаются, удалённые — нет: удалите ненужные или напишите нам',
  contentBytes: PAGE_REFUSAL_TEXT.too_large!,
}

/** The value of one string field of the details of a refusal; null — none. */
const detail = (details: unknown, field: string): string | null => {
  if (typeof details !== 'object' || details === null) return null
  const value = (details as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : null
}

/** `details.limit` of a refusal, when it is a whole number of at least one. */
const limitOf = (details: unknown): number | null => {
  const limit =
    typeof details === 'object' && details !== null
      ? (details as Record<string, unknown>).limit
      : undefined
  return typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 ? limit : null
}

/** Why a check of an MCP server failed (plan 81), in words that say what to do. */
const SKILL_CHECK_TEXT: Readonly<Record<string, string>> = {
  unauthorized: 'Сервер не принял ключ. Проверьте имя заголовка и ключ и попробуйте снова',
  needs_login:
    'Сервер просит войти через свою страницу, а не ключ. Выберите «Вход через страницу сервера» и попробуйте снова',
  unreachable: 'Сервер не отвечает по этому адресу. Проверьте адрес и попробуйте снова',
  address_refused: 'Адрес ведёт во внутреннюю сеть. Укажите адрес сервера в интернете',
  not_mcp: 'По этому адресу отвечает не сервер MCP. Проверьте полный адрес вместе с путём',
}

const MESSAGE_FROM_DETAILS: Readonly<Record<string, (details: unknown) => string>> = {
  // Who holds a block of an artifact (docs/plan/88-artifacts.md, Ар17): a person or an agent.
  ARTIFACT_BLOCK_HELD: (details) => {
    const reason = detail(details, 'reason')
    return reason === 'human' || reason === 'checking' || reason === 'claim'
      ? artifactHoldTexts[reason]
      : artifactRefusalTexts.ARTIFACT_BLOCK_HELD
  },
  // A sign-in to renew names the provider of its connection when the thrower knew it (rule 8:
  // the brand is data); without it — neutral words (docs/plan/84-projects.md, §10).
  GIT_CONNECTION_REAUTH: (details) => {
    const provider = detail(details, 'provider')
    return repoReauthText(
      provider !== null && (repoProviderKinds as readonly string[]).includes(provider)
        ? (provider as RepoProviderKind)
        : null,
    )
  },
  // Why a skill was refused (docs/plan/97-skills.md, Нв10): the reason, never the skill's text.
  SKILL_INVALID: (details) => skillInvalidText(detail(details, 'reason')),
  AGENT_SKILL_CHECK_FAILED: (details) =>
    SKILL_CHECK_TEXT[detail(details, 'reason') ?? ''] ??
    MESSAGE_BY_DOMAIN_CODE.AGENT_SKILL_CHECK_FAILED!,
  // The scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп16, Зп24, Зп31): the number of the
  // limit, and why «Запустить сейчас» did not start, in the words of the list of runs.
  SCHEDULE_LIMIT: (details) => {
    const limit = limitOf(details)
    return limit === null
      ? MESSAGE_BY_DOMAIN_CODE.SCHEDULE_LIMIT!
      : scheduleLimitReached(limit).message
  },
  SCHEDULE_CHANGE_LIMIT: (details) => {
    const limit = limitOf(details)
    return limit === null
      ? MESSAGE_BY_DOMAIN_CODE.SCHEDULE_CHANGE_LIMIT!
      : scheduleChangeLimitReached(limit).message
  },
  SCHEDULE_RUN_REFUSED: (details) => {
    const reason = reasonOf(details)
    return reason !== null && (scheduledRunReasons as readonly string[]).includes(reason)
      ? `Задача не запустилась: ${scheduledRunReasonText[reason as keyof typeof scheduledRunReasonText]}`
      : MESSAGE_BY_DOMAIN_CODE.SCHEDULE_RUN_REFUSED!
  },
  // A publication of the client (docs/plan/69-pages.md, Ст25, Ст32): why, in words that say
  // what to do — never the content itself.
  PAGE_CONTENT_REFUSED: (details) =>
    PAGE_REFUSAL_TEXT[detail(details, 'reason') ?? ''] ??
    MESSAGE_BY_DOMAIN_CODE.PAGE_CONTENT_REFUSED!,
  PAGE_LIMIT: (details) =>
    PAGE_LIMIT_TEXT[detail(details, 'limit') ?? ''] ?? MESSAGE_BY_DOMAIN_CODE.PAGE_LIMIT!,
  // The sites of pages of the tariff (docs/plan/73-pages-sites.md, Дер36): the number it allows.
  PAGE_SITE_LIMIT: (details) => {
    const limit =
      typeof details === 'object' && details !== null
        ? (details as Record<string, unknown>).limit
        : undefined
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1)
      return MESSAGE_BY_DOMAIN_CODE.PAGE_SITE_LIMIT!
    // «до N» takes the genitive plural whatever the number: «до 2 сайтов», «до 21 сайтов».
    const sites = limit === 1 ? 'один сайт' : `до ${limit} сайтов`
    return `На вашем тарифе — ${sites} из страниц. Удалите ненужный сайт или перейдите на тариф выше`
  },
  // The support's take-down is not undone by a deletion (docs/plan/73-pages-sites.md, Дер3).
  PAGE_TAKEN_DOWN: (details) =>
    detail(details, 'by') === 'operator'
      ? 'Страницу сняла поддержка — удалить её нельзя'
      : MESSAGE_BY_DOMAIN_CODE.PAGE_TAKEN_DOWN!,
  // A task that was refused although the page offered it: the page was out of date. The page
  // itself tells these cases from its read model; here the sentence is built from the details
  // of the refusal, with the numbers the customer can check.
  BILLING_NOT_ENOUGH_CREDITS: (details) => {
    const refusal = refusalOf(details)
    // A few credits are left, fewer than a new task needs.
    if (refusal === null || refusal.spendable < 1 || refusal.spendable >= refusal.needed) {
      return MESSAGE_BY_DOMAIN_CODE.BILLING_NOT_ENOUGH_CREDITS!
    }
    const { spendable, needed } = refusal
    const left = plural(spendable, 'остался', 'осталось', 'осталось')
    const credits = plural(spendable, 'кредит', 'кредита', 'кредитов')
    return `Лимиты закончились: ${left} ${counted(spendable)} ${credits}, а на новую задачу нужно не меньше ${counted(needed)}. Купите пакет кредитов, дождитесь начисления по тарифу или начните новый чат на бесплатной модели`
  },
  // The tariff credits of the day: what is left of it and the gift and the pack cannot start
  // the task, or nothing is left of it. The next day lifts it, and so does a pack.
  BILLING_DAILY_LIMIT_REACHED: (details) => {
    const refusal = refusalOf(details)
    const day = refusal?.reason === 'daily_limit' ? refusal.day : undefined
    if (refusal === null || day === undefined) {
      return MESSAGE_BY_DOMAIN_CODE.BILLING_DAILY_LIMIT_REACHED!
    }
    const { spendableNow, needed } = refusal
    if (day.used < day.limit && spendableNow !== undefined && spendableNow >= 1) {
      const credits = plural(spendableNow, 'кредит', 'кредита', 'кредитов')
      return `Сегодня можно потратить ещё ${counted(spendableNow)} ${credits}, а на новую задачу нужно не меньше ${counted(needed)}. Купите пакет кредитов — он дневным лимитом не ограничен — или поставьте задачу завтра`
    }
    // The day can have taken more than the limit of now after a retry, which the day does not
    // bound, or after a renewal onto a smaller plan. The details carry what the day took, not how
    // much of it is set aside: the page itself tells set-aside credits that come back (`dayTaken`).
    const spent =
      day.used <= day.limit
        ? `потрачено ${counted(day.used)} из ${counted(day.limit)}`
        : `дневной лимит — ${counted(day.limit)}`
    const upTo = plural(day.limit, 'кредита', 'кредитов', 'кредитов')
    return `Кредиты по тарифу на сегодня закончились: ${spent}. Завтра снова можно будет потратить до ${counted(day.limit)} ${upTo}, а продолжить сегодня можно с пакетом кредитов`
  },
  BILLING_CREDITS_HELD: (details) => {
    const refusal = refusalOf(details)
    if (refusal === null || refusal.held < 1) return MESSAGE_BY_DOMAIN_CODE.BILLING_CREDITS_HELD!
    return `Кредиты заняты задачами в работе: под них отложено ${counted(refusal.held)}. Дождитесь, пока задачи закончатся, или купите пакет кредитов`
  },
  BILLING_TASK_NEEDS_SUBSCRIPTION: (details) => {
    const refusal = refusalOf(details)
    const why = refusal === null ? null : withoutTariff(refusal)
    return why === null
      ? MESSAGE_BY_DOMAIN_CODE.BILLING_TASK_NEEDS_SUBSCRIPTION!
      : `${why} ${CHOOSE_PLAN}`
  },
  // Why a dialog is not taken (task.create): `details.reason`.
  TASK_NOT_ACCEPTED: (details) => {
    const reason = reasonOf(details)
    if (reason === 'site_not_active')
      return 'Задания для этого сайта пока не принимаются: сайт ещё не подключён или его работа приостановлена. Подробности — в разделе «Обзор»'
    if (reason === 'not_synthetic')
      return 'Это тестовая среда: здесь принимаются задания только для проверочных сайтов. Настоящие данные в неё не передаются'
    // A new dialog, «Попробовать ещё» and a switch of the model or the level alike: the pair of
    // the model and the level (docs/plan/108-chat-models.md) has no profile with a price now.
    if (reason === 'class_unavailable')
      return 'Сейчас эта модель на этом уровне размышления недоступна. Выберите другую модель или уровень либо попробуйте немного позже'
    if (reason === 'browser_unavailable')
      return 'Сейчас этот проект недоступен для чата. Попробуйте ещё раз немного позже'
    if (reason === 'browser_insecure')
      return 'В браузере агент работает только с сайтами, которые открываются по защищённому адресу. Адрес сайта в кабинете поменять нельзя: добавьте сайт заново с адресом, который начинается с https://'
    return MESSAGE_BY_DOMAIN_CODE.TASK_NOT_ACCEPTED!
  },
  // Why a file is not attached (attachment.start): `details.reason`, in the words of the domain.
  ATTACHMENT_REFUSED: (details) => {
    const reason = reasonOf(details)
    return reason !== null && (attachmentRefusals as readonly string[]).includes(reason)
      ? attachmentRefusalText[reason as AttachmentRefusal].replace(/\.$/, '')
      : MESSAGE_BY_DOMAIN_CODE.ATTACHMENT_REFUSED!
  },
  // Why a file of a project is not taken (docs/plan/84-projects.md, ПР8): `details.reason`.
  PROJECT_FILE_REFUSED: (details) => {
    const reason = reasonOf(details)
    return reason !== null && (projectFileRefusals as readonly string[]).includes(reason)
      ? projectFileRefusalText[reason as ProjectFileRefusal]
      : MESSAGE_BY_DOMAIN_CODE.PROJECT_FILE_REFUSED!
  },
  // Whose room is full: the project's or the workspace's (`details.scope`).
  PROJECT_SPACE_FULL: (details) => {
    const scope = detail(details, 'scope')
    return scope === 'project' || scope === 'workspace'
      ? projectSpaceFullText[scope]
      : MESSAGE_BY_DOMAIN_CODE.PROJECT_SPACE_FULL!
  },
  // A command of the chat the server refused: the words `task.commands` shows for it.
  CHAT_COMMAND_UNAVAILABLE: (details) => {
    const refusal = commandRefusalOf(details)
    return refusal === null
      ? MESSAGE_BY_DOMAIN_CODE.CHAT_COMMAND_UNAVAILABLE!
      : chatCommandRefusalText[refusal].replace(/\.$/, '')
  },
}

function textFor(code: TRPC_ERROR_CODE_KEY, domainError: DomainError | null): string {
  if (domainError !== null) {
    if (Object.hasOwn(MESSAGE_FROM_DETAILS, domainError.code)) {
      return MESSAGE_FROM_DETAILS[domainError.code]!(domainError.details)
    }
    if (Object.hasOwn(MESSAGE_BY_DOMAIN_CODE, domainError.code)) {
      return MESSAGE_BY_DOMAIN_CODE[domainError.code]!
    }
  }
  return MESSAGE_BY_TRPC_CODE[code]
}

/**
 * The tRPC error for a DomainError. Its message is the Russian client text, so server
 * callers (createCaller in RSC) never show the English domain message either; that one
 * stays in `cause`.
 */
export function toTRPCError(error: DomainError): TRPCError {
  const code = trpcCodeForStatus(error.httpStatus)
  return new TRPCError({ code, message: textFor(code, error), cause: error })
}

/**
 * The only texts a client ever sees: by DomainError code, else by tRPC code. Raw messages
 * (English domain messages, zod issues, tRPC's own errors, driver errors) never leave the
 * server outside development.
 */
export function clientMessage(error: TRPCError): string {
  return textFor(error.code, isDomainError(error.cause) ? error.cause : null)
}

/** Issues of a failed zod (or Standard Schema) validation, if that is what failed. */
function validationIssues(cause: unknown): unknown[] | undefined {
  if (typeof cause !== 'object' || cause === null) return undefined
  const { issues } = cause as { issues?: unknown }
  return Array.isArray(issues) ? issues : undefined
}

interface ErrorShape {
  message: string
  code: number
  data: { code: string; httpStatus: number; path?: string; stack?: string }
}

/** Development only: what actually went wrong. */
export interface ErrorDetails {
  /** The original message: the DomainError's own, zod's or the thrown error's. */
  message: string
  /** Issues of a failed input or output validation. */
  issues?: unknown[]
}

/**
 * Error shape sent to clients: a Russian message on «вы» (clientMessage) and the DomainError
 * code in `data.domainCode`; a refused command of the chat adds which refusal it was,
 * `data.refusal` — one of `chatCommandRefusals`, the same id `task.commands` gives — so the
 * screen can offer the way out without parsing words. Nothing else of the details leaves the server. The original message, zod issues and the stack
 * trace are added only in development.
 */
/**
 * What a refusal of an artifact tells the page that made the write (§7.2): the block as it is now
 * (`ARTIFACT_STALE` — the three-way merge needs it), who holds it (`ARTIFACT_BLOCK_HELD`). The
 * writer may read it anyway: it is the checked text of a block it may edit.
 */
function artifactDetailsOf(error: DomainError): unknown {
  if (error.code !== 'ARTIFACT_STALE' && error.code !== 'ARTIFACT_BLOCK_HELD') return undefined
  const details = error.details
  return details !== null && typeof details === 'object' ? details : undefined
}

export function formatError<S extends ErrorShape>(shape: S, error: TRPCError, isDev: boolean) {
  const domainCode = isDomainError(error.cause) ? error.cause.code : null
  const artifact = isDomainError(error.cause) ? artifactDetailsOf(error.cause) : undefined
  const refusal = !isDomainError(error.cause)
    ? null
    : error.cause.code === 'CHAT_COMMAND_UNAVAILABLE'
      ? commandRefusalOf(error.cause.details)
      : null
  const { stack, ...data } = shape.data
  let details: ErrorDetails | undefined
  if (isDev) {
    const issues = validationIssues(error.cause)
    const message = isDomainError(error.cause) ? error.cause.message : error.message
    details = issues ? { message, issues } : { message }
  }
  return {
    ...shape,
    message: clientMessage(error),
    data: {
      ...data,
      domainCode,
      ...(refusal === null ? {} : { refusal }),
      ...(artifact === undefined ? {} : { artifact }),
      ...(details ? { details } : {}),
      ...(isDev && stack ? { stack } : {}),
    },
  }
}
