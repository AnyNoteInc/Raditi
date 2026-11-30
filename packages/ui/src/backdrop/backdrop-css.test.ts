import { describe, expect, it } from 'vitest'

import { backdropCss } from './backdrop-css.ts'
import type { BackdropOverlay, BackdropTokens } from './backdrop-tokens.ts'
import { posterCss } from './poster.ts'

const none: BackdropOverlay = { dim: 0, vignette: 0, grain: 0, tint: null, tintStrength: 0 }

const gradient = (over: Partial<Extract<BackdropTokens, { kind: 'gradient' }>> = {}) =>
  ({
    kind: 'gradient',
    type: 'linear',
    angle: 160,
    center: 'center',
    stops: { light: ['#f3e7d5', '#ffb86b'], dark: ['#241710', '#a63d12'] },
    drift: 'off',
    overlay: none,
    ...over,
  }) satisfies BackdropTokens

const pattern = (over: Partial<Extract<BackdropTokens, { kind: 'pattern' }>> = {}) =>
  ({
    kind: 'pattern',
    pattern: 'dots',
    ink: { light: '#241710', dark: '#fff1de' },
    base: { light: '#f3e7d5', dark: '#241710' },
    scale: 24,
    weight: 1,
    strength: 0.08,
    angle: 0,
    overlay: none,
    ...over,
  }) satisfies BackdropTokens

const motion = (over: Partial<Extract<BackdropTokens, { kind: 'motion' }>> = {}) =>
  ({
    kind: 'motion',
    preset: 'aurora',
    colors: { light: ['#fff8ec', '#ff6b24', '#ffc547'], dark: ['#241710', '#ff6b24', '#ffc547'] },
    speed: 0.5,
    intensity: 0.6,
    scale: 1,
    cursor: false,
    overlay: none,
    ...over,
  }) satisfies BackdropTokens

const image = (over: Partial<Extract<BackdropTokens, { kind: 'image' }>> = {}) =>
  ({
    kind: 'image',
    src: '/api/appearance/images/0b6f3c1e-8a1d-4c55-9a51-7c1d2b3e4f50/5e7a9c2d-1b3f-4e6a-8c9d-0a1b2c3d4e5f.webp',
    average: '#806040',
    fit: 'cover',
    focusX: 50,
    focusY: 50,
    blur: 0,
    grayscale: false,
    overlay: none,
    ...over,
  }) satisfies BackdropTokens

describe('backdropCss', () => {
  it('paints a solid colour per scheme without overlays', () => {
    const tokens: BackdropTokens = { kind: 'solid', color: { light: '#f3e7d5', dark: '#241710' } }
    expect(backdropCss(tokens, 'light')).toEqual({
      solid: '#f3e7d5',
      layer: { backgroundColor: '#f3e7d5' },
      drift: false,
      overlays: { tint: null, dim: null, vignette: null, grain: null },
    })
    expect(backdropCss(tokens, 'dark')?.layer.backgroundColor).toBe('#241710')
  })

  it('builds each gradient type from the stops of the scheme', () => {
    expect(backdropCss(gradient(), 'light')?.layer).toEqual({
      backgroundColor: '#f3e7d5',
      backgroundImage: 'linear-gradient(160deg, #f3e7d5 0%, #ffb86b 100%)',
    })
    expect(backdropCss(gradient({ type: 'radial', center: 'top-left' }), 'dark')?.layer).toEqual({
      backgroundColor: '#241710',
      backgroundImage: 'radial-gradient(farthest-corner at 0% 0%, #241710 0%, #a63d12 100%)',
    })
    expect(
      backdropCss(gradient({ type: 'conic', angle: 45, center: 'bottom' }), 'light')?.layer
        .backgroundImage,
    ).toBe('conic-gradient(from 45deg at 50% 100%, #f3e7d5 0%, #ffb86b 50%, #f3e7d5 100%)')
  })

  it('spreads three stops evenly', () => {
    const tokens = gradient({
      stops: { light: ['#000000', '#808080', '#ffffff'], dark: ['#000000', '#808080', '#ffffff'] },
    })
    expect(backdropCss(tokens, 'light')?.layer.backgroundImage).toBe(
      'linear-gradient(160deg, #000000 0%, #808080 50%, #ffffff 100%)',
    )
  })

  it('stacks at most four radial gradients for a mesh', () => {
    const stops = ['#111111', '#222222', '#333333', '#444444']
    const css = backdropCss(
      gradient({ type: 'mesh', stops: { light: stops, dark: stops } }),
      'light',
    )
    const layers = css?.layer.backgroundImage?.match(/radial-gradient\(/g) ?? []
    expect(layers).toHaveLength(4)
    expect(css?.layer.backgroundImage).not.toMatch(/url\(|var\(/)
    expect(css?.layer.backgroundImage).toContain('rgba(17, 17, 17, 0.95)')
  })

  it('reports the slow drift of a gradient', () => {
    expect(backdropCss(gradient({ drift: 'slow' }), 'light')?.drift).toBe(true)
    expect(backdropCss(gradient(), 'light')?.drift).toBe(false)
  })

  it('draws every pattern with gradients and a tile size only', () => {
    const ink = 'rgba(36, 23, 16, 0.08)'
    expect(backdropCss(pattern(), 'light')?.layer).toEqual({
      backgroundColor: '#f3e7d5',
      backgroundImage: `radial-gradient(circle at 50% 50%, ${ink} 0px 1px, transparent 1.75px)`,
      backgroundSize: '24px 24px',
    })
    expect(
      backdropCss(pattern({ pattern: 'lines', weight: 2, angle: 15 }), 'light')?.layer,
    ).toEqual({
      backgroundColor: '#f3e7d5',
      backgroundImage: `repeating-linear-gradient(15deg, ${ink} 0px 2px, transparent 2px 24px)`,
    })
    expect(backdropCss(pattern({ pattern: 'grid' }), 'light')?.layer.backgroundImage).toBe(
      `repeating-linear-gradient(0deg, ${ink} 0px 1px, transparent 1px 24px), repeating-linear-gradient(90deg, ${ink} 0px 1px, transparent 1px 24px)`,
    )
    expect(backdropCss(pattern({ pattern: 'diagonal' }), 'light')?.layer.backgroundImage).toContain(
      'repeating-linear-gradient(45deg,',
    )
    const cross = backdropCss(pattern({ pattern: 'cross' }), 'light')?.layer.backgroundImage
    expect(cross).toContain('repeating-linear-gradient(45deg,')
    expect(cross).toContain('repeating-linear-gradient(135deg,')
    expect(backdropCss(pattern({ pattern: 'checks', scale: 16 }), 'dark')?.layer).toEqual({
      backgroundColor: '#241710',
      backgroundImage:
        'repeating-conic-gradient(rgba(255, 241, 222, 0.08) 0% 25%, transparent 0% 50%)',
      backgroundSize: '32px 32px',
    })
    for (const id of ['dots', 'grid', 'lines', 'diagonal', 'checks', 'cross'] as const) {
      const css = backdropCss(pattern({ pattern: id }), 'light')
      expect(css?.layer.backgroundImage).not.toMatch(/url\(|svg|var\(/i)
    }
  })

  it('builds the overlays from the scheme colours and clamped numbers', () => {
    const overlay: BackdropOverlay = {
      dim: 0.3,
      vignette: 0.2,
      grain: 0.04,
      tint: { light: '#ff6b24', dark: '#ffb86b' },
      tintStrength: 0.25,
    }
    const css = backdropCss(gradient({ overlay }), 'dark')
    expect(css?.overlays).toEqual({
      tint: { backgroundColor: '#ffb86b', opacity: 0.25 },
      dim: { backgroundColor: 'var(--mui-palette-background-default)', opacity: 0.3 },
      vignette: {
        backgroundImage:
          'radial-gradient(farthest-corner at 50% 50%, transparent 55%, var(--mui-palette-text-primary) 140%)',
        opacity: 0.2,
      },
      grain: {
        backgroundImage: 'url("/appearance/grain.png")',
        backgroundSize: '128px 128px',
        opacity: 0.04,
      },
    })
    expect(
      backdropCss(gradient({ overlay: { ...overlay, tintStrength: 0 } }), 'light')?.overlays.tint,
    ).toBeNull()
  })

  it('keeps the image itself out of CSS: only its average colour', () => {
    const css = backdropCss(image(), 'light')
    expect(css?.layer).toEqual({ backgroundColor: '#806040' })
    expect(css?.solid).toBe('#806040')
  })

  it('paints the poster of a motion backdrop', () => {
    const css = backdropCss(motion(), 'dark')
    expect(css?.solid).toBe('#241710')
    expect(css?.layer.backgroundColor).toBe('#241710')
    expect(css?.layer.backgroundImage).toContain('rgba(255, 107, 36,')
  })

  const injections: Array<[string, unknown]> = [
    [
      'style break-out',
      gradient({ stops: { light: ['#000000', '</style><script>'], dark: ['#000000', '#ffffff'] } }),
    ],
    [
      'declaration break-out',
      { kind: 'solid', color: { light: 'red;}body{x:1', dark: '#000000' } },
    ],
    [
      'url()',
      gradient({ stops: { light: ['url(//evil)', '#000000'], dark: ['#000000', '#ffffff'] } }),
    ],
    ['var()', { kind: 'solid', color: { light: 'var(--x)', dark: '#000000' } }],
    ['expression()', { kind: 'solid', color: { light: 'expression(alert(1))', dark: '#000000' } }],
    ['NUL', { kind: 'solid', color: { light: '#00000\0', dark: '#000000' } }],
    ['fullwidth hash', { kind: 'solid', color: { light: '＃000000', dark: '#000000' } }],
    ['8-digit hex', { kind: 'solid', color: { light: '#00000000', dark: '#000000' } }],
    ['3-digit hex', { kind: 'solid', color: { light: '#000', dark: '#000000' } }],
    ['upper-case hex', { kind: 'solid', color: { light: '#FFFFFF', dark: '#000000' } }],
    ['NaN', gradient({ angle: Number.NaN })],
    ['Infinity', pattern({ scale: Number.POSITIVE_INFINITY })],
    ['-Infinity', motion({ speed: Number.NEGATIVE_INFINITY })],
    ['1e309', pattern({ strength: Number('1e309') })],
    ['number as string', pattern({ scale: '24px' as unknown as number })],
    ['out of range', pattern({ scale: 500 })],
    ['negative opacity', gradient({ overlay: { ...none, dim: -1 } })],
    ['extra key', { kind: 'solid', color: { light: '#000000', dark: '#000000' }, css: 'x' }],
    [
      'nested extra key',
      { kind: 'solid', color: { light: '#000000', dark: '#000000', x: '#000000' } },
    ],
    ['unknown kind', { kind: 'video', src: 'https://example.com/a.mp4' }],
    ['unknown pattern', pattern({ pattern: 'svg' as 'dots' })],
    [
      'five stops',
      gradient({ stops: { light: Array(5).fill('#000000'), dark: ['#000000', '#ffffff'] } }),
    ],
    ['foreign image host', image({ src: 'https://evil.example/a.webp' })],
    [
      'image path traversal',
      image({ src: '/api/appearance/images/../../x/5e7a9c2d-1b3f-4e6a-8c9d-0a1b2c3d4e5f.webp' }),
    ],
    ['null', null],
    ['string', 'linear-gradient(red, blue)'],
  ]

  it.each(injections)('rejects %s', (_name, input) => {
    expect(backdropCss(input as BackdropTokens, 'light')).toBeNull()
    expect(backdropCss(input as BackdropTokens, 'dark')).toBeNull()
  })

  it('rejects an unknown scheme', () => {
    expect(backdropCss(gradient(), 'sepia' as 'light')).toBeNull()
  })

  it('never writes an exponent', () => {
    const css = backdropCss(gradient({ angle: 1e-7, overlay: { ...none, dim: 1e-7 } }), 'light')
    const text = JSON.stringify(css).replace(/#[0-9a-f]{6}/g, '')
    expect(text).not.toMatch(/\de[-+]?\d/)
    expect(css?.overlays.dim).toBeNull()
  })
})

describe('posterCss', () => {
  it('paints each preset from the same colours', () => {
    for (const preset of ['drift', 'aurora', 'waves', 'snow'] as const) {
      const poster = posterCss(motion({ preset }), 'light')
      expect(poster?.backgroundColor).toBe('#fff8ec')
      expect(poster?.backgroundImage).toMatch(/gradient\(/)
      expect(poster?.backgroundImage).not.toMatch(/url\(|var\(/)
    }
  })

  it('repeats the second colour when only two are given', () => {
    const poster = posterCss(
      motion({
        preset: 'drift',
        colors: { light: ['#000000', '#ff0000'], dark: ['#000000', '#ff0000'] },
      }),
      'light',
    )
    expect(poster?.backgroundImage).not.toContain('undefined')
    expect(poster?.backgroundImage?.match(/rgba\(255, 0, 0,/g)?.length).toBe(8)
  })

  it('rejects other kinds and broken tokens', () => {
    expect(posterCss(gradient(), 'light')).toBeNull()
    expect(posterCss(motion({ intensity: Number.NaN }), 'light')).toBeNull()
  })
})
