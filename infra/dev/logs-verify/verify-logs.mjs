#!/usr/bin/env node
// The stand of the logs (docs/plan/112-tech-dashboards.md, stage 3): the Alloy and Loki images of
// infra/server/env.example with the server's own loki.yml and config.alloy, whose journal source
// is swapped for files of synthetic lines. It checks what reaches Loki: Traefik's access log by
// its allowlist, ids and tokens of the path replaced, no address of a person, no e-mail, no fact
// key, no container name as a label. Disposable: a network and two containers, removed at the end.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = new URL('../../server/', import.meta.url)
const env = readFileSync(new URL('env.example', root), 'utf8')
const image = (name) => new RegExp(`^${name}=(.+)$`, 'm').exec(env)[1]
const run = `raditi-logs-verify-${process.pid}`
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const passed = (name) => console.log(`PASS ${name}`)

const dir = mkdtempSync(join(tmpdir(), 'raditi-logs-'))
mkdirSync(join(dir, 'in'))
const uuid = '3f2b8c1e-1a2b-4c3d-9e8f-0a1b2c3d4e5f'
const token = 'Zx8kP2qLm9Rt4VbN7cWd1EhYsQ'
const traefik = {
  ClientAddr: '203.0.113.7:51234',
  ClientHost: '203.0.113.7',
  ClientPort: '51234',
  DownstreamContentSize: 512,
  DownstreamStatus: 404,
  Duration: 12_345_678,
  RequestHost: 'shop.pages.raditi.ru',
  RequestMethod: 'GET',
  RequestPath: `/a/${token}/files/${uuid}/42`,
  RequestProtocol: 'HTTP/2.0',
  RouterName: 'web@docker',
  'downstream_X-Raditi-Fact': 'fact-key-canary',
  'request_User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)',
}
// A token of /v/ and /api/artifact-frame/: `<data>.<mac>` (packages/trpc page-tokens.ts)
const data = 'eyJwIjoiYWJjIiwiZSI6MTc2NH0'
const mac = 'q7Wm3Xn0Rk2Lp5Vt8Yc1Bd4Gh6Js9Fa0Ez3Ui7Oo2Kw'
const frame = { ...traefik, RequestPath: `/v/${data}.${mac}`, DownstreamStatus: 200 }
const mail = {
  ...traefik,
  RequestPath: '/api/users/ivan%40example.com/avatar?x=1',
  DownstreamStatus: 200,
}
// What Docker leaves of an access line cut at 16 KiB: the tail, with the client and the fact key
const cut = `aaaa","RouterName":"web@docker","downstream_X-Raditi-Fact":"fact-key-canary","ClientHost":"203.0.113.9"}`
writeFileSync(
  join(dir, 'in', 'traefik.log'),
  `${JSON.stringify(traefik)}\n${JSON.stringify(frame)}\n${JSON.stringify(mail)}\n${cut}\ntime="2026-12-02T10:00:00Z" level=error msg="from 198.51.100.2"\n`,
)
writeFileSync(
  join(dir, 'in', 'core.log'),
  `${JSON.stringify({
    level: 'error',
    msg: `user ivan@example.com, иван@почта.рф, tel +7 (916) 123-45-67 from 2001:db8:85a3::8a2e:370:7334 and 2a02:6b8::1 at 12:34:56 task ${uuid} std::vector`,
  })}\n`,
)
// The server's pipeline, its journal source swapped for the two files
const config = readFileSync(new URL('alloy/config.alloy', root), 'utf8')
const start = config.indexOf('loki.source.journal "host" {')
const end = config.indexOf('\n}\n', start) + 3
writeFileSync(
  join(dir, 'config.alloy'),
  `${config.slice(0, start)}local.file_match "stand" {
  path_targets = [
    {"__path__" = "/in/traefik.log", "service" = "traefik"},
    {"__path__" = "/in/core.log", "service" = "core"},
  ]
}
loki.source.file "stand" {
  targets    = local.file_match.stand.targets
  forward_to = [loki.process.redact.receiver]
}
${config.slice(end)}`,
)
chmodSync(dir, 0o755)

try {
  docker('network', 'create', run)
  docker(
    'run',
    '-d',
    '--name',
    `${run}-loki`,
    '--network',
    run,
    '--network-alias',
    'loki',
    '--tmpfs',
    '/loki:uid=10001',
    '-v',
    `${new URL('loki/loki.yml', root).pathname}:/etc/loki/loki.yml:ro`,
    image('LOKI_IMAGE'),
    '-config.file=/etc/loki/loki.yml',
  )
  docker(
    'run',
    '-d',
    '--name',
    `${run}-alloy`,
    '--network',
    run,
    '-v',
    `${join(dir, 'config.alloy')}:/etc/alloy/config.alloy:ro`,
    '-v',
    `${join(dir, 'in')}:/in:ro`,
    image('ALLOY_IMAGE'),
    'run',
    '/etc/alloy/config.alloy',
    '--storage.path=/tmp/alloy',
    '--disable-reporting',
  )
  passed('Loki and Alloy start with the server configs')

  let streams = []
  for (let attempt = 0; attempt < 30 && streams.length < 3; attempt += 1) {
    await sleep(2_000)
    const answer = docker(
      'run',
      '--rm',
      '--network',
      run,
      'curlimages/curl:8.11.1',
      '-s',
      '-G',
      'http://loki:3100/loki/api/v1/query_range',
      '--data-urlencode',
      'query={service=~".+"}',
      '--data-urlencode',
      'start=0',
    )
    try {
      streams = JSON.parse(answer).data.result
    } catch {
      streams = []
    }
  }
  assert.equal(streams.length, 4, 'streams: 4xx and 2xx access lines, a Traefik line, a core line')
  const all = streams.flatMap((stream) => stream.values.map(([, line]) => line)).join('\n')

  const access = streams.find((stream) => stream.stream.status_class === '4xx')
  assert.ok(access, 'the access line has its status class')
  assert.equal(
    access.values[0][1],
    'method=GET path="/a/:token/files/:id/:n" status=404 ms=12 size=512 router=web@docker host=*.pages.raditi.ru proto=HTTP/2.0',
  )
  const ok = streams.find((stream) => stream.stream.status_class === '2xx')
  assert.deepEqual(ok.values.map(([, line]) => /path="([^"]*)"/.exec(line)[1]).sort(), [
    '/api/users/:email/avatar',
    '/v/:token',
  ])
  passed('the access log: the allowlist, ids and tokens of the path, the zone of a page')

  for (const leak of [
    '203.0.113.7',
    '51234',
    '198.51.100.2',
    'fact-key-canary',
    token,
    'ivan@example.com',
    '2001:db8',
    '2a02:6b8',
  ])
    assert.ok(!all.includes(leak), `${leak} reached Loki`)
  assert.match(all, /at 12:34:56 task 3f2b8c1e-1a2b-4c3d-9e8f-0a1b2c3d4e5f std::vector/)
  passed('no address, e-mail, fact key or token; times, task ids of the apps and code stay')

  for (const stream of streams)
    for (const label of Object.keys(stream.stream))
      assert.ok(
        ['service', 'service_name', 'status_class', 'detected_level', 'filename'].includes(label),
        `label ${label}`,
      )
  passed("labels: service and status class only (filename is the stand's file source)")
  // Every LogQL query of the dashboards runs in this Loki, with Grafana's variables filled in
  const { DASHBOARDS, LOKI } = await import('../../server/grafana/tech-dashboards.mjs')
  const queries = DASHBOARDS.flatMap((board) =>
    board.panels.flatMap((panel) =>
      (panel.targets ?? [])
        .filter((target) => target.datasource.uid === LOKI.uid)
        .map((target) => ({ title: `${board.title}: ${panel.title}`, expr: target.expr })),
    ),
  )
  for (const { title, expr } of queries) {
    const filled = expr
      .replaceAll('$__auto', '1m')
      .replaceAll('$__range', '1h')
      .replaceAll('$service', '.+')
      .replaceAll('$search', '')
    const status = docker(
      'run',
      '--rm',
      '--network',
      run,
      'curlimages/curl:8.11.1',
      '-s',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      '-G',
      'http://loki:3100/loki/api/v1/query_range',
      '--data-urlencode',
      `query=${filled}`,
      '--data-urlencode',
      `start=${Math.floor(Date.now() / 1000) - 3600}`,
      '--data-urlencode',
      'step=60',
    )
    assert.equal(status, '200', title)
  }
  passed(`${queries.length} LogQL queries of «Журнал доступа» and «Журналы» run`)
} finally {
  for (const name of [`${run}-alloy`, `${run}-loki`])
    try {
      docker('rm', '-f', name)
    } catch {}
  try {
    docker('network', 'rm', run)
  } catch {}
  rmSync(dir, { recursive: true, force: true })
}
