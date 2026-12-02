import { Registry } from '@prometheus-io/client'
import { browserCloseReasons, browserToolNames } from '@repo/domain'
import { describe, expect, it } from 'vitest'

import {
  registerBrowserWorkerMetrics,
  sessionCloseKind,
  sessionCloseKinds,
} from './worker-metrics.ts'

function setup() {
  const registry = new Registry()
  const metrics = registerBrowserWorkerMetrics(registry, { sessions: () => 2, viewers: () => 1 })
  /** One sample of the exposition, by its full name and labels (in any order). */
  const value = async (name: string, labels: Record<string, string>, suffix = '') => {
    for (const line of (await registry.metrics()).split('\n')) {
      const match = /^([a-z_]+)\{([^}]*)\} (\S+)$/.exec(line)
      if (match?.[1] !== `${name}${suffix}`) continue
      const found = Object.fromEntries(
        [...(match[2] ?? '').matchAll(/(\w+)="([^"]*)"/g)].map(([, key, label]) => [key, label]),
      )
      if (Object.entries(labels).every(([key, label]) => found[key] === label))
        return Number(match[3])
    }
    return undefined
  }
  return { registry, metrics, value }
}

describe('registerBrowserWorkerMetrics', () => {
  it('times the start of a session by result, in seconds', async () => {
    const { metrics, value } = setup()
    // Both results are there before any start.
    expect(await value('raditi_browser_session_start_seconds', { result: 'ok' }, '_count')).toBe(0)
    expect(await value('raditi_browser_session_start_seconds', { result: 'error' }, '_count')).toBe(
      0,
    )
    metrics.sessionStarted('ok', 4_000)
    metrics.sessionStarted('error', 130_000)
    metrics.sessionStarted('ok', Number.NaN)
    const name = 'raditi_browser_session_start_seconds'
    expect(await value(name, { result: 'ok' }, '_count')).toBe(1)
    expect(await value(name, { result: 'ok' }, '_sum')).toBe(4)
    expect(await value(name, { result: 'ok', le: '5' }, '_bucket')).toBe(1)
    expect(await value(name, { result: 'ok', le: '3' }, '_bucket')).toBe(0)
    expect(await value(name, { result: 'error', le: '120' }, '_bucket')).toBe(0)
    expect(await value(name, { result: 'error', le: '+Inf' }, '_bucket')).toBe(1)
  })

  it('times each action by tool, and counts one never queued without a time', async () => {
    const { metrics, value } = setup()
    for (const tool of browserToolNames)
      expect(await value('raditi_browser_action_seconds', { tool }, '_count')).toBe(0)
    metrics.action('web_click', 'ok', 250)
    metrics.action('web_click', 'BROWSER_TIMEOUT', 60_000)
    metrics.action('web_observe', 'BROWSER_SESSION_UNAVAILABLE')
    expect(await value('raditi_browser_action_seconds', { tool: 'web_click' }, '_count')).toBe(2)
    expect(await value('raditi_browser_action_seconds', { tool: 'web_click' }, '_sum')).toBe(60.25)
    expect(
      await value('raditi_browser_action_seconds', { tool: 'web_click', le: '0.05' }, '_bucket'),
    ).toBe(0)
    expect(
      await value('raditi_browser_action_seconds', { tool: 'web_click', le: '0.25' }, '_bucket'),
    ).toBe(1)
    expect(await value('raditi_browser_action_seconds', { tool: 'web_observe' }, '_count')).toBe(0)
    expect(
      await value('raditi_browser_actions_total', {
        tool: 'web_observe',
        result: 'BROWSER_SESSION_UNAVAILABLE',
      }),
    ).toBe(1)
  })

  it('counts closed sessions by a short reason, every one present from the start', async () => {
    const { metrics, value } = setup()
    for (const reason of sessionCloseKinds)
      expect(await value('raditi_browser_sessions_closed_total', { reason })).toBe(0)
    metrics.sessionClosed('expired')
    metrics.sessionClosed('task_done')
    metrics.sessionClosed('task_failed')
    metrics.sessionClosed('crashed')
    expect(await value('raditi_browser_sessions_closed_total', { reason: 'max_age' })).toBe(1)
    expect(await value('raditi_browser_sessions_closed_total', { reason: 'agent' })).toBe(2)
    expect(await value('raditi_browser_sessions_closed_total', { reason: 'error' })).toBe(1)
  })

  it('folds every close reason into the closed list', () => {
    expect(browserCloseReasons.map((reason) => [reason, sessionCloseKind(reason)])).toEqual([
      ['task_done', 'agent'],
      ['task_failed', 'agent'],
      ['task_cancelled', 'client'],
      ['idle', 'idle'],
      ['expired', 'max_age'],
      ['orphaned', 'other'],
      ['shutdown', 'other'],
      ['crashed', 'error'],
    ])
  })

  it('carries no identifier in the labels', async () => {
    const { registry, metrics } = setup()
    metrics.sessionStarted('ok', 1_000)
    metrics.action('web_open', 'ok', 100)
    metrics.sessionClosed('idle')
    const allowed = new Set(['tool', 'result', 'reason', 'le'])
    for (const metric of await registry.getMetricsAsJSON())
      for (const sample of metric.values)
        for (const key of Object.keys(sample.labels)) expect(allowed).toContain(key)
  })
})
