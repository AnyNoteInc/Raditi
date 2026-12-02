import { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client'
import type { ProcedureCall, ProcedureObserver } from '@repo/trpc'

import { getMetricsRegistry } from './metrics'

// What web counts of its requests (docs/plan/112-tech-dashboards.md, §3.10): the procedures of
// tRPC, the route handlers of /api, the open SSE streams and the webhooks. Every label comes from
// a closed list — a route template, a procedure of the router, a method, a status class, a code
// of tRPC — never from what a client sent as is, and never an id (spec §19).

/** 5 ms … 30 s: a page query is milliseconds, an upload or a webhook of payments is seconds. */
export const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]

/**
 * The route handlers counted by `withRouteMetrics`, as templates of the App Router. /api/health
 * and /api/metrics are left out: they are probes and scrapes, not traffic. request-metrics.test.ts
 * checks that every other `app/api/** /route.ts` is wrapped under its own template.
 */
export const API_ROUTES = [
  '/api/appearance/images',
  '/api/appearance/images/[userId]/[file]',
  '/api/artifact-exports/[id]',
  '/api/artifact-files/[id]',
  '/api/artifact-frame/[token]',
  '/api/artifact-share/hold',
  '/api/artifact-share/open',
  '/api/artifact-thumbs/[artifactId]/[file]',
  '/api/attachments/[id]',
  '/api/auth/[...all]',
  '/api/documents/[docId]/markdown',
  '/api/git/github/callback',
  '/api/git/github/start',
  '/api/git/gitlab/callback',
  '/api/git/gitlab/start',
  '/api/leads',
  '/api/mcp-oauth/callback',
  '/api/mcp-oauth/start',
  '/api/notifications/[id]',
  '/api/notifications/resubscribe',
  '/api/profile/avatar',
  '/api/profile/avatar/[userId]/[filename]',
  '/api/project-files/[id]',
  '/api/skills/upload',
  '/api/speech',
  '/api/tasks/[taskId]/files/[fileId]',
  '/api/tasks/[taskId]/files/[fileId]/image',
  '/api/tasks/[taskId]/screenshots/[screenshotId]',
  '/api/trpc/[trpc]',
  '/api/webhooks/github',
  '/api/webhooks/gitlab',
  '/api/webhooks/scheduled-runs',
  '/api/webhooks/telegram',
  '/api/webhooks/vk/[communityId]',
  '/api/webhooks/yookassa',
] as const
export type ApiRoute = (typeof API_ROUTES)[number]

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

/** The method as a label: one of the HTTP methods, anything else `OTHER`. */
export function methodLabel(method: string): string {
  const upper = method.toUpperCase()
  return METHODS.has(upper) ? upper : 'OTHER'
}

/** The status as a label: its class, `2xx` … `5xx`. */
export function statusClass(status: number): string {
  if (status >= 200 && status < 300) return '2xx'
  if (status >= 300 && status < 400) return '3xx'
  if (status >= 400 && status < 500) return '4xx'
  return '5xx'
}

/** The senders of the webhooks of web. */
export const WEBHOOK_SOURCES = [
  'telegram',
  'yookassa',
  'github',
  'gitlab',
  'schedule',
  'vk',
] as const
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number]

/** How a webhook ended: taken, refused for a reason, or failed on our side. */
export const WEBHOOK_RESULTS = [
  'accepted',
  'bad_signature',
  'not_found',
  'too_large',
  'bad_request',
  'error',
] as const
export type WebhookResult = (typeof WEBHOOK_RESULTS)[number]

/**
 * The answer of a webhook handler as its result. The handlers speak in statuses alike: 401/403 —
 * a secret, signature or sender that did not match; 404 — the route is off here or names nothing
 * of ours; 413 — a body over the limit; another 4xx — a body that does not parse; 5xx — ours.
 */
export function webhookResult(status: number): WebhookResult {
  if (status >= 200 && status < 300) return 'accepted'
  if (status === 401 || status === 403) return 'bad_signature'
  if (status === 404) return 'not_found'
  if (status === 413) return 'too_large'
  if (status >= 400 && status < 500) return 'bad_request'
  return 'error'
}

/** The SSE streams of web: the signals of a chat and of artifacts. */
const SSE_STREAMS: Record<string, string> = {
  'task.signals': 'task',
  'artifact.signals': 'artifact',
}
const sseStream = (path: string): string => SSE_STREAMS[path] ?? 'other'

const PROCEDURE_KINDS = new Set<string>(['query', 'mutation', 'subscription'])

export interface RequestMetrics {
  /** The observer of the tRPC context; `procedures` — the paths of the router. */
  trpcObserver(procedures: Iterable<string>): ProcedureObserver
  /** A call that never reached a procedure: a path the router does not have. */
  trpcUnknown(type: string, code: string): void
  httpRequest(route: ApiRoute, method: string, status: number, seconds: number): void
  webhook(source: WebhookSource, result: WebhookResult): void
}

export function createRequestMetrics(registry: Registry): RequestMetrics {
  const registers = [registry]
  const trpcCalls = new Counter({
    name: 'raditi_trpc_calls_total',
    help: 'tRPC calls by procedure, type and result code (OK or the TRPCError code)',
    labelNames: ['procedure', 'type', 'code'] as const,
    registers,
  })
  const trpcDuration = new Histogram({
    name: 'raditi_trpc_duration_seconds',
    help: 'Duration of tRPC calls; of a subscription, its start',
    labelNames: ['procedure', 'type'] as const,
    buckets: DURATION_BUCKETS,
    registers,
  })
  const httpRequests = new Counter({
    name: 'raditi_http_requests_total',
    help: 'Requests to the API route handlers by route template, method and status class',
    labelNames: ['route', 'method', 'status'] as const,
    registers,
  })
  const httpDuration = new Histogram({
    name: 'raditi_http_request_duration_seconds',
    help: 'Duration of the API route handlers until the response is returned',
    labelNames: ['route', 'method'] as const,
    buckets: DURATION_BUCKETS,
    registers,
  })
  const sseStreams = new Gauge({
    name: 'raditi_sse_streams',
    help: 'Open SSE streams by stream (task signals, artifact signals)',
    labelNames: ['stream'] as const,
    registers,
  })
  for (const stream of new Set(Object.values(SSE_STREAMS))) sseStreams.set({ stream }, 0)
  const webhooks = new Counter({
    name: 'raditi_webhooks_total',
    help: 'Webhooks received by source and result',
    labelNames: ['source', 'result'] as const,
    registers,
  })

  const kind = (type: string) => (PROCEDURE_KINDS.has(type) ? type : 'unknown')

  return {
    trpcObserver(procedures) {
      const known = new Set(procedures)
      const procedure = (path: string) => (known.has(path) ? path : 'unknown')
      return {
        called({ path, type, code, seconds }: ProcedureCall) {
          const labels = { procedure: procedure(path), type: kind(type) }
          trpcCalls.inc({ ...labels, code })
          trpcDuration.observe(labels, seconds)
        },
        streamOpened(path) {
          const stream = sseStream(path)
          sseStreams.inc({ stream })
          let open = true
          return () => {
            if (!open) return
            open = false
            sseStreams.dec({ stream })
          }
        },
      }
    },
    trpcUnknown(type, code) {
      trpcCalls.inc({ procedure: 'unknown', type: kind(type), code })
    },
    httpRequest(route, method, status, seconds) {
      const m = methodLabel(method)
      httpRequests.inc({ route, method: m, status: statusClass(status) })
      httpDuration.observe({ route, method: m }, seconds)
    },
    webhook(source, result) {
      webhooks.inc({ source, result })
    },
  }
}

// One set per process, on the registry of /api/metrics; kept on globalThis like the registry so a
// reload in dev does not register the same names twice.
const globalForRequests = globalThis as typeof globalThis & {
  __raditiWebRequestMetrics?: RequestMetrics
}

export function requestMetrics(): RequestMetrics {
  globalForRequests.__raditiWebRequestMetrics ??= createRequestMetrics(getMetricsRegistry())
  return globalForRequests.__raditiWebRequestMetrics
}

/**
 * A route handler counted under its template: requests by method and status class, and the time
 * until the response is returned (of a stream — until its headers). A handler that throws is
 * counted as 5xx and the error goes on.
 */
export function withRouteMetrics<Rest extends unknown[]>(
  route: ApiRoute,
  handler: (request: Request, ...rest: Rest) => Response | Promise<Response>,
  metrics: () => RequestMetrics = requestMetrics,
): (request: Request, ...rest: Rest) => Promise<Response> {
  return async (request, ...rest) => {
    const started = performance.now()
    let status = 500
    try {
      const response = await handler(request, ...rest)
      status = response.status
      return response
    } finally {
      metrics().httpRequest(route, request.method, status, (performance.now() - started) / 1000)
    }
  }
}

/** A webhook handler counted by its sender and result (`webhookResult` of its status). */
export function withWebhookMetrics<Rest extends unknown[]>(
  source: WebhookSource,
  handler: (request: Request, ...rest: Rest) => Response | Promise<Response>,
  metrics: () => RequestMetrics = requestMetrics,
): (request: Request, ...rest: Rest) => Promise<Response> {
  return async (request, ...rest) => {
    let result: WebhookResult = 'error'
    try {
      const response = await handler(request, ...rest)
      result = webhookResult(response.status)
      return response
    } finally {
      metrics().webhook(source, result)
    }
  }
}
