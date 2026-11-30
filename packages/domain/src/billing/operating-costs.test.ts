import { describe, expect, it } from 'vitest'

import { costMonthStart, operatingCostInputSchema } from './operating-costs.ts'

const input = (amount: string, month = '2026-11') =>
  operatingCostInputSchema.safeParse({ month, category: 'model_plan', amount })

describe('operating costs as the operator writes them (plan 110)', () => {
  it('takes roubles as a string with up to two decimals, a comma for the point', () => {
    expect(input('1472').data?.amount).toBe('1472')
    expect(input('1472.5').data?.amount).toBe('1472.5')
    expect(input(' 1472,50 ').data?.amount).toBe('1472.50')
    expect(input('0.01').success).toBe(true)
  })

  it('takes zero: a category paid inside another one (ЭК15)', () => {
    expect(input('0').data?.amount).toBe('0')
    expect(input('0.00').data?.amount).toBe('0.00')
  })

  it('refuses negatives, three decimals, exponents and too many digits', () => {
    for (const amount of ['-5', '1.005', '1e3', '', '1 000', '1234567890123'])
      expect(input(amount).success, amount).toBe(false)
  })

  it('refuses a number in place of the string (rule 8)', () => {
    expect(
      operatingCostInputSchema.safeParse({ month: '2026-11', category: 'infra', amount: 1472 })
        .success,
    ).toBe(false)
  })

  it('takes a month as YYYY-MM only', () => {
    expect(input('1', '2026-11').success).toBe(true)
    for (const month of ['2026-13', '2026-1', '2026-11-01', '11.2026'])
      expect(input('1', month).success, month).toBe(false)
    expect(costMonthStart('2026-11').toISOString()).toBe('2026-11-01T00:00:00.000Z')
  })

  it('refuses an unknown category and unknown fields', () => {
    expect(
      operatingCostInputSchema.safeParse({ month: '2026-11', category: 'salary', amount: '1' })
        .success,
    ).toBe(false)
    expect(
      operatingCostInputSchema.safeParse({
        month: '2026-11',
        category: 'infra',
        amount: '1',
        extra: true,
      }).success,
    ).toBe(false)
  })
})
