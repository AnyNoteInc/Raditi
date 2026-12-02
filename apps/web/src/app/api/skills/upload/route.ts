import { cabinetOnly } from '@/server/cabinet-only'
import { uploadSkill } from '@/server/skill-upload'
import { skillUploadDependencies } from '@/server/skill-upload-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** «Добавить из файла» of the page «Навыки»: a `.zip` or `.skill` (docs/plan/97-skills.md, Нв9). */
const post = cabinetOnly((request: Request) => uploadSkill(request, skillUploadDependencies))

export const POST = withRouteMetrics('/api/skills/upload', post)
