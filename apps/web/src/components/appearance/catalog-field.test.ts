import { appearanceCatalog } from '@repo/domain/appearance'
import { describe, expect, it } from 'vitest'

import { numberText } from './catalog-field'

const numbers = appearanceCatalog.flatMap((entry) => (entry.type === 'number' ? [entry] : []))

describe('a number of the catalog reads with its unit (docs/plan/109, §E.7)', () => {
  it('says what every number entry of the catalog measures', () => {
    expect(numbers.length).toBeGreaterThan(0)
    for (const entry of numbers) {
      const text = numberText(entry, entry.max)
      // Never a bare number: a unit or a share in percent follows it.
      expect(text, entry.path).toMatch(/(°| %| пиксел(ь|я|ей))$/)
    }
  })

  it('reads angles in degrees, the focus in percent, sizes in pixels and shares in percent', () => {
    const text = (path: string, value: number) => {
      const entry = numbers.find((one) => one.path === path)
      if (!entry) throw new Error(path)
      return numberText(entry, value)
    }
    expect(text('background.gradient.angle', 160)).toBe('160°')
    expect(text('background.pattern.angle', 45)).toBe('45°')
    expect(text('background.image.focusX', 50)).toBe('50 %')
    expect(text('background.image.focusY', 0)).toBe('0 %')
    expect(text('background.image.blur', 12)).toBe('12 пикселей')
    expect(text('background.image.blur', 1)).toBe('1 пиксель')
    expect(text('background.pattern.scale', 24)).toBe('24 пикселя')
    expect(text('background.motion.scale', 1.5)).toBe('150 %')
    expect(text('background.pattern.strength', 0.05)).toBe('5 %')
  })
})
