import { Gauge, type Registry } from '@prometheus-io/client'
import type { PrismaClient } from '@repo/db'
import { taskStatuses, type TaskStatus } from '@repo/domain'

/**
 * The tasks of the platform by status (spec §7) and the age of the oldest one in `queued` — the
 * alert of spec §19 (`TaskQueuedTooLong`). Counted by OpsMetricsRuntime every few seconds: a
 * scrape reads the last count and never queries the database. Exact counts over the whole table:
 * the index `tasks (status, updated_at)` serves both statements. No id is a label.
 */
export class TaskMetrics {
  #byStatus: Record<TaskStatus, number> | null = null
  #oldestQueued: number | null = null

  constructor(private readonly db: Pick<PrismaClient, '$queryRaw'>) {}

  /** Counts again; a failed count rejects and keeps the last one. */
  async refresh(): Promise<void> {
    const rows = await this.db.$queryRaw<Array<{ status: string; tasks: bigint | number }>>`
      SELECT status::text AS status, count(*) AS tasks FROM tasks GROUP BY status`
    const [oldest] = await this.db.$queryRaw<Array<{ age: number | null }>>`
      SELECT EXTRACT(EPOCH FROM (now() - min(updated_at)))::float8 AS age
      FROM tasks WHERE status = 'queued'`
    const byStatus = Object.fromEntries(taskStatuses.map((status) => [status, 0])) as Record<
      TaskStatus,
      number
    >
    for (const row of rows)
      if ((taskStatuses as readonly string[]).includes(row.status))
        byStatus[row.status as TaskStatus] = Number(row.tasks)
    this.#byStatus = byStatus
    this.#oldestQueued = Math.max(0, oldest?.age ?? 0)
  }

  register(registry: Registry): void {
    const counted = () => this.#byStatus
    const oldest = () => this.#oldestQueued
    new Gauge({
      name: 'raditi_tasks',
      help: 'Tasks by status of spec §7, all of them, counted every 15 s',
      labelNames: ['status'],
      registers: [registry],
      collect() {
        const byStatus = counted()
        if (byStatus === null) return
        for (const status of taskStatuses) this.set({ status }, byStatus[status])
      },
    })
    new Gauge({
      name: 'raditi_task_oldest_queued_age_seconds',
      help: 'Seconds since the oldest queued task last changed (became queued); 0 when none waits',
      registers: [registry],
      collect() {
        const age = oldest()
        if (age !== null) this.set(age)
      },
    })
  }
}
