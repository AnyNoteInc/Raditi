import { runnerLimits, type RunnerPollStats } from '@repo/domain'
import type { WarmSandboxes } from '@repo/local-turns'
import type { GatewayEgressTally } from '@repo/sandbox-providers'

/** How often the egress counts of the gateways are read through Docker. */
export const EGRESS_READ_MS = 60_000

/**
 * What only the runner sees of its VM, carried by its polls to core's metrics
 * (docs/plan/112-tech-dashboards.md, 3.7): the warm containers waiting now and their limit, and
 * the egress results of its gateways since this process — this runner session — started. The
 * counts are read every EGRESS_READ_MS and once more before a gateway is removed; a poll carries
 * the totals of the latest reads. Only counts leave here: no host, task or container.
 */
export class RunnerStats {
  #timer: NodeJS.Timeout | undefined
  #reading: Promise<void> | undefined

  constructor(
    private readonly deps: {
      egress: Pick<GatewayEgressTally, 'refresh' | 'totals'>
      /** The pool of warm containers; null when RUNNER_SANDBOX_WARM_MINUTES is 0. */
      warm: Pick<WarmSandboxes, 'pool'> | null
      readMs?: number
    },
  ) {}

  start(): void {
    this.#timer ??= setInterval(() => void this.read(), this.deps.readMs ?? EGRESS_READ_MS)
    this.#timer.unref()
  }

  stop(): void {
    clearInterval(this.#timer)
    this.#timer = undefined
  }

  /** One read of every gateway at a time; a slow Docker never piles them up. */
  read(): Promise<void> {
    return (this.#reading ??= this.deps.egress.refresh().finally(() => {
      this.#reading = undefined
    }))
  }

  snapshot(): RunnerPollStats {
    const cap = (value: number) => Math.min(runnerLimits.warmContainers, Math.max(0, value))
    const pool = this.deps.warm?.pool() ?? { idle: 0, limit: 0 }
    return {
      warm: { idle: cap(pool.idle), limit: cap(pool.limit) },
      egress: this.deps.egress.totals(),
    }
  }
}
