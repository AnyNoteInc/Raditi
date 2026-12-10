import { describe, expect, it } from 'vitest'
import {
  feedBrowserReasons,
  feedCancelledBys,
  feedCeilingReasons,
  feedLimits,
  feedReleaseOutcomes,
  feedUndoReasons,
  feedUpdateOutcomes,
  taskWaitingReasons,
} from './client-feed.ts'
import * as labels from './client-feed-labels.ts'
import {
  creditsCountText,
  FEED_REMOVED_AUTHOR,
  feedBrowserQuestionTextOf,
  feedCancelledSentence,
  feedCancelledText,
  feedCeilingText,
  feedDurationText,
  feedQueuedText,
  feedRedoText,
  feedReleaseKeptText,
  feedReleaseText,
  feedRewindText,
  feedTooLongText,
  feedUndoKeptText,
  feedUndoReasonText,
  feedUndoText,
  feedUpdateText,
  feedWorkedText,
} from './client-feed-labels.ts'
import { isFeedText } from './client-feed-text.ts'

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap(stringsOf)
}

const pack = { credits: 100, price: '1\u00a0990' }
const renewal = { date: '18 октября', credits: 300 }

const allTexts = [
  ...Object.values(labels)
    .filter((value) => typeof value !== 'function')
    .flatMap(stringsOf),
  ...[null, ...taskWaitingReasons].flatMap((w) => [feedQueuedText(w), feedQueuedText(w, false)]),
  ...[0, 14, 134, 1200].flatMap((s) => [feedDurationText(s), feedWorkedText(s)]),
  ...feedCancelledBys.flatMap((by) => [
    feedCancelledSentence(by) ?? '',
    feedCancelledSentence(by, 'Анна Петрова') ?? '',
  ]),
  ...feedCeilingReasons.flatMap((reason) => [
    feedCeilingText({ reason, spent: 10, held: 12, left: 2 }),
    feedCeilingText({ reason, spent: 10, held: 12, left: 2 }, { pack, renewal }),
  ]),
  feedTooLongText(feedLimits.requestText),
  ...[0, 1, 2, 5, 2500].map(creditsCountText),
  ...feedReleaseOutcomes.map((outcome) => feedReleaseText(outcome, 'v1.4.0')),
  ...feedUpdateOutcomes.map((outcome) => feedUpdateText(outcome, 3)),
  ...feedReleaseKeptText({ records: 1, tables: 1 }),
  ...feedReleaseOutcomes.map((outcome) =>
    feedUndoText(outcome, { undone: 'v1.4.0', version: 'v1.4.1', returnsTo: 'v1.3.0' }),
  ),
  ...feedUndoReasons.map(feedUndoReasonText),
  feedUndoKeptText(3) ?? '',
  ...feedBrowserReasons.flatMap((r) => [
    feedBrowserQuestionTextOf(r, true),
    feedBrowserQuestionTextOf(r, false),
  ]),
]

describe('client-feed-labels invariants', () => {
  it('keeps every client string free of code markers, template leaks, VAT/receipts, and invalid characters', () => {
    for (const text of allTexts) {
      expect(text.trim(), text).toBe(text)
      expect(text).not.toBe('')
      expect(text.replaceAll('«Встроенные MCP»', '«»'), text).not.toMatch(/[A-Za-z_]/)
      expect(text, text).not.toMatch(/[{}]|undefined|NaN|null|НДС|чек/u)
      expect(isFeedText(text), text).toBe(true)
    }
  })

  it('formats durations including zero, negative, fractional, and NaN values', () => {
    expect(feedDurationText(0)).toBe('0 с')
    expect(feedDurationText(134.9)).toBe('2 мин 14 с')
    expect(feedDurationText(-5)).toBe('0 с')
    expect(feedDurationText(Number.NaN)).toBe('0 с')
  })

  it('handles cancellation author normalization and trailing periods cleanly', () => {
    expect(feedCancelledSentence(null, 'Анна')).toBeNull()
    expect(feedCancelledSentence('customer', '  Иван ')).toBe('Задачу остановил(а) Иван.')
    expect(feedCancelledSentence('stopped', 'Иван П. ')).toBe('Задачу остановил(а) Иван П.')
    expect(feedCancelledSentence('stopped', FEED_REMOVED_AUTHOR)).toBe(
      'Задачу остановил(а) Участник.',
    )
    expect(feedCancelledSentence('customer', ' . . ')).toBe(feedCancelledText.customer)
    expect(feedCancelledSentence('queue_timeout', 'Анна')).toBe(feedCancelledText.queue_timeout)
  })

  it('omits pack and renewal offers when billing did not provide them', () => {
    const bare = feedCeilingText({ reason: 'credits', spent: 10, held: 12, left: 2 })
    expect(bare).not.toMatch(/₽|пакет|дождитесь|отложен/u)
    expect(feedCeilingText({ reason: 'credits', spent: 10, held: 1, left: 0 }, { pack })).toContain(
      '100 кредитов за 1\u00a0990 ₽',
    )
    expect(
      feedCeilingText({ reason: 'credits', spent: 10, held: 1, left: 0 }, { pack, renewal }),
    ).toContain('18 октября')
  })

  it('distinguishes files vs chat-only rewind and redo outcomes', () => {
    expect(feedRewindText({ files: false, site: 'none' })).not.toBe(
      feedRewindText({ files: true, site: 'check' }),
    )
    expect(feedRedoText({ files: false })).not.toBe(feedRedoText({ files: true }))
    expect(feedQueuedText('site', false)).toBe(feedQueuedText(null))
  })
})
