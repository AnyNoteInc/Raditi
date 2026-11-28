import { describe, expect, it } from 'vitest'

import { feedRowSchema, readFeedRow } from './client-feed.ts'
import { feedFactsPayloadSchema, feedFactsShown, feedFactsText } from './feed-facts.ts'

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
})
