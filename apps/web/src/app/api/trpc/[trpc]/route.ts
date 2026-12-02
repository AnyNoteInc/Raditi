import { appRouter, createContext, type ProcedureObserver } from '@repo/trpc'
import type { TRPCError } from '@trpc/server'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'

import { env } from '@/env'
import { MAX_TRPC_BODY_BYTES, withBodyLimit } from '@/server/body-limit'
import { builtinMcpServices } from '@/server/builtin-mcp-services'
import { chatServices } from '@/server/chat-services'
import { mcpServerServices } from '@/server/mcp-servers'
import { withOriFactHeader } from '@/server/ori-fact-header'
import { gitServices } from '@/server/git-services'
import { paymentShop } from '@/server/payment-shop'
import { requestMetrics, withRouteMetrics } from '@/server/request-metrics'
import { skillServices } from '@/server/skill-services'
import { refusedCrossOriginPost } from '@/server/trpc-origin'
import { MAX_BATCH_SIZE } from '@/trpc/batch'

export const runtime = 'nodejs'

/**
 * What a failed procedure leaves in the log. Expected failures (validation, auth, a refusal of
 * the domain) are the client's business. The rest is ours: an unexpected failure, and the
 * failure a refusal was made of — the payment shop that did not take a request is «payments
 * are unavailable» for the customer and its own error for us.
 */
function failureToLog(error: TRPCError): unknown {
  if (error.code === 'INTERNAL_SERVER_ERROR') return error.cause ?? error
  return error.cause?.cause
}

/** APP_URL, or null when the settings do not parse. */
function appUrl(): string | null {
  try {
    return env.web().appUrl
  } catch {
    return null
  }
}

// The fetch adapter of tRPC reads a body whole and has no limit of its own. A POST of another
// origin — a published page is the same site as the cabinet — is refused first (plan 69, Ст3).
// An action with a fact of the ORI names it to the edge in its answer (88.16а-2).
// Every call of a procedure is counted under its path in the router; a path the router does not
// have — a client can send any — reaches no procedure and is counted once as `unknown`.
const procedures = Object.keys(appRouter._def.procedures)
const isProcedure = (path: string | undefined) =>
  path !== undefined && Object.hasOwn(appRouter._def.procedures, path)
let observer: ProcedureObserver | undefined
const procedureObserver = (): ProcedureObserver =>
  (observer ??= requestMetrics().trpcObserver(procedures))

const serve = withOriFactHeader((req) => {
  const app = appUrl()
  // Without the settings the origin cannot be checked: a POST is not taken unchecked.
  if (app === null && req.method === 'POST')
    return Promise.resolve(new Response(null, { status: 503 }))
  if (app !== null && refusedCrossOriginPost(req, app))
    return Promise.resolve(new Response(null, { status: 403 }))
  return fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    maxBatchSize: MAX_BATCH_SIZE,
    createContext: () =>
      createContext({
        headers: req.headers,
        billing: paymentShop(),
        chat: chatServices(),
        mcpServers: mcpServerServices(),
        git: gitServices(),
        skills: skillServices(),
        builtinMcp: builtinMcpServices(),
        observer: procedureObserver(),
      }),
    onError: ({ path, error, type }) => {
      if (!isProcedure(path)) requestMetrics().trpcUnknown(type, error.code)
      const failure = failureToLog(error)
      if (failure === undefined) return
      console.error(`[trpc] ${type} ${path ?? '<unknown>'} failed`, failure)
    },
  })
})

const handler = withBodyLimit(MAX_TRPC_BODY_BYTES, serve)

const metered = withRouteMetrics('/api/trpc/[trpc]', handler)

export { metered as GET, metered as POST }
