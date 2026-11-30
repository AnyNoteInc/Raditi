import {
  CallToolRequestSchema,
  CancelledNotificationSchema,
  InitializedNotificationSchema,
  InitializeRequestSchema,
  ListToolsRequestSchema,
  PingRequestSchema,
} from '@modelcontextprotocol/core'
import {
  artifactClaimArgumentsSchema,
  artifactCommentsArgumentsSchema,
  artifactCreateArgumentsSchema,
  artifactEditArgumentsSchema,
  artifactListArgumentsSchema,
  artifactReadArgumentsSchema,
  artifactReplyArgumentsSchema,
  artifactSaveVersionArgumentsSchema,
  artifactTrashArgumentsSchema,
  artifactFilePutArgumentsSchema,
  artifactImportArgumentsSchema,
  artifactLayoutArgumentsSchema,
  artifactRenderArgumentsSchema,
  artifactToolArgumentSchemas,
  type ArtifactToolName,
} from '@repo/domain/artifacts'
import {
  appearanceCheckArgumentsSchema,
  appearanceGetArgumentsSchema,
  appearanceResetArgumentsSchema,
  appearanceSetArgumentsSchema,
  appearanceToolsOffered,
  browserToolArgumentSchemas,
  browserToolNames,
  docCreateArgumentsSchema,
  docFinishArgumentsSchema,
  docReadArgumentsSchema,
  docSectionMoveArgumentsSchema,
  docSectionRemoveArgumentsSchema,
  docSectionWriteShapeSchema,
  mailSendArgumentsSchema,
  vkCommentsArgumentsSchema,
  vkCommunitiesArgumentsSchema,
  vkPostProposeArgumentsSchema,
  vkPostsArgumentsSchema,
  vkReplyProposeArgumentsSchema,
  vkStatsArgumentsSchema,
} from '@repo/domain'
import { z } from 'zod'

import { rpcId } from '../common/json-rpc.ts'
import { argumentsRefusal } from './arguments-refusal.ts'
import { mcpProfilesOf, type McpConfig } from '../config/config.ts'
import {
  pageDeleteArgumentsSchema,
  pageEditArgumentsSchema,
  pageFileDeleteArgumentsSchema,
  pageFilePutArgumentsSchema,
  pageFilesArgumentsSchema,
  pageListArgumentsSchema,
  pagePublishToolArgumentsSchema,
  pageReadArgumentsSchema,
  pageRestoreArgumentsSchema,
  pageTreeArgumentsSchema,
  pageUpdateArgumentsSchema,
} from '../pages/pages-arguments.ts'
import {
  memoryForgetArgumentsSchema,
  memoryListArgumentsSchema,
  memorySaveArgumentsSchema,
  memoryUpdateArgumentsSchema,
} from '../memory/memory-arguments.ts'
import {
  repoJobLogArgumentsSchema,
  repoRequestMergeArgumentsSchema,
  repoRunsArgumentsSchema,
  repoStatusArgumentsSchema,
} from '../repo/repo-arguments.ts'
import {
  scheduleArgumentsAdmitted,
  scheduleCreateArgumentsSchema,
  scheduleDeleteArgumentsSchema,
  scheduleListArgumentsSchema,
  scheduleUpdateArgumentsSchema,
} from '../schedule/schedule-arguments.ts'
import { readPageArgumentsSchema } from '../reader/reader-arguments.ts'
import { webSearchArgumentsSchema } from '../search/search-arguments.ts'
import type { McpTurnAccess } from './mcp-access.ts'

export const MCP_SECURITY = Symbol('MCP_SECURITY')
export const MCP_BODY_LIMIT = 100 * 1024
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype'])
const siteInfoCall = z.strictObject({
  name: z.literal('site_info'),
  arguments: z.strictObject({}).optional(),
  _meta: z.record(z.string(), z.unknown()).optional(),
})
const call = <Name extends string, Arguments extends z.ZodType>(name: Name, args: Arguments) =>
  z.strictObject({
    name: z.literal(name),
    arguments: args,
    _meta: z.record(z.string(), z.unknown()).optional(),
  })
/**
 * The `web` tools of a browser task (docs/plan/57-browser-tasks.md, Б20, §3.7), each with the
 * domain's own arguments: the worker checks the same schemas again. Absent arguments are `{}`,
 * as mcp-nest passes them on: a tool whose arguments are all optional may go without them.
 */
const webCall = z
  .strictObject({
    name: z.enum(browserToolNames),
    arguments: z.record(z.string(), z.unknown()).optional(),
    _meta: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (request) =>
      browserToolArgumentSchemas[request.name].safeParse(request.arguments ?? {}).success,
  )
const searchCall = call('search_web', webSearchArgumentsSchema)
// The page reader of any turn (docs/plan/101-harness-reliability.md, К1, ОН18).
const readerCall = call('read_page', readPageArgumentsSchema)
// The VK community of the workspace (docs/plan/99-vk-community.md, §3.2): its reads and the
// proposals of posts and replies. A proposal publishes nothing — the client's button on its card
// does — so a pass without its client may make one too (ВК6).
const vkCall = z.discriminatedUnion('name', [
  call('vk_communities', vkCommunitiesArgumentsSchema.optional()),
  call('vk_posts', vkPostsArgumentsSchema),
  call('vk_comments', vkCommentsArgumentsSchema),
  call('vk_stats', vkStatsArgumentsSchema),
  call('vk_post_propose', vkPostProposeArgumentsSchema),
  call('vk_reply_propose', vkReplyProposeArgumentsSchema),
])
// The letters of the agent (docs/plan/107-agent-mail.md, Пч2, Пч6): only a subject and a body, never
// a recipient — the letter goes to the verified email of the chat's author, so a pass without its
// client may reserve one too.
const mailCall = call('mail_send', mailSendArgumentsSchema)
// The artifacts of the workspace (docs/plan/88-artifacts.md, Ар22, §7.5): each tool its own branch.
const artifactsCall = z.discriminatedUnion('name', [
  call('artifact_list', artifactListArgumentsSchema.optional()),
  call('artifact_read', artifactReadArgumentsSchema),
  call('artifact_create', artifactCreateArgumentsSchema),
  call('artifact_edit', artifactEditArgumentsSchema),
  call('artifact_claim', artifactClaimArgumentsSchema),
  call('artifact_save_version', artifactSaveVersionArgumentsSchema),
  call('artifact_file_put', artifactFilePutArgumentsSchema),
  call('artifact_import', artifactImportArgumentsSchema),
  call('artifact_comments', artifactCommentsArgumentsSchema.optional()),
])
// What changes the client's artifacts beyond their blocks (Ар24): a reply in a note speaks to the
// client in the cabinet (88.18г), the trash (88.20) — only a turn its client watches is offered them.
const artifactChangesCall = z.discriminatedUnion('name', [
  call('artifact_reply', artifactReplyArgumentsSchema),
  // Into the trash (Ар23, Ар24, slice 88.20): the client's word, never without the client.
  call('artifact_trash', artifactTrashArgumentsSchema),
])
// The report of the layout of a frame (Ар32, slice 88.15б): where the renderer of the browser worker
// is configured.
const artifactLayoutCall = call('artifact_layout', artifactLayoutArgumentsSchema)
// The pictures of a frame for the helper `look` (Ар32, slice 88.15в): a turn whose key has the
// profile that sees images.
const artifactVisionCall = call('artifact_render', artifactRenderArgumentsSchema)
// The tools `doc_*` of plan 69 (Ар3): synonyms of the family, accepted but never listed.
const artifactSynonymsCall = z.discriminatedUnion('name', [
  call('doc_create', docCreateArgumentsSchema),
  // The shape only: the tool itself says what is wrong with the text of a section.
  call('doc_section_write', docSectionWriteShapeSchema),
  call('doc_section_remove', docSectionRemoveArgumentsSchema),
  call('doc_section_move', docSectionMoveArgumentsSchema),
  call('doc_read', docReadArgumentsSchema),
  call('doc_finish', docFinishArgumentsSchema),
])
// The pages of the workspace (docs/plan/69-pages.md, Ст20; docs/plan/73-pages-sites.md, Дер23):
// each tool its own branch, or the body is refused. The reads for every turn; what changes a page
// or a site of pages — live for every visitor once the turn ends — only for a turn its client
// watches (docs/plan/82-scheduled-tasks.md, Зп28, Зп32).
const pagesCall = z.discriminatedUnion('name', [
  call('page_list', pageListArgumentsSchema.optional()),
  call('page_tree', pageTreeArgumentsSchema),
  call('page_read', pageReadArgumentsSchema),
  call('page_files', pageFilesArgumentsSchema),
])
const pagesChangeCall = z.discriminatedUnion('name', [
  call('page_publish', pagePublishToolArgumentsSchema),
  call('page_edit', pageEditArgumentsSchema),
  call('page_update', pageUpdateArgumentsSchema),
  call('page_delete', pageDeleteArgumentsSchema),
  call('page_restore', pageRestoreArgumentsSchema),
  call('page_file_put', pageFilePutArgumentsSchema),
  call('page_file_delete', pageFileDeleteArgumentsSchema),
])
// The memory of the chat (docs/plan/84-projects.md, §4.4): each tool its own branch.
const memoryCall = z.discriminatedUnion('name', [
  call('memory_list', memoryListArgumentsSchema.optional()),
  call('memory_save', memorySaveArgumentsSchema),
  call('memory_update', memoryUpdateArgumentsSchema),
  call('memory_forget', memoryForgetArgumentsSchema),
])
// The look of the cabinet of the chat's author (docs/plan/109-appearance.md, §C.1): the reads, and
// the changes reserved for the end of the turn — only for a turn its client watches (Оф17).
const appearanceCall = z.discriminatedUnion('name', [
  call('appearance_get', appearanceGetArgumentsSchema.optional()),
  call('appearance_check', appearanceCheckArgumentsSchema),
])
const appearanceChangesCall = z.discriminatedUnion('name', [
  call('appearance_set', appearanceSetArgumentsSchema),
  call('appearance_reset', appearanceResetArgumentsSchema.optional()),
])
// The repository of a chat's project (docs/plan/84-projects.md, §4.4): each tool its own branch.
const repoCall = z.discriminatedUnion('name', [
  call('repo_status', repoStatusArgumentsSchema.optional()),
  call('repo_request_merge', repoRequestMergeArgumentsSchema),
  call('repo_runs', repoRunsArgumentsSchema.optional()),
  call('repo_job_log', repoJobLogArgumentsSchema),
])
// The scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп31, Зп32): the list for every turn, the
// changes only for a turn its client watches. A schedule with runs closer than an hour is the
// tool's own refusal (`SCHEDULE_TOO_OFTEN`), not a request refused as a whole.
const admittedBy = (schema: z.ZodType) =>
  z.record(z.string(), z.unknown()).refine((args) => scheduleArgumentsAdmitted(schema, args))
const scheduleCall = call('schedule_list', scheduleListArgumentsSchema.optional())
const scheduleChangeCall = z.discriminatedUnion('name', [
  call('schedule_create', admittedBy(scheduleCreateArgumentsSchema)),
  call('schedule_update', admittedBy(scheduleUpdateArgumentsSchema)),
  call('schedule_delete', admittedBy(scheduleDeleteArgumentsSchema)),
])
/** The names of the tools a pass without its client is not offered (`mcpToolFamiliesOf`). */
const unattendedWithheldTools: ReadonlySet<string> = new Set(
  [pagesChangeCall, scheduleChangeCall, artifactChangesCall, appearanceChangesCall].flatMap(
    (union) => union.options.map((option) => option.shape.name.value),
  ),
)
const envelope = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: rpcId.optional(),
  method: z.enum([
    'initialize',
    'ping',
    'tools/list',
    'tools/call',
    'notifications/initialized',
    'notifications/cancelled',
  ]),
  params: z.record(z.string(), z.unknown()).optional(),
})
const methodSchemas = {
  initialize: InitializeRequestSchema,
  ping: PingRequestSchema,
  'tools/list': ListToolsRequestSchema,
  'tools/call': CallToolRequestSchema,
  'notifications/initialized': InitializedNotificationSchema,
  'notifications/cancelled': CancelledNotificationSchema,
}

export interface McpSecurity {
  allowedHosts: readonly string[]
  allowLocalOrigin: boolean
  /**
   * The browser worker is configured (BROWSER_WORKER_URL): web_* for a chat that needs a
   * browser, on the open web (docs/plan/57-browser-tasks.md, Б20). A product path, open in
   * production too.
   */
  webTools?: boolean
  /**
   * `search_web` for every turn (spec §20, «Веб-поиск агента — 08.11.2026»): a product path,
   * like the worker's. The guard drops it while the key of the search is not in Vault.
   */
  searchTools?: boolean
  /**
   * `read_page` for every turn (docs/plan/101-harness-reliability.md, К1, ОН18): the main text of a
   * public page, fetched by this role with its address checks. A product path, every composition.
   */
  readerTools?: boolean
  /**
   * The pages of a workspace (docs/plan/69-pages.md, Ст20): every turn, with a site or without,
   * where the pages are configured (PAGES_BASE_DOMAIN); their changes only where the client
   * watches (docs/plan/82-scheduled-tasks.md, Зп28, Зп32).
   */
  pagesTools?: boolean
  /**
   * The artifacts of a workspace (docs/plan/88-artifacts.md, Ар22): every turn, every composition;
   * the synonyms `doc_*` of plan 69 only for `tools/call` (Ар3).
   */
  artifactsTools?: boolean
  /**
   * The memory of a chat (docs/plan/84-projects.md, ПР18): every composition, a turn whose chat has
   * its memory on.
   */
  memoryTools?: boolean
  /**
   * The repository of a chat's project (docs/plan/84-projects.md, §4.4): every composition, a turn
   * whose plan names a repository. `mcp` holds no token of git: the tools read the database only.
   */
  repoTools?: boolean
  /**
   * The scheduled tasks of the chat's author (docs/plan/82-scheduled-tasks.md, Зп31): every turn,
   * every composition; their changes only where the client watches (Зп32).
   */
  scheduleTools?: boolean
  /**
   * The built-in server «ВКонтакте» (docs/plan/99-vk-community.md, ВК15): every composition, a turn
   * whose workspace has it on.
   */
  vkTools?: boolean
  /**
   * The built-in server «Почта» (docs/plan/107-agent-mail.md, Пч1): every composition, a turn whose
   * workspace has it on (on by default).
   */
  mailTools?: boolean
  /**
   * The look of the cabinet of the chat's author (docs/plan/109-appearance.md, §C.1, Оф17): every
   * composition, a turn whose chat has an author who lets the agent change it and whose client
   * watches (`appearanceToolsOffered`).
   */
  appearanceTools?: boolean
}

/** The security of the role's MCP endpoint, as the profiles of its configuration make it. */
export function mcpSecurityOf(config: McpConfig): McpSecurity {
  const { worker } = mcpProfilesOf(config)
  return {
    allowedHosts: config.allowedHosts,
    allowLocalOrigin: config.appEnv !== 'production',
    ...(worker ? { webTools: true } : {}),
    searchTools: true,
    readerTools: true,
    artifactsTools: true,
    memoryTools: true,
    repoTools: true,
    ...(config.pages ? { pagesTools: true } : {}),
    scheduleTools: true,
    vkTools: true,
    mailTools: true,
    appearanceTools: true,
  }
}

/**
 * Tool families beside site_info; a request sees and calls only those of its scope. `web` — the
 * cloud browser of a chat (docs/plan/57-browser-tasks.md, Б20); `search` — the web search of any
 * turn, while its key is in Vault; `reader` — the page reader of any turn (plan 101, К1);
 * `artifacts` — the artifacts of the workspace, any turn (docs/plan/88-artifacts.md, Ар22), and
 * `artifact_synonyms` — the tools `doc_*` of plan 69 it replaces, given only to `tools/call` so
 * that `tools/list` never shows them (Ар3); `pages` — its pages read, while the pages are
 * configured (Ст20);
 * `pages_changes` — their publication and every change, only by a turn the client watches: they
 * are live for every visitor once the turn ends (docs/plan/82-scheduled-tasks.md, Зп28, Зп32).
 * `schedule` — the scheduled tasks of the chat's author, read by any turn; `schedule_changes` —
 * their creation, change and deletion, only by a turn the client watches: a pass of a scheduled
 * run without its client sees the lists alone (Зп31, Зп32). `vk` — the VK community of the
 * workspace, while its built-in server is on (docs/plan/99-vk-community.md, ВК15). `mail` — the
 * letters of the agent to the chat's author, while its built-in server is on, a pass without its
 * client too (docs/plan/107-agent-mail.md, Пч1, Пч6). `appearance` —
 * the look of the cabinet of the chat's author, read and tried; `appearance_changes` — its changes,
 * reserved for the end of the turn; both only while the author lets the agent change it and the
 * client watches (docs/plan/109-appearance.md, §C.1, Оф17).
 */
export const mcpToolFamilies = [
  'web',
  'search',
  'reader',
  'artifacts',
  'artifact_changes',
  'artifact_synonyms',
  'artifact_layout',
  'artifact_vision',
  'pages',
  'pages_changes',
  'memory',
  'repo',
  'schedule',
  'schedule_changes',
  'vk',
  'mail',
  'appearance',
  'appearance_changes',
] as const
export type McpToolFamily = (typeof mcpToolFamilies)[number]

/** What a request of this scope is offered: `web` to a chat that needs a browser (Б20). */
export function mcpToolFamiliesOf(access: McpTurnAccess, security: McpSecurity): McpToolFamily[] {
  const families: McpToolFamily[] = []
  if (security.webTools && access.requirements.browser) families.push('web')
  if (security.searchTools) families.push('search')
  if (security.readerTools) families.push('reader')
  return [...families, ...contentFamiliesOf(access, security), ...chatFamiliesOf(access, security)]
}

/** The artifacts and the pages of the workspace, and what changes them. */
function contentFamiliesOf(access: McpTurnAccess, security: McpSecurity): McpToolFamily[] {
  const families: McpToolFamily[] = []
  if (security.artifactsTools) {
    families.push('artifacts')
    if (!access.unattended) families.push('artifact_changes')
    // The renderer of frames lives in the browser worker (docs/plan/88-artifacts.md, Ар32).
    if (security.webTools) {
      families.push('artifact_layout')
      if (access.vision) families.push('artifact_vision')
    }
  }
  if (security.pagesTools) {
    families.push('pages')
    if (!access.unattended) families.push('pages_changes')
  }
  return families
}

/** What belongs to the chat: its memory, its repository, its author's tasks, the built-in servers. */
function chatFamiliesOf(access: McpTurnAccess, security: McpSecurity): McpToolFamily[] {
  const families: McpToolFamily[] = []
  // The memory of the chat while it is on (docs/plan/84-projects.md, ПР18).
  if (security.memoryTools && access.memory) families.push('memory')
  // The repository of the chat's project, as the plan of the turn names it (§4.4).
  if (security.repoTools && access.repository) families.push('repo')
  if (security.scheduleTools) {
    families.push('schedule')
    if (!access.unattended) families.push('schedule_changes')
  }
  // A built-in server that is off is not in the turn at all (ВК15).
  if (security.vkTools && access.builtinMcp?.includes('vk')) families.push('vk')
  // A letter goes only to the author's verified email: a scheduled run may send one too (Пч6).
  if (security.mailTools && access.builtinMcp?.includes('mail')) families.push('mail')
  // The look of the author's cabinet (docs/plan/109-appearance.md, §C.1): one predicate with the
  // section of the instructions core writes (К12) — an author, their permission, the client there.
  if (
    security.appearanceTools &&
    appearanceToolsOffered({
      authorId: access.appearance?.userId ?? null,
      agentMayChange: access.appearance?.agentMayChange ?? false,
      unattended: access.unattended === true,
    })
  )
    families.push('appearance', 'appearance_changes')
  return families
}

export function mcpHeadersAllowed(
  headers: { host?: string; origin?: string },
  security: McpSecurity,
): boolean {
  if (!headers.host || /[\s/@\\?#]/.test(headers.host)) return false
  try {
    const host = new URL(`http://${headers.host}`)
    if (!security.allowedHosts.includes(host.hostname.toLowerCase())) return false
    if (!headers.origin) return true
    if (!security.allowLocalOrigin) return false
    const origin = new URL(headers.origin)
    return (
      ['http:', 'https:'].includes(origin.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash &&
      origin.pathname === '/'
    )
  } catch {
    return false
  }
}

/** The parsed request within its bounds, before the SDK recurses: no prototype keys. */
function bounded(body: unknown): boolean {
  const pending = [{ value: body, depth: 1 }]
  let nodes = 0
  while (pending.length) {
    const { value, depth } = pending.pop()!
    if (++nodes > 5000 || depth > 16) return false
    if (value === null || typeof value !== 'object') continue
    for (const [key, child] of Object.entries(value)) {
      if (forbiddenKeys.has(key)) return false
      pending.push({ value: child, depth: depth + 1 })
    }
  }
  return true
}

/** Bound the parsed request before the SDK recurses; no source values enter error messages. */
export function mcpBodyAllowed(body: unknown, families: readonly McpToolFamily[] = []): boolean {
  if (!bounded(body)) return false
  const parsed = envelope.safeParse(body)
  if (!parsed.success) return false
  const request = parsed.data
  if (request.method.startsWith('notifications/')) {
    if (request.id !== undefined) return false
  } else if (request.id === undefined) return false
  // SDK errors include caller-supplied paths, even in initialize capabilities. Validate all
  // allowed methods with the installed SDK's schemas and discard its diagnostic details.
  if (!methodSchemas[request.method].safeParse(body).success) return false
  if (request.method === 'tools/call')
    return (
      siteInfoCall.safeParse(request.params).success ||
      (families.includes('web') && webCall.safeParse(request.params).success) ||
      (families.includes('search') && searchCall.safeParse(request.params).success) ||
      (families.includes('reader') && readerCall.safeParse(request.params).success) ||
      (families.includes('artifacts') && artifactsCall.safeParse(request.params).success) ||
      (families.includes('artifact_changes') &&
        artifactChangesCall.safeParse(request.params).success) ||
      (families.includes('artifact_layout') &&
        artifactLayoutCall.safeParse(request.params).success) ||
      (families.includes('artifact_vision') &&
        artifactVisionCall.safeParse(request.params).success) ||
      (families.includes('artifact_synonyms') &&
        artifactSynonymsCall.safeParse(request.params).success) ||
      (families.includes('pages') && pagesCall.safeParse(request.params).success) ||
      (families.includes('pages_changes') && pagesChangeCall.safeParse(request.params).success) ||
      (families.includes('memory') && memoryCall.safeParse(request.params).success) ||
      (families.includes('repo') && repoCall.safeParse(request.params).success) ||
      (families.includes('schedule') && scheduleCall.safeParse(request.params).success) ||
      (families.includes('schedule_changes') &&
        scheduleChangeCall.safeParse(request.params).success) ||
      (families.includes('vk') && vkCall.safeParse(request.params).success) ||
      (families.includes('mail') && mailCall.safeParse(request.params).success) ||
      (families.includes('appearance') && appearanceCall.safeParse(request.params).success) ||
      (families.includes('appearance_changes') &&
        appearanceChangesCall.safeParse(request.params).success)
    )
  return true
}

/** The code of the tool's own refusal of wrong arguments. */
export type McpArgumentsRefusalCode = 'ARTIFACT_OP_INVALID' | 'APPEARANCE_INVALID'
type FieldRefusal = { schema: z.ZodType; code: McpArgumentsRefusalCode }

const artifactRefusals = (names: readonly ArtifactToolName[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      { schema: artifactToolArgumentSchemas[name], code: 'ARTIFACT_OP_INVALID' as const },
    ]),
  )
const namesOf = (union: { options: readonly { shape: { name: { value: string } } }[] }) =>
  union.options.map((option) => option.shape.name.value)

/**
 * The tools of each family whose wrong arguments the tool's own refusal answers (С3, ОН15), each
 * with its schema and code: the artifacts — ARTIFACT_OP_INVALID; the look of the cabinet — its
 * check, set and reset — APPEARANCE_INVALID (docs/plan/109-appearance.md, §C.1).
 */
const refusedByFields: Partial<Record<McpToolFamily, Readonly<Record<string, FieldRefusal>>>> = {
  artifacts: artifactRefusals(namesOf(artifactsCall) as ArtifactToolName[]),
  artifact_changes: artifactRefusals(namesOf(artifactChangesCall) as ArtifactToolName[]),
  artifact_layout: artifactRefusals([artifactLayoutCall.shape.name.value]),
  artifact_vision: artifactRefusals([artifactVisionCall.shape.name.value]),
  appearance: {
    appearance_check: { schema: appearanceCheckArgumentsSchema, code: 'APPEARANCE_INVALID' },
  },
  appearance_changes: {
    appearance_set: { schema: appearanceSetArgumentsSchema, code: 'APPEARANCE_INVALID' },
    appearance_reset: { schema: appearanceResetArgumentsSchema, code: 'APPEARANCE_INVALID' },
  },
}
const namedCall = z.strictObject({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  _meta: z.record(z.string(), z.unknown()).optional(),
})

/**
 * A well-formed call of a tool this request is offered whose arguments alone do not fit its schema
 * (docs/plan/101-harness-reliability.md, С3, ОН15): the tool's refusal with the path of each field
 * and what it takes — built from the platform's schema, never echoing the caller's values or the
 * names of keys the schema does not know — instead of a bare «Invalid MCP request». Null — not such
 * a call: the request is refused as a whole. The call is refused either way; nothing reaches the tool.
 */
export function mcpArgumentsRefusal(
  body: unknown,
  families: readonly McpToolFamily[],
): { code: McpArgumentsRefusalCode; message: string } | null {
  if (!bounded(body)) return null
  const parsed = envelope.safeParse(body)
  if (!parsed.success || parsed.data.method !== 'tools/call' || parsed.data.id === undefined)
    return null
  if (!CallToolRequestSchema.safeParse(body).success) return null
  const params = namedCall.safeParse(parsed.data.params)
  if (!params.success) return null
  const { name } = params.data
  const refusal = families
    .map((family) => refusedByFields[family])
    .find((tools) => tools !== undefined && Object.hasOwn(tools, name))?.[name]
  if (!refusal) return null
  const args = params.data.arguments ?? {}
  const result = refusal.schema.safeParse(args)
  if (result.success) return null
  // The walk over the schema reads untrusted input: any surprise there fails closed into the bare
  // 400 of the policy, never a 500 of the guard.
  try {
    return {
      code: refusal.code,
      message: argumentsRefusal(name, refusal.schema, args, result.error.issues),
    }
  } catch {
    return null
  }
}

/**
 * What a call that needs the client's word answers in a pass without the client (docs/plan/82-
 * scheduled-tasks.md, Зп32): nobody is there to have given it — whatever the instructions of the run
 * say, they are no consent (Зп28). The same words answer a tool of an MCP server of the workspace
 * through the relay (`SkillRelay`, Зп51). The agent reads the code and these words as the result of
 * its tool.
 */
export const MCP_UNATTENDED_REFUSAL = Object.freeze({
  code: 'SCHEDULE_FORBIDDEN',
  message:
    'This pass runs on a schedule without the client: nobody can confirm a change now. Change no scheduled task, publish or change no page, leave the look of the cabinet as it is, call no tool of the MCP servers of the workspace and delete nothing; prepare it and ask the client once at the end of your answer.',
})

const confirmingCall = z.object({
  jsonrpc: z.literal('2.0'),
  id: rpcId,
  method: z.literal('tools/call'),
  params: z.object({
    name: z.string(),
    arguments: z.record(z.string(), z.unknown()).refine((args) => 'confirmedByClient' in args),
  }),
})

/** A well-formed call of a tool a pass without its client is not offered, by its name alone. */
const withheldCall = z.object({
  jsonrpc: z.literal('2.0'),
  id: rpcId,
  method: z.literal('tools/call'),
  params: z.object({ name: z.string().refine((name) => unattendedWithheldTools.has(name)) }),
})

/**
 * A well-formed call that needs the client's word (Зп32): of any tool whose arguments carry
 * `confirmedByClient` — `schedule_*`, `page_delete`, `page_file_delete` — however they say it, or of
 * a tool a pass without its client is not offered — the changes of the scheduled tasks and of the
 * pages (`page_publish`, `page_edit` and the rest), whatever its arguments. In a pass without the
 * client the guard answers it with `MCP_UNATTENDED_REFUSAL` before any tool sees it.
 */
export function mcpCallNeedsClient(body: unknown): boolean {
  return (
    bounded(body) &&
    (confirmingCall.safeParse(body).success || withheldCall.safeParse(body).success)
  )
}
