import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import {
  deleteExpiredLayoutChecks,
  deleteExpiredWebPageReads,
  deleteExpiredWebSearchCalls,
  deleteTurnRawLog,
  listExpiredTurnRawLogs,
  listOrphanTurnRawLogs,
  type PrismaClient,
  type StoredTurnRawLog,
} from '@repo/db'
import { withTimeout, type ObjectStorage } from '@repo/domain'

import { rawLogObjectKeys } from './raw-log-seal.ts'

// The retention of the facts of turns (docs/plan/101-harness-reliability.md, К2, ОН19): the raw
// logs of turns leave raditi-logs after 180 days (spec §14) — objects first, then the row, so a
// stop between the two only repeats the deletes (S3 deletes a missing key without an error) — and
// the rows of `artifact_layout_checks` (180 days), `web_search_calls` (400 days) and
// `web_page_reads` (180 days, plan 102, И2) are deleted by age (@repo/db, usage-retention.ts). The raw logs of a deleted workspace (or task) go the same
// way at once, whatever their age (`raw_log_orphan`, default of 28.11.2026): the rows keep no
// foreign keys, so a deletion leaves them here. Hourly, in the process that runs the background jobs;
// each kind is bounded per pass, and what is left waits for the next one.

export const RETENTION_SWEEP_INTERVAL_MS = 60 * 60_000
/** Raw log segments a pass removes at most. */
export const RAW_LOG_SWEEP_BATCH = 200
/** Rows of a table one statement deletes, and statements a pass runs for it. */
export const ROW_SWEEP_BATCH = 5_000
export const ROW_SWEEP_STATEMENTS = 20
const OPERATION_TIMEOUT_MS = 30_000

export type RetentionSweepKind =
  'raw_log' | 'raw_log_orphan' | 'layout_check' | 'web_search' | 'web_page_read'
export const retentionSweepKinds: readonly RetentionSweepKind[] = [
  'raw_log',
  'raw_log_orphan',
  'layout_check',
  'web_search',
  'web_page_read',
]

/** The rows the sweep reads and deletes (@repo/db). */
export interface RetentionRows {
  expiredRawLogs(limit: number): Promise<StoredTurnRawLog[]>
  /** Segments whose workspace or task row is gone. */
  orphanRawLogs(limit: number): Promise<StoredTurnRawLog[]>
  deleteRawLog(id: string): Promise<boolean>
  deleteLayoutChecks(limit: number): Promise<number>
  deleteWebSearchCalls(limit: number): Promise<number>
  /** Reads of raditi_read_page older than WEB_PAGE_READ_RETENTION_DAYS (plan 102, И2). */
  deleteWebPageReads(limit: number): Promise<number>
}

export const retentionRowsIn = (
  db: Pick<PrismaClient, '$queryRaw' | '$executeRaw'>,
): RetentionRows => ({
  expiredRawLogs: (limit) => listExpiredTurnRawLogs(db, { limit }),
  orphanRawLogs: (limit) => listOrphanTurnRawLogs(db, { limit }),
  deleteRawLog: (id) => deleteTurnRawLog(db, { id }),
  deleteLayoutChecks: (limit) => deleteExpiredLayoutChecks(db, { limit }),
  deleteWebSearchCalls: (limit) => deleteExpiredWebSearchCalls(db, { limit }),
  deleteWebPageReads: (limit) => deleteExpiredWebPageReads(db, { limit }),
})

export interface RetentionSweepDependencies {
  rows: RetentionRows
  storage: Pick<ObjectStorage, 'delete'>
  logger?: { warn(message: string): void }
  /** How many of a kind a pass removed. */
  onSwept?: (kind: RetentionSweepKind, count: number) => void
}

export class RetentionSweep {
  readonly #logger: { warn(message: string): void }
  readonly #shutdown = new AbortController()
  #pending: Promise<void> | null = null

  constructor(private readonly deps: RetentionSweepDependencies) {
    this.#logger = deps.logger ?? new Logger('RetentionSweep')
  }

  tick(): Promise<void> {
    if (this.#shutdown.signal.aborted) return Promise.resolve()
    if (this.#pending) return this.#pending
    const pending = this.#sweep().finally(() => {
      if (this.#pending === pending) this.#pending = null
    })
    this.#pending = pending
    return pending
  }

  async close(): Promise<void> {
    this.#shutdown.abort()
    if (this.#pending)
      await withTimeout(this.#pending, 1_000, 'Retention sweep stop timeout').catch(() => {})
  }

  async #sweep(): Promise<void> {
    const { rows } = this.deps
    await this.#stage('raw_log', () => this.#rawLogs((limit) => rows.expiredRawLogs(limit)))
    await this.#stage('raw_log_orphan', () => this.#rawLogs((limit) => rows.orphanRawLogs(limit)))
    await this.#stage('layout_check', () => this.#rows((limit) => rows.deleteLayoutChecks(limit)))
    await this.#stage('web_search', () => this.#rows((limit) => rows.deleteWebSearchCalls(limit)))
    await this.#stage('web_page_read', () => this.#rows((limit) => rows.deleteWebPageReads(limit)))
  }

  async #stage(kind: RetentionSweepKind, operation: () => Promise<number>): Promise<void> {
    if (this.#shutdown.signal.aborted) return
    try {
      const count = await operation()
      if (count > 0) this.deps.onSwept?.(kind, count)
    } catch {
      if (!this.#shutdown.signal.aborted) this.#logger.warn(`retention_sweep_failed kind=${kind}`)
    }
  }

  async #rawLogs(list: (limit: number) => Promise<StoredTurnRawLog[]>): Promise<number> {
    const { rows, storage } = this.deps
    const expired = await withTimeout(
      list(RAW_LOG_SWEEP_BATCH),
      OPERATION_TIMEOUT_MS,
      'Retention sweep list timeout',
    )
    let removed = 0
    for (const log of expired) {
      if (this.#shutdown.signal.aborted) break
      try {
        for (const key of rawLogObjectKeys(log.prefix))
          await withTimeout(storage.delete('logs', key), OPERATION_TIMEOUT_MS, 'S3 delete timeout')
        if (await rows.deleteRawLog(log.id)) removed += 1
      } catch {
        // Left for the next pass; the next segment may still go.
        this.#logger.warn('retention_sweep_failed kind=raw_log_segment')
      }
    }
    return removed
  }

  async #rows(remove: (limit: number) => Promise<number>): Promise<number> {
    let removed = 0
    for (let statement = 0; statement < ROW_SWEEP_STATEMENTS; statement++) {
      if (this.#shutdown.signal.aborted) break
      const count = await withTimeout(
        remove(ROW_SWEEP_BATCH),
        OPERATION_TIMEOUT_MS,
        'Retention sweep delete timeout',
      )
      removed += count
      if (count < ROW_SWEEP_BATCH) break
    }
    return removed
  }
}

/** The hourly timer, only in the process that runs the background jobs. */
export class RetentionSweepRuntime implements OnApplicationBootstrap, OnModuleDestroy {
  #timer: NodeJS.Timeout | undefined
  #closing = false

  constructor(
    private readonly sweep: Pick<RetentionSweep, 'tick' | 'close'>,
    private readonly background: boolean,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.background || this.#timer || this.#closing) return
    this.#timer = setInterval(() => void this.sweep.tick(), RETENTION_SWEEP_INTERVAL_MS)
    this.#timer.unref()
    void this.sweep.tick()
  }

  async onModuleDestroy(): Promise<void> {
    if (this.#closing) return
    this.#closing = true
    clearInterval(this.#timer)
    this.#timer = undefined
    await this.sweep.close()
  }
}
