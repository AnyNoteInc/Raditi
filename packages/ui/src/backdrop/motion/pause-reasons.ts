// Why a motion backdrop stands still (plan 109, §B.5). Motion runs only while the set is empty.

export const pauseReasons = [
  'user',
  'reduced-motion',
  'hidden',
  'economy',
  'save-data',
  'touch-default',
  'narrow',
] as const

export type PauseReason = (typeof pauseReasons)[number]

/** The reasons the engine watches itself; the others come from the caller (`addPause`). */
export type EnvironmentReason = Extract<
  PauseReason,
  'reduced-motion' | 'hidden' | 'save-data' | 'touch-default' | 'narrow'
>

/** MUI's `md`: below it the cabinet shows only the still frame (Оф11). */
export const MOTION_MIN_WIDTH = 900

export const MEDIA = {
  reducedMotion: '(prefers-reduced-motion: reduce)',
  narrow: `(max-width: ${MOTION_MIN_WIDTH - 0.05}px)`,
  coarse: '(pointer: coarse)',
  anyFine: '(any-pointer: fine)',
  finePointer: '(pointer: fine)',
} as const

export function isPauseReason(value: unknown): value is PauseReason {
  return typeof value === 'string' && (pauseReasons as readonly string[]).includes(value)
}

type Connection = EventTarget & { saveData?: boolean }

export type EnvironmentOptions = {
  /** `motion.interface = reduced` on the account: the same as the system setting. */
  reducedInterface: boolean
  /** The viewer allowed motion on this touch device (Оф12). */
  touchAllowed: boolean
}

/**
 * Watches the page and reports each environment reason as it turns on or off. Returns the cleanup;
 * `update` re-evaluates after the options change.
 */
export function watchEnvironment(
  win: Window,
  options: EnvironmentOptions,
  report: (reason: EnvironmentReason, on: boolean) => void,
): { update(options: EnvironmentOptions): void; dispose(): void } {
  let current = options
  const doc = win.document
  const media = (query: string): MediaQueryList | null =>
    typeof win.matchMedia === 'function' ? win.matchMedia(query) : null
  const reduced = media(MEDIA.reducedMotion)
  const narrow = media(MEDIA.narrow)
  const coarse = media(MEDIA.coarse)
  const anyFine = media(MEDIA.anyFine)
  const connection = (win.navigator as Navigator & { connection?: Connection }).connection

  const evaluate = () => {
    report('hidden', doc.visibilityState === 'hidden' || doc.hidden === true)
    report('reduced-motion', current.reducedInterface || reduced?.matches === true)
    report('narrow', narrow?.matches === true)
    report(
      'touch-default',
      !current.touchAllowed && coarse?.matches === true && anyFine?.matches !== true,
    )
    report('save-data', connection?.saveData === true)
  }

  const lists = [reduced, narrow, coarse, anyFine].filter((list) => list !== null)
  doc.addEventListener('visibilitychange', evaluate)
  for (const list of lists) list.addEventListener('change', evaluate)
  connection?.addEventListener?.('change', evaluate)
  evaluate()

  return {
    update(next) {
      current = next
      evaluate()
    },
    dispose() {
      doc.removeEventListener('visibilitychange', evaluate)
      for (const list of lists) list.removeEventListener('change', evaluate)
      connection?.removeEventListener?.('change', evaluate)
    },
  }
}
