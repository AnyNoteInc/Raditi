// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HERO_PAUSE_MS, HeroStudio } from './landing-hero'
import { PowerShowcase } from './landing-power'
import { exampleIds, generalExample, heroExamples } from './landing-story'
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

describe('HeroStudio', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    preferReducedMotion(false)
  })

  const line = () => screen.getByLabelText('Напишите просьбу')
  const chip = (label: string) => screen.getByRole('button', { name: label })
  const result = () => plain(document.querySelector('[aria-live="polite"]')?.textContent)
  const steps = () => [...document.querySelectorAll('ol > li')]

  it('opens with the first request done', () => {
    render(<HeroStudio />)
    const first = heroExamples.compare

    expect(line()).toHaveValue(first.request)
    expect(chip(first.label)).toHaveAttribute('aria-pressed', 'true')
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(result()).toContain(first.title)
  })

  it('offers five examples, each a single request, and presses only the one chosen', () => {
    render(<HeroStudio />)
    const group = screen.getByRole('group', { name: 'Примеры просьб' })

    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(exampleIds.map((id) => heroExamples[id].label))
    fireEvent.click(chip('Написать письмо'))
    expect(
      within(group)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-pressed') === 'true')
        .map((button) => button.textContent),
    ).toEqual(['Написать письмо'])
    expect(line()).toHaveValue(heroExamples.letter.request)
  })

  it('shows the first step at work for a moment, then the result', () => {
    render(<HeroStudio />)

    fireEvent.click(chip('Собрать расходы'))
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['now', 'wait', 'wait'])
    expect(screen.getByRole('button', { name: 'Отменить просьбу' })).toBeDisabled()

    pass(HERO_PAUSE_MS)
    expect(steps().map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done'])
    expect(result()).toContain(heroExamples.expenses.title)
    expect(result()).toContain('148 900 ₽')
  })

  it('shows the result at once under reduced motion', () => {
    preferReducedMotion(true)
    render(<HeroStudio />)

    fireEvent.click(chip('Проверить договор'))
    expect(steps().every((step) => step.getAttribute('data-state') === 'done')).toBe(true)
    expect(result()).toContain(heroExamples.contract.title)
  })

  it('takes a request of the visitor for the closest example, and presses no chip', () => {
    render(<HeroStudio />)

    fireEvent.change(line(), { target: { value: 'Сделай страницу с прайсом на торты' } })
    fireEvent.click(screen.getByRole('button', { name: /Показать/ }))
    pass(HERO_PAUSE_MS)

    expect(result()).toContain(heroExamples.page.title)
    expect(result()).toContain('«Сделай страницу с прайсом на торты»')
    const group = screen.getByRole('group', { name: 'Примеры просьб' })
    expect(within(group).queryAllByRole('button', { pressed: true })).toEqual([])
  })

  it('answers a request that matches no example in general words, and ignores an empty one', () => {
    render(<HeroStudio />)

    fireEvent.change(line(), { target: { value: 'Придумай название для кофейни' } })
    fireEvent.submit(line().closest('form')!)
    pass(HERO_PAUSE_MS)
    expect(result()).toContain(generalExample.title)

    fireEvent.change(line(), { target: { value: '   ' } })
    fireEvent.submit(line().closest('form')!)
    expect(result()).toContain(generalExample.title)
  })

  it('undoes the request and brings the result back', () => {
    render(<HeroStudio />)

    fireEvent.click(screen.getByRole('button', { name: 'Отменить просьбу' }))
    expect(result()).toContain('Просьба отменена')
    expect(plain(document.body.textContent)).toContain('Отменено. Всё как было.')

    fireEvent.click(screen.getByRole('button', { name: 'Вернуть результат' }))
    expect(result()).toContain(heroExamples.compare.title)
    expect(plain(document.body.textContent)).toContain(
      'Каждый шаг на виду. Просьбу можно отменить.',
    )
  })
})

describe('PowerShowcase', () => {
  const tabs = () => screen.getAllByRole('tab')
  const panel = () => screen.getByRole('tabpanel')

  it('shows one possibility at a time behind four tabs', () => {
    render(<PowerShowcase heading={<h2>Просто снаружи. Мощно внутри.</h2>} />)

    expect(tabs().map((tab) => tab.textContent)).toEqual([
      'Свой браузер',
      'Документы и страницы',
      'Telegram и браузер',
      'Проекты и память',
    ])
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ])
    expect(panel()).toHaveAttribute('aria-labelledby', tabs()[0]?.id)

    fireEvent.click(tabs()[1]!)
    expect(within(panel()).getByRole('heading')).toHaveTextContent(
      'Готовые документы и страницы по ссылке',
    )
    expect(panel()).toHaveAttribute('aria-labelledby', tabs()[1]?.id)
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
  })

  it('moves between the tabs with the arrows, Home and End', () => {
    render(<PowerShowcase heading={null} />)

    fireEvent.keyDown(tabs()[0]!, { key: 'ArrowLeft' })
    expect(tabs()[3]).toHaveAttribute('aria-selected', 'true')
    expect(tabs()[3]).toHaveFocus()
    fireEvent.keyDown(tabs()[3]!, { key: 'ArrowRight' })
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(tabs()[0]!, { key: 'End' })
    expect(tabs()[3]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(tabs()[3]!, { key: 'Home' })
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true')
    // Only the selected tab is in the order of Tab.
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1])
  })

  it('lets the visitor pick a site and take the control of the browser over', () => {
    render(<PowerShowcase heading={null} />)
    const log = () => plain(panel().querySelector('[aria-live="polite"]')?.textContent)

    expect(log()).toBe('Радити сверил Обжарня №7: 1 390 ₽ / кг, доставка завтра.')
    fireEvent.click(screen.getByRole('button', { name: /Зерно\s+и\s+Ко/ }))
    expect(screen.getByRole('button', { name: /Зерно\s+и\s+Ко/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(log()).toContain('Радити сверил Зерно и Ко')

    fireEvent.click(screen.getByRole('button', { name: 'Взять управление' }))
    expect(log()).toBe('Вы выбрали Зерно и Ко, 1 540 ₽ / кг — Радити учтёт это в таблице.')
    expect(plain(panel().textContent)).toContain('управляете вы')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть Радити' }))
    expect(plain(panel().textContent)).toContain('смотрит Радити')
  })

  it('names only the kinds of results there are, and no agent', () => {
    render(<PowerShowcase heading={null} />)
    const texts: string[] = []
    for (const index of [0, 1, 2, 3]) {
      fireEvent.click(tabs()[index]!)
      texts.push(plain(panel().textContent))
    }
    const all = texts.join('\n')

    expect(texts[1]).toMatch(/Документ ·.*Презентация ·.*Изображение ·/)
    expect(all).not.toMatch(/агент|XLSX \/ PDF|холст/i)
  })
})
