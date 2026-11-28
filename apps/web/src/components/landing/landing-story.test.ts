import { describe, expect, it } from 'vitest'

import {
  browserSites,
  exampleFor,
  exampleIds,
  generalExample,
  heroExamples,
  PAGE_ADDRESS,
  stories,
} from './landing-story'

const everyText = () =>
  [
    ...exampleIds.flatMap((id) => {
      const { label, request, steps, title, ...result } = heroExamples[id]
      return [label, request, ...steps, title, JSON.stringify(result)]
    }),
    JSON.stringify(generalExample),
    JSON.stringify(stories),
    JSON.stringify(browserSites),
  ].join('\n')

describe('landing story', () => {
  it('offers the five requests of the first screen in the order of their chips', () => {
    expect(exampleIds.map((id) => heroExamples[id].label)).toEqual([
      'Сравнить цены',
      'Сделать страницу',
      'Проверить договор',
      'Написать письмо',
      'Собрать расходы',
    ])
  })

  it('shows three steps and a result for every request', () => {
    for (const id of exampleIds) {
      const example = heroExamples[id]
      expect(example.steps).toHaveLength(3)
      expect('rows' in example || 'letter' in example).toBe(true)
    }
  })

  it('takes a request of the visitor for the example its words are closest to', () => {
    expect(exampleFor('Ответь на письмо клиента')).toBe('letter')
    expect(exampleFor('Сделай сайт-визитку')).toBe('page')
    expect(exampleFor('Посмотри договор поставки')).toBe('contract')
    expect(exampleFor('Посчитай расходы за месяц')).toBe('expenses')
    expect(exampleFor('Сравни цены на молоко')).toBe('compare')
    expect(exampleFor('Придумай название кофейни')).toBeNull()
  })

  it('publishes a page at an address of the pages', () => {
    expect(PAGE_ADDRESS).toMatch(/^[a-z0-9-]+\.pages\.raditi\.ru$/)
    expect(heroExamples.page.link).toBe(PAGE_ADDRESS)
  })

  it('shows four examples, each with a result', () => {
    expect(stories).toHaveLength(4)
    for (const story of stories) expect('rows' in story || 'letter' in story).toBe(true)
  })

  it('types plain spaces: the components set the non-breaking ones', () => {
    expect(everyText()).not.toContain('\u00a0')
  })

  it('speaks to the client without the words of the kitchen', () => {
    expect(everyText()).not.toMatch(/агент|подключ|CMS|WordPress/i)
  })
})
