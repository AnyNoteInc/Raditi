'use client'

import { createContext, use } from 'react'

// The pause of a living background where the rail's button is not (docs/plan/109-appearance.md,
// §B.5, 2.2.2): `/themes` and the settings read it here. The shell of the cabinet, which runs the
// background, provides the value; without it nothing offers a pause.

export type BackdropMotionControl = {
  /** A living background is moving or could move on this screen right now. */
  running: boolean
  /** The viewer paused it. */
  paused: boolean
  setPaused: (paused: boolean) => void
}

export const BackdropMotionContext = createContext<BackdropMotionControl | null>(null)

/** The pause of the living background, or null where the shell gives none. */
export function useBackdropMotion(): BackdropMotionControl | null {
  return use(BackdropMotionContext)
}
