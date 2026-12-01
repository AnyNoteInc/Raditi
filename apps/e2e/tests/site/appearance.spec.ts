import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import type { AppearancePresetId, AppearanceSpec } from '@repo/domain/appearance'

import { baseURL } from '../../fixtures/billing-stand.ts'
import { expect, test } from '../../fixtures/signed-in.ts'

import {
  ACCENT,
  agentChangesLook,
  countFrames,
  framesIn,
  GRAPHITE_ACCENT,
  PLATFORM_ACCENT,
  setLook,
  setVisibility,
  storedLook,
  textsOnBackdrop,
  variable,
  workOn,
} from './appearance.ts'
import { addLongChat, addWorkingChat, endWorkingTurn, hideDevIndicator } from './site.ts'

// «Настройки → Оформление» (docs/plan/109-appearance.md, §E.7, §E.9; stages 109.6–109.11): the draft
// repaints the whole cabinet and is dropped on leaving, the locked surfaces keep the platform's
// look whatever the look paints (И4), a save survives a reload and reaches the other tabs, every
// control is reached from the keyboard, no page scrolls sideways at 390 px, the background fills
// the content card and leaves the rail and the panel on the ground (§J, Оф32), a tile taken keeps
// the page where it was, the feed follows over a background, a moving background
// asks for no frame under reduced motion, in a hidden tab or paused (И5), the safe mode switches
// the look off, and a change of the agent repaints the cabinet and goes back by «Вернуть как было».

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

test('the draft repaints the cabinet, stays out of the locked bar and is dropped on leaving', async ({
  page,
  signedInUser,
}) => {
  await hideDevIndicator(page)
  await page.goto('/settings/appearance')
  await expect(page.getByRole('heading', { level: 1, name: 'Оформление' })).toBeVisible()
  expect(await variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)

  const accent = page.getByRole('textbox', { name: 'Акцент: код цвета' })
  await accent.fill('#2f6feb')
  await accent.press('Enter')
  const bar = page.getByRole('region', { name: 'Черновик оформления' })
  await expect(bar).toBeVisible()
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe('#2f6feb')
  // И4: the bar keeps the platform's colours whatever the draft paints.
  expect(await variable(page, '[data-appearance-locked]', ACCENT)).toBe(PLATFORM_ACCENT)

  await page.goto('/chats')
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)
  expect(await storedLook(signedInUser.id)).toEqual({ v: 1 })
})

test('a saved look survives a reload; «Сбросить оформление» gives back Радити', async ({
  page,
  signedInUser,
}) => {
  await hideDevIndicator(page)
  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: /Графит/ }).check()
  await page
    .getByRole('region', { name: 'Черновик оформления' })
    .getByRole('button', { name: 'Сохранить' })
    .click()
  await expect(page.getByText('Оформление сохранено')).toBeVisible()
  expect(await storedLook(signedInUser.id)).toEqual({ v: 1, preset: 'graphite' })

  await page.reload()
  expect(await variable(page, 'body', ACCENT)).toBe(GRAPHITE_ACCENT)

  await page.getByRole('button', { name: 'Сбросить оформление' }).click()
  await page
    .getByRole('dialog', { name: 'Вернуть оформление Радити?' })
    .getByRole('button', { name: 'Сбросить' })
    .click()
  await expect(page.getByText('Вернули оформление Радити')).toBeVisible()
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)
})

test('a newer look saved elsewhere is not overwritten by an older draft', async ({
  page,
  signedInUser,
}) => {
  await hideDevIndicator(page)
  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: /Лес/ }).check()
  await setLook(signedInUser.id, { v: 1, preset: 'sea' })
  await page
    .getByRole('region', { name: 'Черновик оформления' })
    .getByRole('button', { name: 'Сохранить' })
    .click()
  await expect(
    page.getByText('Оформление изменилось в другом окне или его поменял агент. Загрузить новое?'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Загрузить новое' }).click()
  await expect(page.getByRole('radio', { name: /Море/ })).toBeChecked()
  expect(await storedLook(signedInUser.id)).toEqual({ v: 1, preset: 'sea' })
})

test('every control is reached from the keyboard and nothing scrolls sideways at 390 px', async ({
  page,
  signedInUser,
}) => {
  void signedInUser
  await hideDevIndicator(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings/appearance')
  await expect(page.getByRole('heading', { level: 2, name: 'Цвета' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  // Small targets inside the editor (the hit area of 44 px).
  const editor = page.locator('#appearance-editor')
  const low: string[] = []
  for (const target of await editor.locator('button, a, input[type="color"]').all()) {
    if (!(await target.isVisible())) continue
    const box = await target.boundingBox()
    if (box && box.height < 44)
      low.push(`${(await target.innerText()) || 'control'}: ${box.height}px`)
  }
  expect(low).toEqual([])

  // Tab reaches the colour of the accent without a pointer.
  const accent = page.getByRole('textbox', { name: 'Акцент: код цвета' })
  for (
    let step = 0;
    step < 80 && !(await accent.evaluate((node) => node === document.activeElement));
    step++
  )
    await page.keyboard.press('Tab')
  await expect(accent).toBeFocused()
})

// axe on «Оформление» in a few ready looks; the nightly matrix of all 13 is not wired yet.
const presets: readonly AppearancePresetId[] = ['graphite', 'contrast', 'midnight']

for (const preset of presets) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`«${preset}» in the ${scheme} scheme passes axe on «Оформление»`, async ({
      page,
      context,
      signedInUser,
    }) => {
      await setLook(signedInUser.id, { v: 1, preset })
      await context.addCookies([{ name: 'theme', value: scheme, url: baseURL }])
      await hideDevIndicator(page)
      await page.goto('/settings/appearance')
      await expect(page.getByRole('heading', { level: 2, name: 'Цвета' })).toBeVisible()
      expect(await violations(page)).toEqual([])
    })
  }
}

// The background fills the content card (plan 109, §J, Оф32) and the window still scrolls the
// page: a tile taken repaints it where it stands, and «По умолчанию» takes the background away.
test('a background taken keeps the page where it was, within the content card, at 1280 px', async ({
  page,
  signedInUser,
}) => {
  await setLook(signedInUser.id, { v: 1 })
  await hideDevIndicator(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/settings/appearance')
  await expect(page.getByRole('heading', { level: 2, name: 'Цвета' })).toBeVisible()
  const gallery = page.getByRole('radiogroup', { name: 'Готовые фоны' })
  const tile = gallery.getByRole('radio', { name: /Мягкий градиент/ })
  await tile.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  // Where the tile stands on the screen: a note added above it may move the window (the browser
  // anchors the scroll), never the tile under the pointer.
  const onScreen = async () => (await tile.boundingBox())!.y
  const before = await onScreen()

  await tile.check()
  // The cabinet's own layer, not one of the previews of the tiles.
  await expect(page.locator('[data-cabinet-backdrop]')).toHaveCount(1)
  expect(Math.abs((await onScreen()) - before)).toBeLessThanOrEqual(2)
  // The layer stands right of the rail, under the content card only.
  const layer = await page.locator('[data-cabinet-backdrop]').boundingBox()
  const rail = await page.locator('[data-application-rail]').boundingBox()
  expect(layer).not.toBeNull()
  expect(layer!.x).toBeGreaterThanOrEqual(rail!.x + rail!.width)

  await gallery.getByRole('radio', { name: /По умолчанию/ }).check()
  await expect(page.locator('[data-cabinet-backdrop]')).toHaveCount(0)
  expect(Math.abs((await onScreen()) - before)).toBeLessThanOrEqual(2)
})

// ── И4: the locked surfaces under a «poisoned» look ─────────────────────────────────────────────

/** A look that changes everything a look may change, as far as each value goes. */
const POISONED: AppearanceSpec = {
  v: 1,
  colors: { accent: '#00ff00', highlight: '#ff00ff', neutral: '#ff0000', tint: 1.5 },
  roles: {
    light: { surface: '#ffff00', text: '#0000ff', divider: '#00ffff', focus: '#ff00ff' },
    dark: { surface: '#330033', text: '#ffff00', divider: '#00ffff', focus: '#00ff00' },
  },
  text: {
    body: 'lora',
    heading: 'unbounded',
    mono: 'fira-code',
    headingWeight: 700,
    size: 'larger',
  },
  shape: {
    corners: 'sharp',
    buttons: 'rounded',
    borders: 'strong',
    shadows: 'lifted',
    surfaces: 'tinted',
  },
  focus: { ring: 'contrast', width: 3 },
  chat: { userBubble: 'filled', agentBubble: 'card', width: 'wide' },
  frame: { gap: 32 },
}

/**
 * What the browser computed for every box of the locked surfaces of the page, in their order:
 * colours, font families and weights, corners, borders and shadows. Not the font size: «Размер
 * текста» scales the root (`html{font-size}`, §A.4) as the browser's own zoom would, and a locked
 * surface reads larger with the rest of the cabinet — its rem sizes follow on purpose.
 */
const lockedStyles = (page: Page) =>
  page.evaluate(() => {
    const properties = [
      'color',
      'background-color',
      'font-family',
      'font-weight',
      'border-top-left-radius',
      'border-bottom-right-radius',
      'border-top-color',
      'border-top-width',
      'box-shadow',
    ]
    return [...document.querySelectorAll('[data-appearance-locked]')].flatMap((root) =>
      [root, ...root.querySelectorAll('*')].map((element) => {
        const style = getComputedStyle(element)
        return `${element.tagName.toLowerCase()} ${properties.map((name) => `${name}: ${style.getPropertyValue(name)}`).join('; ')}`
      }),
    )
  })

test('a poisoned look leaves the locked surfaces in the platform look', async ({
  page,
  signedInUser,
}) => {
  await hideDevIndicator(page)
  // A look that changes nothing a locked surface shows, so that «Сбросить оформление» stands as it
  // will under the poisoned one.
  await setLook(signedInUser.id, { v: 1, frame: { gap: 16 } })
  await page.goto('/settings/appearance')
  await expect(page.getByRole('heading', { level: 2, name: 'Цвета' })).toBeVisible()
  const platform = await lockedStyles(page)
  expect(platform.length).toBeGreaterThan(0)

  await setLook(signedInUser.id, POISONED)
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: 'Цвета' })).toBeVisible()
  // The look is painted around them…
  expect(await variable(page, 'body', ACCENT)).not.toBe(PLATFORM_ACCENT)
  expect(await variable(page, '[data-appearance-locked]', ACCENT)).toBe(PLATFORM_ACCENT)
  // …and not one computed value of theirs changed.
  expect(await lockedStyles(page)).toEqual(platform)
})

// ── Оф32: the rail and the panel stay on the ground; the text of the card reads by Оф33 ─────────

const GRADIENT: AppearanceSpec = {
  v: 1,
  background: { kind: 'gradient', type: 'linear', angle: 135, drift: 'off' },
  frame: { gap: 32 },
}

for (const [width, height] of [
  [390, 844],
  [1000, 800],
  [1280, 900],
] as const) {
  test(`no text of the rail or the panel stands on the background at ${width} px`, async ({
    page,
    signedInUser,
  }) => {
    await setLook(signedInUser.id, GRADIENT)
    const { taskId, title } = await addLongChat(signedInUser.id, 4)
    await hideDevIndicator(page)
    await page.setViewportSize({ width, height })
    for (const [path, heading] of [
      ['/chats', /^Чаты$/],
      ['/settings/appearance', /^Оформление$/],
      [`/chats/${taskId}`, title],
    ] as const) {
      await test.step(path, async () => {
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
        // Below `md` there are no cards and the layer is not drawn; from it, it is.
        if (width >= 900) await expect(page.locator('[data-backdrop-layer]').first()).toBeAttached()
        expect(await textsOnBackdrop(page, { outsideContent: true })).toEqual([])
      })
    }
  })

  test(`«Фон в чате» puts every text of an open chat on a surface at ${width} px`, async ({
    page,
    signedInUser,
  }) => {
    await setLook(signedInUser.id, { ...GRADIENT, chat: { wallpaper: true } })
    const { taskId, title } = await addLongChat(signedInUser.id, 4)
    await hideDevIndicator(page)
    await page.setViewportSize({ width, height })
    await page.goto(`/chats/${taskId}`)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    // The layer is drawn behind the chat at every width, the phone's included.
    await expect(page.locator('[data-backdrop-layer]').first()).toBeAttached()
    expect(await textsOnBackdrop(page)).toEqual([])
    // Up the feed too: the rows that scroll over the layer.
    await page.keyboard.press('Home')
    await page.mouse.wheel(0, -4000)
    expect(await textsOnBackdrop(page)).toEqual([])
  })
}

// ── The feed follows over a background (§B.4 item 4, §J) ───────────────────────────────────────

test('the feed follows an answer at 1000 px over a background', async ({ page, signedInUser }) => {
  await setLook(signedInUser.id, GRADIENT)
  const { taskId } = await addLongChat(signedInUser.id, 15)
  await workOn(taskId)
  await hideDevIndicator(page)
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto(`/chats/${taskId}`)
  const card = page.locator('[data-cabinet-content]')
  // Between `md` and `lg` the window scrolls the chat, over a background too (§J, Оф32).
  expect(await card.evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.scrollingElement!
        return root.scrollHeight - root.clientHeight - root.scrollTop
      }),
    )
    .toBeLessThanOrEqual(48)

  const answer = 'Готово: вот ещё три названия для пекарни.'
  await endWorkingTurn(taskId, answer)
  // A poll of the chat, 2 s while the agent works, brings the answer; the card follows it.
  const last = page.getByText(answer)
  await expect(last).toBeVisible({ timeout: 15_000 })
  await expect(last).toBeInViewport()
})

// ── И5: a moving background asks for no frame when it must stand still ────────────────────────

const SNOW: AppearanceSpec = { v: 1, background: { kind: 'motion', preset: 'snow' } }

test.describe('a moving background', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('moves, stops from the keyboard and in a hidden tab, and asks for no frame then', async ({
    page,
    signedInUser,
  }) => {
    await setLook(signedInUser.id, SNOW)
    await countFrames(page)
    await hideDevIndicator(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/chats')
    // The cabinet's layer, not a preview of «Оформление».
    const layer = page.locator(
      '[data-cabinet-backdrop] [data-backdrop-layer][data-backdrop-kind="motion"]',
    )
    // The engine starts after the load and an idle moment.
    await expect(layer).toHaveAttribute('data-motion-state', 'running', { timeout: 15_000 })
    expect(await framesIn(page, 1500)).toBeGreaterThan(10)
    // The rail holds no pause: the background always moves there (plan 109, §J, Оф36).
    await expect(page.getByRole('button', { name: 'Остановить движение фона' })).toHaveCount(0)

    await test.step('the pause of «Оформление», from the keyboard (WCAG 2.2.2)', async () => {
      await page.goto('/settings/appearance')
      await expect(layer).toHaveAttribute('data-motion-state', 'running', { timeout: 15_000 })
      const stop = page.getByRole('button', { name: 'Остановить движение фона' })
      await stop.focus()
      await page.keyboard.press('Enter')
      await expect(layer).toHaveAttribute('data-motion-state', 'paused')
      expect(await framesIn(page, 1500)).toBe(0)
      const start = page.getByRole('button', { name: 'Запустить движение фона' })
      await start.focus()
      await page.keyboard.press('Enter')
      await expect(layer).toHaveAttribute('data-motion-state', 'running')
    })

    await test.step('a hidden tab', async () => {
      await setVisibility(page, 'hidden')
      await expect(layer).toHaveAttribute('data-motion-state', 'paused')
      expect(await framesIn(page, 1500)).toBe(0)
      await setVisibility(page, 'visible')
      await expect(layer).toHaveAttribute('data-motion-state', 'running')
    })
  })
})

test('under reduced motion a moving background stays a still frame and asks for no frame', async ({
  page,
  signedInUser,
}) => {
  await setLook(signedInUser.id, SNOW)
  await countFrames(page)
  await hideDevIndicator(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/chats')
  const layer = page.locator('[data-backdrop-layer][data-backdrop-kind="motion"]')
  await expect(layer).toBeAttached()
  // Past the idle moment the engine would start after (IDLE_TIMEOUT_MS).
  await page.waitForTimeout(3500) // NOSONAR: proves an absence — nothing starts after the idle moment
  expect(await framesIn(page, 1500)).toBe(0)
  await expect(layer).not.toHaveAttribute('data-motion-state', 'running')
})

// ── The safe mode (Оф25) ────────────────────────────────────────────────────────────────────

test('/appearance-safe switches the look off in this browser, «Включить» brings it back', async ({
  page,
  signedInUser,
}) => {
  await setLook(signedInUser.id, { v: 1, preset: 'graphite' })
  await hideDevIndicator(page)
  await page.goto('/appearance-safe')
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  const banner = page.getByRole('status').filter({ hasText: 'Оформление временно выключено' })
  await expect(banner).toBeVisible()
  expect(await variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)
  // The whole cabinet, not one page; the look itself stays as it was.
  await page.goto('/chats')
  expect(await variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)
  expect(await storedLook(signedInUser.id)).toEqual({ v: 1, preset: 'graphite' })

  await page.goto('/settings/appearance')
  await banner.getByRole('link', { name: 'Включить' }).click()
  await expect(banner).toHaveCount(0)
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe(GRAPHITE_ACCENT)
})

// ── Two tabs (§C.5) ─────────────────────────────────────────────────────────────────────────

test('a look saved in one tab repaints the other without a reload', async ({
  page,
  context,
  signedInUser,
}) => {
  void signedInUser
  await hideDevIndicator(page)
  const other = await context.newPage()
  await hideDevIndicator(other)
  await other.goto('/chats')
  expect(await variable(other, 'body', ACCENT)).toBe(PLATFORM_ACCENT)

  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: /Графит/ }).check()
  await page
    .getByRole('region', { name: 'Черновик оформления' })
    .getByRole('button', { name: 'Сохранить' })
    .click()
  await expect(page.getByText('Оформление сохранено')).toBeVisible()
  await expect.poll(() => variable(other, 'body', ACCENT)).toBe(GRAPHITE_ACCENT)
})

// ── The agent (§C.3–§C.5), with a stand-in for core ─────────────────────────────────────────

test('the agent changes the look: the card, the cabinet repainted at once, «Вернуть как было»', async ({
  page,
  signedInUser,
}) => {
  const { taskId } = await addWorkingChat(signedInUser.id, {
    words: 'Сделайте кабинет в синих тонах, как «Графит».',
    plan: [{ text: 'Меняем оформление кабинета', status: 'in_progress' }],
  })
  await hideDevIndicator(page)
  await page.goto(`/chats/${taskId}`)
  expect(await variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)

  await agentChangesLook(taskId, signedInUser.id, {
    kind: 'set',
    changes: { preset: 'graphite' },
  })
  await endWorkingTurn(taskId, 'Готово: кабинет теперь в оформлении «Графит».')
  const card = page.locator('[data-appearance-locked]').filter({
    hasText: 'Оформление кабинета изменено',
  })
  await expect(card).toBeVisible({ timeout: 15_000 })
  // Repainted without a reload; the card keeps the platform's look (И4).
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe(GRAPHITE_ACCENT)
  expect(await variable(page, '[data-appearance-locked]', ACCENT)).toBe(PLATFORM_ACCENT)

  await card.getByRole('button', { name: 'Вернуть как было' }).click()
  await expect(page.getByText('Оформление возвращено как было.')).toBeVisible()
  await expect.poll(() => variable(page, 'body', ACCENT)).toBe(PLATFORM_ACCENT)
  expect(await storedLook(signedInUser.id)).toEqual({ v: 1 })
})
