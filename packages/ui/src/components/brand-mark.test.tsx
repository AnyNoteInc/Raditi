import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { FONT_STACKS } from '../theme/font-stacks.ts'
import { BrandMark } from './brand-mark.tsx'

describe('BrandMark', () => {
  it('is announced once as «Радити», with or without the wordmark', () => {
    const { rerender } = render(<BrandMark />)
    expect(screen.getByRole('img', { name: 'Радити' })).toHaveTextContent('Радити')

    rerender(<BrandMark withWordmark={false} />)
    expect(screen.getByRole('img', { name: 'Радити' })).toHaveTextContent('')
  })

  it('keeps the wordmark in the platform face under any appearance (plan 109, §A.11)', () => {
    const { container } = render(<BrandMark />)
    const wordmark = container.querySelector('span[aria-hidden="true"]')
    expect(wordmark).not.toBeNull()
    const family = getComputedStyle(wordmark as Element).fontFamily
    expect(family).not.toContain('--look-font')
    expect(family.replace(/\s/g, '')).toBe(FONT_STACKS.unbounded.replace(/\s/g, ''))
  })
})
