// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { FeedRow } from './chat-types'
import { FeedList, plainSurfaceOf, wallpaperSurfaceOf } from './feed-list'
import { feedReducer, initialFeedState, type FeedHeadState } from './feed-state'
import { commandRow, feedAnswer, requestRow, resultRow, stepRow } from './testing'

// «Фон в чате» (docs/plan/109-appearance.md, §B.4 item 5, И3): over the background every row of
// the feed lies on a surface; without it the feed is as it was.

function headOf(): FeedHeadState {
  const head = feedReducer(initialFeedState, {
    type: 'answer',
    answer: feedAnswer({ status: 'awaiting_user', task: { turnNo: 1 } }),
    after: '0',
  }).head
  if (head === null) throw new Error('no head')
  return head
}

const rows: FeedRow[] = [
  requestRow('1'),
  { ...stepRow('2', 1), at: '2026-10-17T09:00:00.000Z' },
  { ...resultRow('3', 1), at: '2026-10-17T09:02:14.000Z' },
  commandRow('4', 'cancel'),
]

const show = (wallpaper?: boolean, agentBubble?: 'plain' | 'card') =>
  render(
    <FeedList
      head={headOf()}
      rows={rows}
      openQuestionId={null}
      actions={{ onContinue: () => {}, onStop: () => {}, busy: false }}
      {...(wallpaper === undefined ? {} : { wallpaper })}
      {...(agentBubble === undefined ? {} : { agentBubble })}
    />,
  )

const feedRows = () => [...document.querySelectorAll<HTMLElement>('[data-feed-row]')]

afterEach(cleanup)

describe('the rows of a chat over «Фон в чате»', () => {
  it('puts every row on a surface: answers on cards, quiet lines and presses on plates', () => {
    show(true)
    const surfaces = feedRows().map((row) => row.getAttribute('data-feed-surface'))
    // The client's words, «Агент работал…», the agent's answer, the client's press.
    expect(surfaces).toEqual(['own', 'plate', 'card', 'own'])
    // The rows that draw their own surface: the line under the bubble and the press on plates.
    const plates = document.querySelectorAll('[data-feed-plate]')
    expect(plates).toHaveLength(2)
    expect(screen.getByText('Поменяйте цену капучино на 290 ₽')).toBeTruthy()
  })

  it('changes nothing without the background', () => {
    for (const wallpaper of [undefined, false]) {
      show(wallpaper)
      expect(feedRows()).toHaveLength(4)
      for (const row of feedRows()) expect(row).not.toHaveAttribute('data-feed-surface')
      expect(document.querySelectorAll('[data-feed-plate]')).toHaveLength(0)
      cleanup()
    }
  })

  it('gives the client’s words their own bubble and every other row a card', () => {
    expect(wallpaperSurfaceOf({ kind: 'row', key: 'a', row: requestRow('1') })).toBe('own')
    expect(wallpaperSurfaceOf({ kind: 'row', key: 'b', row: resultRow('2', 1) })).toBe('card')
    expect(wallpaperSurfaceOf({ kind: 'documents', key: 'c', fileIds: [] })).toBe('card')
    expect(wallpaperSurfaceOf({ kind: 'worked', key: 'd', turn: 1, steps: [], seconds: 3 })).toBe(
      'plate',
    )
  })
})

// «Ответы агента» → «Карточкой» (plan 109, §A.6): without the background the agent's answers
// alone stand on a card.
describe('the answers of the agent on a card', () => {
  it('puts only the answer on a card', () => {
    show(false, 'card')
    const surfaces = feedRows().map((row) => row.getAttribute('data-feed-surface'))
    expect(surfaces).toEqual([null, null, 'card', null])
    expect(document.querySelectorAll('[data-feed-plate]')).toHaveLength(0)
  })

  it('leaves the answer as plain text by default', () => {
    show(false, 'plain')
    for (const row of feedRows()) expect(row).not.toHaveAttribute('data-feed-surface')
  })

  it('names only the answers of the agent', () => {
    expect(plainSurfaceOf({ kind: 'row', key: 'a', row: resultRow('2', 1) }, 'card')).toBe('card')
    expect(plainSurfaceOf({ kind: 'row', key: 'a', row: resultRow('2', 1) }, 'plain')).toBe(
      undefined,
    )
    expect(plainSurfaceOf({ kind: 'row', key: 'b', row: requestRow('1') }, 'card')).toBe(undefined)
    expect(plainSurfaceOf({ kind: 'documents', key: 'c', fileIds: [] }, 'card')).toBe(undefined)
  })
})
