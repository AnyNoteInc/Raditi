import { getAvatar } from '@/server/avatar'
import { avatarDependencies } from '@/server/avatar-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function get(
  request: Request,
  { params }: { params: Promise<{ userId: string; filename: string }> },
): Promise<Response> {
  return getAvatar(request, await params, avatarDependencies)
}

export const GET = withRouteMetrics('/api/profile/avatar/[userId]/[filename]', get)
