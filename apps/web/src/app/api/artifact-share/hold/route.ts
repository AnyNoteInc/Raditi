import { artifactSharingOpen } from '@repo/domain/artifacts'

import { env } from '@/env'
import { holdShareToken, MAX_SHARE_BODY_BYTES } from '@/server/artifact-share'
import { withBodyLimit } from '@/server/body-limit'
import { cabinetOnly } from '@/server/cabinet-only'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The token of a link waits for the sign-in (docs/plan/88-artifacts.md, Ар33). */
const post = cabinetOnly(
  withBodyLimit(MAX_SHARE_BODY_BYTES, (request: Request) =>
    holdShareToken(request, artifactSharingOpen(env.web().appEnv)),
  ),
)

export const POST = withRouteMetrics('/api/artifact-share/hold', post)
