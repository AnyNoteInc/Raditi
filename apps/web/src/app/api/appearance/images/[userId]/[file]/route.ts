import { getAppearanceImage } from '@/server/appearance-images'
import { appearanceImageDependencies } from '@/server/appearance-images-runtime'
import { cabinetOnly } from '@/server/cabinet-only'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The proxy answers 404 on the domain of pages already; cabinetOnly keeps that if the matcher moves.
const get = cabinetOnly(
  async (
    request: Request,
    { params }: { params: Promise<{ userId: string; file: string }> },
  ): Promise<Response> => getAppearanceImage(request, await params, appearanceImageDependencies),
)

export const GET = withRouteMetrics('/api/appearance/images/[userId]/[file]', get)
