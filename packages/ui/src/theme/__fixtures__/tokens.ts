// Test helpers: valid appearances that differ from the platform's look.
import {
  defaultAppThemeTokens,
  type AppThemeTokens,
  type SchemeTokens,
} from '../app-theme-tokens.ts'

/** A deep, unfrozen copy of the platform's look to change in a test. */
export function platformCopy(): AppThemeTokens {
  return structuredClone(defaultAppThemeTokens)
}

/** A blue appearance: the accent and its text, nothing else. */
export function blueTokens(): AppThemeTokens {
  const tokens = platformCopy()
  Object.assign(tokens.light, {
    accent: '#2f6feb',
    accentHover: '#5a8cf0',
    accentText: '#1f4fb0',
    focus: '#1f4fb0',
  })
  Object.assign(tokens.dark, {
    accent: '#2f6feb',
    accentHover: '#5a8cf0',
    accentText: '#8ab4ff',
    focus: '#8ab4ff',
  })
  return tokens
}

/**
 * Every colour of both schemes replaced by one no platform role uses (`#10xxxx`, `rgba(1, 2, 3,
 * …)`), every scalar off its default: whatever reaches a locked surface from it is visible.
 */
export function poisonedTokens(): AppThemeTokens {
  let counter = 0
  const next = () => `#10${(counter++).toString(16).padStart(4, '0')}`
  const poisoned = (scheme: SchemeTokens): SchemeTokens => {
    const copy = structuredClone(scheme) as Record<string, unknown>
    for (const [key, value] of Object.entries(copy)) {
      if (key === 'dots') copy[key] = { ok: next(), waiting: next(), broken: next(), off: next() }
      else if (key === 'action') {
        copy[key] = {
          active: 'rgba(1, 2, 3, 0.5)',
          hover: 'rgba(1, 2, 3, 0.11)',
          selected: 'rgba(1, 2, 3, 0.22)',
          disabled: 'rgba(1, 2, 3, 0.33)',
          disabledBackground: 'rgba(1, 2, 3, 0.44)',
          focus: 'rgba(1, 2, 3, 0.55)',
          hoverOpacity: 0.11,
          selectedOpacity: 0.22,
          disabledOpacity: 0.33,
          focusOpacity: 0.44,
          activatedOpacity: 0.55,
        }
      } else if (typeof value === 'string' && value.startsWith('rgba(')) {
        copy[key] = 'rgba(4, 5, 6, 0.66)'
      } else copy[key] = next()
    }
    return copy as SchemeTokens
  }
  return {
    light: poisoned(defaultAppThemeTokens.light),
    dark: poisoned(defaultAppThemeTokens.dark),
    fonts: { body: 'onest', heading: 'playfair-display', mono: 'fira-code' },
    headingWeight: 700,
    textScale: 1.25,
    radiusScale: 1.3,
    buttons: 'rounded',
    borders: 'strong',
    shadows: 'lifted',
    focusWidth: 3,
    motion: { scale: 1.5, reduced: false },
    chat: { width: 960, userBubble: 'filled', agentBubble: 'card', wallpaper: true },
    gap: 32,
    backdrop: {
      kind: 'motion',
      preset: 'aurora',
      colors: { light: ['#101010', '#202020'], dark: ['#303030', '#404040', '#505050'] },
      speed: 0.5,
      intensity: 0.6,
      scale: 1,
      cursor: false,
      overlay: { dim: 0.15, vignette: 0, grain: 0, tint: null, tintStrength: 0 },
    },
  }
}
