/**
 * Failed pages of a turn by host (docs/plan/101-harness-reliability.md, С8): after two failures on
 * one site the agent is told so, and leaves the site instead of trying a third address on it.
 *
 * Only in memory of this process and only for a while: a host name (never a path, a query or a
 * whole address) and a count, per turn. Nothing of it is logged or stored. A turn that moved to
 * another process starts counting again, which only makes the hint later.
 */

export interface WebHostFailuresOptions {
  /** A turn untouched this long is forgotten. A turn lasts at most hours. */
  ttlMs?: number
  /** At most this many turns are remembered; the least recently used go first. */
  maxTurns?: number
  /** At most this many hosts of one turn; later ones are not counted. */
  maxHostsPerTurn?: number
  now?: () => number
}

/** After this many failures on a host its failures say so. */
export const HOST_FAILURES_TO_LEAVE = 2

interface TurnFailures {
  touched: number
  hosts: Map<string, number>
  /** The host whose blocked page the browser shows now: observing it again is no new failure. */
  shownBlocked: string | null
}

export class WebHostFailures {
  readonly #turns = new Map<string, TurnFailures>()
  readonly #ttlMs: number
  readonly #maxTurns: number
  readonly #maxHosts: number
  readonly #now: () => number

  constructor(options: WebHostFailuresOptions = {}) {
    this.#ttlMs = options.ttlMs ?? 6 * 60 * 60 * 1000
    this.#maxTurns = options.maxTurns ?? 5_000
    this.#maxHosts = options.maxHostsPerTurn ?? 64
    this.#now = options.now ?? Date.now
  }

  /** Counts one failure on a host; answers how many the turn has on it now. */
  fail(turn: string, host: string): number {
    const failures = this.#turn(turn)
    const count = failures.hosts.get(host)
    if (count === undefined && failures.hosts.size >= this.#maxHosts) return 0
    const next = (count ?? 0) + 1
    failures.hosts.set(host, next)
    return next
  }

  /** How many failures the turn has on a host. */
  count(turn: string, host: string): number {
    return this.#turns.get(turn)?.hosts.get(host) ?? 0
  }

  /** A failure of a page the browser now shows blocked; observing it again counts nothing. */
  failShown(turn: string, host: string): number {
    const failures = this.#turn(turn)
    if (failures.shownBlocked === host) return failures.hosts.get(host) ?? 0
    failures.shownBlocked = host
    return this.fail(turn, host)
  }

  /** The browser went to another page: a blocked page it shows again is a new failure. */
  navigated(turn: string): void {
    const failures = this.#turns.get(turn)
    if (failures) failures.shownBlocked = null
  }

  #turn(turn: string): TurnFailures {
    const now = this.#now()
    this.#sweep(now)
    let failures = this.#turns.get(turn)
    if (failures) this.#turns.delete(turn)
    else failures = { touched: now, hosts: new Map(), shownBlocked: null }
    failures.touched = now
    // Kept in the order of use: the oldest is always first.
    this.#turns.set(turn, failures)
    while (this.#turns.size > this.#maxTurns) {
      const oldest = this.#turns.keys().next().value
      if (oldest === undefined) break
      this.#turns.delete(oldest)
    }
    return failures
  }

  #sweep(now: number): void {
    for (const [turn, failures] of this.#turns) {
      if (now - failures.touched < this.#ttlMs) break
      this.#turns.delete(turn)
    }
  }
}
