import { resolveAppearance, type Adjustment } from '@repo/domain/appearance'
import { describe, expect, it } from 'vitest'

import { adjustmentText, adjustmentTexts } from './adjustment-text'

const adjustment = (patch: Partial<Adjustment>): Adjustment => ({
  scheme: 'light',
  role: 'accentText',
  from: '#ff8a5c',
  to: '#a63d12',
  why: 'text_contrast',
  ...patch,
})

describe('the adjustments of the resolver in words', () => {
  it('says which colour moved, which way, in which scheme and why', () => {
    expect(adjustmentText(adjustment({}))).toBe(
      'Мы чуть затемнили цвет «Ссылки и выделенный текст» в светлой схеме, чтобы текст читался',
    )
    expect(
      adjustmentText(adjustment({ scheme: 'dark', from: '#203040', to: '#9ab0c8' })),
    ).toContain('осветлили')
  })

  it('has words for every reason and never repeats a value of the client', () => {
    for (const why of [
      'invalid',
      'polarity',
      'text_contrast',
      'outline_contrast',
      'on_colour',
      'distinct',
      'gamut',
      'motion_flash',
      'image_gone',
      'borders',
      'fallback',
    ] as const) {
      const text = adjustmentText(adjustment({ why }))
      expect(text).toMatch(/^[А-ЯЁ]/)
      expect(text).not.toMatch(/#[0-9a-f]{6}/i)
    }
  })

  it('names the derived roles in Russian and says each thing once', () => {
    expect(adjustmentText(adjustment({ role: 'onAccent', why: 'on_colour' }))).toContain(
      '«Текст на главной кнопке»',
    )
    const twice = [adjustment({}), adjustment({})]
    expect(adjustmentTexts(twice)).toHaveLength(1)
  })

  it('reads a real resolver: a pale accent on the light scheme is darkened', () => {
    const resolved = resolveAppearance({
      v: 1,
      roles: { light: { accentText: '#ffd0b0' } },
    })
    const texts = adjustmentTexts(resolved.adjustments)
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.join(' ')).toContain('Ссылки и выделенный текст')
  })
})
