import type { Registry } from '@prometheus-io/client'

import { counterOnce } from '../metrics/metric-once.ts'

export type TelegramPollResult = 'ok' | 'error'

/**
 * `raditi_telegram_updates_total{result}`: every poll of the bot's updates (`getUpdates` through
 * the proxies and the relay of what it read to web) — `ok` when the pass went through, `error`
 * when Telegram, the proxy or the database failed it.
 */
export function telegramPollMetrics(
  registry: Registry | null | undefined,
): (result: TelegramPollResult) => void {
  if (!registry) return () => {}
  const counter = counterOnce(registry, {
    name: 'raditi_telegram_updates_total',
    help: 'Polls of the updates of the bot of the chat (getUpdates and the relay to web), by result',
    labelNames: ['result'],
  })
  return (result) => counter.inc({ result })
}
