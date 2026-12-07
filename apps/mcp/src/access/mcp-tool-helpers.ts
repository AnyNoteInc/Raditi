import type { McpContext } from '@rekog/mcp-nest'

import { mcpCanonicalJson } from '../common/canonical-json.ts'
import type { McpTurnAccess } from './mcp-access.ts'
import { MCP_REQUEST_ACCESS, type McpRequest } from './mcp-request.ts'

// What every tool of the app shares (docs/plan/115-codebase-reduction.md, 2.1): the access of the
// turn, its answer as text, the refusal of authorization and the usual hints. Each answer keeps
// the shape its tools always had: the agent and the driver read them.

export interface McpToolResult {
  isError?: true
  content: { type: 'text'; text: string }[]
}

const textResult = (text: string): McpToolResult => ({ content: [{ type: 'text', text }] })
const errorResult = (text: string): McpToolResult => ({
  isError: true,
  content: [{ type: 'text', text }],
})

/** The request carries no access of a turn: McpAuthGuard admitted none. */
export const mcpUnauthorized = errorResult('MCP authorization is required')

export const mcpScopeOf = (context: McpContext): McpTurnAccess | undefined =>
  context.getRawRequest<McpRequest>()?.[MCP_REQUEST_ACCESS]

/** What the agent reads: the canonical JSON of the value. */
export const mcpJsonResult = (value: unknown) => textResult(mcpCanonicalJson(value))

/** The platform's refusal (`mcpToolRefusalBody`): `ok: false` tells the driver its code. */
export const mcpRefusalResult = (code: string, message: string) =>
  errorResult(JSON.stringify({ ok: false, code, message }))

/** An answer that says `ok` itself, kept whole either way (mail, schedule, vk). */
export const mcpAnswerResult = (answer: { ok: boolean }) =>
  answer.ok ? mcpJsonResult(answer) : errorResult(JSON.stringify(answer))

/** A value, or a refusal of its code and words (appearance, memory, pages, repo). */
export const mcpValueResult = (
  answer: { ok: true; value: unknown } | { ok: false; code: string; message: string },
) =>
  answer.ok
    ? mcpJsonResult(answer.value)
    : errorResult(JSON.stringify({ code: answer.code, message: answer.message }))

/** Runs a tool with the access of the turn; without one it answers mcpUnauthorized. */
export async function runMcpTool<Answer>(
  context: McpContext,
  resultOf: (answer: Answer) => McpToolResult,
  run: (scope: McpTurnAccess) => Promise<Answer>,
): Promise<McpToolResult> {
  const scope = mcpScopeOf(context)
  return scope ? resultOf(await run(scope)) : mcpUnauthorized
}

/** A read of the platform's own data. */
export const mcpReads = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** A change of the platform's own data. */
export const mcpWrites = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}
