import { getQueueToken } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import type { Registry } from '@prometheus-io/client'
import type { PrismaClient } from '@repo/db'
import { queueNames, type QueueName } from '@repo/domain'
import { metricsEndpoint, PRISMA } from '@repo/service-runtime'
import type { Queue } from 'bullmq'

import type { CoreConfig } from '../config/config.ts'
import { BACKGROUND_JOBS, CORE_CONFIG } from '../config/config.tokens.ts'
import { OutboxBacklogMetrics } from '../outbox/outbox-metrics.ts'
import { METRICS_REGISTRY, METRICS_TOKEN } from './metrics.tokens.ts'
import { OpsMetricsRuntime } from './ops-metrics.runtime.ts'
import { QueueMetrics } from './queue-metrics.ts'
import { TaskMetrics } from './task-metrics.ts'

const endpoint = metricsEndpoint(METRICS_REGISTRY, METRICS_TOKEN)

/**
 * GET /metrics on the core port only — the MCP port is reachable from sandboxes —, with the core's
 * token, over the registry of the process
 * (MetricsRegistryModule, global), and the gauges of the state of the platform — tasks, queues,
 * outbox — counted in the background (docs/plan/112-tech-dashboards.md, §3.6).
 */
@Module({
  controllers: endpoint.controllers,
  providers: [
    ...endpoint.providers,
    {
      provide: METRICS_TOKEN,
      useFactory: (config: CoreConfig): string => config.metricsToken,
      inject: [CORE_CONFIG],
    },
    {
      provide: OpsMetricsRuntime,
      useFactory: (
        prisma: PrismaClient,
        registry: Registry,
        background: boolean,
        ...queues: Queue[]
      ) => {
        const byName = new Map<QueueName, Queue>()
        queueNames.forEach((name, index) => {
          const queue = queues[index]
          if (queue) byName.set(name, queue)
        })
        const tasks = new TaskMetrics(prisma)
        const outbox = new OutboxBacklogMetrics(prisma)
        const jobs = new QueueMetrics(byName)
        tasks.register(registry)
        outbox.register(registry)
        jobs.register(registry)
        return new OpsMetricsRuntime(
          [
            { name: 'tasks', refresh: () => tasks.refresh() },
            { name: 'outbox', refresh: () => outbox.refresh() },
            { name: 'queues', refresh: () => jobs.refresh() },
          ],
          background,
        )
      },
      inject: [
        PRISMA,
        METRICS_REGISTRY,
        BACKGROUND_JOBS,
        ...queueNames.map((name) => getQueueToken(name)),
      ],
    },
  ],
})
export class MetricsModule {}
