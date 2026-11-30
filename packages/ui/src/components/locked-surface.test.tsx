import Dialog from '@mui/material/Dialog'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { UiProvider } from '../providers/ui-provider.tsx'
import { blueTokens } from '../theme/__fixtures__/tokens.ts'
import { LOCKED_ATTRIBUTE, LockedSurface, lockedSlotProps } from './locked-surface.tsx'

const lockedRule = () =>
  [...document.head.querySelectorAll('style')]
    .map((style) => style.textContent ?? '')
    .find((text) => text.includes('[data-appearance-locked]{'))

describe('LockedSurface', () => {
  it('marks its box and declares the colour and the font again on it', () => {
    render(
      <UiProvider themePreference="light" appearance={{ version: 1, tokens: blueTokens() }}>
        <LockedSurface data-testid="locked" sx={{ p: 2 }}>
          Оплата
        </LockedSurface>
      </UiProvider>,
    )
    const surface = screen.getByTestId('locked')

    expect(LOCKED_ATTRIBUTE).toBe('data-appearance-locked')
    expect(surface).toHaveAttribute(LOCKED_ATTRIBUTE, '')
    const rules = [...document.head.querySelectorAll('style')]
      .map((style) => style.textContent ?? '')
      .join('')
    const className = [...surface.classList].find((name) => rules.includes(`.${name}{`))
    expect(className).toBeDefined()
    // Emotion writes an empty rule first, then the real one inside `@layer mui`.
    const own = rules.slice(rules.lastIndexOf(`.${className}{`)).split('}')[0]
    expect(own).toContain('color:var(--mui-palette-text-primary)')
    expect(own).toContain('font-family:var(--look-font-body,')
    // The caller's sx still applies.
    expect(own).toContain('padding:calc(2 * var(--mui-spacing))')
    // The platform's variables wait on the attribute.
    expect(lockedRule()).toContain('--mui-palette-brand-accent:#ff6b24')
    expect(lockedRule()).toContain('--look-font-body:var(--font-golos,')
  })

  it('marks the root slot of a dialog, which leaves the surface through a portal', () => {
    render(
      <UiProvider themePreference="light">
        <Dialog open slotProps={lockedSlotProps} aria-label="Оплата">
          Оплата
        </Dialog>
      </UiProvider>,
    )

    expect(lockedSlotProps).toEqual({ root: { 'data-appearance-locked': '' } })
    expect(document.body.querySelector('.MuiDialog-root')).toHaveAttribute(LOCKED_ATTRIBUTE, '')
  })
})
