// The reach codemod of plan 109 (docs/plan/109-appearance.md, §A.10, stage 109.4): rewrites the
// literal sizes of the cabinet so that an appearance reaches them, with no visual change at the
// platform's look — `fontSize: 17` → `'1.0625rem'`, `borderRadius: '14px'` → `radius(14)`,
// `'opacity 120ms ease'` → `` `opacity ${motionMs(120)} ease` ``. Kept literals carry
// `// appearance: fixed`; the landing, the public pages and the content sheets are left alone.
//
//   pnpm --filter web exec node scripts/codemods/appearance-reach.ts [--check]
//
// Then `pnpm --filter web exec prettier --write <files>` and `eslint --fix` sort the imports.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  applyEdits,
  scanReach,
  withLookImport,
} from '../../src/components/appearance/reach-scan.ts'

const src = fileURLToPath(new URL('../../src/', import.meta.url))
const check = process.argv.includes('--check')

function* walk(directory: string): Generator<string> {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) yield* walk(path)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts'))
      yield path
  }
}

const changed: string[] = []
let left = 0
for (const root of ['components', 'app']) {
  for (const file of walk(join(src, root))) {
    const path = relative(src, file).split('\\').join('/')
    const text = readFileSync(file, 'utf8')
    const scan = scanReach(text, path)
    if (scan.edits.length === 0) continue
    left += scan.edits.length
    if (check) {
      console.log(`${path}: ${scan.edits.length}`)
      continue
    }
    writeFileSync(file, withLookImport(applyEdits(text, scan.edits), scan.helpers))
    changed.push(join('src', path))
  }
}

if (check) {
  console.log(`${left} literals to rewrite`)
  process.exitCode = left === 0 ? 0 : 1
} else {
  console.log(changed.join('\n'))
}
