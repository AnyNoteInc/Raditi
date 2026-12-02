import { uploadAttachment } from '@/server/attachment-upload'
import { attachmentUploadDependencies } from '@/server/attachment-upload-runtime'
import { cabinetOnly } from '@/server/cabinet-only'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The bytes of a file announced by `attachment.start` (docs/plan/57-browser-tasks.md, Б26). */
const put = cabinetOnly(async (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  uploadAttachment(request, await params, attachmentUploadDependencies),
)

export const PUT = withRouteMetrics('/api/attachments/[id]', put)
