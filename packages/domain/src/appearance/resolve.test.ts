import { describe, expect, it } from 'vitest'

import { brandHex, RADITI_BASE } from './base.ts'
import { contrastRatio, mixSrgb, rgbaOf } from './colour.ts'
import { failingPairs } from './contrast-rules.ts'
import { appearancePresets } from './presets.ts'
import {
  APPEARANCE_DEFAULTS,
  appearanceLookOf,
  RADITI_RESOLVED,
  resolveAppearance,
  resolveLook,
  schemeIds,
  type ResolvedAppearance,
} from './resolve.ts'
import {
  appearancePresetIds,
  appearanceRoleIds,
  resolvedAppearanceSchema,
  type AppearanceSpec,
} from './schema.ts'

/** mulberry32: a seeded generator, so the fuzz is the same on every run. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const allPass = (resolved: ResolvedAppearance, spec: AppearanceSpec) => {
  const mode = appearanceLookOf(spec).colors.contrast
  return schemeIds.flatMap((id) => failingPairs(id, resolved[id], mode).map((check) => check.pair))
}

describe('the look «Радити»', () => {
  it('recomputes the color-mix roles of tokens.ts from the brand colours', () => {
    expect(RADITI_BASE.light.outline).toBe(mixSrgb(brandHex.graphite, 0.7, brandHex.rule))
    expect(RADITI_BASE.light.accentHover).toBe(mixSrgb(brandHex.accent, 0.65, brandHex.marker))
    expect(RADITI_BASE.light.accentSoft).toBe(mixSrgb(brandHex.accent, 0.16, brandHex.paper))
    expect(RADITI_BASE.light.markerSoft).toBe(mixSrgb(brandHex.marker, 0.7, brandHex.paper))
    expect(RADITI_BASE.dark.accentSoft).toBe(mixSrgb(brandHex.accent, 0.16, brandHex.ink))
    expect(RADITI_BASE.dark.markerSoft).toBe(mixSrgb(brandHex.marker, 0.7, brandHex.ink))
  })

  it('resolves { v: 1 } to today’s palettes exactly, with no adjustment', () => {
    const resolved = resolveAppearance({ v: 1 })
    expect(resolved).toBe(RADITI_RESOLVED)
    expect(resolved.isDefault).toBe(true)
    expect(resolved.adjustments).toEqual([])
    expect(resolved.light).toMatchObject({
      ground: '#f3e7d5',
      background: '#fff8ec',
      surface: '#fffcf5',
      plate: '#fffcf5',
      text: '#241710',
      textMuted: '#695547',
      textDisabled: 'rgba(36, 23, 16, 0.38)',
      divider: '#e1cdb6',
      outline: '#8d7968',
      accent: '#ff6b24',
      onAccent: '#241710',
      accentHover: '#ff8b30',
      accentText: '#a63d12',
      onAccentText: '#ffffff',
      accentSoft: '#ffe1cc',
      highlight: '#ffc547',
      onHighlight: '#241710',
      markerSoft: '#ffd479',
      focus: '#a63d12',
      bubble: null,
      onBubble: '#241710',
      bubbleBorder: null,
      success: '#79573b',
      onSuccess: '#ffffff',
      error: '#9c3d26',
      onError: '#ffffff',
      warning: '#92551e',
      onWarning: '#ffffff',
      info: '#a63d12',
      onInfo: '#ffffff',
      dots: { ok: '#2e9f62', waiting: '#c77f0a', broken: '#d9482b', off: '#8c8072' },
      action: {
        active: 'rgba(36, 23, 16, 0.54)',
        hover: 'rgba(36, 23, 16, 0.04)',
        selected: 'rgba(36, 23, 16, 0.08)',
        disabled: 'rgba(36, 23, 16, 0.26)',
        disabledBackground: 'rgba(36, 23, 16, 0.12)',
        focus: 'rgba(36, 23, 16, 0.12)',
        hoverOpacity: 0.04,
        selectedOpacity: 0.08,
        disabledOpacity: 0.38,
        focusOpacity: 0.12,
        activatedOpacity: 0.12,
      },
      shadowSoft: 'rgba(36, 23, 16, 0.24)',
      shadowStrong: 'rgba(36, 23, 16, 0.45)',
    })
    expect(resolved.dark).toMatchObject({
      ground: '#241710',
      background: '#241710',
      surface: '#352217',
      text: '#fff1de',
      textMuted: '#c6ae95',
      textDisabled: 'rgba(255, 241, 222, 0.38)',
      divider: '#5a3c28',
      outline: '#c6ae95',
      accentText: '#ffb86b',
      onAccentText: '#241710',
      accentSoft: '#472413',
      markerSoft: '#bd9137',
      success: '#d6b495',
      error: '#f09b7c',
      warning: '#e6ba7e',
      onSuccess: '#241710',
      info: '#ffb86b',
      onInfo: '#241710',
      action: {
        active: '#fff1de',
        hover: 'rgba(255, 241, 222, 0.08)',
        selected: 'rgba(255, 241, 222, 0.16)',
        disabled: 'rgba(255, 241, 222, 0.3)',
        activatedOpacity: 0.24,
      },
      shadowSoft: rgbaOf(brandHex.ink, 0.24),
    })
    expect(resolved).toMatchObject({
      scheme: 'device',
      text: {
        body: 'golos',
        heading: 'unbounded',
        mono: 'jetbrains-mono',
        headingWeight: 600,
        scale: 1,
      },
      shape: {
        radiusScale: 1,
        buttons: 'pill',
        borders: 'hairline',
        shadows: 'none',
        surfaces: 'solid',
      },
      focus: { ring: 'accent', width: 2 },
      motion: { interface: 'standard', scale: 1 },
      chat: { userBubble: 'soft', agentBubble: 'plain', width: 780, wallpaper: false },
      frame: { gap: 10 },
      background: { kind: 'solid', color: { light: '#f3e7d5', dark: '#241710' } },
    })
  })

  it('reaches the same values through the whole resolver', () => {
    expect({ ...resolveLook(APPEARANCE_DEFAULTS), isDefault: true }).toEqual(RADITI_RESOLVED)
    expect(
      resolveAppearance({ v: 1, preset: 'raditi', colors: { accent: '#ff6b24', tint: 1 } }),
    ).toBe(RADITI_RESOLVED)
  })

  it('passes its own grammar', () => {
    expect(resolvedAppearanceSchema.safeParse(RADITI_RESOLVED).success).toBe(true)
  })

  it('gives «Радити» with `invalid` for what is not a spec, and never throws', () => {
    for (const input of [
      null,
      'x',
      { v: 2 },
      { v: 1, extra: true },
      { v: 1, colors: { accent: 'red' } },
    ]) {
      const resolved = resolveAppearance(input)
      expect(resolved.light).toEqual(RADITI_RESOLVED.light)
      expect(resolved.adjustments).toEqual([
        { scheme: null, role: null, from: null, to: null, why: 'invalid' },
      ])
    }
  })
})

describe('the ready looks', () => {
  it.each(appearancePresetIds)('«%s» passes without a single adjustment in both schemes', (id) => {
    const spec: AppearanceSpec = { v: 1, preset: id }
    const resolved = resolveAppearance(spec, {})
    expect(resolved.adjustments).toEqual([])
    expect(allPass(resolved, spec)).toEqual([])
    expect(resolvedAppearanceSchema.safeParse(resolved).success).toBe(true)
  })

  it('makes «Контраст» readable at 7:1', () => {
    const resolved = resolveAppearance({ v: 1, preset: 'contrast' })
    for (const id of schemeIds) expect(failingPairs(id, resolved[id], 'high')).toEqual([])
    expect(resolved.shape.borders).toBe('strong')
    expect(resolved.focus).toEqual({ ring: 'contrast', width: 3 })
  })

  it('sets the dark scheme where the look is dark', () => {
    expect(resolveAppearance({ v: 1, preset: 'midnight' }).scheme).toBe('dark')
    expect(resolveAppearance({ v: 1, preset: 'midnight', scheme: 'light' }).scheme).toBe('light')
    expect(appearancePresets.aurora.scheme).toBe('dark')
  })
})

describe('adjustments', () => {
  it('lifts a dark page of the light scheme and tells it', () => {
    const resolved = resolveAppearance({ v: 1, roles: { light: { background: '#333333' } } })
    expect(resolved.adjustments).toEqual([
      {
        scheme: 'light',
        role: 'background',
        from: '#333333',
        to: resolved.light.background,
        why: 'polarity',
      },
    ])
  })

  it('darkens a pale text of the client to the floor, not further', () => {
    const resolved = resolveAppearance({ v: 1, roles: { light: { text: '#bbbbbb' } } })
    expect(resolved.adjustments[0]).toMatchObject({
      scheme: 'light',
      role: 'text',
      why: 'text_contrast',
    })
    expect(allPass(resolved, { v: 1 })).toEqual([])
  })

  it('changes a derived role silently', () => {
    const resolved = resolveAppearance({ v: 1, colors: { accent: '#ffee00' } })
    expect(resolved.adjustments).toEqual([])
    expect(allPass(resolved, { v: 1 })).toEqual([])
  })

  it('keeps the hue of statuses whatever the look', () => {
    const resolved = resolveAppearance({
      v: 1,
      roles: { light: { surface: '#d0d0d0', background: '#d0d0d0' } },
    })
    expect(resolved.light.error).not.toBe('#9c3d26')
    expect(allPass(resolved, { v: 1 })).toEqual([])
  })

  it('gives borders back to cards that do not stand out', () => {
    const resolved = resolveAppearance({ v: 1, shape: { borders: 'none' } })
    expect(resolved.shape.borders).toBe('hairline')
    expect(resolved.adjustments).toContainEqual({
      scheme: null,
      role: 'shape.borders',
      from: 'none',
      to: 'hairline',
      why: 'borders',
    })
  })

  it('makes a picture that is gone a solid ground', () => {
    const imageId = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d00'
    const spec: AppearanceSpec = { v: 1, background: { kind: 'image', imageId } }
    const gone = resolveAppearance(spec)
    expect(gone.background.kind).toBe('solid')
    expect(gone.adjustments).toContainEqual(expect.objectContaining({ why: 'image_gone' }))
    const kept = resolveAppearance(spec, {
      images: new Map([[imageId, { swatches: ['#336699'], average: '#335577' }]]),
    })
    expect(kept.background).toMatchObject({
      kind: 'image',
      imageId,
      average: '#335577',
      fit: 'cover',
    })
  })

  it('slows a field that would flash', () => {
    const resolved = resolveAppearance({
      v: 1,
      background: {
        kind: 'motion',
        preset: 'waves',
        colors: ['#000000', '#ffffff'],
        speed: 1,
        intensity: 1,
      },
    })
    expect(resolved.background).toMatchObject({ kind: 'motion' })
    if (resolved.background.kind !== 'motion') throw new Error('not motion')
    expect(resolved.background.speed).toBeLessThan(1)
    expect(resolved.adjustments).toContainEqual(
      expect.objectContaining({ role: 'background.speed', why: 'motion_flash' }),
    )
  })

  it('resolves the colours of the background by scheme', () => {
    const resolved = resolveAppearance({ v: 1, preset: 'sea' })
    if (resolved.background.kind !== 'gradient') throw new Error('not a gradient')
    expect(resolved.background.stops.light).toEqual([
      resolved.light.ground,
      resolved.light.accentSoft,
    ])
    expect(resolved.background.stops.dark).toEqual([resolved.dark.ground, resolved.dark.accentSoft])
  })
})

// 10 000 specs take a few seconds, more when the suites share the cores: the default 5 s is short.
describe('the fuzz (И2)', () => {
  const random = seeded(109)
  const hex = () =>
    `#${Math.floor(random() * 0x1000000)
      .toString(16)
      .padStart(6, '0')}`
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
  const maybe = <T>(share: number, make: () => T): T | undefined =>
    random() < share ? make() : undefined
  const roles = () =>
    Object.fromEntries(
      appearanceRoleIds.flatMap((role) => (random() < 0.15 ? [[role, hex()]] : [])),
    )
  const specOf = (): AppearanceSpec =>
    JSON.parse(
      JSON.stringify({
        v: 1,
        preset: maybe(0.3, () => pick(appearancePresetIds)),
        scheme: maybe(0.3, () => pick(['device', 'system', 'light', 'dark'] as const)),
        colors: {
          accent: maybe(0.7, hex),
          highlight: maybe(0.5, hex),
          neutral: maybe(0.5, hex),
          tint: maybe(0.3, () => Math.round(random() * 30) * 0.05),
          contrast: maybe(0.3, () => 'high'),
        },
        roles: { light: roles(), dark: roles() },
        shape: {
          surfaces: maybe(0.2, () => 'tinted'),
          borders: maybe(0.2, () => pick(['none', 'strong'] as const)),
        },
        chat: { userBubble: pick(['soft', 'accent', 'outline', 'filled'] as const) },
        focus: { ring: pick(['accent', 'contrast'] as const) },
      }),
      // Steps of 0.05 written by Math.round(n) × 0.05 are kept by the schema's tolerance.
    ) as AppearanceSpec

  it('keeps every pair of §A.9 in both schemes of 10 000 specs, deterministically and fast', () => {
    const specs = Array.from({ length: 10_000 }, specOf)
    const failures: string[] = []
    let invalid = 0
    const times: number[] = []
    const outputs = specs.map((spec) => {
      const started = performance.now()
      const resolved = resolveAppearance(spec)
      times.push(performance.now() - started)
      return resolved
    })
    outputs.forEach((resolved, index) => {
      const spec = specs[index] as AppearanceSpec
      if (resolved.adjustments.some((item) => item.why === 'invalid')) invalid += 1
      for (const pair of allPass(resolved, spec)) failures.push(`${index}:${pair}`)
      if (index % 50 === 0) {
        expect(resolvedAppearanceSchema.safeParse(resolved).success).toBe(true)
        expect(resolveAppearance(spec)).toEqual(resolved)
      }
    })
    expect(failures).toEqual([])
    expect(invalid).toBe(0)
    // Typically below 1 ms a spec. The median, not the mean: a pause of the collector or a busy
    // core of CI (the suites run in parallel) must not fail the test; room is left for a slow one.
    const median = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)] ?? 0
    expect(median).toBeLessThan(2)
  }, 60_000)

  it('is idempotent: the resolved roles given back resolve to themselves, without adjustments', () => {
    for (let index = 0; index < 500; index += 1) {
      const spec = {
        ...specOf(),
        shape: { surfaces: 'solid' as const },
        chat: { userBubble: 'soft' as const },
      }
      const first = resolveAppearance(spec)
      const back = Object.fromEntries(
        schemeIds.map((id) => [
          id,
          // With «Мягкие» a bubble is there only when the client set it.
          Object.fromEntries(
            appearanceRoleIds.flatMap((role) => {
              const value = role === 'bubble' ? first[id].bubble : first[id][role]
              return value === null ? [] : [[role, value]]
            }),
          ),
        ]),
      )
      const second = resolveAppearance({ ...spec, roles: back })
      expect(second.adjustments.filter((item) => item.scheme !== null)).toEqual([])
      expect(second.light).toEqual(first.light)
      expect(second.dark).toEqual(first.dark)
    }
  }, 60_000)
})

describe('the text over the background (plan 109, §J, Оф33)', () => {
  const gallery: AppearanceSpec['background'][] = [
    { kind: 'motion', preset: 'aurora', overlay: { dim: 0.15 } },
    { kind: 'motion', preset: 'waves', overlay: { dim: 0.15 } },
    { kind: 'motion', preset: 'drift', overlay: { dim: 0.15 } },
    { kind: 'motion', preset: 'snow', overlay: { dim: 0.15 } },
    { kind: 'gradient', type: 'linear' },
    { kind: 'gradient', type: 'mesh' },
    { kind: 'pattern', pattern: 'grid' },
    { kind: 'pattern', pattern: 'dots', ink: '#ff0000', strength: 0.2 },
    { kind: 'gradient', type: 'linear', stops: ['#ffffff', '#000000'], overlay: { vignette: 0.6 } },
  ]

  /** Every colour the background may show, after its tint, dim and a corner's vignette. */
  const shown = (resolved: ResolvedAppearance, id: 'light' | 'dark', raw: string) => {
    const background = resolved.background
    if (background.kind === 'solid') return []
    const scheme = resolved[id]
    const { dim, vignette } = background.overlay
    const dimmed = mixSrgb(scheme.background, dim, raw)
    return [vignette > 0 ? mixSrgb(scheme.text, vignette * (45 / 85), dimmed) : dimmed]
  }

  it('dims a background until text, muted text and links read on every colour of it', () => {
    for (const preset of appearancePresetIds)
      for (const asked of gallery) {
        const spec: AppearanceSpec = { v: 1, preset, background: asked }
        const resolved = resolveAppearance(spec)
        const mode = appearanceLookOf(spec).colors.contrast
        const floor = mode === 'high' ? 7 : 4.5
        const background = resolved.background
        const raw = (id: 'light' | 'dark'): string[] =>
          background.kind === 'gradient'
            ? background.stops[id]
            : background.kind === 'motion'
              ? [background.colors[id][0]!]
              : background.kind === 'pattern'
                ? [background.base[id]]
                : []
        for (const id of schemeIds)
          for (const colour of raw(id))
            for (const under of shown(resolved, id, colour)) {
              expect(contrastRatio(resolved[id].text, under)).toBeGreaterThanOrEqual(floor - 0.05)
              expect(contrastRatio(resolved[id].textMuted, under)).toBeGreaterThanOrEqual(
                floor - 0.05,
              )
            }
      }
  })

  it('tells that it dimmed a background the client asked brighter', () => {
    const resolved = resolveAppearance({
      v: 1,
      background: { kind: 'gradient', type: 'linear', stops: ['#ffffff', '#000000'] },
    })
    const background = resolved.background
    expect(background.kind).toBe('gradient')
    if (background.kind !== 'gradient') return
    expect(background.overlay.dim).toBeGreaterThan(0)
    expect(background.overlay.dim).toBeLessThanOrEqual(0.95)
    expect(resolved.adjustments).toContainEqual(
      expect.objectContaining({ role: 'background.dim', why: 'backdrop_contrast' }),
    )
    expect(resolvedAppearanceSchema.safeParse(resolved).success).toBe(true)
  })

  it('leaves the ready looks with a background of their own as they are', () => {
    for (const preset of ['sea', 'forest', 'aurora'] as const)
      expect(resolveAppearance({ v: 1, preset }).adjustments).toEqual([])
  })
})

describe('the still poster of a living background (plan 109, §J, Оф33)', () => {
  it('dims «Сияние» for its poster too, whose spots are brighter than the ribbon', () => {
    // Codex's case on PR #205: white in the light scheme, a white spot in the dark one.
    const spec: AppearanceSpec = {
      v: 1,
      background: {
        kind: 'motion',
        preset: 'aurora',
        intensity: 0.6,
        colors: [
          { light: '#ffffff', dark: '#000000' },
          { light: '#ffffff', dark: '#ffffff' },
          { light: '#ffffff', dark: '#000000' },
        ],
      },
    }
    const resolved = resolveAppearance(spec)
    const background = resolved.background
    expect(background.kind).toBe('motion')
    if (background.kind !== 'motion') return
    const k = background.intensity
    const dark = resolved.dark
    // The poster's spot of the second colour, then the dim of the scheme's background over it.
    const spot = mixSrgb('#ffffff', 0.45 + 0.4 * k, '#000000')
    const shown = mixSrgb(dark.background, background.overlay.dim, spot)
    expect(contrastRatio(dark.textMuted, shown)).toBeGreaterThanOrEqual(4.45)
    expect(contrastRatio(dark.accentText, shown)).toBeGreaterThanOrEqual(4.45)
  })
})
