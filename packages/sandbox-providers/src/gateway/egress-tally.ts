import { sandboxEgressResults, type SandboxEgressResult } from '@repo/domain'

export type EgressCounts = Record<SandboxEgressResult, number>

/** The counts file of a gateway is a few hundred bytes; anything larger is not read. */
export const EGRESS_COUNTS_BYTES = 4096
/** Gateways that ended, remembered so a late read never counts one of them again. */
const ENDED_REMEMBERED = 1024

const zeros = (): EgressCounts =>
  Object.fromEntries(sandboxEgressResults.map((result) => [result, 0])) as EgressCounts

const known = new Set<string>(sandboxEgressResults)

/**
 * The counts file of a gateway (infra/sandbox/gateway.mjs, egressTally) as the closed list of
 * sandboxEgressResults: a result off the list adds to `other`; anything but a JSON object of
 * non-negative safe integers is no reading at all (null). Never a key of its own reaches a total.
 */
export function parseEgressCounts(text: string): EgressCounts | null {
  if (text.length > EGRESS_COUNTS_BYTES) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const counts = zeros()
  for (const [key, count] of Object.entries(value)) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return null
    const result = (known.has(key) ? key : 'other') as SandboxEgressResult
    counts[result] = Math.min(Number.MAX_SAFE_INTEGER, counts[result] + count)
  }
  return counts
}

/**
 * The egress results of the gateways of this process (docs/plan/112-tech-dashboards.md, 3.7),
 * summed since it started. Each gateway's proxy keeps its own cumulative counts; the tally keeps
 * the last reading of each and adds only what grew since, so a second read of the same counts,
 * or a late one older than the last, adds nothing. A gateway this process started counts from
 * zero; one it found running (a turn adopted after a restart) from its first reading — what came
 * before was the previous process's. A gateway that ended is never read again.
 */
export class GatewayEgressTally {
  /** The last reading of each gateway; null — found running, not read yet. */
  readonly #gateways = new Map<string, EgressCounts | null>()
  readonly #ended = new Set<string>()
  readonly #totals = zeros()
  #reader: (() => Promise<void>) | undefined

  /** A gateway this process prepared: everything it counts is this process's. */
  started(resourceId: string): void {
    if (this.#ended.has(resourceId)) return
    this.#gateways.set(resourceId, zeros())
  }

  /** A gateway found running: its first reading is the base, not a count. */
  adopted(resourceId: string): void {
    if (this.#ended.has(resourceId) || this.#gateways.has(resourceId)) return
    this.#gateways.set(resourceId, null)
  }

  tracks(resourceId: string): boolean {
    return this.#gateways.has(resourceId)
  }

  tracked(): string[] {
    return [...this.#gateways.keys()]
  }

  /** A reading of the counts file of `resourceId`; an unreadable one is dropped. */
  observe(resourceId: string, text: string): void {
    if (!this.#gateways.has(resourceId)) return
    const counts = parseEgressCounts(text)
    if (!counts) return
    const last = this.#gateways.get(resourceId)
    if (!last) {
      this.#gateways.set(resourceId, counts)
      return
    }
    for (const result of sandboxEgressResults) {
      const grown = counts[result] - last[result]
      if (grown <= 0) continue
      last[result] = counts[result]
      this.#totals[result] = Math.min(Number.MAX_SAFE_INTEGER, this.#totals[result] + grown)
    }
  }

  /** The gateway is removed: forgotten, and no later reading of it counts. */
  ended(resourceId: string): void {
    this.#gateways.delete(resourceId)
    this.#ended.delete(resourceId)
    this.#ended.add(resourceId)
    if (this.#ended.size > ENDED_REMEMBERED) this.#ended.delete(this.#ended.values().next().value!)
  }

  /** The counts since this process started, by result. */
  totals(): EgressCounts {
    return { ...this.#totals }
  }

  /** The gateway manager reads every tracked gateway through this. */
  attach(reader: () => Promise<void>): void {
    this.#reader = reader
  }

  /** Reads every tracked gateway now; a failure leaves the totals as they were. */
  async refresh(): Promise<void> {
    await this.#reader?.().catch(() => {})
  }
}
