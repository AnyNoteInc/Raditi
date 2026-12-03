import { Buffer } from 'node:buffer'

import { artifactRenderLimits } from '@repo/domain/artifacts'
import type { Browser, BrowserContext } from 'playwright-core'

// The PNG of a diagram for Telegram (docs/plan/113-document-diagrams.md, СД15): Telegram shows no
// SVG, so a kept clean SVG is drawn as `<img>` of `data:image/svg+xml` on white and the page is
// taken as PNG. The SVG is still treated as untrusted: a context of its own with scripts off, every
// request of it aborted (an SVG as an image loads nothing and runs nothing anyway), 10 s at most,
// closed after it.

/** The longest side of the PNG: Telegram shrinks a photo past 2560 px, a little room to zoom. */
export const DIAGRAM_PNG_LONG_SIDE = 4096
/** The white around the picture, in pixels of the PNG. */
const MARGIN = 16
/** Telegram takes a photo whose sides are within 1:20 of each other and add up to 10 000 px. */
const MAX_RATIO = 20
const MAX_SUM = 10_000

export interface DiagramPngJob {
  /** A clean SVG of the cache, with a `viewBox`. */
  svg: string
  /** Its size in CSS pixels. */
  width: number
  height: number
}

/** Where the picture stands on the canvas of the PNG, in pixels of the PNG. */
export interface DiagramPngLayout {
  scale: number
  image: { width: number; height: number }
  canvas: { width: number; height: number }
}

/**
 * The size of the PNG of a picture: twice its size at most, the long side within 4096 px with the
 * margin, and the canvas padded with white to the proportions and the sum Telegram takes.
 */
export function diagramPngLayout(width: number, height: number): DiagramPngLayout {
  const scale = Math.min(2, (DIAGRAM_PNG_LONG_SIDE - 2 * MARGIN) / Math.max(width, height, 1))
  const image = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
  const canvas = { width: image.width + 2 * MARGIN, height: image.height + 2 * MARGIN }
  if (canvas.width > canvas.height * MAX_RATIO) canvas.height = Math.ceil(canvas.width / MAX_RATIO)
  if (canvas.height > canvas.width * MAX_RATIO) canvas.width = Math.ceil(canvas.height / MAX_RATIO)
  // Within 4096 a side and 1:20 the sum is at most 4301: never past Telegram's 10 000.
  if (canvas.width + canvas.height > MAX_SUM) throw new Error('The canvas of the PNG is too large')
  return { scale, image, canvas }
}

export type DiagramPngRaw =
  | {
      ok: true
      png: Uint8Array
      width: number
      height: number
      /** Requests the page tried: each was aborted. A clean SVG as an image makes none. */
      requests: number
    }
  | { ok: false; reason: 'timeout' | 'render'; message: string }

const pageOf = (layout: DiagramPngLayout, svg: string) => {
  const { image, canvas } = layout
  const source = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
  return (
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    `html,body{margin:0;padding:0;background:#fff;width:${canvas.width}px;height:${canvas.height}px;overflow:hidden}` +
    'body{display:flex;align-items:center;justify-content:center}' +
    `img{display:block;flex:none;width:${image.width}px;height:${image.height}px}` +
    `</style></head><body><img alt="" src="${source}"></body></html>`
  )
}

/** Draws one PNG on `browser`; the context is closed whatever happens. */
export async function renderDiagramPng(
  browser: Browser,
  job: DiagramPngJob,
): Promise<DiagramPngRaw> {
  const layout = diagramPngLayout(job.width, job.height)
  let context: BrowserContext | undefined
  let settled = false
  let requests = 0
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), artifactRenderLimits.diagramRenderMs)
  })
  const work = (async () => {
    const made = await browser.newContext({
      viewport: layout.canvas,
      deviceScaleFactor: 1,
      javaScriptEnabled: false,
      colorScheme: 'light',
      acceptDownloads: false,
    })
    context = made
    if (settled) {
      // Made after the timeout: nobody waits for it, and the `finally` below did not see it.
      await made.close().catch(() => undefined)
      throw new Error('The PNG was given up')
    }
    await made.route('**/*', (route) => {
      requests += 1
      return route.abort('blockedbyclient').catch(() => undefined)
    })
    const page = await made.newPage()
    await page.setContent(pageOf(layout, job.svg), {
      waitUntil: 'load',
      timeout: artifactRenderLimits.diagramRenderMs,
    })
    return page.screenshot({
      type: 'png',
      clip: { x: 0, y: 0, ...layout.canvas },
      animations: 'disabled',
      caret: 'initial',
      timeout: artifactRenderLimits.diagramRenderMs,
    })
  })()
  work.catch(() => undefined)
  try {
    const out = await Promise.race([work, timeout])
    if (out === 'timeout')
      return { ok: false, reason: 'timeout', message: 'The PNG took longer than 10 s' }
    return {
      ok: true,
      png: new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
      ...layout.canvas,
      requests,
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'render',
      message: String((error as Error)?.message ?? error)
        .split('\n')[0]!
        .slice(0, 200),
    }
  } finally {
    settled = true
    clearTimeout(timer)
    // Closing the context closes its page even mid-draw; one made later closes itself (above).
    const made = context as BrowserContext | undefined
    if (made)
      await Promise.race([
        made.close().catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ])
  }
}
