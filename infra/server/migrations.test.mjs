// migrations.sh, the migrations of a release in deploy.sh, against a fake docker whose database is
// two files: the migrations Prisma finished and the ones it started and did not. What the deploy
// reads, what it stops and in which order, and when it marks a failure rolled back and starts the
// previous release again. verify:db walks the same way out against a real PostgreSQL and Prisma.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const library = fileURLToPath(new URL('./migrations.sh', import.meta.url))
const deploy = readFileSync(new URL('./deploy.sh', import.meta.url), 'utf8')

const DROP = '20261206100000_drop_unused_columns'
const MODE = '20261031110000_task_mode_dropped'
const EXPAND = '20261201100000_analytics'

// The database answers psql from its files; resolve moves a failure out of the unfinished ones.
const fakeDocker = `#!/bin/sh
printf '%s\\n' "$*" >>"$FAKE/calls"
case "$*" in
*'finished_at IS NULL'*) cat "$FAKE/failed" ;;
*'finished_at IS NOT NULL'*) cat "$FAKE/applied" ;;
'compose ps --status running --services') cat "$FAKE/running" ;;
*' migrate resolve --rolled-back '*)
  [ -f "$FAKE/resolve-fails" ] && exit 1
  for name; do :; done
  grep -vxF "$name" "$FAKE/failed" >"$FAKE/failed.next"; mv "$FAKE/failed.next" "$FAKE/failed" ;;
'compose stop '* | 'compose up '*) ;;
*) exit 2 ;;
esac
`

let root
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** The app directory, its copy of the previous release, a list and a database. */
function setup({ applied = [], failed = [], running = ['web', 'core'], list = [MODE, DROP] }) {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'raditi-migrations-')))
  const dir = (name) => {
    mkdirSync(join(root, name))
    return join(root, name)
  }
  const [app, prev, bin, fake] = ['app', 'prev', 'bin', 'fake'].map(dir)
  writeFileSync(join(app, '.env'), 'APP_REVISION=new\n')
  writeFileSync(join(prev, '.env'), 'APP_REVISION=old\n')
  // As cp -a left it: older than the .env the deploy rewrote (rsync compares size and time)
  utimesSync(join(prev, '.env'), 1, 1)
  // The preflight of the previous release, in its copy
  mkdirSync(join(prev, 'server'))
  writeFileSync(
    join(prev, 'server/preflight.sh'),
    '#!/bin/sh\necho preflight >>"$FAKE/calls"\n[ ! -f "$FAKE/preflight-fails" ]\n',
    { mode: 0o755 },
  )
  writeFileSync(join(bin, 'docker'), fakeDocker, { mode: 0o755 })
  const lines = (names) => names.map((name) => `${name}\n`).join('')
  writeFileSync(join(fake, 'applied'), lines(applied))
  writeFileSync(join(fake, 'failed'), lines(failed))
  writeFileSync(join(fake, 'running'), lines(running))
  writeFileSync(join(root, 'list'), `# contract migrations\n${lines(list)}`)
  /** Runs the commands in a shell with migrations.sh sourced, as deploy.sh does. */
  const run = (commands) =>
    spawnSync(
      'sh',
      [
        '-c',
        `set -eu
compose() { (cd "$app" && docker compose "$@"); }
. "${library}"
contract=""; stopped=""
${commands}`,
      ],
      {
        encoding: 'utf8',
        env: { PATH: `${bin}:${process.env.PATH}`, FAKE: fake, app, prev, profiles: 'llm,ops' },
      },
    )
  const calls = () => {
    const file = join(fake, 'calls')
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
  }
  return { root, app, prev, fake, run, calls }
}

const STATE = 'echo "failed=[$failed] contract=[$contract]"'

test('reads the contract migrations not yet applied, in the order of the list', () => {
  const vm = setup({ applied: [MODE, EXPAND] })
  const result = vm.run(`read_migrations "$app/../list"; ${STATE}`)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, `failed=[] contract=[${DROP}]\n`)

  const fresh = setup({ applied: [EXPAND] }).run(`read_migrations "$app/../list"; ${STATE}`)
  assert.equal(fresh.stdout, `failed=[] contract=[${MODE} ${DROP}]\n`)

  const done = setup({ applied: [MODE, DROP] }).run(`read_migrations "$app/../list"; ${STATE}`)
  assert.equal(done.stdout, 'failed=[] contract=[]\n')
})

test('reads the migrations that stopped, which block every deploy', () => {
  const vm = setup({ applied: [MODE], failed: [DROP] })
  const result = vm.run(`read_migrations "$app/../list"; ${STATE}`)
  assert.equal(result.stdout, `failed=[${DROP}] contract=[${DROP}]\n`)
})

test('a missing list or an unreadable database is a failure, never an empty list', () => {
  const vm = setup({})
  const missing = vm.run(`read_migrations "$app/../none" || echo refused`)
  assert.equal(missing.stdout, 'refused\n')
  rmSync(join(vm.fake, 'applied'))
  const unread = vm.run(`read_migrations "$app/../list" || echo refused`)
  assert.equal(unread.stdout, 'refused\n')
})

test('stops the entry points first, then the work, and only what runs', () => {
  const vm = setup({ running: ['postgres', 'core', 'web', 'browser', 'mcp', 'redis', 'llm'] })
  const result = vm.run('stop_services; echo "stopped=[$stopped]"')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'stopped=[web mcp core llm browser]\n')
  assert.deepEqual(vm.calls(), [
    'compose ps --status running --services',
    'compose stop web mcp',
    'compose stop core llm browser',
  ])
})

test('a migration of the list that stopped is marked rolled back and the previous release runs', () => {
  const vm = setup({ applied: [MODE, EXPAND], failed: [DROP] })
  writeFileSync(join(vm.app, 'new-file'), '')
  const result = vm.run(`contract=${DROP}; stopped="web core"
way_out "$app/../list"; echo "failed=[$failed]"`)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, `failed=[${DROP}]\n`)
  assert.deepEqual(vm.calls().slice(-3), [
    `compose run --rm migrate --env-file=/run/raditi/app.env node_modules/prisma/build/index.js migrate resolve --rolled-back ${DROP}`,
    'preflight',
    'compose up -d --wait --no-deps web core',
  ])
  // Resolved by this release's migrate image, then the files and .env of the previous release,
  // its preflight and its services
  assert.equal(readFileSync(join(vm.fake, 'failed'), 'utf8'), '')
  assert.equal(readFileSync(join(vm.app, '.env'), 'utf8'), 'APP_REVISION=old\n')
  assert.ok(!existsSync(join(vm.app, 'new-file')))
})

test('a failure before any migration ran starts the previous release again as well', () => {
  const vm = setup({ applied: [MODE] })
  const result = vm.run(`contract=${DROP}; stopped="web core"; way_out "$app/../list"`)
  assert.equal(result.status, 0, result.stderr)
  assert.ok(!vm.calls().some((call) => call.includes('resolve')))
  assert.equal(vm.calls().at(-1), 'compose up -d --wait --no-deps web core')
})

for (const [why, state] of [
  // The previous release cannot run on the schema after a contract migration
  ['a contract migration was applied', { applied: [EXPAND, MODE], failed: [DROP] }],
  // A migration outside the list may have changed something before it failed
  ['a migration outside the list stopped', { applied: [MODE], failed: [EXPAND] }],
]) {
  test(`the services stay stopped for the operator when ${why}`, () => {
    const vm = setup(state)
    const contract = why.startsWith('a contract') ? `"${MODE} ${DROP}"` : DROP
    const result = vm.run(`contract=${contract}; stopped="web core"
way_out "$app/../list" || echo "returned $?"`)
    assert.equal(result.stdout, 'returned 1\n')
    assert.ok(!vm.calls().some((call) => / resolve | up /.test(call)))
    assert.equal(readFileSync(join(vm.app, '.env'), 'utf8'), 'APP_REVISION=new\n')
  })
}

test('a resolve that fails leaves the services stopped and the files of the release', () => {
  const vm = setup({ applied: [MODE], failed: [DROP] })
  writeFileSync(join(vm.fake, 'resolve-fails'), '')
  const result = vm.run(
    `contract=${DROP}; stopped="web core"; way_out "$app/../list" || echo "returned $?"`,
  )
  assert.equal(result.stdout, 'returned 1\n')
  assert.ok(!vm.calls().some((call) => call.startsWith('compose up')))
  assert.equal(readFileSync(join(vm.app, '.env'), 'utf8'), 'APP_REVISION=new\n')
})

test('a resolved failure whose previous release does not come back says how far it got', () => {
  // The copy is gone: marked rolled back, the files of this release stay
  const gone = setup({ applied: [MODE], failed: [DROP] })
  rmSync(gone.prev, { recursive: true })
  const lost = gone.run(
    `contract=${DROP}; stopped="web core"; way_out "$app/../list" 2>/dev/null || echo "returned $?"`,
  )
  assert.equal(lost.stdout, 'returned 2\n')
  assert.equal(readFileSync(join(gone.fake, 'failed'), 'utf8'), '')
  // Its preflight fails: the files are back, nothing starts
  const vm = setup({ applied: [MODE], failed: [DROP] })
  writeFileSync(join(vm.fake, 'preflight-fails'), '')
  const refused = vm.run(
    `contract=${DROP}; stopped="web core"; way_out "$app/../list" || echo "returned $?"`,
  )
  assert.equal(refused.stdout, 'returned 3\n')
  assert.equal(readFileSync(join(vm.app, '.env'), 'utf8'), 'APP_REVISION=old\n')
  assert.ok(!vm.calls().some((call) => call.startsWith('compose up')))
})

test('deploy.sh refuses a stopped migration first, and stops before the dump of a contract', () => {
  const at = (text) => {
    const index = deploy.indexOf(text)
    assert.ok(index > 0, text)
    return index
  }
  // Read before anything changes: before the copy of the running release and the files of the tag
  assert.ok(at('. "$src/server/migrations.sh"') < at('if ! read_migrations "$contracts"; then'))
  assert.ok(at('if ! read_migrations "$contracts"; then') < at('cp -a "$app" "$prev"'))
  assert.ok(at('if [ -n "$failed" ]; then') < at('cp -a "$app" "$prev"'))
  assert.match(deploy, /contracts="\$src\/app\/contract-migrations\.txt"/)
  // Without a contract migration the dump runs when MIGRATE_IMAGE changed; with one, after the stop
  assert.match(
    deploy,
    /elif \[ "\$migrate_changed" = 1 \]; then\n\s+\(cd "\$app" && \.\/dump-db\.sh\)/,
  )
  const stop = at('stop_services ||')
  assert.ok(at('compose run --rm s3-buckets') < stop)
  assert.ok(stop < at('(cd "$prev" && ./dump-db.sh)'))
  assert.ok(at('(cd "$prev" && ./dump-db.sh)') < at("trap 'rm -rf"))
  assert.ok(
    at("trap 'rm -rf") < at('if ! COMPOSE_PROFILES=$profiles compose run --rm migrate; then'),
  )
  // PostgreSQL that did not run at step 0 is read once it runs, before the stop
  assert.ok(at('compose up -d --wait postgres redis s3') < at('if [ "$unread" = 1 ]'))
  assert.ok(at('if [ "$unread" = 1 ]') < stop)
  assert.match(
    deploy,
    /say "no dump before the migrations: postgres is not running"\n\s+unread=1\n/,
  )
  // The copy of the previous release outlives a failed migration: way_out brings it back
  const kept = at('rm -rf "$prev"\n# From here the schema')
  assert.ok(at('way_out "$contracts" || way=$?') < kept)
  // After the migrations a failure starts what was stopped, with this release's files
  const started = at('if [ "$status" -ne 0 ] && ! compose up -d --wait --no-deps $stopped; then')
  assert.ok(kept < started && started < at('render grafana >/dev/null'))
  // A failure before the migrations starts what was stopped, with the files of its release
  assert.match(
    deploy,
    /rsync -a --delete "\$prev\/" "\$app\/"\n[^\n]+\n[^\n]+\n\s+if \[ -n "\$stopped" \] && ! compose up -d --wait --no-deps \$stopped; then/,
  )
  // The services start again with the new images in step 6, all of them by the last up
  assert.ok(kept < at('--force-recreate web core llm'))
  assert.ok(at('--force-recreate web core llm') < at('compose up -d --wait --remove-orphans'))
})
