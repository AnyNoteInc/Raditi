import { getDocumentMarkdown } from '@/server/document-markdown'
import { documentMarkdownDependencies } from '@/server/document-markdown-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** «Скачать .md» of a document the agent wrote (docs/plan/69-pages.md, Ст12). */
async function get(
  request: Request,
  { params }: { params: Promise<{ docId: string }> },
): Promise<Response> {
  return getDocumentMarkdown(request, await params, documentMarkdownDependencies)
}

export const GET = withRouteMetrics('/api/documents/[docId]/markdown', get)
