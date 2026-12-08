import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { policyNames } from '../vault/bootstrap.mjs'
import { DASHBOARDS, LOKI, PROM, SQL, files as techFiles } from './grafana/tech-dashboards.mjs'
import {
  GENERATED,
  GITHUB_APP_KEY_FILE,
  MULTILINE,
  PROVIDED,
  ALERT_MESSAGE,
  REDIS_EXPORTER_ACL,
  TELEGRAM_PROXY,
  alertmanagerConfig,
  partialGroups,
  serviceFiles,
  storedValue,
} from './host/platform-secrets.mjs'
import { metricsText } from './host/telegram-proxy.mjs'

// The single server (infra/server/README.md): its AppRoles, its secrets and its firewall.

const setup = await readFile(new URL('./host/vault-setup.sh', import.meta.url), 'utf8')
const renderer = await readFile(new URL('./host/platform-secrets.mjs', import.meta.url), 'utf8')

/** `role <name> <policies> <ttl>` lines of vault-setup.sh. */
const setupRoles = Object.fromEntries(
  [...setup.matchAll(/^role (\S+) (\S+) \S+$/gm)].map(([, name, policies]) => [
    name,
    policies.split(','),
  ]),
)

test('the AppRoles of vault-setup.sh hold the policies of bootstrap.mjs, each to its service', () => {
  const { renderer: rendererRole, ...services } = setupRoles
  assert.deepEqual(rendererRole, ['raditi-renderer'])
  assert.deepEqual(services, {
    web: ['sites-writer', 'workspace-provisioner'],
    // core reads and renews the tokens of git connections (docs/plan/84-projects.md, §4.2)
    core: ['core-turns', 'core-transit', 'core-workspace-env', 'core-git', 'core-vk'],
    llm: ['llm-subscriptions'],
    mcp: ['mcp-content'],
  })
  // Every policy a role names is one bootstrap writes; the rest are the operator's own tokens.
  const named = Object.values(services).flat()
  for (const policy of named) assert.ok(policyNames.includes(policy), policy)
  assert.deepEqual(policyNames.filter((policy) => !named.includes(policy)).sort(), [
    'subscriptions-admin',
    'subscriptions-writer',
  ])
  // The header comment says the same as the lines below it.
  for (const [name, policies] of Object.entries(services)) {
    const comment = setup.match(new RegExp(`^#   ${name} +(.+)$`, 'm'))?.[1]
    assert.equal(comment, policies.join(', '), name)
  }
  // render issues a SecretID to every role with a policy, and to no other.
  const rendered = renderer.match(/for \(const name of (\[[^\]]+\])\) \{\n\s+if \(!named/)?.[1]
  assert.deepEqual(JSON.parse(rendered.replaceAll("'", '"')), Object.keys(services))
})

test('the secrets of the repositories of projects: generated, set by the owner, multiline key', () => {
  assert.equal(typeof GENERATED.shared.repo_confirm_secret, 'function')
  const secret = GENERATED.shared.repo_confirm_secret()
  assert.ok(secret.length >= 32 && /^[A-Za-z0-9_-]+$/.test(secret))
  assert.notEqual(secret, GENERATED.shared.repo_confirm_secret())
  assert.deepEqual(PROVIDED['gitlab-oauth'], ['client_id', 'client_secret'])
  assert.deepEqual(MULTILINE, { 'github-app': ['private_key'] })

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' })
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' })
  // The key comes as a file: several lines, CRLF of a Windows editor, a trailing line break.
  for (const pem of [pkcs1, pkcs8, pkcs1.replaceAll('\n', '\r\n'), `\n${pkcs8}\n\n`]) {
    const stored = storedValue('github-app', 'private_key', pem)
    assert.equal(stored.problem, undefined)
    assert.equal(stored.value, `${pem.replaceAll('\r\n', '\n').trim()}\n`)
    assert.ok(stored.value.split('\n').length > 3)
  }
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
  for (const [input, problem] of [
    [ec, /RSA/],
    ['-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----', /does not parse/],
    [
      generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
        type: 'spki',
        format: 'pem',
      }),
      /PEM private key/,
    ],
    [`${pkcs1}"`, /PEM private key/],
    ['', /PEM private key/],
  ]) {
    const refused = storedValue('github-app', 'private_key', input)
    assert.match(refused.problem, problem)
    assert.equal(refused.value, undefined)
    // A refusal names the field, never a part of the key.
    assert.doesNotMatch(refused.problem, /BEGIN|AAAA/)
  }
  // Every other field is one line, as before: a key of several lines is refused there.
  assert.deepEqual(storedValue('gitlab-oauth', 'client_id', ' abc \n'), { value: 'abc' })
  assert.match(storedValue('gitlab-oauth', 'client_secret', 'a\nb').problem, /newline/)
  assert.match(storedValue('github-app', 'client_secret', pkcs1).problem, /newline/)
  assert.match(storedValue('github-app', 'installation', 'x').problem, /not a field/)
  assert.match(storedValue('app/web', 'private_key', pkcs1).problem, /not a field/)
})

const kv = () => ({
  shared: { pg_password: 'p', pg_superuser_password: 's', redis_password: 'r' },
  web: {},
  core: {},
  browser: {},
  preview: {},
  traefik: { dashboard_user: 'admin', dashboard_password: 'x' },
  'gitlab-oauth': {},
  'github-app': {},
  yookassa: {},
})
const roles = { web: null, core: null, llm: null, mcp: null }
const render = (values) =>
  serviceFiles(values, roles, { readFile: () => 'synthetic', bcrypt: () => 'admin:hash\n' })
const envOf = (text) =>
  Object.fromEntries([...text.matchAll(/^([A-Z0-9_]+)="([^"]*)"$/gm)].map(([, k, v]) => [k, v]))

test('render: the git apps and REPO_CONFIRM_SECRET go to web and core, the key as a file of core', () => {
  const values = kv()
  values.shared.repo_confirm_secret = 'c'.repeat(64)
  values.shared.vk_confirm_secret = 'v'.repeat(64)
  values['gitlab-oauth'] = { client_id: 'gl-id', client_secret: 'gl-secret' }
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = storedValue(
    'github-app',
    'private_key',
    privateKey.export({ type: 'pkcs1', format: 'pem' }),
  ).value
  values['github-app'] = {
    app_id: '12345',
    slug: 'raditi',
    client_id: 'Iv1.synthetic',
    client_secret: 'gh-secret',
    webhook_secret: 'gh-hook',
    private_key: pem,
  }
  const files = render(values)
  const web = envOf(files.web.files['app.env'])
  const core = envOf(files.core.files['app.env'])
  assert.equal(web.REPO_CONFIRM_SECRET, 'c'.repeat(64))
  assert.equal(core.REPO_CONFIRM_SECRET, 'c'.repeat(64))
  // The cards of VK (docs/plan/99-vk-community.md): the same secret in web and core.
  assert.equal(web.VK_CONFIRM_SECRET, 'v'.repeat(64))
  assert.equal(core.VK_CONFIRM_SECRET, 'v'.repeat(64))
  for (const env of [web, core]) {
    assert.equal(env.GITLAB_OAUTH_CLIENT_ID, 'gl-id')
    assert.equal(env.GITLAB_OAUTH_CLIENT_SECRET, 'gl-secret')
  }
  assert.deepEqual(
    Object.keys(web).filter((name) => name.startsWith('GITHUB_')),
    [
      'GITHUB_APP_SLUG',
      'GITHUB_APP_CLIENT_ID',
      'GITHUB_APP_CLIENT_SECRET',
      'GITHUB_APP_WEBHOOK_SECRET',
    ],
  )
  assert.deepEqual(
    Object.keys(core).filter((name) => name.startsWith('GITHUB_')),
    ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY_FILE'],
  )
  assert.equal(core.GITHUB_APP_PRIVATE_KEY_FILE, GITHUB_APP_KEY_FILE)
  assert.equal(files.core.files['github-app.pem'], pem)
  // The key is in no app.env and in no other service's files.
  for (const [name, { files: own }] of Object.entries(files))
    for (const [file, contents] of Object.entries(own)) {
      if (name === 'core' && file === 'github-app.pem') continue
      assert.ok(
        typeof contents !== 'string' || !contents.includes('PRIVATE KEY'),
        `${name}/${file}`,
      )
    }
  // Nothing of git reaches the services that never use it.
  for (const name of ['llm', 'mcp', 'browser', 'preview', 'migrate'])
    assert.doesNotMatch(files[name].files['app.env'], /GIT|REPO_CONFIRM/, name)
  // The host path of the key is /run/raditi/core, mounted at /run/raditi in the container.
  const compose = renderer.match(/GITHUB_APP_KEY_FILE = '([^']+)'/)?.[1]
  assert.equal(compose, '/run/raditi/github-app.pem')
})

test('render: an app set in part is not rendered and is named without its values', () => {
  const values = kv()
  values['gitlab-oauth'] = { client_id: 'gl-id' }
  values['github-app'] = { app_id: '1', slug: 'raditi' }
  values.yookassa = { shop_id: '1535900' }
  const files = render(values)
  for (const service of ['web', 'core']) {
    assert.doesNotMatch(
      files[service].files['app.env'],
      /GITLAB|GITHUB|YOOKASSA|REPO_CONFIRM/,
      service,
    )
    assert.equal(files[service].files['github-app.pem'], undefined)
  }
  assert.deepEqual(partialGroups(values), [
    'gitlab-oauth (client_secret)',
    'github-app (client_id, client_secret, webhook_secret, private_key)',
    'yookassa (secret_key)',
  ])
  assert.deepEqual(partialGroups(kv()), [])
})

test('render: yookassa credentials go to web and core only', () => {
  assert.deepEqual(PROVIDED.yookassa, ['shop_id', 'secret_key'])
  assert.deepEqual(storedValue('yookassa', 'shop_id', ' 123456 \n'), { value: '123456' })
  assert.match(storedValue('yookassa', 'secret_key', 'a\nb').problem, /newline/)

  const values = kv()
  values.yookassa = { shop_id: '123456', secret_key: 'live_synthetic_key' }
  const files = render(values)
  for (const service of ['web', 'core']) {
    const env = envOf(files[service].files['app.env'])
    assert.equal(env.YOOKASSA_SHOP_ID, '123456', service)
    assert.equal(env.YOOKASSA_SECRET_KEY, 'live_synthetic_key', service)
  }
  for (const service of ['llm', 'mcp', 'browser', 'preview', 'migrate']) {
    assert.doesNotMatch(files[service].files['app.env'], /YOOKASSA/, service)
  }
})

test('the host firewall keeps the git worker off the host and the private addresses', async () => {
  const nft = await readFile(new URL('./host/raditi-host.nft', import.meta.url), 'utf8')
  const compose = await readFile(new URL('../app/docker-compose.yml', import.meta.url), 'utf8')
  const env = await readFile(new URL('./env.example', import.meta.url), 'utf8')
  // The bridge the rules name is the one of git-egress with the prefix of the server.
  assert.match(env, /^BRIDGE_PREFIX=rd$/m)
  assert.match(
    compose,
    /git-egress:\n\s+driver_opts: \{ com\.docker\.network\.bridge\.name: '\$\{BRIDGE_PREFIX:-rd\}-git' \}/,
  )
  const chain = (name) => nft.split(`chain ${name} {`)[1]?.split('\n  }')[0] ?? ''
  // Before every accept of the input chain: the host answers the worker nothing.
  const input = chain('input')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
  assert.equal(input[0], 'iifname "rd-git" drop')
  const forward = chain('forward')
  assert.match(forward, /type filter hook forward priority filter - 10; policy accept;/)
  for (const subnet of [
    '10.0.0.0/8',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '169.254.0.0/16',
    '127.0.0.0/8',
  ])
    assert.ok(forward.includes(subnet), subnet)
  assert.match(forward, /iifname "rd-git" ip daddr \{[^}]+\} drop/)
  assert.match(forward, /iifname "rd-git" ip6 daddr \{ ::1, fc00::\/7, fe80::\/10 \} drop/)
})

// The business dashboards (docs/plan/110-business-dashboards.md, 110.3 and 110.4).
const grafanaDir = new URL('./grafana/', import.meta.url)

test('render: Grafana gets its administrator and the reader password, postgres the reader password', () => {
  assert.deepEqual(Object.keys(GENERATED['app/grafana']), ['admin_password', 'db_password'])
  const values = { ...kv(), grafana: { admin_password: 'grafana-admin', db_password: 'reader' } }
  const files = render(values)
  assert.deepEqual(files.grafana, {
    uid: 472,
    files: { 'admin-password': 'grafana-admin', 'db-password': 'reader' },
  })
  assert.equal(files.postgres.files['analytics-password'], 'reader')
  // Nothing of Grafana reaches the apps.
  for (const name of ['web', 'core', 'llm', 'mcp', 'browser', 'preview', 'migrate'])
    assert.doesNotMatch(files[name].files['app.env'], /reader|grafana-admin/, name)
  // Before the first seed of app/grafana: no Grafana files and no reader role.
  const before = render(kv())
  assert.equal(before.grafana, undefined)
  assert.equal(before.postgres.files['analytics-password'], undefined)
  assert.match(
    renderer,
    /'traefik',\n {4}'s3',\n {4}'grafana',\n {4}'prometheus',\n {4}'alertmanager',\n {4}'postgres-exporter',\n {4}'redis-exporter',\n {2}\]/,
  )
})

test('Grafana runs pinned, unpublished, on internal networks, with nothing sent outside', async () => {
  const compose = await readFile(new URL('./docker-compose.server.yml', import.meta.url), 'utf8')
  const env = await readFile(new URL('./env.example', import.meta.url), 'utf8')
  assert.match(env, /^GRAFANA_IMAGE=docker\.io\/grafana\/grafana:13\.2\.\d+@sha256:[0-9a-f]{64}$/m)
  // Empty until the A record: no router, no certificate order that keeps failing.
  assert.match(env, /^GRAFANA_HOST=$/m)
  const service = compose.split('\n  grafana:\n')[1]?.split(/\n\n(?:networks:|  # ---- )/)[0] ?? ''
  assert.ok(service.length > 0, 'the grafana service')
  assert.doesNotMatch(service, /^\s+ports:/m)
  // metrics: Prometheus, its second data source (docs/plan/112-tech-dashboards.md)
  assert.match(service, /networks: \[grafana-edge, grafana-data, metrics, logs\]/)
  assert.match(compose, /grafana-edge: \{ internal: true \}/)
  assert.match(compose, /grafana-data: \{ internal: true \}/)
  for (const off of [
    'GF_ANALYTICS_REPORTING_ENABLED',
    'GF_ANALYTICS_CHECK_FOR_UPDATES',
    'GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES',
    'GF_NEWS_NEWS_FEED_ENABLED',
    'GF_SNAPSHOTS_EXTERNAL_ENABLED',
    'GF_AUTH_ANONYMOUS_ENABLED',
    'GF_USERS_ALLOW_SIGN_UP',
  ])
    assert.match(service, new RegExp(`${off}: 'false'`), off)
  assert.match(service, /GF_SECURITY_ADMIN_PASSWORD__FILE: \/run\/raditi\/admin-password/)
  assert.doesNotMatch(service, /GF_SECURITY_ADMIN_PASSWORD:/)
  // Traefik routes the host to it; the database is the only other network it shares.
  const routes = await readFile(new URL('./traefik/server.yml', import.meta.url), 'utf8')
  assert.match(routes, /rule: 'Host\(`\{\{ env "GRAFANA_HOST" \}\}`\)'\n\s+service: grafana/)
  assert.match(routes, /# \{\{ if env "GRAFANA_HOST" \}\}\n\s+grafana:/)
  assert.match(routes, /url: 'http:\/\/grafana:3000'/)
})

test('Grafana reads the analytics views as raditi_analytics, its password a file', async () => {
  const source = await readFile(
    new URL('provisioning/datasources/analytics.yml', grafanaDir),
    'utf8',
  )
  assert.match(source, /^ {4}user: raditi_analytics$/m)
  assert.match(source, /password: \$__file\{\/run\/raditi\/db-password\}/)
  assert.doesNotMatch(source, /user: raditi$/m)
  assert.match(source, /editable: false/)
  const provider = await readFile(new URL('provisioning/dashboards/raditi.yml', grafanaDir), 'utf8')
  assert.match(provider, /allowUiUpdates: false/)
})

test('the five business dashboards read analytics_* views alone, in the data source of the role', async () => {
  const { readdir } = await import('node:fs/promises')
  const names = (await readdir(new URL('dashboards/', grafanaDir))).sort()
  assert.deepEqual(names, [
    'raditi-clients.json',
    'raditi-credits.json',
    'raditi-funnel.json',
    'raditi-model.json',
    'raditi-pnl.json',
  ])
  const uids = new Set()
  for (const name of names) {
    const board = JSON.parse(await readFile(new URL(`dashboards/${name}`, grafanaDir), 'utf8'))
    assert.equal(`${board.uid}.json`, name)
    assert.ok(!uids.has(board.uid))
    uids.add(board.uid)
    assert.equal(board.editable, false, name)
    assert.ok(board.panels.length > 0, name)
    for (const panel of board.panels) {
      assert.deepEqual(panel.datasource, {
        type: 'grafana-postgresql-datasource',
        uid: 'raditi-analytics',
      })
      for (const target of panel.targets) {
        // Every relation a query names is one of the views the role is granted.
        for (const [, relation] of target.rawSql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)) {
          const known = [
            'analytics_',
            'p',
            'q',
            'c',
            't',
            'rev',
            'cost',
            'charged',
            'quota',
            'seen',
            'payers',
            'search',
            'spent',
            'price',
            's',
          ]
          assert.ok(
            relation.startsWith('analytics_') || known.includes(relation),
            `${name}: ${panel.title} reads ${relation}`,
          )
        }
        assert.doesNotMatch(target.rawSql, /\b(users|orders|token_usage|credit_ledger|tasks)\b/)
      }
    }
  }
})

// ---- Monitoring (docs/plan/112-tech-dashboards.md) ----------------------------------------------

const serverCompose = await readFile(
  new URL('./docker-compose.server.yml', import.meta.url),
  'utf8',
)
const serverEnv = await readFile(new URL('./env.example', import.meta.url), 'utf8')
/** The text of one service of docker-compose.server.yml, up to the next one. */
const serviceOf = (name) =>
  serverCompose.split(`\n  ${name}:\n`)[1]?.split(/\n\n {2}(?:[a-z#])|\n\nnetworks:/)[0] ?? ''
const MONITORING = [
  'prometheus',
  'alertmanager',
  'node-exporter',
  'cadvisor',
  'postgres-exporter',
  'redis-exporter',
  'blackbox',
]

test('render: Prometheus gets the metrics tokens, the exporters their read-only logins', () => {
  assert.deepEqual(Object.keys(GENERATED['app/monitoring']), ['pg_password', 'redis_password'])
  const values = {
    ...kv(),
    web: { METRICS_TOKEN: 'w'.repeat(64) },
    core: { METRICS_TOKEN: 'c'.repeat(64), LLM_CONTROL_TOKEN: 'k'.repeat(64) },
    browser: { METRICS_TOKEN: 'b'.repeat(64) },
    monitoring: { pg_password: 'monitor', redis_password: 'exporter' },
  }
  const files = render(values)
  // core's METRICS_TOKEN opens /metrics of core and llm; never the control channel's (spec §19)
  assert.deepEqual(files.prometheus, {
    uid: 65534,
    files: {
      'web-token': 'w'.repeat(64),
      'core-token': 'c'.repeat(64),
      'browser-token': 'b'.repeat(64),
    },
  })
  for (const contents of Object.values(files.prometheus.files))
    assert.notEqual(contents, 'k'.repeat(64))
  // The channel core → llm: one token on both ends, other than the metrics token
  const env = (app) =>
    Object.fromEntries(
      files[app].files['app.env']
        .trim()
        .split('\n')
        .map((line) => {
          const at = line.indexOf('=')
          return [line.slice(0, at), line.slice(at + 1)]
        }),
    )
  assert.match(env('core').LLM_CONTROL_TOKEN, /k{64}/)
  assert.equal(env('llm').LLM_CONTROL_TOKEN, env('core').LLM_CONTROL_TOKEN)
  assert.match(env('llm').METRICS_TOKEN, /c{64}/)
  for (const app of ['web', 'browser', 'mcp', 'preview'])
    assert.doesNotMatch(files[app].files['app.env'], /k{64}/)
  assert.equal(files.postgres.files['monitor-password'], 'monitor')
  assert.deepEqual(files['postgres-exporter'], { uid: 65534, files: { password: 'monitor' } })
  // redis_exporter matches the key against redis://<user>@<address> of its flags
  assert.deepEqual(JSON.parse(files['redis-exporter'].files['passwords.json']), {
    'redis://exporter@redis:6379': 'exporter',
  })
  assert.match(serviceOf('redis-exporter'), /--redis\.addr=redis:\/\/redis:6379/)
  assert.match(serviceOf('redis-exporter'), /--redis\.user=exporter/)
  // The Redis user: lengths and types of the BullMQ keys, never a value, never a write
  const acl = files.redis.files['users.acl'].split('\n')
  assert.match(acl[0], /^user default on #[0-9a-f]{64} /)
  assert.match(acl[1], /^user exporter on #[0-9a-f]{64} resetchannels ~bull:\* -@all /)
  assert.equal(acl[1], REDIS_EXPORTER_ACL.replace('<hash>', acl[1].split('#')[1].split(' ')[0]))
  for (const command of [
    '+get',
    '+lrange',
    '+zrange',
    '+hgetall',
    '+del',
    '+set',
    '+keys',
    '+@all',
    // Its arguments are the data of jobs
    '+slowlog|get',
    '+slowlog',
  ])
    assert.ok(!acl[1].split(' ').includes(command), command)
  // Nothing of the monitoring reaches the apps
  for (const name of ['web', 'core', 'llm', 'mcp', 'browser', 'preview', 'migrate'])
    assert.doesNotMatch(files[name].files['app.env'], /monitor|exporter/, name)
  // Before the first seed of app/monitoring: no exporter logins, no Redis user of the exporter
  const before = render(kv())
  assert.equal(before['postgres-exporter'], undefined)
  assert.equal(before['redis-exporter'], undefined)
  assert.equal(before.postgres.files['monitor-password'], undefined)
  assert.equal(before.redis.files['users.acl'].split('\n').filter(Boolean).length, 1)
})

test('render: each app names itself to PostgreSQL in its DATABASE_URL', () => {
  const files = render(kv())
  for (const [service, host] of [
    ['web', 'postgres'],
    ['core', 'postgres'],
    ['llm', 'postgres'],
    ['preview', 'postgres'],
    ['migrate', 'postgres'],
    ['mcp', '10.10.0.10'],
    ['browser', '10.10.0.10'],
  ])
    assert.equal(
      envOf(files[service].files['app.env']).DATABASE_URL,
      `postgresql://raditi:p@${host}:5432/raditi?application_name=${service}`,
      service,
    )
})

test('render: Alertmanager writes to Telegram through the proxy only when the owner set both', () => {
  assert.deepEqual(PROVIDED['app/alertmanager'], ['telegram_bot_token', 'telegram_chat_id'])
  assert.deepEqual(storedValue('app/alertmanager', 'telegram_chat_id', ' -1001234567890 \n'), {
    value: '-1001234567890',
  })
  assert.match(
    storedValue('app/alertmanager', 'telegram_chat_id', '@raditi_ops').problem,
    /numeric/,
  )
  const none = JSON.parse(alertmanagerConfig(null))
  assert.deepEqual(none.receivers, [{ name: 'none' }])
  assert.equal(none.route.receiver, 'none')
  const values = {
    ...kv(),
    'app/alertmanager': { telegram_bot_token: '123:abc', telegram_chat_id: '-1001234567890' },
  }
  const files = render(values)
  const config = JSON.parse(files.alertmanager.files['alertmanager.yml'])
  assert.equal(config.route.receiver, 'telegram')
  const [telegram] = config.receivers.find((r) => r.name === 'telegram').telegram_configs
  assert.equal(telegram.chat_id, -1001234567890)
  assert.equal(telegram.bot_token_file, '/run/raditi/telegram-bot-token')
  assert.equal(telegram.http_config.proxy_url, TELEGRAM_PROXY)
  // The summary and severity only: no label and no link to a query leaves the server by itself
  assert.equal(telegram.message, ALERT_MESSAGE)
  assert.doesNotMatch(ALERT_MESSAGE, /\.Labels\.(?!severity)|GeneratorURL|\.CommonLabels/)
  // The token is a file of its own, never in the config
  assert.doesNotMatch(files.alertmanager.files['alertmanager.yml'], /123:abc/)
  assert.equal(files.alertmanager.files['telegram-bot-token'], '123:abc')
  // Set in part: no Telegram, and render names the group
  const partial = { ...kv(), 'app/alertmanager': { telegram_bot_token: '123:abc' } }
  assert.equal(render(partial).alertmanager.files['telegram-bot-token'], undefined)
  assert.deepEqual(partialGroups(partial), ['app/alertmanager (telegram_chat_id)'])
})

test('monitoring runs pinned and unpublished; only two bridges leave the internal networks', async () => {
  for (const [name, pattern] of [
    ['PROMETHEUS_IMAGE', /^docker\.io\/prom\/prometheus:v3\.\d+\.\d+@sha256:[0-9a-f]{64}$/],
    ['ALERTMANAGER_IMAGE', /^docker\.io\/prom\/alertmanager:v0\.\d+\.\d+@sha256:[0-9a-f]{64}$/],
    ['NODE_EXPORTER_IMAGE', /^docker\.io\/prom\/node-exporter:v1\.\d+\.\d+@sha256:[0-9a-f]{64}$/],
    ['CADVISOR_IMAGE', /^ghcr\.io\/google\/cadvisor:v0\.\d+\.\d+@sha256:[0-9a-f]{64}$/],
    [
      'POSTGRES_EXPORTER_IMAGE',
      /^quay\.io\/prometheuscommunity\/postgres-exporter:v0\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    ],
    [
      'REDIS_EXPORTER_IMAGE',
      /^docker\.io\/oliver006\/redis_exporter:v1\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    ],
    ['BLACKBOX_IMAGE', /^docker\.io\/prom\/blackbox-exporter:v0\.\d+\.\d+@sha256:[0-9a-f]{64}$/],
  ]) {
    const value = serverEnv.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1]
    assert.match(value ?? '', pattern, name)
    assert.match(serverCompose, new RegExp(`\\$\\{${name}:\\?`), name)
  }
  for (const name of MONITORING) {
    const service = serviceOf(name)
    assert.ok(service.length > 0, name)
    assert.doesNotMatch(service, /^\s+ports:/m, name)
    assert.match(service, /mem_limit: \d+[mg]/, name)
    assert.match(service, /cap_drop: \[ALL\]|<<: \*hardened/, name)
    assert.doesNotMatch(service, /privileged: true/, name)
  }
  // The host's exporter listens on the private address alone
  assert.match(serviceOf('node-exporter'), /--web\.listen-address=10\.10\.0\.10:9100/)
  // Internal networks, but the bridge to the private address and the one of the probes
  for (const network of ['metrics', 'metrics-web', 'metrics-core', 'metrics-pg', 'metrics-redis'])
    assert.match(serverCompose, new RegExp(`\\n  ${network}: \\{ internal: true \\}`), network)
  assert.match(
    serverCompose,
    /metrics-host:\n\s+driver_opts: \{ com\.docker\.network\.bridge\.name: '\$\{BRIDGE_PREFIX:-rd\}-metrics' \}/,
  )
  // web and core each share a network with Prometheus alone
  assert.match(serverCompose, /networks: \[metrics-web\]/)
  assert.match(
    serviceOf('prometheus'),
    /networks: \[metrics, metrics-edge, metrics-web, metrics-core, metrics-host, logs\]/,
  )
  // pg_stat_statements is loaded at the start of PostgreSQL
  assert.match(serverCompose, /- shared_preload_libraries=pg_stat_statements/)
  // …without utility commands: it keeps the literal of ALTER ROLE … PASSWORD '…', which
  // init-roles.sh runs on every deploy
  assert.match(serverCompose, /- pg_stat_statements\.track_utility=off/)
  // A release recreates the monitoring with its configs and secrets
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  assert.match(
    deploy,
    /--force-recreate grafana prometheus alertmanager \\\n\s+postgres-exporter redis-exporter blackbox/,
  )
  assert.match(deploy, /render prometheus alertmanager postgres-exporter \\\n\s+redis-exporter/)
  assert.match(deploy, /MONITOR_PASSWORD_FILE=\$m/)
})

test('the host firewall keeps the bridge of the monitoring off public addresses', async () => {
  const nft = await readFile(new URL('./host/raditi-host.nft', import.meta.url), 'utf8')
  const forward = nft.split('chain forward {')[1]?.split('\n  }')[0] ?? ''
  // The private address of this server and Docker's subnets: no other VM of the private network
  assert.match(
    forward,
    /iifname "rd-metrics" oifname != "rd-metrics" ip daddr != \{ 10\.10\.0\.10, 172\.16\.0\.0\/12 \} drop/,
  )
  assert.match(forward, /iifname "rd-metrics" meta nfproto ipv6 drop/)
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  // A release checks its rules before it loads them
  assert.match(deploy, /nft -c -f "\$app\/server\/host\/raditi-host\.nft"\n\s+install -m 0644/)
})

test('Prometheus reads the tokens from files, scrapes every service, and alerts in Russian', async () => {
  const config = await readFile(new URL('./prometheus/prometheus.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(config, /credentials:/)
  for (const file of ['web-token', 'core-token', 'browser-token'])
    assert.match(config, new RegExp(`credentials_file: /run/raditi/${file}`))
  for (const job of ['web', 'core', 'llm', 'browser'])
    assert.match(config, new RegExp(`job_name: ${job}$`, 'm'))
  // A container outside compose is named by its Docker id, never by its task or session
  const rename =
    /source_labels: \[container_label_com_docker_compose_service, id\]\n\s+regex: '([^']+)'\n\s+target_label: name\n\s+replacement: container-\$1/.exec(
      config,
    )
  assert.ok(rename)
  const renamed = new RegExp(`^${rename[1]}$`)
  const cgroup =
    '/system.slice/docker-0ef3b910e074667e84d9decfe17f06cfa9f7cdf126e1429d34aa4b891a4f3665.scope'
  assert.equal(`;${cgroup}`.replace(renamed, 'container-$1'), 'container-0ef3b910e074')
  assert.ok(!renamed.test(`runner;${cgroup}`))
  // A statement that names a password is never stored
  assert.match(
    config,
    /source_labels: \[query\]\n\s+regex: '\(\?is\)\.\*\(password\|secret\|token\)\.\*'\n\s+action: drop/,
  )
  const jobs = [...config.matchAll(/- job_name: (\S+)/g)].map(([, job]) => job)
  assert.deepEqual(jobs, [
    'prometheus',
    'alertmanager',
    'traefik',
    'web',
    'core',
    'llm',
    'browser',
    'loki',
    'alloy',
    'telegram-proxy',
    'node',
    'cadvisor',
    'postgres',
    'redis',
    'seaweedfs',
    'blackbox-exporter',
    'blackbox',
  ])
  const alerts = await readFile(new URL('./prometheus/rules/alerts.yml', import.meta.url), 'utf8')
  const rules = alerts.split('\n      - alert: ').slice(1)
  assert.ok(rules.length >= 30)
  for (const rule of rules) {
    const name = rule.split('\n')[0]
    assert.match(rule, /labels: \{ severity: (critical|warning) \}/, name)
    assert.match(rule, /summary: '[^']*[А-Яа-яЁё]/, name)
  }
  // The deploys of /release are gone (plan 83): no alert waits for them
  assert.doesNotMatch(alerts, /raditi_deploys_total|raditi_tasks\b/)
  // No series of the rules carries an id of a client (spec §19)
  const records = await readFile(new URL('./prometheus/rules/records.yml', import.meta.url), 'utf8')
  for (const text of [config, alerts, records])
    assert.doesNotMatch(text, /task_id|user_id|workspace_id|account_id/)
})

test('the technical dashboards are the output of their script, over Prometheus and ops_* alone', async () => {
  // The files are not in the repository (plan 115, option A): the deploy writes them on the Node
  // of the tag before it copies the release, and the server refuses a release without them.
  const root = new URL('../../', import.meta.url)
  assert.match(
    await readFile(new URL('.gitignore', root), 'utf8'),
    /^infra\/server\/grafana\/tech\/$/m,
  )
  const workflow = await readFile(new URL('.github/workflows/deploy.yml', root), 'utf8')
  const node = workflow.indexOf('node-version-file: .nvmrc')
  const written = workflow.indexOf('node infra/server/grafana/tech-dashboards.mjs')
  assert.ok(node > 0 && node < written, 'on the Node of the tag')
  assert.ok(written < workflow.indexOf('name: Set up SSH'), 'before the key is on the disk')
  assert.ok(written < workflow.indexOf('rsync -a --delete infra/server/'))
  assert.match(workflow, /ls infra\/server\/grafana\/tech\/raditi-tech-\*\.json >\/dev\/null/)
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  const refused = deploy.indexOf('ls "$src"/server/grafana/tech/raditi-tech-*.json')
  assert.ok(refused > 0 && refused < deploy.indexOf('flock -n 9'), 'before anything changes')
  const written15 = techFiles()
  assert.deepEqual(
    Object.keys(written15),
    DASHBOARDS.map((board) => `${board.uid}.json`),
  )
  for (const [name, contents] of Object.entries(written15))
    assert.equal(`${JSON.parse(contents).uid}.json`, name)
  // The script as the deploy runs it: the folder holds its output and nothing else.
  const { execFileSync } = await import('node:child_process')
  const { readdir } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  execFileSync(process.execPath, [
    fileURLToPath(new URL('./grafana/tech-dashboards.mjs', import.meta.url)),
  ])
  const dir = new URL('./grafana/tech/', import.meta.url)
  assert.deepEqual((await readdir(dir)).sort(), Object.keys(written15).sort())
  for (const [name, contents] of Object.entries(written15))
    assert.equal(await readFile(new URL(name, dir), 'utf8'), contents, name)
  assert.equal(DASHBOARDS.length, 15)
  const uids = new Set()
  for (const board of DASHBOARDS) {
    assert.ok(board.uid.startsWith('raditi-tech-'), board.uid)
    assert.ok(!uids.has(board.uid))
    uids.add(board.uid)
    assert.equal(board.editable, false)
    assert.ok(board.tags.includes('tech'))
    for (const panel of board.panels) {
      for (const target of panel.targets ?? []) {
        assert.ok(
          [PROM.uid, SQL.uid, LOKI.uid].includes(target.datasource.uid),
          `${board.uid}: ${panel.title}`,
        )
        if (target.rawSql) {
          for (const [, relation] of target.rawSql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi))
            assert.ok(
              relation.startsWith('ops_') || relation === 'LATERAL',
              `${board.uid}: ${panel.title} reads ${relation}`,
            )
        } else {
          assert.doesNotMatch(target.expr, /task_id|user_id|workspace_id/, panel.title)
        }
      }
    }
  }
  // Grafana mounts them as the folder «Техника», beside «Бизнес»
  const provider = await readFile(new URL('provisioning/dashboards/raditi.yml', grafanaDir), 'utf8')
  assert.match(provider, /folder: Техника\n\s+folderUid: raditi-tech/)
  assert.match(provider, /path: \/etc\/grafana\/dashboards-tech/)
  assert.match(serviceOf('grafana'), /\.\/server\/grafana\/tech:\/etc\/grafana\/dashboards-tech:ro/)
  const source = await readFile(
    new URL('provisioning/datasources/prometheus.yml', grafanaDir),
    'utf8',
  )
  assert.match(source, /uid: raditi-prometheus\n\s+type: prometheus/)
  assert.match(source, /url: http:\/\/prometheus:9090/)
})

test('the Telegram proxy shows Prometheus its pool and tunnels, never an address', () => {
  const text = metricsText({
    pool: 3,
    tunnels: 7,
    failed: 1,
    refreshes: 2,
    refreshFailed: 0,
    lastRefresh: 1,
  })
  assert.match(text, /^raditi_telegram_proxy_pool_size 3$/m)
  assert.match(text, /^raditi_telegram_proxy_tunnels_total 7$/m)
  assert.match(text, /^# TYPE raditi_telegram_proxy_failed_total counter$/m)
  assert.doesNotMatch(text, /\d+\.\d+\.\d+\.\d+/)
})

test('a release renders core and llm together: one LLM_CONTROL_TOKEN on both ends', async () => {
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  assert.match(deploy, /platform-secrets\.mjs render web core llm >\/dev\/null\n/)
  assert.match(deploy, /compose up -d --wait --no-deps --force-recreate web core llm\n/)
})

test('the llm job never stores the label of a pool account (spec §19)', async () => {
  const config = await readFile(new URL('./prometheus/prometheus.yml', import.meta.url), 'utf8')
  const job = config.slice(config.indexOf('job_name: llm'), config.indexOf('job_name: browser'))
  assert.match(job, /regex: raditi_llm_account_window_\.\+\n\s+action: drop/)
  const alerts = await readFile(new URL('./prometheus/rules/alerts.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(alerts, /raditi_llm_account_window|by \(account\)/)
})

test('logs: Loki and Alloy run pinned, unpublished, on the internal network logs alone', async () => {
  const env = await readFile(new URL('./env.example', import.meta.url), 'utf8')
  assert.match(env, /^LOKI_IMAGE=docker\.io\/grafana\/loki:3\.\d+\.\d+@sha256:[0-9a-f]{64}$/m)
  assert.match(env, /^ALLOY_IMAGE=docker\.io\/grafana\/alloy:v1\.\d+\.\d+@sha256:[0-9a-f]{64}$/m)
  const compose = await readFile(new URL('./docker-compose.server.yml', import.meta.url), 'utf8')
  assert.match(compose, /^ {2}logs: \{ internal: true \}/m)
  for (const name of ['loki', 'alloy']) {
    const service = serviceOf(name)
    assert.match(service, /<<: \*hardened/)
    assert.match(service, /networks: \[logs\]/)
    assert.doesNotMatch(service, /ports:|network_mode|privileged|cap_add/)
  }
  // Alloy sees the journal and the machine id of the host, read-only, and nothing else of it
  const alloy = serviceOf('alloy')
  const mounts = [...alloy.matchAll(/^ {6}- (\/[^:]+):([^:]+):ro$/gm)].map((m) => m[1])
  assert.deepEqual(mounts, ['/var/log/journal', '/etc/machine-id'])
  assert.doesNotMatch(alloy, /docker\.sock/)
  assert.match(alloy, /--disable-reporting/)
  const loki = await readFile(new URL('./loki/loki.yml', import.meta.url), 'utf8')
  assert.match(loki, /retention_period: 336h/)
  assert.match(loki, /retention_enabled: true/)
  assert.match(loki, /reporting_enabled: false/)
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  assert.match(deploy, /postgres-exporter redis-exporter blackbox loki alloy\n/)
  const source = await readFile(
    new URL('./grafana/provisioning/datasources/loki.yml', import.meta.url),
    'utf8',
  )
  assert.match(source, /uid: raditi-loki\n\s+type: loki/)
  assert.match(source, /url: http:\/\/loki:3100/)
})

test('logs: what Alloy lets through has no address, no fact key and no container name', async () => {
  const config = await readFile(new URL('./alloy/config.alloy', import.meta.url), 'utf8')
  const code = config.replace(/^\s*\/\/.*$/gm, '')
  // Labels: service, unit, status_class — never a container's name
  const labels = new Set([...code.matchAll(/target_label\s*=\s*"([^"]+)"/g)].map((m) => m[1]))
  assert.deepEqual([...labels].sort(), ['service', 'unit'])
  assert.match(code, /stage\.labels \{\s+values = \{ status_class = "" \}/)
  // Traefik: an allowlist rebuilt into the line, so ClientHost, ClientPort and the fact key stay out
  const expressions = /expressions = \{([^}]+)\}/.exec(code)[1]
  assert.doesNotMatch(expressions, /Client|Fact|request_X|Cookie|Authorization/i)
  assert.match(code, /stage\.output \{\s+source = "line"/)
  // Ids and tokens of the path, addresses and e-mail of every line
  for (const replacement of [
    '":id"',
    '":token"',
    '":email"',
    '":n"',
    '"[ip]"',
    '"[email]"',
    '"[phone]"',
  ])
    assert.ok(code.includes(`replace    = ${replacement}`), replacement)
  // A part of an access line Docker cut is dropped, not passed with the client in it
  assert.match(code, /Client\(Addr\|Host\|Port\)\|X-Raditi-Fact[^\n]*\n\s+action\s+= "drop"/)
  // The access log keeps no request header but the fact key of the ORI (journald holds it 90 days)
  const base = await readFile(new URL('../app/docker-compose.yml', import.meta.url), 'utf8')
  const kept = [...base.matchAll(/--accesslog\.fields\.headers\.names\.([A-Za-z-]+)=keep/g)].map(
    (m) => m[1],
  )
  assert.deepEqual(kept, ['X-Raditi-Fact'])
})

test('Alloy keeps its state on a volume of its own path, and a release removes its first one', async () => {
  const compose = await readFile(new URL('./docker-compose.server.yml', import.meta.url), 'utf8')
  assert.match(serviceOf('alloy'), /- alloy-data:\/alloy-data\n/)
  assert.match(compose, /alloy-data: \{ name: '\$\{VOLUME_PREFIX:-raditi-app\}-alloy-state' \}/)
  const deploy = await readFile(new URL('./deploy.sh', import.meta.url), 'utf8')
  assert.match(deploy, /raditi-ci-ca "\$\{prefix:-raditi-app\}-alloy"; do/)
})
