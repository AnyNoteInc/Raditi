// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { headingType, prefersCalmScroll } from './look'

describe('prefersCalmScroll', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  })

  it('glides unless the system or the account asks for less motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
    expect(prefersCalmScroll()).toBe(false)

    // «Движение интерфейса: без анимации» marks the frame of the cabinet.
    const shell = document.createElement('div')
    shell.setAttribute('data-cabinet-shell', '')
    shell.setAttribute('data-motion', 'reduce')
    document.body.append(shell)
    expect(prefersCalmScroll()).toBe(true)
  })

  it('jumps when the system asks for less motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
    }))
    expect(prefersCalmScroll()).toBe(true)
  })
})

describe('headingType', () => {
  it('falls back to the body font at 600, the headings of today (И8)', () => {
    expect(headingType).toEqual({
      fontFamily: 'var(--look-font-title, inherit)',
      fontWeight: 'var(--look-heading-weight, 600)',
    })
  })
})
