// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DraftBar } from './draft-bar'

// «Изменения не сохранены» in the corner (plan 109, §J): the card is fixed, so a box in the flow
// keeps its room — the height the card has now, a warning of a conflict included.

let heights: number[] = []
let observed: (() => void) | null = null

class FakeResizeObserver {
  constructor(callback: () => void) {
    observed = callback
  }
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  heights = [96]
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ height: heights.at(-1)! }) as DOMRect,
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  observed = null
})

const room = () => document.querySelector<HTMLElement>('[data-draft-room]')!

describe('DraftBar (plan 109, §E.7, §J)', () => {
  it('keeps room in the page for the card in the corner, as tall as the card is', () => {
    const props = { saving: false, onSave: () => {}, onDiscard: () => {}, onReload: () => {} }
    const view = render(<DraftBar {...props} error={null} />)
    expect(screen.getByRole('region', { name: 'Черновик оформления' })).toHaveStyle({
      position: 'fixed',
    })
    expect(room()).toHaveStyle({ height: '120px' })

    // A conflict adds its warning: the card grows, and so does its room.
    heights.push(220)
    view.rerender(<DraftBar {...props} error="conflict" />)
    act(() => observed?.())
    expect(room()).toHaveStyle({ height: '244px' })
  })
})
