import { act, fireEvent, render } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BackdropOverlay, BackdropTokens } from './backdrop-tokens.ts'
import { CabinetBackdropLayer } from './cabinet-backdrop-layer.tsx'
import type { MotionEngineState } from './motion/engine.ts'
import type { MotionRenderer, RendererModule } from './motion/renderer.ts'

const none: BackdropOverlay = { dim: 0, vignette: 0, grain: 0, tint: null, tintStrength: 0 }
const solid: BackdropTokens = { kind: 'solid', color: { light: '#f3e7d5', dark: '#241710' } }
const SRC =
  '/api/appearance/images/0b6f3c1e-8a1d-4c55-9a51-7c1d2b3e4f50/5e7a9c2d-1b3f-4e6a-8c9d-0a1b2c3d4e5f.webp'
const image: BackdropTokens = {
  kind: 'image',
  src: SRC,
  average: '#806040',
  fit: 'contain',
  focusX: 30,
  focusY: 70,
  blur: 8,
  grayscale: true,
  overlay: { ...none, dim: 0.2, tint: { light: '#ff6b24', dark: '#ffb86b' }, tintStrength: 0.2 },
}
const motion: BackdropTokens = {
  kind: 'motion',
  preset: 'waves',
  colors: { light: ['#fff8ec', '#ff6b24'], dark: ['#241710', '#ff6b24'] },
  speed: 0.5,
  intensity: 0.6,
  scale: 1,
  cursor: false,
  overlay: none,
}

let idle: Array<() => void>
let renderer: MotionRenderer
let loadRenderer: (preset: string) => Promise<RendererModule>

function layer(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>('[data-backdrop-layer]')
  if (!element) throw new Error('The backdrop layer is missing')
  return element
}

beforeEach(() => {
  idle = []
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => Object.assign(new EventTarget(), { matches: false, media: query })),
  )
  vi.stubGlobal(
    'requestIdleCallback',
    vi.fn((callback: () => void) => idle.push(callback)),
  )
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const canvas = document.createElement('canvas')
  renderer = {
    kind: 'webgl',
    fps: 30,
    element: canvas,
    canvas,
    resize: vi.fn(),
    draw: vi.fn(),
    setPlaying: vi.fn(),
    restore: vi.fn(() => true),
    dispose: vi.fn(),
  }
  loadRenderer = vi.fn(async () => ({ createRenderer: () => renderer }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('CabinetBackdropLayer', () => {
  it('is a presentational layer that never takes a pointer', () => {
    const { container } = render(<CabinetBackdropLayer backdrop={solid} scheme="light" />)
    const root = layer(container)
    expect(root).toHaveAttribute('aria-hidden', 'true')
    expect(root).toHaveAttribute('role', 'presentation')
    expect(root).toHaveAttribute('data-backdrop-layer', 'cabinet')
    expect(root).toHaveAttribute('data-backdrop-kind', 'solid')
    const style = getComputedStyle(root)
    expect(style.position).toBe('fixed')
    expect(style.pointerEvents).toBe('none')
    expect(
      getComputedStyle(root.querySelector('[data-backdrop-base]') as Element).backgroundColor,
    ).toBe('rgb(243, 231, 213)')
    expect(root.querySelectorAll('[data-backdrop-overlay]')).toHaveLength(0)
  })

  it('sits inside the chat card in the chat variant', () => {
    const { container } = render(
      <CabinetBackdropLayer backdrop={solid} scheme="dark" variant="contained" />,
    )
    expect(getComputedStyle(layer(container)).position).toBe('absolute')
    expect(
      getComputedStyle(layer(container).querySelector('[data-backdrop-base]') as Element)
        .backgroundColor,
    ).toBe('rgb(36, 23, 16)')
  })

  it('stops the gradient drift under the account’s reduced motion', () => {
    const drifting: BackdropTokens = {
      kind: 'gradient',
      type: 'linear',
      angle: 160,
      center: 'center',
      stops: { light: ['#f3e7d5', '#ffb86b'], dark: ['#241710', '#a63d12'] },
      drift: 'slow',
      overlay: none,
    }
    const base = (container: HTMLElement) =>
      getComputedStyle(layer(container).querySelector('[data-backdrop-base]') as Element)
    const moving = render(<CabinetBackdropLayer backdrop={drifting} scheme="light" />)
    expect(base(moving.container).getPropertyValue('will-change')).toBe('transform')
    moving.unmount()
    const still = render(<CabinetBackdropLayer backdrop={drifting} scheme="light" reducedMotion />)
    expect(base(still.container).getPropertyValue('will-change')).not.toBe('transform')
  })

  it('renders nothing for tokens that break the grammar', () => {
    const broken = { kind: 'solid', color: { light: 'red;}', dark: '#000000' } } as BackdropTokens
    const { container } = render(<CabinetBackdropLayer backdrop={broken} scheme="light" />)
    expect(container.querySelector('[data-backdrop-layer]')).toBeNull()
  })

  it('shows an image over its average colour, with static filters and overlays', () => {
    const { container } = render(<CabinetBackdropLayer backdrop={image} scheme="system" />)
    const root = layer(container)
    const img = root.querySelector('img')
    expect(img).toHaveAttribute('src', SRC)
    expect(img).toHaveAttribute('alt', '')
    expect(img).not.toHaveAttribute('data-loaded')
    const style = getComputedStyle(img as Element)
    expect(style.objectFit).toBe('contain')
    expect(style.objectPosition).toBe('30% 70%')
    expect(style.filter).toBe('blur(8px) grayscale(1)')
    expect(style.opacity).toBe('0')
    fireEvent.load(img as Element)
    expect(img).toHaveAttribute('data-loaded')
    expect(getComputedStyle(img as Element).opacity).toBe('1')
    expect(
      [...root.querySelectorAll('[data-backdrop-overlay]')].map((node) =>
        node.getAttribute('data-backdrop-overlay'),
      ),
    ).toEqual(['tint', 'dim'])
  })

  it('serves the poster from the server without a canvas or a renderer', () => {
    const html = renderToStaticMarkup(<CabinetBackdropLayer backdrop={motion} scheme="light" />)
    expect(html).toContain('data-backdrop-motion="waves"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('<canvas')
    expect(html).not.toContain('<style')
  })

  it('starts the renderer after idle time and follows the caller’s pauses', async () => {
    const onEngineState = vi.fn<(state: MotionEngineState) => void>()
    const { container, rerender } = render(
      <CabinetBackdropLayer
        backdrop={motion}
        scheme="light"
        loadRenderer={loadRenderer}
        onEngineState={onEngineState}
      />,
    )
    expect(onEngineState).toHaveBeenLastCalledWith({ kind: 'poster', reasons: [] })
    expect(loadRenderer).not.toHaveBeenCalled()
    await act(async () => {
      idle.shift()?.()
    })
    expect(loadRenderer).toHaveBeenCalledWith('waves')
    expect(onEngineState).toHaveBeenLastCalledWith({ kind: 'running' })
    expect(layer(container)).toHaveAttribute('data-motion-state', 'running')
    expect(container.querySelector('canvas')).toBe(renderer.element)

    rerender(
      <CabinetBackdropLayer
        backdrop={motion}
        scheme="light"
        loadRenderer={loadRenderer}
        onEngineState={onEngineState}
        pauses={['user']}
      />,
    )
    expect(onEngineState).toHaveBeenLastCalledWith({ kind: 'paused', reasons: ['user'] })
    rerender(
      <CabinetBackdropLayer
        backdrop={motion}
        scheme="light"
        loadRenderer={loadRenderer}
        onEngineState={onEngineState}
        pauses={[]}
      />,
    )
    expect(onEngineState).toHaveBeenLastCalledWith({ kind: 'running' })
  })

  it('keeps the poster under the account’s reduced motion', async () => {
    const onEngineState = vi.fn<(state: MotionEngineState) => void>()
    render(
      <CabinetBackdropLayer
        backdrop={motion}
        scheme="light"
        reducedMotion
        loadRenderer={loadRenderer}
        onEngineState={onEngineState}
      />,
    )
    await act(async () => {
      idle.shift()?.()
    })
    expect(loadRenderer).not.toHaveBeenCalled()
    expect(onEngineState).toHaveBeenLastCalledWith({ kind: 'poster', reasons: ['reduced-motion'] })
  })

  it('frees the engine on unmount', async () => {
    const { unmount } = render(
      <CabinetBackdropLayer backdrop={motion} scheme="light" loadRenderer={loadRenderer} />,
    )
    await act(async () => {
      idle.shift()?.()
    })
    unmount()
    expect(renderer.dispose).toHaveBeenCalledWith({ lose: true })
  })
})
