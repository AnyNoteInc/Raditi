import { getCanvasThumb } from '@/server/canvas-thumb'
import { canvasThumbDependencies } from '@/server/task-file-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A thumbnail of a screen of a canvas (docs/plan/88-artifacts.md, §7.7). */
async function get(
  request: Request,
  { params }: { params: Promise<{ artifactId: string; file: string }> },
): Promise<Response> {
  return getCanvasThumb(request, await params, canvasThumbDependencies)
}

export const GET = withRouteMetrics('/api/artifact-thumbs/[artifactId]/[file]', get)
