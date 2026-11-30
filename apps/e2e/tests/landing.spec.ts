import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Expect, type Locator, type Page } from '@playwright/test'

import {
  firstScreen,
  headerAction,
  heroAction,
  heroTitle,
  hydrated,
  menuToggle,
  openAt,
  plainName,
  pricingAction,
  settled,
  studio,
} from './landing-page.ts'

// DOM and geometry assertions, not pixel snapshots: they hold on any OS and font rendering.
// Needs the web server and a database with seeds (the plans of the pricing come from the database).

const INK = 'rgb(36, 23, 16)'
// The paper of the theme: the light text of the dark controls, the turned-over sign-in.
const PAPER = 'rgb(255, 248, 236)'
const PAPER_2 = 'rgb(243, 231, 213)'
// The palette of F★ «Тихая мощь» (docs/plan/103): the warm page, its darker bands, white cards.
const PAGE = 'rgb(250, 247, 242)'
const PAGE_ALT = 'rgb(244, 237, 226)'
const WHITE = 'rgb(255, 255, 255)'
const ACCENT = 'rgb(255, 107, 36)'
const ACCENT_TEXT = 'rgb(166, 61, 18)'
// The heading of the page is the promise, its second line highlighted.
const HERO_TITLE = 'Напишите обычными словами. Радити сделает.'
const HIGHLIGHTED = 'Радити сделает.'
const EYEBROW = 'ИИ-помощник на каждый день · в браузере и в Telegram · без установки'
// The terms under the main action, as a guest reads them.
const TERMS = '50 кредитов в подарок — хватит примерно на 10 небольших задач. Тариф выберете позже.'
// The five examples of the studio of the first screen, the first one chosen.
const CHIPS = [
  'Сравнить цены',
  'Сделать страницу',
  'Проверить договор',
  'Написать письмо',
  'Собрать расходы',
]
const QUESTIONS = [
  'Что умеет Радити?',
  'Нужно что-то устанавливать?',
  'Сколько стоит одна задача?',
  'А если результат не понравится?',
  'Где будут храниться данные?',
]
// The sections of the navigation, in the order of the page.
const NAVIGATION = ['Возможности', 'Примеры', 'Контроль', 'Тарифы', 'Вопросы']
// The phone of the service, as the header, the mobile menu and the lead section show it.
const PHONE = { text: '+7 919 048-36-83', href: 'tel:+79190483683' }

/** The channels of a computed colour from 0 to 1. A colour mixed in CSS is computed as color(srgb …). */
function channels(color: string): number[] {
  const numbers = (color.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number).slice(0, 3)
  if (numbers.length < 3) throw new Error(`Not a colour: ${color}`)
  if (color.startsWith('rgb')) return numbers.map((value) => value / 255)
  if (color.startsWith('color(srgb')) return numbers
  throw new Error(`A colour in an unexpected notation: ${color}`)
}

/** The WCAG 2 contrast of two computed colours. */
function contrast(first: string, second: string): number {
  const luminance = (color: string) => {
    const [red = 0, green = 0, blue = 0] = channels(color).map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

/** A probe every 100ms: the default steps of a poll grow to a second, and a scroll that has ended
 *  would wait for the next one. */
const OFTEN = { intervals: [100] }

/**
 * Checks the page at rest in each window in turn, on a page that is already open: a new size
 * needs no new load where nothing plays once per load. Each window is a step of the report, and
 * `soft` goes on after a failure, so one window does not hide the others.
 */
async function atSizes(
  page: Page,
  sizes: readonly (readonly [width: number, height: number])[],
  check: (width: number, height: number, soft: Expect) => Promise<void>,
): Promise<void> {
  for (const [width, height] of sizes) {
    const size = `at ${width}x${height}px`
    await test.step(size, async () => {
      await page.setViewportSize({ width, height })
      // A section that the new size brought into the window starts its entrance: wait it out.
      await settled(page)
      await check(width, height, expect.configure({ soft: true, message: size }))
    })
  }
}

/** The same at each width of a window 900px high. */
function atWidths(
  page: Page,
  widths: readonly number[],
  check: (width: number, soft: Expect) => Promise<void>,
): Promise<void> {
  const sizes = widths.map((width) => [width, 900] as const)
  return atSizes(page, sizes, (width, _, soft) => check(width, soft))
}

/** Whether the highlighted line of the heading is really painted: not clipped, not covered. */
function highlightedWordIsHit(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const word = document.querySelector('#hero-title em')
    if (!word) return false
    const box = word.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && (hit === word || word.contains(hit))
  })
}

/** The plans are in: three cards under the heading of the tariffs, taken over by React. */
async function plansIn(page: Page): Promise<void> {
  const plans = page.locator('#pricing article')
  await expect(plans).toHaveCount(3)
  await hydrated(plans.first())
}

/** The form of a lead: its two fields and the consent, filled as a visitor would. */
async function fillLead(
  page: Page,
  { name, contact, consent = true }: { name: string; contact: string; consent?: boolean },
): Promise<void> {
  const form = page.locator('#lead form')
  const first = form.getByLabel('Имя', { exact: true })
  await hydrated(first)
  await first.fill(name)
  await form.getByLabel('Телефон или Telegram').fill(contact)
  await form.getByRole('checkbox').setChecked(consent)
}

/** Every part of an element that reaches past the window, as «tag.class left–right». */
function partsOutsideTheWindow(element: Locator): Promise<string[]> {
  return element.evaluate((root) => {
    const width = document.documentElement.clientWidth
    const found: string[] = []
    for (const node of [root, ...root.querySelectorAll('*')]) {
      if (node.closest('[data-sr-only]') || node.getClientRects().length === 0) continue
      const { left, right } = node.getBoundingClientRect()
      if (left >= -0.5 && right <= width + 0.5) continue
      const name = (node.getAttribute('class') ?? '').split('__').pop()
      found.push(`${node.localName}.${name} ${Math.round(left)}–${Math.round(right)}`)
    }
    return found
  })
}

test.describe('first screen', () => {
  for (const width of [320, 390, 541, 640, 768, 800, 1024, 1440]) {
    test(`shows the eyebrow and every word of the heading at ${width}px`, async ({ page }) => {
      await openAt(page, width)

      // The entrance has played: the word is revealed, and the checks below read the page at rest.
      await settled(page)
      // The heading of the page is the promise; what the service is stands in the pill above it.
      await expect(page.locator('h1')).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO_TITLE)
      await expect(heroTitle(page).locator('em')).toHaveText(HIGHLIGHTED)
      await expect(page.locator('#hero-title + p')).not.toBeEmpty()
      expect(await highlightedWordIsHit(page)).toBe(true)
      const read = await page.evaluate(() => {
        const title = document.querySelector('#hero-title')
        const eyebrow = title?.previousElementSibling
        const mark = title?.querySelector('em')
        if (!title || !eyebrow || !mark) throw new Error('The first screen has no heading')
        // Text extent, not the box: a block is as wide as its column even when its text overflows.
        const extent = (node: Node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return range
        }
        const lines = [...title.children]
        const boxes = lines.map((line) => extent(line).getBoundingClientRect())
        const style = getComputedStyle(title)
        const pill = eyebrow.getBoundingClientRect()
        return {
          eyebrow: {
            text: (eyebrow.textContent ?? '').replaceAll('\u00a0', ' ').trim(),
            left: pill.left,
            right: pill.right,
            bottom: pill.bottom,
            size: parseFloat(getComputedStyle(eyebrow).fontSize),
          },
          displays: lines.map((line) => getComputedStyle(line).display),
          // The entrance must not leave a clip on the lines once it has played.
          clips: lines.map((line) => getComputedStyle(line).clipPath),
          size: parseFloat(style.fontSize),
          tracking: parseFloat(style.letterSpacing) / parseFloat(style.fontSize),
          // The words of the highlighted line: one box per line of them.
          secondLine: new Set(
            [...extent(mark.firstChild ?? mark).getClientRects()].map((box) => Math.round(box.top)),
          ).size,
          left: Math.min(...boxes.map((box) => box.left)),
          right: Math.max(...boxes.map((box) => box.right)),
          top: Math.min(...boxes.map((box) => box.top)),
        }
      })
      expect(read.eyebrow.text).toBe(EYEBROW)
      expect(read.displays).toEqual(['block', 'block'])
      expect(read.clips).toEqual(['none', 'none'])
      // «Радити сделает.» stays in one piece and inside the page down to the narrowest phone.
      expect(read.secondLine).toBe(1)
      expect(read.left).toBeGreaterThanOrEqual(0)
      expect(read.right).toBeLessThanOrEqual(width)
      expect(read.tracking).toBeCloseTo(-0.04, 3)
      // The pill is the small line over the heading, and the heading is the large one.
      expect(read.eyebrow.left).toBeGreaterThanOrEqual(0)
      expect(read.eyebrow.right).toBeLessThanOrEqual(width)
      expect(read.eyebrow.bottom).toBeLessThanOrEqual(read.top)
      expect(read.size).toBeGreaterThan(read.eyebrow.size)
    })
  }

  test('offers one way in under the studio, and says nothing of a launch to come', async ({
    page,
  }) => {
    await page.goto('/')
    const screen = firstScreen(page)
    await expect(screen.getByRole('link')).toHaveText(['Начать бесплатно'])
    await expect(heroAction(page)).toHaveText('Начать бесплатно')
    // The way in comes after the studio: the visitor sees what the chat does first.
    const order = await screen.evaluate((section) => {
      const composer = section.querySelector('form')
      const action = section.querySelector('a[href="#lead"]')
      if (!composer || !action) throw new Error('No studio or no action on the first screen')
      return composer.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING
    })
    expect(order).toBeTruthy()
    await expect(screen).not.toContainText('готовится к запуску')
  })

  // The terms under the action: the gift of the sign-up for a guest, in one paragraph.
  test('tells the terms under the action, inside the page', async ({ page }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 390, 768, 1440], async (width, soft) => {
      const terms = heroAction(page).locator('xpath=following-sibling::p')
      await soft(terms).toHaveText(TERMS)
      await soft(firstScreen(page).getByRole('list', { name: /./ })).toHaveCount(0)
      const places = await terms.evaluate((paragraph) => {
        const action = paragraph.previousElementSibling?.getBoundingClientRect()
        if (!action) throw new Error('The terms have no action above them')
        const range = document.createRange()
        range.selectNodeContents(paragraph)
        const text = range.getBoundingClientRect()
        return { action: action.bottom, left: text.left, right: text.right, top: text.top }
      })
      soft(places.left).toBeGreaterThanOrEqual(0)
      soft(places.right).toBeLessThanOrEqual(width)
      soft(places.top).toBeGreaterThanOrEqual(places.action)
    })
  })
})

test.describe('first screen in a low window', () => {
  const titleSize = (page: Page) =>
    heroTitle(page).evaluate((line) => parseFloat(getComputedStyle(line).fontSize))

  // A laptop of 1366x768 or 1280x720 leaves the page about this much under the browser chrome.
  test('keeps the heading and the line of a request above the fold', async ({ page }) => {
    const sizes = [
      [1366, 640],
      [1280, 600],
      [1024, 640],
    ] as const
    await openAt(page, ...sizes[0])
    await atSizes(page, sizes, async (_, height, soft) => {
      const box = await studio(page).locator('form').boundingBox()
      if (!box) throw new Error('The first screen has no line of a request')
      soft(box.y + box.height).toBeLessThanOrEqual(height)
      // The heading gives way to the height and stays the largest line of the page: a section
      // heading is 49px at most.
      soft(await titleSize(page)).toBeGreaterThan(40)
    })
  })

  // The limit of the heading is 8% of the height of the window: it bites only below 725px, and
  // never on a phone, where the width sets the size.
  test('lowers the heading only in a low window', async ({ page }) => {
    await openAt(page, 1440, 900)
    expect(await titleSize(page)).toBe(58)
    await page.setViewportSize({ width: 1440, height: 760 })
    expect(await titleSize(page)).toBe(58)
    await page.setViewportSize({ width: 1440, height: 600 })
    expect(await titleSize(page)).toBe(48)
    for (const [width, height] of [
      [320, 480],
      [390, 664],
    ] as const) {
      await page.setViewportSize({ width, height: 900 })
      const tall = await titleSize(page)
      await page.setViewportSize({ width, height })
      expect(await titleSize(page), `at ${width}x${height}px`).toBe(tall)
    }
  })
})

test.describe('hero lead', () => {
  // One centred column of 56 characters at most: the lead must not end with a line of one word.
  test('ends with more than one word', async ({ page }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 390, 541, 768, 801, 1024, 1440], async (width, soft) => {
      const lead = await page.locator('#hero-title + p').evaluate((paragraph) => {
        const text = paragraph.firstChild
        if (!text?.textContent) throw new Error('The lead has no text')
        const range = document.createRange()
        range.selectNodeContents(text)
        const lines = [...range.getClientRects()]
        const lastTop = Math.round(lines.at(-1)?.top ?? 0)
        // The words of the last line: the offsets of the text whose box stands on that line.
        const words = text.textContent.split(/[ \u00a0]/)
        let offset = 0
        let onLastLine = 0
        for (const word of words) {
          range.setStart(text, offset)
          range.setEnd(text, offset + word.length)
          if (Math.round(range.getBoundingClientRect().top) === lastTop) onLastLine += 1
          offset += word.length + 1
        }
        return { lines: new Set(lines.map((line) => Math.round(line.top))).size, onLastLine }
      })
      soft(lead.onLastLine).toBeGreaterThan(1)
      soft(lead.lines).toBeLessThanOrEqual(width >= 768 ? 3 : 6)
    })
  })
})

test.describe('description for search', () => {
  test('names what the service does and the gift of the registration', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Радити — ИИ-помощник на каждый день: найдёт и сравнит, напишет письмо или пост, соберёт таблицу, сделает страницу. 50 кредитов в подарок.',
    )
    await expect(page).toHaveTitle(
      'Радити — ИИ-помощник на каждый день: напишите в чат, Радити сделает',
    )
  })

  // A search engine cuts a longer description in its snippet.
  test('fits 160 characters', async ({ page }) => {
    await page.goto('/')
    const description = await page.locator('meta[name="description"]').getAttribute('content')
    expect(description?.length).toBeLessThanOrEqual(160)
  })

  test('promises neither Telegram nor a working agent on a page without its own description', async ({
    page,
  }) => {
    // The sign-in page sets a title only, so it shows the description of the root layout.
    await page.goto('/sign-in')
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Радити — ИИ-помощник на каждый день: напишите в чат, что нужно сделать. Сервис готовится к запуску.',
    )
  })
})

test.describe('header', () => {
  // The short main action comes at 1100px and the phone number at 1240px; below them the five
  // links must still keep one row.
  test('keeps one row', async ({ page }) => {
    await openAt(page, 801)
    await atWidths(page, [801, 900, 1024, 1099, 1100, 1239, 1240, 1440], async (width, soft) => {
      const header = page.locator('#top > header')
      const navigation = header.getByRole('navigation', { name: 'Основная навигация' })
      await soft(navigation.getByRole('link')).toHaveText(NAVIGATION)
      await soft(navigation.getByRole('link', { name: 'Возможности' })).toHaveAttribute(
        'href',
        '#power',
      )
      await soft(navigation.getByRole('link', { name: 'Вопросы' })).toHaveAttribute('href', '#faq')
      // Nothing of the header leads to the registration: the way in is the form of a lead.
      await soft(header.locator('a[href="/sign-up"]')).toHaveCount(0)

      const action = headerAction(page)
      if (width >= 1100) {
        await soft(action).toBeVisible()
        await soft(action).toHaveText('Начать')
        await soft(action).toHaveCSS('color', INK)
        soft((await action.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      } else {
        await soft(action).toBeHidden()
      }
      const phone = header.locator('> div:first-child a[href^="tel:"]')
      if (width >= 1240) {
        await soft(phone).toBeVisible()
        await soft(phone).toHaveText(PHONE.text)
        await soft(phone).toHaveAttribute('href', PHONE.href)
        soft((await phone.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      } else {
        await soft(phone).toBeHidden()
      }

      const row = await header.evaluate((element) => {
        const inner = element.firstElementChild
        if (!inner) throw new Error('The header has no row')
        const shown = (node: Element) => node.getClientRects().length > 0
        const lines: number[] = []
        for (const link of inner.querySelectorAll('a')) {
          if (!shown(link)) continue
          for (const node of link.childNodes) {
            if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue
            const range = document.createRange()
            range.selectNodeContents(node)
            // One box per line of the label: a wrapped label has two.
            lines.push(range.getClientRects().length)
          }
        }
        const parts = [...inner.children].filter(shown).map((part) => part.getBoundingClientRect())
        const content = inner.getBoundingClientRect()
        const padding = parseFloat(getComputedStyle(inner).paddingRight)
        return {
          lines,
          gaps: parts.slice(1).map((part, index) => part.left - (parts[index]?.right ?? 0)),
          overflow: (parts.at(-1)?.right ?? 0) - (content.right - padding),
        }
      })
      soft(row.lines.length).toBeGreaterThanOrEqual(6)
      soft(new Set(row.lines)).toEqual(new Set([1]))
      for (const gap of row.gaps) soft(gap).toBeGreaterThanOrEqual(16)
      soft(row.overflow).toBeLessThanOrEqual(0.5)
    })
  })
})

test.describe('layout', () => {
  test('does not scroll sideways', async ({ page }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 390, 768, 1024, 1440, 1920], async (_, soft) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      soft(overflow).toBeLessThanOrEqual(0)
    })
  })

  test('keeps dark text on every orange action', async ({ page }) => {
    await page.goto('/')
    const actions = [
      headerAction(page),
      heroAction(page),
      pricingAction(page),
      page.locator('#lead').getByRole('button', { name: 'Отправить заявку' }),
    ]
    for (const action of actions) await expect(action).toHaveCSS('color', INK)
    // Hover is where a neutral rule could turn the text light, and where the fill changes.
    for (const action of actions) {
      await action.hover()
      await settled(page)
      await expect(action).toHaveCSS('color', INK)
      const fill = await action.evaluate((node) => getComputedStyle(node).backgroundColor)
      expect(contrast(INK, fill)).toBeGreaterThanOrEqual(4.5)
    }
  })
})

// The states of the actions. Colours are read without motion: at once, not in the middle of a
// transition; what moves has its own tests below.
test.describe('hover and press', () => {
  const fillOf = (element: Locator) =>
    element.evaluate((node) => getComputedStyle(node).backgroundColor)
  const PRESSED = 'matrix(0.98, 0, 0, 0.98, 0, 0)'

  /** Holds the button of the mouse down on the element, reads, then lets go beside it: no click. */
  async function whilePressed(page: Page, element: Locator, read: () => Promise<void>) {
    // A section comes in with a move when it enters the window: the pointer waits it out.
    await element.scrollIntoViewIfNeeded()
    await settled(page)
    await element.hover()
    await page.mouse.down()
    try {
      expect(
        await element.evaluate((node) => node.matches(':active')),
        `«${(await element.textContent())?.trim()}» is held down`,
      ).toBe(true)
      await read()
    } finally {
      await page.mouse.move(1, 1)
      await page.mouse.up()
    }
  }

  test.describe('colours', () => {
    test.use({ reducedMotion: 'reduce' })

    test('answers a press with the look of the hover and without a move', async ({ page }) => {
      await page.goto('/')
      const chips = studio(page).getByRole('group', { name: 'Примеры просьб' })
      await hydrated(chips.getByRole('button').first())

      const filled = [heroAction(page), headerAction(page), pricingAction(page)]
      for (const action of filled) {
        await whilePressed(page, action, async () => {
          expect(contrast(await fillOf(action), ACCENT)).toBeGreaterThanOrEqual(1.2)
          await expect(action).toHaveCSS('color', INK)
          // Reduced motion: the fill changes, nothing shrinks.
          await expect(action).toHaveCSS('transform', 'none')
        })
      }

      // An outlined action that leads away turns over.
      const signIn = page.locator('#top > header a[href="/sign-in"]')
      await whilePressed(page, signIn, async () => {
        expect(await fillOf(signIn)).toBe(INK)
        await expect(signIn).toHaveCSS('color', PAPER)
      })

      // A request of the studio takes the orange of an action under the finger, with dark text.
      const chip = chips.getByRole('button', { name: 'Написать письмо' })
      await whilePressed(page, chip, async () => {
        expect(await fillOf(chip)).toBe(ACCENT)
        await expect(chip).toHaveCSS('color', INK)
        await expect(chip).toHaveCSS('transform', 'none')
      })
      // The button of the line: ink, and orange with dark text when pressed.
      const run = studio(page).getByRole('button', { name: 'Показать' })
      await expect(run).toHaveCSS('background-color', INK)
      await whilePressed(page, run, async () => {
        expect(await fillOf(run)).toBe(ACCENT)
        await expect(run).toHaveCSS('color', INK)
      })

      // An outlined control that stays on the page: a darker surface and an ink outline.
      await page.setViewportSize({ width: 390, height: 844 })
      const toggle = menuToggle(page)
      await whilePressed(page, toggle, async () => {
        expect(await fillOf(toggle)).toBe(PAPER_2)
        await expect(toggle).toHaveCSS('border-top-color', INK)
      })
    })

    test('underlines a link under the keyboard focus as under the pointer', async ({ page }) => {
      await page.goto('/')
      const first = page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('link')
      const lineOf = (link: Locator) =>
        link.evaluate((node) => getComputedStyle(node, '::after').transform)
      expect(await lineOf(first.first())).toBe('matrix(0, 0, 0, 1, 0, 0)')
      // The skip link, the logo, then the first section link.
      for (let stop = 0; stop < 3; stop++) await page.keyboard.press('Tab')
      await expect(first.first()).toBeFocused()
      expect(await lineOf(first.first())).toBe('matrix(1, 0, 0, 1, 0, 0)')
      expect(await lineOf(first.nth(1))).toBe('matrix(0, 0, 0, 1, 0, 0)')
      await first.nth(1).hover()
      expect(await lineOf(first.nth(1))).toBe('matrix(1, 0, 0, 1, 0, 0)')
    })
  })

  test.describe('motion', () => {
    test('presses in the other buttons and moves the arrow of the main action', async ({
      page,
    }) => {
      await page.goto('/')
      const action = heroAction(page)
      await hydrated(action)
      // `hover()` scrolls smoothly and points where the link will be: the pointer comes to rest
      // before it does, `:hover` stays false and the arrow goes back.
      await bringIntoWindow(page, action)
      await action.hover()
      await expect(action.locator('svg')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 3, -3)')
      const pressed = [
        action,
        studio(page).getByRole('button', { name: 'Написать письмо' }),
        studio(page).getByRole('button', { name: 'Показать' }),
        page.locator('#power').getByRole('tab', { name: 'Telegram и браузер' }),
        page.locator('#top > header a[href="/sign-in"]'),
        pricingAction(page),
      ]
      for (const control of pressed) {
        await whilePressed(page, control, () => expect(control).toHaveCSS('transform', PRESSED))
      }
    })
  })

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

    test('keeps no hover look after a tap', async ({ page }) => {
      await page.goto('/')
      expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false)
      const chips = studio(page).getByRole('group', { name: 'Примеры просьб' })
      const request = chips.getByRole('button', { name: 'Сравнить цены' })
      const other = chips.getByRole('button', { name: 'Написать письмо' })
      await hydrated(other)
      // A chip that the finger left goes back to the white of an unchosen one.
      await other.tap()
      await expect(other).toHaveAttribute('aria-pressed', 'true')
      await expect(request).toHaveAttribute('aria-pressed', 'false')
      await expect(request).toHaveCSS('background-color', WHITE)
      await expect(request).toHaveCSS('border-top-color', 'rgb(232, 222, 208)')

      // A filled action keeps its fill after a tap: the hover of a pointer is not for a finger.
      const hero = heroAction(page)
      await hero.tap()
      await expect(page).toHaveURL(/#lead$/)
      await expect(hero).toHaveCSS('background-color', ACCENT)
    })
  })
})

// The spacing a visitor may set for reading (WCAG 1.4.12): no text may be lost with it.
const TEXT_SPACING = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`

/**
 * Every line of text that reaches past the window, as «class left–right text». The page clips
 * what overflows it, so its scroll width tells nothing: the boxes of the text itself are read.
 */
function textOutsideTheWindow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('#top')
    if (!root) throw new Error('No landing on the page')
    const width = document.documentElement.clientWidth
    const found: string[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      const text = node.textContent?.trim()
      if (!parent || !text || parent.getClientRects().length === 0) continue
      // A decoration, or words for a screen reader that are clipped away on purpose: by a clip
      // of their own or inside a block that the page marks as heard and not seen.
      if (parent.closest('[aria-hidden="true"], [data-sr-only]')) continue
      if (getComputedStyle(parent).clipPath !== 'none') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects()) {
        if (line.left >= -0.5 && line.right <= width + 0.5) continue
        const name = (parent.getAttribute('class') ?? parent.tagName).split('__').pop()
        found.push(`${name} ${Math.round(line.left)}–${Math.round(line.right)} «${text}»`)
        break
      }
    }
    return found
  })
}

test.describe('text overflow', () => {
  // No motion: a line that is still coming in is clipped and moved by its entrance.
  test.use({ reducedMotion: 'reduce' })

  // The narrowest phone and both single-column tablets, where the type is the largest for the width.
  test('keeps every line of text inside the window', async ({ page }) => {
    await openAt(page, 320)
    await plansIn(page)
    await atWidths(page, [320, 640, 768], async (_, soft) => {
      soft(await textOutsideTheWindow(page)).toEqual([])

      const spacing = await page.addStyleTag({ content: TEXT_SPACING })
      soft(await textOutsideTheWindow(page), 'with a wide spacing').toEqual([])
      // The next width starts from the spacing of the page.
      await spacing.evaluate((style) => (style as HTMLStyleElement).remove())
    })
  })
})

// The floor of the type size and its named exceptions (apps/web/DESIGN.md, Typography). The
// exceptions went with the demo of the cafe site; an exception, if one comes back, is a list of
// steps keyed by the class name of its module, and a width takes the step of the narrowest range
// that holds it.
const TYPE_FLOOR = 12
const SMALLER_BY_DESIGN: Record<string, { floor: number; upTo?: number }[]> = {}

/** Every rendered text below its floor, as «class size text»; an empty list is the goal. */
function textBelowTheFloor(page: Page, width: number): Promise<string[]> {
  return page.evaluate(
    ({ floor, exceptions, width }) => {
      const root = document.querySelector('#top')
      if (!root) throw new Error('No landing on the page')
      // A CSS module class ends with the name written in the source.
      const namesOf = (element: Element) =>
        (element.getAttribute('class') ?? '')
          .split(/\s+/)
          .filter(Boolean)
          .map((name) => name.split('__').pop() ?? name)
      const found: string[] = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        const text = node.textContent?.trim()
        // Not rendered: the closed menu, the answer of a closed question.
        if (!parent || !text || parent.getClientRects().length === 0) continue
        const size = parseFloat(getComputedStyle(parent).fontSize)
        let allowed = floor
        for (let element: Element | null = parent; element && element !== root;) {
          for (const name of namesOf(element)) {
            const [step] = (exceptions[name] ?? [])
              .filter(({ upTo = Infinity }) => width <= upTo)
              .sort((first, second) => (first.upTo ?? Infinity) - (second.upTo ?? Infinity))
            if (step) allowed = step.floor
          }
          element = element.parentElement
        }
        if (size < allowed) found.push(`${namesOf(parent).join('.')} ${size}px «${text}»`)
      }
      return found
    },
    { floor: TYPE_FLOOR, exceptions: SMALLER_BY_DESIGN, width },
  )
}

test.describe('type size', () => {
  // Both sides of the breakpoints that used to make captions smaller: 480, 540, 800 and 1100px.
  const WIDTHS = [320, 390, 480, 481, 540, 768, 1024, 1440]

  test(`keeps every text at ${TYPE_FLOOR}px or more`, async ({ page }) => {
    await openAt(page, 320)
    await plansIn(page)
    await atWidths(page, WIDTHS, async (width, soft) => {
      soft(await textBelowTheFloor(page, width)).toEqual([])
    })

    // The states bring their own texts: a page and its address in the card of the studio, the
    // undone request, another possibility, an open answer, the messages of the form.
    await studio(page).getByRole('button', { name: 'Сделать страницу' }).click()
    await expect(studio(page).getByText('kroshka.pages.raditi.ru')).toBeVisible()
    await studio(page).getByRole('button', { name: 'Отменить просьбу' }).click()
    await expect(studio(page).getByText('Просьба отменена')).toBeVisible()
    await page.locator('#power').getByRole('tab', { name: 'Документы и страницы' }).click()
    await page.locator('#faq summary').first().click()
    // The form of a lead with its messages under the fields and the consent.
    await page.locator('#lead').getByRole('button', { name: 'Отправить заявку' }).click()
    await expect(page.locator('#lead').getByText('Напишите, как к вам обращаться')).toBeVisible()
    await atWidths(page, WIDTHS, async (width, soft) => {
      soft(await textBelowTheFloor(page, width), 'in the changed states').toEqual([])
    })
  })
})

test.describe('section headings', () => {
  // 5vw between 32 and 40px in one column, 28px on a phone.
  const expected = (width: number) => (width <= 540 ? 28 : Math.min(40, Math.max(32, width * 0.05)))

  test('are of one size in a single column', async ({ page }) => {
    await openAt(page, 390)
    await atWidths(page, [390, 540, 541, 640, 768, 800], async (width, soft) => {
      const sizes = await page
        .locator('#top h2')
        .evaluateAll((headings) =>
          headings.map((heading) => parseFloat(getComputedStyle(heading).fontSize)),
        )
      // Every section of the page but the first screen, the lead among them.
      soft(sizes).toHaveLength(6)
      for (const size of sizes) soft(size).toBeCloseTo(expected(width), 1)
    })
  })

  // What a section is about stands under its heading, never beside it.

  test('name the sections in the order of the page', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#top h2')).toHaveText(
      [
        'Просто снаружи. Мощно внутри.',
        'Один пример — одно понятное действие',
        'Всё на виду и под вашим контролем',
        'Понятные тарифы',
        '50 кредитов в подарок за заявку.',
        'Частые вопросы',
      ],
      // The rendered text: a break of the markup is a break between words.
      { useInnerText: true },
    )
    // The first screen, then the sections in the order the navigation names them.
    expect(
      await page
        .locator('main > section')
        .evaluateAll((sections) =>
          sections.map((section) => section.id || section.getAttribute('aria-labelledby')),
        ),
    ).toEqual(['hero-title', 'power', 'examples', 'how', 'pricing', 'lead', 'faq'])
    // Gone with F★: the demo of a cafe site, the table of capabilities, the dark safety block and
    // the final call have no place to come back to.
    for (const id of ['demo', 'site-demo', 'possibilities', 'safety', 'start-title']) {
      await expect(page.locator(`#${id}`)).toHaveCount(0)
    }
  })
})

test.describe('possibilities', () => {
  const tabs = (page: Page) => page.locator('#power').getByRole('tab')
  const panel = (page: Page) => page.locator('#power').getByRole('tabpanel')

  test('show one possibility at a time behind four tabs', async ({ page }) => {
    await page.goto('/')
    const list = page.locator('#power').getByRole('tablist', { name: 'Возможности Радити' })
    await expect(list.getByRole('tab')).toHaveText([
      'Свой браузер',
      'Документы и страницы',
      'Telegram и браузер',
      'Проекты и память',
    ])
    await hydrated(tabs(page).first())
    for (const [name, heading] of [
      ['Документы и страницы', 'Готовые документы и страницы по ссылке'],
      ['Telegram и браузер', 'Один помощник в браузере и в Telegram'],
      ['Проекты и память', 'Проекты с инструкциями и памятью'],
      ['Свой браузер', 'Свой браузер, в который можно зайти'],
    ] as const) {
      const tab = tabs(page).filter({ hasText: name })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(tabs(page).and(page.locator('[aria-selected="true"]'))).toHaveCount(1)
      // One panel, named by its tab, the only stop of the keyboard among the tabs.
      await expect(panel(page)).toHaveCount(1)
      await expect(panel(page)).toHaveAccessibleName(name)
      await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(heading)
      await expect(tab).toHaveAttribute('tabindex', '0')
      await expect(tabs(page).and(page.locator('[tabindex="0"]'))).toHaveCount(1)
    }
  })

  test('go round the tabs with the arrows, Home and End', async ({ page }) => {
    await page.goto('/')
    const first = tabs(page).first()
    await hydrated(first)
    await first.focus()
    for (const [key, name] of [
      ['ArrowRight', 'Документы и страницы'],
      ['ArrowRight', 'Telegram и браузер'],
      ['End', 'Проекты и память'],
      ['ArrowRight', 'Свой браузер'],
      ['ArrowLeft', 'Проекты и память'],
      ['Home', 'Свой браузер'],
    ] as const) {
      await page.keyboard.press(key)
      const tab = tabs(page).filter({ hasText: name })
      await expect(tab, key).toBeFocused()
      await expect(tab, key).toHaveAttribute('aria-selected', 'true')
    }
  })

  test('let the visitor take the control of the browser and give it back', async ({ page }) => {
    await page.goto('/')
    const stage = panel(page)
    const takeover = stage.getByRole('button', { name: 'Взять управление' })
    await hydrated(takeover)
    await expect(stage).toContainText('obzharnya7.example · смотрит Радити')
    const sites = stage.getByRole('group', { name: 'Сайты поставщиков' }).getByRole('button')
    await expect(sites).toHaveCount(3)
    await expect(sites.first()).toHaveAttribute('aria-pressed', 'true')

    await takeover.click()
    const giveBack = stage.getByRole('button', { name: 'Вернуть Радити' })
    await expect(giveBack).toBeVisible()
    await sites.nth(1).click()
    await expect(sites.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(sites.first()).toHaveAttribute('aria-pressed', 'false')
    await expect(stage).toContainText('zernoiko.example · управляете вы')
    await expect(stage.locator('[aria-live="polite"]')).toContainText('Вы выбрали Зерно и Ко')

    await giveBack.click()
    await expect(stage.getByRole('button', { name: 'Взять управление' })).toBeVisible()
    await expect(stage).toContainText('zernoiko.example · смотрит Радити')
    await expect(stage.locator('[aria-live="polite"]')).toContainText('Радити сверил Зерно и Ко')
  })

  // A phone: the stage, the tabs and the sites in one column, nothing past the window.
  for (const width of [320, 390]) {
    test(`keep every tab inside the page at ${width}px`, async ({ page }) => {
      await openAt(page, width)
      await hydrated(tabs(page).first())
      for (const name of [
        'Свой браузер',
        'Документы и страницы',
        'Telegram и браузер',
        'Проекты и память',
      ]) {
        await tabs(page).filter({ hasText: name }).click()
        await settled(page)
        expect(await partsOutsideTheWindow(page.locator('#power')), name).toEqual([])
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0)
    })
  }
})

test.describe('word in the footer', () => {
  // The sign of the brand closes the word; the row clips what does not fit it. At 541px the
  // word is at its smallest size above the phone, and the row is at its tightest.
  test('ends with the whole sign of the brand', async ({ page }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 390, 541, 768, 1024, 1101, 1440, 1920], async (width, soft) => {
      const word = page.locator('#top > footer > div[aria-hidden="true"]').last()
      await soft(word).toHaveText('радити')
      const sign = word.locator('svg')
      await soft(sign.locator('circle')).toHaveCount(1)
      const boxes = await word.evaluate((row) => {
        const svg = row.querySelector('svg')
        if (!svg) throw new Error('The word has no sign')
        const text = document.createRange()
        text.selectNodeContents(row.firstChild!)
        const footer = row.parentElement
        if (!footer) throw new Error('The word stands outside the footer')
        return {
          row: row.getBoundingClientRect().toJSON(),
          sign: svg.getBoundingClientRect().toJSON(),
          textRight: text.getBoundingClientRect().right,
          fontSize: parseFloat(getComputedStyle(row).fontSize),
          // The right axis of the page: where the lines and the links of the footer end.
          axis:
            footer.getBoundingClientRect().right -
            parseFloat(getComputedStyle(footer).paddingRight),
        }
      })
      // A circle in a square of whole pixels. The size follows the word and is a fraction of a
      // pixel at most widths; in such a box the browser draws the circle cut by its last row.
      soft(boxes.sign.width).toBe(Math.round(boxes.sign.width))
      soft(boxes.sign.height).toBe(boxes.sign.width)
      // As tall as the lowercase letters: 0.55 of the size of the word, to the nearest pixel.
      soft(Math.abs(boxes.sign.width - 0.55 * boxes.fontSize)).toBeLessThanOrEqual(0.5)
      soft(boxes.sign.right).toBeLessThanOrEqual(boxes.row.right + 0.5)
      // The circle of the sign ends on the axis: it has no side bearing to hang over it.
      soft(Math.abs(boxes.sign.right - boxes.axis)).toBeLessThanOrEqual(0.5)
      soft(boxes.sign.left).toBeGreaterThan(boxes.textRight)
      soft(boxes.sign.top).toBeGreaterThanOrEqual(boxes.row.top)
    })
  })
})

test.describe('links of the footer', () => {
  test('lead to the documents and to the map of the site, which is there', async ({
    page,
    request,
  }) => {
    await page.goto('/')
    const links = page.getByRole('navigation', { name: 'Документы' }).getByRole('link')
    const map = page.locator('#top > footer').getByRole('link', { name: 'Карта сайта' })
    await expect(map).toHaveAttribute('href', '/sitemap.xml')
    // Targets of 44px, the map and the documents alike.
    expect(await links.count()).toBeGreaterThan(1)
    for (const link of [...(await links.all()), map]) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      const href = await link.getAttribute('href')
      expect((await request.get(href ?? '')).status(), href ?? '').toBe(200)
    }
  })

  // One footer for the public pages (the owner, 15.11.2026): a document ends as the landing does.
  test('are the same on a document and lead back to the sections of the landing', async ({
    page,
  }) => {
    const footerAt = async (path: string) => {
      await page.goto(path)
      return page
        .getByRole('contentinfo')
        .getByRole('link')
        .evaluateAll((links) =>
          links.map((link) => [link.textContent?.trim(), link.getAttribute('href')]),
        )
    }
    const onLanding = await footerAt('/')
    const onDocument = await footerAt('/terms/user-agreement')
    expect(onLanding.length).toBeGreaterThan(10)
    expect(onDocument).toEqual(onLanding)
    await expect(page.locator('footer > div[aria-hidden="true"]').last()).toHaveText('радити')

    await page.getByRole('contentinfo').getByRole('link', { name: 'Тарифы' }).click()
    await expect(page).toHaveURL(/\/#pricing$/)
    await expect(page.locator('#pricing')).toBeInViewport()
  })
})

test.describe('outlines of controls', () => {
  // No motion: the colours are read at once, not in the middle of a transition.
  test.use({ reducedMotion: 'reduce' })

  const outline = (element: Locator) =>
    element.evaluate((node) => getComputedStyle(node).borderTopColor)

  // The chosen example and the open tab are states, told by a fill far from the white of the
  // others, with a readable text on it.
  test('tell the chosen example and the open tab by an ink fill', async ({ page }) => {
    await page.goto('/')
    const fill = (element: Locator) =>
      element.evaluate((node) => getComputedStyle(node).backgroundColor)
    const color = (element: Locator) => element.evaluate((node) => getComputedStyle(node).color)
    const chips = studio(page).getByRole('group', { name: 'Примеры просьб' }).getByRole('button')
    const tabs = page.locator('#power').getByRole('tab')
    await page.mouse.move(1, 1)
    for (const [chosen, other] of [
      [chips.first(), chips.nth(1)],
      [tabs.first(), tabs.nth(1)],
    ] as const) {
      expect(await fill(chosen)).toBe(INK)
      expect(await fill(other)).toBe(WHITE)
      expect(contrast(await fill(chosen), WHITE)).toBeGreaterThanOrEqual(3)
      expect(contrast(await color(chosen), INK)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(await color(other), WHITE)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('bound the button of the mobile menu at 3:1', async ({ page }) => {
    await openAt(page, 390, 844)
    const toggle = page.getByRole('button', { name: 'Открыть меню' })
    expect(contrast(await outline(toggle), PAGE)).toBeGreaterThanOrEqual(3)
  })
})

test.describe('control', () => {
  test('tells three facts on white cards, numbered for the eye alone, with nothing to press', async ({
    page,
  }) => {
    await page.goto('/')
    const how = page.locator('#how')
    const facts = how.getByRole('listitem')
    await expect(facts).toHaveCount(3)
    await expect(how.getByRole('heading', { level: 3 })).toHaveText([
      'Каждый шаг — в чате',
      'Остановить и вернуть',
      'Без вашей просьбы — ничего лишнего',
    ])
    // The band is a step darker than the page, the cards are white on it.
    await expect(how).toHaveCSS('background-color', PAGE_ALT)
    for (const [index, number] of ['01', '02', '03'].entries()) {
      const fact = facts.nth(index)
      const figure = fact.locator('span').first()
      await expect(figure).toHaveText(number)
      await expect(figure).toHaveAttribute('aria-hidden', 'true')
      await expect(figure).toHaveCSS('color', ACCENT_TEXT)
      await expect(fact).toHaveCSS('background-color', WHITE)
      await expect(fact.locator('p')).not.toBeEmpty()
    }
    await expect(how.getByRole('button')).toHaveCount(0)
    await expect(how.getByRole('link')).toHaveCount(0)
  })

  test('sets the facts in a row on a desktop and in a column from a tablet down', async ({
    page,
  }) => {
    await openAt(page, 1440)
    await atWidths(page, [1440, 1024, 801, 800, 390], async (width, soft) => {
      const facts = await page.locator('#how li').evaluateAll((items) =>
        items.map((item) => {
          const { left, right, top, bottom, width } = item.getBoundingClientRect()
          return { left, right, top, bottom, width }
        }),
      )
      const [first, second, third] = facts
      if (!first || !second || !third) throw new Error('The control block has no three facts')
      for (const fact of facts) {
        soft(fact.width).toBeCloseTo(first.width, 0)
        soft(fact.right).toBeLessThanOrEqual(width)
      }
      if (width > 800) {
        soft(new Set(facts.map((fact) => Math.round(fact.top))).size).toBe(1)
        soft(second.left).toBeGreaterThan(first.right)
        soft(third.left).toBeGreaterThan(second.right)
      } else {
        soft(new Set(facts.map((fact) => Math.round(fact.left))).size).toBe(1)
        soft(second.top).toBeGreaterThanOrEqual(first.bottom)
        soft(third.top).toBeGreaterThanOrEqual(second.bottom)
      }
    })
  })
})

test.describe('pricing', () => {
  test('offers one action under the plans and marks the middle plan without a button', async ({
    page,
  }) => {
    await page.goto('/')
    const pricing = page.locator('#pricing')
    const plans = pricing.locator('article')
    await expect(plans).toHaveCount(3)
    await expect(plans.getByRole('link')).toHaveCount(0)
    await expect(pricing.getByRole('link')).toHaveCount(1)
    // The action of the page, by its whole name: it leads a guest to the form of a lead.
    await expect(pricing.getByRole('link', { name: 'Начать бесплатно' })).toHaveAttribute(
      'href',
      '#lead',
    )

    // The plan in the middle is told apart by its label and its surface, not by a button of its
    // own; the calculator that used to choose one is gone.
    const featured = plans.filter({ hasText: 'Для вас' })
    await expect(featured).toHaveCount(1)
    await expect(featured.getByRole('heading', { name: 'Бизнес' })).toBeVisible()
    await expect(plans.nth(1)).toContainText('Для вас')
    await expect(pricing.getByRole('slider')).toHaveCount(0)
    const background = (plan: typeof plans) =>
      plan.evaluate((element) => getComputedStyle(element).backgroundColor)
    const others = plans.filter({ hasNotText: 'Для вас' })
    await expect(others).toHaveCount(2)
    expect(await background(featured)).not.toBe(await background(others.first()))
    expect(await background(others.first())).toBe(await background(others.last()))
  })

  // Three cards of 211 to 300px: the description of one plan wraps, of another does not.
  test('keeps the prices of the plans on one line', async ({ page }) => {
    await openAt(page, 700)
    await atWidths(page, [700, 768, 900], async (width, soft) => {
      const plans = page.locator('#pricing article')
      await soft(plans).toHaveCount(3)
      const rows = await plans.evaluateAll((articles) =>
        articles.map((article) => {
          const [description, price] = article.querySelectorAll('p')
          const list = article.querySelector('ul')
          if (!description || !price || !list) throw new Error('A plan has no price or list')
          const range = document.createRange()
          range.selectNodeContents(description)
          // From the inner edge of the card: the plan in the middle has a border a pixel wider.
          const inner = article.getBoundingClientRect().top + article.clientTop
          return {
            lines: new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size,
            price: Math.round(price.getBoundingClientRect().top - inner),
            list: Math.round(list.getBoundingClientRect().top - inner),
          }
        }),
      )
      // Up to 768px the descriptions take a different number of lines; without that the check
      // would hold by itself.
      if (width <= 768) soft(new Set(rows.map((row) => row.lines)).size).toBeGreaterThan(1)
      soft(new Set(rows.map((row) => row.price)).size).toBe(1)
      soft(new Set(rows.map((row) => row.list)).size).toBe(1)
    })
  })

  // A price is set as the expressive numbers of the page: in the face of the headings, with
  // digits of one width, the ruble sign small beside it. «19 990 ₽» is the widest of the three.
  test('sets the prices in the face of the headings, whole inside their columns', async ({
    page,
  }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 768, 1440], async (_, soft) => {
      const pricing = page.locator('#pricing')
      await soft(pricing.locator('article')).toHaveCount(3)
      const read = await pricing.evaluate((section) => {
        const heading = section.querySelector('h2')
        if (!heading) throw new Error('The pricing has no heading')
        const price = (strong: Element | null | undefined, column: Element | null | undefined) => {
          const sign = strong?.querySelector('small')
          if (!strong || !sign || !column) throw new Error('A price has no number, sign or column')
          const style = getComputedStyle(strong)
          const range = document.createRange()
          range.selectNodeContents(strong)
          // The digits alone: the small sign has a line box of its own height beside them.
          const digits = document.createRange()
          digits.selectNode(strong.firstChild!)
          const number = digits.getBoundingClientRect()
          const signBox = sign.getBoundingClientRect()
          const inner = getComputedStyle(column)
          return {
            text: strong.textContent,
            family: style.fontFamily,
            weight: style.fontWeight,
            numeric: style.fontVariantNumeric,
            size: parseFloat(style.fontSize),
            signFamily: getComputedStyle(sign).fontFamily,
            signSize: parseFloat(getComputedStyle(sign).fontSize),
            lines: digits.getClientRects().length,
            signBeside:
              signBox.left >= number.right - 1 &&
              signBox.bottom > number.top &&
              signBox.top < number.bottom,
            right: range.getBoundingClientRect().right,
            columnRight: column.getBoundingClientRect().right - parseFloat(inner.paddingRight),
          }
        }
        return {
          heading: getComputedStyle(heading).fontFamily,
          body: getComputedStyle(section).fontFamily,
          plans: [...section.querySelectorAll('article')].map((plan) =>
            price(plan.querySelector('p > strong'), plan),
          ),
        }
      })
      soft(read.plans.map((plan) => plan.text?.replaceAll('\u00a0', ' '))).toContain('19 990 ₽')
      for (const price of read.plans) {
        soft(price.family, price.text ?? '').toBe(read.heading)
        soft(price.weight).toBe('500')
        soft(price.numeric).toBe('tabular-nums')
        soft(price.signFamily).toBe(read.body)
        soft(price.signSize).toBeLessThan(price.size / 2)
        soft(price.lines, price.text ?? '').toBe(1)
        soft(price.signBeside, price.text ?? '').toBe(true)
        soft(price.right, price.text ?? '').toBeLessThanOrEqual(price.columnRight + 0.5)
      }
    })
  })

  // The plans are white cards with gaps between them (F★): the rows under the cards start at the
  // edge of the cards, which is the edge of the heading, and the action ends with the last card
  // and starts with it where the card is wide enough for the label.
  test('starts the rows under the plans at the edge of the cards', async ({ page }) => {
    await openAt(page, 390)
    await atWidths(page, [390, 768, 1024, 1440], async (width, soft) => {
      const pricing = page.locator('#pricing')
      await soft(pricing.locator('article')).toHaveCount(3)
      const edges = await pricing.evaluate((section) => {
        const text = (element: Element | null | undefined) => {
          if (!element) throw new Error('The pricing has no such text')
          const range = document.createRange()
          range.selectNodeContents(element)
          return range.getBoundingClientRect().left
        }
        // The page sets non-breaking spaces; the beginnings are typed with plain ones.
        const paragraph = (start: string) =>
          [...section.querySelectorAll('p')].find((p) =>
            p.textContent.replaceAll('\u00a0', ' ').startsWith(start),
          )
        const action = section.querySelector('a[href="#lead"]')?.getBoundingClientRect()
        const cards = [...section.querySelectorAll('article')].map((card) =>
          card.getBoundingClientRect(),
        )
        if (!action || cards.length !== 3) throw new Error('The pricing has no action or no plans')
        return {
          heading: text(section.querySelector('h2')),
          cards: cards.map(({ left, right, top }) => ({ left, right, top })),
          rows: [
            text(paragraph('В каждый тариф')),
            text(paragraph('Списываем за проделанную работу')),
            text(paragraph('Кредитов не хватит')),
            text(paragraph('Цены в')),
          ],
          action: { left: action.left, right: action.right },
        }
      })
      const [first, second, third] = edges.cards
      if (!first || !second || !third) throw new Error('The pricing has no three cards')
      soft(first.left).toBeCloseTo(edges.heading, 0)
      for (const left of edges.rows) soft(left).toBeCloseTo(first.left, 0)
      if (width <= 680) {
        // One card under another, each as wide as the column.
        soft(second.top).toBeGreaterThan(first.top)
        soft(second.left).toBeCloseTo(first.left, 0)
        soft(edges.action.left).toBeCloseTo(first.left, 0)
        return
      }
      // Three cards in a row with gaps between them.
      soft(second.left).toBeGreaterThan(first.right)
      soft(third.left).toBeGreaterThan(second.right)
      soft(edges.action.right).toBeCloseTo(third.right, 0)
      if (width >= 1024) soft(edges.action.left).toBeCloseTo(third.left, 0)
      else soft(edges.action.right - edges.action.left).toBeCloseTo(240, 1)
    })
  })

  // The line by the action tells what the registration gives before a tariff is chosen: the
  // gift. It is several lines long, as wide as the action and under it.
  test('tells of the gift of the registration by the action under the plans', async ({ page }) => {
    await openAt(page, 320)
    await atWidths(page, [320, 390, 768, 1024, 1440], async (width, soft) => {
      await soft(page.locator('#pricing article')).toHaveCount(3)
      const note = pricingAction(page).locator('xpath=following-sibling::p')
      await soft(note).toHaveText(
        'При регистрации — 50 кредитов в подарок: хватит на несколько небольших задач. Тариф выберете позже.',
      )
      const edges = await note.evaluate((paragraph) => {
        const action = paragraph.previousElementSibling?.getBoundingClientRect()
        if (!action) throw new Error('The note has no action above it')
        const range = document.createRange()
        range.selectNodeContents(paragraph)
        const text = range.getBoundingClientRect()
        return {
          left: text.left,
          right: text.right,
          top: text.top,
          action: { left: action.left, right: action.right, bottom: action.bottom },
          page: document.documentElement.scrollWidth,
        }
      })
      soft(edges.left).toBeGreaterThanOrEqual(edges.action.left - 0.5)
      soft(edges.right).toBeLessThanOrEqual(edges.action.right + 0.5)
      soft(edges.top).toBeGreaterThanOrEqual(edges.action.bottom)
      soft(edges.page).toBeLessThanOrEqual(width)
    })
  })
})

test.describe('navigation and questions', () => {
  test('opens the mobile menu and closes it on Escape', async ({ page }) => {
    await openAt(page, 390, 844)
    await page.getByRole('button', { name: 'Открыть меню' }).click()
    const menu = page.getByRole('navigation', { name: 'Мобильная навигация' })
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(page.getByRole('button', { name: 'Открыть меню' })).toBeFocused()
  })

  test('closes the mobile menu on a press outside the header and when the focus goes on', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const toggle = menuToggle(page)
    const menu = page.getByRole('navigation', { name: 'Мобильная навигация' })
    await toggle.click()
    await expect(menu).toBeVisible()
    // The gutter of the page below the menu: a press there starts nothing else.
    await page.mouse.click(5, 700)
    await expect(menu).toBeHidden()

    await toggle.click()
    await expect(menu).toBeVisible()
    await menu.getByRole('link').last().focus()
    await page.keyboard.press('Shift+Tab')
    await expect(menu).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(menu).toBeHidden()
    // The focus went on to the page; the menu did not pull it back.
    await expect(toggle).not.toBeFocused()
  })

  test('lets the open menu scroll with the page in a window lower than the menu', async ({
    page,
  }) => {
    const header = page.locator('#top > header')
    // The room that an anchor keeps for a sticky header.
    const section = page.locator('#power')
    await openAt(page, 320, 844)
    await expect(header).toHaveCSS('position', 'sticky')
    await expect(section).toHaveCSS('scroll-margin-top', '84px')

    // A window of 1280x1024 at a zoom of 400%: the menu under a sticky header would not fit,
    // and the links below the window could not be reached.
    await page.setViewportSize({ width: 320, height: 256 })
    await expect(header).toHaveCSS('position', 'relative')
    await expect(section).toHaveCSS('scroll-margin-top', '0px')
    await header.getByRole('button', { name: 'Открыть меню' }).click()
    const menu = page.getByRole('navigation', { name: 'Мобильная навигация' })
    await expect(menu).toBeVisible()
    const last = menu.getByRole('link').last()
    const bottom = async () => {
      const box = await last.boundingBox()
      if (!box) throw new Error('The menu has no last link')
      return box.y + box.height
    }
    expect(await bottom()).toBeGreaterThan(256)
    await page.evaluate(() => window.scrollTo({ top: 200, behavior: 'instant' }))
    await expect(menu).toBeVisible()
    expect(await bottom()).toBeLessThanOrEqual(256)
  })

  test('sets the questions a step above their answers', async ({ page }) => {
    await openAt(page, 320)
    const first = page.locator('#faq details').first()
    await first.locator('summary').click()
    await expect(first.locator('p')).toBeVisible()
    await atWidths(page, [320, 390, 1440], async (width, soft) => {
      const questions = await page.locator('#faq summary').evaluateAll((summaries) =>
        summaries.map((summary) => {
          const style = getComputedStyle(summary)
          const text = summary.firstChild
          const sign = summary.querySelector('span')
          if (!text || !sign) throw new Error('A question has no text or no sign')
          const range = document.createRange()
          range.selectNodeContents(text)
          const box = summary.getBoundingClientRect()
          const signBox = sign.getBoundingClientRect()
          return {
            size: parseFloat(style.fontSize),
            weight: Number(style.fontWeight),
            leading: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
            height: box.height,
            lines: new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size,
            // The sign stands at the middle of the question, however many lines it takes.
            signOffset: signBox.top + signBox.height / 2 - (box.top + box.height / 2),
          }
        }),
      )
      const answer = await first
        .locator('p')
        .evaluate((paragraph) => parseFloat(getComputedStyle(paragraph).fontSize))

      soft(questions).toHaveLength(5)
      for (const question of questions) {
        soft(question.size).toBe(width <= 540 ? 17 : 18)
        soft(question.weight).toBe(500)
        soft(question.leading).toBeCloseTo(1.35, 2)
        soft(question.height).toBeGreaterThanOrEqual(44)
        soft(question.lines).toBeLessThanOrEqual(2)
        soft(Math.abs(question.signOffset)).toBeLessThanOrEqual(1)
      }
      soft(answer).toBe(15)
    })
  })

  test('opens the first question', async ({ page }) => {
    await page.goto('/')
    const question = page.locator('#faq details').first()
    await question.locator('summary').click()
    await expect(question).toHaveAttribute('open', '')
    await expect(question.locator('p')).toBeVisible()
  })

  // Five questions in the order of a visitor's doubts. The unit of the tariffs is explained by
  // what a request usually costs; the question «Что такое кредит?» of its own is gone.
  test('asks five questions and answers what one change costs', async ({ page }) => {
    await page.goto('/')
    const questions = page.locator('#faq details')
    await expect(questions.locator('summary')).toHaveText(QUESTIONS)
    const question = questions.filter({
      has: page.locator('summary', { hasText: 'Сколько стоит одна задача?' }),
    })
    await expect(question).toHaveCount(1)
    await hydrated(question.locator('summary'))
    await question.locator('summary').click()
    await expect(question).toHaveAttribute('open', '')
    await expect(question.locator('p')).toBeVisible()
    await expect(question.locator('p')).toHaveText(
      'Работу мы считаем в кредитах. Короткий ответ или небольшой текст — обычно 5 кредитов, документ, таблица или страница — 15–25. Сколько это в рублях, написано в карточке каждого тарифа. Списываем за проделанную работу, даже если её прервал сбой: платите только за то, что Радити успел сделать.',
    )
    // The lead of the section with its «?» is gone: the heading alone stands over the questions.
    await expect(page.locator('#faq-title')).toHaveText('Частые вопросы')
    await expect(page.locator('#faq-title + p')).toHaveCount(0)
  })
})

test.describe('accessibility rules', () => {
  // No motion: axe reads the colours, and a text that is still coming in has not its own yet.
  test.use({ reducedMotion: 'reduce' })

  const violations = async (page: Page) => {
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    return report.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    )
  }

  for (const width of [390, 1440]) {
    test(`hold in every state of the page at ${width}px`, async ({ page }) => {
      await openAt(page, width)
      await plansIn(page)
      expect(await violations(page)).toEqual([])

      // A request of one's own and its undo in the studio, another possibility, a question open,
      // the form of a lead with its messages.
      const line = studio(page).getByRole('textbox', { name: 'Напишите просьбу' })
      await hydrated(line)
      await line.fill('Сделай страницу с меню')
      await line.press('Enter')
      await expect(studio(page).getByText('«Сделай страницу с меню»')).toBeVisible()
      await studio(page).getByRole('button', { name: 'Отменить просьбу' }).click()
      await expect(studio(page).getByText('Просьба отменена')).toBeVisible()
      await page.locator('#power').getByRole('tab', { name: 'Документы и страницы' }).click()
      await page.locator('#faq summary').first().click()
      await expect(page.locator('#faq details').first().locator('p')).toBeVisible()
      const lead = page.locator('#lead')
      await lead.getByRole('button', { name: 'Отправить заявку' }).click()
      await expect(lead.getByText('Напишите, как к вам обращаться')).toBeVisible()
      expect(await violations(page)).toEqual([])

      // The lead sent: the card of the answer in the place of the form.
      await page.route('**/api/leads', (route) => route.fulfill({ json: { ok: true } }))
      await fillLead(page, { name: 'Анна', contact: '+7 900 000-00-00' })
      await lead.getByRole('button', { name: 'Отправить заявку' }).click()
      await expect(lead.getByRole('status')).toBeVisible()
      expect(await violations(page)).toEqual([])

      if (width <= 800) {
        await page.getByRole('button', { name: 'Открыть меню' }).click()
        await expect(page.getByRole('navigation', { name: 'Мобильная навигация' })).toBeVisible()
        expect(await violations(page)).toEqual([])
      }
    })
  }
})

test.describe('selection', () => {})

test.describe('system dark theme', () => {
  test.use({ colorScheme: 'dark' })

  const documentColours = (page: Page) =>
    page.evaluate(() => ({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    }))
  // The landing is light, and so is the document around it and the chrome of the browser.
  const LIGHT = { scheme: 'light', html: PAGE, body: PAGE, themeColor: '#FAF7F2' }

  test('keeps the document around the landing light', async ({ page }) => {
    await page.goto('/')
    expect(await documentColours(page)).toEqual(LIGHT)
    await expect(page.locator('#top')).toHaveCSS('background-color', PAGE)
  })

  test('keeps it light when the theme cookie asks for the dark theme', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: 'theme', value: 'dark', url: baseURL ?? '' }])
    await page.goto('/')
    expect(await documentColours(page)).toEqual(LIGHT)
  })

  for (const path of ['/sign-in', '/terms/user-agreement']) {
    test(`leaves ${path} in the theme of the visitor`, async ({ page }) => {
      await page.goto(path)
      const colours = await documentColours(page)
      expect(colours.body).toBe(INK)
      expect(colours.scheme).not.toBe('light')
      expect(colours.themeColor).toBeUndefined()
    })
  }

  test('gives the theme back on the way from the landing to the sign-in', async ({ page }) => {
    await page.goto('/')
    const signIn = page.locator('#top > header a[href="/sign-in"]')
    await hydrated(signIn)
    await signIn.click()
    await page.waitForURL('**/sign-in')
    // A client transition: the stylesheet of the landing stays, its page is gone.
    await expect(page.locator('body')).toHaveCSS('background-color', INK)
    expect((await documentColours(page)).themeColor).toBeUndefined()
  })
})

test.describe('scroll on the way between pages', () => {
  // The landing scrolls its anchors smoothly. A change of the route must still jump: Next 16
  // leaves the scroll behaviour of the page alone unless the root element opts out, and without
  // that a visitor would watch the new page travel to its top.

  /** Records every position that the window passes from now on. */
  const record = (page: Page) =>
    page.evaluate(() => {
      const positions: number[] = []
      Object.assign(window, { scrollPositions: positions })
      window.addEventListener('scroll', () => positions.push(Math.round(window.scrollY)))
    })
  /** The recorded positions; `null` when the document was loaded anew and the record is gone. */
  const recorded = (page: Page) =>
    page.evaluate(
      () => (window as unknown as { scrollPositions?: number[] }).scrollPositions ?? null,
    )

  test('opts the root element out of the smooth scroll for a change of the route', async ({
    page,
  }) => {
    await page.goto('/')
    const root = page.locator('html')
    // The page itself is smooth once its fonts are in: that is what the attribute sets aside on
    // the way.
    await expect(root).toHaveAttribute('data-fonts', 'ready')
    await expect(root).toHaveCSS('scroll-behavior', 'smooth')
    await expect(root).toHaveAttribute('data-scroll-behavior', 'smooth')
  })

  test('opens the landing at its top at once after a scrolled legal page', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/terms/user-agreement')
    const home = page.getByRole('link', { name: 'Радити — на главную' }).first()
    await hydrated(home)
    // The browser reports a scroll with the next frame: the record starts after this one is told.
    await page.evaluate(async () => {
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      window.scrollTo({ top: 700, behavior: 'instant' })
      await frame()
      await frame()
    })
    const start = await page.evaluate(() => Math.round(window.scrollY))
    expect(start).toBeGreaterThan(500)
    await record(page)
    // Not a click of the pointer: the header of a legal page is not sticky, and the browser
    // would scroll the page up to the link before the press.
    await home.dispatchEvent('click')
    await expect(page.locator('#hero-title')).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.scrollY), OFTEN).toBe(0)
    await settled(page)
    // A client transition: the record of the first page is still there. A jump is one position;
    // a smooth scroll would pass dozens on its way.
    const passed = await recorded(page)
    expect([...new Set(passed)]).toEqual([0])
  })

  test('jumps on the way from a scrolled landing to the sign-in and back', async ({ page }) => {
    await openAt(page, 1440)
    // The plans are in: the page is as tall as it will be.
    await plansIn(page)
    const signIn = page.getByRole('banner').getByRole('link', { name: 'Войти' })
    await hydrated(signIn)
    await page.evaluate(() => window.scrollTo({ top: 2400, behavior: 'instant' }))
    const start = await page.evaluate(() => Math.round(window.scrollY))
    expect(start).toBe(2400)
    await record(page)
    // The header is sticky: its button is in the window, and the press scrolls nothing.
    await signIn.click()
    await page.waitForURL('**/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await settled(page)
    const passed = await recorded(page)
    expect(passed).not.toBeNull()
    // The form is shorter than the landing, so the window is held at the end of the new page;
    // Next leaves it there when the top of the page is in the window. Never a travel.
    expect(new Set(passed).size).toBeLessThanOrEqual(2)
    expect(await page.evaluate(() => window.scrollY)).toBeLessThan(100)

    // And back: the landing returns to the place where the visitor left it. How it gets there
    // is not checked: the browser restores the place itself, and it follows the smooth scroll
    // of the landing, which the attribute of the root does not set aside for a step back.
    await page.goBack()
    await page.waitForURL(/\/$/)
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY)), OFTEN).toBe(start)
  })
})

test.describe('shapes and shadows', () => {})

test.describe('sticky header', () => {
  // The page scrolls at once, so a check reads the place where it stopped.
  test.use({ reducedMotion: 'reduce' })

  const top = (page: Page, selector: string) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().top)
  /** How far the element stopped from its place. A section may start at half a pixel of the
   *  document, and the page scrolls by whole ones: half a pixel is the rounding, not a miss. */
  const miss = async (page: Page, selector: string, place: number) =>
    Math.abs((await top(page, selector)) - place)

  // The header is 88, 72 and 68px high; an anchor stops 16px below it.
  for (const [width, height] of [
    [1440, 88],
    [768, 72],
    [390, 68],
  ] as const) {
    test(`stops a section a step below the header at ${width}px`, async ({ page }) => {
      await openAt(page, width)
      await expect(page.locator('#top > header > div').first()).toHaveCSS('height', `${height}px`)
      for (const id of ['power', 'examples', 'how', 'pricing', 'lead', 'faq']) {
        await page.evaluate((hash) => {
          location.hash = hash
        }, id)
        await expect.poll(() => miss(page, `#${id}`, height + 16)).toBeLessThanOrEqual(0.5)
      }
    })
  }

  // Every way to the form of a lead and to the example: the links of the page stop their
  // sections a step below the header, as the anchors of the address do.

  // The room for the header is a margin of the targets. As a padding of the root it made the
  // browser «reveal» a focused link of the sticky header itself: every Tab onto the header
  // pulled a scrolled page up by half a window, down to its very top.
  for (const width of [390, 1440]) {
    test(`leaves a scrolled page in place when the focus comes to the header at ${width}px`, async ({
      page,
    }) => {
      await openAt(page, width)
      // The plans are in: the page below is as tall as it will be.
      await plansIn(page)
      await page.evaluate(() => window.scrollTo({ top: 2400, behavior: 'instant' }))
      const scrolled = await page.evaluate(() => window.scrollY)
      expect(scrolled).toBeGreaterThan(2000)
      // Nothing has the focus, so Tab starts from the top of the document: the skip link,
      // then the stops of the header one by one.
      let inHeader = 0
      for (let press = 0; press < 12; press += 1) {
        await page.keyboard.press('Tab')
        const stop = await page.evaluate(() => {
          const active = document.activeElement
          const header = document.querySelector('#top > header')
          if (!active || !header) throw new Error('No focus or no header')
          return {
            name: `${active.tagName} «${(active.textContent ?? '').trim().slice(0, 40)}»`,
            inHeader: header.contains(active),
            isSkip: active.getAttribute('href') === '#main-content',
            scrollY: window.scrollY,
          }
        })
        if (!stop.inHeader && !stop.isSkip) break
        expect(stop.scrollY, stop.name).toBe(scrolled)
        if (stop.inHeader) inHeader += 1
      }
      // The logo, the sign-in and the menu button on a phone; the links of the sections too
      // on a desktop.
      expect(inHeader).toBeGreaterThanOrEqual(3)
    })
  }

  // The skip link leads to the content, which starts right under the header. The content has
  // the room of an anchor, so the page stays where it is; without it the browser would put the
  // start of the content at the top of the window, and the heading behind the header.
  for (const [width, height] of [
    [390, 844],
    [1366, 640],
  ] as const) {
    test(`keeps the heading clear of the header after the skip link at ${width}x${height}px`, async ({
      page,
    }) => {
      await openAt(page, width, height)
      await page.keyboard.press('Tab')
      await expect(page.getByRole('link', { name: 'Перейти к содержанию' })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/#main-content$/)
      const places = () =>
        page.evaluate(() => {
          const heading = document.querySelector('#hero-title')
          const header = document.querySelector('#top > header')
          if (!heading || !header) throw new Error('No heading or no header')
          return {
            scrollY: window.scrollY,
            heading: heading.getBoundingClientRect().top,
            header: header.getBoundingClientRect().bottom,
          }
        })
      // The page scrolls at once here; two frames are enough for a jump to show.
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      )
      const { scrollY, heading, header } = await places()
      expect(scrollY).toBe(0)
      expect(heading).toBeGreaterThanOrEqual(header)
    })
  }

  for (const width of [390, 1440]) {
    test(`keeps the focused element clear of the header on the way back at ${width}px`, async ({
      page,
    }) => {
      await openAt(page, width, 700)
      await plansIn(page)
      // From the last stop of the page upwards, until the focus comes to the header itself.
      await page.locator('#top > footer a[href="#top"]').focus()
      let stops = 0
      let reachedHeader = false
      while (!reachedHeader && stops < 80) {
        await page.keyboard.press('Shift+Tab')
        const stop = await page.evaluate(() => {
          const active = document.activeElement
          const header = document.querySelector('#top > header')
          if (!active || !header) throw new Error('No focus or no header')
          return {
            name: `${active.tagName} «${(active.textContent ?? '').trim().slice(0, 40)}»`,
            inHeader: header.contains(active),
            top: active.getBoundingClientRect().top,
            // Taller than the room under the header (the panel of a possibility on a phone): the
            // browser shows its end, and its start cannot be clear of the header as well.
            tall:
              active.getBoundingClientRect().height >
              window.innerHeight - header.getBoundingClientRect().bottom,
            headerBottom: header.getBoundingClientRect().bottom,
          }
        })
        reachedHeader = stop.inHeader
        if (!reachedHeader) {
          stops += 1
          if (!stop.tall) expect(stop.top, stop.name).toBeGreaterThanOrEqual(stop.headerBottom)
        }
      }
      expect(reachedHeader).toBe(true)
      expect(stops).toBeGreaterThanOrEqual(20)
    })
  }
})

test.describe('anchor of the address on a first load', () => {
  // The plans come with the page, so nothing above an anchor grows after the browser has gone to
  // it. The page does nothing about the anchor of the address: the browser puts the target a
  // step below the header by the margin of the target, and keeps the place over a reload. Every
  // test here is a first visit: a new browser context has no fonts in its cache. The fonts
  // rewrap the lines above the target, so until they are in the way to an anchor is a jump, and
  // the browser keeps the target in its place.

  /** How far the element stopped from its place under the header. */
  const arrival = (page: Page, selector: string) =>
    page.evaluate((selector) => {
      const target = document.querySelector(selector)
      if (!target) throw new Error(`No ${selector} on the page`)
      const place = parseFloat(getComputedStyle(target).scrollMarginTop)
      return { miss: Math.abs(target.getBoundingClientRect().top - place), place }
    }, selector)
  /** Waits until the window stops: the way to an anchor is smooth here. */
  const stopped = async (page: Page) => {
    let last = -1
    await expect
      .poll(async () => {
        const now = await page.evaluate(() => window.scrollY)
        const still = now === last
        last = now
        return still
      })
      .toBe(true)
  }
  /** The page is as it will be: the plans are taken over, the fonts are in, nothing moves. */
  const arrived = async (page: Page) => {
    await plansIn(page)
    await settled(page)
    await stopped(page)
  }

  // The header is 68 and 88px high; an anchor stops 16px below it.
  for (const [width, room] of [
    [390, 84],
    [1440, 104],
  ] as const) {
    // A section above the plans, the plans themselves and the questions below them.
    for (const id of ['power', 'pricing', 'lead', 'faq']) {
      test(`stops #${id} a step below the header when the page opens at it, at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(`/#${id}`)
        await expect
          .poll(async () => (await arrival(page, `#${id}`)).miss, OFTEN)
          .toBeLessThanOrEqual(0.5)
        await arrived(page)
        const { miss, place } = await arrival(page, `#${id}`)
        expect(place).toBe(room)
        expect(miss).toBeLessThanOrEqual(0.5)
      })
    }

    test(`jumps to the questions while the fonts are on their way, at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      // The fonts are held back: the page stands in the system ones, as on a slow first visit.
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      let asked = 0
      await page.route('**/*.woff2', async (route) => {
        asked++
        await held
        await route.continue()
      })
      const root = page.locator('html')
      // The load of the document waits for the fonts, so the test goes on without it.
      await page.goto('/#faq', { waitUntil: 'domcontentloaded' })
      await plansIn(page)
      await expect.poll(() => asked).toBeGreaterThan(0)
      await expect(root).not.toHaveAttribute('data-fonts')
      await expect(root).toHaveCSS('scroll-behavior', 'auto')
      await expect
        .poll(async () => (await arrival(page, '#faq')).miss, OFTEN)
        .toBeLessThanOrEqual(0.5)

      // The fonts come and rewrap the lines above: the questions stay where they are, and
      // from now on the way to an anchor is smooth.
      release()
      await expect(root).toHaveAttribute('data-fonts', 'ready')
      await expect(root).toHaveCSS('scroll-behavior', 'smooth')
      await arrived(page)
      // The sections above stand on fractions of a pixel and the scroll on whole ones: when the
      // fonts come, the anchoring of the browser may move the window by one pixel. Less than a
      // pixel and a half is «in place».
      expect((await arrival(page, '#faq')).miss).toBeLessThanOrEqual(1.5)
    })

    test(`keeps the questions in their place after a reload at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/#faq')
      await expect
        .poll(async () => (await arrival(page, '#faq')).miss, OFTEN)
        .toBeLessThanOrEqual(0.5)
      await arrived(page)

      await page.reload()
      await expect
        .poll(async () => (await arrival(page, '#faq')).miss, OFTEN)
        .toBeLessThanOrEqual(0.5)
      await arrived(page)
      expect((await arrival(page, '#faq')).miss).toBeLessThanOrEqual(0.5)
    })

    // After a reload Chromium either puts the window where the visitor left it or goes back to
    // the anchor of the address: a matter of its own timing, which the page does not decide.
    // Wherever it stops, it stops exactly there, and the page does not move it afterwards.
    test(`leaves a reload to the browser for a visitor who scrolled past the anchor, at ${width}px`, async ({
      page,
    }) => {
      const PAST = 60
      await page.setViewportSize({ width, height: 900 })
      // The page opens at the questions, and the visitor scrolls on, as a reader of the first
      // answers would.
      await page.goto('/#faq')
      await expect
        .poll(async () => (await arrival(page, '#faq')).miss, OFTEN)
        .toBeLessThanOrEqual(0.5)
      await arrived(page)
      const start = await page.evaluate(() => window.scrollY)
      await page.evaluate((top) => window.scrollBy({ top, behavior: 'instant' }), PAST)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(start + PAST)

      await page.reload()
      const places = [start, start + PAST]
      await expect
        .poll(() => page.evaluate(() => window.scrollY), OFTEN)
        .toBeGreaterThanOrEqual(start)
      await arrived(page)
      const place = await page.evaluate(() => window.scrollY)
      expect(places).toContain(place)
      expect((await arrival(page, '#faq')).miss).toBeCloseTo(place - start, 0)
    })
  }

  test.describe('under reduced motion', () => {
    test.use({ reducedMotion: 'reduce' })

    test('puts the questions into their place at once', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 })
      await page.goto('/#faq')
      await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto')
      await expect.poll(async () => (await arrival(page, '#faq')).miss).toBeLessThanOrEqual(0.5)
    })
  })

  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false })

    test('shows the plans', async ({ page }) => {
      await openAt(page, 390)
      const pricing = page.locator('#pricing')
      await expect(pricing.locator('article')).toHaveCount(3)
      // The mark of the middle plan is drawn by the server, not by a script.
      await expect(pricing.locator('article').nth(1)).toContainText('Для вас')
      await expect(pricing.getByRole('link', { name: 'Начать бесплатно' })).toBeVisible()
      await expect(pricing.getByRole('status')).toHaveCount(0)
      await expect(pricing).not.toContainText('Загружаем')
    })
  })
})

test.describe('forced colours', () => {
  test.use({ forcedColors: 'active' })

  // A forced palette paints no author background, so a line drawn with one disappears; a border
  // stays and takes a colour of the palette.
  test('draws the lines of the menu button and of the question sign with borders', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const lines = await page.evaluate(() => {
      const line = (element: Element | null, pseudo?: string) => {
        if (!element) throw new Error('No sign on the page')
        const style = getComputedStyle(element, pseudo)
        return {
          width: style.borderTopWidth,
          style: style.borderTopStyle,
          length: pseudo ? parseFloat(style.width) : element.getBoundingClientRect().width,
        }
      }
      const sign = document.querySelector('#faq summary > span')
      return {
        menu: [...document.querySelectorAll('#top > header button[aria-controls] > span')].map(
          (element) => line(element),
        ),
        question: [line(sign, '::before'), line(sign, '::after')],
      }
    })
    expect(lines.menu).toHaveLength(2)
    for (const line of [...lines.menu, ...lines.question]) {
      expect(line.width).toBe('1px')
      expect(line.style).toBe('solid')
      expect(line.length).toBeGreaterThanOrEqual(16)
    }
  })
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('runs no animation, shows the heading and gives a result without a pause', async ({
    page,
  }) => {
    await openAt(page, 768)
    expect(await highlightedWordIsHit(page)).toBe(true)
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)

    // The pause of the first step is motion: under reduced motion the result is there at once,
    // and the undo can be pressed right away.
    const chip = studio(page).getByRole('button', { name: 'Проверить договор' })
    await hydrated(chip)
    const state = await chip.evaluate(async (node) => {
      ;(node as HTMLElement).click()
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      const studio = node.closest('div:has(> form)')
      return [...(studio?.querySelectorAll('li[data-state]') ?? [])].map((step) =>
        step.getAttribute('data-state'),
      )
    })
    expect(state).toEqual(['done', 'done', 'done'])
    await expect(studio(page).getByRole('button', { name: 'Отменить просьбу' })).toBeEnabled()
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
  })

  /** How many animations and transitions the document runs or holds ready. */
  const moving = (page: Page) => page.evaluate(() => document.getAnimations().length)

  test('declares no transition and no animation on any element or its parts', async ({ page }) => {
    await openAt(page, 1440)
    await plansIn(page)
    const declared = await page.evaluate(() => {
      const found: string[] = []
      for (const element of document.querySelectorAll('#top, #top *')) {
        for (const part of ['', '::before', '::after']) {
          const style = getComputedStyle(element, part)
          if (part && style.content === 'none') continue
          // The root of the page has no rule of motion at all: its property is the initial
          // `all` with a duration of zero, which moves nothing.
          const transition =
            style.transitionProperty !== 'none' &&
            style.transitionDuration.split(', ').some((duration) => parseFloat(duration) > 0)
          if (transition || style.animationName !== 'none') {
            found.push(`${element.localName}.${element.getAttribute('class') ?? ''}${part}`)
          }
        }
      }
      // What the universal selector does not reach has rules of its own.
      const answer = document.querySelector('#faq details')
      const content = answer ? getComputedStyle(answer, '::details-content') : null
      return { found, answer: content?.transitionProperty }
    })
    expect(declared.found).toEqual([])
    expect(declared.answer).toBe('none')
    // The headings below the window are in their places: the helper of the reveal did not start.
    for (const target of await revealTargets(page)) {
      expect(target.mark, target.name).toBeNull()
      expect(target.animations, target.name).toEqual([])
      expect(target.transform, target.name).toBe('none')
    }
  })

  test('changes every state of the page at once', async ({ page }) => {
    await openAt(page, 1440)
    await plansIn(page)
    expect(await moving(page)).toBe(0)

    // The way through the page: nothing rises into the window.
    const height = await page.evaluate(() => document.documentElement.scrollHeight)
    for (let top = 0; top < height; top += 600) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), top)
      expect(await moving(page)).toBe(0)
    }

    // The studio: every example, a request of one's own, the undo — each at once.
    await bringIntoWindow(page, studio(page))
    for (const name of CHIPS.slice(1)) {
      await studio(page).getByRole('button', { name }).click()
      await expect(studio(page).locator('li[data-state="done"]')).toHaveCount(3)
      expect(await moving(page), name).toBe(0)
    }
    await studio(page).getByRole('button', { name: 'Отменить просьбу' }).click()
    await expect(studio(page).getByText('Просьба отменена')).toBeVisible()
    expect(await moving(page)).toBe(0)
    await expect(studio(page).locator('form > span').first()).toHaveCSS('transform', 'none')

    // The possibilities: a tab brings its panel in place, without the rise of the stage.
    const power = page.locator('#power')
    await bringIntoWindow(page, power)
    for (const tab of await power.getByRole('tab').all()) {
      await tab.click()
      expect(await moving(page)).toBe(0)
      await expect(power.getByRole('tabpanel')).toHaveCSS('opacity', '1')
      await expect(power.getByRole('tabpanel')).toHaveCSS('transform', 'none')
    }
    await power.getByRole('tab', { name: 'Свой браузер' }).click()
    await power.getByRole('button', { name: 'Взять управление' }).click()
    await expect(power.getByRole('button', { name: 'Вернуть Радити' })).toBeVisible()
    expect(await moving(page)).toBe(0)

    // The plans: the card in the middle, with its mark, stands as still as the others.
    await bringIntoWindow(page, page.locator('#pricing'))
    expect(await moving(page)).toBe(0)

    // A question: open to its full height in the frame of the click.
    const question = page.locator('#faq details').first()
    await bringIntoWindow(page, question)
    const opened = await question.evaluate(async (node) => {
      const details = node as HTMLDetailsElement
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      const height = () => parseFloat(getComputedStyle(details, '::details-content').blockSize)
      details.querySelector('summary')?.click()
      await frame()
      const first = height()
      await frame()
      await frame()
      return { first, later: height(), moving: document.getAnimations().length }
    })
    expect(opened.first).toBeGreaterThan(40)
    expect(opened).toEqual({ first: opened.first, later: opened.first, moving: 0 })
  })

  test('opens and closes the mobile menu at once and marks the section without a transition', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const toggle = menuToggle(page)
    await hydrated(toggle)
    const step = () =>
      toggle.evaluate(async (node) => {
        const panel = document.getElementById('landing-navigation')
        if (!panel) throw new Error('No mobile menu')
        ;(node as HTMLElement).click()
        await new Promise<void>((done) => requestAnimationFrame(() => done()))
        const style = getComputedStyle(panel)
        return {
          display: style.display,
          opacity: style.opacity,
          transform: style.transform,
          moving: document.getAnimations().length,
        }
      })
    expect(await step()).toEqual({ display: 'flex', opacity: '1', transform: 'none', moving: 0 })
    expect((await step()).display).toBe('none')
    expect(await moving(page)).toBe(0)
  })

  test('draws the line of the current section without a transition', async ({ page }) => {
    await openAt(page, 1440)
    await hydrated(menuToggle(page))
    await plansIn(page)
    await bringIntoWindow(page, page.locator('#pricing'))
    const link = page.locator('#top > header nav a[aria-current="true"]').first()
    await expect(link).toHaveText('Тарифы')
    expect(
      await link.evaluate((node) => {
        const line = getComputedStyle(node, '::after')
        return { transform: line.transform, transition: line.transitionProperty }
      }),
    ).toEqual({ transform: 'matrix(1, 0, 0, 1, 0, 0)', transition: 'none' })
    expect(await moving(page)).toBe(0)
  })
})

// A target of the observer either rises into the window or is a scene, which is not moved and
// plays its own beats. The observer marks both alike; what plays is the business of CSS. The
// page has no scene now: every target is the heading group of a section.
const RISING = '[data-reveal]:not([data-reveal="scene"])'
const SCENES = '[data-reveal="scene"]'

/** The elements that rise into the window, in the order of the page, as a script sees them. */
async function revealTargets(page: Page) {
  const targets = await page.evaluate(
    (selector) =>
      [...document.querySelectorAll(selector)].map((element) => {
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return {
          name: element.id || (element.closest('section')?.id ?? ''),
          top: box.top,
          inWindow: box.bottom > 0 && box.top < window.innerHeight,
          // Where the observer says the target is: `waiting`, `playing` or no mark at all.
          mark: element.getAttribute('data-scene'),
          opacity: style.opacity,
          transform: style.transform,
          animations: element.getAnimations().map((animation) => {
            const effect = animation.effect as KeyframeEffect
            const { duration, fill, delay } = effect.getTiming()
            const keyframes = effect.getKeyframes()
            return {
              name:
                animation instanceof CSSAnimation ? animation.animationName : 'not a CSS animation',
              state: animation.playState,
              duration,
              delay,
              // CSS puts the curve of an animation on its keyframes.
              easing: keyframes[0]?.easing,
              fill,
              // What the keyframes change, besides the fields every keyframe has.
              properties: [
                ...new Set(
                  keyframes.flatMap((keyframe) =>
                    Object.keys(keyframe).filter(
                      (key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key),
                    ),
                  ),
                ),
              ],
            }
          }),
        }
      }),
    RISING,
  )
  return targets.map((target) => ({
    ...target,
    animations: target.animations.map((animation) => ({
      ...animation,
      name: plainName(animation.name),
    })),
  }))
}

/** Waits until the helper of the reveal has marked the targets below the window. */
function revealPrepared(page: Page): Promise<unknown> {
  return page.waitForFunction(
    () => document.querySelector<HTMLElement>('#faq [data-reveal]')?.dataset.scene,
  )
}

const PUT_DOWN = 'matrix(1, 0, 0, 1, 0, 24)'

test.describe('headings on the way into the window', () => {
  test('are the heading groups of seven sections, not the sections', async ({ page }) => {
    await page.goto('/')
    const named = (selector: string) =>
      page.evaluate(
        (targets) =>
          [...document.querySelectorAll(targets)].map((element) => {
            const section = element.closest('section')
            const name =
              section?.id ||
              section?.getAttribute('aria-labelledby') ||
              section?.getAttribute('aria-label')
            return `${name}:${element.localName}`
          }),
        selector,
      )
    // The scenes went with the dark strip and the three steps.
    expect(await named(SCENES)).toEqual([])
    expect(await named(RISING)).toEqual([
      'power:div',
      'examples:div',
      'how:div',
      'pricing:div',
      'lead:div',
      'faq:div',
    ])
    // The server marks them: nothing waits for a script to become a target, and no section is one.
    expect(await page.locator('section[data-reveal], main[data-reveal]').count()).toBe(0)
  })

  // The studio makes the first screen taller than these windows: no heading of a section is in
  // them from the start.
  for (const [width, height] of [
    [390, 900],
    [1440, 900],
    [1366, 640],
  ] as const) {
    test(`are put down only below the window, with a shift alone, at ${width}x${height}px`, async ({
      page,
    }) => {
      await openAt(page, width, height)
      await revealPrepared(page)
      const targets = await revealTargets(page)

      expect(targets).toHaveLength(6)
      expect(targets.filter((target) => target.inWindow).map((target) => target.name)).toEqual([])
      for (const target of targets) {
        // Never dimmed: the text keeps its contrast even if the observer never reports.
        expect(target.opacity, target.name).toBe('1')
        expect(target.animations, target.name).toEqual([])
        if (target.inWindow) {
          // On the screen at the start: as the server drew it.
          expect(target.mark, target.name).toBeNull()
          expect(target.transform, target.name).toBe('none')
        } else {
          // Held by a style of the mark, not by an animation: nothing runs while it waits.
          expect(target.mark, target.name).toBe('waiting')
          expect(target.transform, target.name).toBe(PUT_DOWN)
        }
      }
      // The first screen is as the server drew it: nothing in it is marked, and no script
      // animates anything on the page.
      const touched = await page.evaluate(() => ({
        marked: [...document.querySelectorAll('[data-scene]')].filter((element) => {
          const box = element.getBoundingClientRect()
          return box.bottom > 0 && box.top < window.innerHeight
        }).length,
        scripted: document
          .getAnimations()
          .filter(
            (animation) =>
              !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition),
          ).length,
      }))
      expect(touched).toEqual({ marked: 0, scripted: 0 })
      // The band of the control and the field of the lead stand still: only their copy is a target.
      for (const id of ['how', 'lead']) {
        const field = await page.locator(`#${id}`).evaluate((section) => ({
          transform: getComputedStyle(section).transform,
          animations: section.getAnimations().length,
        }))
        expect(field, id).toEqual({ transform: 'none', animations: 0 })
      }
    })
  }

  test('rise once, in 560ms, and leave nothing on the element', async ({ page }) => {
    await openAt(page, 1440)
    await revealPrepared(page)
    const heading = page.locator(`#examples ${RISING}`)
    const state = () =>
      heading.evaluate((element) => ({
        mark: element.getAttribute('data-scene'),
        states: element.getAnimations().map((animation) => animation.playState),
        transform: getComputedStyle(element).transform,
        opacity: getComputedStyle(element).opacity,
      }))
    const risen = async () =>
      (await revealTargets(page)).find((target) => target.name === 'examples')
    expect(await state()).toEqual({
      mark: 'waiting',
      states: [],
      transform: PUT_DOWN,
      opacity: '1',
    })

    await page.evaluate(() => {
      const top = document.querySelector('#examples')?.getBoundingClientRect().top ?? 0
      window.scrollTo({ top: top - 200, behavior: 'instant' })
    })
    // The rise is stopped on its first frame to be read: a running one would not wait for the
    // test. It starts where the heading waited, moved and not dimmed.
    const start = await heading.evaluate(async (element) => {
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      for (let frames = 0; frames < 120 && element.getAnimations().length === 0; frames++) {
        await frame()
      }
      const [animation] = element.getAnimations()
      if (!animation) throw new Error('The heading did not start to rise')
      const running = animation.playState
      animation.pause()
      animation.currentTime = 0
      const style = getComputedStyle(element)
      return { running, transform: style.transform, opacity: style.opacity }
    })
    expect(start).toEqual({ running: 'running', transform: PUT_DOWN, opacity: '1' })
    expect((await risen())?.animations).toEqual([
      {
        name: 'headingRise',
        state: 'paused',
        duration: 560,
        delay: 0,
        easing: EASE_OUT,
        fill: 'backwards',
        properties: ['transform'],
      },
    ])
    expect((await state()).mark).toBe('playing')
    await heading.evaluate((element) => element.getAnimations().forEach((rise) => rise.play()))
    await settled(page)
    const atRest = { mark: 'playing', states: [], transform: 'none', opacity: '1' }
    expect(await state()).toEqual(atRest)

    // Once: the way back and forth starts nothing.
    const place = await page.evaluate(() => window.scrollY)
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    expect(await state()).toEqual(atRest)
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), place)
    await settled(page)
    expect(await state()).toEqual(atRest)
  })

  test('take their places without a move when a jump carries the page past them', async ({
    page,
  }) => {
    await openAt(page, 1440)
    await plansIn(page)
    await revealPrepared(page)
    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    )
    await settled(page)
    const targets = await revealTargets(page)
    for (const target of targets) {
      expect(target.mark, target.name).not.toBe('waiting')
      expect(target.animations, target.name).toEqual([])
      expect(target.transform, target.name).toBe('none')
      expect(target.opacity, target.name).toBe('1')
    }
    // What the jump carried above the window has no mark: it never played.
    const passed = targets.filter((target) => !target.inWindow)
    expect(passed.length).toBeGreaterThan(0)
    for (const target of passed) expect(target.mark, target.name).toBeNull()
  })

  test('are not touched when the window shows them from the start', async ({ page }) => {
    // A window tall enough to hold the headings of the possibilities and of the examples.
    await openAt(page, 1440, 2400)
    await revealPrepared(page)
    const [first, second, ...rest] = await revealTargets(page)
    for (const [target, name] of [
      [first, 'power'],
      [second, 'examples'],
    ] as const) {
      expect(target, name).toMatchObject({
        name,
        inWindow: true,
        mark: null,
        opacity: '1',
        transform: 'none',
      })
      expect(target?.animations, name).toEqual([])
    }
    expect(rest.filter((target) => !target.inWindow).length).toBeGreaterThan(0)
    for (const target of rest.filter((target) => !target.inWindow)) {
      expect(target.mark, target.name).toBe('waiting')
      expect(target.transform, target.name).toBe(PUT_DOWN)
    }
  })

  for (const width of [390, 1440]) {
    test(`leave nothing waiting above the line when the page opens at an anchor, at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/#faq')
      await plansIn(page)
      // The browser jumps to the anchor before the fonts are in, so the helper of the reveal
      // may find the headings already passed and the last one on the screen: it marks only what
      // is still below. Its mark of the fonts tells that it has looked.
      await expect(page.locator('html')).toHaveAttribute('data-fonts', 'ready')
      let last = -1
      await expect
        .poll(
          async () => {
            const now = await page.evaluate(() => window.scrollY)
            const still = now === last && now > 0
            last = now
            return still
          },
          // Still is the same place a quarter of a second later; the steps do not grow.
          { intervals: [250] },
        )
        .toBe(true)
      await settled(page)
      // The line of the observer: 8% above the bottom of the window.
      const line = 900 * 0.92
      for (const target of await revealTargets(page)) {
        // Whether passed, on the screen or still below: never dimmed.
        expect(target.opacity, target.name).toBe('1')
        if (target.top < line - 1) {
          expect(target.mark, target.name).not.toBe('waiting')
          expect(target.transform, target.name).toBe('none')
          expect(target.animations, target.name).toEqual([])
        }
      }
    })
  }

  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false })

    test('stand in their places with their text', async ({ page }) => {
      await openAt(page, 1440)
      const targets = page.locator(RISING)
      await expect(targets).toHaveCount(6)
      for (const target of await targets.all()) {
        await expect(target).toHaveCSS('transform', 'none')
        await expect(target).toHaveCSS('opacity', '1')
        await expect(target).not.toBeEmpty()
      }
      await expect(page.locator('#faq-title')).toHaveText('Частые вопросы')
    })
  })
})

const EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'

const EASE_IN = 'cubic-bezier(0.5, 0, 0.75, 0)'

/** Brings an element under the header at once: the page scrolls smoothly, a test cannot wait for it. */
async function bringIntoWindow(page: Page, target: Locator): Promise<void> {
  await target.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY
    window.scrollTo({ top: top - 140, behavior: 'instant' })
  })
  await settled(page)
}

test.describe('questions in motion', () => {
  /** What the browser computed for the box that holds the answer of a question. */
  const content = (question: Locator) =>
    question.evaluate((details) => {
      const style = getComputedStyle(details, '::details-content')
      return {
        property: style.transitionProperty,
        duration: style.transitionDuration,
        curve: style.transitionTimingFunction,
        behavior: style.transitionBehavior,
        height: parseFloat(style.blockSize),
      }
    })

  /** Waits until the height of the answer stops changing: a script is not told of this transition. */
  const atRest = (question: Locator) =>
    question.evaluate(async (details) => {
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      const height = () => getComputedStyle(details, '::details-content').blockSize
      for (let still = 0, last = height(); still < 4;) {
        await frame()
        const now = height()
        still = now === last ? still + 1 : 0
        last = now
      }
    })

  test('opens an answer by its height without dimming it, and closes it faster', async ({
    page,
  }) => {
    await openAt(page, 1440)
    const first = page.locator('#faq details').first()
    const answer = first.locator('p')
    await bringIntoWindow(page, first)
    expect(await content(first)).toEqual({
      property: 'block-size, content-visibility',
      duration: '0.24s, 0.24s',
      // The second one is of `content-visibility`, which switches and has no curve to follow.
      curve: `${EASE_OUT}, ease`,
      behavior: 'normal, allow-discrete',
      height: 0,
    })

    // The first frames of the opening, read in the page: a round trip of the test is too slow.
    const opening = await first.evaluate(async (node) => {
      const details = node as HTMLDetailsElement
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      const next = details.nextElementSibling
      const before = next?.getBoundingClientRect().top ?? 0
      const style = getComputedStyle(details, '::details-content')
      details.querySelector('summary')?.click()
      await frame()
      await frame()
      const paragraph = details.querySelector('p')
      const opacity = paragraph ? getComputedStyle(paragraph).opacity : ''
      const answerMoves = paragraph?.getAnimations().length
      // The transition can take its start time a few frames later, as on the way back below.
      for (let frames = 0; frames < 10 && parseFloat(style.blockSize) === 0; frames++) await frame()
      return {
        open: details.open,
        moved: (next?.getBoundingClientRect().top ?? 0) - before,
        opacity,
        answerMoves,
        // Of the box that holds the answer, on its way open.
        height: parseFloat(style.blockSize),
      }
    })
    expect(opening.open).toBe(true)
    // The text is read from the first frame, and the height alone brings it in.
    expect(opening.opacity).toBe('1')
    expect(opening.answerMoves).toBe(0)
    await atRest(first)
    await expect(answer).toBeVisible()
    const open = await content(first)
    expect(open.height).toBeGreaterThan(40)
    expect(open).toMatchObject({ duration: '0.36s', curve: `${EASE_OUT}, ease` })
    // On its way: the box was neither closed nor fully open, and the questions below went down
    // with it, not ahead of it.
    expect(opening.height).toBeGreaterThan(0)
    expect(opening.height).toBeLessThan(open.height)
    expect(opening.moved).toBeGreaterThan(0)
    expect(opening.moved).toBeLessThan(open.height)

    const closing = await first.evaluate(async (node) => {
      const details = node as HTMLDetailsElement
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
      const style = getComputedStyle(details, '::details-content')
      const full = style.blockSize
      details.querySelector('summary')?.click()
      await frame()
      await frame()
      // A busy machine may give the transition its start time a few frames later.
      for (let frames = 0; frames < 10 && style.blockSize === full; frames++) await frame()
      return {
        open: details.open,
        height: parseFloat(style.blockSize),
        duration: style.transitionDuration,
        visible: details.querySelector('p')?.checkVisibility({ contentVisibilityAuto: true }),
      }
    })
    // Closed for a script at once; for the eye the answer leaves in the shorter time.
    expect(closing.open).toBe(false)
    expect(closing.duration).toBe('0.24s, 0.24s')
    expect(closing.height).toBeGreaterThan(0)
    expect(closing.height).toBeLessThan(open.height)
    await atRest(first)
    expect((await content(first)).height).toBe(0)
    await expect(answer).toBeHidden()
  })

  test('opens the question in which a search of the browser finds its words', async ({ page }) => {
    await openAt(page, 1440)
    const third = page.locator('#faq details').nth(2)
    const words = ((await third.locator('p').textContent()) ?? '').split(/\s+/).slice(0, 4)
    expect(words).toHaveLength(4)
    // A link to a text on the page opens a closed answer as the search of the browser does.
    await page.goto('about:blank')
    // The browser opens the answer before React takes the page over, and the server drew it
    // closed. In development React reports such a difference to the console; a production
    // build says nothing, so there this check holds by itself.
    const complaints: string[] = []
    page.on('console', (message) => {
      if (/hydrat/i.test(message.text())) complaints.push(message.text())
    })
    await page.goto(`/#:~:text=${encodeURIComponent(words.join(' '))}`)
    await expect(third).toHaveAttribute('open', '')
    await expect(third.locator('p')).toBeVisible()
    await hydrated(third.locator('summary'))
    expect(complaints).toEqual([])
    expect(
      await page
        .locator('#faq details')
        .evaluateAll((all) => all.filter((details) => (details as HTMLDetailsElement).open).length),
    ).toBe(1)
  })
})

test.describe('mobile menu in motion', () => {
  test('comes down with a fade, leaves faster and takes no focus on its way out', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const toggle = menuToggle(page)
    const menu = page.locator('#landing-navigation')
    await hydrated(toggle)
    await settled(page)
    await expect(menu).toBeHidden()
    // The place of the panel is its own in both states: closing does not drop it into the header.
    const placed = () =>
      menu.evaluate((node) => {
        const style = getComputedStyle(node)
        return { position: style.position, left: style.left, shadow: style.boxShadow }
      })
    const place = await placed()
    expect(place.position).toBe('absolute')
    expect(place.shadow).not.toBe('none')

    const stepOf = (button: Locator) =>
      button.evaluate(async (node) => {
        const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
        const panel = document.getElementById('landing-navigation')
        if (!panel) throw new Error('No mobile menu')
        ;(node as HTMLElement).click()
        await frame()
        await frame()
        const style = getComputedStyle(panel)
        const links = [...panel.querySelectorAll('a')]
        const middle = links[1]?.getBoundingClientRect()
        if (!middle) throw new Error('The mobile menu has no links')
        return {
          display: style.display,
          // Whether a press on a link of the panel reaches the panel now.
          pressable: panel.contains(
            document.elementFromPoint(
              middle.left + middle.width / 2,
              middle.top + middle.height / 2,
            ),
          ),
          hidden: panel.hidden,
          inert: panel.inert,
          // Whether a link of the panel can take the focus now.
          reachable: links.some((link) => {
            link.focus()
            return document.activeElement === link
          }),
          transitions: panel
            .getAnimations()
            .filter((animation) => animation instanceof CSSTransition)
            .map((animation) => {
              const effect = animation.effect as KeyframeEffect
              const [from] = effect.getKeyframes()
              const { duration, easing } = effect.getTiming()
              return {
                property: animation.transitionProperty,
                duration,
                easing,
                from: String(from?.[animation.transitionProperty] ?? ''),
              }
            })
            .sort((a, b) => a.property.localeCompare(b.property)),
        }
      })

    const opening = await stepOf(toggle)
    expect(opening).toMatchObject({
      display: 'flex',
      pressable: true,
      hidden: false,
      inert: false,
      reachable: true,
    })
    expect(opening.transitions).toEqual([
      { property: 'opacity', duration: 240, easing: EASE_OUT, from: '0' },
      { property: 'transform', duration: 240, easing: EASE_OUT, from: 'translateY(-8px)' },
    ])
    await settled(page)
    await expect(menu).toHaveCSS('opacity', '1')
    await expect(menu).toHaveCSS('transform', 'none')
    expect(await placed()).toEqual(place)
    // The cross of the button is drawn from the state it tells.
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      await toggle.evaluate((node) =>
        [...node.querySelectorAll('span')].map((line) => getComputedStyle(line).transform),
      ),
    ).not.toContain('none')

    await toggle.focus()
    const closing = await stepOf(toggle)
    // Still shown while it fades out, where it stood, and already out of reach: `inert` takes
    // away the focus and the presses alike.
    expect(closing).toMatchObject({
      display: 'flex',
      pressable: false,
      hidden: true,
      inert: true,
      reachable: false,
    })
    expect(
      closing.transitions.map(({ property, duration, easing }) => [property, duration, easing]),
    ).toEqual([
      // `display` switches at the end of the leaving and follows no curve.
      ['display', 160, 'ease'],
      ['opacity', 160, EASE_IN],
      ['transform', 160, EASE_IN],
    ])
    expect(await placed()).toEqual(place)
    // The next stop of the keyboard is on the page, not in the leaving panel.
    await toggle.focus()
    await page.keyboard.press('Tab')
    expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(false)
    await expect(menu).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})

test.describe('current section of the navigation', () => {
  const marked = (page: Page) =>
    page
      .locator('#top > header a[aria-current]')
      .evaluateAll((links) =>
        links.map(
          (link) => `${link.closest('nav')?.getAttribute('aria-label')}: ${link.textContent}`,
        ),
      )

  test('draws the line under the section being read and under none between them', async ({
    page,
  }) => {
    await openAt(page, 1440)
    await hydrated(menuToggle(page))
    await plansIn(page)
    expect(await marked(page)).toEqual([])

    const line = (label: string) =>
      page
        .getByRole('navigation', { name: 'Основная навигация' })
        .getByRole('link', { name: label })
        .evaluate((link) => {
          const style = getComputedStyle(link, '::after')
          return {
            transform: style.transform,
            transition: `${style.transitionProperty} ${style.transitionDuration} ${style.transitionTimingFunction}`,
          }
        })
    await bringIntoWindow(page, page.locator('#pricing'))
    await expect
      .poll(() => marked(page))
      .toEqual(['Основная навигация: Тарифы', 'Мобильная навигация: Тарифы'])
    await settled(page)
    expect(await line('Тарифы')).toEqual({
      transform: 'matrix(1, 0, 0, 1, 0, 0)',
      transition: `transform 0.24s ${EASE_OUT}`,
    })
    expect((await line('Вопросы')).transform).toBe('matrix(0, 0, 0, 1, 0, 0)')

    // The lead is not a section of the navigation: no link is marked there.
    await bringIntoWindow(page, page.locator('#lead'))
    await expect.poll(() => marked(page)).toEqual([])
    await settled(page)
    expect((await line('Тарифы')).transform).toBe('matrix(0, 0, 0, 1, 0, 0)')

    await bringIntoWindow(page, page.locator('#faq'))
    await expect
      .poll(() => marked(page))
      .toEqual(['Основная навигация: Вопросы', 'Мобильная навигация: Вопросы'])
  })

  test('marks it in the mobile menu with a line and the colour of an accent text', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const toggle = menuToggle(page)
    await hydrated(toggle)
    await plansIn(page)
    await bringIntoWindow(page, page.locator('#power'))
    await expect.poll(() => marked(page)).toContain('Мобильная навигация: Возможности')
    // A press of the pointer, not `click()` of the runner: that one first scrolls its target
    // «into view», and for a control of the sticky header the browser scrolls the page.
    const button = await toggle.boundingBox()
    if (!button) throw new Error('The header has no menu button')
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
    const menu = page.getByRole('navigation', { name: 'Мобильная навигация' })
    await expect(menu).toBeVisible()
    await settled(page)
    const links = await menu.getByRole('link').evaluateAll((all) =>
      all.map((link) => {
        const mark = getComputedStyle(link, '::before')
        return {
          label: link.textContent,
          color: getComputedStyle(link).color,
          mark:
            mark.content === 'none'
              ? null
              : `${mark.borderLeftWidth} ${mark.borderLeftStyle} ${mark.borderLeftColor} ${mark.height}`,
        }
      }),
    )
    // Not the colour alone: the current link has a line at its left.
    // The five sections, the main action in its short form and the phone of the service.
    expect(links.map((link) => link.label)).toEqual([...NAVIGATION, 'Начать', PHONE.text])
    expect(links[0]).toEqual({
      label: 'Возможности',
      color: ACCENT_TEXT,
      mark: `2px solid ${ACCENT_TEXT} 20px`,
    })
    for (const link of links.slice(1)) {
      expect(link.color, link.label ?? '').toBe(INK)
      expect(link.mark, link.label ?? '').toBeNull()
    }
    expect(contrast(ACCENT_TEXT, PAGE)).toBeGreaterThanOrEqual(4.5)
  })
})

test.describe('studio of the first screen', () => {
  const chips = (page: Page) =>
    studio(page).getByRole('group', { name: 'Примеры просьб' }).getByRole('button')
  const request = (page: Page) => studio(page).getByRole('textbox', { name: 'Напишите просьбу' })
  const result = (page: Page) => studio(page).locator('[aria-live="polite"]')
  const steps = (page: Page) => studio(page).getByRole('list').first().getByRole('listitem')

  test('shows the first example done, with its request in the line', async ({ page }) => {
    await page.goto('/')
    await expect(chips(page)).toHaveText(CHIPS)
    await expect(chips(page).first()).toHaveAttribute('aria-pressed', 'true')
    await expect(chips(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1)
    await expect(request(page)).toHaveValue(
      'Найди трёх поставщиков кофейного зерна и сравни цены за килограмм',
    )
    await expect(steps(page)).toHaveCount(3)
    for (const step of await steps(page).all())
      await expect(step).toHaveAttribute('data-state', 'done')
    await expect(result(page)).toContainText('Таблица по трём поставщикам')
    await expect(studio(page).getByRole('button', { name: 'Отменить просьбу' })).toBeEnabled()
  })

  test('changes the result when another example is chosen, after a pause of the first step', async ({
    page,
  }) => {
    await page.goto('/')
    const letter = chips(page).filter({ hasText: 'Написать письмо' })
    await hydrated(letter)
    await letter.click()
    await expect(letter).toHaveAttribute('aria-pressed', 'true')
    await expect(chips(page).first()).toHaveAttribute('aria-pressed', 'false')
    await expect(request(page)).toHaveValue(
      'Напиши поставщику вежливо: переносим поставку на пятницу',
    )
    // The first step is at work for a moment, then every step is done and the result is there.
    await expect(steps(page).first()).toHaveAttribute('data-state', 'now')
    await expect(studio(page).getByRole('button', { name: 'Отменить просьбу' })).toBeDisabled()
    await expect(steps(page).last()).toHaveAttribute('data-state', 'done')
    await expect(result(page)).toContainText('Готовое письмо — можно отправлять')
  })

  test('takes a request of the visitor for the closest example, or answers in general words', async ({
    page,
  }) => {
    await page.goto('/')
    const line = request(page)
    await hydrated(line)
    await line.fill('Сделай прайс для сайта')
    await studio(page).getByRole('button', { name: 'Показать' }).click()
    // No chip is chosen for a request of one's own; the card repeats it.
    await expect(chips(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(0)
    await expect(result(page)).toContainText('Страница готова по ссылке')
    await expect(result(page)).toContainText('«Сделай прайс для сайта»')

    // Enter in the line does the same; words of no example get a general result.
    await line.fill('Придумай название для нового десерта')
    await line.press('Enter')
    await expect(result(page)).toContainText('Результат по вашей просьбе')
    await expect(result(page)).toContainText('«Придумай название для нового десерта»')

    // The words of an example are that example, with its chip.
    await line.fill('Прочитай договор аренды и выпиши главные сроки и штрафы')
    await line.press('Enter')
    await expect(chips(page).filter({ hasText: 'Проверить договор' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(result(page)).toContainText('Три главных пункта договора')
  })

  test('undoes the request and gives the result back', async ({ page }) => {
    await page.goto('/')
    const undo = studio(page).getByRole('button', { name: 'Отменить просьбу' })
    await hydrated(undo)
    await undo.click()
    await expect(result(page)).toContainText('Просьба отменена')
    await expect(studio(page)).toContainText('Отменено. Всё как было.')
    await studio(page).getByRole('button', { name: 'Вернуть результат' }).click()
    await expect(result(page)).toContainText('Таблица по трём поставщикам')
    await expect(studio(page)).toContainText('Каждый шаг на виду. Просьбу можно отменить.')
  })

  // The card of the work in one column on a phone: the longest result inside the window.
  for (const width of [320, 390]) {
    test(`keeps the line, the chips and the card inside the page at ${width}px`, async ({
      page,
    }) => {
      await openAt(page, width)
      await hydrated(chips(page).first())
      for (const name of CHIPS) {
        await chips(page).filter({ hasText: name }).click()
        await expect(steps(page).last()).toHaveAttribute('data-state', 'done')
        await settled(page)
        expect(await partsOutsideTheWindow(studio(page)), name).toEqual([])
      }
      // A long request of one's own wraps inside the card.
      await request(page).fill('Пожалуйста, '.repeat(16).trim())
      await request(page).press('Enter')
      await expect(steps(page).last()).toHaveAttribute('data-state', 'done')
      expect(await partsOutsideTheWindow(studio(page)), 'own request').toEqual([])
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0)
    })
  }
})

test.describe('form of a lead', () => {
  const ERRORS = {
    name: 'Напишите, как к вам обращаться',
    contact: 'Нужен номер телефона или ник в Telegram',
    consent: 'Без согласия мы не сможем ответить',
  }

  type Sent = { method: string; type: string | undefined; body: unknown }

  /** Answers the request of the form instead of the server and keeps what the form sent. */
  async function answerLeads(
    page: Page,
    answer: { status?: number; json?: unknown; body?: string } = {},
  ): Promise<Sent[]> {
    const sent: Sent[] = []
    await page.unroute('**/api/leads')
    await page.route('**/api/leads', async (route) => {
      const request = route.request()
      sent.push({
        method: request.method(),
        type: request.headers()['content-type'],
        body: request.postDataJSON() as unknown,
      })
      await (answer.body === undefined
        ? route.fulfill({ status: answer.status ?? 200, json: answer.json ?? { ok: true } })
        : route.fulfill({ status: answer.status ?? 200, body: answer.body }))
    })
    return sent
  }

  test('asks for two fields and a consent, and offers to call instead', async ({ page }) => {
    await page.goto('/')
    const lead = page.locator('#lead')
    const form = lead.locator('form')
    await hydrated(form.getByLabel('Имя', { exact: true }))
    // Two fields (the owner, 13.11.2026; the name instead of the site since 29.11.2026): the mail
    // and the task are asked later.
    const fields = form.getByRole('textbox')
    await expect(fields).toHaveCount(2)
    await expect(form.getByLabel('Имя', { exact: true })).toHaveAttribute('name', 'name')
    await expect(form.getByLabel('Телефон или Telegram')).toHaveAttribute('name', 'phone')
    for (const field of await fields.all()) {
      await expect(field).toHaveAttribute('required', '')
      await expect(field).toHaveValue('')
    }
    await expect(
      form.locator('[name="site"], [name="email"], [name="task"], textarea'),
    ).toHaveCount(0)
    await expect(form.getByText('Оба поля обязательны')).toBeVisible()
    await expect(form.getByRole('checkbox')).not.toBeChecked()
    await expect(form.getByRole('link', { name: 'обработку персональных данных' })).toHaveAttribute(
      'href',
      '/terms/consent',
    )

    // The trap for robots: hidden from people, from a screen reader and from the keyboard.
    const trap = form.locator('input[name="raditi_check"]')
    await expect(trap).toHaveCount(1)
    await expect(trap).toHaveAttribute('tabindex', '-1')
    expect(await trap.evaluate((node) => node.closest('[aria-hidden="true"]') !== null)).toBe(true)
    await form.getByLabel('Имя', { exact: true }).focus()
    const stops: string[] = []
    for (let press = 0; press < 5; press++) {
      await page.keyboard.press('Tab')
      stops.push(
        await page.evaluate(() => {
          const active = document.activeElement
          const text = active?.getAttribute('name') ?? active?.textContent ?? ''
          // The page binds short words with non-breaking spaces.
          return text.replaceAll('\u00a0', ' ').trim()
        }),
      )
    }
    expect(stops).toEqual([
      'phone',
      'consent',
      'обработку персональных данных',
      'Отправить заявку',
      // The form is over: the next stop is the first question.
      QUESTIONS[0],
    ])

    // Beside the form: the phone of the service for whoever would rather call.
    const call = lead.getByRole('link', { name: PHONE.text })
    await expect(call).toHaveAttribute('href', PHONE.href)
    await expect(lead.getByText(`Или позвоните: ${PHONE.text}`)).toBeVisible()
  })

  test('says under each field what is wrong and sends nothing', async ({ page }) => {
    await page.goto('/')
    const sent = await answerLeads(page)
    const form = page.locator('#lead form')
    const name = form.getByLabel('Имя', { exact: true })
    const contact = form.getByLabel('Телефон или Telegram')
    const consent = form.getByRole('checkbox')
    const send = form.getByRole('button', { name: 'Отправить заявку' })
    await hydrated(name)
    await send.click()

    for (const text of Object.values(ERRORS)) await expect(form.getByText(text)).toBeVisible()
    // Each message is tied to its field, and the focus goes to the first field to correct.
    for (const [field, text] of [
      [name, ERRORS.name],
      [contact, ERRORS.contact],
      [consent, ERRORS.consent],
    ] as const) {
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toHaveAccessibleDescription(text)
    }
    await expect(name).toBeFocused()

    // After the first try a field says at once when it is right again.
    await name.fill('Анна')
    await expect(form.getByText(ERRORS.name)).toHaveCount(0)
    await expect(name).not.toHaveAttribute('aria-invalid')
    // A phone number or a Telegram name with its sign: a bare word is neither.
    for (const wrong of ['12345', 'kofeinya_owner', 'mail@kofeinya.ru']) {
      await contact.fill(wrong)
      await expect(form.getByText(ERRORS.contact), wrong).toBeVisible()
    }
    await send.click()
    await expect(contact).toBeFocused()
    for (const right of ['8 (900) 000-00-00', '@kofeinya_owner', 'https://t.me/kofeinya_owner']) {
      await contact.fill(right)
      await expect(form.getByText(ERRORS.contact), right).toHaveCount(0)
    }
    await send.click()
    await expect(form.getByText(ERRORS.consent)).toBeVisible()
    await expect(consent).toBeFocused()
    expect(sent).toEqual([])
  })

  for (const [kind, contact] of [
    ['a phone number', '+7 900 000-00-00'],
    ['a Telegram name', '@kofeinya_owner'],
    ['a Telegram link', 't.me/kofeinya_owner'],
  ] as const) {
    test(`sends the name with ${kind} and says the lead is in`, async ({ page }) => {
      await page.goto('/')
      const sent = await answerLeads(page)
      const lead = page.locator('#lead')
      await fillLead(page, { name: 'Анна', contact })
      await lead.getByRole('button', { name: 'Отправить заявку' }).click()

      const done = lead.getByRole('status')
      await expect(done).toBeVisible()
      // One request, as the visitor typed it; the trap went empty.
      expect(sent).toEqual([
        {
          method: 'POST',
          type: 'application/json',
          body: { name: 'Анна', phone: contact, consent: true, check: '' },
        },
      ])
      // The card greets by no name: the same words for everyone.
      const heading = done.getByRole('heading', { level: 3 })
      await expect(heading).toHaveText('Заявка у нас.')
      await expect(heading).toBeFocused()
      await expect(done).toContainText('Свяжемся с вами и поможем начать.')
      await expect(done).toContainText('50 кредитов придут, как только вы зарегистрируетесь.')
      await expect(lead.locator('form')).toHaveCount(0)

      // Another lead starts from an empty form.
      await done.getByRole('button', { name: 'Отправить ещё одну' }).click()
      const form = lead.locator('form')
      await expect(form.getByLabel('Имя', { exact: true })).toHaveValue('')
      await expect(form.getByLabel('Телефон или Telegram')).toHaveValue('')
      await expect(form.getByRole('checkbox')).not.toBeChecked()
      await expect(form.locator('[aria-invalid]')).toHaveCount(0)
      expect(sent).toHaveLength(1)
    })
  }

  test('shows the refusal of the server and keeps what was typed', async ({ page }) => {
    await page.goto('/')
    const lead = page.locator('#lead')
    const form = lead.locator('form')
    const send = form.getByRole('button', { name: 'Отправить заявку' })
    const typed = async () => {
      await expect(form.getByLabel('Имя', { exact: true })).toHaveValue('Анна')
      await expect(form.getByLabel('Телефон или Telegram')).toHaveValue('+7 900 000-00-00')
      await expect(form.getByRole('checkbox')).toBeChecked()
      await expect(send).toBeEnabled()
      await expect(lead.getByRole('status')).toHaveCount(0)
    }
    await fillLead(page, { name: 'Анна', contact: '+7 900 000-00-00' })

    // The words of the server, when it has them.
    let sent = await answerLeads(page, {
      status: 429,
      json: { message: 'Слишком много заявок. Попробуйте через час.' },
    })
    await send.click()
    await expect(form.getByRole('alert')).toHaveText('Слишком много заявок. Попробуйте через час.')
    expect(sent).toHaveLength(1)
    await typed()

    // A field the server did not take: its message stands under the field.
    sent = await answerLeads(page, {
      status: 400,
      json: { message: 'Проверьте поля формы.', fields: { phone: ERRORS.contact } },
    })
    await send.click()
    await expect(form.getByRole('alert')).toHaveText('Проверьте поля формы.')
    await expect(form.getByLabel('Телефон или Telegram')).toHaveAccessibleDescription(
      ERRORS.contact,
    )
    expect(sent).toHaveLength(1)

    // No words from the server: the form says its own.
    sent = await answerLeads(page, { status: 500, body: 'Internal Server Error' })
    await send.click()
    await expect(form.getByRole('alert')).toHaveText(
      'Не удалось отправить заявку. Попробуйте ещё раз.',
    )
    expect(sent).toHaveLength(1)
    await typed()

    // No connection at all.
    await page.unroute('**/api/leads')
    await page.route('**/api/leads', (route) => route.abort('internetdisconnected'))
    await send.click()
    await expect(form.getByRole('alert')).toHaveText(
      'Не удалось отправить заявку: нет связи. Проверьте интернет и попробуйте ещё раз.',
    )
    await typed()

    // And the next try goes through.
    sent = await answerLeads(page)
    await send.click()
    await expect(lead.getByRole('status')).toBeVisible()
    expect(sent).toHaveLength(1)
  })

  test('keeps the fields and the action inside the page, large enough for a finger', async ({
    page,
  }) => {
    await openAt(page, 320)
    await hydrated(page.locator('#lead form').getByLabel('Имя', { exact: true }))
    // With the messages shown: the tallest state of the form.
    await page.locator('#lead form').getByRole('button', { name: 'Отправить заявку' }).click()
    await atWidths(page, [320, 390, 768, 1024, 1440], async (width, soft) => {
      const parts = await page.locator('#lead').evaluate((section) => {
        const controls = [
          ...section.querySelectorAll('form input:not([name="raditi_check"]), form button'),
        ]
        return controls.map((control) => {
          const { left, right, height } = control.getBoundingClientRect()
          return {
            name: control.getAttribute('name') ?? control.textContent?.trim() ?? '',
            checkbox: control.getAttribute('type') === 'checkbox',
            left,
            right,
            height,
          }
        })
      })
      soft(parts).toHaveLength(4)
      for (const part of parts) {
        soft(part.left, part.name).toBeGreaterThanOrEqual(0)
        soft(part.right, part.name).toBeLessThanOrEqual(width)
        if (!part.checkbox) soft(part.height, part.name).toBeGreaterThanOrEqual(44)
      }
      soft(await textOutsideTheWindow(page)).toEqual([])
    })
  })
})

test.describe('phone of the service', () => {
  test('stands in the mobile menu with the main action, each a way out of the menu', async ({
    page,
  }) => {
    await openAt(page, 390, 844)
    const toggle = menuToggle(page)
    await hydrated(toggle)
    // In the row of a phone there is no room for the number: it is in the menu.
    await expect(page.locator('#top > header > div:first-child a[href^="tel:"]')).toBeHidden()
    await toggle.click()
    const menu = page.getByRole('navigation', { name: 'Мобильная навигация' })
    await expect(menu).toBeVisible()
    await settled(page)
    const phone = menu.getByRole('link', { name: PHONE.text })
    await expect(phone).toHaveAttribute('href', PHONE.href)
    const action = menu.getByRole('link', { name: 'Начать' })
    await expect(action).toHaveAttribute('href', '#lead')
    for (const link of [phone, action]) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    }
    // The number is the last line of the menu.
    await expect(menu.getByRole('link').last()).toHaveText(PHONE.text)

    await action.click()
    await expect(menu).toBeHidden()
    await expect(page).toHaveURL(/#lead$/)
  })
})

test.describe('for the search engines', () => {
  test('names the address of the page and describes it for a shared link', async ({
    page,
    baseURL,
  }) => {
    await page.goto('/')
    const home = new URL('/', baseURL).href
    const canonical = page.locator('link[rel="canonical"]')
    await expect(canonical).toHaveCount(1)
    expect(new URL((await canonical.getAttribute('href')) ?? '').href).toBe(home)
    const og = async (property: string) => {
      const tag = page.locator(`meta[property="og:${property}"]`)
      await expect(tag, property).toHaveCount(1)
      return tag.getAttribute('content')
    }
    expect(await og('title')).toBe(await page.title())
    expect(await og('description')).toBe(
      await page.locator('meta[name="description"]').getAttribute('content'),
    )
    expect(new URL((await og('url')) ?? '').href).toBe(home)
    expect(await og('type')).toBe('website')
    expect(await og('locale')).toBe('ru_RU')
    expect(await og('site_name')).toBe('Радити')
  })

  test('tells the service, its plans and its five questions in the words of schema.org', async ({
    page,
    baseURL,
  }) => {
    await page.goto('/')
    const scripts = page.locator('script[type="application/ld+json"]')
    await expect(scripts).toHaveCount(1)
    type Node = Record<string, unknown> & { '@type'?: string }
    const schema = JSON.parse((await scripts.textContent()) ?? '') as {
      '@context'?: string
      '@graph'?: Node[]
    }
    expect(schema['@context']).toBe('https://schema.org')
    const graph = schema['@graph'] ?? []
    expect(graph.map((node) => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
      'FAQPage',
    ])
    const node = (type: string) => graph.find((item) => item['@type'] === type) ?? {}
    const home = new URL('/', baseURL).href

    expect(node('Organization')).toMatchObject({
      name: 'Радити',
      url: home,
      telephone: '+79190483683',
    })
    expect(node('WebSite')).toMatchObject({ name: 'Радити', url: home, inLanguage: 'ru' })
    // The plans of the page, by their names and prices in rubles.
    const plans = await page.locator('#pricing article').evaluateAll((articles) =>
      articles.map((article) => ({
        name: article.querySelector('h3')?.textContent ?? '',
        price: (article.querySelector('p > strong')?.textContent ?? '').replace(/\D/g, ''),
      })),
    )
    expect(plans).toHaveLength(3)
    const service = node('SoftwareApplication')
    expect(service).toMatchObject({
      name: 'Радити',
      url: home,
      description: await page.locator('meta[name="description"]').getAttribute('content'),
    })
    const offers = service.offers as { name: string; price: unknown; priceCurrency: string }[]
    expect(
      offers.map((offer) => ({
        name: offer.name,
        price: String(Number(offer.price)),
        currency: offer.priceCurrency,
      })),
    ).toEqual(
      plans.map((plan) => ({ name: `Тариф «${plan.name}»`, price: plan.price, currency: 'RUB' })),
    )

    // The questions of the page with their answers, word for word.
    const shown = await page.locator('#faq details').evaluateAll((all) =>
      all.map((details) => ({
        '@type': 'Question',
        // The page binds short words with non-breaking spaces; the markup has plain ones.
        name: (details.querySelector('summary')?.textContent ?? '').replaceAll('\u00a0', ' '),
        acceptedAnswer: {
          '@type': 'Answer',
          text: (details.querySelector('p')?.textContent ?? '').replaceAll('\u00a0', ' '),
        },
      })),
    )
    expect(shown.map((question) => question.name)).toEqual(QUESTIONS)
    expect(node('FAQPage').mainEntity).toEqual(shown)
  })

  test('opens the landing and the documents to a robot and closes the cabinet', async ({
    request,
    baseURL,
  }) => {
    const answer = await request.get('/robots.txt')
    expect(answer.status()).toBe(200)
    expect(answer.headers()['content-type']).toContain('text/plain')
    const rules = (await answer.text()).split('\n').map((line) => line.trim())
    expect(rules).toContain('User-Agent: *')
    expect(rules).toContain('Allow: /')
    for (const closed of ['/api/', '/chats', '/projects', '/settings', '/sign-in', '/sign-up']) {
      expect(rules, closed).toContain(`Disallow: ${closed}`)
    }
    // Neither the landing nor a document is closed.
    for (const rule of rules.filter((line) => line.startsWith('Disallow:'))) {
      expect(rule).not.toBe('Disallow: /')
      expect(rule).not.toContain('/terms')
    }
    expect(rules).toContain(`Sitemap: ${new URL('/sitemap.xml', baseURL).href}`)
  })

  test('lists the landing and every document of the footer in the map of the site', async ({
    page,
    request,
    baseURL,
  }) => {
    const answer = await request.get('/sitemap.xml')
    expect(answer.status()).toBe(200)
    expect(answer.headers()['content-type']).toContain('xml')
    const map = await answer.text()
    const listed = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
    expect(listed[0]).toBe(new URL('/', baseURL).href)

    await page.goto('/')
    const documents = await page
      .getByRole('navigation', { name: 'Документы' })
      .locator('a[href^="/terms/"]')
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
    expect(documents.length).toBeGreaterThanOrEqual(5)
    expect(listed.slice(1).sort()).toEqual([...documents].sort())
    // Nothing of the cabinet or of the sign-in is offered to a search.
    for (const address of listed) expect(address).not.toMatch(/sign-|chats|projects|settings|api/)
  })
})
