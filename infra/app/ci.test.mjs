// Core CI invariants: test shard coverage, schema-migration diff, valid workflow filters/scripts,
// no live LLM runs or provider keys in CI, turbo transit graph, and valid deploy sources.
import assert from 'node:assert/strict'
import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')
const ci = read('.github/workflows/ci.yml')
const workspaces = ['apps', 'packages'].flatMap((directory) =>
  readdirSync(join(root, directory), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${directory}/${entry.name}`)
    .filter((workspace) => existsSync(join(root, workspace, 'package.json'))),
)
const scripts = (workspace) => JSON.parse(read(`${workspace}/package.json`)).scripts ?? {}
const job = (name) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)+`, 'm').exec(ci)?.[0] ?? ''
const workflows = readdirSync(join(root, '.github/workflows'))
  .filter((name) => name.endsWith('.yml'))
  .map((name) => ({ name, source: read(`.github/workflows/${name}`) }))
const pathFilter = (source) =>
  [
    ...(/^ {4}paths:\n((?: {6}(?:- .+|#.*)\n)+)/m.exec(source)?.[1] ?? '').matchAll(
      /^ {6}- (.+)$/gm,
    ),
  ].map(([, pattern]) => pattern)

test('the shards of the test job run every workspace with tests exactly once', () => {
  const shards = [...job('test').matchAll(/^ {10}- shard: (\S+)\n {12}filter: (.+)$/gm)].map(
    ([, shard, filter]) => ({
      shard,
      filters: [...filter.matchAll(/--filter=(\S+)/g)].map(([, name]) => name),
    }),
  )
  assert.ok(shards.length >= 2, 'ci.yml splits the tests into shards')
  const [rest, ...named] = [shards.at(-1), ...shards.slice(0, -1)]
  const included = named.flatMap(({ filters }) => filters)
  assert.ok(
    named.every(({ filters }) => filters.every((name) => !name.startsWith('!'))),
    'only the last shard excludes',
  )
  assert.equal(new Set(included).size, included.length, 'a workspace is in two shards')
  assert.deepEqual(
    rest.filters.toSorted(),
    included.map((name) => `!${name}`).toSorted(),
    'the last shard runs the workspaces the others do not name',
  )
  const names = new Map(
    workspaces.map((workspace) => [JSON.parse(read(`${workspace}/package.json`)).name, workspace]),
  )
  for (const name of included) {
    assert.ok(names.has(name), `the shard names ${name}, which is no workspace`)
    assert.ok(scripts(names.get(name)).test, `${name} has no test script`)
  }
})

test('CI fails when schema.prisma and the deployed migrations differ', () => {
  const schemaDiff =
    'pnpm --filter @repo/db exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code'
  assert.ok(job('gateway-db').includes(schemaDiff))
  assert.ok(read('packages/db/prisma/schema.prisma').includes('datasource db'))
  assert.match(read('packages/db/prisma.config.ts'), /url: process\.env\.DATABASE_URL/)
})

test('every path filter of a workflow names files the repository has', () => {
  for (const { name, source } of workflows) {
    const filter = pathFilter(source)
    for (const pattern of filter) {
      const found = pattern.endsWith('/**')
        ? existsSync(join(root, pattern.slice(0, -3)))
        : !pattern.includes('**') && globSync(pattern, { cwd: root }).length > 0
      assert.ok(found, `${name}: the path filter ${pattern} matches no file`)
    }
  }
})

test('every package script a workflow runs exists', () => {
  const own = new Set(['install', 'exec', 'dlx'])
  const names = new Map(
    workspaces.map((workspace) => [JSON.parse(read(`${workspace}/package.json`)).name, workspace]),
  )
  const sources = [
    ...workflows,
    { name: 'actions/setup', source: read('.github/actions/setup/action.yml') },
  ]
  for (const { name, source } of sources)
    for (const [, command] of source.matchAll(
      /^ +(?:run: )?(pnpm (?:--filter \S+ )*[a-z][\w:.-]*)/gm,
    )) {
      const words = command.split(' ').slice(1)
      const script = words.at(-1)
      if (own.has(script)) continue
      const filters = words.filter((_, index) => words[index - 1] === '--filter')
      for (const workspace of filters.length ? filters.map((filter) => names.get(filter)) : ['.']) {
        assert.ok(workspace, `${name}: ${command} names an unknown package`)
        assert.ok(
          scripts(workspace)[script],
          `${name}: ${command} — ${workspace}/package.json has no script ${script}`,
        )
      }
    }
})

test('the live mode of the stands never runs in CI: no workflow names it or the provider key', () => {
  for (const { name, source } of workflows) {
    assert.equal(source.includes('--live'), false, `${name} names --live`)
    assert.equal(/ZAI_API_KEY/i.test(source), false, `${name} names ZAI_API_KEY`)
  }
  assert.match(read('infra/dev/llm-verify/live.mjs'), /export const LIVE_KEY_NAME = 'ZAI_API_KEY'/)
  assert.match(
    read('infra/dev/llm-verify/live.mjs'),
    /if \(set\('CI'\)\) return 'CI is set: the live mode never runs in CI'/,
  )
})

test('a cached gate sees a source change in a package it depends on', () => {
  const { tasks } = JSON.parse(read('turbo.json'))
  assert.deepEqual(tasks.transit?.dependsOn, ['^transit'])
  for (const name of ['typecheck', 'lint', 'test'])
    assert.ok(tasks[name].dependsOn?.includes('transit'), `${name} does not depend on transit`)
  assert.ok(tasks.lint.inputs?.includes('$TURBO_ROOT$/eslint.config.js'))
})

test('the core of the smoke labels its turn containers apart from pnpm dev', () => {
  const config = read('apps/e2e/playwright.config.ts')
  const label = /SANDBOX_DEPLOYMENT: '([^']+)'/.exec(config)?.[1]
  assert.ok(label, 'the smoke core sets SANDBOX_DEPLOYMENT')
  assert.notEqual(label, 'local')
})

test('every folder the deploy copies to the server is in the repository', () => {
  const deploy = read('.github/workflows/deploy.yml')
  const sources = [
    ...deploy.matchAll(/^\s*rsync -a(?: --delete)? (\S+?)\/? "server:/gm),
    ...deploy.matchAll(/tar -cf - ([^\n|]+)/g),
  ]
    .flatMap(([, match]) => match.trim().split(/\s+/))
    .map((item) => item.replace(/\/$/, ''))
    .filter((source) => source && !source.startsWith('"') && !source.startsWith('-'))
  assert.ok(sources.length >= 3, `the copies of deploy.yml: ${sources.join(', ')}`)
  for (const source of sources) assert.ok(existsSync(join(root, source)), `${source} is missing`)
})
