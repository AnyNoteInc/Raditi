import { z } from 'zod'

import type { TurnSkill } from '../agent/skills.ts'
import { agentTodoLimits, agentTodoListShape } from '../tasks/agent-todo.ts'
import {
  SANDBOX_SECRET_CHARS,
  SANDBOX_SECRET_FILES,
  SANDBOX_SECRETS_DIR,
  SANDBOX_SECRETS_TMPFS_BYTES,
} from './sandbox-provider.ts'

/**
 * Agent driver port — spec §8. The core knows only this interface and the common events;
 * every CLI-specific detail (flags, config files, event format) lives in the adapter
 * (packages/agent-drivers). No `if (driver === 'opencode')` outside the driver.
 *
 * An id that leaves this list is refused wherever a stored row is read back as work: the runner
 * protocol, a turn plan, an issuance policy, a snapshot. The rows that name it stay as history.
 */
export const agentDriverIds = ['opencode'] as const
export type AgentDriverId = (typeof agentDriverIds)[number]

export interface AgentCapabilities {
  /** Can continue a native session in a new container. */
  resume: boolean
  /** Streams JSONL events on stdout. */
  jsonEvents: boolean
  /** Can be forced to end with a JSON object matching a schema. */
  outputSchema: boolean
  mcp: boolean
  /** Accepts images as input. */
  images: boolean
  /** Prints the model's reasoning as `reasoning` events. */
  reasoningEvents: boolean
  /** Can replace the history of a native session with a summary: `TurnInput.action`. */
  compaction: boolean
}

/** Fixed paths: a CLI may bind its session to the path of the working directory. */
export const SANDBOX_WORKDIR = '/workspace/repo'
export const SANDBOX_INBOX = '/workspace/inbox'
/** The files of the context of the chat's project (docs/plan/84-projects.md, ПР8): not kept. */
export const SANDBOX_PROJECT = '/workspace/project'
export const SANDBOX_OUT = '/workspace/out'
/**
 * The skills of the account of the turn (docs/plan/97-skills.md, Нв13): one folder each, by its
 * name, read-only, put again every turn, never captured.
 */
export const SANDBOX_SKILLS = '/workspace/skills'
/** The built-in skills of the platform, in the sandbox image (Нв5): their version is the image's. */
export const SANDBOX_BUILTIN_SKILLS = '/usr/local/lib/raditi/skills'
export const SANDBOX_AGENT_HOME = '/agent-home'
/**
 * Where every driver points the caches, temporary files and global packages of the agent's
 * commands (spec §20, «Инструменты песочницы — решения 19.11.2026», ИП4): on /workspace, which runs
 * what is installed, and outside the working directory, so that neither the snapshot nor the
 * publication takes it. The instructions of a turn name it to the agent.
 */
export const SANDBOX_TOOLS_HOME = '/workspace/.cache'
/**
 * The longest `timeout` in ms the shell tool of every driver takes for one command (ИП7): an
 * install or a run of tests takes minutes, longer than a shell tool waits by default. The
 * instructions of a turn name it. OpenCode 1.18.34: 600 000, its default 120 000
 * (packages/agent-drivers/cli/README.md).
 */
export const SANDBOX_SHELL_TIMEOUT_MAX_MS = 600_000

/** Everything the orchestrator hands a driver for one turn. */
export interface RunContext {
  taskId: string
  sessionId: string
  turn: number
  /** Per-turn subscription gateway key with a budget and TTL; the only LLM credential in the sandbox. */
  llm: {
    baseUrl: string
    apiKey: string
    model: string
    /** Profile ceiling; null or absence leaves the provider's default unchanged. */
    reasoningEffort?: string | null
    /**
     * The model of the turn's key that sees images (docs/plan/88-artifacts.md, Ар32): the helper
     * `look` of the driver runs on it and alone gets the pictures of `artifact_render`. Absent —
     * the turn has no vision.
     */
    visionModel?: string
  }
  /** Per-turn MCP token scoped to the site and the task. */
  mcp: { url: string; token: string }
  /** Platform AGENTS.md + site AGENTS.md; drivers that ignore AGENTS.md get it as a system prompt. */
  instructions: string
  /** Native session id of the previous turn, restored from its snapshot. */
  nativeSessionId?: string
  /**
   * The client's variables the agent's shell commands may use (docs/plan/53-chat-preview-release.md,
   * Р13), by name. Installed with the turn credentials (TurnCredentialValues.envValues); the
   * driver hands them to its command tool only, through a secret file — never to the agent
   * process, a file it keeps, its environment or its arguments. Absent — none.
   */
  envValues?: Readonly<Record<string, string>>
  /**
   * The client egress proxy of the sandbox (`http://sandbox-gw:3128`, NetworkPolicy.egress) the
   * agent's shell commands reach the variables' hosts through. Absent — they have no way out.
   */
  egressProxy?: string
  /**
   * The open internet of the turn (NetworkPolicy.internet, owner's decision of 26.10.2026): the
   * agent's commands and the CLI itself — its fetch tool, its skills — reach public hosts
   * through `egressProxy`. Absent — only the variables' hosts, and only the commands.
   */
  internet?: true
  /** The skills of the site's agent (MCP servers besides the platform's), with `internet` only. */
  skills?: readonly TurnSkill[]
  /**
   * The skills of the account of the turn — folders with SKILL.md (docs/plan/97-skills.md, Нв13,
   * Нв14): the built-in ones in the image, the others placed under SANDBOX_SKILLS
   * (`input.skillFiles`). Absent — the turn has none, and the driver keeps skills off.
   */
  accountSkills?: readonly TurnAccountSkill[]
  /** The skill the client called with `/<name>` in this turn (Нв17, Нв18). */
  calledSkill?: string
}

/** One skill of the account of a turn, as the driver gets it (docs/plan/97-skills.md, Нв13). */
export interface TurnAccountSkill {
  name: string
  /** Built-in — under SANDBOX_BUILTIN_SKILLS; else under SANDBOX_SKILLS. */
  builtin: boolean
  /** Only the client starts it (Нв17): the driver lets it load only in the turn it was called. */
  userOnly: boolean
}

/** The values of the client's variables of a run: what the platform masks and refuses (Р13). */
export const runEnvValues = (context: Pick<RunContext, 'envValues'>): string[] =>
  Object.values(context.envValues ?? {}).filter((value) => value.length > 0)

export interface SandboxFile {
  path: string
  content: string
  mode?: number
}

export interface PreparedRun {
  context: RunContext
  /**
   * Driver config, instructions, the launch wrapper — written before the turn starts, only under
   * SANDBOX_AGENT_HOME. Never the working copy (SANDBOX_WORKDIR): capture would publish them
   * to the client's repository. preparedRunSchema enforces it.
   */
  files: SandboxFile[]
  /**
   * Non-secret variables of the agent exec only. The LLM key, the MCP token and every other
   * credential reach the agent only as `secrets` files; files and env carrying one are refused
   * (preparedRunExposesSecret): /agent-home is packed into the S3 snapshot.
   */
  env: Record<string, string>
  /** Per-turn secrets: only under SANDBOX_SECRETS_DIR (tmpfs), never part of a snapshot. */
  secrets: SandboxFile[]
}

/** tmpfs charges whole pages, so each secret file takes at least one. */
const TMPFS_PAGE_BYTES = 4096

export const preparedRunLimits = Object.freeze({
  files: 256,
  bytes: 4 * 1024 * 1024,
  path: 1024,
  /** Secret files in whole tmpfs pages: they must fit into the secrets tmpfs. */
  secretBytes: SANDBOX_SECRETS_TMPFS_BYTES,
  /**
   * Secret files and the characters of each secret — also the LLM key and the MCP token: a
   * runner takes a turn's credentials only within these (runnerLimits), so both executors do.
   */
  secretFiles: SANDBOX_SECRET_FILES,
  secretChars: SANDBOX_SECRET_CHARS,
})

/** Normalized absolute path strictly below `root`: no '.', '..', empty or `.git` segments. */
function isPreparedPath(path: string, root: string): boolean {
  return (
    path.startsWith(`${root}/`) &&
    !path.includes('\\') &&
    ![...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
    path
      .slice(1)
      .split('/')
      .every(
        (part) => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git',
      )
  )
}

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength
const tmpfsBytes = (content: string) =>
  Math.max(1, Math.ceil(utf8Bytes(content) / TMPFS_PAGE_BYTES)) * TMPFS_PAGE_BYTES

const preparedFileSchema = (root: string, maxChars?: number) =>
  z
    .object({
      path: z
        .string()
        .max(preparedRunLimits.path)
        .refine((path) => isPreparedPath(path, root), `expected a normalized path under ${root}`),
      content: maxChars === undefined ? z.string() : z.string().max(maxChars),
      mode: z.number().int().min(0).max(0o777).optional(),
    })
    .strict()

const preparedFilesShape = {
  files: z.array(preparedFileSchema(SANDBOX_AGENT_HOME)).max(preparedRunLimits.files),
  env: z.record(z.string(), z.string()),
  secrets: z
    .array(preparedFileSchema(SANDBOX_SECRETS_DIR, preparedRunLimits.secretChars))
    .max(preparedRunLimits.secretFiles),
}

function checkPreparedFiles(
  run: Pick<PreparedRun, 'files' | 'secrets'>,
  ctx: z.RefinementCtx,
): void {
  const all = [...run.files, ...run.secrets]
  if (all.length > preparedRunLimits.files)
    ctx.addIssue({ code: 'custom', message: 'too many prepared files' })
  if (all.reduce((sum, file) => sum + utf8Bytes(file.content), 0) > preparedRunLimits.bytes)
    ctx.addIssue({ code: 'custom', message: 'prepared files are too large' })
  if (
    run.secrets.reduce((sum, file) => sum + tmpfsBytes(file.content), 0) >
    preparedRunLimits.secretBytes
  )
    ctx.addIssue({ code: 'custom', message: 'prepared secrets do not fit their tmpfs' })
  if (new Set(all.map((file) => file.path)).size !== all.length)
    ctx.addIssue({ code: 'custom', message: 'duplicate prepared file path' })
}

/** What the orchestrator accepts from AgentDriver.prepare before writing anything. */
export const preparedRunSchema = z
  .object({
    context: z.custom<RunContext>((value) => typeof value === 'object' && value !== null),
    ...preparedFilesShape,
  })
  .strict()
  .superRefine(checkPreparedFiles)

/** The same rules for what reaches a sandbox without the run context (a runner's prepare). */
export const preparedFilesSchema = z
  .object(preparedFilesShape)
  .strict()
  .superRefine(checkPreparedFiles)
export type PreparedFiles = Pick<PreparedRun, 'files' | 'env' | 'secrets'>

/** Every credential of one turn: the LLM key, the MCP token and each secret file's content. */
export function turnCredentials(
  context: Pick<RunContext, 'llm' | 'mcp'>,
  secrets: readonly SandboxFile[],
): string[] {
  return [context.llm.apiKey, context.mcp.token, ...secrets.map((file) => file.content)].filter(
    (value) => value.length > 0,
  )
}

/** True when any value contains one of the credentials verbatim. */
export function containsCredential(
  values: readonly string[],
  credentials: readonly string[],
): boolean {
  const known = credentials.filter((value) => value.length > 0)
  return values.some((value) => known.some((credential) => value.includes(credential)))
}

/**
 * True when a driver file, env value or command argument carries a turn credential: files under
 * /agent-home end up in the S3 snapshot (home.tar.zst), env and argv in exec inspection output.
 */
export function preparedRunExposesSecret(
  run: Pick<PreparedRun, 'files' | 'env'>,
  credentials: readonly string[],
  argv: readonly string[] = [],
): boolean {
  return containsCredential(
    [...run.files.map((file) => file.content), ...Object.values(run.env), ...argv],
    credentials,
  )
}

export interface TurnInput {
  prompt: string
  /** Client files already placed under SANDBOX_INBOX. */
  attachments: string[]
  /**
   * The files of the context of the chat's project already placed under SANDBOX_PROJECT
   * (docs/plan/84-projects.md, ПР8): the instructions of the pass list them. Absent — none.
   */
  projectFiles?: string[]
  /**
   * The files of the skills of the account already placed under SANDBOX_SKILLS
   * (docs/plan/97-skills.md, Нв13). Absent — none.
   */
  skillFiles?: string[]
  /**
   * What the turn does instead of answering `prompt`: `compact` replaces the history of the
   * session it resumes with a summary. No tool runs and no result of the model is read.
   */
  action?: TurnAction
}

export const turnActions = ['compact'] as const
export type TurnAction = (typeof turnActions)[number]

/**
 * Where the driver keeps its native session; packed into home.tar.zst after each turn.
 * `include` is an allowlist of paths relative to `root` (missing ones are skipped): only session
 * data, never credentials, config with tokens, logs or CLI binaries. `exclude` narrows it further.
 */
export interface SessionState {
  root: string
  include: string[]
  exclude: string[]
}

const tokenCount = z.number().int().nonnegative()

/**
 * Token usage in one normalized shape. `output` already includes reasoning.
 * Informational only (live progress): billing uses the LLM gateway spend log, not the agent.
 */
export const tokenUsageSchema = z.object({
  inputUncached: tokenCount,
  cacheRead: tokenCount,
  cacheWrite: tokenCount,
  output: tokenCount,
  reasoning: tokenCount,
})
export type TokenUsage = z.infer<typeof tokenUsageSchema>

/**
 * Soft length target for `client_message` told to the agent in instructions (spec §20, АЗ1):
 * answers stay concise on a phone and longer texts go to artifacts, while `agentOutputLimits.clientMessage`
 * leaves generous headroom so an overshoot never drops a finished turn.
 */
export const AGENT_CLIENT_MESSAGE_TARGET = 2000

/**
 * Size limits for everything an agent prints. Agent output is untrusted: it is stored, streamed
 * over SSE and shown to the client, so every string and array is bounded. A driver that needs
 * to pass longer text (a long message) truncates it before validation.
 */
export const agentOutputLimits = Object.freeze({
  nativeSessionId: 200,
  messageText: 20_000,
  command: 10_000,
  /**
   * What a command printed, as the chat shows it under the command (owner's request of
   * 09.11.2026): its start and its end, the middle left out (`clipCommandOutput`).
   */
  commandOutput: 4000,
  path: 1024,
  tool: 200,
  /** A host name (`tool_call.host`): the bound of a DNS name. */
  host: 253,
  /** How long a tool call ran (`tool_call.durationMs`): a day, past any turn. */
  toolDurationMs: 86_400_000,
  questionText: 1000,
  questionOptions: 6,
  questionOption: 200,
  failureReason: 2000,
  summary: 500,
  /**
   * Generous over `AGENT_CLIENT_MESSAGE_TARGET`: models count characters imprecisely, so a small
   * overshoot (e.g. 2039 chars in production task 01a27e0e) arrives intact instead of failing the turn.
   */
  clientMessage: 6000,
  filesChanged: 500,
  questions: 5,
  question: 500,
  /**
   * The title the agent gives a chat on its first pass (owner, 15.11.2026). Generous on purpose:
   * a longer one is cut by the platform rather than losing the result of the turn.
   */
  chatTitle: 200,
  /** Events of one turn across reconnects, on both executors. */
  turnEvents: 10_000,
  /** The agent's to-do list (`todo_list`, docs/plan/89-agent-todos.md): items and their text. */
  todoItems: agentTodoLimits.items,
  todoText: agentTodoLimits.text,
})
const limits = agentOutputLimits

/** Between the start and the end of a clipped output (`clipCommandOutput`). */
export const COMMAND_OUTPUT_GAP = '\n…\n'

/**
 * What a command printed, as an event carries it: whole when it fits `commandOutput`, else its
 * first three quarters and its last quarter — an error is printed last — with `COMMAND_OUTPUT_GAP`
 * between them. Never splits a pair of surrogates.
 */
export function clipCommandOutput(output: string): { output: string; outputCut: boolean } {
  const room = limits.commandOutput
  if (output.length <= room) return { output, outputCut: false }
  const keep = room - COMMAND_OUTPUT_GAP.length
  const chars = [...output]
  // Whole characters only: an astral one takes two units of `length`.
  const take = (from: readonly string[], budget: number): string[] => {
    const kept: string[] = []
    let used = 0
    for (const char of from) {
      if (used + char.length > budget) break
      kept.push(char)
      used += char.length
    }
    return kept
  }
  const head = take(chars, Math.ceil(keep * 0.75))
  const tail = take(chars.slice(head.length).reverse(), keep - Math.ceil(keep * 0.75)).reverse()
  return { output: head.join('') + COMMAND_OUTPUT_GAP + tail.join(''), outputCut: true }
}

/** Native session ids end up in literal snapshot paths: validated whole, never truncated. */
export const nativeSessionIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/)

/**
 * Why a tool call went wrong or found nothing (`tool_call.code`): a closed set the driver maps
 * the CLI's answer to, or a code a platform tool answered with (`SEARCH_TURN_LIMIT`).
 */
export const toolCallCodes = [
  'http_403',
  'http_404',
  'http_429',
  'timeout',
  'captcha',
  'empty',
  'mcp_invalid',
  'unknown_tool',
] as const
export type ToolCallCode = (typeof toolCallCodes)[number]
/** A code of the platform as its tools answer with it. */
export const PLATFORM_TOOL_CODE = /^[A-Z][A-Z0-9_]{2,39}$/
export const toolCallCodeSchema = z.union([
  z.enum(toolCallCodes),
  z.string().regex(PLATFORM_TOOL_CODE),
])
/** A host name, lower case (IDN in its ASCII form), or an IP address — nothing of a path. */
export const toolCallHostSchema = z
  .string()
  .max(limits.host)
  .regex(/^(?:[a-z0-9-]{1,63}\.)*[a-z0-9-]{1,63}$|^\[[0-9a-f:.]{2,45}\]$/)

/** Common events — the only agent vocabulary the orchestrator, chat and billing see (CLAUDE.md, rule 8). */
export const agentEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('started'),
    nativeSessionId: nativeSessionIdSchema.optional(),
  }),
  z.object({ type: z.literal('message'), text: z.string().max(limits.messageText) }),
  /**
   * What the model thought before it acted: raw, often English, and no answer of the agent. It
   * never reaches a result; a viewer sees it only by choice (docs/plan/61-chats-first.md, К32).
   */
  z.object({ type: z.literal('reasoning'), text: z.string().max(limits.messageText) }),
  /**
   * What the model has written of a text or a thought that is not finished yet: a viewer sees
   * words as they come. Without `from` — the text whole from its start (every draft journaled
   * before 28.11.2026); with it — only what the part gained since its previous draft, beginning
   * at `from` in the part's text (plan 101, Б8). A reader joins the pieces of a part while each
   * begins where the last one ended, and starts again from a piece that does not. The finished
   * `message` or `reasoning` stands for it; a draft never reaches a result.
   */
  z.object({
    type: z.literal('draft'),
    kind: z.enum(['text', 'reasoning']),
    from: z.number().int().min(0).max(limits.messageText).optional(),
    text: z.string().max(limits.messageText),
  }),
  z.object({
    type: z.literal('command'),
    command: z.string().max(limits.command),
    exitCode: z.number().int().nullable(),
    /** What it printed, clipped (`clipCommandOutput`); absent — the driver does not say. */
    output: z.string().max(limits.commandOutput).optional(),
    /** The output was longer than `output`: its middle is left out. */
    outputCut: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('file_change'),
    path: z.string().max(limits.path),
    change: z.enum(['add', 'update', 'delete']),
  }),
  z.object({
    type: z.literal('tool_call'),
    tool: z.string().max(limits.tool),
    ok: z.boolean(),
    /**
     * Operator-only details (docs/plan/101-harness-reliability.md, С1, ОН12): never shown to the
     * client. `code` — why the call went wrong (or found nothing), from a closed set or a code of
     * the platform; `durationMs` — how long it ran; `host` — the host a page was fetched from,
     * only for the CLI's own page fetching, never a path or a query and never an address of the
     * cloud browser (spec §8).
     */
    code: toolCallCodeSchema.optional(),
    durationMs: z.number().int().min(0).max(limits.toolDurationMs).optional(),
    host: toolCallHostSchema.optional(),
  }),
  /**
   * The agent's plan of its work: its whole to-do list at this moment, which replaces the one
   * before (docs/plan/89-agent-todos.md, ТД2). Words of the agent to the client, like a message.
   */
  z.object({ type: z.literal('todo_list'), ...agentTodoListShape }),
  z.object({
    type: z.literal('question'),
    text: z.string().max(limits.questionText),
    options: z.array(z.string().max(limits.questionOption)).max(limits.questionOptions),
  }),
  z.object({ type: z.literal('usage'), usage: tokenUsageSchema }),
  z.object({ type: z.literal('completed') }),
  /**
   * `reason` is raw CLI or provider text, often English: logs and operators only. The client
   * never sees it verbatim; the chat shows a Russian text chosen by the event type (spec §8).
   */
  z.object({ type: z.literal('failed'), reason: z.string().max(limits.failureReason) }),
])
export type AgentEvent = z.infer<typeof agentEventSchema>

type DraftEvent = Extract<AgentEvent, { type: 'draft' }>

/** What a reader holds of a part's draft: its text from `start` to `end` of the part's text. */
export interface JoinedDraft {
  kind: DraftEvent['kind']
  text: string
  /** Where `text` begins in the part's text: 0 — the reader holds it from its start. */
  start: number
  end: number
}

/**
 * The draft a reader holds after `event` (plan 101, Б8), given what it held of the same kind
 * before: a draft without `from` is the whole text; a piece that begins where the held text ends
 * is joined to it; any other piece — the first one read, one after a gap, or one that would make
 * the text longer than a message — is held alone, from its offset.
 */
export function joinDraft(before: JoinedDraft | null, event: DraftEvent): JoinedDraft {
  const { kind, text } = event
  if (event.from === undefined) return { kind, text, start: 0, end: text.length }
  const end = event.from + text.length
  if (
    before !== null &&
    before.kind === kind &&
    before.end === event.from &&
    before.text.length + text.length <= limits.messageText
  )
    return { kind, text: before.text + text, start: before.start, end }
  return { kind, text, start: event.from, end }
}
/**
 * Result of a turn — spec §8. Validated with this schema; on failure the agent gets one
 * attempt to fix it. `client_message` goes to the client verbatim: Russian, polite «вы», no jargon.
 */
export const turnResultSchema = z
  .object({
    summary: z.string().min(1).max(limits.summary),
    change_type: z.enum(['code', 'content', 'mixed', 'none']),
    client_message: z.string().min(1).max(limits.clientMessage),
    files_changed: z.array(z.string().min(1).max(limits.path)).max(limits.filesChanged),
    questions: z.array(z.string().min(1).max(limits.question)).max(limits.questions),
    needs_approval: z.boolean(),
    risk: z.enum(['low', 'medium', 'high']),
    /**
     * Only when the instructions ask for it — the first pass of a chat: a short Russian name of
     * what the client asked (owner's request of 15.11.2026, in place of the first words of the
     * request). Paid as part of the pass; the platform cuts and checks it before showing it.
     */
    chat_title: z.string().max(limits.chatTitle).optional(),
  })
  .strict()
export type TurnResult = z.infer<typeof turnResultSchema>

export interface AgentDriver {
  readonly id: AgentDriverId
  /** Sandbox image with the CLI, pinned by digest. */
  readonly image: string
  /**
   * Version of the CLI in that image: a session continues only with the same version
   * (spec §8 «Сессии и снимки»).
   */
  readonly cliVersion: string
  readonly capabilities: AgentCapabilities
  prepare(context: RunContext): Promise<PreparedRun>
  /**
   * argv of the turn: a fresh run or a resume of `context.nativeSessionId`.
   * May stage turn input in run.files; callers validate/write the prepared files after this call.
   */
  command(run: PreparedRun, turn: TurnInput): string[]
  /** One stdout line → zero or more common events. Unknown lines yield []. */
  parseEvent(line: string): AgentEvent[]
  sessionState(run: PreparedRun): SessionState
  /** The raw final object of the turn; the orchestrator validates it with turnResultSchema. */
  extractResult(events: readonly AgentEvent[], lastMessage: string | null): unknown
}
