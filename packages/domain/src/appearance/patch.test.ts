import { describe, expect, it } from 'vitest'

import { canonicalJson } from '../canonical-json.ts'
import { isDomainError } from '../errors.ts'
import { hexToOklch } from './colour.ts'
import {
  appearanceAreasOf,
  applyAppearanceChanges,
  applyAppearanceRequests,
  resetParts,
} from './patch.ts'
import { resolveAppearance } from './resolve.ts'
import type { AppearanceSpec } from './schema.ts'
import { seedsFromColours, seedsFromSwatches } from './seeds.ts'
import { averageColour, extractSwatches, luminanceRange } from './swatches.ts'
import { appearanceRequestsSchema, appearanceChangesSchema } from './tool-arguments.ts'

const imageId = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d00'
const changes = (value: unknown) => appearanceChangesSchema.parse(value)
const codeOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return isDomainError(error) ? error.code : 'other'
  }
  return null
}

describe('applyAppearanceChanges (§C.2)', () => {
  it('merges groups field by field and replaces the background whole', () => {
    const before: AppearanceSpec = {
      v: 1,
      colors: { accent: '#2f6feb', tint: 0.5 },
      background: { kind: 'gradient', type: 'mesh', drift: 'slow' },
    }
    const after = applyAppearanceChanges(
      before,
      changes({
        colors: { highlight: '#FFC547' },
        chat: { width: 'wide' },
        background: { kind: 'pattern', pattern: 'grid' },
      }),
    )
    expect(after).toEqual({
      v: 1,
      colors: { accent: '#2f6feb', tint: 0.5, highlight: '#ffc547' },
      chat: { width: 'wide' },
      background: { kind: 'pattern', pattern: 'grid' },
    })
  })

  it('takes a ready look first, keeping the choices that help reading', () => {
    const before: AppearanceSpec = {
      v: 1,
      colors: { accent: '#123456', contrast: 'high' },
      text: { size: 'larger', body: 'lora' },
      motion: { interface: 'reduced' },
    }
    const after = applyAppearanceChanges(
      before,
      changes({ preset: 'forest', shape: { corners: 'round' } }),
    )
    expect(after).toEqual({
      v: 1,
      preset: 'forest',
      colors: { contrast: 'high' },
      text: { size: 'larger' },
      motion: { interface: 'reduced' },
      shape: { corners: 'round' },
    })
  })

  it('picks the seeds of a site and sets the dark scheme for a dark one', () => {
    const after = applyAppearanceChanges(
      { v: 1 },
      changes({
        colorsFrom: {
          colours: [
            { hex: '#111418', weight: 0.6 },
            { hex: '#1b1f24', weight: 0.3 },
            { hex: '#1fa880', weight: 0.06 },
            { hex: '#8b7bff', weight: 0.04 },
          ],
        },
        colors: { highlight: '#ffc547' },
      }),
    )
    expect(after.scheme).toBe('dark')
    expect(after.colors).toMatchObject({
      accent: '#1fa880',
      highlight: '#ffc547',
      neutral: '#111418',
    })
  })

  it('reads the colours of an uploaded picture only from the owner’s pictures', () => {
    const images = new Map([[imageId, { swatches: ['#e9e2d0', '#2e7d4f', '#c9e26b'] }]])
    const after = applyAppearanceChanges({ v: 1 }, changes({ colorsFromImage: imageId }), {
      images,
    })
    expect(after.colors).toMatchObject({
      accent: '#2e7d4f',
      highlight: '#c9e26b',
      neutral: '#e9e2d0',
    })
    expect(
      codeOf(() => applyAppearanceChanges({ v: 1 }, changes({ colorsFromImage: imageId }))),
    ).toBe('APPEARANCE_IMAGE_NOT_FOUND')
    expect(
      codeOf(() =>
        applyAppearanceChanges({ v: 1 }, changes({ background: { kind: 'image', imageId } }), {
          images: new Map(),
        }),
      ),
    ).toBe('APPEARANCE_IMAGE_NOT_FOUND')
    // Without the owner's pictures at hand no picture is the owner's.
    expect(
      codeOf(() =>
        applyAppearanceChanges({ v: 1 }, changes({ background: { kind: 'image', imageId } })),
      ),
    ).toBe('APPEARANCE_IMAGE_NOT_FOUND')
  })
})

describe('resetParts and the requests of a turn (§C.3)', () => {
  it('resets everything or the parts given', () => {
    const spec: AppearanceSpec = {
      v: 1,
      colors: { accent: '#123456' },
      roles: { light: { text: '#000000' } },
      frame: { gap: 24 },
    }
    expect(resetParts(spec)).toEqual({ v: 1 })
    expect(resetParts(spec, ['colors'])).toEqual({ v: 1, frame: { gap: 24 } })
  })

  it('writes the default out when the ready look sets the part', () => {
    const spec: AppearanceSpec = { v: 1, preset: 'aurora' }
    const after = resetParts(spec, ['background', 'scheme'])
    expect(after).toEqual({
      v: 1,
      preset: 'aurora',
      background: { kind: 'solid' },
      scheme: 'device',
    })
    const resolved = resolveAppearance(after)
    expect(resolved.background.kind).toBe('solid')
    expect(resolved.scheme).toBe('device')
  })

  it('folds the requests in their order', () => {
    const requests = appearanceRequestsSchema.parse([
      { kind: 'set', changes: { colors: { accent: '#2f6feb' } } },
      { kind: 'set', changes: { frame: { gap: 32 } } },
      { kind: 'reset', parts: ['colors'] },
    ])
    expect(applyAppearanceRequests({ v: 1, text: { body: 'inter' } }, requests)).toEqual({
      v: 1,
      text: { body: 'inter' },
      frame: { gap: 32 },
    })
    expect(appearanceRequestsSchema.safeParse([]).success).toBe(false)
    expect(
      appearanceRequestsSchema.safeParse(Array.from({ length: 6 }, () => ({ kind: 'reset' })))
        .success,
    ).toBe(false)
  })

  it('names the areas a change touched', () => {
    expect(
      appearanceAreasOf(
        { v: 1 },
        { v: 1, colors: { accent: '#2f6feb' }, background: { kind: 'motion', preset: 'snow' } },
      ),
    ).toEqual(['colors', 'background'])
    expect(appearanceAreasOf({ v: 1 }, { v: 1, preset: 'midnight' })).toEqual([
      'preset',
      'scheme',
      'colors',
      'background',
    ])
    expect(appearanceAreasOf({ v: 1, frame: { gap: 32 } }, { v: 1 }, { reset: true })).toEqual([
      'frame',
      'reset',
    ])
    expect(appearanceAreasOf({ v: 1 }, { v: 1 })).toEqual([])
  })

  it('writes one canonical JSON for one value', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[3,{"e":2,"f":1}],"d":2},"b":1}',
    )
  })
})

describe('seeds and swatches (§C.2, §C.8)', () => {
  it('chooses the seeds deterministically', () => {
    const colours = [
      { hex: '#ffffff', weight: 0.6 },
      { hex: '#0e7c86', weight: 0.2 },
      { hex: '#ffb000', weight: 0.1 },
      { hex: '#0f8a95', weight: 0.05 },
    ]
    const seeds = seedsFromColours(colours)
    expect(seeds).toEqual({
      dark: false,
      accent: '#0e7c86',
      highlight: '#ffb000',
      neutral: '#ffffff',
    })
    expect(seedsFromColours(colours)).toEqual(seeds)
    expect(seedsFromColours([{ hex: 'nonsense' }])).toEqual({ dark: false })
    expect(seedsFromSwatches(['#1a1a1a', '#202020'])).toEqual({ dark: true, neutral: '#1a1a1a' })
  })

  it('finds the main colours of a picture, the largest first, the same every time', () => {
    const width = 48
    const height = 48
    const pixels = new Uint8Array(width * height * 4)
    for (let index = 0; index < width * height; index += 1) {
      const colour =
        index % 4 === 0 ? [46, 125, 79] : index % 7 === 0 ? [201, 226, 107] : [233, 226, 208]
      pixels.set([...colour, 255], index * 4)
    }
    const swatches = extractSwatches(pixels, width, height)
    expect(swatches[0]).toBe('#e9e2d0')
    expect(swatches).toContain('#2e7d4f')
    expect(swatches).toContain('#c9e26b')
    expect(swatches.length).toBeLessThanOrEqual(5)
    expect(extractSwatches(pixels, width, height)).toEqual(swatches)
    expect(hexToOklch(averageColour(pixels, width, height)).L).toBeGreaterThan(0.6)
    const range = luminanceRange(pixels, width, height)
    expect(range.low).toBeLessThanOrEqual(range.high)
    expect(extractSwatches(new Uint8Array(16), 2, 2)).toEqual([])
    expect(averageColour(new Uint8Array(16), 2, 2)).toBe('#000000')
  })
})
