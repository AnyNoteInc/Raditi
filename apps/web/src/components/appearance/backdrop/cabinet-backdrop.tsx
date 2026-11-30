'use client'

import Box from '@mui/material/Box'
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
 * The background of the cabinet in the layered mode (docs/plan/109-appearance.md, §B.4): the first
 * child of the shell's isolated frame, fixed under the cards, from `md` only — below it the cards
 * are gone and nothing is drawn. The look's tokens come from UiProvider; the device's record
 * (`raditi-backdrop`) adds the viewer's pause and economy, and a governor that gave up is stored.
 * Renders nothing for a solid background: the shell stays in the window mode then.
 *
 * `phone`: «Фон в чате» on an open chat (§B.4 item 5) — the layer is drawn below `md` too, as a
 * still frame: a motion kind stays at its poster (the engine holds `narrow` itself, no frames are
 * drawn) and the gradient's drift is held by `narrow` here.
 */
export function CabinetBackdrop({
  phone = false,
  loadRenderer,
}: {
  /** Drawn at every width, still below `md` («Фон в чате»). */
  phone?: boolean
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
      sx={{ display: phone ? 'contents' : { xs: 'none', md: 'contents' } }}
    >
      <CabinetBackdropLayer
        backdrop={backdrop}
        scheme={scheme}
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
