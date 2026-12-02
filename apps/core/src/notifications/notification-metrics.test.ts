import { Registry } from '@prometheus-io/client'
import { describe, expect, it } from 'vitest'

import { notificationMetrics } from './notification-metrics.ts'

describe('notificationMetrics', () => {
  it('counts by channel and result into one counter, whoever counts', async () => {
    const registry = new Registry()
    notificationMetrics(registry)('email', 'ok')
    notificationMetrics(registry)('email', 'ok')
    notificationMetrics(registry)('push', 'error')
    notificationMetrics(null)('telegram', 'ok')
    const text = await registry.metrics()
    expect(text).toContain('raditi_notifications_total{channel="email",result="ok"} 2')
    expect(text).toContain('raditi_notifications_total{channel="push",result="error"} 1')
    expect(text).not.toContain('channel="telegram"')
  })
})
