// The load governor of a motion backdrop (plan 109, §B.5): it watches frame intervals in windows of
// 60 frames and steps down when the slow quarter is too slow: first the resolution, then the frame
// rate, then the still frame.

export const GOVERNOR_WINDOW = 60
export const GOVERNOR_RATIO = 1.5
export const GOVERNOR_SCALE_STEP = 0.7
export const GOVERNOR_REDUCED_FPS = 20

export type GovernorStep = 'scale' | 'fps' | 'static'

/** The 75th percentile (nearest rank) of a non-empty list. */
export function percentile75(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(0, Math.ceil(sorted.length * 0.75) - 1)
  return sorted[rank] ?? 0
}

export class FrameGovernor {
  #samples: number[] = []
  #fired = 0
  readonly #window: number
  readonly #ratio: number

  constructor(options: { window?: number; ratio?: number } = {}) {
    this.#window = options.window ?? GOVERNOR_WINDOW
    this.#ratio = options.ratio ?? GOVERNOR_RATIO
  }

  /** How many times the governor has fired (0–3). */
  get fired(): number {
    return this.#fired
  }

  /**
   * Records one drawn frame's interval against the target interval. Returns the step to take when
   * a full window was too slow, otherwise `null`. Windows do not overlap: after a step the next one
   * measures the new setting.
   */
  record(intervalMs: number, targetMs: number): GovernorStep | null {
    if (this.#fired >= 3 || !Number.isFinite(intervalMs) || intervalMs < 0) return null
    this.#samples.push(intervalMs)
    if (this.#samples.length < this.#window) return null
    const slow = percentile75(this.#samples) > this.#ratio * targetMs
    this.#samples = []
    if (!slow) return null
    this.#fired += 1
    return this.#fired === 1 ? 'scale' : this.#fired === 2 ? 'fps' : 'static'
  }

  /** Forgets the current window, e.g. after a pause: a resumed frame is not a slow frame. */
  reset(): void {
    this.#samples = []
  }
}
