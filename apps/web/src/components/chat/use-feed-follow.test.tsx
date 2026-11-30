// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FEED_FOLLOW_SLACK, useFeedFollow } from './use-feed-follow'

/**
 * The feed as the dialog lays it out: from `lg` an area that scrolls (`overflowY: auto`), below
 * it an area the page scrolls; `display: none` — a tool is shown in its place.
 */
function Feed({
  scrolls = true,
  hidden = false,
  rows = 0,
}: {
  scrolls?: boolean
  hidden?: boolean
  rows?: number
}) {
  const area = useRef<HTMLDivElement | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  useFeedFollow(area, content)
  return (
    <div
      ref={area}
      data-testid="area"
      style={{ overflowY: scrolls ? 'auto' : 'visible', display: hidden ? 'none' : 'flex' }}
    >
      <div ref={content}>
        {Array.from({ length: rows }, (_, at) => (
          <div key={at} data-feed-row="" data-testid={`row-${at}`} />
        ))}
      </div>
    </div>
  )
}

type Sizes = { scrollHeight: number; clientHeight: number }

/** jsdom lays nothing out: the heights are given, the scroll is kept as set. */
function measure(element: Element, sizes: Sizes) {
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => sizes.scrollHeight,
  })
  Object.defineProperty(element, 'clientHeight', {
    configurable: true,
    get: () => sizes.clientHeight,
  })
}

/**
 * The rows of an area at the top of the window, `height` pixels each, one under another as the
 * area scrolls: where each of them stands on the screen.
 */
function layRows(area: HTMLElement, rows: number, height: { row: number }) {
  area.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400)
  for (let at = 0; at < rows; at++) {
    const row = area.querySelector(`[data-testid="row-${at}"]`)!
    row.getBoundingClientRect = () =>
      new DOMRect(0, at * height.row - area.scrollTop, 600, height.row)
  }
}

/** The client scrolls to `top`. */
function scrollTo(element: Element, top: number, target: Element | Document = element) {
  element.scrollTop = top
  fireEvent.scroll(target)
}

/** The scroller of the page; jsdom has none, a browser gives the root element. */
const page = document.documentElement
Object.defineProperty(document, 'scrollingElement', { configurable: true, get: () => page })

let grow: () => void
beforeEach(() => {
  page.scrollTop = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        grow = callback
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('the dialog keeps to its latest words', () => {
  it('opens at the end and follows what arrives while the client is there', () => {
    const sizes = { scrollHeight: 2000, clientHeight: 600 }
    const view = render(<Feed />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    grow()
    expect(area.scrollTop).toBe(2000)
    sizes.scrollHeight = 2600
    grow()
    expect(area.scrollTop).toBe(2600)
  })

  it('stays where the client scrolled up to read, and follows again back at the end', () => {
    const sizes = { scrollHeight: 2000, clientHeight: 600 }
    const view = render(<Feed />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    grow()
    scrollTo(area, 300)
    sizes.scrollHeight = 2400
    grow()
    expect(area.scrollTop).toBe(300)
    // Back within the slack of the end: what arrives is followed again.
    scrollTo(area, 2400 - 600 - FEED_FOLLOW_SLACK + 1)
    sizes.scrollHeight = 2900
    grow()
    expect(area.scrollTop).toBe(2900)
  })

  it('leaves the end on the smallest move up, not only past the slack', () => {
    const sizes = { scrollHeight: 2000, clientHeight: 600 }
    const view = render(<Feed />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    grow()
    // At the very end, then ten pixels up — still inside the slack.
    scrollTo(area, 1400)
    scrollTo(area, 1390)
    sizes.scrollHeight = 2300
    grow()
    expect(area.scrollTop).toBe(1390)
  })

  it('keeps following when the content shrank under the end', () => {
    const sizes = { scrollHeight: 2000, clientHeight: 600 }
    const view = render(<Feed />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    grow()
    // The live block gave way to a shorter answer: the browser pulled the scroll up to the end.
    sizes.scrollHeight = 1800
    scrollTo(area, 1200)
    sizes.scrollHeight = 2500
    grow()
    expect(area.scrollTop).toBe(2500)
  })

  it('scrolls the page below `lg`, where the area does not scroll itself', () => {
    const sizes = { scrollHeight: 3000, clientHeight: 800 }
    measure(page, sizes)
    render(<Feed scrolls={false} />)
    grow()
    expect(page.scrollTop).toBe(3000)
    scrollTo(page, 500, document)
    sizes.scrollHeight = 3400
    grow()
    expect(page.scrollTop).toBe(500)
  })

  it('moves nothing while the feed is not drawn', () => {
    page.scrollTop = 120
    measure(page, { scrollHeight: 3000, clientHeight: 800 })
    render(<Feed scrolls={false} hidden />)
    grow()
    expect(page.scrollTop).toBe(120)
  })
})

describe('the place of the reader while the tools open and close (docs/plan/59, И19)', () => {
  it('keeps the row at the top of the area where it stood when the area changes from `lg`', () => {
    const height = { row: 100 }
    const sizes = { scrollHeight: 1000, clientHeight: 400 }
    const view = render(<Feed rows={10} />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    layRows(area, 10, height)
    grow()
    // The client reads the fourth row, its top half above the area.
    scrollTo(area, 350)
    // The panel opens beside the dialog: every row wraps into half as many lines again.
    height.row = 150
    sizes.scrollHeight = 1500
    grow()
    expect(area.scrollTop).toBe(500)
    expect(view.getByTestId('row-3').getBoundingClientRect().top).toBe(-50)
    // The panel closes: the same row, at the same place.
    height.row = 100
    sizes.scrollHeight = 1000
    grow()
    expect(area.scrollTop).toBe(350)
    expect(view.getByTestId('row-3').getBoundingClientRect().top).toBe(-50)
  })

  it('stays at the end of the area from `lg` when the client is there', () => {
    const height = { row: 100 }
    const sizes = { scrollHeight: 1000, clientHeight: 400 }
    const view = render(<Feed rows={10} />)
    const area = view.getByTestId('area')
    measure(area, sizes)
    layRows(area, 10, height)
    grow()
    height.row = 150
    sizes.scrollHeight = 1500
    grow()
    expect(area.scrollTop).toBe(1500)
    height.row = 100
    sizes.scrollHeight = 1000
    grow()
    expect(area.scrollTop).toBe(1000)
  })

  it('brings the page back to where the client read once the feed is back from behind a tool', () => {
    const sizes = { scrollHeight: 3000, clientHeight: 800 }
    measure(page, sizes)
    const view = render(<Feed scrolls={false} />)
    grow()
    scrollTo(page, 900, document)
    // A tool takes the place of the feed: the page is short, the browser pulls its scroll up.
    view.rerender(<Feed scrolls={false} hidden />)
    sizes.scrollHeight = 900
    scrollTo(page, 100, document)
    grow()
    expect(page.scrollTop).toBe(100)
    // «К чату»: the feed is drawn again, and the page with it where the client left it.
    view.rerender(<Feed scrolls={false} />)
    sizes.scrollHeight = 3000
    grow()
    expect(page.scrollTop).toBe(900)
    // What arrives after does not move the reader.
    sizes.scrollHeight = 3400
    grow()
    expect(page.scrollTop).toBe(900)
  })

  it('brings the page back to the end once the feed is back, when the client was there', () => {
    const sizes = { scrollHeight: 3000, clientHeight: 800 }
    measure(page, sizes)
    const view = render(<Feed scrolls={false} />)
    grow()
    expect(page.scrollTop).toBe(3000)
    view.rerender(<Feed scrolls={false} hidden />)
    sizes.scrollHeight = 900
    scrollTo(page, 100, document)
    grow()
    // Rows came meanwhile: the end is further down now.
    view.rerender(<Feed scrolls={false} />)
    sizes.scrollHeight = 3300
    grow()
    expect(page.scrollTop).toBe(3300)
  })
})

describe('the layered look: the content card scrolls itself (plan 109, §B.4)', () => {
  /** The cabinet's content card over a background: it scrolls, the feed in it does not. */
  function InCard() {
    return (
      <div data-testid="card" style={{ overflowY: 'auto' }}>
        <div data-testid="other" style={{ overflowY: 'auto' }} />
        <Feed scrolls={false} />
      </div>
    )
  }

  it('follows what arrives inside the card, not the page', () => {
    page.scrollTop = 0
    measure(page, { scrollHeight: 900, clientHeight: 900 })
    const sizes = { scrollHeight: 2400, clientHeight: 700 }
    const view = render(<InCard />)
    const card = view.getByTestId('card')
    measure(card, sizes)
    grow()
    expect(card.scrollTop).toBe(2400)
    expect(page.scrollTop).toBe(0)
    sizes.scrollHeight = 2800
    grow()
    expect(card.scrollTop).toBe(2800)
  })

  it('keeps the reader in the card after a move up, and ignores other scrollers', () => {
    const sizes = { scrollHeight: 2400, clientHeight: 700 }
    const view = render(<InCard />)
    const card = view.getByTestId('card')
    measure(card, sizes)
    grow()
    scrollTo(card, 600)
    sizes.scrollHeight = 3000
    grow()
    expect(card.scrollTop).toBe(600)
    // A list scrolled elsewhere in the card says nothing of the reader.
    const other = view.getByTestId('other')
    other.scrollTop = 0
    fireEvent.scroll(other)
    scrollTo(card, 3000 - 700 - FEED_FOLLOW_SLACK + 1)
    sizes.scrollHeight = 3500
    grow()
    expect(card.scrollTop).toBe(3500)
  })

  it('passes a box that only clips across, and follows the page in the window mode', () => {
    // `overflow-x: hidden` computes `overflow-y: auto` in a browser without making the box scroll.
    const sizes = { scrollHeight: 3000, clientHeight: 800 }
    measure(page, sizes)
    const view = render(
      <div data-testid="clip" style={{ overflowX: 'hidden', overflowY: 'auto' }}>
        <Feed scrolls={false} />
      </div>,
    )
    const clip = view.getByTestId('clip')
    clip.scrollTop = 0
    grow()
    expect(page.scrollTop).toBe(3000)
    expect(clip.scrollTop).toBe(0)
  })
})
