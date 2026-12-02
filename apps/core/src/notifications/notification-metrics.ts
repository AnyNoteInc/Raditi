import type { Registry } from '@prometheus-io/client'

import { counterOnce } from '../metrics/metric-once.ts'

/**
 * The channels core sends to people by: letters (the queue `notifications`), Web Push of the
 * cabinet and the bot in Telegram (its messages and the notices it tells).
 */
export const notificationChannels = ['email', 'push', 'telegram'] as const
export type NotificationChannel = (typeof notificationChannels)[number]
export type NotificationResult = 'ok' | 'error'

/** Counts one try of a channel. */
export type NotificationSent = (channel: NotificationChannel, result: NotificationResult) => void

export const noNotificationMetrics: NotificationSent = () => {}

/**
 * `raditi_notifications_total{channel,result}`: every try to send — a retry of a letter or of a
 * message of the bot counts again. One counter for the whole process, whichever module counts.
 */
export function notificationMetrics(registry: Registry | null | undefined): NotificationSent {
  if (!registry) return noNotificationMetrics
  const counter = counterOnce(registry, {
    name: 'raditi_notifications_total',
    help: 'Tries to send a letter, a Web Push or a message of the bot, by channel and result',
    labelNames: ['channel', 'result'],
  })
  return (channel, result) => counter.inc({ channel, result })
}
