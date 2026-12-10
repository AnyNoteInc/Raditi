import type { Locator, Page } from '@playwright/test'

/** Sets the window and opens the landing; what to wait for after that is the business of a test. */
export async function openAt(page: Page, width: number, height = 900): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.goto('/')
}

/** Waits until React has taken the element over: a key pressed or a value set before that is not heard. */
export function hydrated(element: Locator): Promise<void> {
  return element.evaluate(
    (node) =>
      new Promise<void>((done) => {
        const check = () =>
          Object.keys(node).some((key) => key.startsWith('__reactProps'))
            ? done()
            : requestAnimationFrame(check)
        check()
      }),
  )
}

/** The studio of the first screen: the line of a request, its examples and the card of the work. */
export const studio = (page: Page) =>
  page.locator(
    'section[aria-labelledby="hero-title"] div:has(> form[aria-label="Просьба для примера"])',
  )
