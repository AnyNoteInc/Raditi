import { uploadAppearanceImage } from '@/server/appearance-images'
import { appearanceImageDependencies } from '@/server/appearance-images-runtime'
import { cabinetOnly } from '@/server/cabinet-only'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A background picture of the cabinet (docs/plan/109-appearance.md, §E.8). The route skips
// proxy.ts (`config.matcher`) and Traefik's body limit: web reads its 10 MiB itself after checks.
const post = cabinetOnly((request: Request) =>
  uploadAppearanceImage(request, appearanceImageDependencies),
)

export const POST = withRouteMetrics('/api/appearance/images', post)
