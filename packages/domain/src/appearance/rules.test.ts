import { describe, expect, it } from 'vitest'

import { memoryPassEvidence } from '../memory/evidence.ts'
import type { AgentEvent } from '../ports/agent-driver.ts'
import { FLASH_LIMIT, isSaturatedRed, motionFlash, motionFlashBound } from './flash.ts'
import { appearanceToolsOffered, askedAboutAppearance } from './rules.ts'

describe('askedAboutAppearance (§C.3)', () => {
  it.each([
    'Поменяйте оформление кабинета',
    'Сделайте кабинет тёмным с зелёным акцентом',
    'Хочу тёмную тему',
    'включите темный режим',
    'сделайте посветлее',
    'Поставьте другой фон',
    'Сделайте как на моём сайте',
    'какие есть обои?',
    'Смените цвет кнопок на синий',
    'Хочу другие цвета',
    'Поменяйте шрифт на что-то с засечками',
    'Палитра слишком яркая',
    'Сделайте скругления поменьше',
    'Дизайн кабинета надоел',
    'switch to dark mode',
    'change the background please',
    'a nicer font',
    'another colour',
  ])('hears «%s»', (words) => {
    expect(askedAboutAppearance(words)).toBe(true)
  })

  it.each([
    'Поменяйте телефон в шапке сайта',
    'Пополните фонд оплаты труда',
    'Закажите цветы к восьмому марта',
    'Тема письма: счёт за ноябрь',
    'Купите тёмный шоколад',
    'Светлое будущее уже рядом',
    'Опубликуйте пост ВКонтакте',
    'Сколько стоит доставка?',
    'Напишите статью про цветение сакуры',
    'Запомните, что мы работаем до 18:00',
    'Светлая мысль обо всём',
    'Снимите тёмное видео про кота',
    'Тема видео: отпуск',
    'Купите тёмный шоколад в Радити',
    'Темп работы светлый',
  ])('does not hear «%s»', (words) => {
    expect(askedAboutAppearance(words)).toBe(false)
  })
})

describe('appearanceToolsOffered (§C.1, К12)', () => {
  it('needs an author who allows it and a pass with the client', () => {
    const author = '018f3b2e-7c4a-7b1c-9d2e-3f4a5b6c7d8e'
    expect(
      appearanceToolsOffered({ authorId: author, agentMayChange: true, unattended: false }),
    ).toBe(true)
    expect(
      appearanceToolsOffered({ authorId: null, agentMayChange: true, unattended: false }),
    ).toBe(false)
    expect(
      appearanceToolsOffered({ authorId: author, agentMayChange: false, unattended: false }),
    ).toBe(false)
    expect(
      appearanceToolsOffered({ authorId: author, agentMayChange: true, unattended: true }),
    ).toBe(false)
  })
})

describe('the tools of the look bring nothing of outside (§C.3, step 6)', () => {
  it.each([
    'raditi_appearance_get',
    'raditi_appearance_check',
    'raditi_appearance_set',
    'raditi_appearance_reset',
  ])('%s keeps the notes of memory active', (tool) => {
    const events = [{ type: 'tool_call', tool }] as unknown as AgentEvent[]
    expect(memoryPassEvidence(events)).toEqual({ outside: false, commands: false })
  })
})

describe('motionFlashBound (§B.5, И5)', () => {
  it('leaves a calm field alone', () => {
    const bound = motionFlashBound({
      preset: 'aurora',
      colors: ['#241710', '#2fd4a3', '#8b7bff'],
      speed: 0.5,
      intensity: 0.6,
    })
    expect(bound).toMatchObject({ speed: 0.5, intensity: 0.6, lowered: false, limit: FLASH_LIMIT })
  })

  it('lowers the speed first, then the intensity, until under 0.1', () => {
    const bound = motionFlashBound({
      preset: 'waves',
      colors: ['#000000', '#ffffff'],
      speed: 1,
      intensity: 1,
    })
    expect(bound.lowered).toBe(true)
    expect(bound.flash).toBeLessThan(FLASH_LIMIT)
    expect(bound.intensity).toBe(1)
    expect(bound.speed).toBeLessThan(1)
    const hard = motionFlashBound({
      preset: 'waves',
      colors: ['#000000', '#ffffff', '#ff0000'],
      speed: 1,
      intensity: 1,
    })
    expect(hard.limit).toBe(FLASH_LIMIT / 2)
    expect(hard.flash).toBeLessThan(hard.limit)
    expect(hard.speed).toBe(0.2)
  })

  it('counts a saturated red twice', () => {
    expect(isSaturatedRed('#d93a3a')).toBe(true)
    expect(isSaturatedRed('#ff0000')).toBe(true)
    expect(isSaturatedRed('#2fd4a3')).toBe(false)
    expect(isSaturatedRed('#c6ae95')).toBe(false)
  })

  it('is zero for one colour', () => {
    expect(
      motionFlash({ preset: 'snow', colors: ['#123456', '#123456'], speed: 1, intensity: 1 }),
    ).toBe(0)
  })
})
