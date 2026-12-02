import { deleteAvatar, uploadAvatar } from '@/server/avatar'
import { avatarDependencies } from '@/server/avatar-runtime'
import { cabinetOnly } from '@/server/cabinet-only'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const post = cabinetOnly((request: Request) => uploadAvatar(request, avatarDependencies))

const remove = cabinetOnly((request: Request) => deleteAvatar(request, avatarDependencies))

export const POST = withRouteMetrics('/api/profile/avatar', post)
export const DELETE = withRouteMetrics('/api/profile/avatar', remove)
