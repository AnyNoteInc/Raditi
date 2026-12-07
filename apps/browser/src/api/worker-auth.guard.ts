import { createBearerTokenGuard } from '@repo/service-runtime'

import { WORKER_TOKEN } from './api.tokens.ts'

/**
 * `Authorization: Bearer <BROWSER_WORKER_TOKEN>` on every call of the worker's API: core, mcp and
 * the stream gateway hold the token, nobody else. Compared in constant time; a refusal says 401
 * and nothing about why.
 */
export const WorkerTokenGuard = createBearerTokenGuard(WORKER_TOKEN)
