import { existsSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DIAGRAM_PNG_LONG_SIDE, diagramPngLayout, renderDiagramPng } from './diagram-png.ts'
import { renderChromiumArgs } from './frame-renderer.ts'

// The PNG of a diagram for Telegram (docs/plan/113-document-diagrams.md, СД15): the size Telegram
// takes for a photo, and an SVG that reaches for the network reaches nothing. Needs a Chromium of
// this machine, as `diagram-renderer.test.ts`; without one the Chromium suite is skipped.

const executable = [
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find((path): path is string => typeof path === 'string' && existsSync(path))

/** The size a PNG says of itself: the IHDR chunk right after the signature. */
function pngSize(png: Uint8Array): { width: number; height: number } {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const svgOf = (width: number, height: number, body = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect x="0" y="0" width="${width}" height="${height}" fill="#2f8f5b"/>${body}</svg>`

describe('the canvas of the PNG of a diagram', () => {
  it('draws a small picture twice its size with a margin', () => {
    expect(diagramPngLayout(200, 80)).toEqual({
      scale: 2,
      image: { width: 400, height: 160 },
      canvas: { width: 432, height: 192 },
    })
  })

  it('keeps the long side within 4096 px and pads a narrow picture to 1:20', () => {
    const wide = diagramPngLayout(20_000, 100)
    expect(wide.canvas.width).toBe(DIAGRAM_PNG_LONG_SIDE)
    expect(wide.canvas.width / wide.canvas.height).toBeLessThanOrEqual(20)
    const tall = diagramPngLayout(30, 9000)
    expect(tall.canvas.height).toBe(DIAGRAM_PNG_LONG_SIDE)
    expect(tall.canvas.height / tall.canvas.width).toBeLessThanOrEqual(20)
    for (const [w, h] of [
      [1, 1],
      [20_000, 20_000],
      [20_000, 1],
      [1, 20_000],
    ] as const) {
      const { canvas } = diagramPngLayout(w, h)
      expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(DIAGRAM_PNG_LONG_SIDE)
      expect(canvas.width + canvas.height).toBeLessThanOrEqual(10_000)
      expect(
        Math.max(canvas.width, canvas.height) / Math.min(canvas.width, canvas.height),
      ).toBeLessThanOrEqual(20)
    }
  })
})

describe.skipIf(!executable)('the PNG of a diagram drawn in a Chromium', () => {
  let browser: Browser
  let server: Server
  let hits = 0
  let origin = ''

  beforeAll(async () => {
    browser = await chromium.launch({
      headless: true,
      args: renderChromiumArgs(),
      proxy: { server: 'http://127.0.0.1:9', bypass: '<-loopback>' },
      executablePath: executable!,
    })
    server = createServer((_request, response) => {
      hits += 1
      response.end('x')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }, 60_000)
  // Closing a Chromium takes longer than the default 10 s on a loaded machine.
  afterAll(async () => {
    await browser?.close()
    await new Promise((resolve) => server?.close(resolve))
  }, 30_000)

  it('draws a small SVG as a PNG of the size of its canvas', async () => {
    const out = await renderDiagramPng(browser, { svg: svgOf(200, 80), width: 200, height: 80 })
    expect(out).toMatchObject({ ok: true, width: 432, height: 192, requests: 0 })
    if (!out.ok) return
    expect(pngSize(out.png)).toEqual({ width: 432, height: 192 })
  }, 30_000)

  it('pads a very wide SVG to the proportions Telegram takes', async () => {
    const out = await renderDiagramPng(browser, { svg: svgOf(3000, 20), width: 3000, height: 20 })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const size = pngSize(out.png)
    expect(size).toEqual({ width: out.width, height: out.height })
    expect(size.width).toBeLessThanOrEqual(DIAGRAM_PNG_LONG_SIDE)
    expect(size.width / size.height).toBeLessThanOrEqual(20)
  }, 30_000)

  it('makes no request for an SVG that reaches for the network, and runs none of its scripts', async () => {
    const hostile = svgOf(
      120,
      60,
      `<image href="${origin}/image.png" width="10" height="10"/>` +
        `<image xlink:href="${origin}/old.png" width="10" height="10"/>` +
        `<style>@import url(${origin}/style.css); rect { fill: url(${origin}/fill.svg#p) }</style>` +
        `<script>fetch('${origin}/script')</script>` +
        `<foreignObject width="10" height="10"><img xmlns="http://www.w3.org/1999/xhtml" src="${origin}/html.png"/></foreignObject>`,
    )
    const out = await renderDiagramPng(browser, { svg: hostile, width: 120, height: 60 })
    expect(out).toMatchObject({ ok: true, requests: 0 })
    expect(hits).toBe(0)
  }, 30_000)
})
