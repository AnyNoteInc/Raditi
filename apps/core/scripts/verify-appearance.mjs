/* global console */
// The stand of the agent's changes of the cabinet's look (docs/plan/109-appearance.md, §C.3, §E.9,
// slice 109.10): `pnpm verify:appearance`. A disposable PostgreSQL with every migration and the
// seeds; the classes of mcp (McpAppearanceService over its PostgreSQL store, the policy of the
// families) and of core (AppearanceChanges, the planner's predicate) come from their `dist`, the
// packages from their sources. Nothing of the working `.env` is read. Five scenarios:
//   A1 a pass reserves through mcp and completes with the author's words: applied, one card;
//   A2 a pass whose words do not speak of the look: a proposal, the look stays; «Применить»;
//   A3 a cancelled pass applied nothing and says so;
//   A4 a pass without its client: no family, the call refused SCHEDULE_FORBIDDEN, no section;
//   A5 a reservation no end of a turn reached: swept without a card.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import process from 'node:process'

import { callerEnv, createRuntime } from '../../../infra/dev/browser-task-verify/runtime.mjs'
import { startPostgres } from '../../../infra/dev/browser-task-verify/services.mjs'
import { POSTGRES_IMAGE } from '../../../infra/dev/browser-task-verify/stand.mjs'

const root = resolve(import.meta.dirname, '../../..')
const rt = createRuntime({ root })
/** A package of the repository from its sources (Node strips the types). */
const source = (path) => pathToFileURL(join(root, path)).href
/** A class of an app from its build. */
const built = (path) => pathToFileURL(join(root, path)).href
const run = randomBytes(4).toString('hex')
export const APPEARANCE_STAND_LABEL = 'io.raditi.appearance-verify'
const stand = `raditi-appearance-verify-${run}`
const names = {
  run,
  stand,
  label: `${APPEARANCE_STAND_LABEL}=${run}`,
  containers: { postgres: `${stand}-postgres` },
}

const DIST = [
  'apps/core/dist/tasks/appearance-changes.js',
  'apps/core/dist/tasks/turn-planner.js',
  'apps/mcp/dist/appearance/appearance-service.js',
  'apps/mcp/dist/appearance/appearance-store.js',
  'apps/mcp/dist/access/mcp-policy.js',
]

const owned = { directory: null, db: null }

async function preflight() {
  const inspected = await rt.docker(['image', 'inspect', POSTGRES_IMAGE], { allowFailure: true })
  if (inspected.code !== 0)
    throw new Error(`The pinned image is not pulled: docker pull ${POSTGRES_IMAGE}`)
  for (const dist of DIST) {
    const there = await rt.run('test', ['-f', join(root, dist)], { allowFailure: true })
    if (there.code !== 0) throw new Error('Build first: pnpm --filter core --filter mcp build')
  }
}

async function main() {
  rt.setStage('preflight')
  await preflight()
  owned.directory = await mkdtemp(join(tmpdir(), 'raditi-appearance-verify-'))

  rt.setStage('services')
  const postgres = await startPostgres(rt, names, owned.directory)
  const env = { ...callerEnv, CI: '1', DATABASE_URL: postgres.url }
  for (const step of ['db:deploy', 'db:seed']) {
    const done = await rt.run('pnpm', ['--filter', '@repo/db', step], { env, timeoutMs: 300_000 })
    if (done.code !== 0) throw new Error(`${step} failed`)
  }
  rt.passed('disposable PostgreSQL with every migration and the seeds')

  process.env.DATABASE_URL = postgres.url
  process.env.APP_ENV = 'test'
  const { createPrismaClient, decideAppearanceProposal, userAppearanceOf } = await import(
    source('packages/db/src/index.ts')
  )
  const domain = await import(source('packages/domain/src/index.ts'))
  const { AppearanceChanges } = await import(built('apps/core/dist/tasks/appearance-changes.js'))
  const { appearanceOffered } = await import(built('apps/core/dist/tasks/turn-planner.js'))
  const { McpAppearanceService } = await import(
    built('apps/mcp/dist/appearance/appearance-service.js')
  )
  const { postgresAppearanceStore } = await import(
    built('apps/mcp/dist/appearance/appearance-store.js')
  )
  const { MCP_UNATTENDED_REFUSAL, mcpCallNeedsClient, mcpToolFamiliesOf } = await import(
    built('apps/mcp/dist/access/mcp-policy.js')
  )

  const db = createPrismaClient({ databaseUrl: postgres.url, log: [] })
  owned.db = db
  const quiet = { log: () => {}, warn: (line) => console.log(`WARN ${line}`) }
  const mcp = new McpAppearanceService({ store: postgresAppearanceStore(db) })
  const core = new AppearanceChanges({ db, logger: quiet })

  const author = await db.user.create({
    data: {
      name: 'Appearance verification',
      email: `${randomUUID()}@appearance-verify.example.ru`,
    },
  })
  const workspace = await db.workspace.create({
    data: { name: 'Appearance verification', dataClass: 'synthetic' },
  })
  await db.member.create({ data: { workspaceId: workspace.id, userId: author.id, role: 'owner' } })

  /** The admission of a turn as mcp reads it for this chat (§C.1). */
  const accessOf = (taskId, turn, { unattended = false } = {}) => ({
    keyId: randomUUID(),
    taskId,
    workspaceId: workspace.id,
    sessionId: taskId,
    turn,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: false },
    memory: null,
    appearance: { userId: author.id, agentMayChange: true },
    ...(unattended ? { unattended: true } : {}),
  })
  const chat = () =>
    db.task.create({
      data: { workspaceId: workspace.id, createdById: author.id },
      select: { id: true },
    })
  const cardsOf = async (taskId) =>
    (
      await db.taskEvent.findMany({
        where: { taskId, type: 'feed.appearance_change' },
        orderBy: { id: 'asc' },
        select: { type: true, payload: true },
      })
    ).map((row) => domain.readFeedRow(row.type, row.payload))
  const changeOf = (taskId, turnNo = 1) =>
    db.appearanceChange.findUniqueOrThrow({ where: { taskId_turnNo: { taskId, turnNo } } })

  // --- A1 -------------------------------------------------------------------------------------
  rt.begin('A1', 'a pass that asked: reserved by mcp, applied by core with one card')
  const asked = await chat()
  const first = await mcp.set(accessOf(asked.id, 1), {
    changes: { scheme: 'dark', colors: { accent: '#2f8f5b' } },
  })
  const second = await mcp.set(accessOf(asked.id, 1), {
    changes: { background: { kind: 'motion', preset: 'aurora' } },
  })
  rt.check(
    first.ok && second.ok && first.value.reservedId === second.value.reservedId,
    'two calls of appearance_set reserve one row of the turn',
    { first, second },
  )
  rt.check(
    (await userAppearanceOf(db, author.id)).version === 0,
    'nothing changes while the turn runs',
  )
  await core.apply(asked.id, 1, { asked: true })
  const applied = await changeOf(asked.id)
  const look = await userAppearanceOf(db, author.id)
  rt.check(
    applied.status === 'applied' && applied.afterVersion === 1 && look.version === 1,
    'the end of the pass applies it: version 1, by the agent',
    { status: applied.status, version: look.version },
  )
  rt.check(
    look.updatedBy === 'agent' &&
      look.spec.scheme === 'dark' &&
      look.spec.background?.kind === 'motion',
    'the look folds both requests',
  )
  const appliedCards = await cardsOf(asked.id)
  rt.check(
    appliedCards.length === 1 &&
      appliedCards[0].type === 'feed.appearance_change' &&
      appliedCards[0].outcome === 'applied' &&
      appliedCards[0].changeId === applied.id &&
      appliedCards[0].swatches?.light.length === 4,
    'one card feed.appearance_change, applied, with the swatches of the resolver',
    appliedCards,
  )
  rt.check(
    domain.feedAppearanceChangeText(appliedCards[0]).startsWith('Оформление кабинета изменено:'),
    'the card reads in words of the platform',
  )
  rt.end()

  // --- A2 -------------------------------------------------------------------------------------
  rt.begin('A2', 'a pass whose words did not ask: a proposal')
  const proposedChat = await chat()
  await mcp.set(accessOf(proposedChat.id, 1), { changes: { frame: { gap: 32 } } })
  await core.apply(proposedChat.id, 1, { asked: false })
  const proposed = await changeOf(proposedChat.id)
  rt.check(proposed.status === 'proposed' && proposed.reason === 'not_asked', 'proposed, not asked')
  rt.check(
    (await userAppearanceOf(db, author.id)).version === 1,
    'the look stays until the client applies it',
  )
  rt.check(
    (await cardsOf(proposedChat.id))[0]?.outcome === 'proposed',
    'the card offers «Применить»',
  )
  await decideAppearanceProposal(db, { userId: author.id, changeId: proposed.id, accept: true })
  const accepted = await userAppearanceOf(db, author.id)
  rt.check(
    accepted.version === 2 && accepted.updatedBy === 'user' && accepted.spec.frame?.gap === 32,
    '«Применить» applies it by the client',
  )
  rt.end()

  // --- A3 -------------------------------------------------------------------------------------
  rt.begin('A3', 'a cancelled pass applied nothing')
  const cancelled = await chat()
  await mcp.set(accessOf(cancelled.id, 1), { changes: { scheme: 'light' } })
  await core.fail(cancelled.id, 1)
  // A late end of the same turn finds nothing to apply.
  await core.apply(cancelled.id, 1, { asked: true })
  const left = await changeOf(cancelled.id)
  rt.check(left.status === 'left' && left.reason === 'failed', 'left: failed')
  rt.check((await userAppearanceOf(db, author.id)).version === 2, 'the look did not change')
  const leftCards = await cardsOf(cancelled.id)
  rt.check(
    leftCards.length === 1 &&
      domain.feedAppearanceChangeText(leftCards[0]) ===
        'Оформление не изменено: ответ агента оборвался.',
    'one card «Оформление не изменено: ответ агента оборвался»',
    leftCards,
  )
  rt.end()

  // --- A4 -------------------------------------------------------------------------------------
  rt.begin('A4', 'a pass without its client')
  const scheduled = await chat()
  const unattended = accessOf(scheduled.id, 1, { unattended: true })
  const families = mcpToolFamiliesOf(unattended, { allowedHosts: [], appearanceTools: true })
  rt.check(
    !families.includes('appearance') && !families.includes('appearance_changes'),
    'mcp offers no family of the look',
    families,
  )
  const call = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'appearance_set', arguments: { changes: { scheme: 'dark' } } },
  }
  rt.check(mcpCallNeedsClient(call), 'a stale call of appearance_set needs the client')
  const refused = await mcp.set(unattended, { changes: { scheme: 'dark' } })
  rt.check(
    !refused.ok &&
      refused.code === 'SCHEDULE_FORBIDDEN' &&
      MCP_UNATTENDED_REFUSAL.code === refused.code,
    'the tool refuses it SCHEDULE_FORBIDDEN',
    refused,
  )
  rt.check(
    (await db.appearanceChange.count({ where: { taskId: scheduled.id } })) === 0,
    'nothing reserved',
  )
  const facts = {
    task: { id: scheduled.id, createdBy: { id: author.id } },
    appearanceAgent: true,
    unattended: { name: 'Курс валют' },
  }
  rt.check(
    !appearanceOffered(facts) && appearanceOffered({ ...facts, unattended: null }),
    'core writes no section of the look for it, and one for a pass the client watches (К12)',
  )
  rt.end()

  // --- A5 -------------------------------------------------------------------------------------
  rt.begin('A5', 'a reservation no end reached')
  const lost = await chat()
  await mcp.set(accessOf(lost.id, 1), { changes: { scheme: 'dark' } })
  await db.appearanceChange.update({
    where: { taskId_turnNo: { taskId: lost.id, turnNo: 1 } },
    data: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) },
  })
  const swept = await core.sweep(new Date(Date.now() - 2 * 60 * 60 * 1000))
  const sweptRow = await changeOf(lost.id)
  rt.check(
    swept >= 1 && sweptRow.status === 'left' && sweptRow.reason === 'failed',
    'the sweep leaves it failed',
  )
  rt.check((await cardsOf(lost.id)).length === 0, 'without a card')
  rt.end()
  rt.note('the redraw of an open cabinet and the card are proven by the tests of web and e2e')
}

async function cleanup() {
  const quiet = { allowFailure: true, cleanup: true }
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
    `PASS the appearance stand: ${rt.rows.map((row) => `${row.id} ${row.checks}`).join(', ')} checks`,
  )
} catch (error) {
  console.error(
    `FAIL the appearance stand at ${rt.stage}: ${rt.redact(error.message ?? String(error))}`,
  )
  process.exitCode = 1
} finally {
  if (await cleanup()) console.log('PASS disposable PostgreSQL removed')
  else {
    console.error('FAIL cleanup of the appearance stand: containers are left')
    process.exitCode = 1
  }
}
