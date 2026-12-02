import { cabinetOnly } from '@/server/cabinet-only'
import { recognizeSpeech } from '@/server/speech'
import { speechDependencies } from '@/server/speech-runtime'
import { withRouteMetrics } from '@/server/request-metrics'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Dictation into the field of a chat (docs/plan/75-chat-input-output.md, ВВ17). */
const post = cabinetOnly((request: Request) => recognizeSpeech(request, speechDependencies))

export const POST = withRouteMetrics('/api/speech', post)
