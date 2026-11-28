import { Logger, Module } from '@nestjs/common'
import { Counter, type Registry } from '@prometheus-io/client'
import type { PrismaClient } from '@repo/db'
import type { ObjectStorage, SecretStore } from '@repo/domain'
import { PRISMA, SECRET_STORE } from '@repo/service-runtime'

import { BACKGROUND_JOBS } from '../config/config.tokens.ts'
import { OBJECT_STORAGE } from '../infra/infra.tokens.ts'
import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'
import { RawTurnLogs, rawLogRowsIn, type RawLogOutcome } from './raw-turn-logs.ts'
import {
  RetentionSweep,
  RetentionSweepRuntime,
  retentionRowsIn,
  retentionSweepKinds,
} from './retention-sweep.ts'

const segmentOutcomes: readonly RawLogOutcome[] = ['written', 'failed', 'dropped']

/**
 * The raw logs of turns in raditi-logs and the retention of the facts of turns
 * (docs/plan/101-harness-reliability.md, К2, ОН19). The turn engine imports it for RawTurnLogs.
 */
@Module({
  providers: [
    {
      provide: RawTurnLogs,
      useFactory: (
        db: PrismaClient,
        storage: ObjectStorage,
        secrets: SecretStore,
        registry: Registry,
      ) => {
        const segments = new Counter({
          name: 'raditi_turn_raw_log_segments_total',
          help: 'Segments of the raw output of turns sealed into raditi-logs, by outcome',
          labelNames: ['outcome'],
          registers: [registry],
        })
        for (const outcome of segmentOutcomes) segments.inc({ outcome }, 0)
        return new RawTurnLogs({
          rows: rawLogRowsIn(db),
          storage,
          secrets,
          logger: new Logger('RawTurnLogs'),
          onSegment: (outcome) => segments.inc({ outcome }),
        })
      },
      inject: [PRISMA, OBJECT_STORAGE, SECRET_STORE, METRICS_REGISTRY],
    },
    {
      provide: RetentionSweep,
      useFactory: (db: PrismaClient, storage: ObjectStorage, registry: Registry) => {
        const swept = new Counter({
          name: 'raditi_retention_swept_total',
          help: 'Raw turn log segments and fact rows of turns removed by age, or with their workspace or task',
          labelNames: ['kind'],
          registers: [registry],
        })
        for (const kind of retentionSweepKinds) swept.inc({ kind }, 0)
        return new RetentionSweep({
          rows: retentionRowsIn(db),
          storage,
          logger: new Logger('RetentionSweep'),
          onSwept: (kind, count) => swept.inc({ kind }, count),
        })
      },
      inject: [PRISMA, OBJECT_STORAGE, METRICS_REGISTRY],
    },
    {
      provide: RetentionSweepRuntime,
      useFactory: (sweep: RetentionSweep, background: boolean) =>
        new RetentionSweepRuntime(sweep, background),
      inject: [RetentionSweep, BACKGROUND_JOBS],
    },
  ],
  exports: [RawTurnLogs],
})
export class TurnLogsModule {}
