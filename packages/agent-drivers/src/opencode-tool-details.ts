import {
  agentOutputLimits,
  redactBrowserAddress,
  toolCallCodeSchema,
  toolCallHostSchema,
  type ToolCallCode,
} from '@repo/domain'

import { count, object, parseJsonObject, type JsonObject } from './jsonl.ts'
import { mcpToolPrefix } from './opencode-mcp.ts'

/**
 * Operator-only details of a finished tool part of the pinned CLI
 * (docs/plan/101-harness-reliability.md, С1, ОН12): why it went wrong, how long it ran, the host
 * a page was fetched from. The JSONL comes from the sandbox and is untrusted: every value is read
 * through a closed dictionary or a strict pattern, and nothing else of the text is kept.
 *
 * What 1.18.34 prints (checked against its source and the recorded G1 turns):
 * - a failed call — `status: "error"` with `error`, the message of what the tool threw: webfetch's
 *   «Request timed out», the HTTP client's status error, the MCP client's error of a refused
 *   request (the platform answers a malformed call with HTTP 400 «Invalid MCP request»);
 * - an MCP result with `isError` is an error too: the CLI's MCP tool throws the text of the result
 *   (its text items joined by new lines, «MCP tool returned an error» when there is none), and the
 *   part is `error` with that text as `error` — on the platform's refusal, the JSON of
 *   `{ ok: false, code, message }` (`mcpToolRefusalBody`) or of `{ code, message }` of the families
 *   that answer without `ok` (artifacts, memory, pages…). Seen by `pnpm verify:turn-eval` (plan
 *   102, И1) and in the 1.18.34 bundle; a `completed` part with such an output is read as well;
 * - a tool the model named and the CLI does not have, or arguments the tool's schema refused —
 *   the CLI's own `invalid` tool, `completed`, with the model's tool name and the error in `input`;
 * - `time.start` and `time.end` in milliseconds.
 *
 * OpenCode 2.4.2 prints the same `state` (`error` as text, `time`), but a tool the model named and
 * the CLI does not have is a failed part under that name: «No tool named "…" is currently
 * available» (docs/plan/105-opencode-v2-spike.md, point 2).
 *
 * The host is read only for webfetch and the platform's page reader `read_page` (plan 101, К1):
 * both fetch a public page, and the host alone tells the facts of the turn which links were opened.
 * A tool of the cloud browser (`web_*`) gets no host and nothing of its input: its addresses and
 * what it typed are never stored (spec §8).
 */
export type ToolCallDetails = { code?: string; durationMs?: number; host?: string }

/** The tools whose fetched host is kept: webfetch and the platform's page reader (К1). */
const HOST_TOOLS: ReadonlySet<string> = new Set(['webfetch', `${mcpToolPrefix}read_page`])

/** Only the head of an error is read: a status or a timeout is named at its start. */
const ERROR_HEAD = 600
/** A challenge page is short once the CLI turned it into text; a long page is content. */
const CHALLENGE_PAGE_MAX = 8000
/** The platform's refusal is a short JSON object; a longer answer is the tool's content. */
const REFUSAL_MAX = 4000

const HTTP_STATUS = [
  // undici, fetch wrappers, the MCP SDK: «HTTP 404», «status code 404», «status: 404»
  /\b(?:HTTP|status(?: code)?)[\s:]*\(?([1-5]\d\d)\b/i,
  // Effect's HTTP client: «StatusCode error (404 GET https://…)»
  /\(([1-5]\d\d) [A-Z]{3,7} /,
]
const TIMEOUT = /\btimed? ?out\b|\btimeout\b|\bMCP error -32001\b/i
/** The platform's answer to a malformed MCP request, and the JSON-RPC codes of invalid input. */
const MCP_INVALID = /\bInvalid MCP request\b|\bMCP error -326(?:00|02)\b/
/** What the CLI's `invalid` tool says of a tool it does not have (1.18.34). */
const UNKNOWN_TOOL = /^Model tried to call unavailable tool\b/
/** What OpenCode 2.4.2 answers a call of a tool it does not have. */
const NO_TOOL = /^No tool named "[^"\n]{1,256}" is currently available\b/
/** Marks of an anti-bot page, not words an article about one would carry in its text. */
const CHALLENGE =
  /Just a moment\.\.\.|Attention Required! \| Cloudflare|cf-chl-|challenge-platform|Checking your browser before accessing|DDoS-Guard|showcaptcha|smartcaptcha|g-recaptcha|h-captcha|Are you a robot\?|Подтвердите, что запросы отправляли вы/i

const HTTP_CODES: Readonly<Record<string, ToolCallCode>> = {
  '403': 'http_403',
  '404': 'http_404',
  '429': 'http_429',
}

function httpStatus(text: string): string | undefined {
  for (const pattern of HTTP_STATUS) {
    const status = pattern.exec(text)?.[1]
    if (status !== undefined) return status
  }
  return undefined
}

/** A code of the closed set, or a code a platform tool answered with; nothing else. */
function checkedCode(value: unknown): string | undefined {
  const parsed = toolCallCodeSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/** The host of a fetched address, as the agent may read it; never a path, a query or a user. */
export function fetchedHost(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192) return undefined
  let host: string
  try {
    host = new URL(redactBrowserAddress(value)).hostname
  } catch {
    return undefined
  }
  const parsed = toolCallHostSchema.safeParse(host.replace(/\.$/, ''))
  return parsed.success ? parsed.data : undefined
}

function failedCallCode(error: string, mcp: boolean): ToolCallCode | undefined {
  const head = error.slice(0, ERROR_HEAD)
  const status = httpStatus(head)
  if (status !== undefined && HTTP_CODES[status]) return HTTP_CODES[status]
  if (TIMEOUT.test(head)) return 'timeout'
  if (mcp && (status === '400' || MCP_INVALID.test(head))) return 'mcp_invalid'
  return undefined
}

/**
 * The code of the platform's refusal (`mcpToolRefusalBody` in apps/mcp): `{ ok: false, code }`.
 * A successful answer may carry a field `code` of its own, so a completed call needs `ok: false`;
 * the text of a failed call is the refusal itself, so there `ok` may be missing — but never `true`.
 */
function refusalCode(text: unknown, failed: boolean): string | undefined {
  if (typeof text !== 'string' || text.length > REFUSAL_MAX) return undefined
  const body = parseJsonObject(text.trim())
  if (body === undefined) return undefined
  if (body.ok === false || (failed && body.ok === undefined)) return checkedCode(body.code)
  return undefined
}

function fetchedPageCode(output: unknown): ToolCallCode | undefined {
  if (typeof output !== 'string') return undefined
  if (output.trim() === '') return 'empty'
  if (output.length <= CHALLENGE_PAGE_MAX && CHALLENGE.test(output)) return 'captcha'
  return undefined
}

function codeOf(tool: string, state: JsonObject): string | undefined {
  const input = object(state.input)
  if (tool === 'invalid') {
    if (typeof input?.error === 'string' && UNKNOWN_TOOL.test(input.error)) return 'unknown_tool'
    return typeof input?.tool === 'string' && input.tool.startsWith(mcpToolPrefix)
      ? 'mcp_invalid'
      : undefined
  }
  const mcp = tool.startsWith(mcpToolPrefix)
  if (state.status === 'error') {
    if (typeof state.error !== 'string') return undefined
    if (NO_TOOL.test(state.error)) return 'unknown_tool'
    return (mcp ? refusalCode(state.error, true) : undefined) ?? failedCallCode(state.error, mcp)
  }
  if (mcp) return refusalCode(state.output, false)
  if (tool === 'webfetch') return fetchedPageCode(state.output)
  return undefined
}

function durationOf(state: JsonObject): number | undefined {
  const time = object(state.time)
  const start = count(time?.start)
  const end = count(time?.end)
  if (start === undefined || end === undefined || end < start) return undefined
  const duration = end - start
  return duration <= agentOutputLimits.toolDurationMs ? duration : undefined
}

/** The details of a finished tool part; `tool` is the name as the CLI printed it. */
export function toolCallDetails(tool: string, state: JsonObject): ToolCallDetails {
  const code = codeOf(tool, state)
  const durationMs = durationOf(state)
  const host = HOST_TOOLS.has(tool) ? fetchedHost(object(state.input)?.url) : undefined
  return {
    ...(code === undefined ? {} : { code }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(host === undefined ? {} : { host }),
  }
}
