'use client'

import CssBaseline from '@mui/material/CssBaseline'
import GlobalStyles from '@mui/material/GlobalStyles'
import { ThemeProvider } from '@mui/material/styles'
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import {
  createContext,
  startTransition,
  use,
  useCallback,
  useMemo,
  useState,
  type ElementType,
  type ReactNode,
} from 'react'

import {
  defaultAppThemeTokens,
  isDefaultAppThemeTokens,
  sameAppThemeTokens,
  type AppThemeTokens,
} from '../theme/app-theme-tokens.ts'
import { createAppTheme } from '../theme/create-app-theme.ts'
import { lockedStyles } from '../theme/locked-styles.ts'
import { serializeThemeCookie, type ThemePreference } from '../theme/theme-preference.ts'
import { safeTokens } from '../theme/token-guard.ts'

export type ThemePreferenceContextValue = {
  preference: ThemePreference
  /** Writes the `theme` cookie and repaints right away. */
  setPreference: (next: ThemePreference) => void
}

const ThemePreferenceContext = createContext<ThemePreferenceContextValue | null>(null)

export function useThemePreference(): ThemePreferenceContextValue {
  const value = use(ThemePreferenceContext)
  if (!value) throw new Error('useThemePreference must be used inside UiProvider')
  return value
}

/** An account's saved appearance as ui paints it (plan 109). */
export type UiAppearance = {
  /** The version of the saved row; 0 when the account has none. */
  version: number
  tokens: AppThemeTokens
}

export type AppearanceContextValue = {
  /** The version of the saved appearance; 0 when there is none. */
  version: number
  /** What is painted now: the draft while previewing, otherwise the saved appearance. */
  tokens: AppThemeTokens
  /** Whether what is painted is the platform's own look. */
  isDefault: boolean
  /**
   * Repaints with a saved appearance (after a save, a reset or a change by the agent); `null` is
   * the platform's look. One older than the appearance in hand is ignored.
   */
  setAppearance: (next: UiAppearance | null) => void
  /** Paints a draft over the saved appearance until `preview(null)`. The caller throttles. */
  preview: (tokens: AppThemeTokens | null) => void
  previewing: boolean
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null)

export function useAppearance(): AppearanceContextValue {
  const value = use(AppearanceContext)
  if (!value) throw new Error('useAppearance must be used inside UiProvider')
  return value
}

export type UiProviderProps = {
  /**
   * The `theme` cookie parsed on the server with `parseThemePreference`. It is the only source
   * of the colour mode: nothing is kept in local storage.
   */
  themePreference: ThemePreference
  /**
   * The account's appearance read on the server for the first paint, or nothing for the
   * platform's look (every page outside the cabinet).
   */
  appearance?: UiAppearance | null
  /** next/link, passed from the app's client providers file. */
  linkComponent?: ElementType
  children: ReactNode
}

const olderThan = (next: UiAppearance | null, current: UiAppearance | null) =>
  (next?.version ?? 0) < (current?.version ?? 0)

/**
 * The appearance to keep after `next` arrives. An older one is ignored; one that paints the same
 * at the same version keeps the one in hand, so a refresh of the layout, which sends a new object
 * with the same content, does not rebuild the theme and every style of the page.
 */
function adopted(current: UiAppearance | null, next: UiAppearance | null): UiAppearance | null {
  if (olderThan(next, current)) return current
  if (
    next &&
    current &&
    next.version === current.version &&
    (next.tokens === current.tokens || sameAppThemeTokens(next.tokens, current.tokens))
  ) {
    return current
  }
  return next
}

export function UiProvider({
  themePreference,
  appearance = null,
  linkComponent,
  children,
}: UiProviderProps) {
  const [preference, setPreferenceState] = useState(themePreference)
  const [saved, setSaved] = useState(appearance)
  const [given, setGiven] = useState(appearance)
  const [draft, setDraft] = useState<AppThemeTokens | null>(null)

  // A newer appearance from the server (a refresh of the layout) replaces the one in hand.
  if (appearance !== given) {
    setGiven(appearance)
    const kept = adopted(saved, appearance)
    if (kept !== saved) setSaved(kept)
  }

  const setPreference = useCallback((next: ThemePreference) => {
    document.cookie = serializeThemeCookie(next, { secure: window.location.protocol === 'https:' })
    setPreferenceState(next)
  }, [])

  // A rebuild of the theme takes tens of milliseconds: it must not hold up a drag or a keystroke.
  const setAppearance = useCallback((next: UiAppearance | null) => {
    // `null` is the platform's look whatever the version in hand (a reset).
    startTransition(() => setSaved((current) => (next ? adopted(current, next) : null)))
  }, [])
  const preview = useCallback((tokens: AppThemeTokens | null) => {
    startTransition(() => setDraft(tokens))
  }, [])

  const active = draft ?? saved?.tokens ?? defaultAppThemeTokens
  // The platform's look keeps its own identity, so its theme is exactly today's.
  const tokens = useMemo(() => {
    const safe = safeTokens(active)
    return isDefaultAppThemeTokens(safe) ? defaultAppThemeTokens : safe
  }, [active])
  const isDefault = tokens === defaultAppThemeTokens

  const theme = useMemo(
    () => createAppTheme(preference, { linkComponent, tokens }),
    [preference, linkComponent, tokens],
  )
  // Declared once for every locked surface; not needed while the page is in the platform's look.
  const locked = useMemo(
    () => (isDefault ? null : lockedStyles(preference)),
    [isDefault, preference],
  )

  const preferenceValue = useMemo(
    () => ({ preference, setPreference }),
    [preference, setPreference],
  )
  const appearanceValue = useMemo(
    () => ({
      version: saved?.version ?? 0,
      tokens,
      isDefault,
      setAppearance,
      preview,
      previewing: draft !== null,
    }),
    [saved, tokens, isDefault, setAppearance, preview, draft],
  )

  return (
    <AppRouterCacheProvider options={{ key: 'css', enableCssLayer: true }}>
      <ThemePreferenceContext value={preferenceValue}>
        <AppearanceContext value={appearanceValue}>
          {/* storageManager={null}: MUI must not keep its own copy of the mode in local storage. */}
          <ThemeProvider theme={theme} storageManager={null}>
            <CssBaseline />
            {locked ? <GlobalStyles styles={locked} /> : null}
            {children}
          </ThemeProvider>
        </AppearanceContext>
      </ThemePreferenceContext>
    </AppRouterCacheProvider>
  )
}
