import {
  appearancePresetIds,
  type AppearanceSpec,
  bodyFontIds,
  gradientCenters,
  gradientTypes,
  motionPresetIds,
  patternIds,
  headingFontIds,
  monoFontIds,
  RADITI_RESOLVED,
  resolveAppearance,
  resolvedAppearanceSchema,
  type ResolvedBackground,
  type ResolvedOverlay,
  type ResolvedScheme,
} from '@repo/domain/appearance'
import {
  BODY_FONT_IDS,
  defaultAppThemeTokens,
  FONT_STACKS,
  HEADING_FONT_IDS,
  MONO_FONT_IDS,
  safeTokens,
  type AppThemeTokens,
  type SchemeTokens,
} from '@repo/ui/theme'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { appearanceImageSrc, toThemeTokens } from './to-theme-tokens'

// The look «Радити» of the domain and the platform's tokens of ui are one look (docs/plan/109, И8):
// the domain copies tokens.ts in `base.ts`, and this test holds the two equal.

describe('the look «Радити» in the domain and in ui', () => {
  it('maps RADITI_RESOLVED onto exactly the platform’s tokens', () => {
    expect(toThemeTokens(resolvedAppearanceSchema.parse(RADITI_RESOLVED))).toEqual(
      defaultAppThemeTokens,
    )
  })

  it('has a stack in ui for every font id of the domain', () => {
    for (const id of [...bodyFontIds, ...headingFontIds, ...monoFontIds])
      expect(Object.keys(FONT_STACKS), id).toContain(id)
  })

  it('lists the same fonts for each role as the guard of ui', () => {
    expect([...bodyFontIds].sort()).toEqual([...BODY_FONT_IDS].sort())
    expect([...headingFontIds].sort()).toEqual([...HEADING_FONT_IDS].sort())
    expect([...monoFontIds].sort()).toEqual([...MONO_FONT_IDS].sort())
  })

  // A value ui's guard does not know drops the whole look to the platform's defaults: every look
  // the domain can give must pass the guard untouched.
  const passesGuard = (spec: AppearanceSpec) => {
    const tokens = toThemeTokens(resolvedAppearanceSchema.parse(resolveAppearance(spec)))
    expect(safeTokens(tokens), JSON.stringify(spec)).toEqual(tokens)
  }

  it('gives tokens ui takes for every ready look in both schemes', () => {
    for (const preset of appearancePresetIds)
      for (const scheme of ['light', 'dark'] as const) passesGuard({ v: 1, preset, scheme })
  })

  it('gives tokens ui takes for every font of every role', () => {
    for (const body of bodyFontIds) passesGuard({ v: 1, text: { body } })
    for (const heading of headingFontIds) passesGuard({ v: 1, text: { heading } })
    for (const mono of monoFontIds) passesGuard({ v: 1, text: { mono } })
  })

  it('gives tokens ui takes for every kind and every listed value of a background', () => {
    passesGuard({ v: 1, background: { kind: 'solid' } })
    for (const type of gradientTypes)
      for (const center of gradientCenters)
        for (const drift of ['off', 'slow'] as const)
          passesGuard({ v: 1, background: { kind: 'gradient', type, center, drift } })
    for (const pattern of patternIds)
      passesGuard({ v: 1, background: { kind: 'pattern', pattern } })
    for (const preset of motionPresetIds)
      passesGuard({ v: 1, background: { kind: 'motion', preset, cursor: preset === 'aurora' } })
  })

  it('gives tokens ui takes for a look other than the default', () => {
    const resolved = resolvedAppearanceSchema.parse(
      resolveAppearance({ v: 1, preset: 'forest', scheme: 'dark', text: { body: 'onest' } }),
    )
    const tokens = toThemeTokens(resolved)
    expect(safeTokens(tokens)).toEqual(tokens)
    expect(tokens).not.toEqual(defaultAppThemeTokens)
  })

  // toThemeTokens copies these by spread: a field only one side names must fail to compile here.
  it('names the same fields in the domain and in ui wherever the mapping is a copy', () => {
    type Backdrop = AppThemeTokens['backdrop']
    type Overlay = Extract<Backdrop, { kind: 'gradient' }>['overlay']
    expectTypeOf<keyof ResolvedScheme>().toEqualTypeOf<keyof SchemeTokens>()
    expectTypeOf<keyof ResolvedScheme['dots']>().toEqualTypeOf<keyof SchemeTokens['dots']>()
    expectTypeOf<keyof ResolvedScheme['action']>().toEqualTypeOf<keyof SchemeTokens['action']>()
    expectTypeOf<keyof ResolvedOverlay>().toEqualTypeOf<keyof Overlay>()
    type Fields<T, K> = keyof Extract<T, { kind: K }>
    type Was = ResolvedBackground
    expectTypeOf<Fields<Was, 'gradient'>>().toEqualTypeOf<Fields<Backdrop, 'gradient'>>()
    expectTypeOf<Fields<Was, 'pattern'>>().toEqualTypeOf<Fields<Backdrop, 'pattern'>>()
    expectTypeOf<Fields<Was, 'motion'>>().toEqualTypeOf<Fields<Backdrop, 'motion'>>()
  })

  it('turns a picture into an address of two uuids, or a solid ground', () => {
    const userId = '0199a000-0000-7000-8000-0000000000a1'
    const imageId = '0199a000-0000-7000-8000-0000000000b1'
    const images = new Map([[imageId, { swatches: ['#335577'], average: '#556677' }]])
    const resolved = resolvedAppearanceSchema.parse(
      resolveAppearance({ v: 1, background: { kind: 'image', imageId } }, { images }),
    )
    expect(resolved.background.kind).toBe('image')
    const withSrc = toThemeTokens(resolved, {
      imageSrc: (id) => appearanceImageSrc(userId, id),
    })
    expect(withSrc.backdrop).toMatchObject({
      kind: 'image',
      src: `/api/appearance/images/${userId}/${imageId}.webp`,
    })
    expect(safeTokens(withSrc)).toEqual(withSrc)
    expect(toThemeTokens(resolved).backdrop.kind).toBe('solid')
    expect(appearanceImageSrc(userId, '../../etc/passwd')).toBeNull()
    expect(appearanceImageSrc(userId.toUpperCase(), imageId)).toBeNull()
  })
})
