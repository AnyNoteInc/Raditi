// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChatSection, chatWallpaperText } from './chat-section'

afterEach(cleanup)

describe('«Фон в чате» in «Чат» (docs/plan/109-appearance.md, §B.4 item 5)', () => {
  it('is a switch, off by default, that changes only the draft', () => {
    const onChange = vi.fn()
    render(<ChatSection spec={{ v: 1 }} onChange={onChange} />)
    const toggle = screen.getByRole('switch', { name: 'Фон в чате' })
    expect(toggle).not.toBeChecked()
    expect(screen.getByText(chatWallpaperText.wallpaperHint)).toBeTruthy()
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ chat: { wallpaper: true } }))
  })

  it('puts the answers of the agent on cards while it is on', () => {
    render(<ChatSection spec={{ v: 1, chat: { wallpaper: true } }} onChange={() => {}} />)
    expect(screen.getByRole('switch', { name: 'Фон в чате' })).toBeChecked()
    expect(screen.getByText(chatWallpaperText.agentCardHint)).toBeTruthy()
  })
})
