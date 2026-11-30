// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import type {
  BackdropTokens,
  CabinetBackdropLayerProps,
  MotionEngineState,
} from '@repo/ui/backdrop'
import { defaultAppThemeTokens, type AppThemeTokens } from '@repo/ui/theme'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useBackdropMotion as useBackdropControl } from '@/components/appearance/backdrop-motion'
import { CabinetShell } from '@/components/application/cabinet-shell'

import { backdropPauseText } from './backdrop-pause-button'
import { BACKDROP_DEVICE_KEY, resetDeviceMotionForTests } from './device-motion'

const mocks = vi.hoisted(() => ({
  tokens: null as AppThemeTokens | null,
  layer: null as CabinetBackdropLayerProps | null,
  pathname: '/chats',
}))

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }))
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

const user = { name: 'Анна', lastName: 'Иванова', email: 'anna@example.ru' }
const overlay = { dim: 0, vignette: 0, grain: 0, tint: null, tintStrength: 0 }
const motion: BackdropTokens = {
  kind: 'motion',
  preset: 'aurora',
  colors: { light: ['#f3e7d5', '#c2410c'], dark: ['#241710', '#c2410c'] },
  speed: 0.5,
  intensity: 0.6,
  scale: 1,
  cursor: false,
  overlay,
}
const pattern: BackdropTokens = {
  kind: 'pattern',
  pattern: 'dots',
  ink: { light: '#241710', dark: '#f3e7d5' },
  base: { light: '#f3e7d5', dark: '#241710' },
  scale: 24,
  weight: 1,
  strength: 0.08,
  angle: 0,
  overlay,
}

const withBackdrop = (backdrop: BackdropTokens): AppThemeTokens => ({
  ...defaultAppThemeTokens,
  backdrop,
})

const seen = { control: null as ReturnType<typeof useBackdropControl> }

/** What «Оформление» and `/themes` read of the pause. */
function ControlProbe() {
  const control = useBackdropControl()
  useEffect(() => {
    seen.control = control
  })
  return null
}

const showShell = () =>
  render(
    <CabinetShell user={user} skipTarget="content">
      <main id="content">Содержимое</main>
      <ControlProbe />
    </CabinetShell>,
  )

const frame = () => document.querySelector<HTMLElement>('[data-cabinet-shell]')!
const card = () => document.querySelector<HTMLElement>('[data-cabinet-content]')!
const report = (state: MotionEngineState) => act(() => mocks.layer!.onEngineState!(state))

beforeEach(() => {
  mocks.tokens = null
  mocks.layer = null
  window.localStorage.clear()
  resetDeviceMotionForTests()
})

describe('the window mode (plan 109, §B.4 item 1)', () => {
  it('stays as today outside UiProvider and with a solid background', () => {
    showShell()
    expect(frame()).not.toHaveAttribute('data-backdrop')
    expect(card()).not.toHaveAttribute('tabindex')
    expect(card()).not.toHaveAttribute('role')
    expect(screen.queryByTestId('layer')).toBeNull()

    mocks.tokens = defaultAppThemeTokens
    showShell()
    expect(document.querySelectorAll('[data-backdrop]')).toHaveLength(0)
    expect(screen.queryByTestId('layer')).toBeNull()
  })
})

describe('a background in the content card (plan 109, §J, Оф32)', () => {
  it('marks the frame, puts the backdrop first, and the card still scrolls with the window', () => {
    mocks.tokens = withBackdrop(pattern)
    showShell()
    expect(frame()).toHaveAttribute('data-backdrop', 'layered')
    expect(frame().firstElementChild).toHaveAttribute('data-cabinet-backdrop')
    // No region of its own to scroll: a change of the background never moves the page.
    expect(card()).not.toHaveAttribute('tabindex')
    expect(screen.queryByRole('region', { name: 'Содержимое' })).toBeNull()
    expect(mocks.layer?.backdrop).toBe(pattern)
    expect(mocks.layer?.scheme).toBe('dark')
    expect(mocks.layer?.pauses).toEqual([])
    // A still background has nothing to pause.
    expect(screen.queryByRole('button', { name: backdropPauseText.pause })).toBeNull()
  })

  it('passes the device record to the engine and stores the governor giving up', () => {
    window.localStorage.setItem(BACKDROP_DEVICE_KEY, JSON.stringify({ motion: 'on', paused: true }))
    mocks.tokens = withBackdrop(motion)
    showShell()
    expect(mocks.layer?.pauses).toEqual(['user'])
    expect(mocks.layer?.touchMotion).toBe(true)
    act(() => mocks.layer!.onEconomy!())
    expect(JSON.parse(window.localStorage.getItem(BACKDROP_DEVICE_KEY)!)).toEqual({
      motion: 'on',
      paused: true,
      economy: 'auto',
    })
    expect(mocks.layer?.pauses).toEqual(['user', 'economy'])
  })
})

describe('the pause of a moving background (plan 109, §B.5, WCAG 2.2.2)', () => {
  it('stops and starts the motion and keeps the choice on the device', () => {
    mocks.tokens = withBackdrop(motion)
    showShell()
    report({ kind: 'running' })
    const stop = screen.getByRole('button', { name: backdropPauseText.pause })
    expect(stop).toHaveAttribute('aria-pressed', 'false')
    expect(stop.closest('[data-appearance-locked]')).not.toBeNull()

    fireEvent.click(stop)
    expect(mocks.layer?.pauses).toEqual(['user'])
    report({ kind: 'paused', reasons: ['user'] })
    const start = screen.getByRole('button', { name: backdropPauseText.pause })
    expect(start).toHaveAttribute('aria-pressed', 'true')
    expect(start).toHaveAttribute('title', backdropPauseText.play)
    expect(JSON.parse(window.localStorage.getItem(BACKDROP_DEVICE_KEY)!).paused).toBe(true)

    fireEvent.click(start)
    expect(mocks.layer?.pauses).toEqual([])
  })

  it('is not offered while something else than the viewer holds the motion', () => {
    mocks.tokens = withBackdrop(motion)
    showShell()
    report({ kind: 'paused', reasons: ['touch-default'] })
    expect(screen.queryByRole('button', { name: backdropPauseText.pause })).toBeNull()
    report({ kind: 'static-fallback', cause: 'governor' })
    expect(screen.queryByRole('button', { name: backdropPauseText.pause })).toBeNull()
    report({ kind: 'poster', reasons: [] })
    expect(screen.getByRole('button', { name: backdropPauseText.pause })).toBeTruthy()
  })

  it('gives «Оформление» and `/themes` the same pause', () => {
    mocks.tokens = withBackdrop(motion)
    showShell()
    report({ kind: 'running' })
    expect(seen.control).toMatchObject({ running: true, paused: false })
    act(() => seen.control!.setPaused(true))
    expect(mocks.layer?.pauses).toEqual(['user'])
    expect(screen.getByRole('button', { name: backdropPauseText.pause })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    report({ kind: 'paused', reasons: ['reduced-motion'] })
    expect(seen.control?.running).toBe(false)
  })
})

describe('the gradient drift on a touch screen (plan 109, §B.3, Оф12)', () => {
  const drift: BackdropTokens = {
    kind: 'gradient',
    type: 'linear',
    angle: 135,
    center: 'center',
    stops: { light: ['#f3e7d5', '#c2410c'], dark: ['#241710', '#c2410c'] },
    drift: 'slow',
    overlay,
  }
  const touchScreen = (coarse: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: coarse && query === '(pointer: coarse)',
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )

  it('holds the drift and offers no pause until the device allows motion', () => {
    const spy = touchScreen(true)
    mocks.tokens = withBackdrop(drift)
    showShell()
    expect(mocks.layer?.pauses).toEqual(['touch-default'])
    expect(screen.queryByRole('button', { name: backdropPauseText.pause })).toBeNull()
    spy.mockRestore()
  })

  it('lets the drift move where the viewer allowed it', () => {
    const spy = touchScreen(true)
    window.localStorage.setItem(
      BACKDROP_DEVICE_KEY,
      JSON.stringify({ motion: 'on', paused: false }),
    )
    mocks.tokens = withBackdrop(drift)
    showShell()
    expect(mocks.layer?.pauses).toEqual([])
    expect(screen.getByRole('button', { name: backdropPauseText.pause })).toBeTruthy()
    spy.mockRestore()
  })
})
