// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { autopilotSlots, generalScenario, scenarios, scenarioIds } from './landing-story'
import { DayAutopilot } from './day-autopilot'
import { DayStudio } from './day-studio'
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

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('DayStudio', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    preferReducedMotion(false)
  })

  const line = () => screen.getByLabelText('Напишите просьбу')
  const chip = (label: string) => screen.getByRole('button', { name: new RegExp(label) })
  const artifact = () =>
    plain([...document.querySelectorAll('#reactor [aria-live="polite"]')].at(-1)?.textContent)
  const steps = () => [...document.querySelectorAll('#reactor ol > li')]

  it('opens with the cafe menu ready', () => {
    render(<DayStudio />)
    const first = scenarios.page

    expect(line()).toHaveValue(first.request)
    expect(chip(first.chipLabel)).toHaveAttribute('aria-pressed', 'true')
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(artifact()).toContain(first.artifactTitle)
  })

  it('offers four scenarios and presses only the one chosen', () => {
    render(<DayStudio />)
    const group = screen.getByRole('group', { name: 'Примеры просьб' })

    expect(within(group).getAllByRole('button')).toHaveLength(scenarioIds.length)
    fireEvent.click(chip('Написать пост'))
    expect(
      within(group)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-pressed') === 'true'),
    ).toHaveLength(1)
    expect(line()).toHaveValue(scenarios.vk.request)
  })

  it('shows the first step at work for a moment, then the result', () => {
    render(<DayStudio />)

    fireEvent.click(chip('Проверить PDF'))
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['now', 'wait', 'wait'])
    expect(screen.getByRole('button', { name: 'Отменить просьбу' })).toBeDisabled()

    pass(1200)
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(artifact()).toContain(scenarios.contract.artifactTitle)
  })

  it('shows the result at once under reduced motion', () => {
    preferReducedMotion(true)
    render(<DayStudio />)

    fireEvent.click(chip('Сравнить цены'))
    expect(steps().every((step) => step.getAttribute('data-state') === 'done')).toBe(true)
    expect(artifact()).toContain(scenarios.compare.artifactTitle)
  })

  it('takes a custom request for the closest scenario, and falls back to general words', () => {
    render(<DayStudio />)

    fireEvent.change(line(), { target: { value: 'Сделай страницу с прайсом на торты' } })
    fireEvent.click(screen.getByRole('button', { name: /Показать/ }))
    pass(1200)

    expect(artifact()).toContain(scenarios.page.artifactTitle)
    expect(artifact()).toContain('«Сделай страницу с прайсом на торты»')
    const group = screen.getByRole('group', { name: 'Примеры просьб' })
    expect(within(group).queryAllByRole('button', { pressed: true })).toEqual([])

    fireEvent.change(line(), { target: { value: 'Придумай название для кофейни' } })
    fireEvent.submit(line().closest('form')!)
    pass(1200)
    expect(artifact()).toContain(generalScenario.artifactTitle)
  })

  it('recalculates the order and savings only on submission and validates the quantity', () => {
    render(<DayStudio />)
    const compare = (weight: string) => {
      fireEvent.change(line(), { target: { value: `Сравни цены у поставщиков на ${weight} кг` } })
      fireEvent.submit(line().closest('form')!)
      pass(1200)
    }
    compare('20')
    expect(artifact()).toContain('27 800 ₽')
    expect(artifact()).toContain('3 000 ₽')
    expect(plain(steps()[2]?.textContent)).toContain('20 кг')
    for (const weight of ['9', '1000', '15,5']) {
      compare(weight)
      expect(screen.getByRole('alert')).toHaveTextContent('от 10 до 999 кг')
      expect(artifact()).toContain('27 800 ₽')
    }
    compare('10')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(artifact()).toContain('13 900 ₽')
    expect(artifact()).toContain('1 500 ₽')
  })

  it('switches to the example linked from the hero even during another run', () => {
    render(
      <>
        <a href="#reactor" data-preset="compare">
          <span>Расчёт</span>
        </a>
        <DayStudio />
      </>,
    )
    fireEvent.click(chip('Написать пост'))
    fireEvent.click(screen.getByText('Расчёт'))
    expect(artifact()).toContain(scenarios.compare.artifactTitle)
    expect(chip('Сравнить цены')).toHaveAttribute('aria-pressed', 'true')
    pass(400)
    expect(artifact()).toContain('13 900 ₽')
  })

  it('skips the progress sequence when the landing has been paused', () => {
    render(
      <div data-paused="true">
        <DayStudio />
      </div>,
    )
    fireEvent.click(chip('Написать пост'))
    expect(artifact()).toContain(scenarios.vk.artifactTitle)
  })

  it('undoes the request and lets the visitor take control of the browser', () => {
    render(<DayStudio />)

    fireEvent.click(chip('Сравнить цены'))
    pass(1200)
    fireEvent.click(screen.getByRole('button', { name: 'Отменить просьбу' }))
    expect(artifact()).toContain('Просьба отменена')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть результат' }))
    expect(artifact()).toContain(scenarios.compare.artifactTitle)

    const dialog = document.querySelector('dialog')!
    dialog.showModal = () => {
      dialog.open = true
    }
    fireEvent.click(chip('Открыть браузер'))
    expect(screen.getByRole('dialog', { name: 'Прайсы поставщиков' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /Зерно\s+и\s+Ко/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Взять управление' }))
    expect(plain(document.body.textContent)).toContain('Вы выбрали Зерно и Ко')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть Радити' }))
    expect(plain(document.body.textContent)).toContain('Радити сверил Зерно и Ко')
  })
})

describe('DayAutopilot', () => {
  const tabs = () => screen.getAllByRole('tab')
  const panel = () => screen.getByRole('tabpanel')

  it('switches between the four schedule slots with click and keyboard arrows', () => {
    render(<DayAutopilot />)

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
    render(<DayAutopilot />)
    for (const tab of tabs()) {
      fireEvent.click(tab)
      expect(plain(panel().textContent)).not.toMatch(/агент/i)
    }
  })
})
