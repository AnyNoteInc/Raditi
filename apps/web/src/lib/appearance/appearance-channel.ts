import { z } from 'zod'

// Tabs of one browser tell each other that the look of the account changed (docs/plan/109, §C.5):
// only the new version travels, never the look itself. A hint to read `appearance.current` again,
// never a source of the look.

export const APPEARANCE_CHANNEL = 'raditi-appearance'

const messageSchema = z.strictObject({
  version: z.number().int().min(1).max(2_147_483_647),
})

export function appearanceChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return null
  return new window.BroadcastChannel(APPEARANCE_CHANNEL)
}

/** The version a message names, or null for anything else. */
export function appearanceVersionOf(data: unknown): number | null {
  const parsed = messageSchema.safeParse(data)
  return parsed.success ? parsed.data.version : null
}

/** Tells the other tabs of this browser about a version saved here. */
export function announceAppearanceVersion(version: number): void {
  if (version < 1) return
  const channel = appearanceChannel()
  channel?.postMessage({ version })
  channel?.close()
}
