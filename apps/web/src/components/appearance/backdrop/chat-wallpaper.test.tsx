// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import type { BackdropTokens, CabinetBackdropLayerProps } from '@repo/ui/backdrop'
import { defaultAppThemeTokens, type AppThemeTokens } from '@repo/ui/theme'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatsShell } from '@/components/chat/chats-shell'

import { CHAT_WALLPAPER_ATTRIBUTE, useChatWallpaper } from './chat-wallpaper'
import { resetDeviceMotionForTests } from './device-motion'

// «Фон в чате» in the shell (docs/plan/109-appearance.md, §B.4 item 5): only an open chat, and
// only while the look has a background to show.

const mocks = vi.hoisted(() => ({
  tokens: null as AppThemeTokens | null,
  layer: null as CabinetBackdropLayerProps | null,
  segment: null as string | null,
}))

vi.mock('next/navigation', () => ({
  usePathname: () => '/chats/x',
  useSelectedLayoutSegment: () => mocks.segment,
}))
vi.mock('@/app/(protected)/app/actions', () => ({ signOut: vi.fn() }))
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: vi.fn() }))
vi.mock('@/components/billing/credit-ring', () => ({ CreditRing: () => null }))
vi.mock('@repo/ui/providers', () => ({
  useAppearance: () => {
    if (!mocks.tokens) throw new Error('useAppearance must be used inside UiProvider')
    return {
      version: 1,
      tokens: mocks.tokens,
      isDefault: false,
      setAppearance: () => {},
      preview: () => {},
      previewing: false,
    }
  },
  useThemePreference: () => ({ preference: 'dark', setPreference: () => {} }),
}))
vi.mock('@repo/ui/backdrop', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CabinetBackdropLayer: (props: CabinetBackdropLayerProps) => {
    mocks.layer = props
    return <div data-testid="layer" />
  },
}))

const overlay = { dim: 0, vignette: 0, grain: 0, tint: null, tintStrength: 0 }
const drift: BackdropTokens = {
  kind: 'gradient',
  type: 'linear',
  angle: 135,
  center: 'center',
  stops: { light: ['#f3e7d5', '#c2410c'], dark: ['#241710', '#c2410c'] },
  drift: 'slow',
  overlay,
}

const look = (wallpaper: boolean, backdrop: BackdropTokens = drift): AppThemeTokens => ({
  ...defaultAppThemeTokens,
  chat: { ...defaultAppThemeTokens.chat, wallpaper },
  backdrop,
})

function Chat() {
  const wallpaper = useChatWallpaper()
  return <div {...(wallpaper ? { [CHAT_WALLPAPER_ATTRIBUTE]: '' } : {})}>Чат</div>
}

const user = { name: 'Анна', lastName: 'Иванова', email: 'anna@example.ru' }
const showShell = () =>
  render(
    <ChatsShell user={user}>
      <Chat />
    </ChatsShell>,
  )
const frame = () => document.querySelector<HTMLElement>('[data-cabinet-shell]')!
const backdrop = () => document.querySelector<HTMLElement>('[data-cabinet-backdrop]')
const narrow = (matches: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: matches && query.startsWith('(max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )

beforeEach(() => {
  mocks.tokens = null
  mocks.layer = null
  mocks.segment = 'b6a1f0de-7d6e-4b8e-9a43-1d3f5c2e8a10'
  window.localStorage.clear()
  resetDeviceMotionForTests()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('«Фон в чате» in the shell', () => {
  it('draws the background at every width behind an open chat and marks the frame', () => {
    mocks.tokens = look(true)
    showShell()
    expect(frame()).toHaveAttribute('data-wallpaper')
    expect(backdrop()).toHaveAttribute('data-cabinet-backdrop', 'phone')
    expect(document.querySelector(`[${CHAT_WALLPAPER_ATTRIBUTE}]`)).not.toBeNull()
  })

  it('holds the drift of a gradient below `md`: a still frame there', () => {
    const spy = narrow(true)
    mocks.tokens = look(true)
    showShell()
    expect(mocks.layer?.pauses).toEqual(['narrow'])
    spy.mockRestore()
  })

  it('leaves a new chat, the root of «Чаты» and a look without it as they were', () => {
    for (const segment of ['new', null]) {
      mocks.segment = segment
      mocks.tokens = look(true)
      showShell()
      expect(frame()).not.toHaveAttribute('data-wallpaper')
      expect(backdrop()).toHaveAttribute('data-cabinet-backdrop', '')
      cleanup()
    }
    mocks.tokens = look(false)
    showShell()
    expect(frame()).not.toHaveAttribute('data-wallpaper')
    expect(document.querySelector(`[${CHAT_WALLPAPER_ATTRIBUTE}]`)).toBeNull()
    cleanup()
    // A solid background is the ground of the window mode: there is no layer to show.
    mocks.tokens = look(true, defaultAppThemeTokens.backdrop)
    showShell()
    expect(frame()).not.toHaveAttribute('data-wallpaper')
    expect(backdrop()).toBeNull()
    expect(document.querySelector(`[${CHAT_WALLPAPER_ATTRIBUTE}]`)).toBeNull()
  })
})
