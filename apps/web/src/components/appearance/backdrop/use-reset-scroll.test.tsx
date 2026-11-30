// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useResetScroll } from './use-reset-scroll'

const mocks = vi.hoisted(() => ({ pathname: '/chats' }))
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }))

function Card({ enabled, scrolls = true }: { enabled: boolean; scrolls?: boolean }) {
  const card = useRef<HTMLDivElement>(null)
  useResetScroll(card, enabled)
  return (
    <>
      <aside data-application-rail="">
        <button type="button">Артефакты</button>
      </aside>
      <input aria-label="Поле" />
      <div
        ref={card}
        data-testid="card"
        tabIndex={0}
        style={{ overflowY: scrolls ? 'auto' : 'visible' }}
      />
    </>
  )
}

beforeEach(() => {
  mocks.pathname = '/chats'
  ;(document.activeElement as HTMLElement | null)?.blur()
  window.history.replaceState(null, '', '/chats')
})

describe('the scroll of the content card (plan 109, §B.4)', () => {
  it('goes back to the top when the address changes', () => {
    const view = render(<Card enabled />)
    const card = view.getByTestId('card')
    card.scrollTop = 400
    view.rerender(<Card enabled />)
    expect(card.scrollTop).toBe(400)
    mocks.pathname = '/artifacts'
    view.rerender(<Card enabled />)
    expect(card.scrollTop).toBe(0)
  })

  it('leaves a move to an anchor to the browser', () => {
    const view = render(<Card enabled />)
    const card = view.getByTestId('card')
    card.scrollTop = 400
    window.history.replaceState(null, '', '/settings#appearance')
    mocks.pathname = '/settings'
    view.rerender(<Card enabled />)
    expect(card.scrollTop).toBe(400)
  })

  it('does nothing in the window mode', () => {
    const view = render(<Card enabled={false} />)
    const card = view.getByTestId('card')
    card.scrollTop = 400
    mocks.pathname = '/pages'
    view.rerender(<Card enabled={false} />)
    expect(card.scrollTop).toBe(400)
  })
})

describe('the keys of scrolling in the layered mode (plan 109, §B.4)', () => {
  it('reach the card on a first load', () => {
    const view = render(<Card enabled />)
    expect(view.getByTestId('card')).toHaveFocus()
  })

  it('reach the card after a move through the rail', () => {
    const view = render(<Card enabled />)
    const link = view.getByRole('button', { name: 'Артефакты' })
    link.focus()
    mocks.pathname = '/artifacts'
    view.rerender(<Card enabled />)
    expect(view.getByTestId('card')).toHaveFocus()
  })

  it('leave the focus where the viewer put it', () => {
    const view = render(<Card enabled />)
    const field = view.getByRole('textbox', { name: 'Поле' })
    field.focus()
    mocks.pathname = '/artifacts'
    view.rerender(<Card enabled />)
    expect(field).toHaveFocus()
  })

  it('stay with the page where the card does not scroll itself', () => {
    const view = render(<Card enabled scrolls={false} />)
    expect(view.getByTestId('card')).not.toHaveFocus()
    mocks.pathname = '/artifacts'
    view.rerender(<Card enabled scrolls={false} />)
    expect(view.getByTestId('card')).not.toHaveFocus()
  })

  it('stay with the page in the window mode', () => {
    const view = render(<Card enabled={false} />)
    expect(view.getByTestId('card')).not.toHaveFocus()
  })
})
