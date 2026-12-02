import { finishSignIn } from '@/server/mcp-sign-in'
import { mcpSignInDependencies } from '@/server/mcp-sign-in-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'

/** The return of the owner from the server of sign-in (docs/plan/81-mcp-server-credentials.md). */
function get(request: Request) {
  return finishSignIn(request, mcpSignInDependencies)
}

export const GET = withRouteMetrics('/api/mcp-oauth/callback', get)
