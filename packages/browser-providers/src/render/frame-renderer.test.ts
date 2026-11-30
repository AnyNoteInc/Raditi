import { existsSync } from 'node:fs'

import { artifactFramePolicy, noFrameSources } from '@repo/domain/artifacts'
import { chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createPlaywrightFrameRenderer,
  type FrameRenderer,
  type FrameRenderJob,
} from './frame-renderer.ts'
import { layoutReport } from './layout-report.ts'

// The render of a frame under its own CSP (`sandbox allow-scripts`, an opaque origin). Needs a
// Chromium of this machine, as diagram-renderer.test.ts; without one the suite is skipped (the stand
// `verify:artifacts` draws in the image of apps/browser).

const executable = [
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find((path): path is string => typeof path === 'string' && existsSync(path))

const job = (body: string): FrameRenderJob => ({
  html: `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`,
  policy: artifactFramePolicy("'self'", noFrameSources),
  files: new Map(),
  width: 1280,
  height: 720,
  outputs: { map: true },
})

describe.skipIf(!executable)('frames drawn in a Chromium', () => {
  let renderer: FrameRenderer

  beforeAll(async () => {
    renderer = await createPlaywrightFrameRenderer({ launch: true, executablePath: executable! })
  }, 60_000)
  afterAll(async () => {
    await renderer?.close()
  })

  it('draws an empty frame without a script error of the renderer itself (plan 101, Б1)', async () => {
    const out = await renderer.render(job('<p>Слайд</p>'))
    expect(out.error).toBeNull()
    expect(out.events.pageErrors).toEqual([])
    const report = layoutReport({ title: 'Слайд', byWidth: new Map([[1280, out]]) })
    expect(report.text).not.toMatch(/script error|SecurityError/)
  }, 30_000)

  it('reports a frame that reads localStorage as a script error naming the property', async () => {
    const out = await renderer.render(job("<p>Слайд</p><script>localStorage.getItem('x')</script>"))
    expect(out.events.pageErrors).toHaveLength(1)
    expect(out.events.pageErrors[0]).toMatch(/^SecurityError: .*'localStorage'/)
    const report = layoutReport({ title: 'Слайд', byWidth: new Map([[1280, out]]) })
    expect(report.text).toMatch(
      /script error — SecurityError: Failed to read the 'localStorage' property from 'Window'.*The frame is sandboxed/,
    )
    expect(report.problems).toBeGreaterThanOrEqual(1)
  }, 30_000)
})
