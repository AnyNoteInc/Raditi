import { withBodyLimit } from '@/server/body-limit'
import { MAX_MCP_SIGN_IN_BODY_BYTES, startSignIn } from '@/server/mcp-sign-in'
import { mcpSignInDependencies } from '@/server/mcp-sign-in-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'

/** The start of a sign-in to an MCP server (docs/plan/81-mcp-server-credentials.md, §3.4). */
const post = withBodyLimit(MAX_MCP_SIGN_IN_BODY_BYTES, (request) =>
  startSignIn(request, mcpSignInDependencies),
)

export const POST = withRouteMetrics('/api/mcp-oauth/start', post)
