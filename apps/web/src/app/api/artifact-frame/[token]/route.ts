import { artifactEditFrame } from '@/server/artifact-frame'
import { artifactFrameDependencies } from '@/server/artifact-frame-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The edit frame of a screen of a canvas, a slide or a picture (docs/plan/88-artifacts.md, Ар9): no script runs in it, ever. */
async function get(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  return artifactEditFrame(request, (await params).token, artifactFrameDependencies)
}

export const GET = withRouteMetrics('/api/artifact-frame/[token]', get)
