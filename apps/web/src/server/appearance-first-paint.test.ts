import { defaultAppThemeTokens } from '@repo/ui/theme'
import { describe, expect, it, vi } from 'vitest'

import {
  PLATFORM_FIRST_PAINT,
  readFirstPaintAppearance,
  themeColorsOf,
  themePreferenceOf,
  type FirstPaintDependencies,
} from './appearance-first-paint'

// И6 (docs/plan/109-appearance.md): whatever breaks, the first paint is the platform's look and
// never an exception of the page.

const USER = '0199a000-0000-7000-8000-0000000000a1'
const IMAGE = '0199a000-0000-7000-8000-0000000000b1'

function deps(overrides: Partial<FirstPaintDependencies> = {}) {
  const log = vi.fn()
  const all: FirstPaintDependencies = {
    safeCookie: async () => undefined,
    userId: async () => USER,
    readAppearance: async () => ({
      spec: { v: 1, preset: 'forest', scheme: 'dark' },
      version: 4,
      storedInvalid: false,
    }),
    imageOf: async () => null,
    log,
    ...overrides,
  }
  return { all, log }
}

describe('firstPaintAppearance', () => {
  it('paints the account’s look with its version and kept scheme', async () => {
    const { all } = deps()
    const look = await readFirstPaintAppearance(all)
    expect(look).toMatchObject({ version: 4, scheme: 'dark', isDefault: false, safe: false })
    expect(look?.tokens).not.toEqual(defaultAppThemeTokens)
    expect(themeColorsOf(look)).toEqual({
      light: look?.tokens.light.ground,
      dark: look?.tokens.dark.ground,
    })
  })

  it('gives the platform’s look when the database throws, and logs no ids', async () => {
    const { all, log } = deps({
      readAppearance: async () => {
        throw new Error(`connection refused for ${USER}`)
      },
    })
    await expect(readFirstPaintAppearance(all)).resolves.toBeNull()
    expect(log).toHaveBeenCalledWith('[appearance] appearance_read_failed')
    expect(JSON.stringify(log.mock.calls)).not.toContain(USER)
  })

  it('gives the platform’s look when the read takes longer than its budget', async () => {
    const { all, log } = deps({
      readAppearance: () => new Promise(() => undefined),
      timeoutMs: 20,
    })
    await expect(readFirstPaintAppearance(all)).resolves.toBeNull()
    expect(log).toHaveBeenCalledWith('[appearance] appearance_read_failed')
  })

  it('gives the platform’s look when the session cannot be read or there is none', async () => {
    const failing = deps({
      userId: async () => {
        throw new Error('db down')
      },
    })
    await expect(readFirstPaintAppearance(failing.all)).resolves.toBeNull()
    await expect(
      readFirstPaintAppearance(deps({ userId: async () => null }).all),
    ).resolves.toBeNull()
  })

  it.each([
    ['a CSS break-out', { v: 1, colors: { accent: 'red;}</style><script>' } }],
    ['an unknown key', { v: 1, css: 'x' }],
    ['not an object', '"x"'],
  ])('reads %s as the platform’s look without repeating it', async (_name, spec) => {
    const { all, log } = deps({
      readAppearance: async () => ({ spec, version: 2, storedInvalid: false }),
    })
    await expect(readFirstPaintAppearance(all)).resolves.toBeNull()
    expect(log).toHaveBeenCalledWith('[appearance] appearance_spec_invalid')
    expect(JSON.stringify(log.mock.calls)).not.toContain('script')
  })

  it('reads a row marked invalid by the database as the platform’s look', async () => {
    const { all } = deps({
      readAppearance: async () => ({ spec: { v: 1 }, version: 2, storedInvalid: true }),
    })
    await expect(readFirstPaintAppearance(all)).resolves.toBeNull()
  })

  it('switches the look off in the safe mode without reading the database', async () => {
    const readAppearance = vi.fn()
    const { all } = deps({ safeCookie: async () => '1', readAppearance })
    const look = await readFirstPaintAppearance(all)
    expect(look).toEqual({ ...PLATFORM_FIRST_PAINT, safe: true })
    expect(readAppearance).not.toHaveBeenCalled()
    expect(themeColorsOf(look)).toBeNull()
  })

  it.each(['0', 'true', '1; Path=/', '<script>'])(
    'takes a safe cookie of %j as no safe mode',
    async (value) => {
      const look = await readFirstPaintAppearance(deps({ safeCookie: async () => value }).all)
      expect(look).toMatchObject({ safe: false, version: 4 })
    },
  )

  it('paints someone else’s picture as a solid ground and the user’s by its address', async () => {
    const spec = { v: 1, background: { kind: 'image', imageId: IMAGE } }
    const imageOf = vi.fn(async () => null)
    const foreign = await readFirstPaintAppearance(
      deps({ readAppearance: async () => ({ spec, version: 2, storedInvalid: false }), imageOf })
        .all,
    )
    expect(imageOf).toHaveBeenCalledWith(USER, IMAGE)
    expect(foreign?.tokens.backdrop.kind).toBe('solid')

    const own = await readFirstPaintAppearance(
      deps({
        readAppearance: async () => ({ spec, version: 2, storedInvalid: false }),
        imageOf: async () => ({ swatches: ['#335577'], average: '#556677' }),
      }).all,
    )
    expect(own?.tokens.backdrop).toMatchObject({
      kind: 'image',
      src: `/api/appearance/images/${USER}/${IMAGE}.webp`,
    })
  })

  it('names no colour of the address bar for the platform’s look', async () => {
    const look = await readFirstPaintAppearance(
      deps({ readAppearance: async () => ({ spec: { v: 1 }, version: 0, storedInvalid: false }) })
        .all,
    )
    expect(look).toMatchObject({ isDefault: true, version: 0 })
    expect(themeColorsOf(look)).toBeNull()
    expect(themeColorsOf(null)).toBeNull()
  })

  it('keeps a scheme of the account over the theme cookie, and reads a garbage cookie as system', async () => {
    const look = await readFirstPaintAppearance(deps().all)
    expect(themePreferenceOf(look, 'light')).toBe('dark')
    const device = await readFirstPaintAppearance(
      deps({
        readAppearance: async () => ({
          spec: { v: 1, scheme: 'device' },
          version: 3,
          storedInvalid: false,
        }),
      }).all,
    )
    expect(themePreferenceOf(device, 'light')).toBe('light')
    for (const garbage of ['<script>', 'dark; Path=/', '', undefined])
      expect(themePreferenceOf(device, garbage)).toBe('system')
    expect(themePreferenceOf(null, '"}</style>')).toBe('system')
    expect(themePreferenceOf({ ...PLATFORM_FIRST_PAINT, safe: true }, 'dark')).toBe('dark')
  })
})
