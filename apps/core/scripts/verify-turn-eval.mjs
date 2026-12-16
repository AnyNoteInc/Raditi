/* global Buffer, URL, console */
// verify:turn-eval — full turns of the product on recorded requests (docs/plan/102-harness-eval.md,
// И1, ИР1–ИР3; plan 101, §А.6.2). The real apps core (its turn planner and instructions, the
// OpenCode driver, the sandbox of a turn), llm, mcp (search_web, read_page, artifact_* …) and the
// browser worker (the renderer of artifact_layout) of a private build of this tree, on disposable
// PostgreSQL, Redis, SeaweedFS and OpenBao. The web is recorded: the search of mcp reaches a
// fixture server instead of Yandex, the page reader reads the fixtures' pages (intercept.mjs), and
// the agent's own egress (webfetch, curl) has no internet unless `--internet` is given.
//
// Without `--live` the model is the scripted synthetic Z.ai (requests.mjs, model.mjs): a rehearsal
// CI can run. With `--live` the role llm reaches GLM on api.z.ai with the key of ZAI_API_KEY, taken
// as the first action and never printed or written; every process of the run sits under the live
// guard of infra/dev/llm-verify (a hard cap on provider requests), and the role caps the calls of
// one turn key (`--steps`). PASS lines are what the platform owes; what depends on the model is a
// REPORT line or a share. README: infra/dev/turn-eval-verify/README.md.
//
//   pnpm verify:turn-eval [-- --no-build] [--only a,b] [--repeat N] [--keep] [--audit] [--internet]
//   ZAI_API_KEY=… pnpm verify:turn-eval -- --live [--cap 150] [--steps 40] [--summary f.json]
//   pnpm verify:turn-eval -- --compare base.json [--against next.json]
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { lockCopy } from '../../../infra/dev/billing-verify/verify-billing.mjs'
import {
  buildCopy,
  buildImages,
  copyDirectory,
} from '../../../infra/dev/browser-task-verify/build.mjs'
import {
  callerEnv,
  createRuntime,
  exchange,
  freeLoopbackPort,
  startProcess,
} from '../../../infra/dev/browser-task-verify/runtime.mjs'
import {
  createCertificates,
  probeHost,
  startOpenbao,
  startPostgres,
  startRedis,
  startRelays,
  startS3,
} from '../../../infra/dev/browser-task-verify/services.mjs'
import {
  BUILT_IMAGES as BROWSER_TASK_IMAGES,
  OPENBAO_IMAGE,
  POSTGRES_IMAGE,
  PULLED_TAGS,
  REDIS_IMAGE,
  S3_IMAGE,
  appEnvironment,
  hostRelays,
  operatorEnvironment,
} from '../../../infra/dev/browser-task-verify/stand.mjs'
import {
  SYNTHETIC_ZAI_API_KEY,
  SYNTHETIC_ZAI_KEY,
} from '../../../infra/dev/llm-verify/fake-zai.mjs'
import {
  createBudget,
  guardImport,
  LIVE_KEY_NAME,
  LiveRefusal,
  liveStartRefusal,
  PROVIDER,
  readLedger,
  startLlmObserver,
  fiveHourReport,
  takeProviderKey,
  windowStartRefusal,
} from '../../../infra/dev/llm-verify/live.mjs'
import { loadFixtures, startFixtureServer } from './verify-turn-eval/fixtures.mjs'
import { turnMetrics } from './verify-turn-eval/metrics.mjs'
import { startEvalModel } from './verify-turn-eval/model.mjs'
import {
  compareLines,
  readSummary,
  repeatLines,
  shares,
  SUMMARY_VERSION,
  totals,
  turnLines,
  turnName,
} from './verify-turn-eval/report.mjs'
import { REHEARSAL_EXPECTED, REQUEST_IDS, REQUESTS } from './verify-turn-eval/requests.mjs'

const root = resolve(fileURLToPath(new URL('./', import.meta.url)), '../../..')
const FIXTURES = join(root, 'infra/dev/turn-eval-verify/fixtures')
const STAND = 'turn-eval-verify'
const LABEL = 'io.raditi.turn-eval-verify'
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * The provider requests a live run may send in all (the import of the key and its probes, every
 * call of every turn, the audits with `--audit`): about 150, the size of the whole suite with
 * room for repeats. The guard of every process holds it; nothing above it leaves the machine.
 */
export const LIVE_CAP = 150
/** The calls one turn key may make (LLM_MAX_CALLS_PER_KEY): the step cap of a turn. */
export const TURN_STEPS = 40
/** A live turn starts only while this many requests are left: a turn of a few steps at least. */
const TURN_FLOOR = 6
const TURN_MINUTES = { live: 30, rehearsal: 6 }
/**
 * `--repeat N`: each selected request runs N times (the spread of a model that answers differently
 * each time, plan 101 §А.6.2); a live run still stops at its cap and its window floors.
 */
export const MAX_REPEAT = 10
/**
 * The agent's own egress without the internet: every public address refused by the egress proxy
 * of the turn (SANDBOX_EGRESS_REFUSED_SUBNETS of core), so webfetch and curl meet a refusal
 * instead of the live web, and two runs compare. `--internet` leaves the egress as production has it.
 */
const NO_INTERNET = '0.0.0.0/1,128.0.0.0/1,::/1,8000::/1'
/** The real rates of the profiles (₽ per 1M tokens): the costs of token_usage are real ₽. */
const RATES = ['infra/billing/rates/2026-12-16-zai-coding-subscription.json']
const AUDIT_RATES = 'infra/billing/rates/2026-12-05-zai-api-glm-5-4.json'
const PROFILES = ['glm-5.4-light', 'glm-5.4-standard', 'glm-5.4-heavy']
const AUDIT_PROFILE = 'glm-5.4-quick'
const FINISHED = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'lost'])

const HELP = `verify:turn-eval: full turns of the product on recorded requests (infra/dev/turn-eval-verify/README.md).
  [--no-build] [--keep] [--only ${REQUEST_IDS.join(',')}] [--repeat N ≤ ${MAX_REPEAT}] [--audit] [--internet] [--summary <file>] [--compare <file>]
  --live       the real GLM: ZAI_API_KEY in the environment, never in CI; [--cap N ≤ 300] [--steps N ≤ 80]
  --compare <base.json> --against <next.json>   only the deltas of two summaries, no run`

/** The options of a run. Nothing names a database, an address or a key. */
export function evalOptions(argv) {
  const options = {
    live: false,
    build: true,
    keep: false,
    only: null,
    repeat: 1,
    audit: false,
    internet: false,
    summary: null,
    compare: null,
    against: null,
    cap: LIVE_CAP,
    steps: TURN_STEPS,
    help: false,
    // build.mjs of the browser-task stand: web is not built (no cabinet in this stand).
    webDev: true,
  }
  const args = argv.filter((value) => value !== '--')
  const value = (index, name) => {
    const given = args[index + 1]
    if (given === undefined || given.startsWith('--')) throw new Error(`${name} takes a value`)
    return given
  }
  const count = (text, name, max) => {
    const number = Number(text)
    if (!Number.isInteger(number) || number < 1 || number > max)
      throw new Error(`${name} is a whole number from 1 to ${max}`)
    return number
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--help') options.help = true
    else if (arg === '--live') options.live = true
    else if (arg === '--no-build') options.build = false
    else if (arg === '--keep') options.keep = true
    else if (arg === '--audit') options.audit = true
    else if (arg === '--internet') options.internet = true
    else if (arg === '--only') {
      const ids = value(index++, '--only')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
      for (const id of ids) if (!REQUEST_IDS.includes(id)) throw new Error(`Unknown request ${id}`)
      options.only = ids
    } else if (arg === '--repeat')
      options.repeat = count(value(index++, '--repeat'), '--repeat', MAX_REPEAT)
    else if (arg === '--summary') options.summary = resolve(value(index++, '--summary'))
    else if (arg === '--compare') options.compare = resolve(value(index++, '--compare'))
    else if (arg === '--against') options.against = resolve(value(index++, '--against'))
    else if (arg === '--cap') options.cap = count(value(index++, '--cap'), '--cap', 300)
    else if (arg === '--steps') options.steps = count(value(index++, '--steps'), '--steps', 80)
    else throw new Error(`Unknown option ${arg}; --help lists them`)
  }
  if (options.against && !options.compare) throw new Error('--against goes with --compare')
  if (options.against && options.live) throw new Error('--compare --against runs nothing')
  return options
}

/** How the browser-task build makes this stand's: its folder, stamps and the images of a turn. */
const TURN_EVAL_BUILD = Object.freeze({
  name: STAND,
  envPrefix: 'TURN_EVAL_VERIFY',
  own: ['apps/core/scripts/verify-turn-eval', 'infra/dev/turn-eval-verify/'],
  images: Object.freeze(
    Object.fromEntries(
      ['sandbox', 'gateway', 'guard'].map((name) => [
        name,
        {
          ...BROWSER_TASK_IMAGES[name],
          tag: BROWSER_TASK_IMAGES[name].tag.replace('browser-task-verify', STAND),
        },
      ]),
    ),
  ),
})

function standNames(run) {
  const stand = `raditi-${STAND}-${run}`
  return {
    run,
    stand,
    label: `${LABEL}=${run}`,
    containers: Object.fromEntries(
      ['postgres', 'redis', 's3', 'openbao'].map((name) => [name, `${stand}-${name}`]),
    ),
  }
}

const rt = createRuntime({ root })
const names = standNames(randomBytes(4).toString('hex'))
const interrupt = () => rt.controller.abort(new Error('The stand was interrupted'))
const report = (line) => console.log(`REPORT ${rt.redact(line)}`)
const sleep = (ms) => rt.pause(ms)

async function preflight() {
  rt.setStage('preflight')
  const context = await rt.docker([
    'context',
    'inspect',
    '--format',
    '{{json .Endpoints.docker.Host}}',
  ])
  const endpoint = callerEnv.DOCKER_HOST ?? JSON.parse(context.output)
  if (typeof endpoint !== 'string' || !endpoint.startsWith('unix://'))
    throw new Error('This stand needs a local Docker socket; remote Docker endpoints are refused')
  for (const image of [POSTGRES_IMAGE, REDIS_IMAGE, S3_IMAGE, OPENBAO_IMAGE])
    if ((await rt.docker(['image', 'inspect', image], { allowFailure: true })).code !== 0)
      throw new Error(
        `The pinned image ${image} is missing locally; pull it first (docker pull ${PULLED_TAGS[image] ?? image})`,
      )
  const host = await probeHost(rt, names, POSTGRES_IMAGE)
  if (host.kind !== 'desktop' && process.platform !== 'linux')
    throw new Error(
      `The daemon is not Docker Desktop (${host.kind}): run the stand on the machine of the daemon`,
    )
  for (const tool of ['git', 'rsync', 'pnpm']) await rt.run(tool, ['--version'])
  await rt.run('openssl', ['version'])
  console.log(
    `PASS host of the daemon: ${host.kind}; ${host.relay === null ? 'containers reach the loopback of this machine' : `relays on ${host.relay}`}`,
  )
  return { socket: endpoint.slice('unix://'.length), host }
}

async function copyModules(copy) {
  const load = (path) => import(pathToFileURL(join(copy, path)).href)
  return {
    db: await load('packages/db/src/index.ts'),
    billing: await load('packages/billing/src/index.ts'),
    domain: await load('packages/domain/src/index.ts'),
    vault: await load('packages/vault/src/index.ts'),
    ids: await load('packages/db/src/uuidv7.ts'),
    tasks: await load('packages/trpc/src/services/chat/tasks.ts'),
    postmortem: await load('apps/core/src/turns/turn-postmortem.ts'),
  }
}

/** The key of the run: the real one of ZAI_API_KEY live, the synthetic plan key in a rehearsal. */
function takeKey(options) {
  if (!options.live) {
    // A rehearsal never touches a real key: whatever the environment holds is dropped unread.
    delete process.env[LIVE_KEY_NAME]
    return takeProviderKey({ [LIVE_KEY_NAME]: SYNTHETIC_ZAI_KEY })
  }
  const refusal = liveStartRefusal(process.env)
  const key = takeProviderKey(process.env)
  if (refusal) throw new LiveRefusal(refusal)
  return key
}

async function main(options, owned) {
  const key = owned.key
  const { socket, host } = await preflight()
  const copy = copyDirectory(root, TURN_EVAL_BUILD)
  owned.lock = await lockCopy(copy)
  const built = await buildCopy(rt, copy, options, TURN_EVAL_BUILD)
  const images = await buildImages(rt, copy, options, built, TURN_EVAL_BUILD)
  // The stand's own build of the apps it loads from dist and the modules it imports from sources.
  owned.directory = await mkdtemp(join(tmpdir(), `raditi-turn-eval-run-${names.run}-`))
  const directory = owned.directory
  await chmod(directory, 0o700)
  for (const sub of ['home', 'tmp', 'logs']) await mkdir(join(directory, sub), { mode: 0o700 })
  owned.containers = true

  rt.setStage('ledger and guard')
  const ledger = join(directory, 'ledger')
  const ports = {}
  for (const name of ['zai']) ports[name] = await freeLoopbackPort()
  const provider = options.live ? PROVIDER : { host: 'localhost', port: ports.zai }
  const guard = (cap) => guardImport({ ledger, cap, provider })
  // The stand's own process never reaches a provider, whatever its code does.
  await import(guard(0))
  const budget = createBudget({ cap: options.cap, ledger })
  owned.ledger = ledger

  rt.setStage('certificates')
  const certificates = await createCertificates(rt, directory, {
    subject: 'raditi-turn-eval-verify CA',
  })
  rt.setStage('PostgreSQL, Redis, S3 and OpenBao')
  const postgres = await startPostgres(rt, names, directory)
  const redis = await startRedis(rt, names, directory)
  for (const name of [
    'vault',
    's3',
    'web',
    'core',
    'mcp',
    'llm',
    'preview',
    'stream',
    'pages',
    'browser',
    'observer',
  ])
    ports[name] = await freeLoopbackPort()
  // On Linux: the gateway of a turn reaches the observer in front of llm, and mcp.
  const relays = hostRelays(host, { llm: ports.observer, mcp: ports.mcp })
  if (relays.length > 0) {
    owned.relays = await startRelays(relays)
    console.log(
      `PASS relays ${relays.map((relay) => `${relay.role} ${relay.listen}:${relay.port}`).join(', ')}`,
    )
  }
  const s3 = await startS3(rt, names, directory, ports.s3)
  const vault = await startOpenbao(rt, names, ports.vault)
  console.log(
    'PASS disposable PostgreSQL 17, Redis 8, SeaweedFS and OpenBao with its policies and AppRoles',
  )

  rt.setStage('migrations and seeds')
  const dbEnv = { PATH: callerEnv.PATH, HOME: callerEnv.HOME, CI: '1', DATABASE_URL: postgres.url }
  await rt.run('pnpm', ['--filter', '@repo/db', 'db:deploy'], {
    cwd: copy,
    env: dbEnv,
    timeoutMs: 300_000,
  })
  await rt.run('pnpm', ['--filter', '@repo/db', 'db:seed'], {
    cwd: copy,
    env: dbEnv,
    timeoutMs: 300_000,
  })
  const modules = await copyModules(copy)
  const db = modules.db.createPrismaClient({ databaseUrl: postgres.url, log: [] })
  owned.db = db
  console.log('PASS migrations and seeds of the tree on the stand database')

  rt.setStage('recorded web and model')
  const fixtures = await loadFixtures(FIXTURES)
  const web = await startFixtureServer({ fixtures })
  owned.web = web
  const pages = Object.values(fixtures).reduce((sum, f) => sum + Object.keys(f.pages).length, 0)
  console.log(
    `PASS the recorded web: ${Object.keys(fixtures).length} fixture files, ${pages} pages, on loopback`,
  )
  let model = null
  if (!options.live) {
    model = await startEvalModel({
      key: certificates.key,
      cert: certificates.cert,
      port: ports.zai,
      programs: Object.fromEntries(REQUESTS.map((request) => [request.id, request.program])),
    })
    owned.model = model
  }

  const secrets = {
    metrics: rt.secret(randomBytes(24).toString('hex')),
    auth: rt.secret(randomBytes(36).toString('base64url')),
    workerToken: rt.secret(randomBytes(36).toString('base64url')),
    pagesCookie: rt.secret(randomBytes(36).toString('base64url')),
    pagesSigning: rt.secret(randomBytes(36).toString('base64url')),
  }
  const context = {
    run: names.run,
    path: callerEnv.PATH,
    directory,
    ports,
    databaseUrl: postgres.url,
    redisUrl: redis.url,
    vault: { address: vault.address },
    roles: vault.roles,
    s3,
    secrets,
    caFile: certificates.caFile,
    socket,
    images: { ...images, browser: images.gateway, tools: images.gateway, egress: images.gateway },
    host,
  }
  const operator = () => {
    const env = operatorEnvironment(context)
    if (options.live) {
      delete env.LLM_BACKEND_URL_ZAI_CODING
      delete env.LLM_UPSTREAM_CA_FILE
    }
    return env
  }

  rt.setStage('the account of the model')
  const writerFile = join(directory, 'subscriptions-writer.token')
  await writeFile(writerFile, vault.tokens['subscriptions-writer'], { mode: 0o400 })
  const llmApp = join(copy, 'apps/llm')
  // The access of the search in Vault, synthetic, by the operator's own command: the tool is
  // offered while it is there; its requests never leave mcp (intercept.mjs drops the header even
  // towards the fixture server).
  const searchKey = rt.secret(`turn-eval-search-${randomBytes(16).toString('hex')}`)
  await rt.run(
    process.execPath,
    [
      join(llmApp, 'scripts/subscription-search-key.mjs'),
      ...['--vault-token-file', writerFile, '--folder-id', 'b1gturneval0000'],
    ],
    { cwd: llmApp, env: { ...operator(), VAULT_ADDR: vault.address }, input: `${searchKey}\n` },
  )
  const login = async (backend, plan, input, driver = null) => {
    budget.afford(1, `the import of the ${backend} key`)
    const imported = await rt.run(
      process.execPath,
      [
        '--import',
        guard(options.cap),
        join(llmApp, 'scripts/subscription-login.mjs'),
        ...['--backend', backend, '--label', `turn-eval-${backend}`, '--plan', plan],
        ...(driver ? ['--driver', driver] : []),
        ...['--vault-token-file', writerFile],
      ],
      { cwd: llmApp, env: operator(), input, allowFailure: true },
    )
    owned.texts.push(imported.output)
    if (imported.code !== 0)
      throw new Error(
        `The import of the ${backend} key failed (exit ${imported.code}); its output is not printed`,
      )
    return JSON.parse(imported.output.slice(imported.output.indexOf('{'))).accountId
  }
  const accountId = await login('zai-coding', 'lite', key.input())
  await db.subscriptionAccount.update({ where: { id: accountId }, data: { enabled: true } })
  const coding = await db.llmProvider.update({
    where: { slug: 'zai-coding' },
    data: { enabled: true },
  })
  await db.llmModel.updateMany({
    where: { providerId: coding.id, slug: { in: PROFILES } },
    data: { enabled: true },
  })
  const rates = JSON.parse(await readFile(join(root, RATES[0]), 'utf8'))
  if (options.audit) {
    // The audit of claims runs on the API offer as the platform's own calls (plan 98, БПр1, the
    // driver `quick`): one key works on both offers (П77).
    const apiAccount = await login(
      'zai-api',
      'payg',
      options.live ? key.input() : `${SYNTHETIC_ZAI_API_KEY}\n`,
      'quick',
    )
    await db.subscriptionAccount.update({ where: { id: apiAccount }, data: { enabled: true } })
    // The driver of the platform's own calls (plan 98, БПр4), off until the operator turns it on.
    await db.agentDriver.update({ where: { id: 'quick' }, data: { enabled: true } })
    const api = await db.llmProvider.update({ where: { slug: 'zai-api' }, data: { enabled: true } })
    await db.llmModel.updateMany({
      where: { providerId: api.id, slug: AUDIT_PROFILE },
      data: { enabled: true },
    })
    rates.prices.push(...JSON.parse(await readFile(join(root, AUDIT_RATES), 'utf8')).prices)
  }
  const ratesFile = join(directory, 'rates.json')
  await writeFile(ratesFile, JSON.stringify(rates, null, 2), { mode: 0o600 })
  const coreApp = join(copy, 'apps/core')
  await rt.run(
    process.execPath,
    [
      join(coreApp, 'scripts/billing-rates.mjs'),
      ...['--file', ratesFile, '--reason', 'Стенд turn-eval: ставки профилей'],
      ...['--confirm-exposure', '--operator', 'turn-eval-verify'],
    ],
    { cwd: coreApp, env: operator() },
  )
  console.log(
    `PASS the ${options.live ? 'real' : 'synthetic'} key imported by subscriptions:login under the guard; profiles ${PROFILES.join(', ')} with the real rates${options.audit ? `, ${AUDIT_PROFILE} of the audit` : ''}`,
  )

  rt.setStage('the platform processes')
  owned.processes = []
  const start = async (name, args, cwd, env, health) => {
    const service = startProcess(rt, name, args, {
      cwd,
      env,
      logFile: join(directory, 'logs', `${name}.log`),
    })
    owned.processes.push(service)
    await rt.until(
      `${name} answers ${health}`,
      async () => (await exchange(health)).status === 200,
      {
        timeoutMs: 120_000,
        service,
      },
    )
    return service
  }
  const app = (name) => join(copy, 'apps', name)
  const llmEnv = {
    ...appEnvironment('llm', context),
    LLM_MAX_CALLS_PER_KEY: String(options.steps),
  }
  if (options.live) {
    delete llmEnv.LLM_BACKEND_URL_ZAI_CODING
    delete llmEnv.LLM_UPSTREAM_CA_FILE
    delete llmEnv.LLM_MAX_CALLS_PER_KEY_30S
  }
  await start(
    'llm',
    ['--import', guard(options.cap), 'dist/main.js'],
    app('llm'),
    llmEnv,
    `http://127.0.0.1:${ports.llm}/health`,
  )
  // The renderer of frames only: no images of a browser session, so no chat gets a browser.
  const browserEnv = appEnvironment('browser', context)
  for (const name of ['BROWSER_IMAGE', 'BROWSER_FORWARDER_IMAGE', 'BROWSER_EGRESS_IMAGE'])
    delete browserEnv[name]
  // The Chromium of Playwright of this machine: the process runs with a HOME of the run.
  browserEnv.PLAYWRIGHT_BROWSERS_PATH = playwrightBrowsers()
  await start(
    'browser',
    ['--import', guard(0), 'dist/main.js'],
    app('browser'),
    browserEnv,
    `http://127.0.0.1:${ports.browser}/health`,
  )
  const intercept = new URL('./verify-turn-eval/intercept.mjs', import.meta.url)
  intercept.searchParams.set('port', String(web.port))
  await start(
    'mcp',
    ['--import', guard(0), '--import', intercept.href, 'dist/main.js'],
    app('mcp'),
    appEnvironment('mcp', context),
    `http://127.0.0.1:${ports.mcp}/health`,
  )
  // The stand's look at the exchanges of the CLI: one hop in front of llm (live.mjs).
  const observer = await startLlmObserver({
    listenHost: '127.0.0.1',
    port: ports.observer,
    upstream: `http://127.0.0.1:${ports.llm}`,
  })
  owned.observer = observer
  const coreEnv = {
    ...appEnvironment('core', context),
    SANDBOX_DEPLOYMENT: `${STAND}-${names.run}`,
    SANDBOX_LLM_UPSTREAM: `http://${host.upstream}:${ports.observer}`,
    CLAIMS_AUDIT: options.audit ? 'on' : 'off',
    ...(options.internet ? {} : { SANDBOX_EGRESS_REFUSED_SUBNETS: NO_INTERNET }),
  }
  await start(
    'core',
    ['--import', guard(0), 'dist/main.js'],
    app('core'),
    coreEnv,
    `http://127.0.0.1:${ports.core}/health`,
  )
  console.log(
    `PASS llm, browser (renderer), mcp (recorded web) and core of their builds, each its own process under the guard; the step cap of a turn ${options.steps}; the agent's egress ${options.internet ? 'open' : 'without the internet'}`,
  )

  rt.setStage('the client')
  const user = await db.user.create({
    data: {
      name: 'Проверка',
      email: `turn-eval-${randomBytes(4).toString('hex')}@example.ru`,
      emailVerified: true,
    },
  })
  const workspace = await db.$transaction((tx) =>
    modules.billing.ensurePersonalWorkspaceWithGift(tx, { userId: user.id, appEnv: 'test' }),
  )
  await grantCredits(db, modules.billing, { workspaceId: workspace.id, userId: user.id })
  const provisioner = modules.vault.createVaultSecretStore({
    addr: vault.address,
    token: vault.tokens['workspace-provisioner'],
  })
  const chat = {
    appEnv: 'test',
    browser: null,
    storage: () => {
      throw new Error('No files in this stand')
    },
    secrets: () => provisioner,
  }

  const requests = REQUESTS.filter(
    (request) => options.only === null || options.only.includes(request.id),
  )
  const turns = []
  const startWindows = options.live
    ? (await db.subscriptionAccount.findUniqueOrThrow({ where: { id: accountId } })).limitWindows
    : null
  // Every run of a request: the requests in their order, then again (`--repeat`), so a live run
  // that meets its cap has at least one turn of every request.
  const runs = []
  for (let run = 1; run <= options.repeat; run += 1)
    for (const request of requests) runs.push({ request, run })
  for (const { request, run } of runs) {
    const name = options.repeat > 1 ? `${request.id}#${run}` : request.id
    rt.setStage(`turn ${name}`)
    if (options.live) {
      const { remaining } = budget.state()
      if (remaining < TURN_FLOOR) {
        report(`${name}: skipped, ${remaining} provider requests left of ${options.cap}`)
        continue
      }
      const account = await db.subscriptionAccount.findUniqueOrThrow({ where: { id: accountId } })
      const refused = account.limitWindows?.length ? windowStartRefusal(account.limitWindows) : null
      if (refused) {
        report(`${name}: skipped, ${refused}`)
        continue
      }
    }
    model?.script(request.id)
    web.setTurn(request.id)
    const exchangesFrom = observer.exchanges().length
    const webFrom = web.log.length
    const taskId = modules.ids.uuidv7()
    owned.chats.push(taskId)
    console.log(`--- ${name}: ${request.title}`)
    await modules.tasks.createDialog(db, chat, {
      userId: user.id,
      taskId,
      text: request.text,
      effort: request.effort,
      projectId: null,
      now: new Date(),
    })
    const minutes = TURN_MINUTES[options.live ? 'live' : 'rehearsal']
    const finished = await waitForTurn(db, taskId, minutes * 60_000)
    if (!finished) {
      report(`${name}: no end in ${minutes} min, cancelled`)
      await modules.tasks
        .cancelDialog(db, {
          userId: user.id,
          taskId,
          requestId: modules.ids.uuidv7(),
          now: new Date(),
        })
        .catch(() => {})
      await waitForTurn(db, taskId, 120_000)
    }
    // What core writes after the end, off the turn's path: turn.audit, feed.facts, the audit.
    const coreLog = () => owned.processes.find((service) => service.name === 'core').log()
    await settle(
      db,
      taskId,
      options.audit ? () => coreLog().includes(`claims_audit task=${taskId} `) : null,
    )
    const facts = await modules.postmortem.readPostmortemFacts(db, taskId)
    const metrics = turnMetrics({
      request,
      facts,
      exchanges: observer.exchanges().slice(exchangesFrom),
      web: web.log.slice(webFrom),
      schemas: modules.domain,
      Decimal: modules.db.Prisma.Decimal,
      feedFactsText: modules.domain.feedFactsText,
    })
    metrics.finishedInTime = finished
    metrics.run = run
    metrics.runs = options.repeat
    // The outcome of the audit of claims, as core logs it (ids and a closed outcome only).
    const auditLine = new RegExp(
      `claims_audit task=${taskId} turn=\\d+ outcome=([a-z]+) told=(\\d+)`,
    )
    const audited = auditLine.exec(coreLog())
    metrics.claimsAuditOutcome = audited
      ? `${audited[1]}, ${audited[2]} told`
      : options.audit
        ? 'no log line'
        : 'off'
    turns.push(metrics)
    for (const line of turnLines(metrics)) report(line)
  }

  // The summary is written right after the turns: a later stage that fails (a check, the secrecy
  // pass) does not lose the measurements of a live run.
  rt.setStage('summary')
  const summary = {
    stand: 'turn-eval',
    version: SUMMARY_VERSION,
    mode: options.live ? 'live' : 'rehearsal',
    at: new Date().toISOString(),
    tree: await treeOf(),
    settings: {
      steps: options.steps,
      cap: options.cap,
      audit: options.audit,
      internet: options.internet,
      repeat: options.repeat,
    },
    providerRequests: readLedger(ledger).requests,
    // The five-hour window of the account, null halves when the quota probe did not name it.
    windows: options.live
      ? fiveHourReport(
          startWindows,
          (await db.subscriptionAccount.findUniqueOrThrow({ where: { id: accountId } }))
            .limitWindows,
        )
      : null,
    turns,
    totals: totals(turns, modules.db.Prisma.Decimal),
  }
  if (summary.windows) {
    const pct = (value) => (value === null ? 'unknown' : `${value.toFixed(2)} %`)
    report(
      `five-hour window: at the start ${pct(summary.windows.startPct)}, at the end ${pct(summary.windows.endPct)}, grew by ${summary.windows.grownPct === null ? 'unknown' : `${summary.windows.grownPct.toFixed(2)} points`}`,
    )
  }
  const text = `${JSON.stringify(summary, null, 2)}\n`
  check(!key.foundIn(Buffer.from(text)), 'the summary holds no key')
  const file =
    options.summary ?? join(tmpdir(), `raditi-turn-eval-${summary.mode}-${names.run}.json`)
  await writeFile(file, text, { mode: 0o600 })
  console.log(`SUMMARY ${file}`)
  for (const line of shares(turns, REQUESTS)) report(`share: ${line}`)
  for (const line of repeatLines(turns)) report(`repeat: ${line}`)
  const t = summary.totals
  report(
    `totals: ${t.turns} turns, ${t.seconds} s, ${t.steps} model steps, ${t.toolCalls} tool calls (${t.toolFailures} failed), ${t.guessed} guessed addresses, ${t.costRub} ₽; ${summary.providerRequests} provider requests`,
  )

  rt.setStage('checks')
  check(turns.length > 0, 'at least one turn ran')
  if (!options.live && options.repeat > 1)
    check(
      requests.every(
        (request) => turns.filter((turn) => turn.id === request.id).length === options.repeat,
      ),
      `every request ran ${options.repeat} times (--repeat)`,
    )
  for (const turn of turns) {
    check(
      turn.finishedInTime && FINISHED.has(turn.status) && turn.outcome !== 'none',
      `${turnName(turn)}: the turn ended (${turn.status}) and the chat has its ${turn.outcome} row`,
    )
    check(
      turn.invalidEvents.length === 0,
      `${turnName(turn)}: every feed row and every event of turn.output is valid`,
      turn.invalidEvents,
    )
    check(turn.turnAudit !== null, `${turnName(turn)}: turn.audit written for the operator`)
    check(
      turn.modelSteps === 0 || turn.usageRows >= turn.modelSteps - 1,
      `${turnName(turn)}: token_usage has a row for the calls of the turn`,
      [turn.usageRows, turn.modelSteps],
    )
  }
  if (!options.live)
    for (const turn of turns) {
      const expected = REHEARSAL_EXPECTED[turn.id]
      const seen = {
        searches: turn.searches.used,
        guessed: turn.guessedUrls.length,
        pagesNotFound: turn.recordedPages.missing,
        layoutChecked: turn.layout.framesChecked,
        overclaim: turn.overclaim.overclaim,
        toolCalls: turn.tools.calls,
        artifact: turn.artifacts > 0,
        refusedSearches: Object.values(turn.searches.refused).reduce((a, b) => a + b, 0),
        refusal: Object.keys(turn.searches.refused)[0],
        // The codes of tool_call (`tool:CODE`, sorted): a refusal of the platform carries its code
        // although OpenCode 1.18.34 prints it as a failed call (plan 102, И1).
        codes: Object.keys(turn.tools.codes).sort().join(),
      }
      const wrong = Object.entries(expected).filter(([name, value]) => seen[name] !== value)
      check(
        wrong.length === 0,
        `${turnName(turn)}: the stand measures the scripted turn as scripted`,
        wrong.map(([name, value]) => `${name}: ${seen[name]} ≠ ${value}`),
      )
    }
  const held = readLedger(ledger)
  check(
    held.refused === 0 && held.foreign.length === 0,
    `the guard held: ${held.requests} ${options.live ? 'requests to api.z.ai' : 'requests to the synthetic Z.ai'} of ${options.cap}, none refused, no other host`,
    { refused: held.refused, foreign: held.foreign },
  )

  rt.setStage('secrecy')
  const dump = await rt.docker(
    ['exec', names.containers.postgres, 'pg_dump', '-U', 'raditi', '-d', 'raditi', '--data-only'],
    { timeoutMs: 120_000 },
  )
  const places = [
    ...owned.processes.map((service) => [service.name, service.log()]),
    ['database', dump.output],
    ['exchanges', JSON.stringify(observer.exchanges())],
    ['recorded web', JSON.stringify(web.log)],
    ['operator commands', owned.texts.join('\n')],
  ]
  const leaks = places.filter(
    ([, text]) => key.foundIn(Buffer.from(text)) || text.includes(searchKey),
  )
  check(
    leaks.length === 0,
    `no ${options.live ? 'plan key' : 'synthetic key'} and no search key in process logs, the database, the exchanges or the recorded web`,
    leaks.map(([name]) => name),
  )

  if (options.compare)
    for (const line of compareLines(await readSummary(options.compare), summary)) report(line)
  if (options.keep) {
    console.log('KEEP the stand is up; Ctrl-C cleans it up')
    await new Promise((done) => rt.signal.addEventListener('abort', done, { once: true }))
  }
}

let checks = 0
function check(condition, text, detail) {
  if (!condition)
    throw new Error(
      `FAIL ${text}${detail === undefined ? '' : `: ${rt.redact(JSON.stringify(detail)).slice(0, 600)}`}`,
    )
  checks += 1
  console.log(`PASS ${rt.redact(text)}`)
}

/** Credits of a paid tariff and a pack, as a settled payment leaves them (setup.mjs of browser-task). */
async function grantCredits(db, billing, { workspaceId, userId }) {
  const plan = await db.plan.findFirstOrThrow({ where: { slug: 'agency' } })
  const start = new Date(Date.now() - 60 * 60_000)
  const end = new Date(start.getTime() + 30 * 24 * 60 * 60_000)
  await db.$transaction(async (tx) => {
    const subscription = await tx.subscription.create({
      data: {
        workspaceId,
        planId: plan.id,
        status: 'active',
        currentPeriodStart: start,
        currentPeriodEnd: end,
        periodAnchor: start,
      },
    })
    const order = await tx.order.create({
      data: {
        workspaceId,
        userId,
        planId: plan.id,
        subscriptionId: subscription.id,
        kind: 'subscription',
        amount: plan.price,
        status: 'paid',
        idempotenceKey: `turn-eval-${randomBytes(6).toString('hex')}`,
        periodStart: start,
        periodEnd: end,
        paidAt: start,
      },
    })
    await billing.grantTariffCredits(tx, {
      workspaceId,
      orderId: order.id,
      credits: plan.creditsPerMonth,
    })
  })
}

/** Where Playwright keeps its browsers for the caller by default (the run has a HOME of its own). */
function playwrightBrowsers() {
  const home = callerEnv.HOME ?? ''
  return process.platform === 'darwin'
    ? join(home, 'Library/Caches/ms-playwright')
    : join(home, '.cache/ms-playwright')
}

/** Waits for the one turn of a chat to end; false when it did not in `ms`. */
async function waitForTurn(db, taskId, ms) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const turns = await db.taskTurn.findMany({ where: { taskId }, select: { status: true } })
    if (turns.length > 0 && turns.every((turn) => FINISHED.has(turn.status))) {
      const task = await db.task.findUnique({ where: { id: taskId }, select: { status: true } })
      if (!['queued', 'preparing', 'running'].includes(task?.status)) return true
    }
    await sleep(1000)
  }
  return false
}

/**
 * What core writes after a turn ended, off the turn's path: turn.audit and the facts of the
 * platform; with the audit of claims, until core logged its outcome (`audited`).
 */
async function settle(db, taskId, audited) {
  const deadline = Date.now() + (audited ? 90_000 : 30_000)
  while (Date.now() < deadline) {
    const rows = await db.taskEvent.findMany({
      where: { taskId, type: 'turn.audit' },
      select: { id: true },
    })
    if (rows.length > 0 && (audited === null || audited())) break
    await sleep(1000)
  }
  await sleep(2000)
}

async function treeOf() {
  const head = await rt.run('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], {
    allowFailure: true,
  })
  const dirty = await rt.run('git', ['-C', root, 'status', '--porcelain'], { allowFailure: true })
  return { commit: head.output.trim() || null, dirty: dirty.output.trim() !== '' }
}

async function cleanup(owned) {
  const quiet = { allowFailure: true, cleanup: true }
  for (const service of [...(owned.processes ?? [])].reverse()) await service.stop().catch(() => {})
  await owned.observer?.close().catch(() => {})
  await owned.model?.close().catch(() => {})
  await owned.web?.close().catch(() => {})
  await owned.relays?.close().catch(() => {})
  await owned.db?.$disconnect().catch(() => {})
  if (!owned.containers) return []
  const lines = (output) =>
    output
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  const filters = [`label=${names.label}`]
  for (const scope of owned.chats)
    for (const label of ['io.raditi.sandbox.siteId', 'io.raditi.gateway.siteId'])
      filters.push(`label=${label}=${scope}`)
  for (const filter of filters) {
    for (const id of lines((await rt.docker(['ps', '-aq', '--filter', filter], quiet)).output))
      await rt.docker(['rm', '-f', '-v', id], quiet)
    for (const network of lines(
      (await rt.docker(['network', 'ls', '-q', '--filter', filter], quiet)).output,
    ))
      await rt.docker(['network', 'rm', network], quiet)
    for (const volume of lines(
      (await rt.docker(['volume', 'ls', '-q', '--filter', filter], quiet)).output,
    ))
      await rt.docker(['volume', 'rm', '-f', volume], quiet)
  }
  const left = []
  for (const filter of filters)
    for (const kind of [
      ['ps', '-aq'],
      ['network', 'ls', '-q'],
    ])
      left.push(...lines((await rt.docker([...kind, '--filter', filter], quiet)).output))
  return left
}

async function keepLogs(owned) {
  const from = join(owned.directory, 'logs')
  const files = await readdir(from).catch(() => [])
  if (files.length === 0) return null
  const to = join(
    process.env.TURN_EVAL_VERIFY_LOG_DIR || tmpdir(),
    `raditi-turn-eval-logs-${names.run}`,
  )
  await mkdir(to, { recursive: true, mode: 0o700 })
  for (const file of files) {
    const text = rt.redact(await readFile(join(from, file), 'utf8'))
    // A log that holds the key is not kept at all.
    if (!owned.key?.foundIn(Buffer.from(text)))
      await writeFile(join(to, file), text, { mode: 0o600 })
  }
  return to
}

export async function verifyTurnEval(argv) {
  const started = Date.now()
  const owned = { chats: [], texts: [] }
  let options
  try {
    options = evalOptions(argv)
  } catch (error) {
    console.error(error.message)
    return 2
  }
  if (options.help) {
    console.log(HELP)
    return 0
  }
  if (options.against) {
    for (const line of compareLines(
      await readSummary(options.compare),
      await readSummary(options.against),
    ))
      console.log(`REPORT ${line}`)
    return 0
  }
  // The first action of a run: the key leaves the environment before any process exists.
  try {
    owned.key = takeKey(options)
  } catch (error) {
    if (!(error instanceof LiveRefusal)) throw error
    console.error(`Live turn-eval refused to start: ${error.message}`)
    return 2
  }
  for (const signal of SIGNALS) process.on(signal, interrupt)
  let failed = false
  try {
    await main(options, owned)
  } catch (error) {
    failed = true
    const message = String(error?.message ?? error)
    console.error(
      message.startsWith('FAIL ')
        ? message
        : `FAIL turn-eval stand at ${rt.stage}: ${rt.redact(error?.stack ?? message).slice(0, 3000)}`,
    )
    for (const service of owned.processes ?? [])
      console.error(
        `--- last lines of ${service.name}\n${rt.redact(service.log().split('\n').slice(-25).join('\n'))}`,
      )
    if (
      owned.key &&
      owned.processes?.some((service) => owned.key.foundIn(Buffer.from(service.log())))
    )
      console.error('The key was found in a log of a process: those lines are not kept')
  } finally {
    rt.setStage('cleanup')
    const left = await cleanup(owned).catch((error) => [`cleanup error: ${error.message}`])
    if (left.length === 0) {
      if (owned.containers)
        console.log('PASS owned processes, containers, networks and volumes removed')
    } else {
      failed = true
      console.error(`FAIL cleanup of the turn-eval stand: ${left.join(', ')}`)
    }
    if (owned.directory) {
      if (failed) {
        const logs = await keepLogs(owned).catch(() => null)
        if (logs) console.error(`LOGS of the failed run (redacted): ${logs}`)
      }
      await rm(owned.directory, { recursive: true, force: true }).catch(() => {})
    }
    if (owned.lock) await rm(owned.lock, { recursive: true, force: true }).catch(() => {})
    for (const signal of SIGNALS) process.removeListener(signal, interrupt)
  }
  console.log(
    `${failed ? 'FAIL' : 'PASS'} pnpm verify:turn-eval${options.live ? ' --live' : ''} in ${Math.round((Date.now() - started) / 1000)} s (${checks} checks)`,
  )
  return failed ? 1 : 0
}

if (import.meta.main) process.exitCode = await verifyTurnEval(process.argv.slice(2))
