import { describe, expect, it } from 'vitest'

import {
  canonicalHex,
  contrastRatio,
  hexToOklch,
  luminanceOf,
  mixSrgb,
  oklchToHex,
  overSrgb,
  rgbaOf,
  rgbToOklab,
  toHex,
} from './colour.ts'
import { ensureContrast, ensureLuminance, minContrast, pickOn, WCAG } from './contrast.ts'

describe('colour maths', () => {
  it('meets the reference vectors of WCAG 2.2', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 10)
    expect(contrastRatio('#000000', '#000000')).toBe(1)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.4784, 3)
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.5422, 3)
    expect(luminanceOf('#ffffff')).toBeCloseTo(1, 10)
    expect(luminanceOf('#ff0000')).toBeCloseTo(0.2126, 4)
    expect(luminanceOf('#00ff00')).toBeCloseTo(0.7152, 4)
  })

  it('meets the reference vectors of OKLab and OKLCH (Ottosson)', () => {
    const white = rgbToOklab({ r: 1, g: 1, b: 1 })
    expect(white.L).toBeCloseTo(1, 4)
    expect(white.a).toBeCloseTo(0, 4)
    expect(white.b).toBeCloseTo(0, 4)
    const red = rgbToOklab({ r: 1, g: 0, b: 0 })
    expect(red.L).toBeCloseTo(0.62796, 4)
    expect(red.a).toBeCloseTo(0.22486, 4)
    expect(red.b).toBeCloseTo(0.12585, 4)
    const lch = hexToOklch('#ff0000')
    expect(lch.C).toBeCloseTo(0.25768, 4)
    expect(lch.h).toBeCloseTo(29.23, 1)
  })

  it('round-trips every hex of a grid through OKLCH', () => {
    for (let r = 0; r < 256; r += 17)
      for (let g = 0; g < 256; g += 51)
        for (let b = 0; b < 256; b += 85) {
          const hex = toHex({ r: r / 255, g: g / 255, b: b / 255 })
          expect(oklchToHex(hexToOklch(hex))).toBe(hex)
        }
  })

  it('maps a colour outside the gamut into it, keeping lightness', () => {
    const hex = oklchToHex({ L: 0.7, C: 0.5, h: 150 })
    expect(hex).toMatch(/^#[0-9a-f]{6}$/)
    expect(hexToOklch(hex).L).toBeCloseTo(0.7, 2)
  })

  it('mixes as color-mix(in srgb) and writes alphas as tokens.ts does', () => {
    expect(mixSrgb('#FF6B24', 0.65, '#FFC547')).toBe('#ff8b30')
    expect(mixSrgb('#695547', 0.7, '#E1CDB6')).toBe('#8d7968')
    expect(rgbaOf('#241710', 0.38)).toBe('rgba(36, 23, 16, 0.38)')
    expect(rgbaOf('#fff1de', 0.3)).toBe('rgba(255, 241, 222, 0.3)')
    const over = overSrgb('#000000', 0.5, '#ffffff')
    expect(over.r).toBeCloseTo(0.5)
  })

  it('reads only six hex digits', () => {
    expect(canonicalHex('FF6B24')).toBe('#ff6b24')
    expect(canonicalHex('#fff')).toBeNull()
    expect(canonicalHex('#ff6b2400')).toBeNull()
    expect(canonicalHex('＃ff6b24')).toBeNull()
  })
})

describe('contrast by construction', () => {
  it('moves a colour the least until it reads, keeping its hue', () => {
    const result = ensureContrast('#ffb86b', ['#ffffff'], WCAG.text, 'darker')
    expect(result.ok).toBe(true)
    expect(minContrast(result.hex, ['#ffffff'])).toBeGreaterThanOrEqual(4.5)
    expect(minContrast(result.hex, ['#ffffff'])).toBeLessThan(4.8)
    expect(Math.abs(hexToOklch(result.hex).h - hexToOklch('#ffb86b').h)).toBeLessThan(6)
  })

  it('leaves a colour that reads alone', () => {
    expect(ensureContrast('#241710', ['#fff8ec'], 7, 'darker')).toEqual({
      hex: '#241710',
      ok: true,
      moved: false,
    })
  })

  it('says when the way has no room', () => {
    expect(ensureContrast('#555555', ['#000000'], 4.5, 'darker').ok).toBe(false)
  })

  it('keeps a luminance bound', () => {
    expect(luminanceOf(ensureLuminance('#333333', { min: 0.4 }).hex)).toBeGreaterThanOrEqual(0.4)
    expect(luminanceOf(ensureLuminance('#888888', { max: 0.03 }).hex)).toBeLessThanOrEqual(0.03)
  })

  it('picks the first candidate that reads, otherwise the best', () => {
    expect(pickOn(['#ff6b24'], ['#241710', '#ffffff'], 4.5).hex).toBe('#241710')
    expect(pickOn(['#0047b3'], ['#241710', '#ffffff'], 4.5).hex).toBe('#ffffff')
    expect(pickOn(['#777777'], ['#ffffff', '#000000'], 7)).toMatchObject({ ok: false })
  })
})
