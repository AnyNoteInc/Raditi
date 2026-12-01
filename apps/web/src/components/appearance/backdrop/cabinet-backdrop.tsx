'use client'

import Box from '@mui/material/Box'
import type { SxProps, Theme } from '@mui/material/styles'
import {
  CabinetBackdropLayer,
  MOTION_MIN_WIDTH,
  type CabinetBackdropLayerProps,
} from '@repo/ui/backdrop'
import { useEffect, useMemo, useSyncExternalStore } from 'react'

import {
  useBackdropMotion,
  useDeviceMotion,
  useOptionalAppearance,
  useOptionalSchemePreference,
  useTouchScreen,
} from './backdrop-context'
import { devicePauses, deviceTouchMotion, writeDeviceMotion } from './device-motion'

const storeEconomy = () => writeDeviceMotion({ economy: 'auto' })

const NARROW_QUERY = `(max-width: ${MOTION_MIN_WIDTH - 0.05}px)`

function subscribeNarrow(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(NARROW_QUERY)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

const narrowSnapshot = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(NARROW_QUERY).matches

/**
 * The background of the cabinet (docs/plan/109-appearance.md, §J, Оф32): the first child of the
 * shell's isolated frame, fixed within the edges of the content card from `md` and under its
 * content — the rail and the panel stay on the ground. Below `md` the cards are gone and nothing is
 * drawn. The look's tokens come from UiProvider; the device's record
 * (`raditi-backdrop`) adds the viewer's pause and economy, and a governor that gave up is stored.
 * Renders nothing for a solid background: the shell stays in the window mode then.
 *
 * `phone`: «Фон в чате» on an open chat (§B.4 item 5) — the layer is drawn below `md` too, as a
 * still frame: a motion kind stays at its poster (the engine holds `narrow` itself, no frames are
 * drawn) and the gradient's drift is held by `narrow` here.
 */
export function CabinetBackdrop({
  phone = false,
  edges,
  loadRenderer,
}: {
  /** Drawn at every width, still below `md` («Фон в чате»). */
  phone?: boolean
  /** Where the layer stands from `md`: the edges of the content card (plan 109, §J, Оф32). */
  edges?: SxProps<Theme>
  /** Tests: replaces the dynamic `import()` of a renderer. */
  loadRenderer?: CabinetBackdropLayerProps['loadRenderer']
}) {
  const appearance = useOptionalAppearance()
  const scheme = useOptionalSchemePreference()
  const device = useDeviceMotion()
  const { reportEngineState } = useBackdropMotion()
  const touch = useTouchScreen()
  const backdrop = appearance?.tokens.backdrop
  const motion = backdrop?.kind === 'motion'
  // The engine of a motion kind holds a touch screen itself; the gradient's CSS drift is held here.
  const touchHeld = !motion && touch && !deviceTouchMotion(device)
  const narrow = useSyncExternalStore(subscribeNarrow, narrowSnapshot, () => false)
  // Below `md` nothing moves (Оф11): the engine of a motion kind watches `narrow` itself.
  const narrowHeld = phone && !motion && narrow
  const pauses = useMemo(
    () => [
      ...devicePauses(device),
      ...(touchHeld ? (['touch-default'] as const) : []),
      ...(narrowHeld ? (['narrow'] as const) : []),
    ],
    [device, touchHeld, narrowHeld],
  )

  // The engine goes with its backdrop: the button must not stay for a look that no longer moves.
  useEffect(() => {
    if (!motion) return
    return () => reportEngineState(null)
  }, [motion, reportEngineState])

  if (!appearance || !backdrop || backdrop.kind === 'solid') return null
  return (
    <Box
      data-cabinet-backdrop={phone ? 'phone' : ''}
      aria-hidden="true"
      sx={[
        {
          display: phone ? 'block' : { xs: 'none', md: 'block' },
          // Under the content of the isolated frame; below `md` («Фон в чате») the whole screen.
          position: 'fixed',
          inset: 0,
          zIndex: -1,
          overflow: 'hidden',
          // The containing block of the layer: it fills these edges, not the window.
          contain: 'paint',
          pointerEvents: 'none',
          '@media print': { display: 'none' },
        },
        ...(Array.isArray(edges) ? edges : [edges]),
      ]}
    >
      <CabinetBackdropLayer
        backdrop={backdrop}
        scheme={scheme}
        variant="contained"
        pauses={pauses}
        reducedMotion={appearance.tokens.motion.reduced}
        touchMotion={deviceTouchMotion(device)}
        onEngineState={reportEngineState}
        onEconomy={storeEconomy}
        loadRenderer={loadRenderer}
      />
    </Box>
  )
}
