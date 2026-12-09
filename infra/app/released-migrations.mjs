#!/usr/bin/env node
// The guard of applied migrations: every release tag vX.Y.Z is deployed, and the deploy applies
// its migrations to the production database (`docker compose run --rm migrate`). So the migrations
// of the latest release tag in the history of HEAD stay as the tag has them: each file byte for byte
// (sha256), none removed, none added to a released migration's directory. A new migration sorts
// after the newest released one, or Prisma would apply it out of order on the production database
// and refuse it in development. Read-only: git and the working tree.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MIGRATIONS = 'packages/db/prisma/migrations'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
// Dot files (.DS_Store the system leaves, a .gitkeep) are not read by Prisma: both sides skip them.
const hidden = (path) => path.split('/').some((part) => part.startsWith('.'))
// git from PATH: the guard runs in CI and by hand, where git is wherever the system put it.
const git = (root, args, input) =>
  execFileSync('git', args, { cwd: root, input, maxBuffer: 1 << 30, stdio: 'pipe' }) // NOSONAR: a developer tool, never run by a service

/** The highest release tag vX.Y.Z that HEAD contains. */
export function latestReleaseTag(root) {
  const tags = git(root, ['tag', '--merged', 'HEAD', '--list', 'v*', '--sort=-v:refname'])
    .toString()
    .split('\n')
    // As deploy.yml checks a tag: no leading zeros.
    .filter((tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag))
  if (tags.length === 0)
    throw new Error('no release tag vX.Y.Z in the history of HEAD: fetch the tags and the history')
  return tags[0]
}

/** Path (relative to the migrations directory) → sha256 of every migration file of the tag. */
export function releasedFiles(root, tag) {
  const entries = git(root, ['ls-tree', '-r', '-z', tag, '--', `${MIGRATIONS}/`])
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split('\t')
      return { object: meta.split(' ')[2], path: path.slice(MIGRATIONS.length + 1) }
    })
    .filter(({ path }) => !hidden(path))
  // One `git cat-file --batch` for all files: a header `<object> blob <size>`, the bytes, a newline.
  const out = git(root, ['cat-file', '--batch'], entries.map((e) => e.object).join('\n') + '\n')
  const files = new Map()
  let at = 0
  for (const { path } of entries) {
    const header = out.subarray(at, out.indexOf(10, at)).toString()
    const size = Number(header.split(' ')[2])
    const start = at + header.length + 1
    files.set(path, sha256(out.subarray(start, start + size)))
    at = start + size + 1
  }
  return files
}

/** Path → sha256 of every file in the migrations directory of the working tree. */
export function currentFiles(root) {
  const base = join(root, MIGRATIONS)
  const files = new Map()
  for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const full = join(entry.parentPath, entry.name)
    const path = full.slice(base.length + 1).replaceAll('\\', '/')
    if (!hidden(path)) files.set(path, sha256(readFileSync(full)))
  }
  return files
}

/** What breaks the released migrations; empty when nothing does. */
export function problems(released, current) {
  const found = []
  const releasedDirectories = new Set(
    [...released.keys()].filter((path) => path.includes('/')).map((path) => path.split('/')[0]),
  )
  // Timestamped names: the greatest string is the newest migration.
  const newest = [...releasedDirectories].reduce((max, name) => (name > max ? name : max), '')
  for (const [path, hash] of released) {
    if (!current.has(path)) found.push(`${path}: removed, but the release applied it`)
    else if (current.get(path) !== hash)
      found.push(`${path}: changed after the release applied it (sha256 differs from the tag)`)
  }
  const reported = new Set()
  for (const path of current.keys()) {
    if (released.has(path) || !path.includes('/')) continue
    const directory = path.split('/')[0]
    if (releasedDirectories.has(directory))
      found.push(`${path}: added to a migration the release applied`)
    else if (directory < newest && !reported.has(directory)) {
      reported.add(directory)
      found.push(
        `${directory}: a new migration sorts before the newest released one (${newest}); ` +
          'give it a later timestamp',
      )
    }
  }
  return found
}

/** Checks the working tree at root against its latest release tag. */
export function checkReleasedMigrations(root) {
  const tag = latestReleaseTag(root)
  const released = releasedFiles(root, tag)
  return { tag, released: released.size, problems: problems(released, currentFiles(root)) }
}

if (import.meta.main) {
  // The repository this script lies in: it takes no input.
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const { tag, released, problems: found } = checkReleasedMigrations(root)
  if (found.length > 0) {
    console.error(`The migrations of ${tag} are applied to the production database:`)
    for (const problem of found) console.error(`  ${problem}`)
    console.error('Do not edit an applied migration: write the next one (CLAUDE.md).')
    process.exit(1)
  }
  console.log(`${released} files of the migrations of ${tag} are unchanged`)
}
