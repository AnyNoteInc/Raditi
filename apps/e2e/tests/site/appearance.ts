import type { Page } from '@playwright/test'
import {
  createPrismaClient,
  insertFeedEvent,
  reserveAppearanceRequest,
  saveUserAppearance,
  settleAppearanceChange,
  userAppearanceOf,
} from '@repo/db'
import {
  appearanceLookOf,
  feedAppearanceChangePayloadSchema,
  resolveAppearance,
  type AppearanceRequest,
  type AppearanceSpec,
  type ResolvedScheme,
} from '@repo/domain/appearance'

import { databaseUrl } from '../../fixtures/billing-stand.ts'

// What the browser checks of the account's look share (docs/plan/109-appearance.md, §E.9): the look
// written as the client's settings write it, the computed custom properties, the walk of И3 over
// the texts of a page and the end of a pass of an agent that changed the look — the way core settles
// it, with no core and no model in this run.

/** The account's look written as the client's settings would write it. */
export async function setLook(userId: string, spec: AppearanceSpec): Promise<void> {
  const prisma = createPrismaClient({ databaseUrl: databaseUrl() })
  try {
    const { version } = await userAppearanceOf(prisma, userId)
    await saveUserAppearance(prisma, { userId, spec, expectedVersion: version, by: 'user' })
  } finally {
    await prisma.$disconnect()
  }
}

export async function storedLook(userId: string): Promise<AppearanceSpec> {
  const prisma = createPrismaClient({ databaseUrl: databaseUrl() })
  try {
    return (await userAppearanceOf(prisma, userId)).spec
  } finally {
    await prisma.$disconnect()
  }
}

/** A computed custom property of an element, lowercase. */
export const variable = (page: Page, selector: string, name: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((node, property) => getComputedStyle(node).getPropertyValue(property).trim(), name)
    .then((value) => value.toLowerCase())

export const ACCENT = '--mui-palette-brand-accent'
export const PLATFORM_ACCENT = '#ff6b24'
/** The accent of «Графит». */
export const GRAPHITE_ACCENT = '#2f6feb'

/**
 * И3: the texts of the page in the window that stand on a layer of the background with no opaque
 * box between them and it — each named by its words and where it stands. Hit testing finds the
 * boxes under the middle of the first line of every text; a box with an opaque background colour
 * ends the walk well, the layer (`data-backdrop-layer`, the cabinet's or the chat's) ends it badly.
 * The layer and many boxes take no pointer events: a style lets every box be hit while the walk
 * runs, and goes after it.
 */
export async function textsOnBackdrop(
  page: Page,
  { outsideContent = false }: { outsideContent?: boolean } = {},
): Promise<string[]> {
  return page.evaluate((outside) => {
    const style = document.createElement('style')
    style.textContent = '*, *::before, *::after { pointer-events: auto !important; }'
    document.head.append(style)
    try {
      const opaque = (element: Element) => {
        const colour = getComputedStyle(element).backgroundColor
        const match = /rgba?\(([^)]+)\)/.exec(colour)
        if (!match?.[1]) return false
        const parts = match[1].split(/[\s,/]+/).filter(Boolean)
        return parts.length < 4 || Number(parts[3]) >= 1
      }
      const found: string[] = []
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const words = node.textContent?.trim() ?? ''
        const parent = node.parentElement
        if (words === '' || !parent || parent.closest('[aria-hidden="true"], script, style'))
          continue
        // The text of the content card stands on the background by design (plan 109, §J, Оф33).
        if (outside && parent.closest('[data-cabinet-content]')) continue
        const parentStyle = getComputedStyle(parent)
        if (parentStyle.visibility !== 'visible' || Number(parentStyle.opacity) === 0) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const rect = [...range.getClientRects()].find((one) => one.width > 2 && one.height > 2)
        if (!rect) continue
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
        const stack = document.elementsFromPoint(x, y)
        const start = stack.findIndex((element) => element === parent || parent.contains(element))
        // Under something else at that point (a dialog, a sticky bar): not standing on the layer.
        if (start === -1) continue
        for (const element of stack.slice(start)) {
          if (element.closest('[data-backdrop-layer]')) {
            found.push(`«${words.slice(0, 40)}» at ${Math.round(x)},${Math.round(y)}`)
            break
          }
          if (opaque(element)) break
        }
      }
      return found
    } finally {
      style.remove()
    }
  }, outsideContent)
}

/**
 * Counts the frames the engine of a moving background asks for (`MotionEngine` of
 * `@repo/ui/backdrop`, and the renderer it drives): installed before any script of the page runs.
 * Only those: an empty state of a page may play its own small animation meanwhile. The engine asks
 * for every frame from its private `#requestFrame`, which the stack of a request names.
 */
export async function countFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counted = window as unknown as { __frames: number }
    counted.__frames = 0
    const request = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      if (/(?:MotionEngine\.|at )#requestFrame\b/.test(new Error().stack ?? ''))
        counted.__frames += 1
      return request(callback)
    }
  })
}

/** How many frames the page asked for in `ms` from now. */
export async function framesIn(page: Page, ms: number): Promise<number> {
  const read = () => page.evaluate(() => (window as unknown as { __frames: number }).__frames)
  const before = await read()
  await page.waitForTimeout(ms) // NOSONAR: the count of frames over a window of time is what is measured
  return (await read()) - before
}

/**
 * The tab goes to the background. A headless browser keeps every page visible, so the page is
 * told the way a browser tells it: `document.visibilityState` turns `hidden` and
 * `visibilitychange` fires. `visible` brings it back.
 */
export async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next })
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => next === 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}

const swatches = (scheme: ResolvedScheme) => [
  scheme.background,
  scheme.surface,
  scheme.accent,
  scheme.text,
]

/**
 * The agent of the running turn of a chat asked for `request`, and the pass ended with the
 * author's words about the look: the request is reserved as mcp reserves it, settled and told in
 * one transaction as core's AppearanceChanges.apply does (§C.3, step 4). The card is built here
 * from the same enums as `appearanceCardOf` of core.
 */
export async function agentChangesLook(
  taskId: string,
  userId: string,
  request: AppearanceRequest,
): Promise<void> {
  const prisma = createPrismaClient({ databaseUrl: databaseUrl() })
  try {
    const { turnNo } = await prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { turnNo: true },
    })
    await reserveAppearanceRequest(prisma, { taskId, turnNo, userId, request })
    await prisma.$transaction(async (tx) => {
      const settled = await settleAppearanceChange(tx, { taskId, turnNo, asked: true })
      if (settled?.outcome !== 'applied') throw new Error('The change of the look did not apply')
      const look = appearanceLookOf(settled.after.spec)
      const resolved = resolveAppearance(settled.after.spec)
      const payload = feedAppearanceChangePayloadSchema.parse({
        v: 1,
        changeId: settled.changeId,
        outcome: 'applied',
        areas: settled.areas,
        preset: settled.areas.includes('preset') ? look.preset : null,
        scheme: settled.areas.includes('scheme') ? look.scheme : null,
        background: { kind: resolved.background.kind },
        swatches: { light: swatches(resolved.light), dark: swatches(resolved.dark) },
        adjusted: Math.min(resolved.adjustments.length, 64),
      })
      await insertFeedEvent(tx, { taskId, row: { type: 'feed.appearance_change', payload } })
    })
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * A long chat goes on: the client wrote again and the next turn is at work, the chat `running` —
 * the page reads it every 2 s then. `endWorkingTurn` of site.ts ends it with an answer.
 */
export async function workOn(taskId: string): Promise<void> {
  const prisma = createPrismaClient({ databaseUrl: databaseUrl() })
  try {
    const { turnNo } = await prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { turnNo: true },
    })
    const next = turnNo + 1
    await prisma.taskTurn.create({
      data: {
        taskId,
        turnNo: next,
        status: 'running',
        driverId: 'opencode',
        image: `raditi/sbx@sha256:${'a'.repeat(64)}`,
        startedAt: new Date(),
      },
    })
    await insertFeedEvent(prisma, {
      taskId,
      row: { type: 'feed.step', payload: { v: 1, turn: next, attempt: 1, step: 'work' } },
    })
    await prisma.task.update({ where: { id: taskId }, data: { turnNo: next, status: 'running' } })
  } finally {
    await prisma.$disconnect()
  }
}
