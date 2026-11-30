import { useTheme, type Theme } from '@mui/material/styles'
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { blueTokens, poisonedTokens } from '../theme/__fixtures__/tokens.ts'
import { defaultAppThemeTokens } from '../theme/app-theme-tokens.ts'
import { UiProvider, useAppearance, useThemePreference } from './ui-provider.tsx'

function Probe() {
  const { preference, setPreference } = useThemePreference()
  const theme = useTheme()
  return (
    <button type="button" onClick={() => setPreference('dark')}>
      {preference}/{theme.palette.mode}
    </button>
  )
}

afterEach(() => {
  document.cookie = 'theme=; Path=/; Max-Age=0'
})

describe('UiProvider', () => {
  it('takes the mode from the cookie value it is given', () => {
    render(
      <UiProvider themePreference="dark">
        <Probe />
      </UiProvider>,
    )

    expect(screen.getByRole('button')).toHaveTextContent('dark/dark')
  })

  it('writes the cookie and repaints when the preference changes', async () => {
    const user = userEvent.setup()
    render(
      <UiProvider themePreference="light">
        <Probe />
      </UiProvider>,
    )
    expect(screen.getByRole('button')).toHaveTextContent('light/light')

    await user.click(screen.getByRole('button'))

    expect(document.cookie).toContain('theme=dark')
    expect(screen.getByRole('button')).toHaveTextContent('dark/dark')
  })

  it('keeps the mode out of local storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const user = userEvent.setup()
    render(
      <UiProvider themePreference="system">
        <Probe />
      </UiProvider>,
    )

    await user.click(screen.getByRole('button'))

    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('requires the provider for useThemePreference', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Probe />)).toThrow(/inside UiProvider/)
    vi.mocked(console.error).mockRestore()
  })
})

function AppearanceProbe() {
  const appearance = useAppearance()
  const theme = useTheme()
  seen.push(theme)
  return (
    <div>
      <output aria-label="state">
        {`${appearance.version}/${appearance.isDefault ? 'default' : 'own'}/${
          appearance.previewing ? 'draft' : 'saved'
        }/${theme.palette.brand.accent}`}
      </output>
      <button type="button" onClick={() => appearance.preview(draftTokens)}>
        preview
      </button>
      <button type="button" onClick={() => appearance.preview(null)}>
        leave
      </button>
      <button
        type="button"
        onClick={() => appearance.setAppearance({ version: 1, tokens: draftTokens })}
      >
        older
      </button>
      <button
        type="button"
        onClick={() => appearance.setAppearance({ version: 9, tokens: draftTokens })}
      >
        newer
      </button>
      <button type="button" onClick={() => appearance.setAppearance(null)}>
        reset
      </button>
    </div>
  )
}

const seen: Theme[] = []
const draftTokens = poisonedTokens()
const lockedStyleInHead = () =>
  [...document.head.querySelectorAll('style')].some((style) =>
    style.textContent?.includes('[data-appearance-locked]{'),
  )
const state = () => screen.getByRole('status', { name: 'state' }).textContent

describe('UiProvider with an appearance', () => {
  afterEach(() => {
    seen.length = 0
  })

  it('paints the platform without an appearance and declares no locked block', () => {
    render(
      <UiProvider themePreference="light">
        <AppearanceProbe />
      </UiProvider>,
    )

    expect(state()).toBe('0/default/saved/#ff6b24')
    expect(lockedStyleInHead()).toBe(false)
  })

  it('treats an appearance equal to the platform as the platform', () => {
    render(
      <UiProvider
        themePreference="light"
        appearance={{ version: 3, tokens: structuredClone(defaultAppThemeTokens) }}
      >
        <AppearanceProbe />
      </UiProvider>,
    )

    expect(state()).toBe('3/default/saved/#ff6b24')
    expect(lockedStyleInHead()).toBe(false)
  })

  it('paints the saved appearance and keeps the locked surfaces in the platform look', () => {
    render(
      <UiProvider themePreference="dark" appearance={{ version: 4, tokens: blueTokens() }}>
        <AppearanceProbe />
      </UiProvider>,
    )

    expect(state()).toBe('4/own/saved/#2f6feb')
    expect(lockedStyleInHead()).toBe(true)
  })

  it('previews a draft over the saved appearance and goes back to it', async () => {
    const user = userEvent.setup()
    render(
      <UiProvider themePreference="light" appearance={{ version: 4, tokens: blueTokens() }}>
        <AppearanceProbe />
      </UiProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'preview' }))
    expect(state()).toBe(`4/own/draft/${draftTokens.light.accent}`)

    await user.click(screen.getByRole('button', { name: 'leave' }))
    expect(state()).toBe('4/own/saved/#2f6feb')
  })

  it('ignores an older appearance, takes a newer one and goes back to the platform on null', async () => {
    const user = userEvent.setup()
    render(
      <UiProvider themePreference="light" appearance={{ version: 4, tokens: blueTokens() }}>
        <AppearanceProbe />
      </UiProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'older' }))
    expect(state()).toBe('4/own/saved/#2f6feb')

    await user.click(screen.getByRole('button', { name: 'newer' }))
    expect(state()).toBe(`9/own/saved/${draftTokens.light.accent}`)

    await user.click(screen.getByRole('button', { name: 'reset' }))
    expect(state()).toBe('0/default/saved/#ff6b24')
    expect(lockedStyleInHead()).toBe(false)
  })

  it('takes a newer appearance from the server and keeps the theme while the tokens stay', () => {
    const saved = { version: 4, tokens: blueTokens() }
    const { rerender } = render(
      <UiProvider themePreference="light" appearance={saved}>
        <AppearanceProbe />
      </UiProvider>,
    )
    rerender(
      <UiProvider themePreference="light" appearance={saved}>
        <AppearanceProbe />
      </UiProvider>,
    )
    expect(new Set(seen).size).toBe(1)

    // A refresh of the layout sends a new object with the same content: the theme stays.
    rerender(
      <UiProvider themePreference="light" appearance={{ version: 4, tokens: blueTokens() }}>
        <AppearanceProbe />
      </UiProvider>,
    )
    expect(new Set(seen).size).toBe(1)

    rerender(
      <UiProvider themePreference="light" appearance={{ version: 5, tokens: draftTokens }}>
        <AppearanceProbe />
      </UiProvider>,
    )
    expect(state()).toBe(`5/own/saved/${draftTokens.light.accent}`)
    expect(new Set(seen).size).toBe(2)
  })

  it('paints the platform when the tokens fail the guard', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const tokens = blueTokens()
    tokens.light.accent = 'url(https://evil.example/x)'
    render(
      <UiProvider themePreference="light" appearance={{ version: 2, tokens }}>
        <AppearanceProbe />
      </UiProvider>,
    )

    expect(state()).toBe('2/default/saved/#ff6b24')
    vi.mocked(console.error).mockRestore()
  })

  it('keeps the appearance out of the storage of the browser', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const user = userEvent.setup()
    render(
      <UiProvider themePreference="system" appearance={{ version: 4, tokens: blueTokens() }}>
        <AppearanceProbe />
      </UiProvider>,
    )

    for (const name of ['preview', 'leave', 'newer', 'reset']) {
      await user.click(screen.getByRole('button', { name }))
    }

    expect(setItem).not.toHaveBeenCalled()
    expect(getItem).not.toHaveBeenCalled()
    setItem.mockRestore()
    getItem.mockRestore()
  })

  it('requires the provider for useAppearance', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<AppearanceProbe />)).toThrow(/inside UiProvider/)
    vi.mocked(console.error).mockRestore()
  })
})
