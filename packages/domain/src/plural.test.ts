import { describe, expect, it } from 'vitest'

import { pluralRu } from './plural.ts'

describe('pluralRu', () => {
  it.each([
    [0, 'кредитов'],
    [1, 'кредит'],
    [2, 'кредита'],
    [4, 'кредита'],
    [5, 'кредитов'],
    [11, 'кредитов'],
    [14, 'кредитов'],
    [21, 'кредит'],
    [22, 'кредита'],
    [100, 'кредитов'],
    [111, 'кредитов'],
    [121, 'кредит'],
    [2_000_001, 'кредит'],
  ])('picks the form for %i', (count, word) => {
    expect(pluralRu(count, 'кредит', 'кредита', 'кредитов')).toBe(word)
  })

  it('reads a fraction by its whole part and a negative count by its size', () => {
    expect(pluralRu(1.5, 'кредит', 'кредита', 'кредитов')).toBe('кредит')
    expect(pluralRu(-2, 'кредит', 'кредита', 'кредитов')).toBe('кредита')
  })
})
