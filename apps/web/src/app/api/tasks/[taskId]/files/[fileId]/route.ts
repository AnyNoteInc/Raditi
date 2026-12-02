import { getTaskFile } from '@/server/task-file'
import { taskFileDependencies } from '@/server/task-file-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** «Скачать» of a file the agent made for the client in the chat (`feed.file`). */
async function get(
  request: Request,
  { params }: { params: Promise<{ taskId: string; fileId: string }> },
): Promise<Response> {
  return getTaskFile(request, await params, taskFileDependencies)
}

export const GET = withRouteMetrics('/api/tasks/[taskId]/files/[fileId]', get)
