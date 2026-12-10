// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { autopilotSlots, generalScenario, monolithScenarios, scenarioIds } from './landing-story'
import { MonolithAutopilot } from './monolith-autopilot'
import { HERO_PAUSE_MS, MonolithStudio } from './monolith-studio'
import { pass, plain } from './testing'

/** Answers the query of reduced motion as the test says. */
function preferReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

const defaultStudioProps = {
  action: { href: '#lead', label: 'Начать бесплатно' },
  telemetryRight: 'СТАРТ: 0 ₽',
  terms: '50 кредитов в подарок.',
} as const

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('MonolithStudio', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    preferReducedMotion(false)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  const line = () => screen.getByLabelText('Напишите просьбу')
  const chip = (label: string) => screen.getByRole('button', { name: new RegExp(label) })
  const artifact = () =>
    plain([...document.querySelectorAll('#reactor [aria-live="polite"]')].at(-1)?.textContent)
  const steps = () => [...document.querySelectorAll('#reactor ol > li')]

  it('opens with the first scenario done', () => {
    render(<MonolithStudio {...defaultStudioProps} />)
    const first = monolithScenarios.compare

    expect(line()).toHaveValue(first.request)
    expect(chip(first.chipLabel)).toHaveAttribute('aria-pressed', 'true')
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(artifact()).toContain(first.artifactTitle)
  })

  it('offers four scenarios and presses only the one chosen', () => {
    render(<MonolithStudio {...defaultStudioProps} />)
    const group = screen.getByRole('group', { name: 'Примеры просьб' })

    expect(within(group).getAllByRole('button')).toHaveLength(scenarioIds.length)
    fireEvent.click(chip('Пост в ВКонтакте'))
    expect(
      within(group)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-pressed') === 'true'),
    ).toHaveLength(1)
    expect(line()).toHaveValue(monolithScenarios.vk.request)
  })

  it('shows the first step at work for a moment, then the result', () => {
    render(<MonolithStudio {...defaultStudioProps} />)

    fireEvent.click(chip('Проверить договор PDF'))
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['now', 'wait', 'wait'])
    expect(screen.getByRole('button', { name: 'Отменить просьбу' })).toBeDisabled()

    pass(HERO_PAUSE_MS)
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(artifact()).toContain(monolithScenarios.contract.artifactTitle)
  })

  it('shows the result at once under reduced motion', () => {
    preferReducedMotion(true)
    render(<MonolithStudio {...defaultStudioProps} />)

    fireEvent.click(chip('Сделать страницу меню'))
    expect(steps().every((step) => step.getAttribute('data-state') === 'done')).toBe(true)
    expect(artifact()).toContain(monolithScenarios.page.artifactTitle)
  })

  it('takes a custom request for the closest scenario, and falls back to general words', () => {
    render(<MonolithStudio {...defaultStudioProps} />)

    fireEvent.change(line(), { target: { value: 'Сделай страницу с прайсом на торты' } })
    fireEvent.click(screen.getByRole('button', { name: /Показать/ }))
    pass(HERO_PAUSE_MS)

    expect(artifact()).toContain(monolithScenarios.page.artifactTitle)
    expect(artifact()).toContain('«Сделай страницу с прайсом на торты»')
    const group = screen.getByRole('group', { name: 'Примеры просьб' })
    expect(within(group).queryAllByRole('button', { pressed: true })).toEqual([])

    fireEvent.change(line(), { target: { value: 'Придумай название для кофейни' } })
    fireEvent.submit(line().closest('form')!)
    pass(HERO_PAUSE_MS)
    expect(artifact()).toContain(generalScenario.artifactTitle)
  })

  it('undoes the request and lets the visitor take control of the browser', () => {
    render(<MonolithStudio {...defaultStudioProps} />)

    fireEvent.click(screen.getByRole('button', { name: 'Отменить просьбу' }))
    expect(artifact()).toContain('Просьба отменена')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть результат' }))
    expect(artifact()).toContain(monolithScenarios.compare.artifactTitle)

    fireEvent.click(screen.getByRole('button', { name: /Зерно\s+и\s+Ко/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Взять управление' }))
    expect(plain(document.body.textContent)).toContain('Вы выбрали Зерно и Ко')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть Радити' }))
    expect(plain(document.body.textContent)).toContain('Радити сверил Зерно и Ко')
  })
})

describe('MonolithAutopilot', () => {
  const tabs = () => screen.getAllByRole('tab')
  const panel = () => screen.getByRole('tabpanel')

  it('switches between the four schedule slots with click and keyboard arrows', () => {
    render(<MonolithAutopilot />)

    expect(tabs()).toHaveLength(autopilotSlots.length)
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true')
    expect(panel()).toHaveTextContent(autopilotSlots[0]!.title)

    fireEvent.keyDown(tabs()[0]!, { key: 'ArrowLeft' })
    expect(tabs()[3]).toHaveAttribute('aria-selected', 'true')
    expect(tabs()[3]).toHaveFocus()
    expect(panel()).toHaveTextContent(autopilotSlots[3]!.title)

    fireEvent.keyDown(tabs()[3]!, { key: 'ArrowRight' })
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(tabs()[0]!, { key: 'End' })
    expect(tabs()[3]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(tabs()[3]!, { key: 'Home' })
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true')
  })

  it('never uses the word agent in client-facing schedule copy', () => {
    render(<MonolithAutopilot />)
    for (const tab of tabs()) {
      fireEvent.click(tab)
      expect(plain(panel().textContent)).not.toMatch(/агент/i)
    }
  })
})
