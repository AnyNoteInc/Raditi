import type {
  ResolvedAppearance,
  ResolvedBackground,
  ResolvedOverlay,
  ResolvedScheme,
} from '@repo/domain/appearance'
import type { AppThemeTokens, SchemeTokens } from '@repo/ui/theme'

// The resolved look of an account as `@repo/ui` takes it (docs/plan/109-appearance.md, §E.3,
// contracts §2): a copy, field for field where the names differ. The resolver's output is checked
// by `resolvedAppearanceSchema` (strict: no field of its own) before it comes here, and ui checks
// the tokens again with its own grammar. The only thing added is the address of a background
// picture: built from two uuids.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Where the cabinet reads an uploaded picture (§E.8); null unless both ids are lowercase uuids. */
export function appearanceImageSrc(userId: string, imageId: string): string | null {
  if (!UUID.test(userId) || !UUID.test(imageId)) return null
  return `/api/appearance/images/${userId}/${imageId}.webp`
}

export interface ToThemeTokensOptions {
  /** The address of the user's picture, or null — the background falls back to solid. */
  imageSrc: (imageId: string) => string | null
}

/** The two shapes name the same fields (parity.test.ts): a copy two levels deep. */
const scheme = (source: ResolvedScheme): SchemeTokens => ({
  ...source,
  dots: { ...source.dots },
  action: { ...source.action },
})

const pair = <T>(value: { light: T; dark: T }) => ({ light: value.light, dark: value.dark })
const listPair = (value: { light: string[]; dark: string[] }) => ({
  light: [...value.light],
  dark: [...value.dark],
})

const overlay = (source: ResolvedOverlay) => ({
  ...source,
  tint: source.tint ? pair(source.tint) : null,
})

function backdrop(
  source: ResolvedBackground,
  resolved: ResolvedAppearance,
  options: ToThemeTokensOptions,
): AppThemeTokens['backdrop'] {
  switch (source.kind) {
    case 'solid':
      return { kind: 'solid', color: pair(source.color) }
    case 'gradient':
      return { ...source, stops: listPair(source.stops), overlay: overlay(source.overlay) }
    case 'pattern':
      return {
        ...source,
        ink: pair(source.ink),
        base: pair(source.base),
        overlay: overlay(source.overlay),
      }
    case 'image': {
      const src = options.imageSrc(source.imageId)
      // No address — the ground of the look, as the resolver gives for a picture that is gone.
      if (src === null)
        return {
          kind: 'solid',
          color: { light: resolved.light.ground, dark: resolved.dark.ground },
        }
      return {
        kind: 'image',
        src,
        average: source.average,
        fit: source.fit,
        focusX: source.focusX,
        focusY: source.focusY,
        blur: source.blur,
        grayscale: source.grayscale,
        overlay: overlay(source.overlay),
      }
    }
    case 'motion':
      return { ...source, colors: listPair(source.colors), overlay: overlay(source.overlay) }
  }
}

/** The tokens ui paints for a resolved look. */
export function toThemeTokens(
  resolved: ResolvedAppearance,
  options: ToThemeTokensOptions = { imageSrc: () => null },
): AppThemeTokens {
  return {
    light: scheme(resolved.light),
    dark: scheme(resolved.dark),
    fonts: {
      body: resolved.text.body,
      heading: resolved.text.heading,
      mono: resolved.text.mono,
    },
    headingWeight: resolved.text.headingWeight,
    textScale: resolved.text.scale,
    radiusScale: resolved.shape.radiusScale,
    buttons: resolved.shape.buttons,
    borders: resolved.shape.borders,
    shadows: resolved.shape.shadows,
    focusWidth: resolved.focus.width,
    motion: {
      scale: resolved.motion.scale,
      reduced: resolved.motion.interface === 'reduced',
    },
    chat: {
      width: resolved.chat.width,
      userBubble: resolved.chat.userBubble,
      agentBubble: resolved.chat.agentBubble,
      wallpaper: resolved.chat.wallpaper,
    },
    gap: resolved.frame.gap,
    backdrop: backdrop(resolved.background, resolved, options),
  }
}
