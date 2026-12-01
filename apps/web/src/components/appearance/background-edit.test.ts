import {
  appearanceCatalogEntry,
  appearanceSpecSchema,
  type AppearanceCatalogEntry,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import { describe, expect, it } from 'vitest'

import {
  backgroundEntries,
  backgroundFieldValue,
  backgroundKindOf,
  backgroundTileOf,
  backgroundTilesOf,
  galleryBackgroundOf,
  galleryBackgrounds,
  withBackground,
  withBackgroundField,
  withBackgroundImage,
  withBackgroundKind,
  withBackgroundTile,
  withColoursFromSwatches,
  withoutImage,
} from './background-edit'

const IMAGE = '0199a000-0000-7000-8000-0000000000d1'
const entry = (path: string) => appearanceCatalogEntry(path) as AppearanceCatalogEntry

describe('editing the background (docs/plan/109, §B.1, §B.2)', () => {
  it('reads a field from the own background, the ready look’s, then the catalog', () => {
    expect(backgroundKindOf({ v: 1 })).toBe('solid')
    const forest: AppearanceSpec = { v: 1, preset: 'forest' }
    expect(backgroundKindOf(forest)).toBe('pattern')
    expect(backgroundFieldValue(forest, entry('background.pattern.pattern'))).toBe('dots')
    expect(backgroundFieldValue(forest, entry('background.pattern.scale'))).toBe(24)
    const own: AppearanceSpec = {
      v: 1,
      background: { kind: 'pattern', pattern: 'grid', scale: 40 },
    }
    expect(backgroundFieldValue(own, entry('background.pattern.scale'))).toBe(40)
    expect(backgroundFieldValue(own, entry('background.pattern.overlay.tint'))).toBeNull()
  })

  it('changes one field and keeps the rest of the ready look’s background', () => {
    const aurora: AppearanceSpec = { v: 1, preset: 'aurora' }
    const next = withBackgroundField(aurora, entry('background.motion.speed'), 0.8)
    expect(next.background).toEqual({
      kind: 'motion',
      preset: 'aurora',
      speed: 0.8,
      overlay: { dim: 0.7 },
    })
    expect(appearanceSpecSchema.safeParse(next).success).toBe(true)
    const overlay = withBackgroundField(next, entry('background.motion.overlay.dim'), undefined)
    expect(overlay.background).toEqual({ kind: 'motion', preset: 'aurora', speed: 0.8 })
    // A field of another kind changes nothing.
    expect(withBackgroundField(next, entry('background.pattern.scale'), 30)).toBe(next)
  })

  it('keeps no own background equal to the ready look’s or to the plain ground', () => {
    expect(withBackground({ v: 1 }, { kind: 'solid' })).toEqual({ v: 1 })
    const sea: AppearanceSpec = { v: 1, preset: 'sea', background: { kind: 'solid' } }
    // Solid over a ready look with a gradient must stay the client's own.
    expect(withBackgroundKind({ v: 1, preset: 'sea' }, 'solid').background).toEqual({
      kind: 'solid',
    })
    expect(
      withBackground(sea, {
        kind: 'gradient',
        type: 'linear',
        angle: 160,
        stops: [{ role: 'ground' }, { role: 'accentSoft' }],
        overlay: { dim: 0.1 },
      }),
    ).toEqual({ v: 1, preset: 'sea' })
  })

  it('switches the kind with its required field, a picture only with one', () => {
    expect(withBackgroundKind({ v: 1 }, 'gradient').background).toEqual({
      kind: 'gradient',
      type: 'linear',
    })
    expect(withBackgroundKind({ v: 1 }, 'pattern').background).toEqual({
      kind: 'pattern',
      pattern: 'dots',
    })
    expect(withBackgroundKind({ v: 1 }, 'motion').background).toEqual({
      kind: 'motion',
      preset: 'drift',
    })
    expect(withBackgroundKind({ v: 1 }, 'image')).toEqual({ v: 1 })
    expect(withBackgroundKind({ v: 1 }, 'image', IMAGE).background).toEqual({
      kind: 'image',
      imageId: IMAGE,
    })
    const blurred = withBackgroundImage(
      { v: 1, background: { kind: 'image', imageId: IMAGE, blur: 8 } },
      '0199a000-0000-7000-8000-0000000000d2',
    )
    expect(blurred.background).toMatchObject({ blur: 8 })
    expect(withoutImage({ v: 1, background: { kind: 'image', imageId: IMAGE } }, IMAGE)).toEqual({
      v: 1,
    })
  })

  it('offers the eight ready backgrounds, each valid', () => {
    expect(galleryBackgrounds.map((item) => item.name)).toEqual([
      'Сияние',
      'Волны',
      'Пятна',
      'Снегопад',
      'Мягкий градиент',
      'Пятна без движения',
      'Сетка',
      'Точки',
    ])
    for (const item of galleryBackgrounds)
      expect(appearanceSpecSchema.safeParse({ v: 1, background: item.background }).success).toBe(
        true,
      )
    expect(galleryBackgroundOf({ v: 1, preset: 'new-year' })).toBe('snow')
    expect(galleryBackgroundOf({ v: 1 })).toBeNull()
  })

  it('starts the tiles with «По умолчанию», and «Без фона» where the ready look has a background', () => {
    expect(
      backgroundTilesOf({ v: 1 })
        .map((tile) => tile.name)
        .slice(0, 2),
    ).toEqual(['По умолчанию', 'Сияние'])
    const sea: AppearanceSpec = { v: 1, preset: 'sea' }
    expect(
      backgroundTilesOf(sea)
        .map((tile) => tile.name)
        .slice(0, 3),
    ).toEqual(['По умолчанию', 'Без фона', 'Сияние'])
    expect(backgroundTileOf(sea)).toBe('default')
    const [standard, none, aurora] = backgroundTilesOf(sea)
    // «Без фона» keeps a plain ground over the sea's gradient; «По умолчанию» gives it back.
    const plain = withBackgroundTile(sea, none!)
    expect(plain.background).toEqual({ kind: 'solid' })
    expect(backgroundTileOf(plain)).toBe('none')
    const living = withBackgroundTile(plain, aurora!)
    expect(backgroundTileOf(living)).toBe('aurora')
    expect(withBackgroundTile(living, standard!)).toEqual(sea)
    // Over «Радити» «По умолчанию» is the plain ground itself.
    expect(
      withBackgroundTile({ v: 1, background: { kind: 'pattern', pattern: 'grid' } }, standard!),
    ).toEqual({ v: 1 })
  })

  it('lists the fields and overlays of a kind from the catalog', () => {
    expect(backgroundEntries('gradient', 'background').map((one) => one.path)).toEqual([
      'background.gradient.type',
      'background.gradient.angle',
      'background.gradient.center',
      'background.gradient.stops',
      'background.gradient.drift',
    ])
    expect(backgroundEntries('motion', 'overlay')).toHaveLength(5)
    expect(backgroundEntries('solid', 'overlay')).toHaveLength(0)
  })

  it('puts the seeds of a picture’s palette into the colours (§C.8)', () => {
    const next = withColoursFromSwatches({ v: 1 }, ['#1f6f4a', '#e8b23a', '#f2f0ea'])
    expect(next.colors?.accent).toBe('#1f6f4a')
    expect(next.colors?.highlight).toBe('#e8b23a')
    expect(next.colors?.neutral).toBe('#f2f0ea')
    expect(appearanceSpecSchema.safeParse(next).success).toBe(true)
  })
})
