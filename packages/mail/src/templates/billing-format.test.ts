import { describe, expect, it } from 'vitest'

import {
  formatCount,
  formatMoscowDate,
  formatRubles,
  moscowDaysUntil,
  plansUrl,
  tasksWithoutTariff,
} from './billing-format.ts'

describe('formatRubles', () => {
  it.each([
    ['0.00', '0\u00a0₽'],
    ['1990.00', '1\u00a0990\u00a0₽'],
    ['1990.50', '1\u00a0990,50\u00a0₽'],
    ['0.05', '0,05\u00a0₽'],
    ['9999999999.99', '9\u00a0999\u00a0999\u00a0999,99\u00a0₽'],
    // Above 2^53: stays exact on decimal digits without float rounding.
    ['9007199254740993.01', '9\u00a0007\u00a0199\u00a0254\u00a0740\u00a0993,01\u00a0₽'],
  ])('formats %s as %j', (amount, shown) => {
    expect(formatRubles(amount)).toBe(shown)
  })
})

describe('formatCount', () => {
  it.each([
    [0, '0'],
    [999, '999'],
    [1000, '1\u00a0000'],
    [1234567, '1\u00a0234\u00a0567'],
  ])('formats %i as %j', (count, shown) => {
    expect(formatCount(count)).toBe(shown)
  })
})

describe('formatMoscowDate & moscowDaysUntil', () => {
  it('uses Moscow calendar day across UTC midnight boundaries', () => {
    expect(formatMoscowDate('2026-10-31T21:30:00.000Z')).toBe('1\u00a0ноября 2026')
    expect(formatMoscowDate('2026-10-31T20:59:59.000Z')).toBe('31\u00a0октября 2026')

    const chargeAt = '2026-10-18T09:30:00.000Z'
    expect(moscowDaysUntil(chargeAt, new Date('2026-10-14T20:50:00.000Z'))).toBe(4)
    expect(moscowDaysUntil(chargeAt, new Date('2026-10-14T21:10:00.000Z'))).toBe(3)
    expect(moscowDaysUntil(chargeAt, new Date('2026-10-18T05:00:00.000Z'))).toBe(0)
    expect(moscowDaysUntil(chargeAt, new Date('2026-10-19T05:00:00.000Z'))).toBe(-1)
    expect(moscowDaysUntil('2028-03-01T09:00:00.000Z', new Date('2028-02-28T09:00:00.000Z'))).toBe(
      2,
    )
  })
})

describe('plansUrl & tasksWithoutTariff', () => {
  it('strips paths/query and builds /settings/plans', () => {
    expect(plansUrl('https://raditi.ru/app?from=mail#top')).toBe('https://raditi.ru/settings/plans')
    expect(plansUrl('http://localhost:3000/')).toBe('http://localhost:3000/settings/plans')
  })

  it('switches wording based on remaining gift/pack credits', () => {
    expect(tasksWithoutTariff(5, 'не принимаются')).toContain('подарочные кредиты')
    expect(tasksWithoutTariff(0, 'не принимаются')).toBe('не принимаются')
  })
})
