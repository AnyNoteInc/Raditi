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

/** What became of a try of the picture of a diagram in Telegram (docs/plan/113-document-diagrams.md, СД15). */
export type TelegramDiagramResult = 'photo' | 'error' | 'text' | 'skipped' | 'pending' | 'failed'

/**
 * `raditi_telegram_diagrams_total{result}`: every try of the picture of a diagram — `photo` sent,
 * `error` its text did not parse (the line and the text sent), `text` no picture in time (the text
 * sent), `skipped` no place or no diagram, `pending` waiting for core to draw it, `failed` Telegram
 * or the worker failed the try. No id in a label.
 */
export function telegramDiagramMetrics(
  registry: Registry | null | undefined,
): (result: TelegramDiagramResult) => void {
  if (!registry) return () => {}
  const counter = counterOnce(registry, {
    name: 'raditi_telegram_diagrams_total',
    help: 'Tries of the pictures of the diagrams of answers in Telegram, by result',
    labelNames: ['result'],
  })
  return (result) => counter.inc({ result })
}
