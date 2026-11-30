// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { declarationsOf, serverStylesheet, type Declaration } from './__fixtures__/stylesheet.ts'
import { createAppTheme } from './create-app-theme.ts'
import { FONT_STACKS } from './font-stacks.ts'
import { themePreferences } from './theme-preference.ts'

// Plan 109, И8: a cabinet without an appearance looks as it did before plan 109. The fixtures were
// written from the theme of the commit before 109.2 changed it: every declaration MUI and
// CssBaseline put on the server-rendered page, `--raditi-*` and `--mui-*` included.

function baselineOf(preference: string): Declaration[] {
  const file = join(import.meta.dirname, '__fixtures__', `baseline-${preference}.json`)
  return JSON.parse(readFileSync(file, 'utf8')) as Declaration[]
}

/**
 * `var(--look-font-x, <stack>)` → `<stack>`: CssBaseline declares `--look-font-x` as that very
 * stack, so the two compute the same. A separate test holds the declared values.
 */
function withoutLookFonts(value: string): string {
  const opening = /var\(--look-font-(?:body|heading|mono),/
  let rest = value
  let match = opening.exec(rest)
  while (match) {
    let depth = 1
    let end = match.index + match[0].length
    while (end < rest.length && depth > 0) {
      if (rest[end] === '(') depth += 1
      if (rest[end] === ')') depth -= 1
      end += 1
    }
    rest = `${rest.slice(0, match.index)}${rest.slice(match.index + match[0].length, end - 1).trim()}${rest.slice(end)}`
    match = opening.exec(rest)
  }
  return rest
}

/** Hex letters are case-blind in CSS; Emotion keeps or drops the space after a comma at will. */
function normalized(value: string): string {
  return withoutLookFonts(value)
    .replace(/#[0-9a-fA-F]{3,8}\b/g, (hex) => hex.toLowerCase())
    .replace(/,\s+/g, ',')
}

function indexOf(declarations: Declaration[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>()
  for (const [context, property, value] of declarations) {
    const key = `${context} ‖ ${property}`
    const values = index.get(key) ?? new Set<string>()
    values.add(normalized(value))
    index.set(key, values)
  }
  return index
}

describe.each(themePreferences)('the stylesheet without an appearance, %s', (preference) => {
  const baseline = baselineOf(preference)
  const now = declarationsOf(serverStylesheet(createAppTheme(preference)))
  const nowIndex = indexOf(now)
  const baselineKeys = new Set(indexOf(baseline).keys())

  it('keeps every declaration of the baseline with the same value', () => {
    expect(baseline.length).toBeGreaterThan(200)
    const changed = baseline
      .filter(([context, property, value]) => {
        const values = nowIndex.get(`${context} ‖ ${property}`)
        return !values?.has(normalized(value))
      })
      .map(([context, property, value]) => ({
        context,
        property,
        before: value,
        after: [...(nowIndex.get(`${context} ‖ ${property}`) ?? [])],
      }))

    expect(changed).toEqual([])
  })

  it('adds only the brand palette and the --look-* variables', () => {
    const added = now
      .filter(([context, property]) => !baselineKeys.has(`${context} ‖ ${property}`))
      .map(([context, property]) => `${context} ‖ ${property}`)

    expect(added.length).toBeGreaterThan(0)
    for (const declaration of added) {
      expect(declaration).toMatch(/ ‖ --(?:mui-palette-brand-|look-)[A-Za-z-]+$/)
    }
    // No rule of an element or of a size: the html font size stays the browser's.
    expect(added.some((declaration) => declaration.includes('font-size'))).toBe(false)
  })

  it('declares the platform stacks in --look-font-* exactly as the fonts were written before', () => {
    const before = (property: string) =>
      baseline.find(([context, name]) => context === 'body' && name === property)?.[2]
    const declared = (property: string) =>
      now.find(([context, name]) => context === ':root' && name === property)?.[2]
    const font = (name: string) =>
      baseline.find(([context, property]) => context === ':root' && property === name)?.[2]

    expect(normalized(declared('--look-font-body') ?? '')).toBe(
      normalized(before('font-family') ?? '-'),
    )
    // `--mui-font-h1` is a `font` shorthand: weight, size/line height, then the family.
    expect(normalized(`600 3rem/1.05 ${declared('--look-font-heading')}`)).toBe(
      normalized(font('--mui-font-h1') ?? '-'),
    )
    // The platform's code font is declared `initial`: the overline falls back to its own stack,
    // and the code text of the cabinet to the browser's monospace, as both did before.
    expect(declared('--look-font-mono')).toBe('initial')
    expect(normalized(`500 0.75rem/1.6 ${FONT_STACKS['jetbrains-mono']}`)).toBe(
      normalized(font('--mui-font-overline') ?? '-'),
    )
  })
})
