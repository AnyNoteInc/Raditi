import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  LIST,
  migrationsOf,
  narrows,
  parseList,
  problems,
  shapeProblem,
} from './contract-migrations.mjs'
import { MIGRATIONS } from './released-migrations.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'raditi-contract-migrations-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const CHECK = `DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tasks" WHERE "billed_rub" IS NOT NULL) THEN
    RAISE EXCEPTION 'tasks.billed_rub holds charges';
  END IF;
END
$$;
`
const CONTRACT = `-- Narrows the schema.
${CHECK}
BEGIN;
-- The column and its type.
ALTER TABLE "tasks" DROP COLUMN "billed_rub";
COMMIT;
`

test('the list of the repository names migrations that fail with nothing changed', () => {
  const list = parseList(readFileSync(join(root, LIST), 'utf8'))
  assert.ok(list.includes('20261206100000_drop_unused_columns'))
  // Past every migration: the rule for the new ones needs the tags, the CLI checks it
  assert.deepEqual(problems(list, migrationsOf(root), '99999999999999'), [])
})

test('check-migrations runs this guard after the guard of released migrations', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(
    pkg.scripts['check-migrations'],
    'node infra/app/released-migrations.mjs && node infra/app/contract-migrations.mjs',
  )
})

test('a migration narrows the schema when the release before may still read what it changes', () => {
  for (const sql of [
    'ALTER TABLE "a" DROP COLUMN "b";',
    'DROP TABLE "a";',
    'DROP TYPE "Kind";',
    'ALTER TABLE "a" RENAME COLUMN "b" TO "c";',
    "ALTER TYPE \"Kind\" RENAME VALUE 'x' TO 'y';",
    'ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE BIGINT;',
    'ALTER TABLE a ALTER COLUMN b TYPE text;',
    'ALTER TABLE "a" ALTER COLUMN "b" SET NOT NULL;',
    'ALTER TABLE "a" ADD COLUMN "plan" VARCHAR(32) NOT NULL;',
    'ALTER TABLE "a" ADD COLUMN "c" INTEGER DEFAULT 0, ADD COLUMN "d" UUID NOT NULL;',
    'ALTER TABLE "a" ALTER COLUMN "b" DROP DEFAULT;',
  ])
    assert.ok(narrows(sql), sql)
  for (const sql of [
    'ALTER TABLE "a" ADD COLUMN "b" INTEGER;',
    'CREATE INDEX "a_b" ON "a" ("b");',
    'DROP INDEX "a_b";',
    'ALTER TABLE "a" ALTER COLUMN "b" DROP NOT NULL;',
    'ALTER TABLE "a" ADD COLUMN "b" BOOLEAN NOT NULL DEFAULT false;',
    'ALTER TABLE "a" ADD COLUMN "b" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, ADD COLUMN "c" TEXT;',
    '-- the column will be dropped (DROP COLUMN) in the next release\nSELECT 1;',
  ])
    assert.ok(!narrows(sql), sql)
})

test('a contract migration keeps its checks before BEGIN and the rest in one transaction', () => {
  assert.equal(shapeProblem(CONTRACT), null)
  assert.equal(shapeProblem('BEGIN;\nALTER TABLE "a" DROP COLUMN "b";\nCOMMIT;\n'), null)
  assert.equal(shapeProblem(`${CHECK}${CHECK}BEGIN;\nDROP TABLE "a";\nCOMMIT;`), null)
  assert.match(shapeProblem('ALTER TABLE "a" DROP COLUMN "b";\n'), /before BEGIN/)
  assert.match(shapeProblem('DROP TABLE "x";\nBEGIN;\nDROP TABLE "a";\nCOMMIT;'), /before BEGIN/)
  assert.match(shapeProblem('BEGIN;\nDROP TABLE "a";\nCOMMIT;\nDROP TABLE "b";'), /follows COMMIT/)
  assert.match(
    shapeProblem('BEGIN;\nDROP TABLE "a";\nCOMMIT;\nBEGIN;\nDROP TABLE "b";\nCOMMIT;'),
    /one transaction/,
  )
  assert.match(shapeProblem("DO $$ BEGIN RAISE EXCEPTION 'x'; END $$\nBEGIN;"), /DO block/)
  // A check that changes something would commit it before the transaction
  assert.match(
    shapeProblem(
      'DO $$\nBEGIN\n  UPDATE "a" SET "b" = NULL;\nEND\n$$;\nBEGIN;\nDROP TABLE "a";\nCOMMIT;',
    ),
    /only checks/,
  )
})

test('a new narrowing migration is named in the list or says why it is not a contract', () => {
  const migrations = new Map([
    ['20260101000000_old_drop', 'ALTER TABLE "a" DROP COLUMN "b";'],
    ['20260201000000_add', 'ALTER TABLE "a" ADD COLUMN "c" INTEGER;'],
    ['20260301000000_drop', 'ALTER TABLE "a" DROP COLUMN "c";'],
    [
      '20260401000000_drop_unread',
      '-- not a contract migration: the release before stopped reading the table\nDROP TABLE "x";',
    ],
  ])
  // The released ones are not judged again
  const found = problems([], migrations, '20260101000000_old_drop')
  assert.equal(found.length, 1)
  assert.match(found[0], /^20260301000000_drop narrows the schema: name it in /)
  assert.deepEqual(problems(['20260301000000_drop'], migrations, '20260101000000_old_drop'), [
    '20260301000000_drop: a contract migration fails with nothing changed: only DO blocks stand before BEGIN;',
  ])
  migrations.set('20260301000000_drop', CONTRACT)
  assert.deepEqual(problems(['20260301000000_drop'], migrations, '20260101000000_old_drop'), [])
})

test('the list names migrations, each once, each of the tree', () => {
  const migrations = new Map([['20260301000000_drop', CONTRACT]])
  assert.deepEqual(
    problems(
      ['drop', '20260301000000_drop', '20260301000000_drop', '20260302000000_gone'],
      migrations,
      '',
    ),
    [
      `${LIST}: "drop" is not a migration name`,
      `${LIST}: 20260301000000_drop is named twice`,
      `${LIST}: there is no migration 20260302000000_gone`,
    ],
  )
  assert.deepEqual(parseList('# comment\n\n20260301000000_drop\n'), ['20260301000000_drop'])
  // The deploy reads a line that is a name and nothing else: a space or CRLF is refused here
  for (const line of ['20260301000000_drop ', '20260301000000_drop\r', ' 20260301000000_drop'])
    assert.deepEqual(problems(parseList(`${line}\n`), migrations, '99999999999999'), [
      `${LIST}: "${line}" is not a migration name`,
    ])
})

test('the script exits non-zero and names the migration, or says what it checked', () => {
  // The scripts check the repository they lie in: copies of them lie in the test repository.
  const repo = join(scratch, 'repo')
  const git = (...args) =>
    execFileSync(
      'git',
      [
        ...['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'],
        ...['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false'],
        ...args,
      ],
      { cwd: repo, stdio: 'pipe' },
    )
  const write = (path, text) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  write(`${MIGRATIONS}/20260101000000_init/migration.sql`, 'CREATE TABLE "a" ("b" INTEGER);\n')
  write(LIST, '# none yet\n')
  for (const name of ['contract-migrations.mjs', 'released-migrations.mjs'])
    copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(repo, 'infra/app', name))
  git('add', '-A')
  git('commit', '-q', '-m', 'release')
  git('tag', 'v1.0.0')
  const run = () =>
    spawnSync(process.execPath, [join(repo, 'infra/app/contract-migrations.mjs')], {
      encoding: 'utf8',
    })

  write(`${MIGRATIONS}/20260201000000_drop/migration.sql`, 'ALTER TABLE "a" DROP COLUMN "b";\n')
  const unnamed = run()
  assert.equal(unnamed.status, 1)
  assert.match(unnamed.stderr, /^20260201000000_drop narrows the schema/)

  write(`${MIGRATIONS}/20260201000000_drop/migration.sql`, CONTRACT)
  write(LIST, '20260201000000_drop\n')
  const named = run()
  assert.equal(named.status, 0, named.stderr)
  assert.equal(
    named.stdout,
    '1 contract migrations keep their shape; the migrations after v1.0.0 are named\n',
  )
})
