import { Module } from '@nestjs/common'
import { metricsEndpoint } from '@repo/service-runtime'

import type { BrowserWorkerConfig } from '../config/config.ts'
import { BROWSER_CONFIG } from '../config/config.module.ts'
import { METRICS_REGISTRY, METRICS_TOKEN } from './metrics.tokens.ts'

const endpoint = metricsEndpoint(METRICS_REGISTRY, METRICS_TOKEN)

/**
 * GET /metrics on the worker's port, with METRICS_TOKEN, over the registry of the process
 * (MetricsRegistryModule, global). The worker's own token does not open it.
 */
@Module({
  controllers: endpoint.controllers,
  providers: [
    ...endpoint.providers,
    {
      provide: METRICS_TOKEN,
      useFactory: (config: BrowserWorkerConfig): string => config.metricsToken,
      inject: [BROWSER_CONFIG],
    },
  ],
})
export class MetricsModule {}
