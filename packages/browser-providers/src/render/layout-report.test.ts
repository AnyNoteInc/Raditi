import { artifactRenderLimits } from '@repo/domain/artifacts'
import { describe, expect, it } from 'vitest'

import type { FrameRenderResult } from './frame-renderer.ts'
import { layoutQuote, layoutReport, scriptError } from './layout-report.ts'

function drawn(pageErrors: string[]): FrameRenderResult {
  return {
    width: 1280,
    height: 720,
    docHeight: 720,
    map: {
      doc: { vw: 1280, vh: 720, docW: 1280, docH: 720, viewportMeta: 'width=device-width' },
      issues: [],
      photo: [],
      rects: [],
    },
    events: {
      requests: 1,
      blocked: [],
      navigations: [],
      csp: [],
      pageErrors,
      consoleErrors: [],
      dialogs: 0,
      popups: 0,
      crashed: false,
    },
    hung: false,
    settled: true,
    error: null,
    strips: [],
    thumb: null,
    ms: 10,
  }
}

const report = (pageErrors: string[]) =>
  layoutReport({ title: 'Слайд', byWidth: new Map([[1280, drawn(pageErrors)]]) })

const storage =
  "SecurityError: Failed to read the 'localStorage' property from 'Window': The document is sandboxed and lacks the 'allow-same-origin' flag."

describe('layoutReport — script errors (plan 101, Б1)', () => {
  it('says no problems for a clean frame', () => {
    const out = report([])
    expect(out.problems).toBe(0)
    expect(out.text).toContain('No problems found.')
    expect(out.text).toContain('OK: scripts')
  })

  it('quotes a Chromium error naming a property up to 96 characters, with the storage hint', () => {
    const out = report([storage])
    expect(out.problems).toBe(1)
    const line = out.text.split('\n').find((l) => l.includes('script error'))!
    expect(line).toContain("Failed to read the 'localStorage' property from 'Window'")
    expect(line).toContain('The frame is sandboxed: no storage, cookies')
    const quoted = /script error — (.*?)\. The frame/.exec(line)![1]!
    expect(quoted.length).toBe(artifactRenderLimits.layoutErrorQuoteChars)
  })

  it('gives no storage hint for a property that is not storage', () => {
    const out = report([
      "SecurityError: Failed to read the 'serviceWorker' property from 'Navigator': denied.",
    ])
    expect(out.text).toContain("'serviceWorker' property from 'Navigator'")
    expect(out.text).not.toContain('The frame is sandboxed')
  })

  it('keeps other errors at the cap of 32 characters and without the hint', () => {
    const out = report(['ReferenceError: chartData is not defined at line 12'])
    const line = out.text.split('\n').find((l) => l.includes('script error'))!
    expect(line).toContain(
      `script error — ${layoutQuote('ReferenceError: chartData is not defined at line 12')}.`,
    )
    expect(line).not.toContain('The frame is sandboxed')
  })

  it('keeps two errors on different properties as two lines', () => {
    const out = report([storage, storage.replace('localStorage', 'sessionStorage')])
    expect(out.problems).toBe(2)
  })

  it('tells storage properties apart', () => {
    for (const property of ['localStorage', 'sessionStorage', 'cookie', 'indexedDB'])
      expect(
        scriptError(`SecurityError: Failed to read the '${property}' property from 'Window'`)
          .storage,
      ).toBe(true)
    expect(
      scriptError("SecurityError: Failed to read the 'serviceWorker' property from 'Navigator'")
        .storage,
    ).toBe(false)
  })
})

describe('layoutQuote', () => {
  it('caps a quote at 32 characters however much is asked', () => {
    expect(layoutQuote('x'.repeat(200), 84)).toHaveLength(artifactRenderLimits.layoutQuoteChars)
  })
})
