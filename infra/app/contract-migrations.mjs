#!/usr/bin/env node
// The guard of contract migrations (contract-migrations.txt). The deploy stops web, core and llm
// only for a migration of that list (infra/server/migrations.sh), so a migration newer than the
// latest release that narrows the schema is named there, or says why the release before it still
// runs on it. And when such a migration fails, the deploy marks it rolled back and starts the
// previous release again, which is right only if the failure changed nothing: its checks stand
// before BEGIN (DO blocks), and everything else is one transaction. Read-only: git and the tree.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MIGRATIONS, latestReleaseTag, releasedFiles } from './released-migrations.mjs'

export const LIST = 'infra/app/contract-migrations.txt'

const NAME = /^\d{14}_[a-z0-9_]+$/
// What the Prisma Client of the release before may still select or write: a dropped or renamed
// column, table or type, a column of another type, a column that refuses NULL — made so, or new
// without a default, or with its default dropped (the release before does not name it in INSERT).
const NARROWING = new RegExp(
  [
    String.raw`\bDROP\s+(?:COLUMN|TABLE|TYPE)\b`,
    String.raw`\bRENAME\b`,
    String.raw`\bALTER\s+COLUMN\s+"?\w+"?\s+(?:SET\s+DATA\s+)?TYPE\b`,
    String.raw`\bSET\s+NOT\s+NULL\b`,
    String.raw`\bADD\s+COLUMN\b[^,;]*\bNOT\s+NULL\b(?![^,;]*\bDEFAULT\b)`,
    String.raw`\bDROP\s+DEFAULT\b`,
  ].join('|'),
  'i',
)
// What a check before BEGIN may not do: change anything outside the transaction after it.
const CHANGES =
  /\b(?:ALTER|DROP|CREATE|INSERT|UPDATE|DELETE|TRUNCATE|EXECUTE|PERFORM|GRANT|REVOKE)\b/i
const EXEMPT = /^--\s*not a contract migration:\s*\S/m

const withoutComments = (sql) => sql.replaceAll(/--[^\n]*/g, '')

/**
 * The names of the list: one a line, `#` comments and blank lines aside. Not trimmed: the deploy
 * reads only a line that is a name and nothing else (infra/server/migrations.sh), so a space or a
 * carriage return is a problem here, not a name the deploy would skip.
 */
export function parseList(text) {
  return text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#'))
}

/** Whether a migration changes what the release before it may read or write. */
export const narrows = (sql) => NARROWING.test(withoutComments(sql))

/** Why a migration of the list could change something when it fails; null when it cannot. */
export function shapeProblem(sql) {
  let rest = withoutComments(sql).trim()
  // The checks: DO blocks, each its own statement, raised before anything changes.
  while (rest.startsWith('DO $$')) {
    const end = rest.indexOf('$$;', 'DO $$'.length)
    if (end < 0) return 'a DO block before BEGIN does not end with $$;'
    if (CHANGES.test(rest.slice(0, end)))
      return 'a DO block before BEGIN only checks: it changes nothing'
    rest = rest.slice(end + '$$;'.length).trim()
  }
  if (!rest.startsWith('BEGIN;')) return 'only DO blocks stand before BEGIN;'
  if (!rest.endsWith('COMMIT;')) return 'nothing follows COMMIT;'
  const inside = rest.slice('BEGIN;'.length, -'COMMIT;'.length)
  if (/^\s*(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|END)\s*;/im.test(inside))
    return 'one transaction: no other BEGIN, COMMIT or ROLLBACK between them'
  return null
}

/**
 * What breaks the rule; empty when nothing does.
 * @param {string[]} list the names of the list
 * @param {Map<string, string>} migrations name → migration.sql of the working tree
 * @param {string} newest the newest migration of the latest release
 */
export function problems(list, migrations, newest) {
  const found = []
  const listed = new Set()
  for (const name of list) {
    if (!NAME.test(name)) found.push(`${LIST}: "${name}" is not a migration name`)
    else if (listed.has(name)) found.push(`${LIST}: ${name} is named twice`)
    else if (!migrations.has(name)) found.push(`${LIST}: there is no migration ${name}`)
    else {
      const problem = shapeProblem(migrations.get(name))
      if (problem)
        found.push(`${name}: a contract migration fails with nothing changed: ${problem}`)
    }
    listed.add(name)
  }
  for (const [name, sql] of migrations) {
    if (name <= newest || listed.has(name) || !narrows(sql) || EXEMPT.test(sql)) continue
    found.push(
      `${name} narrows the schema: name it in ${LIST}, or say why the release before it runs on it (-- not a contract migration: <why>)`,
    )
  }
  return found
}

/** Name → migration.sql of every migration directory of the working tree. */
export function migrationsOf(root) {
  const base = join(root, MIGRATIONS)
  const migrations = new Map()
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (entry.isDirectory() && NAME.test(entry.name))
      migrations.set(entry.name, readFileSync(join(base, entry.name, 'migration.sql'), 'utf8'))
  }
  return migrations
}

/** The rule over the working tree, against the newest migration of the latest release tag. */
export function checkContractMigrations(root) {
  const tag = latestReleaseTag(root)
  const newest = [...releasedFiles(root, tag).keys()]
    .filter((path) => path.includes('/'))
    .map((path) => path.split('/')[0])
    .reduce((max, name) => (name > max ? name : max), '')
  const list = parseList(readFileSync(join(root, LIST), 'utf8'))
  return { tag, list, problems: problems(list, migrationsOf(root), newest) }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const { tag, list, problems: found } = checkContractMigrations(root)
  if (found.length > 0) {
    for (const problem of found) console.error(problem)
    process.exit(1)
  }
  console.log(
    `${list.length} contract migrations keep their shape; the migrations after ${tag} are named`,
  )
}
