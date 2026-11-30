import { describe, expect, it } from 'vitest'

import { appearanceInvalidMessage } from './errors.ts'
import { appearanceSpecSchema, hexInSchema, resolvedAppearanceSchema } from './schema.ts'
import { RADITI_RESOLVED } from './resolve.ts'
import { appearanceChangesSchema, appearanceSetArgumentsSchema } from './tool-arguments.ts'

// The corpus of injections (docs/plan/109-appearance.md, §0.2, И1): nothing but a hex, a finite
// number of its range and step, or an id of a list passes.
const hostile: unknown[] = [
  '</style><script>alert(1)</script>',
  '#ff6b24;}body{display:none',
  'url(https://evil.example/x.png)',
  'var(--raditi-accent)',
  'expression(alert(1))',
  'color-mix(in srgb, red 50%, blue)',
  '#ff6b24\u0000',
  '＃ff6b24',
  '#ff6b2480',
  '#fff',
  'red',
  ' #ff6b24',
  '#FF6B24',
  NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number('1e309'),
  { role: 'ground', extra: 1 },
  { role: 'var(--x)' },
  ['#ff6b24'],
  null,
]

describe('AppearanceSpec v1', () => {
  it('takes a full spec', () => {
    const spec = {
      v: 1,
      preset: 'sea',
      scheme: 'dark',
      colors: {
        accent: '#2f6feb',
        highlight: '#8ab4ff',
        neutral: '#8a8f98',
        tint: 0.45,
        contrast: 'high',
      },
      roles: { light: { surface: '#ffffff', bubble: '#eeeeee' }, dark: { text: '#ffffff' } },
      text: {
        body: 'onest',
        heading: 'playfair-display',
        mono: 'fira-code',
        headingWeight: 700,
        size: 'large',
      },
      shape: {
        corners: 'round',
        buttons: 'rounded',
        borders: 'strong',
        shadows: 'soft',
        surfaces: 'tinted',
      },
      focus: { ring: 'contrast', width: 3 },
      motion: { interface: 'calm' },
      chat: { userBubble: 'filled', agentBubble: 'card', width: 'wide', wallpaper: true },
      frame: { gap: 24 },
      background: {
        kind: 'motion',
        preset: 'aurora',
        colors: ['#000000', { role: 'accent' }, { light: '#ffffff', dark: '#111111' }],
        speed: 0.35,
        intensity: 0.6,
        scale: 1.3,
        cursor: true,
        overlay: {
          dim: 0.15,
          vignette: 0.2,
          grain: 0.02,
          tint: { role: 'accentSoft' },
          tintStrength: 0.1,
        },
      },
    }
    expect(appearanceSpecSchema.safeParse(spec).success).toBe(true)
  })

  it.each(hostile.map((value) => [value]))('refuses %j wherever a colour goes', (value) => {
    const places = [
      { v: 1, colors: { accent: value } },
      { v: 1, roles: { light: { text: value } } },
      { v: 1, background: { kind: 'solid', color: value } },
      { v: 1, background: { kind: 'gradient', type: 'linear', stops: [value, '#000000'] } },
      { v: 1, background: { kind: 'pattern', pattern: 'dots', overlay: { tint: value } } },
    ]
    for (const spec of places) expect(appearanceSpecSchema.safeParse(spec).success).toBe(false)
  })

  it.each([NaN, Number.POSITIVE_INFINITY, Number('1e309'), -0.05, 1.55, 0.33, '0.5'])(
    'refuses %s as a tint',
    (tint) => {
      expect(appearanceSpecSchema.safeParse({ v: 1, colors: { tint } }).success).toBe(false)
    },
  )

  it('refuses unknown keys at every depth, a wrong version and fonts not in the list', () => {
    for (const spec of [
      { v: 1, css: 'body{}' },
      { v: 2 },
      { v: 1, colors: { accent: '#ff6b24', image: 'x' } },
      { v: 1, background: { kind: 'solid', url: 'x' } },
      { v: 1, background: { kind: 'video' } },
      { v: 1, background: { kind: 'image', imageId: '../../etc/passwd' } },
      { v: 1, text: { body: 'comic-sans' } },
      { v: 1, text: { body: 'unbounded' } },
      { v: 1, roles: { light: { accentHover: '#000000' } } },
      { v: 1, frame: { gap: 12 } },
      { v: 1, background: { kind: 'motion', preset: 'drift', colors: ['#000000'] } },
    ])
      expect(appearanceSpecSchema.safeParse(spec).success, JSON.stringify(spec)).toBe(false)
  })

  it('keeps the largest spec the schema allows under 8 KiB (the bound is a second line)', () => {
    const pair = { light: '#000000', dark: '#ffffff' }
    const roles = Object.fromEntries(
      [
        'ground',
        'background',
        'surface',
        'text',
        'textMuted',
        'divider',
        'outline',
        'accent',
        'accentText',
        'highlight',
        'focus',
        'bubble',
      ].map((role) => [role, '#123456']),
    )
    // Every field set with its longest value.
    const largest = {
      v: 1,
      preset: 'large-text',
      scheme: 'system',
      colors: {
        accent: '#000000',
        highlight: '#000000',
        neutral: '#000000',
        tint: 1.45,
        contrast: 'standard',
      },
      roles: { light: roles, dark: roles },
      text: {
        body: 'source-serif-4',
        heading: 'playfair-display',
        mono: 'jetbrains-mono',
        headingWeight: 600,
        size: 'standard',
      },
      shape: {
        corners: 'standard',
        buttons: 'rounded',
        borders: 'hairline',
        shadows: 'lifted',
        surfaces: 'tinted',
      },
      focus: { ring: 'contrast', width: 3 },
      motion: { interface: 'standard' },
      chat: { userBubble: 'outline', agentBubble: 'plain', width: 'standard', wallpaper: false },
      frame: { gap: 32 },
      background: {
        kind: 'pattern',
        pattern: 'diagonal',
        ink: pair,
        base: pair,
        scale: 64,
        weight: 3,
        strength: 0.15,
        angle: 165,
        overlay: { dim: 0.65, vignette: 0.55, grain: 0.05, tint: pair, tintStrength: 0.55 },
      },
    }
    expect(appearanceSpecSchema.safeParse(largest).success).toBe(true)
    // The bound of the stored JSON is a second line: the schema alone keeps a spec far under it.
    expect(new TextEncoder().encode(JSON.stringify(largest)).byteLength).toBeLessThan(8192 / 4)
  })

  it('canonicalises a colour at the edge', () => {
    expect(hexInSchema.parse('FF6B24')).toBe('#ff6b24')
    expect(hexInSchema.parse('#Ff6b24')).toBe('#ff6b24')
    expect(hexInSchema.safeParse('#ff6b2').success).toBe(false)
    const parsed = appearanceSetArgumentsSchema.parse({
      changes: { colors: { accent: 'FF6B24' }, background: { kind: 'solid', color: '#ABCDEF' } },
    })
    expect(parsed.changes).toEqual({
      colors: { accent: '#ff6b24' },
      background: { kind: 'solid', color: '#abcdef' },
    })
  })

  it('gives the agent no roles and nothing empty', () => {
    expect(appearanceChangesSchema.safeParse({}).success).toBe(false)
    expect(
      appearanceChangesSchema.safeParse({ roles: { light: { text: '#000000' } } }).success,
    ).toBe(false)
    expect(appearanceChangesSchema.safeParse({ colorsFrom: { colours: [] } }).success).toBe(false)
  })

  it('tells the path and what it takes, never the value', () => {
    const result = appearanceSetArgumentsSchema.safeParse({
      changes: { colors: { accent: '</style><script>' }, text: { body: 'evil-font' }, junk: 'x' },
    })
    expect(result.success).toBe(false)
    if (result.success) return
    const message = appearanceInvalidMessage(result.error)
    expect(message).toContain('changes.colors.accent: a colour as #RRGGBB')
    expect(message).toContain('changes.text.body: one of: golos')
    expect(message).not.toContain('script')
    expect(message).not.toContain('evil')
    expect(message).not.toContain('junk')
  })

  it('checks the resolver output strictly', () => {
    expect(resolvedAppearanceSchema.safeParse(RADITI_RESOLVED).success).toBe(true)
    const poisoned = { ...RADITI_RESOLVED, light: { ...RADITI_RESOLVED.light, accent: 'red;}' } }
    expect(resolvedAppearanceSchema.safeParse(poisoned).success).toBe(false)
    const rgba = {
      ...RADITI_RESOLVED,
      light: { ...RADITI_RESOLVED.light, shadowSoft: 'rgba(1,2,3,.5)' },
    }
    expect(resolvedAppearanceSchema.safeParse(rgba).success).toBe(false)
  })
})
