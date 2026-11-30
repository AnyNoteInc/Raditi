import type { PauseReason } from '@repo/ui/backdrop'
import { z } from 'zod'

/**
 * How a motion backdrop behaves on this device (docs/plan/109-appearance.md, §B.5 «Устройство»):
 * a convenience of one viewer in one browser, never shared and never read back by the server.
 * `motion` — `auto` follows the device (a touch screen waits, Оф12), `on` animates here even on a
 * touch screen, `off` never animates here; `paused` — the pause button; `economy: 'auto'` — the
 * governor found the device too weak and stopped motion until the viewer turns it on again.
 */
export const BACKDROP_DEVICE_KEY = 'raditi-backdrop'

export const deviceMotionModes = ['auto', 'on', 'off'] as const
export type DeviceMotionMode = (typeof deviceMotionModes)[number]

export type DeviceMotion = {
  motion: DeviceMotionMode
  paused: boolean
  economy?: 'auto'
}

export const DEFAULT_DEVICE_MOTION: DeviceMotion = { motion: 'auto', paused: false }

/** Whatever lies under the key: a damaged or foreign value is the default, field by field. */
const deviceMotionSchema = z
  .object({
    motion: z.enum(deviceMotionModes).catch('auto'),
    paused: z.boolean().catch(false),
    economy: z.literal('auto').optional().catch(undefined),
  })
  .catch({ ...DEFAULT_DEVICE_MOTION })

export function parseDeviceMotion(value: unknown): DeviceMotion {
  const parsed = deviceMotionSchema.parse(value)
  return parsed.economy === 'auto'
    ? { motion: parsed.motion, paused: parsed.paused, economy: 'auto' }
    : { motion: parsed.motion, paused: parsed.paused }
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function readStored(): DeviceMotion {
  try {
    const raw = storage()?.getItem(BACKDROP_DEVICE_KEY)
    if (!raw) return DEFAULT_DEVICE_MOTION
    return parseDeviceMotion(JSON.parse(raw))
  } catch {
    return DEFAULT_DEVICE_MOTION
  }
}

const listeners = new Set<() => void>()
// The snapshot keeps its identity until something changes: `useSyncExternalStore` compares it.
// It is the one copy of the record in this tab: where storage throws, a write lives here only.
let snapshot: DeviceMotion | null = null

function emit() {
  for (const listener of listeners) listener()
}

/** The device's record; the default where storage is blocked or empty. */
export function readDeviceMotion(): DeviceMotion {
  snapshot ??= readStored()
  return snapshot
}

/**
 * Changes the device's record. The page repaints even where storage throws (a private window):
 * the change then lasts until the page is left.
 */
export function writeDeviceMotion(
  change: Partial<DeviceMotion> | ((current: DeviceMotion) => DeviceMotion),
) {
  const current = readDeviceMotion()
  const merged = typeof change === 'function' ? change(current) : { ...current, ...change }
  const next = parseDeviceMotion(merged)
  snapshot = next
  try {
    storage()?.setItem(BACKDROP_DEVICE_KEY, JSON.stringify(next))
  } catch {
    // Storage is blocked: the choice lives in memory only.
  }
  emit()
}

/**
 * Subscribes to changes of this tab (every write goes through `writeDeviceMotion`) and of the
 * others of this browser (the `storage` event).
 */
export function subscribeDeviceMotion(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== BACKDROP_DEVICE_KEY) return
    snapshot = readStored()
    listener()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

/** The pause reasons the device adds to the motion engine (`touch-default` the engine watches). */
export function devicePauses(device: DeviceMotion): PauseReason[] {
  const reasons: PauseReason[] = []
  if (device.paused) reasons.push('user')
  if (device.motion === 'off' || device.economy === 'auto') reasons.push('economy')
  return reasons
}

/** Whether the viewer allowed motion on this touch device (Оф12). */
export function deviceTouchMotion(device: DeviceMotion): boolean {
  return device.motion === 'on'
}

/** Tests only: forget the snapshot so the next read goes to storage. */
export function resetDeviceMotionForTests() {
  snapshot = null
}
