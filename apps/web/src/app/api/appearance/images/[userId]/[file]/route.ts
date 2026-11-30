import { getAppearanceImage } from '@/server/appearance-images'
import { appearanceImageDependencies } from '@/server/appearance-images-runtime'
import { cabinetOnly } from '@/server/cabinet-only'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The proxy answers 404 on the domain of pages already; cabinetOnly keeps that if the matcher moves.
export const GET = cabinetOnly(
  async (
    request: Request,
    { params }: { params: Promise<{ userId: string; file: string }> },
  ): Promise<Response> => getAppearanceImage(request, await params, appearanceImageDependencies),
)
