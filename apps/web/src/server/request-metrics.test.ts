import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Registry } from '@prometheus-io/client'
import { describe, expect, it } from 'vitest'

import {
  API_ROUTES,
  createRequestMetrics,
  methodLabel,
  statusClass,
  webhookResult,
  withRouteMetrics,
  withWebhookMetrics,
} from './request-metrics'

const fresh = () => {
  const registry = new Registry()
  return { registry, metrics: createRequestMetrics(registry) }
}

const text = (registry: Registry) => registry.metrics()

describe('the procedures of tRPC', () => {
  it('counts a call under its procedure, kind and code, and times it', async () => {
    const { registry, metrics } = fresh()
    const observer = metrics.trpcObserver(['task.list', 'task.create'])
    observer.called({ path: 'task.list', type: 'query', code: 'OK', seconds: 0.02 })
    observer.called({ path: 'task.create', type: 'mutation', code: 'FORBIDDEN', seconds: 0.2 })

    const out = await text(registry)
    expect(out).toContain('raditi_trpc_calls_total{procedure="task.list",type="query",code="OK"} 1')
    expect(out).toContain(
      'raditi_trpc_calls_total{procedure="task.create",type="mutation",code="FORBIDDEN"} 1',
    )
    expect(out).toContain(
      'raditi_trpc_duration_seconds_bucket{le="0.025",procedure="task.list",type="query"} 1',
    )
    expect(out).toContain(
      'raditi_trpc_duration_seconds_bucket{le="30",procedure="task.create",type="mutation"} 1',
    )
  })

  it('never labels a path the router does not have', async () => {
    const { registry, metrics } = fresh()
    metrics
      .trpcObserver(['task.list'])
      .called({ path: 'task.list/../x', type: 'query', code: 'OK', seconds: 0 })
    metrics.trpcUnknown('unknown', 'NOT_FOUND')
    metrics.trpcUnknown('query', 'NOT_FOUND')

    const out = await text(registry)
    expect(out).not.toContain('task.list/../x')
    expect(out).toContain('raditi_trpc_calls_total{procedure="unknown",type="query",code="OK"} 1')
    expect(out).toContain(
      'raditi_trpc_calls_total{procedure="unknown",type="unknown",code="NOT_FOUND"} 1',
    )
    expect(out).toContain(
      'raditi_trpc_calls_total{procedure="unknown",type="query",code="NOT_FOUND"} 1',
    )
  })

  it('keeps the open SSE streams by stream; closing twice counts once', async () => {
    const { registry, metrics } = fresh()
    expect(await text(registry)).toContain('raditi_sse_streams{stream="task"} 0')
    const observer = metrics.trpcObserver(['task.signals', 'artifact.signals'])
    const closeTask = observer.streamOpened('task.signals')
    observer.streamOpened('task.signals')
    observer.streamOpened('artifact.signals')
    closeTask()
    closeTask()

    const out = await text(registry)
    expect(out).toContain('raditi_sse_streams{stream="task"} 1')
    expect(out).toContain('raditi_sse_streams{stream="artifact"} 1')
  })
})

describe('the route handlers', () => {
  it('labels a method from a closed list and a status by its class', () => {
    expect(methodLabel('get')).toBe('GET')
    expect(methodLabel('BREW')).toBe('OTHER')
    expect([200, 204, 302, 404, 413, 500, 503].map(statusClass)).toEqual([
      '2xx',
      '2xx',
      '3xx',
      '4xx',
      '4xx',
      '5xx',
      '5xx',
    ])
  })

  it('counts a request under the template of its route, never its path', async () => {
    const { registry, metrics } = fresh()
    const handler = withRouteMetrics(
      '/api/tasks/[taskId]/files/[fileId]',
      () => new Response(null, { status: 404 }),
      () => metrics,
    )
    const id = '7d1c1f9e-5d2a-4a59-9b8e-0c1b2a3d4e5f'
    const res = await handler(new Request(`http://localhost/api/tasks/${id}/files/${id}`))

    expect(res.status).toBe(404)
    const out = await text(registry)
    expect(out).toContain(
      'raditi_http_requests_total{route="/api/tasks/[taskId]/files/[fileId]",method="GET",status="4xx"} 1',
    )
    expect(out).toContain('raditi_http_request_duration_seconds_count')
    expect(out).not.toContain(id)
  })

  it('counts a handler that throws as 5xx and lets the error go on', async () => {
    const { registry, metrics } = fresh()
    const handler = withRouteMetrics(
      '/api/leads',
      () => Promise.reject(new Error('boom')),
      () => metrics,
    )
    await expect(
      handler(new Request('http://localhost/api/leads', { method: 'POST' })),
    ).rejects.toThrow('boom')
    expect(await text(registry)).toContain(
      'raditi_http_requests_total{route="/api/leads",method="POST",status="5xx"} 1',
    )
  })

  it('passes the context of a dynamic route on', async () => {
    const { metrics } = fresh()
    const handler = withRouteMetrics(
      '/api/attachments/[id]',
      async (_request: Request, { params }: { params: Promise<{ id: string }> }) =>
        Response.json(await params),
      () => metrics,
    )
    const res = await handler(new Request('http://localhost/'), {
      params: Promise.resolve({ id: 'a' }),
    })
    expect(await res.json()).toEqual({ id: 'a' })
  })
})

describe('the webhooks', () => {
  it('reads the result from the status of the handler', () => {
    expect([200, 202, 401, 403, 404, 413, 400, 500, 503].map(webhookResult)).toEqual([
      'accepted',
      'accepted',
      'bad_signature',
      'bad_signature',
      'not_found',
      'too_large',
      'bad_request',
      'error',
      'error',
    ])
  })

  it('counts by source and result; a thrown error is an error', async () => {
    const { registry, metrics } = fresh()
    const metered = (status: number) =>
      withWebhookMetrics(
        'yookassa',
        () => new Response(null, { status }),
        () => metrics,
      )
    await metered(200)(new Request('http://localhost/', { method: 'POST' }))
    await metered(403)(new Request('http://localhost/', { method: 'POST' }))
    const failing = withWebhookMetrics(
      'telegram',
      () => Promise.reject(new Error('down')),
      () => metrics,
    )
    await expect(failing(new Request('http://localhost/', { method: 'POST' }))).rejects.toThrow()

    const out = await text(registry)
    expect(out).toContain('raditi_webhooks_total{source="yookassa",result="accepted"} 1')
    expect(out).toContain('raditi_webhooks_total{source="yookassa",result="bad_signature"} 1')
    expect(out).toContain('raditi_webhooks_total{source="telegram",result="error"} 1')
  })
})

describe('every route handler of /api', () => {
  const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'api')
  const routeFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? routeFiles(join(dir, entry.name))
        : entry.name === 'route.ts'
          ? [join(dir, entry.name)]
          : [],
    )
  const routes = routeFiles(apiDir).map((file) => ({
    file,
    template: `/api/${relative(apiDir, dirname(file)).split(sep).join('/')}`,
  }))
  const unmetered = new Set(['/api/health', '/api/metrics'])

  it('is counted under its own template, the probes and the scrape aside', () => {
    const metered = routes.filter(({ template }) => !unmetered.has(template))
    expect(metered.map(({ template }) => template).sort()).toEqual([...API_ROUTES].sort())
    for (const { file, template } of metered) {
      const source = readFileSync(file, 'utf8')
      // No method is exported but through the wrapper.
      expect(source, template).not.toMatch(/^export (async )?function [A-Z]+\(/m)
      const exported = [...source.matchAll(/^export const ([A-Z]+) = ([\s\S]*?)\n(?=\S|$)/gm)]
      const reexported = /^export \{ (.*) \}$/m.exec(source)
      expect(exported.length > 0 || reexported !== null, template).toBe(true)
      const wrapped = `withRouteMetrics('${template}', `
      for (const [, , value] of exported)
        expect((value ?? '').replace(/\(\s+'/, "('").replace(/',\s+/, "', "), template).toMatch(
          new RegExp(`^${wrapped.replace(/[[\]./()]/g, '\\$&')}`),
        )
      if (reexported) expect(source, template).toContain(wrapped)
      if (template.startsWith('/api/webhooks/'))
        expect(source, template).toContain('withWebhookMetrics(')
    }
  })
})
