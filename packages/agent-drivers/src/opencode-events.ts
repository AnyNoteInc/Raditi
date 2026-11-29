import {
  agentOutputLimits,
  clipCommandOutput,
  SANDBOX_WORKDIR,
  type AgentEvent,
} from '@repo/domain'

import {
  count,
  events,
  failed,
  message,
  nativeSessionId,
  object,
  parseJsonObject,
  reasoning as reasoningEvents,
  text,
  type JsonObject,
} from './jsonl.ts'
import { platformToolName } from './opencode-mcp.ts'
import { todoListEvents } from './opencode-todo.ts'
import { toolCallDetails } from './opencode-tool-details.ts'

// `opencode run --format json` of the pinned 2.4.2 (docs/plan/105-opencode-v2-spike.md): one row
// per finished part.
//   step_start, reasoning (with `--thinking`), text, tool_use (a tool part that is completed or
//   failed; a completed `todowrite` is read as the agent's to-do list), step_finish, error, retry
//   (the CLI asks the provider again), background_wait (it waits for a helper) — and the wrapper's
//   `raditi_draft` of a part not finished yet
// The CLI prints no end-of-turn row. A step that ends with `stop` is followed by more steps when
// the CLI compacts the context or a helper of the turn reports back, and an answer cut at its
// output limit is continued by the CLI itself. Every failure ends with an `error` row and exit
// code 1. So `completed` here means «an answer step ended», and whether the turn has a result is
// decided over all events of the turn (extractOpencodeResult in opencode.ts).

const KIND = /^[A-Za-z][A-Za-z.-]{0,39}$/
const REFUSAL_CODE = /^[a-z0-9_]{1,64}$/

/**
 * The code and the message of a refusal the gateway or the provider answered with. It reaches
 * the row as JSON text: the response body of a refused request, or the `error` object of a
 * stream. Nothing else of that text is read.
 */
function refusal(value: unknown): { code?: string; message?: string } {
  if (typeof value !== 'string' || !value.startsWith('{')) return {}
  const parsed = parseJsonObject(value)
  const body = object(parsed?.error) ?? parsed
  return {
    ...(typeof body?.code === 'string' && REFUSAL_CODE.test(body.code) ? { code: body.code } : {}),
    ...(typeof body?.message === 'string' ? { message: body.message } : {}),
  }
}

/**
 * An `error` row of OpenCode 2: `type` (provider.invalid-request, provider.auth, provider.quota,
 * provider.internal, provider.invalid-output, provider.content-filter, output-limit…), `message`,
 * the HTTP `status` and the `response.body` of a refused request — the gateway's refusal, or the
 * `error` object of a stream. The wrapper's own failure keeps the older shape (`name`,
 * `data.message`). The reason names the kind, the HTTP status and the refusal code for the
 * operator; the address of the gateway, response headers and the body itself stay out of it.
 */
function failure(error: JsonObject | undefined): AgentEvent[] {
  const data = object(error?.data)
  const kind = error?.type ?? error?.name
  const name = typeof kind === 'string' && KIND.test(kind) ? kind : undefined
  const status = count(error?.status) ?? count(data?.statusCode)
  const fromBody = refusal(object(error?.response)?.body ?? data?.responseBody)
  const message = error?.message ?? data?.message
  const fromStream = refusal(message)
  const code = fromBody.code ?? fromStream.code
  const detail =
    fromBody.message ?? fromStream.message ?? (typeof message === 'string' ? message : '')
  const head = [name, status, code].filter((part) => part !== undefined).join(' ')
  return failed([head, detail].filter((part) => part !== '').join(': '))
}

/**
 * A path inside the working copy, relative to it; anything else is not a change of the site.
 * OpenCode 2 takes a relative path from the model as it is: relative to the working copy.
 */
function workspaceFile(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '') return
  if (value.startsWith('/') && !value.startsWith(`${SANDBOX_WORKDIR}/`)) return
  const path = value.startsWith('/') ? value.slice(SANDBOX_WORKDIR.length + 1) : value
  if (
    path.length === 0 ||
    path.length > agentOutputLimits.path ||
    path.includes('\\') ||
    [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    path.split('/').some((part) => part === '..' || part === '.' || part === '')
  )
    return
  return path
}

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined
const REPAIR = /^<tool-repair>[\s\S]*<\/tool-repair>$/
/** The texts of a tool's answer in OpenCode 2, without the CLI's own note that it ran another tool. */
function commandOutput(content: unknown): string | undefined {
  if (!Array.isArray(content)) return
  const texts = content
    .map((item) => object(item))
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item!.text as string)
    .filter((each) => !REPAIR.test(each.trim()))
  return texts.length ? texts.join('\n') : undefined
}

function toolEvents(part: JsonObject): AgentEvent[] {
  const state = object(part.state)
  const tool = text(part.tool, agentOutputLimits.tool)
  if (tool === undefined || !state || (state.status !== 'completed' && state.status !== 'error'))
    return []
  const input = object(state.input)
  // OpenCode 2 wraps a tool's own metadata: `{ metadata, content, providerCall, … }`.
  const outer = object(state.metadata)
  const metadata = object(outer?.metadata) ?? outer
  // The model called a tool the CLI does not have: OpenCode 1 answered it through a tool of its
  // own named `invalid`; OpenCode 2 prints the call under its name as failed.
  if (tool === 'invalid')
    return events({
      type: 'tool_call',
      tool: platformToolName(text(input?.tool, agentOutputLimits.tool) || tool),
      ok: false,
      ...toolCallDetails(tool, state),
    })
  const ok = state.status === 'completed'
  // The agent's plan of its work (docs/plan/89-agent-todos.md, ТД3): the list in place of the
  // call, which says nothing a client could read. A failed call, or one with no list, stays a call.
  if (ok && tool === 'todowrite') {
    const list = todoListEvents(state)
    if (list.length > 0) return list
  }
  // Only the reported name: what a tool of the CLI itself did is read by the name of the row.
  // With the operator-only details (С1), each read through a closed dictionary.
  const result = events({
    type: 'tool_call',
    tool: platformToolName(tool),
    ok,
    ...toolCallDetails(tool, state),
  })
  // `shell` in OpenCode 2; a call of `bash` runs as `shell` and keeps its name in the row.
  if (tool === 'shell' || tool === 'bash') {
    const command = text(input?.command, agentOutputLimits.command)
    const exitCode = metadata?.exit
    // What it printed: the texts of the tool's answer (OpenCode 2 puts a note of its own first
    // when it ran `bash` as `shell`), or the answer itself, or the metadata of OpenCode 1.
    const printed =
      commandOutput(outer?.content) ?? stringOf(state.output) ?? stringOf(metadata?.output)
    const shown = printed === undefined ? undefined : clipCommandOutput(printed)
    if (command !== undefined)
      result.push(
        ...events({
          type: 'command',
          command,
          exitCode: exitCode ?? null,
          ...(shown === undefined
            ? {}
            : {
                output: shown.output,
                // OpenCode clips a long output itself and says so.
                outputCut: shown.outputCut || metadata?.truncated === true,
              }),
        }),
      )
  }
  if (ok && (tool === 'write' || tool === 'edit')) {
    const path = workspaceFile(input?.path ?? input?.filePath)
    // `write` says whether the file was there before — OpenCode 2 in its answer only; `edit` only
    // changes an existing file.
    const created =
      tool === 'write' &&
      (metadata?.exists === false || stringOf(state.output)?.startsWith('Created file') === true)
    if (path !== undefined)
      result.push(...events({ type: 'file_change', path, change: created ? 'add' : 'update' }))
  }
  return result
}

/**
 * A draft is never clipped: one longer than a message is not printed by the wrapper at all. With
 * `from` it is a piece of its part's text that begins there (plan 101, Б8) and may be blanks
 * only; a piece that would end past a message's limit, or an offset that is no whole number, is
 * no draft — the viewer then starts again from the next piece it gets.
 */
function draft(kind: unknown, from: unknown, value: unknown): AgentEvent[] {
  if (kind !== 'text' && kind !== 'reasoning') return []
  if (typeof value !== 'string' || value === '') return []
  if (from === undefined) {
    if (value.trim() === '' || value.length > agentOutputLimits.messageText) return []
    return events({ type: 'draft', kind, text: value })
  }
  if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 0) return []
  if (from === 0 && value.trim() === '') return []
  if (from + value.length > agentOutputLimits.messageText) return []
  return events({ type: 'draft', kind, from, text: value })
}

export function parseOpencodeEvent(line: string): AgentEvent[] {
  const row = parseJsonObject(line)
  if (!row) return []
  const part = object(row.part)
  if (row.type === 'error') return failure(object(row.error))
  if (row.type === 'step_start') {
    const id = nativeSessionId(row.sessionID)
    return id ? events({ type: 'started', nativeSessionId: id }) : []
  }
  if (row.type === 'text' && part?.type === 'text') return message(part.text)
  if (row.type === 'reasoning' && part?.type === 'reasoning') return reasoningEvents(part.text)
  // The wrapper's own row (DRAFT_RELAY in opencode-wrapper.ts): what a part holds so far.
  if (row.type === 'raditi_draft') return draft(row.kind, row.from, row.text)
  if (row.type === 'tool_use' && part?.type === 'tool') return toolEvents(part)
  if (row.type !== 'step_finish' || part?.type !== 'step-finish') return []
  const tokens = object(part.tokens)
  const cache = object(tokens?.cache)
  const inputUncached = count(tokens?.input)
  const cacheRead = count(cache?.read)
  const cacheWrite = count(cache?.write)
  const output = count(tokens?.output)
  const reasoning = count(tokens?.reasoning)
  const result = events(
    inputUncached !== undefined &&
      cacheRead !== undefined &&
      cacheWrite !== undefined &&
      output !== undefined &&
      reasoning !== undefined
      ? // OpenCode getUsage subtracts reasoning from output; the common schema includes it.
        {
          type: 'usage',
          usage: { inputUncached, cacheRead, cacheWrite, output: output + reasoning, reasoning },
        }
      : undefined,
  )
  // Any other reason is no end of the turn: `tool-calls` goes on, the CLI continues an answer cut
  // at its output limit (`length`) and asks again after `error` and `unknown`; a failure ends with
  // an `error` row of its own (docs/plan/105-opencode-v2-spike.md, point 8).
  if (part.reason === 'stop') result.push(...events({ type: 'completed' }))
  return result
}
