import type { Page } from '@playwright/test'

import { expect, test } from '../../fixtures/signed-in.ts'

import { addLongChat, hideDevIndicator } from './site.ts'

// И8 (docs/plan/109-appearance.md, §E.9): a user without a look of their own sees the cabinet as
// before plan 109 — six pages in both schemes at 390 and 1280 px, a difference of 0 pixels. It
// runs only through playwright.appearance-baseline.config.ts, in two passes over one directory:
//   1. record on a tree before the change (a worktree of the commit before plan 109, with this
//      file and the config copied in, its own database with its migrations and seeds):
//        APPEARANCE_BASELINE_DIR=<dir> node_modules/.bin/playwright test \
//          -c playwright.appearance-baseline.config.ts --update-snapshots
//   2. compare on the tree with the change, on the same machine, without --update-snapshots.
// Only this file and site.ts helpers that are older than plan 109 are used, so it records on the
// tree before it as well. What changes from run to run by itself — the time of a message, the
// address of the made-up user — is written over with the same words before a shot (a mask would
// follow the width of the words it covers), and the greeting of a new chat, picked at random, is
// picked the same way every time. «Настройки» are not among the pages: plan 109 gave them the
// section «Оформление» on purpose.

const pages = [
  ['chats', '/chats'],
  ['chat', null],
  ['projects', '/projects'],
  ['scheduled', '/scheduled'],
  ['artifacts', '/artifacts'],
  ['pages', '/pages'],
] as const

test.use({ reducedMotion: 'reduce' })

/** The words that differ from run to run, the same in every run. */
const steady = (page: Page, email: string) =>
  page.evaluate((address) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const words = node.textContent ?? ''
      if (/^\d{1,2}:\d{2}$/.test(words.trim())) node.textContent = '12:00'
      else if (words.includes(address)) node.textContent = words.replace(address, 'anna@example.ru')
    }
  }, email)

for (const scheme of ['light', 'dark'] as const) {
  for (const [width, height] of [
    [390, 844],
    [1280, 900],
  ] as const) {
    test(`a user with no look: the cabinet in the ${scheme} scheme at ${width} px`, async ({
      page,
      context,
      baseURL,
      signedInUser,
    }) => {
      const { taskId } = await addLongChat(signedInUser.id, 6)
      await context.addCookies([{ name: 'theme', value: scheme, url: baseURL ?? '' }])
      await hideDevIndicator(page)
      // The greeting picks a phrase by Math.random: always the same one, whatever the hour.
      await page.addInitScript(() => {
        Math.random = () => 0.5
      })
      await page.setViewportSize({ width, height })
      for (const [name, path] of pages) {
        await test.step(name, async () => {
          await page.goto(path ?? `/chats/${taskId}`)
          await expect(page.getByRole('main')).toBeVisible()
          await page.waitForLoadState('networkidle')
          await page.evaluate(() => document.fonts.ready.then(() => undefined))
          await steady(page, signedInUser.email)
          await expect(page).toHaveScreenshot(`${name}-${scheme}-${width}.png`, {
            maxDiffPixels: 0,
            animations: 'disabled',
            caret: 'hide',
            timeout: 15_000,
          })
        })
      }
    })
  }
}
