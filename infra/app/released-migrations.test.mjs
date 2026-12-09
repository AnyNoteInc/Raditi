import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  MIGRATIONS,
  checkReleasedMigrations,
  latestReleaseTag,
  problems,
} from './released-migrations.mjs'

const script = fileURLToPath(new URL('./released-migrations.mjs', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'raditi-released-migrations-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

let repositories = 0
/** A repository whose migrations are `files`, committed and tagged with each of `tags`. */
function repository(files, tags = ['v1.0.0']) {
  const root = join(scratch, String(repositories++))
  const git = (...args) =>
    execFileSync(
      'git',
      [
        ...['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'],
        ...['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false'],
        ...args,
      ],
      { cwd: root, stdio: 'pipe' },
    )
  mkdirSync(root)
  git('init', '-q', '-b', 'main')
  write(root, files)
  git('add', '-A')
  git('commit', '-q', '-m', 'release')
  for (const tag of tags) git('tag', tag)
  return root
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, MIGRATIONS, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
}

test('CI runs the guard in the gates and again on the commit a release tags', () => {
  const workflow = (name) =>
    readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')
  assert.match(workflow('ci.yml'), /run: pnpm check-migrations\n/)
  const release = workflow('release.yml')
  const guard = release.indexOf('run: pnpm check-migrations\n')
  assert.ok(guard > 0 && guard < release.indexOf('run: pnpm exec semantic-release'))
})

const released = {
  'migration_lock.toml': 'provider = "postgresql"\n',
  '20260101000000_init/migration.sql': 'CREATE TABLE a (id int);\n',
  '20260201000000_b/migration.sql': 'ALTER TABLE a ADD COLUMN b int;\n',
}

test('the migrations of the tag, unchanged and followed by a newer one, pass', () => {
  const root = repository(released)
  write(root, { '20260301000000_c/migration.sql': 'ALTER TABLE a ADD COLUMN c int;\n' })
  assert.deepEqual(checkReleasedMigrations(root), { tag: 'v1.0.0', released: 3, problems: [] })
})

test('a changed, a removed and an added file of a released migration are refused', () => {
  const root = repository(released)
  write(root, {
    '20260101000000_init/migration.sql': 'CREATE TABLE a (id bigint);\n',
    '20260201000000_b/extra.sql': 'SELECT 1;\n',
  })
  rmSync(join(root, MIGRATIONS, '20260201000000_b/migration.sql'))
  assert.deepEqual(checkReleasedMigrations(root).problems, [
    '20260101000000_init/migration.sql: changed after the release applied it (sha256 differs from the tag)',
    '20260201000000_b/migration.sql: removed, but the release applied it',
    '20260201000000_b/extra.sql: added to a migration the release applied',
  ])
})

test('a new migration that sorts before the newest released one is refused', () => {
  const root = repository(released)
  write(root, { '20260115000000_late/migration.sql': 'SELECT 1;\n' })
  assert.deepEqual(checkReleasedMigrations(root).problems, [
    '20260115000000_late: a new migration sorts before the newest released one (20260201000000_b); give it a later timestamp',
  ])
})

test('the highest release tag in the history of HEAD is the one checked', () => {
  const root = repository(released, ['v1.9.0', 'v1.10.0', 'archive/research', 'v2.0.0-rc'])
  assert.equal(latestReleaseTag(root), 'v1.10.0')
})

test('without a release tag the guard fails instead of passing', () => {
  const root = repository(released, [])
  assert.throws(() => latestReleaseTag(root), /no release tag vX\.Y\.Z in the history of HEAD/)
})

test('dot files are not migration files, in the tag or in the tree', () => {
  const root = repository({ ...released, '20260201000000_b/.gitkeep': '' })
  write(root, { '20260101000000_init/.DS_Store': 'x' })
  assert.deepEqual(checkReleasedMigrations(root).problems, [])
})

test('a new file next to the migrations, outside any migration, is not refused', () => {
  assert.deepEqual(
    problems(
      new Map([['a/migration.sql', '1']]),
      new Map([
        ['a/migration.sql', '1'],
        ['README.md', '2'],
      ]),
    ),
    [],
  )
})

test('the script exits non-zero and names the file, or says what it checked', () => {
  // The script checks the repository it lies in: a copy of it lies in the test repository.
  const root = repository(released)
  const copy = join(root, 'infra/app/released-migrations.mjs')
  mkdirSync(dirname(copy), { recursive: true })
  copyFileSync(script, copy)
  const clean = spawnSync(process.execPath, [copy], { encoding: 'utf8' })
  assert.equal(clean.status, 0, clean.stderr)
  assert.equal(clean.stdout, '3 files of the migrations of v1.0.0 are unchanged\n')

  write(root, { '20260201000000_b/migration.sql': 'ALTER TABLE a ADD COLUMN b bigint;\n' })
  const broken = spawnSync(process.execPath, [copy], { encoding: 'utf8' })
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /The migrations of v1\.0\.0 are applied to the production database/)
  assert.match(broken.stderr, /20260201000000_b\/migration\.sql: changed after the release/)
})
