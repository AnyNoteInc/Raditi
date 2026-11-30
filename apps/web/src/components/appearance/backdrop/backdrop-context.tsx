'use client'

import type { MotionEngineState } from '@repo/ui/backdrop'
import { useAppearance, useThemePreference, type AppearanceContextValue } from '@repo/ui/providers'
import type { ThemePreference } from '@repo/ui/theme'
import {
  createContext,
  use,
  useCallback,
  useState,
  useSyncExternalStore,
  useMemo,
  type ReactNode,
} from 'react'

import {
  BackdropMotionContext as BackdropControlContext,
  type BackdropMotionControl,
} from '../backdrop-motion'

import {
  DEFAULT_DEVICE_MOTION,
  deviceTouchMotion,
  readDeviceMotion,
  subscribeDeviceMotion,
  writeDeviceMotion,
  type DeviceMotion,
  type DeviceMotionMode,
} from './device-motion'

/**
 * The look as the shell needs it, or null outside UiProvider (component tests render the shell
 * bare). The hook is always called, in the same order: only its missing provider is caught.
 */
export function useOptionalAppearance(): AppearanceContextValue | null {
  try {
    return useAppearance()
  } catch {
    return null
  }
}

/** The viewer's colour mode, `system` outside UiProvider. */
export function useOptionalSchemePreference(): ThemePreference {
  try {
    return useThemePreference().preference
  } catch {
    return 'system'
  }
}

/** The device's record of motion (`raditi-backdrop`), live across the tabs of this browser. */
export function useDeviceMotion(): DeviceMotion {
  return useSyncExternalStore(subscribeDeviceMotion, readDeviceMotion, () => DEFAULT_DEVICE_MOTION)
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReduced(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(REDUCED_QUERY)
  list.addEventListener('change', callback)
  return () => list.removeEventListener('change', callback)
}

function reducedSnapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_QUERY).matches
    : false
}

// A touch screen without a mouse waits until the viewer allows motion here (Оф12, §B.3). The engine
// watches the same queries for a motion kind; the gradient's CSS drift is held from here.
const COARSE_QUERY = '(pointer: coarse)'
const ANY_FINE_QUERY = '(any-pointer: fine)'

function subscribeTouch(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const lists = [window.matchMedia(COARSE_QUERY), window.matchMedia(ANY_FINE_QUERY)]
  for (const list of lists) list.addEventListener('change', callback)
  return () => {
    for (const list of lists) list.removeEventListener('change', callback)
  }
}

function touchSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(COARSE_QUERY).matches && !window.matchMedia(ANY_FINE_QUERY).matches
}

/** A touch screen without a fine pointer, where motion waits for «Анимировать на этом устройстве». */
export function useTouchScreen(): boolean {
  return useSyncExternalStore(subscribeTouch, touchSnapshot, () => false)
}

/**
 * Whether only the viewer's pause (or a hidden tab) holds the engine: then the button can start
 * it. Before the engine says anything it shows its poster and is about to start.
 */
export function engineMovable(state: MotionEngineState | null): boolean {
  if (state === null) return true
  switch (state.kind) {
    case 'starting':
    case 'running':
      return true
    case 'poster':
    case 'paused':
      return state.reasons.every((reason) => reason === 'user' || reason === 'hidden')
    default:
      return false
  }
}

export type BackdropMotionValue = {
  /** The look has a background other than a solid colour: the shell is layered from `md`. */
  layered: boolean
  /** The background of the look moves: a motion kind, or a gradient with a slow drift. */
  moving: boolean
  /** The last state of the motion engine; null — no engine (no motion kind, or not mounted). */
  engine: MotionEngineState | null
  /**
   * The pause button is offered: the background moves and nothing but the viewer's pause holds
   * it (not a reduced motion, a touch screen, an economy, a narrow window or a fallback).
   */
  pausable: boolean
  /** The viewer paused the motion on this device. */
  paused: boolean
  device: DeviceMotion
  setPaused: (next: boolean) => void
  /** «Анимировать на этом устройстве»: `on` also lifts the governor's economy. */
  setDeviceMotion: (mode: DeviceMotionMode) => void
  /** «Включить снова» after the governor stopped the motion. */
  clearEconomy: () => void
  /** The backdrop reports its engine here. */
  reportEngineState: (state: MotionEngineState | null) => void
}

const BackdropMotionContext = createContext<BackdropMotionValue | null>(null)

const setPaused = (paused: boolean) => writeDeviceMotion({ paused })
const setDeviceMotion = (motion: DeviceMotionMode) =>
  writeDeviceMotion((current) =>
    motion === 'on' ? { motion, paused: current.paused } : { ...current, motion },
  )
const clearEconomy = () =>
  writeDeviceMotion((current) => ({ motion: current.motion, paused: current.paused }))

function useBackdropMotionValue(
  engine: MotionEngineState | null,
): Omit<BackdropMotionValue, 'reportEngineState'> {
  const appearance = useOptionalAppearance()
  const device = useDeviceMotion()
  const systemReduced = useSyncExternalStore(subscribeReduced, reducedSnapshot, () => false)
  const touch = useTouchScreen()
  const backdrop = appearance?.tokens.backdrop ?? null
  const reduced = appearance?.tokens.motion.reduced === true
  const layered = backdrop !== null && backdrop.kind !== 'solid'
  const motionKind = backdrop?.kind === 'motion'
  const drifting = backdrop?.kind === 'gradient' && backdrop.drift === 'slow'
  const moving = motionKind || drifting
  let pausable = false
  if (motionKind) pausable = engineMovable(engine)
  else if (drifting) {
    // The CSS drift: no engine; it stands still under a reduced motion, when the device is off and
    // on a touch screen the viewer has not allowed (Оф12).
    pausable =
      !reduced &&
      !systemReduced &&
      device.motion !== 'off' &&
      device.economy !== 'auto' &&
      !(touch && !deviceTouchMotion(device))
  }
  return {
    layered,
    moving,
    engine: motionKind ? engine : null,
    pausable,
    paused: device.paused,
    device,
    setPaused,
    setDeviceMotion,
    clearEconomy,
  }
}

/**
 * Shares the state of the cabinet's moving background between the backdrop, the pause button of
 * the rail, «Оформление» and `/themes` (docs/plan/109-appearance.md, §B.5 «Пауза»). Mounted by
 * the cabinet shell.
 */
export function BackdropMotionProvider({ children }: { children: ReactNode }) {
  const [engine, setEngine] = useState<MotionEngineState | null>(null)
  const reportEngineState = useCallback((state: MotionEngineState | null) => setEngine(state), [])
  const base = useBackdropMotionValue(engine)
  const value: BackdropMotionValue = { ...base, reportEngineState }
  // «Оформление» and `/themes` read the pause through their own narrow context: the same state.
  const control = useMemo<BackdropMotionControl>(
    () => ({ running: base.pausable, paused: base.paused, setPaused }),
    [base.pausable, base.paused],
  )
  return (
    <BackdropMotionContext value={value}>
      <BackdropControlContext value={control}>{children}</BackdropControlContext>
    </BackdropMotionContext>
  )
}

const ignoreEngine = () => {}

/**
 * The state of the moving background and its controls. Outside the cabinet shell it still reads
 * and changes the device's record; the engine is then unknown.
 */
export function useBackdropMotion(): BackdropMotionValue {
  const shared = use(BackdropMotionContext)
  const own = useBackdropMotionValue(null)
  return shared ?? { ...own, reportEngineState: ignoreEngine }
}
