import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject, Optional } from '@nestjs/common'
import type { Registry } from '@prometheus-io/client'
import { isDomainError } from '@repo/domain'
import type { Mailer } from '@repo/mail'
import { deliverNotification, NOTIFICATIONS_QUEUE } from '@repo/notifications'
import { UnrecoverableError, type Job } from 'bullmq'

import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'
import { CoreWorkerHost } from '../queue/worker-host.ts'
import { notificationMetrics, type NotificationSent } from './notification-metrics.ts'
import { MAILER } from './notifications.tokens.ts'

/**
 * Delivers the notifications queue: job name = notification type, job data = payload.
 * Invalid jobs (BAD_REQUEST) fail at once; delivery errors are retried with the queue's
 * backoff. Logs carry the job name and id only: payloads hold addresses and one-time links.
 */
@Processor(NOTIFICATIONS_QUEUE, { concurrency: 5 })
export class NotificationsProcessor extends CoreWorkerHost {
  readonly #sent: NotificationSent

  constructor(
    @Inject(MAILER) private readonly mailer: Mailer,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super(NOTIFICATIONS_QUEUE)
    this.#sent = notificationMetrics(registry)
  }

  async process(job: Job): Promise<void> {
    try {
      await deliverNotification({ type: job.name, payload: job.data }, { mailer: this.mailer })
      this.#sent('email', 'ok')
    } catch (err) {
      this.#sent('email', 'error')
      if (isDomainError(err) && err.code === 'BAD_REQUEST') {
        throw new UnrecoverableError(err.message)
      }
      throw err
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logFailedJob('Notification', job, err)
  }
}
