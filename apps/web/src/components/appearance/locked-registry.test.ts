import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// The registry of the locked surfaces (plan 109, §E.4, И4, §J Оф34): what asks for a confirmation
// or takes money keeps the platform's look under any appearance; the pages of billing and the
// consents of the settings follow the look. Each file below wraps its
// surface in `LockedSurface`, gives the root slot of its dialogs `lockedSlotProps`, or writes the
// attribute itself. A dialog renders in a portal outside the surface that opens it, so every
// `Dialog`, `Menu` and `Popover` of a locked file carries the attribute too.

const components = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string) => readFileSync(join(components, path), 'utf8')

const MARKER = /\bLockedSurface\b|\blockedSlotProps\b|\bLOCKED_ATTRIBUTE\b|data-appearance-locked/

/** The locked wrappers of billing: a dialog built on one is locked through it. */
const WRAPPERS = {
  ConfirmDialog: 'billing/confirm-dialog.tsx',
  PaymentDialog: 'billing/payment-dialog.tsx',
} as const

const REGISTRY = [
  'chat/feed-list.tsx',
  'chat/feed-repo.tsx',
  'chat/feed-repo-merge.tsx',
  'chat/feed-repo-ci.tsx',
  'chat/feed-vk.tsx',
  'chat/feed-schedule.tsx',
  'projects/repo-press.tsx',
  'projects/repo-deploy.tsx',
  'billing/checkout-dialog.tsx',
  'billing/payment-dialog.tsx',
  'billing/plan-change-dialog.tsx',
  'billing/plans-dialog.tsx',
  'billing/pack-dialog.tsx',
  'billing/auto-renewal-dialog.tsx',
  'billing/past-due-dialog.tsx',
  'billing/confirm-dialog.tsx',
  'billing/payment-method-section.tsx',
  'public/cookie-banner.tsx',
] as const

/** The pages that follow the look since 01.12.2026 (plan 109, §J, Оф34): no surface of them is locked. */
const FOLLOWING = [
  'billing/billing-view.tsx',
  'billing/plans-view.tsx',
  'billing/usage-view.tsx',
  'billing/usage-activity.tsx',
  'account/settings-panel.tsx',
] as const

/** Locked surfaces of the later stages of plan 109: held to the same rule once they exist. */
const LATER = [
  'chat/feed-appearance.tsx',
  'appearance/draft-bar.tsx',
  'appearance/safe-mode-banner.tsx',
  'appearance/reset-button.tsx',
  'appearance/backdrop/backdrop-pause-button.tsx',
] as const

/** The opening tags of a component in the source, braces and arrows inside them included. */
function openingTags(source: string, name: string): string[] {
  const tags: string[] = []
  for (const match of source.matchAll(new RegExp(`<${name}\\b`, 'g'))) {
    let depth = 0
    let index = match.index + name.length + 1
    for (; index < source.length; index++) {
      const character = source[index]
      if (character === '{') depth++
      else if (character === '}') depth--
      else if (character === '>' && depth === 0) break
    }
    tags.push(source.slice(match.index, index + 1))
  }
  return tags
}

function lockedThroughWrapper(source: string): boolean {
  return Object.entries(WRAPPERS).some(
    ([name, file]) =>
      new RegExp(
        `import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\./${file.split('/')[1]!.replace('.tsx', '')}'`,
      ).test(source) && source.includes(`<${name}`),
  )
}

function expectLocked(path: string) {
  const source = read(path)
  expect(MARKER.test(source) || lockedThroughWrapper(source), `${path} is not locked`).toBe(true)
  for (const portal of ['Dialog', 'Menu', 'Popover']) {
    for (const tag of openingTags(source, portal)) {
      expect(tag, `${path}: a ${portal} without lockedSlotProps`).toMatch(/lockedSlotProps/)
    }
  }
}

describe('locked surfaces registry', () => {
  it.each(REGISTRY)('%s keeps the platform look', (path) => expectLocked(path))

  it.each(LATER)('%s keeps the platform look once it exists', (path) => {
    if (!existsSync(join(components, path))) return
    expectLocked(path)
  })

  it('locks the wrappers themselves', () => {
    for (const file of Object.values(WRAPPERS)) {
      const tags = openingTags(read(file), 'Dialog')
      expect(tags.length).toBeGreaterThan(0)
      for (const tag of tags) expect(tag).toMatch(/\.\.\.lockedSlotProps/)
    }
  })

  it('locks the confirmation and the credits cards of the feed', () => {
    const source = read('chat/feed-list.tsx')
    // The answer that waits for a confirmation, and the question about credits.
    expect(source).toMatch(/<AgentMessage[^>]*locked=\{approval\}/)
    const ceiling = source.slice(source.indexOf("row.kind === 'ceiling'"))
    expect(openingTags(ceiling, 'Card')[0]).toMatch(/\blocked\b/)
  })

  it('puts the attribute on the cookie banner itself', () => {
    const [banner] = openingTags(read('public/cookie-banner.tsx'), 'div')
    expect(banner).toMatch(/className=\{styles\.banner\}/)
    expect(banner).toMatch(/data-appearance-locked=""/)
  })

  it.each(FOLLOWING)('%s follows the look of the account', (path) => {
    expect(read(path)).not.toMatch(/\bLockedSurface\b|data-appearance-locked/)
  })
})

/** Every component source under `components/`, tests left out. */
function sources(dir = components): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !name.includes('.test.') ? [path] : []
  })
}

describe('cabinet chrome reads theme roles', () => {
  it('reads no colour of the brand constants through --raditi-*', () => {
    // The motion tokens and the pill radius are not colours; the Raditi sign lives in @repo/ui.
    const colour = /var\(--raditi-(?!motion-|ease-|radius-)[a-z0-9-]+\)/g
    const found = sources().flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(colour)].map((match) => `${path}: ${match[0]}`),
    )
    expect(found).toEqual([])
  })

  it('takes the code font from the appearance', () => {
    const undefinedVariables = /var\(--(?:raditi-)?font-mono\b/g
    const found = sources().flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(undefinedVariables)].map(() => path),
    )
    expect(found).toEqual([])
  })
})
