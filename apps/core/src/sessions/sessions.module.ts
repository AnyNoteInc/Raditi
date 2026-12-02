import { Module } from '@nestjs/common'
import type { Registry } from '@prometheus-io/client'
import type { ObjectStorage, SecretStore } from '@repo/domain'
import { SECRET_STORE } from '@repo/service-runtime'

import { OBJECT_STORAGE } from '../infra/infra.tokens.ts'
import { sandboxMetrics } from '../metrics/sandbox-metrics.ts'
import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'
import { SnapshotService } from './snapshot.service.ts'

/** Host-only service; P2 supplies the sandbox and site lease when executing a turn. */
@Module({
  providers: [
    {
      provide: SnapshotService,
      useFactory: (storage: ObjectStorage, secrets: SecretStore, registry: Registry | null) =>
        new SnapshotService(storage, secrets, registry ? sandboxMetrics(registry) : undefined),
      inject: [OBJECT_STORAGE, SECRET_STORE, { token: METRICS_REGISTRY, optional: true }],
    },
  ],
  exports: [SnapshotService],
})
export class SessionsModule {}
