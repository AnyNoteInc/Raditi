import { uploadArtifactFile } from '@/server/artifact-file'
import { artifactFileDependencies } from '@/server/artifact-file-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The bytes of a picture or a font of an artifact (docs/plan/88-artifacts.md, Ар12). */
async function put(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return uploadArtifactFile(request, await params, artifactFileDependencies)
}

export const PUT = withRouteMetrics('/api/artifact-files/[id]', put)
