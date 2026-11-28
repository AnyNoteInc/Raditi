import { describe, expect, it } from 'vitest'

import { feedRowSchema, readFeedRow } from './client-feed.ts'
import {
  factsInTheirTurns,
  feedFactsPayloadSchema,
  feedFactsShown,
  feedFactsText,
} from './feed-facts.ts'

const layout = (changed: number, checked: number, flagged = 0, unit = 'slide' as const) => ({
  unit,
  changed,
  checked,
  flagged,
})

describe('feed.facts (plan 101, С2)', () => {
  it('tells the frames left unchecked and the links not opened in one line', () => {
    expect(feedFactsText({ layout: layout(22, 20), sources: { unopened: 2, snippet: 0 } })).toBe(
      'Проверено оформление 20 из 22 слайдов. Ссылки, которые агент не открывал: 2.',
    )
  })

  it('declines the noun after «из» and «на»', () => {
    expect(feedFactsText({ layout: layout(21, 0), sources: null })).toBe(
      'Проверено оформление 0 из 21 слайда.',
    )
    expect(feedFactsText({ layout: { ...layout(3, 3, 1), unit: 'screen' }, sources: null })).toBe(
      'Проверено оформление 3 из 3 экранов, замечания остались на 1 экране.',
    )
    expect(feedFactsText({ layout: { ...layout(5, 4, 2), unit: 'picture' }, sources: null })).toBe(
      'Проверено оформление 4 из 5 изображений, замечания остались на 2 изображениях.',
    )
    expect(feedFactsText({ layout: { ...layout(2, 1), unit: 'frame' }, sources: null })).toBe(
      'Проверено оформление 1 из 2 кадров.',
    )
  })

  it('names the links known only from the search results apart', () => {
    expect(feedFactsText({ layout: null, sources: { unopened: 0, snippet: 3 } })).toBe(
      'Ссылки, которые агент видел только в результатах поиска: 3.',
    )
  })

  it('says nothing when all is checked, and such a row is never written', () => {
    const quiet = { layout: layout(4, 4), sources: { unopened: 0, snippet: 0 } }
    expect(feedFactsShown(quiet)).toBe(false)
    expect(feedFactsText(quiet)).toBe('')
    expect(feedFactsPayloadSchema.safeParse({ v: 1, ...quiet }).success).toBe(false)
    expect(feedFactsPayloadSchema.safeParse({ v: 1, layout: null, sources: null }).success).toBe(
      false,
    )
  })

  it('refuses counts that do not add up', () => {
    const write = (value: unknown) =>
      feedRowSchema.safeParse({
        type: 'feed.facts',
        payload: { v: 1, layout: value, sources: null },
      }).success
    expect(write(layout(2, 3))).toBe(false)
    expect(write(layout(3, 2, 3))).toBe(false)
    expect(write({ ...layout(3, 2), unit: 'page' })).toBe(false)
    expect(write(layout(3, 2))).toBe(true)
  })

  it('reads a unit added later as a frame', () => {
    expect(
      readFeedRow('feed.facts', {
        v: 1,
        layout: { ...layout(3, 1), unit: 'board' },
        sources: null,
      }),
    ).toEqual({ type: 'feed.facts', layout: { ...layout(3, 1), unit: 'frame' }, sources: null })
  })

  describe('claims (К3, ОН20)', () => {
    const facts = (claims: unknown) => ({ v: 1, layout: null, sources: null, claims })

    it('tells at most three quotes with the platform reason, after the other facts', () => {
      expect(
        feedFactsText({
          layout: null,
          sources: { unopened: 1, snippet: 0 },
          claims: [
            { kind: 'arithmetic', quote: 'выручка удвоилась' },
            { kind: 'unsourced', quote: '5 427 дата-центров' },
          ],
        }),
      ).toBe(
        'Ссылки, которые агент не открывал: 1. Что стоит перепроверить: «выручка удвоилась» — не сходится расчёт; «5 427 дата-центров» — не указан источник.',
      )
    })

    it('makes a row with claims alone worth telling', () => {
      const claims = [{ kind: 'scope' as const, quote: '29,6 ГВт' }]
      expect(feedFactsPayloadSchema.safeParse(facts(claims)).success).toBe(true)
      expect(feedFactsShown({ layout: null, sources: null, claims })).toBe(true)
      expect(feedFactsPayloadSchema.safeParse(facts([])).success).toBe(false)
    })

    it('refuses a quote with a link, a line break, guillemets or past the bound', () => {
      const write = (quote: string) =>
        feedRowSchema.safeParse({
          type: 'feed.facts',
          payload: facts([{ kind: 'refuted', quote }]),
        }).success
      expect(write('рост на 60%')).toBe(true)
      expect(write('см. https://example.com')).toBe(false)
      expect(write('две\nстроки')).toBe(false)
      expect(write('«цитата»')).toBe(false)
      expect(write('x'.repeat(91))).toBe(false)
      expect(write(' пробел')).toBe(false)
      expect(
        feedRowSchema.safeParse({
          type: 'feed.facts',
          payload: facts([1, 2, 3, 4].map((n) => ({ kind: 'scope', quote: `цифра ${n}` }))),
        }).success,
      ).toBe(false)
      expect(
        feedRowSchema.safeParse({
          type: 'feed.facts',
          payload: facts([{ kind: 'scope', quote: 'цифра', evidence: 'лишнее' }]),
        }).success,
      ).toBe(false)
    })

    it('reads a reason added later as a bare quote, and a row without claims as before', () => {
      const read = readFeedRow('feed.facts', facts([{ kind: 'outdated', quote: 'в 2023 году' }]))
      expect(read).toEqual({
        type: 'feed.facts',
        layout: null,
        sources: null,
        claims: [{ kind: 'other', quote: 'в 2023 году' }],
      })
      expect(feedFactsText(read as Parameters<typeof feedFactsText>[0])).toBe(
        'Что стоит перепроверить: «в 2023 году».',
      )
      expect(readFeedRow('feed.facts', { v: 1, layout: layout(3, 1), sources: null })).toEqual({
        type: 'feed.facts',
        layout: layout(3, 1),
        sources: null,
      })
    })
  })
})

describe('feed.facts in their turn (plan 102, И4)', () => {
  type Row = { id: string; type: string; turn?: number }
  const ids = (rows: readonly Row[]) => factsInTheirTurns(rows).map((row) => row.id)

  it('writes and reads the turn the row tells of; a broken turn reads as none', () => {
    const payload = { v: 1, layout: null, sources: { unopened: 1, snippet: 0 }, turn: 3 }
    expect(feedFactsPayloadSchema.parse(payload)).toEqual(payload)
    expect(feedFactsPayloadSchema.safeParse({ ...payload, turn: 0 }).success).toBe(false)
    expect(readFeedRow('feed.facts', payload)).toMatchObject({ type: 'feed.facts', turn: 3 })
    expect(readFeedRow('feed.facts', { ...payload, turn: 'x' })).toMatchObject({
      type: 'feed.facts',
      turn: undefined,
    })
  })

  it('moves an audit row that came after the client’s next words back to the end of its turn', () => {
    const rows: Row[] = [
      { id: '1', type: 'feed.request' },
      { id: '2', type: 'feed.result', turn: 1 },
      { id: '3', type: 'feed.file' },
      { id: '4', type: 'feed.facts', turn: 1 },
      { id: '5', type: 'feed.request' },
      { id: '6', type: 'feed.step', turn: 2 },
      { id: '7', type: 'feed.facts', turn: 1 },
      { id: '8', type: 'feed.result', turn: 2 },
      { id: '9', type: 'feed.facts', turn: 2 },
    ]
    expect(ids(rows)).toEqual(['1', '2', '3', '4', '7', '5', '6', '8', '9'])
  })

  it('keeps the place of a row without a turn, or whose turn’s answer is not among the rows', () => {
    const rows: Row[] = [
      { id: '1', type: 'feed.result', turn: 1 },
      { id: '2', type: 'feed.request' },
      { id: '3', type: 'feed.facts' },
      { id: '4', type: 'feed.facts', turn: 7 },
    ]
    expect(ids(rows)).toEqual(['1', '2', '3', '4'])
  })
})
