import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

import { hydrated, openAt, studio } from './landing-page.ts'

async function plansIn(page: Page): Promise<void> {
  const plans = page.locator('#pricing article')
  await expect(plans).toHaveCount(3)
  await hydrated(plans.first())
}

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

test.describe('landing functional flows', () => {
  test('renders key sections without horizontal overflow on mobile and desktop', async ({
    page,
  }) => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await openAt(page, width)
      await plansIn(page)
      await expect(page.locator('#hero-title')).toBeVisible()
      await expect(page.locator('#pricing article')).toHaveCount(3)
      await expect(page.locator('#lead form')).toBeVisible()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1)
    }
  })

  test('opens the supplier comparison from the first notification', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openAt(page, 390)
    await hydrated(studio(page).getByRole('textbox'))
    await page.getByRole('link', { name: 'Посмотреть расчёт' }).click()
    await expect(studio(page).getByRole('button', { name: 'Сравнить цены' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(studio(page)).toContainText('13 900 ₽')
    await expect(studio(page).locator('h2')).toBeInViewport()
  })

  test('rotates the hero notification without a play button or a click', async ({ page }) => {
    await openAt(page, 1440)
    const card = page.locator('figcaption')
    await expect(page.getByRole('button', { name: /анимацию/ })).toHaveCount(0)
    await expect(card).toContainText('Посмотреть расчёт')
    await expect(card).toContainText('Прочитать пост', { timeout: 10000 })
  })

  test('loads live plans from database with featured middle card and single CTA', async ({
    page,
  }) => {
    await page.goto('/')
    const pricing = page.locator('#pricing')
    const plans = pricing.locator('article')
    await expect(plans).toHaveCount(3)
    await expect(plans.nth(1)).toContainText('Для вас')
    await expect(pricing.getByRole('link', { name: 'Начать бесплатно' })).toHaveAttribute(
      'href',
      '#lead',
    )
  })

  test('supports interactive studio prompt, tabs, and FAQ disclosure', async ({ page }) => {
    await openAt(page, 1440)
    const line = studio(page).getByRole('textbox', { name: 'Напишите просьбу' })
    await hydrated(line)
    await line.fill('Сделай страницу с меню')
    await line.press('Enter')
    await expect(studio(page).getByText('«Сделай страницу с меню»')).toBeVisible()
    await studio(page).getByRole('button', { name: 'Отменить просьбу' }).click()
    await expect(studio(page).getByText('Просьба отменена')).toBeVisible()

    await page
      .locator('#autopilot')
      .getByRole('tab', { name: /ВКонтакте/ })
      .click()
    const answer = page.locator('#faq details').first()
    await expect(answer.locator('p')).toBeVisible()
    await answer.locator('summary').click()
    await expect(answer.locator('p')).toBeHidden()
  })

  test('validates and submits the lead form with honeypot hidden', async ({ page }) => {
    await page.goto('/')
    const sent: unknown[] = []
    await page.route('**/api/leads', async (route) => {
      sent.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, json: { ok: true } })
    })

    const lead = page.locator('#lead')
    const form = lead.locator('form')
    const name = form.getByLabel('Имя', { exact: true })
    await hydrated(name)
    await expect(form.locator('input[name="raditi_check"]')).toHaveAttribute('tabindex', '-1')

    await form.getByRole('button', { name: 'Отправить заявку' }).click()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(sent).toEqual([])

    await fillLead(page, { name: 'Анна', contact: '@kofeinya_owner' })
    await form.getByRole('button', { name: 'Отправить заявку' }).click()
    await expect(lead.getByRole('status')).toBeVisible()
    expect(sent).toEqual([{ name: 'Анна', phone: '@kofeinya_owner', consent: true, check: '' }])
  })
})

test.describe('accessibility rules', () => {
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
    test(`passes WCAG axe checks at ${width}px`, async ({ page }) => {
      await openAt(page, width)
      await plansIn(page)
      expect(await violations(page)).toEqual([])
    })
  }
})
