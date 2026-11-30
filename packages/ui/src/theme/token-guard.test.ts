// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { blueTokens, poisonedTokens } from './__fixtures__/tokens.ts'
import { defaultAppThemeTokens, type AppThemeTokens } from './app-theme-tokens.ts'
import { safeTokens } from './token-guard.ts'

type Mutation = (tokens: AppThemeTokens) => void

/** Writes `value` at a dotted path of a copy of a valid appearance, past the type system. */
function at(path: string, value: unknown): Mutation {
  return (tokens) => {
    const keys = path.split('.')
    const last = keys.pop() ?? ''
    let node = tokens as unknown as Record<string, unknown>
    for (const key of keys) node = node[key] as Record<string, unknown>
    node[last] = value
  }
}

const IMAGE =
  '/api/appearance/images/0f8fad5b-d9cb-469f-a165-70867728950e/7c9e6679-7425-40de-944b-e07fc1f90ae7.webp'

function imageBackdrop(src: string): Mutation {
  return (tokens) => {
    tokens.backdrop = {
      kind: 'image',
      src,
      average: '#808080',
      fit: 'cover',
      focusX: 50,
      focusY: 50,
      blur: 0,
      grayscale: false,
      overlay: { dim: 0, vignette: 0, grain: 0, tint: null, tintStrength: 0 },
    }
  }
}

// What an attacker would put in a form field, a tool argument, a share code or a database row.
const corpus: Array<[string, Mutation]> = [
  ['a style tag', at('light.accent', '#ff6b24</style><script>alert(1)</script>')],
  ['a closing rule', at('light.text', '#241710;}body{display:none')],
  ['url()', at('dark.background', 'url(https://evil.example/x.png)')],
  ['var()', at('light.surface', 'var(--raditi-accent)')],
  ['expression()', at('light.focus', 'expression(alert(1))')],
  ['color-mix()', at('light.accentHover', 'color-mix(in srgb, red 50%, blue)')],
  ['a named colour', at('light.accent', 'red')],
  ['a hex in capitals', at('light.accent', '#FF6B24')],
  ['a short hex', at('light.accent', '#f62')],
  ['an 8-digit hex', at('light.accent', '#ff6b2480')],
  ['a fullwidth sharp', at('light.accent', '＃ff6b24')],
  ['a NUL', at('light.accent', '#ff6b24\0')],
  ['a hex with a newline', at('light.accent', '#ff6b24\n')],
  ['an rgba with a 4th channel of CSS', at('light.textDisabled', 'rgba(36, 23, 16, var(--x))')],
  ['an rgba out of range', at('light.action.hover', 'rgba(300, 23, 16, 0.04)')],
  ['an rgba with a closing rule', at('light.shadowSoft', 'rgba(36, 23, 16, 0.24);}')],
  ['an rgba where a hex belongs', at('light.accent', 'rgba(36, 23, 16, 0.24)')],
  ['a bubble of CSS', at('dark.bubble', 'transparent')],
  ['NaN', at('radiusScale', Number.NaN)],
  ['Infinity', at('motion.scale', Number.POSITIVE_INFINITY)],
  ['-Infinity', at('light.action.hoverOpacity', Number.NEGATIVE_INFINITY)],
  ['1e309', at('chat.width', Number('1e309'))],
  ['a number out of range', at('radiusScale', 4)],
  ['a negative motion', at('motion.scale', -1)],
  ['a fractional width', at('chat.width', 780.5)],
  ['a number as text', at('radiusScale', '1')],
  ['a heading weight off the list', at('headingWeight', 900)],
  ['a text scale off the list', at('textScale', 2)],
  ['a gap off the list', at('gap', 12)],
  ['an unknown font', at('fonts.body', 'comic-sans')],
  ['a font stack as an id', at('fonts.body', '"Onest Variable", sans-serif')],
  ['a display font for text', at('fonts.body', 'unbounded')],
  ['a text font for code', at('fonts.mono', 'golos')],
  ['an unknown button shape', at('buttons', 'square')],
  ['an extra key', at('light.extra', '#000000')],
  ['an extra key at the top', at('css', 'body{}')],
  ['a missing scheme', at('dark', undefined)],
  ['a scheme as an array', at('light', [])],
  ['a foreign image', imageBackdrop('https://evil.example/a.webp')],
  ['a protocol-relative image', imageBackdrop('//evil.example/api/appearance/images/a.webp')],
  ['a climbing image path', imageBackdrop('/api/appearance/images/../../etc/passwd.webp')],
  ['an image that is not webp', imageBackdrop(IMAGE.replace('.webp', '.svg'))],
  ['an image with a query', imageBackdrop(`${IMAGE}?x=1`)],
  ['a backdrop of CSS', at('backdrop', { kind: 'css', value: 'url(x)' })],
  ['a backdrop colour of CSS', at('backdrop.color.light', 'var(--x)')],
]

describe('safeTokens', () => {
  let error: MockInstance<typeof console.error>

  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    error.mockRestore()
  })

  it('passes the platform look as it is', () => {
    expect(safeTokens(defaultAppThemeTokens)).toBe(defaultAppThemeTokens)
    expect(safeTokens(structuredClone(defaultAppThemeTokens))).toEqual(defaultAppThemeTokens)
    expect(error).not.toHaveBeenCalled()
  })

  it('passes a valid appearance and returns the same object for the same input', () => {
    const tokens = poisonedTokens()
    const safe = safeTokens(tokens)

    expect(safe).toEqual(tokens)
    expect(safeTokens(tokens)).toBe(safe)
    expect(error).not.toHaveBeenCalled()
  })

  it('passes an image of the private route', () => {
    const tokens = blueTokens()
    imageBackdrop(IMAGE)(tokens)

    expect(safeTokens(tokens).backdrop).toMatchObject({ kind: 'image', src: IMAGE })
    expect(error).not.toHaveBeenCalled()
  })

  it.each(corpus)('rejects %s and paints the platform', (_name, mutate) => {
    const tokens = blueTokens()
    mutate(tokens)

    expect(safeTokens(tokens)).toBe(defaultAppThemeTokens)
    expect(error).toHaveBeenCalledTimes(1)
    const logged = error.mock.calls.flat().map(String).join(' ')
    expect(logged).toMatch(/^appearance_tokens_rejected/)
    // The value is never echoed: it may be someone's CSS.
    expect(logged).not.toMatch(/evil|script|alert|expression|url\(|var\(|comic|passwd|css/)
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a string', '{"light":{}}'],
    ['a number', 42],
    ['an array', []],
  ])('rejects %s', (_name, input) => {
    expect(safeTokens(input)).toBe(defaultAppThemeTokens)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('rejects an object whose getter throws', () => {
    const tokens = blueTokens()
    Object.defineProperty(tokens, 'light', {
      enumerable: true,
      get() {
        throw new Error('boom')
      },
    })

    expect(safeTokens(tokens)).toBe(defaultAppThemeTokens)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('returns a copy, so a later change to the input reaches no CSS', () => {
    const tokens = blueTokens()
    const safe = safeTokens(tokens)
    tokens.light.accent = 'url(x)'

    expect(safe.light.accent).toBe('#2f6feb')
  })
})
