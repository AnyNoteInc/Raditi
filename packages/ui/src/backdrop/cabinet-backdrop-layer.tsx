'use client'

import Box from '@mui/material/Box'
import { keyframes, type SxProps, type Theme } from '@mui/material/styles'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { backdropCss, type BackdropCss, type BackdropOverlayStyle } from './backdrop-css.ts'
import { parseBackdropTokens } from './backdrop-schema.ts'
import type { BackdropTokens } from './backdrop-tokens.ts'
import { IMAGE_SRC_PATTERN, pct, px, type BackdropLayerStyle } from './css-values.ts'
import { MotionEngine, type MotionEngineOptions, type MotionEngineState } from './motion/engine.ts'
import type { PauseReason } from './motion/pause-reasons.ts'

export type BackdropSchemeMode = 'light' | 'dark' | 'system'

export type CabinetBackdropLayerProps = {
  /** The backdrop; checked again with ui's grammar. Invalid tokens render nothing. */
  backdrop: BackdropTokens
  /** The effective colour scheme; `system` carries both and follows `prefers-color-scheme`. */
  scheme: BackdropSchemeMode
  /**
   * `cabinet`: `position: fixed` over the viewport, z-index -1 inside the isolated `Frame`.
   * `contained`: `position: absolute`, z-index 0, filling a box of the caller — the edges of the
   * content card (plan 109, §J) or a preview.
   */
  variant?: 'cabinet' | 'contained'
  /**
   * Pause reasons only the caller knows: `user` (the pause button, the device's `paused`) and
   * `economy` (motion off on this device, or the governor stopped it earlier). The engine watches
   * `hidden`, `reduced-motion`, `save-data`, `touch-default` and `narrow` itself.
   */
  pauses?: readonly PauseReason[]
  /** `motion.interface = reduced` on the account: no motion, as with the system setting. */
  reducedMotion?: boolean
  /** The viewer turned motion on for this touch device: no `touch-default` pause (Оф12). */
  touchMotion?: boolean
  /** Every state change of the motion engine (motion backdrops only). */
  onEngineState?: (state: MotionEngineState) => void
  /** The governor stopped motion: the caller stores `economy: 'auto'` for the device. */
  onEconomy?: () => void
  /** Tests and stories: replaces the dynamic `import()` of a renderer. */
  loadRenderer?: MotionEngineOptions['loadRenderer']
  className?: string
}

const DARK_QUERY = '(prefers-color-scheme: dark)'
const DARK_MEDIA = `@media ${DARK_QUERY}`
const MOTION_OK = '@media (prefers-reduced-motion: no-preference)'

/** The gradient's slow drift: a 150 % layer moved by `transform` only, 60 s (§B.2). */
const gradientDrift = keyframes`
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(-12%, -9%, 0); }
`

/** «Пятна»: each blob travels by its own custom properties, set by the CSS renderer. */
const blobDrift = keyframes`
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(var(--backdrop-drift-x, 0), var(--backdrop-drift-y, 0), 0); }
`

function subscribeDark(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(DARK_QUERY)
  list.addEventListener('change', callback)
  return () => list.removeEventListener('change', callback)
}

function darkSnapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(DARK_QUERY).matches
    : false
}

function layerSx(style: BackdropLayerStyle): Record<string, string> {
  return {
    backgroundColor: style.backgroundColor,
    backgroundImage: style.backgroundImage ?? 'none',
    backgroundSize: style.backgroundSize ?? 'auto',
    backgroundPosition: style.backgroundPosition ?? '0% 0%',
    backgroundRepeat: style.backgroundRepeat ?? 'repeat',
  }
}

function overlaySx(style: BackdropOverlayStyle): Record<string, string | number> {
  return {
    backgroundColor: style.backgroundColor ?? 'transparent',
    backgroundImage: style.backgroundImage ?? 'none',
    backgroundSize: style.backgroundSize ?? 'auto',
    opacity: style.opacity,
  }
}

/** Light styles plus, for `system`, the dark ones under `prefers-color-scheme: dark`. */
function bySchemes<T>(
  sets: { light: BackdropCss | null; dark: BackdropCss | null },
  scheme: BackdropSchemeMode,
  pick: (css: BackdropCss) => T | null,
  toSx: (value: T) => Record<string, string | number>,
): Record<string, unknown> | null {
  const primary = scheme === 'dark' ? sets.dark : sets.light
  const value = primary ? pick(primary) : null
  if (value === null) return null
  const sx: Record<string, unknown> = toSx(value)
  if (scheme === 'system' && sets.dark) {
    const dark = pick(sets.dark)
    if (dark !== null) sx[DARK_MEDIA] = toSx(dark)
  }
  return sx
}

const OVERLAYS = ['tint', 'dim', 'vignette', 'grain'] as const

/**
 * The cabinet's backdrop (plan 109, §B.4): a layer behind the content cards that never takes a
 * pointer and is hidden from assistive technology. Static kinds are pure CSS; an image is an `<img>`
 * on its average colour; a motion kind paints its poster first and loads the renderer later.
 */
export function CabinetBackdropLayer({
  backdrop,
  scheme,
  variant = 'cabinet',
  pauses,
  reducedMotion = false,
  touchMotion = false,
  onEngineState,
  onEconomy,
  loadRenderer,
  className,
}: CabinetBackdropLayerProps) {
  const tokens = useMemo(() => parseBackdropTokens(backdrop), [backdrop])
  const sets = useMemo(
    () => ({
      light: tokens ? backdropCss(tokens, 'light') : null,
      dark: tokens ? backdropCss(tokens, 'dark') : null,
    }),
    [tokens],
  )
  const prefersDark = useSyncExternalStore(subscribeDark, darkSnapshot, () => false)
  const liveScheme: 'light' | 'dark' =
    scheme === 'system' ? (prefersDark ? 'dark' : 'light') : scheme === 'dark' ? 'dark' : 'light'

  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<MotionEngine | null>(null)
  const applied = useRef(new Set<PauseReason>())
  const [engineState, setEngineState] = useState<MotionEngineState['kind'] | null>(null)
  const callbacks = useRef({ onEngineState, onEconomy })
  useEffect(() => {
    callbacks.current = { onEngineState, onEconomy }
  })

  const motion = tokens?.kind === 'motion' ? tokens : null
  const preset = motion?.preset ?? null
  const motionColours = motion ? motion.colors[liveScheme] : null
  const motionParams = useMemo(
    () =>
      motion && motionColours
        ? {
            preset: motion.preset,
            colours: motionColours,
            speed: motion.speed,
            intensity: motion.intensity,
            scale: motion.scale,
            cursor: motion.cursor,
            reducedInterface: reducedMotion,
            touchAllowed: touchMotion,
          }
        : null,
    [motion, motionColours, reducedMotion, touchMotion],
  )
  const paramsRef = useRef(motionParams)
  useEffect(() => {
    paramsRef.current = motionParams
  })
  const pauseKey = [...new Set(pauses ?? [])].sort().join(' ')

  // One engine per motion backdrop; parameters and pauses flow in without re-creating it.
  useEffect(() => {
    const host = hostRef.current
    const params = paramsRef.current
    if (!preset || !host || !params) return
    const engine = new MotionEngine({
      params,
      loadRenderer,
      onState: (state) => {
        setEngineState(state.kind)
        callbacks.current.onEngineState?.(state)
      },
      onEconomy: () => callbacks.current.onEconomy?.(),
    })
    engineRef.current = engine
    applied.current = new Set()
    engine.attach(host)
    return () => {
      engine.dispose()
      engineRef.current = null
      setEngineState(null)
    }
  }, [preset, loadRenderer])

  useEffect(() => {
    if (motionParams) engineRef.current?.setParams(motionParams)
  }, [motionParams])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const next = new Set(pauseKey ? (pauseKey.split(' ') as PauseReason[]) : [])
    for (const reason of applied.current) if (!next.has(reason)) engine.removePause(reason)
    for (const reason of next) engine.addPause(reason)
    applied.current = next
  }, [pauseKey, preset, loadRenderer])

  if (!tokens || !sets.light || !sets.dark) return null

  const primary = scheme === 'dark' ? sets.dark : sets.light
  // `motion.interface = reduced` on the account stops the gradient like the system setting (§B.3).
  const drift = primary.drift && !reducedMotion
  const paused = pauseKey.length > 0

  const base = bySchemes(sets, scheme, (css) => css.layer, layerSx) ?? {}
  const solid = bySchemes(
    sets,
    scheme,
    (css) => css.solid,
    (colour) => ({ backgroundColor: colour, backgroundImage: 'none' }),
  )

  const fill = { position: 'absolute', inset: 0 } as const

  const rootSx: SxProps<Theme> = {
    position: variant === 'contained' ? 'absolute' : 'fixed',
    inset: 0,
    zIndex: variant === 'contained' ? 0 : -1,
    overflow: 'hidden',
    pointerEvents: 'none',
    userSelect: 'none',
    '@media (forced-colors: active)': { display: 'none' },
    '@media print': { display: 'none' },
    '@media (prefers-contrast: more)': {
      '& [data-backdrop-image], & [data-backdrop-motion], & [data-backdrop-overlay]': {
        display: 'none',
      },
      '& [data-backdrop-base]': { ...solid, animation: 'none', inset: 0 },
    },
    '@media (prefers-reduced-transparency: reduce)': {
      '& [data-backdrop-overlay="dim"], & [data-backdrop-overlay="tint"]': { display: 'none' },
    },
  }

  const baseSx: SxProps<Theme> = {
    ...(drift ? { position: 'absolute', inset: '-25%' } : fill),
    ...base,
    ...(drift
      ? {
          willChange: 'transform',
          [MOTION_OK]: {
            animation: `${gradientDrift} 60s ease-in-out infinite alternate`,
            animationPlayState: paused ? 'paused' : 'running',
          },
        }
      : {}),
  }

  let image = null
  if (tokens.kind === 'image' && IMAGE_SRC_PATTERN.test(tokens.src)) {
    const blur = Math.min(24, Math.max(0, tokens.blur))
    const filters = [blur > 0 ? `blur(${px(blur)})` : '', tokens.grayscale ? 'grayscale(1)' : '']
      .filter(Boolean)
      .join(' ')
    image = (
      <BackdropImage
        src={tokens.src}
        style={{
          position: 'absolute',
          // A blurred edge fades to transparent: the image overhangs the layer by twice the radius.
          inset: blur > 0 ? `-${px(blur * 2)}` : 0,
          width: blur > 0 ? `calc(100% + ${px(blur * 4)})` : '100%',
          height: blur > 0 ? `calc(100% + ${px(blur * 4)})` : '100%',
          objectFit: tokens.fit === 'contain' ? 'contain' : 'cover',
          objectPosition: `${pct(Math.min(100, Math.max(0, tokens.focusX)))} ${pct(Math.min(100, Math.max(0, tokens.focusY)))}`,
          filter: filters || 'none',
        }}
      />
    )
  }

  return (
    <Box
      aria-hidden="true"
      role="presentation"
      className={className}
      data-backdrop-layer={variant}
      data-backdrop-kind={tokens.kind}
      data-motion-state={engineState ?? undefined}
      sx={rootSx}
    >
      <Box data-backdrop-base="" sx={baseSx} />
      {image}
      {motion ? (
        <Box
          ref={hostRef}
          data-backdrop-motion={motion.preset}
          sx={{
            ...fill,
            '& [data-backdrop-blob]': {
              [MOTION_OK]: {
                animation: `${blobDrift} var(--backdrop-drift-period, 40s) ease-in-out infinite alternate`,
              },
            },
          }}
        />
      ) : null}
      {OVERLAYS.map((name) => {
        const sx = bySchemes(sets, scheme, (css) => css.overlays[name], overlaySx)
        if (!sx) return null
        return (
          <Box
            key={name}
            data-backdrop-overlay={name}
            sx={{
              ...fill,
              ...sx,
              ...(name === 'grain' ? { backgroundRepeat: 'repeat' } : {}),
            }}
          />
        )
      })}
    </Box>
  )
}

/** The picture fades in over its average colour once decoded; the address was checked twice. */
function BackdropImage({ src, style }: { src: string; style: Record<string, string | number> }) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const loaded = loadedSrc === src
  return (
    <Box
      component="img"
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      data-backdrop-image=""
      data-loaded={loaded ? '' : undefined}
      onLoad={() => setLoadedSrc(src)}
      sx={{
        ...style,
        opacity: loaded ? 1 : 0,
        transition: 'opacity 0.3s ease',
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    />
  )
}
