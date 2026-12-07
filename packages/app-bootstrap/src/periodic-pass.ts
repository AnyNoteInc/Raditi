export interface PeriodicPassOptions {
  everyMs: number
  /** Whether start() also runs a pass at once, not only after the first interval. Default true. */
  immediately?: boolean
}

/**
 * The background pass of a process on a timer: one at a time — a tick that finds the last pass
 * still going joins it —, an unref'd timer that never holds the process, nothing after stop().
 * The pass catches what it wants logged; a rejection is the caller's.
 */
export class PeriodicPass {
  readonly #pass: () => Promise<unknown>
  readonly #everyMs: number
  readonly #immediately: boolean
  #timer: NodeJS.Timeout | undefined
  #pending: Promise<void> | undefined
  #stopped = false

  constructor(pass: () => Promise<unknown>, { everyMs, immediately = true }: PeriodicPassOptions) {
    this.#pass = pass
    this.#everyMs = everyMs
    this.#immediately = immediately
  }

  /** Once stop() was called: a long pass checks it between its rows. */
  get stopped(): boolean {
    return this.#stopped
  }

  /** Starts the timer; a second call or one after stop() does nothing. */
  start(): void {
    if (this.#stopped || this.#timer) return
    this.#timer = setInterval(() => void this.run(), this.#everyMs)
    this.#timer.unref()
    if (this.#immediately) void this.run()
  }

  /** One pass now; a call while one runs joins it, a call after stop() does nothing. */
  run(): Promise<void> {
    if (this.#stopped) return Promise.resolve()
    if (this.#pending) return this.#pending
    // The pass starts now, in this call; one that throws at once rejects like one that fails later.
    const pending = new Promise<unknown>((resolve) => resolve(this.#pass()))
      .then(() => undefined)
      .finally(() => {
        if (this.#pending === pending) this.#pending = undefined
      })
    this.#pending = pending
    return pending
  }

  /** Stops the timer and further passes; resolves with the pass still going, if the caller waits. */
  stop(): Promise<void> {
    this.#stopped = true
    clearInterval(this.#timer)
    this.#timer = undefined
    return this.#pending ?? Promise.resolve()
  }
}
