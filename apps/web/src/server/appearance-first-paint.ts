import 'server-only'

import { appearanceImageOwned, prisma, userAppearanceOf } from '@repo/db'
import { withTimeout } from '@repo/domain'
import {
  appearanceSpecSchema,
  resolveAppearance,
  resolvedAppearanceSchema,
  type AppearanceImageFacts,
  type AppearanceScheme,
  type AppearanceSpec,
} from '@repo/domain/appearance'
import {
  defaultAppThemeTokens,
  parseThemePreference,
  type AppThemeTokens,
  type ThemePreference,
} from '@repo/ui/theme'
import { cookies } from 'next/headers'
import { unstable_rethrow } from 'next/navigation'
import { cache } from 'react'

import { APPEARANCE_SAFE_COOKIE } from '@/lib/appearance/safe-mode'
import { appearanceImageSrc, toThemeTokens } from '@/lib/appearance/to-theme-tokens'
import { getSession } from '@/lib/session'

// The look of the account in the first HTML of the cabinet (docs/plan/109-appearance.md, §E.5).
// Never throws: a broken database, a slow one, a stored spec that is not one, a cookie set from a
// page of `*.pages`, someone else's picture — every one of them gives the platform's look (И6), and
// AppearanceBridge paints the account's look after hydration when it can.

/** What the first paint of the cabinet takes. */
export interface FirstPaintAppearance {
  /** The version of the row; 0 — none, or the safe mode. */
  version: number
  /** `device` — the `theme` cookie decides; otherwise the scheme kept on the account. */
  scheme: AppearanceScheme
  tokens: AppThemeTokens
  isDefault: boolean
  /** `/appearance-safe` switched the look off in this browser session. */
  safe: boolean
}

/** One read of the database for the first paint at most; past it the platform's look. */
export const FIRST_PAINT_TIMEOUT_MS = 300

export const PLATFORM_FIRST_PAINT: FirstPaintAppearance = Object.freeze({
  version: 0,
  scheme: 'device',
  tokens: defaultAppThemeTokens,
  isDefault: true,
  safe: false,
})

export interface FirstPaintDependencies {
  safeCookie: () => Promise<string | undefined>
  userId: () => Promise<string | null>
  readAppearance: (
    userId: string,
  ) => Promise<{ spec: unknown; version: number; storedInvalid: boolean }>
  imageOf: (userId: string, imageId: string) => Promise<AppearanceImageFacts | null>
  log: (line: string) => void
  timeoutMs?: number
}

async function readLook(
  deps: FirstPaintDependencies,
  userId: string,
): Promise<{
  spec: AppearanceSpec
  version: number
  images: Map<string, AppearanceImageFacts>
} | null> {
  const row = await deps.readAppearance(userId)
  const parsed = appearanceSpecSchema.safeParse(row.spec)
  if (row.storedInvalid || !parsed.success) {
    deps.log('[appearance] appearance_spec_invalid')
    return null
  }
  const spec = parsed.data
  const images = new Map<string, AppearanceImageFacts>()
  // Only the user's own picture: by its id and the user's (§0.2).
  if (spec.background?.kind === 'image') {
    const image = await deps.imageOf(userId, spec.background.imageId)
    if (image) images.set(spec.background.imageId, image)
  }
  return { spec, version: row.version, images }
}

/** The first paint with injected reads: the testable body of `firstPaintAppearance`. */
export async function readFirstPaintAppearance(
  deps: FirstPaintDependencies,
): Promise<FirstPaintAppearance | null> {
  try {
    if ((await deps.safeCookie()) === '1') return { ...PLATFORM_FIRST_PAINT, safe: true }
  } catch (error) {
    unstable_rethrow(error)
    return null
  }

  let userId: string | null
  try {
    userId = await deps.userId()
  } catch (error) {
    unstable_rethrow(error)
    return null
  }
  if (userId === null) return null

  let look: Awaited<ReturnType<typeof readLook>>
  try {
    look = await withTimeout(
      readLook(deps, userId),
      deps.timeoutMs ?? FIRST_PAINT_TIMEOUT_MS,
      'appearance read timed out',
    )
  } catch (error) {
    unstable_rethrow(error)
    // Never an id or a value: only that the read failed.
    deps.log('[appearance] appearance_read_failed')
    return null
  }
  if (look === null) return null

  try {
    const resolved = resolvedAppearanceSchema.parse(
      resolveAppearance(look.spec, { images: look.images }),
    )
    const tokens = toThemeTokens(resolved, {
      imageSrc: (imageId) =>
        look.images.has(imageId) ? appearanceImageSrc(userId, imageId) : null,
    })
    return {
      version: look.version,
      scheme: resolved.scheme,
      tokens,
      isDefault: resolved.isDefault,
      safe: false,
    }
  } catch {
    deps.log('[appearance] appearance_resolve_rejected')
    return null
  }
}

const liveDependencies: FirstPaintDependencies = {
  safeCookie: async () => (await cookies()).get(APPEARANCE_SAFE_COOKIE)?.value,
  userId: async () => (await getSession())?.user.id ?? null,
  readAppearance: (userId) => userAppearanceOf(prisma, userId),
  imageOf: (userId, imageId) => appearanceImageOwned(prisma, { userId, imageId }),
  log: (line) => console.error(line),
}

/**
 * The look of the signed-in account for this request, once (React cache): the layout and its
 * viewport share one read. null — the platform's look (no session, a failure, a timeout).
 */
export const firstPaintAppearance = cache((): Promise<FirstPaintAppearance | null> =>
  readFirstPaintAppearance(liveDependencies),
)

/** The colour of the address bar of the look per scheme: its `ground`. */
export function themeColorsOf(
  look: FirstPaintAppearance | null,
): { light: string; dark: string } | null {
  if (!look || look.isDefault || look.safe) return null
  return { light: look.tokens.light.ground, dark: look.tokens.dark.ground }
}

/**
 * The colour mode of the first paint (§E.5): a scheme kept on the account wins over this browser's
 * `theme` cookie; `device`, no look or the safe mode — the cookie, where anything unknown is `system`.
 */
export function themePreferenceOf(
  look: FirstPaintAppearance | null,
  themeCookie: string | undefined,
): ThemePreference {
  if (look && !look.safe && look.scheme !== 'device') return look.scheme
  return parseThemePreference(themeCookie)
}
