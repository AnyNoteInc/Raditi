// The stand of the built-in MCP server «Почта» (docs/plan/107-agent-mail.md, Пч10): `pnpm verify:mail`.
// A disposable PostgreSQL with every migration and the seeds, and the fake of api.sendsay.ru
// (fake-sendsay.mjs) spoken to by the real sendsay-api client. The classes of core and mcp come from
// their `dist`, the packages from their sources. Nothing of the working `.env` is read.
//   M1 the switch: on by default, off means absent and refused, on again;
//   M2 the whole path: mail_send → the reservation → the end of the turn → the outbox → SendSay,
//      to the verified address of the chat's author only, with the card «Письмо уходит на вашу почту»;
//   M2b documents from the turn and the inbox, or no letter at all if one is missing;
//   M2c an earlier file and the checked version of a document, even after a newer edit;
//   M3 secrets: a key of the turn or a value of the client in a letter — never sent, the card says why;
//   M4 an unverified address: refused at the tool, and at the end of the turn if it changed since;
//   M5 the template: the HTML of the agent is escaped, only http(s) links become links;
//   M6 the limits, a failed turn and the sweep: three a turn, nothing of a broken turn leaves.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { createRuntime } from '../browser-task-verify/runtime.mjs'
import { startPostgres } from '../browser-task-verify/services.mjs'
import { POSTGRES_IMAGE } from '../browser-task-verify/stand.mjs'
import { fakeSendsayState, startFakeSendsay } from './fake-sendsay.mjs'

const root = resolve(import.meta.dirname, '../../..')
const rt = createRuntime({ root })
/** A package of the repository from its sources (Node strips the types). */
const source = (path) => pathToFileURL(join(root, path)).href
const run = randomBytes(4).toString('hex')
export const MAIL_STAND_LABEL = 'io.raditi.mail-verify'
const stand = `raditi-mail-verify-${run}`
const names = {
  run,
  stand,
  label: `${MAIL_STAND_LABEL}=${run}`,
  containers: { postgres: `${stand}-postgres` },
}

const API_KEY = rt.secret(randomBytes(24).toString('hex'))
const TURN_KEY = rt.secret(`rk_${randomBytes(24).toString('hex')}`)
const CLIENT_VALUE = rt.secret(`client-${randomBytes(16).toString('hex')}`)
const APP_URL = 'https://raditi.test'

/** What only the turn knows, as the supervisor of core gives it at the end of a pass. */
const refusesText = (text) =>
  text.includes(TURN_KEY) ? 'turn_key' : text.includes(CLIENT_VALUE) ? 'client_value' : null

/** A UUID v7 — the id of a chat must be one (CHECK `tasks_chat_id_check`). */
function v7() {
  const random = randomUUID().replaceAll('-', '')
  const hex = `${Date.now().toString(16).padStart(12, '0')}7${random.slice(13, 16)}8${random.slice(17)}`
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const owned = { directory: null, fake: null, db: null }

/** The two buckets in memory. Each read starts a fresh stream as a retry would. */
function memoryStorage() {
  const objects = new Map()
  return {
    async put(bucket, key, bytes) {
      objects.set(`${bucket}/${key}`, Buffer.from(bytes))
    },
    async get(bucket, key) {
      const bytes = objects.get(`${bucket}/${key}`)
      return bytes ? Readable.from([Buffer.from(bytes)]) : null
    },
  }
}

function deliveredFilesMatch(letter, documents) {
  return (
    letter.attaches?.length === documents.length &&
    documents.every(({ name, type, bytes }, index) => {
      const file = letter.attaches[index]
      return (
        file.name === name &&
        file['mime-type'] === type &&
        file.encoding === 'base64' &&
        file.content === bytes.toString('base64')
      )
    })
  )
}

async function preflight() {
  const inspected = await rt.docker(['image', 'inspect', POSTGRES_IMAGE], { allowFailure: true })
  if (inspected.code !== 0)
    throw new Error(`The pinned image is not pulled: docker pull ${POSTGRES_IMAGE}`)
  for (const dist of [
    'apps/core/dist/artifacts/artifact-checks.js',
    'apps/core/dist/tasks/agent-mail-changes.js',
    'apps/core/dist/tasks/chat-files.js',
    'apps/mcp/dist/mail/mail-service.js',
  ]) {
    const built = await rt.run('test', ['-f', join(root, dist)], { allowFailure: true })
    if (built.code !== 0) throw new Error(`Build first: pnpm --filter core --filter mcp build`)
  }
}

async function main() {
  rt.setStage('preflight')
  await preflight()
  owned.directory = await mkdtemp(join(tmpdir(), 'raditi-mail-verify-'))

  rt.setStage('services')
  const postgres = await startPostgres(rt, names, owned.directory)
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    CI: '1',
    DATABASE_URL: postgres.url,
  }
  for (const step of ['db:deploy', 'db:seed']) {
    const done = await rt.run('pnpm', ['--filter', '@repo/db', step], { env, timeoutMs: 300_000 })
    if (done.code !== 0) throw new Error(`${step} failed`)
  }
  rt.passed('disposable PostgreSQL with every migration and the seeds')

  process.env.DATABASE_URL = postgres.url
  process.env.APP_ENV = 'test'
  const db_ = await import(source('packages/db/src/index.ts'))
  const { createCaller } = await import(source('packages/trpc/src/index.ts'))
  const { createMailer } = await import(source('packages/mail/src/index.ts'))
  const { createSendsayTransport } = await import(source('packages/mail/src/sendsay.ts'))
  const { deliverNotification } = await import(source('packages/notifications/src/index.ts'))
  const { packOutbox } = await import(source('packages/snapshots/src/index.ts'))
  const domain = await import(source('packages/domain/src/index.ts'))
  const { ArtifactChecks } = await import('../../../apps/core/dist/artifacts/artifact-checks.js')
  const { AgentMailChanges } = await import('../../../apps/core/dist/tasks/agent-mail-changes.js')
  const { ChatFiles } = await import('../../../apps/core/dist/tasks/chat-files.js')
  const { McpMailService } = await import('../../../apps/mcp/dist/mail/mail-service.js')
  const Sendsay = createRequire(join(root, 'packages/mail/package.json'))('sendsay-api')

  const db = db_.createPrismaClient({ databaseUrl: postgres.url, log: [] })
  owned.db = db
  const state = fakeSendsayState({ apiKey: API_KEY })
  owned.fake = await startFakeSendsay(state)
  const client = new (Sendsay.default ?? Sendsay)({ apiKey: API_KEY, apiUrl: owned.fake.baseUrl })
  const mailer = createMailer({ transport: createSendsayTransport({ apiKey: API_KEY }, client) })

  const email = `${randomUUID()}@mail-verify.example.ru`
  const user = await db.user.create({ data: { name: 'Мария', email, emailVerified: true } })
  await db.userConsent.createMany({
    data: domain.legalDocuments.flatMap((document) =>
      document.required && document.consentType
        ? [
            {
              userId: user.id,
              documentType: document.consentType,
              documentVersion: document.version,
              granted: true,
              source: 'sign_up',
            },
          ]
        : [],
    ),
  })
  const caller = createCaller({
    prisma: db,
    headers: new Headers(),
    user,
    session: {
      id: randomUUID(),
      userId: user.id,
      token: `mail-verify-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
      ipAddress: null,
      userAgent: null,
    },
    billing: null,
    chat: { appEnv: 'test', browser: null, storage: () => ({}), secrets: () => ({}) },
    builtinMcp: null,
  })

  const mcp = new McpMailService({
    // The store of MailModule of mcp, from the same functions of @repo/db.
    store: {
      enabled: (id) => db_.agentMailEnabled(db, id),
      reserve: (input) => db_.reserveAgentMail(db, input),
    },
  })
  const storage = memoryStorage()
  const changes = new AgentMailChanges({ db, storage, appUrl: APP_URL })
  let workspaceId = null
  const chat = async (title) => {
    const task = await db.task.create({
      data: { id: v7(), workspaceId, createdById: user.id, status: 'awaiting_user', title },
    })
    return {
      id: task.id,
      scope: () => ({
        keyId: randomUUID(),
        taskId: task.id,
        workspaceId,
        sessionId: 'mail-verify',
        turn: 1,
        firstEpoch: 1,
        epoch: 1,
        requirements: { repository: false, browser: false },
        builtinMcp: ['mail'],
      }),
      turn: () => 1,
    }
  }
  const rows = (taskId, type) =>
    db.taskEvent.findMany({ where: { taskId, type }, orderBy: { id: 'asc' } })
  const completedTurn = (taskId, turnNo) =>
    db.taskTurn.create({
      data: {
        taskId,
        turnNo,
        status: 'completed',
        driverId: 'opencode',
        image: `registry.invalid/raditi/opencode@sha256:${'a'.repeat(64)}`,
      },
    })
  /** The letters core put into the outbox, delivered as NotificationsProcessor delivers them. */
  const deliverPending = async () => {
    const events = await db.outboxEvent.findMany({
      where: { topic: 'notifications', type: 'agent.letter', status: 'pending' },
      orderBy: { createdAt: 'asc' },
    })
    for (const event of events) {
      await deliverNotification(
        { type: event.type, payload: event.payload },
        { mailer, db, storage },
      )
      await db.outboxEvent.update({ where: { id: event.id }, data: { status: 'published' } })
    }
    return events.length
  }

  // --- M1 -------------------------------------------------------------------------------------
  rt.begin('M1', 'the switch: on by default, off is absent')
  const turnedOn = await caller.builtinMcp.switch({ server: 'mail', enabled: true })
  workspaceId = turnedOn.workspaceId
  await db.workspaceBuiltinMcp.deleteMany({ where: { workspaceId } })
  const view = await caller.builtinMcp.list({})
  const mail = view.servers.find((server) => server.server === 'mail')
  rt.check(
    mail?.enabled === true && mail.needsKey === false,
    '«Почта» is on with no switch made, and needs no key',
    mail,
  )
  rt.check(
    (await db_.enabledBuiltinMcp(db, workspaceId)).includes('mail'),
    'the admission of mcp offers the family mail by default',
  )
  await caller.builtinMcp.switch({ server: 'mail', enabled: false })
  rt.check(
    !(await db_.enabledBuiltinMcp(db, workspaceId)).includes('mail'),
    'off: the admission of mcp offers no family mail',
  )
  const offChat = await chat('Выключено')
  const off = await mcp.send(offChat.scope(), { subject: 'Тема', body: 'Текст' })
  rt.check(
    !off.ok && off.code === 'MAIL_OFF',
    'a call made after the switch is refused MAIL_OFF',
    off,
  )
  rt.check(
    (await db.mailReservation.count({ where: { taskId: offChat.id } })) === 0,
    'nothing is reserved',
  )
  await caller.builtinMcp.switch({ server: 'mail', enabled: true })
  rt.check(
    (await db_.enabledBuiltinMcp(db, workspaceId)).includes('mail'),
    'on again with one switch',
  )
  rt.end()

  // --- M2 -------------------------------------------------------------------------------------
  rt.begin('M2', 'the whole path to SendSay')
  const report = await chat('Отчёт по продажам')
  const sent = await mcp.send(report.scope(), {
    subject: 'Отчёт по продажам за ноябрь',
    body: '# Итоги\n\n- Выручка выросла на **12%**\n- Подробности: https://example.ru/report',
  })
  rt.check(
    sent.ok && !JSON.stringify(sent).includes(email),
    'mail_send reserves the letter and never shows the address',
    sent,
  )
  rt.check(state.letters.length === 0, 'nothing is sent during the turn')
  await changes.apply(report.id, report.turn(), refusesText)
  const card = (await rows(report.id, 'feed.mail_sent'))[0]
  rt.check(
    card?.payload?.subject === 'Отчёт по продажам за ноябрь' &&
      !JSON.stringify(card.payload).includes(email),
    'the end of the turn writes the card «Письмо уходит на вашу почту» without the address',
    card?.payload,
  )
  rt.check((await deliverPending()) === 1, 'one letter agent.letter in the outbox')
  const letter = state.letters[0]
  rt.check(
    letter?.to === email && letter.group === 'personal' && letter.fromEmail === 'noreply@raditi.ru',
    'SendSay got the letter for the verified address of the author, from noreply@raditi.ru',
    { to: letter?.to === email, group: letter?.group },
  )
  rt.check(
    letter?.subject === 'Отчёт по продажам за ноябрь' &&
      letter.html.includes('<strong>12%</strong>') &&
      letter.html.includes(`${APP_URL}/chats/${report.id}`) &&
      letter.text.includes('Выручка выросла') &&
      letter.attaches === undefined,
    'the letter has the words of the agent, its Markdown and the link to the chat',
  )
  await changes.apply(report.id, report.turn(), refusesText)
  rt.check(
    (await deliverPending()) === 0 && (await rows(report.id, 'feed.mail_sent')).length === 1,
    'a second end of the same turn sends nothing again',
  )
  rt.end()

  // --- M2b ------------------------------------------------------------------------------------
  rt.begin('M2b', 'the documents of the turn and its inbox travel together')
  const docs = await chat('Документы')
  const taskId = docs.id
  const turn = docs.turn()
  const pdf = {
    name: 'Отчёт.pdf',
    type: 'application/pdf',
    bytes: Buffer.from('%PDF-1.7\n%\xff\xfb\xfa\xf9\n%%EOF\n', 'latin1'),
  }
  const csv = {
    name: 'Продажи.csv',
    type: 'text/csv',
    bytes: Buffer.from('Город,Выручка\nКазань,45600\n'),
  }
  const attachmentId = v7()
  const s3Key = domain.attachmentKey(workspaceId, attachmentId)
  await storage.put('inbox', s3Key, csv.bytes)
  await db.attachment.create({
    data: {
      id: attachmentId,
      workspaceId,
      taskId,
      uploadedById: user.id,
      source: 'web',
      status: 'bound',
      boundAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
      s3Key,
      fileName: csv.name,
      sizeBytes: csv.bytes.length,
      contentType: csv.type,
    },
  })
  const withFiles = await mcp.send(docs.scope(), {
    subject: 'Отчёт и таблица',
    body: 'Оба документа во вложении.',
    attachments: [{ file: pdf.name }, { attachmentId }],
  })
  const missing = await mcp.send(docs.scope(), {
    subject: 'Неполный комплект',
    body: 'Этого письма не должно быть.',
    attachments: [{ attachmentId }, { file: 'Нет.pdf' }],
  })
  rt.check(withFiles.ok && missing.ok, 'mail_send reserves before the turn publishes its files')
  await completedTurn(taskId, turn)
  const files = new ChatFiles({ db, storage })
  const written = await files.deliver({ taskId, turn, outbox: await packOutbox([pdf]) })
  rt.check(written === 1, 'the PDF is a file of this turn in the chat')
  await changes.apply(taskId, turn, refusesText, [domain.turnInboxPath(attachmentId, csv.name)])
  const mailed = await rows(taskId, 'feed.mail_sent')
  const refusedDocs = await rows(taskId, 'feed.mail_left')
  rt.check(
    mailed.length === 1 &&
      mailed[0].payload.reservedId === withFiles.reservationId &&
      isDeepStrictEqual(mailed[0].payload.attachmentNames, [pdf.name, csv.name]),
    'the card lists both names in the requested order',
  )
  rt.check(
    refusedDocs.length === 1 && refusedDocs[0].payload.reason === 'attachment',
    'a missing file refuses the entire second letter, even with one valid document',
  )
  const queued = await db.outboxEvent.findUniqueOrThrow({
    where: { dedupeKey: `agent.letter:${withFiles.reservationId}` },
    select: { payload: true },
  })
  const payload = JSON.stringify(queued.payload)
  const documents = [pdf, csv]
  rt.check(
    documents.every(
      ({ bytes }) =>
        !payload.includes(bytes.toString('base64')) &&
        !payload.includes(JSON.stringify([...bytes])) &&
        !payload.includes(bytes.toString().split('\n')[0]),
    ),
    'the outbox carries references, never the file contents',
  )
  rt.check((await deliverPending()) === 1, 'only the complete letter leaves')
  const delivered = state.letters.at(-1)
  rt.check(
    delivered.to === email &&
      delivered.subject === 'Отчёт и таблица' &&
      deliveredFilesMatch(delivered, documents),
    'SendSay received the original names, MIME types and bytes of the PDF and CSV',
  )
  rt.end()

  // --- M2c ------------------------------------------------------------------------------------
  rt.begin('M2c', 'an earlier file and a document as checked at the end of the turn')
  const next = turn + 1
  const agent = { kind: 'agent', taskId, turnNo: next }
  const { id: documentId } = await db_.createArtifact(db, {
    workspaceId,
    kind: 'document',
    title: 'Итоги месяца',
    actor: agent,
  })
  const edit = (actor, op) =>
    db_.applyArtifactOps(db, {
      actor,
      batch: { artifactId: documentId, opId: randomUUID(), ops: [op] },
    })
  await edit(agent, {
    op: 'insert',
    block: 'sales',
    after: null,
    kind: 'section',
    props: { heading: 'Продажи' },
    content: 'Продано 50 билетов.',
  })
  const combined = await mcp.send(
    { ...docs.scope(), turn: next },
    {
      subject: 'Итоги с приложением',
      body: 'Прикладываю отчёт и итоги месяца.',
      attachments: [{ previousFile: pdf.name }, { documentId }],
    },
  )
  rt.check(combined.ok, 'mail_send takes the previous file and the document of this chat')
  await completedTurn(taskId, next)
  await new ArtifactChecks({ db }).settle(taskId, next, refusesText)
  const original = await db_.currentDocMarkdown(db, { workspaceId, documentId })
  rt.check(
    original?.markdown === '# Итоги месяца\n\n## Продажи\n\nПродано 50 билетов.\n',
    'core checked and saved the Markdown before the end of the turn',
  )
  await changes.apply(taskId, next, refusesText)
  const markdown = {
    name: 'Итоги месяца.md',
    type: 'text/markdown',
    bytes: Buffer.from(original.markdown),
  }
  const combinedCard = (await rows(taskId, 'feed.mail_sent')).at(-1)
  rt.check(
    combinedCard?.payload.reservedId === combined.reservationId &&
      isDeepStrictEqual(combinedCard.payload.attachmentNames, [pdf.name, markdown.name]),
    'the second turn queues both attachments under their visible names',
  )
  // A user edit between enqueue and delivery must not change the letter.
  const person = { kind: 'user', userId: user.id }
  await edit(person, { op: 'replace', block: 'sales', ifRev: 1, content: 'Продано 75 билетов.' })
  const updated = await db_.saveArtifactVersion(db, { artifactId: documentId, actor: person })
  rt.check(updated.no > original.version, 'a later edit has its own document version')
  rt.check((await deliverPending()) === 1, 'one letter with the earlier PDF and the document')
  rt.check(
    deliveredFilesMatch(state.letters.at(-1), [pdf, markdown]),
    'SendSay received the earlier PDF and the exact Markdown version that was queued',
  )
  rt.end()

  // --- M3 -------------------------------------------------------------------------------------
  rt.begin('M3', 'secrets never leave')
  const leaky = await chat('Секреты')
  await mcp.send(leaky.scope(), { subject: 'Ключи', body: `Ваш ключ: ${TURN_KEY}` })
  await mcp.send(leaky.scope(), { subject: `Значение ${CLIENT_VALUE}`, body: 'Текст' })
  await mcp.send(leaky.scope(), {
    subject: 'Доступ',
    body: 'password: Sup3rS3cretPassw0rd!',
  })
  await changes.apply(leaky.id, leaky.turn(), refusesText)
  const left = await rows(leaky.id, 'feed.mail_left')
  rt.check(
    left.length === 3 && left.every((row) => row.payload.reason === 'secret'),
    'a key of the turn, a value of the client and a password: three cards «не отправлено», reason secret',
    left.map((row) => row.payload),
  )
  rt.check(
    !JSON.stringify(left.map((row) => row.payload)).includes(TURN_KEY) &&
      !JSON.stringify(left.map((row) => row.payload)).includes(CLIENT_VALUE),
    'the cards never repeat the words of the letter',
  )
  rt.check((await deliverPending()) === 0, 'nothing in the outbox')
  const unchecked = await chat('Без проверки')
  await mcp.send(unchecked.scope(), { subject: 'Тема', body: 'Текст' })
  await changes.apply(unchecked.id, unchecked.turn(), null)
  rt.check(
    (await rows(unchecked.id, 'feed.mail_left'))[0]?.payload.reason === 'failed' &&
      (await deliverPending()) === 0,
    'without the values of the turn (Vault silent) the letter is not sent unchecked',
  )
  rt.end()

  // --- M4 -------------------------------------------------------------------------------------
  rt.begin('M4', 'only a verified address')
  await db.user.update({ where: { id: user.id }, data: { emailVerified: false } })
  const early = await chat('Не подтверждена')
  const refused = await mcp.send(early.scope(), { subject: 'Тема', body: 'Текст' })
  rt.check(
    !refused.ok && refused.code === 'MAIL_EMAIL_UNVERIFIED',
    'an unverified address is refused at the tool',
    refused,
  )
  await db.user.update({ where: { id: user.id }, data: { emailVerified: true } })
  const late = await chat('Отозвана')
  await mcp.send(late.scope(), { subject: 'Тема', body: 'Текст' })
  await db.user.update({ where: { id: user.id }, data: { emailVerified: false } })
  await changes.apply(late.id, late.turn(), refusesText)
  rt.check(
    (await rows(late.id, 'feed.mail_left'))[0]?.payload.reason === 'unverified' &&
      (await deliverPending()) === 0,
    'an address unverified during the turn: not sent, the card says why',
  )
  await db.user.update({ where: { id: user.id }, data: { emailVerified: true } })
  const named = await mcp.send(early.scope(), {
    subject: 'Тема',
    body: 'Текст',
    to: 'stranger@example.ru',
  })
  rt.check(
    !named.ok && named.code === 'MAIL_ARGUMENTS_INVALID',
    'a recipient named by the model is refused',
  )
  rt.end()

  // --- M5 -------------------------------------------------------------------------------------
  rt.begin('M5', 'the template escapes the agent')
  const xss = await chat('Вёрстка')
  const before = state.letters.length
  await mcp.send(xss.scope(), {
    subject: 'Проверка <b>вёрстки</b>',
    body: [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(2)>',
      '[нажмите](javascript:alert(3))',
      '[сайт](https://user:pass@example.ru/)',
      '[хороший](https://example.ru/ok)',
    ].join('\n\n'),
  })
  await changes.apply(xss.id, xss.turn(), refusesText)
  await deliverPending()
  const html = state.letters[before]?.html ?? ''
  rt.check(
    html !== '' &&
      !/<script|<img|<[^>]*\sonerror=|href="javascript:|href="https:\/\/user:pass@/i.test(html) &&
      html.includes('&lt;script&gt;'),
    'tags, handlers, javascript: and links with credentials stay text',
    { empty: html === '', reason: (await rows(xss.id, 'feed.mail_left'))[0]?.payload },
  )
  rt.check(
    html.includes('href="https://example.ru/ok"'),
    'an https link without credentials is a link',
  )
  rt.end()

  // --- M6 -------------------------------------------------------------------------------------
  rt.begin('M6', 'the limits, a failed turn, the sweep')
  const many = await chat('Много писем')
  const answers = []
  for (let i = 1; i <= 4; i += 1)
    answers.push(await mcp.send(many.scope(), { subject: `Письмо ${i}`, body: 'Текст' }))
  rt.check(
    answers.slice(0, 3).every((answer) => answer.ok) && answers[3].code === 'MAIL_TURN_LIMIT',
    'three letters a turn, the fourth is refused MAIL_TURN_LIMIT',
  )
  await changes.fail(many.id, many.turn())
  const failed = await rows(many.id, 'feed.mail_left')
  rt.check(
    failed.length === 3 &&
      failed.every((row) => row.payload.reason === 'failed') &&
      (await deliverPending()) === 0,
    'a failed turn sends none of its letters and tells each',
  )
  const stale = await chat('Брошенный ход')
  await mcp.send(stale.scope(), { subject: 'Тема', body: 'Текст' })
  const swept = await db_.closeStaleAgentMails(db, new Date(Date.now() + 60_000))
  rt.check(
    swept >= 1 &&
      (await db.mailReservation.count({ where: { taskId: stale.id, outcome: null } })) === 0,
    'the sweep closes the letters of a turn that never ended',
  )
  const sentToday = await db.mailReservation.count({
    where: { userId: user.id, outcome: 'done' },
  })
  await db.mailReservation.createMany({
    data: Array.from({ length: domain.agentMailLimits.perUserDay - sentToday }, () => ({
      id: v7(),
      workspaceId,
      taskId: stale.id,
      turnNo: 99,
      userId: user.id,
      payload: { subject: 'Старое', body: 'Текст' },
      outcome: 'done',
      reason: 'sent',
      closedAt: new Date(),
    })),
  })
  const daily = await chat('Суточный лимит')
  const over = await mcp.send(daily.scope(), { subject: 'Тема', body: 'Текст' })
  rt.check(
    !over.ok && over.code === 'MAIL_DAILY_LIMIT',
    `letter ${domain.agentMailLimits.perUserDay + 1} of a day is refused MAIL_DAILY_LIMIT`,
    over,
  )
  rt.end()
}

async function cleanup() {
  const quiet = { allowFailure: true, cleanup: true }
  await owned.fake?.close().catch(() => {})
  await owned.db?.$disconnect().catch(() => {})
  const ids = (await rt.docker(['ps', '-aq', '--filter', `label=${names.label}`], quiet)).output
    .split('\n')
    .filter(Boolean)
  if (ids.length > 0) await rt.docker(['rm', '-f', '-v', ...ids], quiet)
  if (owned.directory) await rm(owned.directory, { recursive: true, force: true })
  const left = (await rt.docker(['ps', '-aq', '--filter', `label=${names.label}`], quiet)).output
  return left.trim() === ''
}

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => rt.controller.abort())

try {
  await main()
  console.log(
    `PASS the mail stand: ${rt.rows.map((row) => `${row.id} ${row.checks}`).join(', ')} checks`,
  )
} catch (error) {
  console.error(`FAIL the mail stand at ${rt.stage}: ${rt.redact(error.message ?? String(error))}`)
  process.exitCode = 1
} finally {
  if (await cleanup()) console.log('PASS disposable PostgreSQL and the fake of SendSay removed')
  else {
    console.error('FAIL cleanup of the mail stand: containers are left')
    process.exitCode = 1
  }
}
