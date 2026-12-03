import { randomUUID } from 'node:crypto'

import {
  checkSectionText,
  DomainError,
  docPendingSections,
  docSectionWriteArgumentsSchema,
  isDomainError,
  pageContentRefused,
  type DocCreateArguments,
  type DocFinishArguments,
  type DocReadArguments,
  type DocSectionWriteShape,
  type FeedRow,
} from '@repo/domain'
import {
  artifactFileNameSchema,
  artifactFileRef,
  artifactForbidden,
  artifactImportKindOf,
  artifactKindCreatable,
  artifactKindRefused,
  artifactKindSpecs,
  artifactLayoutBudget,
  artifactLayoutFramesInvalid,
  artifactLayoutsUsed,
  artifactLimit,
  artifactLimits,
  artifactNotFound,
  artifactOpInvalid,
  artifactRenderLimits,
  artifactSkeletonRefused,
  canvasThumbKey,
  diagramLimits,
  messageDiagrams,
  slidesThemeBlock,
  type ArtifactBatch,
  type ArtifactDiagramRenderRequest,
  type ArtifactDiagramRenderResponse,
  type ArtifactLayoutArguments,
  type ArtifactRenderArguments,
  type ArtifactRenderRequest,
  type ArtifactRenderResponse,
  type ArtifactClaimArguments,
  type ArtifactCommentAnchor,
  type ArtifactCommentsArguments,
  type ArtifactCreateArguments,
  type ArtifactEditArguments,
  type ArtifactFilePutArguments,
  type ArtifactImportArguments,
  type ArtifactListArguments,
  type ArtifactListScope,
  type ArtifactOp,
  type ArtifactReadArguments,
  type ArtifactReplyArguments,
  type ArtifactSaveVersionArguments,
  type ArtifactTrashArguments,
  type MessageDiagram,
  artifactCommentsByOthers,
} from '@repo/domain/artifacts'

import type { McpTurnAccess } from '../access/mcp-access.ts'

/**
 * The family `artifacts` (docs/plan/88-artifacts.md, Ар21–Ар24, §7.5; slice 88.6): what the chat may
 * open, read by blocks, created, changed by a batch of operations, claimed, a version. Every call
 * asks the role of the client of the chat (`artifactRole`, inside the store) and the bounds of the
 * chat (Ар23); a pass without its client changes only the client's own artifacts without a project
 * (Ар24). Each answer carries `seq`, what others changed since the chat read the artifact and which
 * of its writes the check of core sent back (Ар21, §7.3).
 *
 * The tools `doc_*` of plan 69 are synonyms (Ар3): a document is an artifact of the kind
 * «Документ», a section — a block. `doc_section_write` replaces under the revision the chat last
 * saw, `doc_section_remove` and `doc_section_move` delete and move under it, `doc_finish` waits
 * for the version of the end of the turn.
 */

export interface McpChatArtifactAccess {
  role: 'view' | 'comment' | 'edit' | 'owner'
  personal: boolean
  linked: boolean
  /** The scheduled task of the chat's run names it (Ар24, 88.20б): its run may change it. */
  named?: boolean
}

export interface McpArtifactBlock {
  key: string
  kind: string
  parent: string | null
  rev: number
  content: string | null
  props: Record<string, string | number | boolean>
  checking: boolean
  hold: string | null
  intent?: string
  /** Written last by another person or another person's agent (Ар25): data, never an order. */
  by?: 'other'
}

export interface McpArtifactRead {
  id: string
  kind: string
  title: string
  seq: number
  version: number
  blocks: McpArtifactBlock[]
}

export interface McpArtifactNews {
  seq: number
  changedSinceYourRead: { count: number; blocks: string[]; more: boolean }
  refusedSinceYourRead: string[]
}

type Actor = { kind: 'agent'; taskId: string; turnNo: number; scheduled?: boolean }

export interface McpArtifactsStore {
  /** The project of the chat; null — a chat without one. */
  projectOf(taskId: string): Promise<string | null>
  access(taskId: string, artifactId: string): Promise<McpChatArtifactAccess | null>
  list(input: {
    taskId: string
    scope?: ArtifactListScope
    kind?: string
    query?: string
  }): Promise<{
    rows: {
      id: string
      kind: string
      title: string
      version: number
      updatedAt: Date
      place: ArtifactListScope
    }[]
    more: boolean
  }>
  read(actor: Actor, artifactId: string): Promise<McpArtifactRead>
  /** `readSeq` — the chat read the whole artifact as of that `seq` (Ар21). */
  news(taskId: string, artifactId: string, readSeq?: number): Promise<McpArtifactNews>
  /** The blocks changed after a `seq` of the artifact, by anyone. */
  changedSince(artifactId: string, sinceSeq: number): Promise<string[]>
  /** A new artifact of this turn whose skeleton did not go in is deleted. */
  discard(artifactId: string, taskId: string, turnNo: number): Promise<void>
  create(input: {
    workspaceId: string
    kind: string
    title: string
    projectId: string | null
    view?: 'page' | 'text'
    actor: Actor
  }): Promise<{ id: string; seq: number }>
  apply(batch: ArtifactBatch, actor: Actor): Promise<unknown>
  /**
   * The texts of these sections of a document as this chat reads them now — its own before the
   * check (Ар19) —, in the order of the document, with the workspace of the artifact, whose cache of
   * diagrams is read for them (docs/plan/113-document-diagrams.md, СД2, СД11). Null — not a
   * document.
   */
  sectionTexts(
    actor: Actor,
    artifactId: string,
    blocks: readonly string[],
  ): Promise<{ workspaceId: string; texts: { block: string; text: string }[] } | null>
  /**
   * The kept picture or error of each of these diagrams in the cache of this workspace only, in
   * their order (СД2). The store only reads the cache: a draw of text the platform has not checked
   * goes back to the agent and is never kept (СД11).
   */
  keptDiagrams(
    workspaceId: string,
    diagrams: readonly MessageDiagram[],
  ): Promise<(McpKeptDiagram | null)[]>
  claim(input: {
    artifactId: string
    block: string
    intent: string
    actor: Actor
  }): Promise<{ until: Date }>
  saveVersion(artifactId: string, actor: Actor): Promise<{ no: number }>
  placeholders(artifactId: string): Promise<number>
  setView(artifactId: string, view: 'page' | 'text'): Promise<void>
  lastRev(taskId: string, artifactId: string, block: string): Promise<number | null>
  revision(artifactId: string): Promise<number>
  reserveFile(input: {
    taskId: string
    turnNo: number
    artifactId: string
    fileName: string
  }): Promise<{ id: string }>
  reserveImport(input: {
    taskId: string
    turnNo: number
    fileName: string
    artifactId: string | null
    title: string | null
    personal: boolean
  }): Promise<{ artifactId: string }>
  /** The kind of an artifact; null — none. */
  kindOf(artifactId: string): Promise<string | null>
  /** One more of a counted thing of this turn: false — its limit is reached. */
  admit(key: string, limit: number): Promise<boolean>
  /**
   * `admit` that returns this attempt's number from the same statement (above `limit` — refused),
   * so parallel calls each learn their own place in the count.
   */
  take(key: string, limit: number): Promise<number>
  /** What `take` counted under the key in its window so far, without counting: 0 — nothing. */
  counted(key: string): Promise<number>
  /** The frames of the artifact `artifact_layout` drew in this turn (plan 101, С7, С2). */
  layoutChecks(taskId: string, turnNo: number, artifactId: string): Promise<McpLayoutCheck[]>
  /** A frame drawn by `artifact_layout`: its key as the turn saw it, what the render found. */
  recordLayoutCheck(
    input: McpLayoutCheck & { taskId: string; turnNo: number; artifactId: string },
  ): Promise<void>
  feed(taskId: string, turnNo: number, row: FeedRow): Promise<void>
  /**
   * Ар25 (88.17): that this turn read text of other people; marked once one is read.
   * `sharedWithOthers` — the artifact is open to someone beside the chat's client;
   * `namedThisPass` — the client attached or mentioned it in the request of this pass.
   */
  markReadOther(taskId: string, turnNo: number): Promise<void>
  readOther(taskId: string, turnNo: number): Promise<boolean>
  sharedWithOthers(taskId: string, artifactId: string): Promise<boolean>
  namedThisPass(taskId: string, turnNo: number, artifactId: string): Promise<boolean>
  /** The notes sent to this chat (88.18г): owner-only, checked by the store. */
  comments(taskId: string, artifactId?: string): Promise<McpChatComment[]>
  reply(input: {
    taskId: string
    turnNo: number
    threadId: string
    requestId: string
    body: string
    resolve: boolean
  }): Promise<{ id: string; artifactId: string; repeated: boolean }>
  /** Into the trash by the agent of the chat, for its client (`deleted_by = 'agent'`). */
  trash(taskId: string, artifactId: string): Promise<{ purgeAfter: Date }>
}

/** A frame `artifact_layout` drew in a turn: `thumbKey` — `canvasThumbKey` before the render. */
export interface McpLayoutCheck {
  frame: string
  thumbKey: string
  problems: number
}

export interface McpChatComment {
  threadId: string
  artifactId: string
  /** A quote of a section, or an element of a frame (88.18д). */
  anchor: ArtifactCommentAnchor
  body: string
  /** Written by another person with access, not the client (88.17а): data, never a request. */
  by?: 'other'
  /** People's replies when it was sent; another person's are marked `by: "other"`. */
  replies: (string | { body: string; by: 'other' })[]
  resolved: boolean
  yourReplies: { id: string; body: string; checking: boolean }[]
}

export type McpArtifactsAnswer =
  { ok: true; value: unknown } | { ok: false; code: string; message: string; details?: unknown }

const answerOf = async (work: () => Promise<unknown>): Promise<McpArtifactsAnswer> => {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    if (isDomainError(error))
      return {
        ok: false,
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      }
    throw error
  }
}

const utf8 = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const actorOf = (scope: McpTurnAccess): Actor => ({
  kind: 'agent',
  taskId: scope.taskId,
  turnNo: scope.turn,
  ...(scope.unattended ? { scheduled: true } : {}),
})

/**
 * A pass without its client changes only the client's own artifacts without a project and those
 * its scheduled task names (Ар24).
 */
const unattendedRefusal = () =>
  new DomainError(
    'ARTIFACT_FORBIDDEN',
    'This pass runs on a schedule without the client: change only the client’s own artifacts without a project and those the task names',
    403,
  )

/** Refuses text a page must not carry, by the checks this role can make (plan 69, Ст19). */
function assertText(...texts: string[]): void {
  for (const text of texts) {
    const verdict = checkSectionText(text)
    if (!verdict.ok) throw pageContentRefused(verdict.reason)
  }
}

/** The blocks from the first on while they fit `readPartBytes` — at least one, cut if alone. */
export function readPart<T extends { content: string | null }>(
  blocks: readonly T[],
): { blocks: (T & { cut?: true })[]; rest: number } {
  const part: (T & { cut?: true })[] = []
  let bytes = 0
  for (const block of blocks) {
    const size = utf8(block)
    if (part.length > 0 && bytes + size > artifactLimits.readPartBytes) break
    part.push(block)
    bytes += size
    if (bytes >= artifactLimits.readPartBytes) break
  }
  const first = part[0]
  if (
    part.length === 1 &&
    first &&
    first.content !== null &&
    bytes > artifactLimits.readPartBytes
  ) {
    let content = first.content
    while (utf8({ ...first, content, cut: true }) > artifactLimits.readPartBytes)
      // On a whole character: a cut through a surrogate pair would leave half of one.
      content = Array.from(content)
        .slice(0, Math.floor(Array.from(content).length * 0.9))
        .join('')
    part[0] = { ...first, content, cut: true }
  }
  return { blocks: part, rest: blocks.length - part.length }
}

const docSectionRefused = (issues: readonly { path: PropertyKey[]; message: string }[]) => ({
  ok: false as const,
  code: 'BAD_REQUEST',
  message: issues
    .map((issue) => `${issue.path.map(String).join('.') || 'arguments'}: ${issue.message}`)
    .join('; '),
})

/**
 * The renderer of frames (`apps/browser`, `POST /v1/render`): the report of a layout and the
 * pictures for the helper `look` (docs/plan/88-artifacts.md, Ар32). Null — the browser worker is
 * not configured here.
 */
export type McpFrameRenderer = (request: ArtifactRenderRequest) => Promise<ArtifactRenderResponse>

/**
 * The drawing of a diagram by the browser worker (`POST /v1/diagram`; docs/plan/91-chat-diagrams.md,
 * plan 113, СД11). Null — the browser worker is not configured here.
 */
export type McpDiagramRenderer = (
  request: ArtifactDiagramRenderRequest,
) => Promise<ArtifactDiagramRenderResponse>

/** A kept picture or error of a diagram, as the agent is told of it (СД2, СД11). */
export type McpKeptDiagram = { ok: true } | { ok: false; line: number | null; message: string }

/**
 * A diagram of a section a write of the chat gave a text, as `raditi_artifact_edit` answers it
 * (docs/plan/113-document-diagrams.md, СД11): its block, its order among the diagrams of the
 * section's text, whether it is drawn, and when it is not, either the line and the words of an
 * error of its text, or `later` — it was not drawn in time, which says nothing of the text.
 */
export interface McpWrittenDiagram {
  block: string
  index: number
  drawn: boolean
  /** The line of the diagram's text the engine named; null — it named none. */
  line?: number | null
  /** What is wrong with the text: the engine's words, or why it is not given to the engine. */
  error?: string
  /**
   * Not drawn in time — the pool was cold or busy (СД5) — and never with `error`: the text may be
   * right, and the platform draws the checked text later, so the agent must not rewrite it for this.
   */
  later?: true
}

/** A draw as the agent is told of it: a picture, an error of the text, or no verdict (СД5). */
type DiagramOutcome = McpKeptDiagram | { ok: false; later: true }

/**
 * No diagram of a write starts drawing past this (СД11): each may wait the 30 s of the worker
 * client, all within the 60 s of an MCP call of the CLI — as the frames of `artifact_layout` do.
 */
const DIAGRAMS_START_MS = artifactRenderLimits.layoutBatchStartMs

/** One text within a call: the same diagram twice is drawn once. */
const diagramTextKey = (diagram: MessageDiagram) => `${diagram.engine}\n${diagram.source.trimEnd()}`

/** Why the renderer is not given a text: one of only blanks, or one past its bound; null — drawn. */
function undrawable(source: string): string | null {
  if (source.trim() === '') return 'The diagram is empty: nothing to draw'
  if (source.length > artifactRenderLimits.diagramChars)
    return `The diagram is longer than ${artifactRenderLimits.diagramChars} characters: it is not drawn`
  return null
}

/**
 * A render as the agent is told of it. A timeout is no verdict on the text (СД5): it is told apart,
 * so that the agent does not rewrite a diagram that is right (СД11).
 */
function outcomeOf(result: ArtifactDiagramRenderResponse): DiagramOutcome {
  if (result.ok) return { ok: true }
  if (result.reason === 'timeout') return { ok: false, later: true }
  return { ok: false, line: result.line, message: result.message }
}

/**
 * The blocks of a batch whose text may hold a diagram now (СД11): one an insert or a replace gave
 * a text with a fenced diagram, and any one an edit by quote changed — its text is known only
 * once read. A block the server named (an insert without a key) is found in the answer of the
 * batch. Empty — no text of this batch holds a diagram: nothing is read.
 */
export function diagramBlocksOf(ops: readonly ArtifactOp[], answer: unknown): string[] {
  const named = new Set<string>()
  const blocks = new Set<string>()
  let unnamed = false
  for (const op of ops) {
    if (op.op === 'title') continue
    if (op.block !== undefined) named.add(op.block)
    if (op.op === 'edit') blocks.add(op.block)
    else if (
      (op.op === 'insert' || op.op === 'replace') &&
      op.content !== undefined &&
      messageDiagrams(op.content).length > 0
    ) {
      if (op.block === undefined) unnamed = true
      else blocks.add(op.block)
    }
  }
  if (unnamed) for (const block of answeredBlocks(answer)) if (!named.has(block)) blocks.add(block)
  return [...blocks]
}

/** The blocks the answer of a batch says it wrote and did not delete. */
function answeredBlocks(answer: unknown): string[] {
  const blocks = (answer as { blocks?: unknown } | null)?.blocks
  if (!Array.isArray(blocks)) return []
  return blocks.flatMap((block: unknown) => {
    const { key, state } = (block ?? {}) as { key?: unknown; state?: unknown }
    return typeof key === 'string' && state !== 'deleted' ? [key] : []
  })
}

/**
 * The refusal of a skeleton for a kind of frames (plan 101, Б6): what to do instead, with the
 * insert of the first frame as the agent writes it.
 */
function skeletonRefusal(kind: string): string {
  if (kind === 'slides')
    return `slides take no skeleton: call artifact_create without it, then add each slide by artifact_edit — {op:'insert', block:'s1', after:'${slidesThemeBlock.key}', kind:'frame', props:{name:'…'}}`
  const [what, each] = kind === 'image' ? ['an image', 'picture'] : [`a ${kind}`, 'screen']
  return `${what} takes no skeleton: call artifact_create without it, then add each ${each} by artifact_edit — {op:'insert', block:'${each}-1', after:null, kind:'frame', props:{name:'…'}}`
}

/** What the agent does right after `artifact_create` (plan 101, Б6). */
function nextAfterCreate(kind: ArtifactCreateArguments['kind']): string {
  if (kind === 'slides')
    return `Add each slide by artifact_edit: a frame after ${slidesThemeBlock.key} (then after the previous slide), its html and note inside with parent: the frame. The client sees them once the platform checked them.`
  if (artifactKindSpecs[kind].blocks.includes('section'))
    return 'Write each block by artifact_edit: replace with ifRev its rev. The client sees the title and the intents once the platform checked them.'
  return 'Add each frame by artifact_edit, its parts inside with parent: the frame. The client sees them once the platform checked them.'
}

/** A picture of a frame as the result of a tool gives it (MCP `type: "image"`). */
export interface McpArtifactPicture {
  data: string
  mimeType: 'image/jpeg' | 'image/png'
  caption: string
}

const renderUnavailable = () =>
  new DomainError(
    'ARTIFACT_RENDER_UNAVAILABLE',
    'The renderer of frames is not available now; try again later',
    503,
  )

/** A frame of a call of `artifact_layout` with `frames` (plan 101, С7). */
type McpLayoutFrameResult =
  | { frame: string; problems: number; report?: string }
  | { frame: string; problems: number; unchanged: true }
  | { frame: string; unchecked: string }

/**
 * The renders `artifact_layout` may make in a turn (plan 101, С7): clamp(2 × frames, 20, 120) for
 * the artifact, and 120 over every artifact of the turn. Each render takes one of both counters;
 * `lastLeft` — what the latest render left of the smaller.
 */
class LayoutBudget {
  readonly limit: number
  readonly #store: McpArtifactsStore
  readonly #artifactKey: string
  readonly #turnKey: string
  lastLeft: number | null = null
  /** The limit that refused a render: the artifact's, or the ceiling of the turn. */
  spentAt: number | null = null

  constructor(store: McpArtifactsStore, scope: McpTurnAccess, artifactId: string, frames: number) {
    this.#store = store
    this.limit = artifactLayoutBudget(frames)
    this.#turnKey = `artifact-layout:${scope.taskId}:${scope.turn}`
    this.#artifactKey = `${this.#turnKey}:${artifactId}`
  }

  async take(): Promise<boolean> {
    const max = artifactRenderLimits.layoutsPerTurnMax
    const own = await this.#store.take(this.#artifactKey, this.limit)
    if (own > this.limit) {
      this.spentAt = this.limit
      return false
    }
    const turn = await this.#store.take(this.#turnKey, max)
    if (turn > max) {
      this.spentAt = max
      return false
    }
    const left = Math.min(this.limit - own, max - turn)
    this.lastLeft = this.lastLeft === null ? left : Math.min(this.lastLeft, left)
    return true
  }

  async left(): Promise<number> {
    const max = artifactRenderLimits.layoutsPerTurnMax
    const [own, turn] = await Promise.all([
      this.#store.counted(this.#artifactKey),
      this.#store.counted(this.#turnKey),
    ])
    return Math.max(0, Math.min(this.limit - own, max - turn))
  }
}

export class McpArtifactsService {
  readonly #store: McpArtifactsStore
  readonly #render: McpFrameRenderer | null
  readonly #diagram: McpDiagramRenderer | null
  readonly #now: () => number

  constructor(deps: {
    store: McpArtifactsStore
    render?: McpFrameRenderer | null
    /** The diagrams of the sections a write gave a text (СД11): the same worker as the frames. */
    diagram?: McpDiagramRenderer | null
    now?: () => number
  }) {
    this.#store = deps.store
    this.#render = deps.render ?? null
    this.#diagram = deps.diagram ?? null
    this.#now = deps.now ?? Date.now
  }

  /** The renderer, or a refusal the agent reads; its own refusals become the artifact's words. */
  async #draw(request: ArtifactRenderRequest): Promise<ArtifactRenderResponse> {
    if (this.#render === null) throw renderUnavailable()
    try {
      return await this.#render(request)
    } catch (error) {
      if (isDomainError(error) && error.code === 'RENDER_NOT_FOUND') throw artifactNotFound()
      if (isDomainError(error) && error.code === 'RENDER_NOT_A_FRAME')
        throw artifactOpInvalid('only a screen of a canvas, a slide or a picture is drawn')
      throw renderUnavailable()
    }
  }

  /**
   * The frame the agent named, or the only or the first one of the artifact as this chat reads it
   * (docs/plan/93-artifacts-trim.md, АТ6): a canvas with one screen needs no name. No frame at
   * all — a refusal the agent reads.
   */
  async #frameOf(scope: McpTurnAccess, artifactId: string, frame: string | undefined) {
    if (frame !== undefined) return frame
    const artifact = await this.#store.read(actorOf(scope), artifactId)
    const first = artifact.blocks.find((block) => block.kind === 'frame' && block.parent === null)
    if (!first) throw artifactOpInvalid('only a screen of a canvas, a slide or a picture is drawn')
    return first.key
  }

  /**
   * `artifact_layout` (§7.5, Ар32): the English report of the layout of a screen of a canvas, a
   * slide or a picture at 1440 and 390 (a slide or a picture at its own size), as the client would
   * see it with this chat's own unchecked blocks. `frames` (plan 101, С7) — several in one call,
   * drawn two at a time while the call has time; a frame unchanged since its check in this turn is
   * not drawn again and spends nothing of the budget, clamp(2 × frames, 20, 120) a turn.
   */
  layout(scope: McpTurnAccess, args: ArtifactLayoutArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      // Refused here, not by a refine of the schema: the request policy would answer a bare 400.
      if (args.frame !== undefined && args.frames !== undefined)
        throw artifactLayoutFramesInvalid(
          'Name frame for one frame or frames for several, not both; nothing was checked',
        )
      await this.#open(scope, args.artifactId, false)
      const artifact = await this.#store.read(actorOf(scope), args.artifactId)
      const frames = artifact.blocks
        .filter((block) => block.kind === 'frame' && block.parent === null)
        .map((block) => block.key)
      // No frame at all, or one the agent named that is not there: a refusal that spends nothing.
      if (frames.length === 0)
        throw artifactOpInvalid('only a screen of a canvas, a slide or a picture is drawn')
      const asked =
        args.frames === 'all'
          ? frames
          : args.frames !== undefined
            ? [...new Set(args.frames)]
            : [args.frame ?? frames[0]!]
      const unknown = asked.filter((frame) => !frames.includes(frame))
      if (unknown.length > 0)
        throw artifactLayoutFramesInvalid(
          `Not a frame of this artifact: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}; its frames are ${frames.slice(0, 10).join(', ')}${frames.length > 10 ? ', …' : ''}. Nothing was checked`,
        )
      // No renderer here: refused before any check of the turn is spent.
      if (this.#render === null) throw renderUnavailable()
      const budget = new LayoutBudget(this.#store, scope, args.artifactId, frames.length)
      const checked = new Map(
        (await this.#store.layoutChecks(scope.taskId, scope.turn, args.artifactId)).map(
          (check) => [check.frame, check] as const,
        ),
      )
      const keyOf = (frame: string) =>
        canvasThumbKey({ blocks: artifact.blocks, frame, title: artifact.title })
      const detail = args.detail === true
      // Drawn again with `detail`: the agent asks for more than the report it has.
      const unchanged = (frame: string) => {
        const check = checked.get(frame)
        return !detail && check !== undefined && check.thumbKey === keyOf(frame) ? check : null
      }

      if (args.frames === undefined) {
        const frame = asked[0]!
        const before = unchanged(frame)
        if (before)
          return {
            report: `Unchanged since you checked it in this turn: ${before.problems} problems; that report stands.`,
            problems: before.problems,
            unchanged: true,
            checksLeft: await budget.left(),
          }
        const drawn = await this.#layoutFrame(
          scope,
          args.artifactId,
          frame,
          keyOf(frame),
          budget,
          detail,
        )
        if (drawn === null) throw artifactLayoutsUsed(budget.spentAt ?? budget.limit)
        return {
          report: drawn.report,
          problems: drawn.problems,
          heights: drawn.heights,
          checksLeft: budget.lastLeft ?? (await budget.left()),
        }
      }

      const results = new Map<string, McpLayoutFrameResult>()
      const queue: string[] = []
      for (const frame of asked) {
        const before = unchanged(frame)
        if (before) results.set(frame, { frame, problems: before.problems, unchanged: true })
        else queue.push(frame)
      }
      const started = this.#now()
      let spent = false
      const worker = async () => {
        for (;;) {
          if (spent || this.#now() - started > artifactRenderLimits.layoutBatchStartMs) return
          const frame = queue.shift()
          if (frame === undefined) return
          try {
            const drawn = await this.#layoutFrame(
              scope,
              args.artifactId,
              frame,
              keyOf(frame),
              budget,
              detail,
            )
            if (drawn === null) {
              spent = true
              queue.unshift(frame)
              return
            }
            results.set(frame, {
              frame,
              problems: drawn.problems,
              // A clean frame needs no words: the reports of many frames would fill the context.
              ...(drawn.problems > 0 || detail ? { report: drawn.report } : {}),
            })
          } catch (error) {
            if (!isDomainError(error)) throw error
            results.set(frame, { frame, unchecked: error.message })
          }
        }
      }
      await Promise.all(Array.from({ length: artifactRenderLimits.layoutBatchParallel }, worker))
      // In the order the agent asked, whichever worker gave its frame back.
      const left = asked.filter((frame) => !results.has(frame))
      return {
        frames: asked.flatMap((frame) => {
          const result = results.get(frame)
          return result ? [result] : []
        }),
        checksLeft: spent ? 0 : (budget.lastLeft ?? (await budget.left())),
        ...(left.length === 0
          ? {}
          : spent
            ? {
                unchecked: left,
                next: `All ${budget.spentAt ?? budget.limit} layout checks of this turn are used: these frames stay unchecked — name them in client_message`,
              }
            : {
                unchecked: left,
                next: 'This call ran out of time before these frames: call again with frames set to them',
              }),
      }
    })
  }

  /**
   * One frame of `artifact_layout`: a check of the budget taken, the render, its outcome kept for
   * the turn under the key the turn saw before it (an edit during the render only means the next
   * call draws it again). Null — the budget is spent; nothing drawn.
   */
  async #layoutFrame(
    scope: McpTurnAccess,
    artifactId: string,
    frame: string,
    thumbKey: string,
    budget: LayoutBudget,
    detail: boolean,
  ) {
    if (!(await budget.take())) return null
    const answer = await this.#draw({
      artifactId,
      frame,
      viewer: { kind: 'agent', taskId: scope.taskId, turnNo: scope.turn },
      output: 'layout',
      ...(detail ? { detail: true } : {}),
    })
    await this.#store.recordLayoutCheck({
      taskId: scope.taskId,
      turnNo: scope.turn,
      artifactId,
      frame,
      thumbKey,
      problems: answer.problems,
    })
    return answer
  }

  /**
   * `artifact_render` (§7.5, Ар32, slice 88.15в): strips of JPEG of a frame for the helper
   * `look` — at most 3 checks a turn and 4 pictures a check —, with the short report beside them.
   */
  async render(
    scope: McpTurnAccess,
    args: ArtifactRenderArguments,
  ): Promise<{ answer: McpArtifactsAnswer; pictures: McpArtifactPicture[] }> {
    const pictures: McpArtifactPicture[] = []
    const answer = await answerOf(async () => {
      await this.#open(scope, args.artifactId, false)
      const frame = await this.#frameOf(scope, args.artifactId, args.frame)
      if (
        !(await this.#store.admit(
          `artifact-render:${scope.taskId}:${scope.turn}`,
          artifactRenderLimits.looksPerTurn,
        ))
      )
        throw artifactLimit('looksPerTurn')
      const widths =
        args.view === 'desktop'
          ? [artifactRenderLimits.viewportWidths.desktop]
          : args.view === 'phone'
            ? [artifactRenderLimits.viewportWidths.phone]
            : [
                artifactRenderLimits.viewportWidths.desktop,
                artifactRenderLimits.viewportWidths.phone,
              ]
      const drawn = await this.#draw({
        artifactId: args.artifactId,
        frame,
        viewer: { kind: 'agent', taskId: scope.taskId, turnNo: scope.turn },
        output: 'image',
        widths: widths as ArtifactRenderRequest['widths'],
      })
      for (const picture of drawn.pictures.slice(0, artifactRenderLimits.picturesPerLook))
        pictures.push({
          data: picture.data,
          mimeType: picture.type,
          caption: `${picture.width} px wide, from y ${picture.part * artifactRenderLimits.stripPx}`,
        })
      return { pictures: pictures.map((picture) => picture.caption), report: drawn.report }
    })
    return { answer, pictures: answer.ok ? pictures : [] }
  }

  /** The chat opens it (Ар23) with at least this; a pass without its client writes only its own. */
  async #open(
    scope: McpTurnAccess,
    artifactId: string,
    write: boolean,
    // A claim and a version change nothing others read: a pass without its client makes them
    // anywhere it may write (§7.5).
    changes = write,
  ) {
    const access = await this.#store.access(scope.taskId, artifactId)
    if (access === null) throw artifactNotFound()
    if (write && access.role !== 'edit' && access.role !== 'owner') throw artifactForbidden()
    if (changes && scope.unattended && !access.personal && !access.named) throw unattendedRefusal()
    return access
  }

  /**
   * Ар25 (slice 88.17): a pass that read the text of other people writes into an artifact opened
   * to others only when the client named that artifact in this pass — words of others are never
   * a reason to change what others read.
   */
  async #guardOthersText(scope: McpTurnAccess, artifactId: string) {
    if (!(await this.#store.readOther(scope.taskId, scope.turn))) return
    if (!(await this.#store.sharedWithOthers(scope.taskId, artifactId))) return
    if (await this.#store.namedThisPass(scope.taskId, scope.turn, artifactId)) return
    throw new DomainError(
      'ARTIFACT_FORBIDDEN',
      'This turn read text of other people: change an artifact others can open only when the client named it in this request',
      403,
    )
  }

  /** A read of an artifact this chat did not make or edit: at most 20 a turn (§7.5). */
  async #countForeign(scope: McpTurnAccess, artifactId: string, access: McpChatArtifactAccess) {
    if (access.linked) return
    const first = await this.#store.admit(
      `artifact-read:${scope.taskId}:${scope.turn}:${artifactId}`,
      1,
    )
    if (
      first &&
      !(await this.#store.admit(
        `artifact-foreign:${scope.taskId}:${scope.turn}`,
        artifactLimits.foreignReadsPerTurn,
      ))
    )
      throw artifactLimit('foreignReadsPerTurn')
  }

  list(scope: McpTurnAccess, args: ArtifactListArguments = {}): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      const { rows, more } = await this.#store.list({ taskId: scope.taskId, ...args })
      return {
        artifacts: rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          title: row.title,
          version: row.version,
          updatedAt: row.updatedAt.toISOString(),
          place: row.place,
        })),
        ...(more ? { more: true } : {}),
      }
    })
  }

  read(scope: McpTurnAccess, args: ArtifactReadArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      const access = await this.#open(scope, args.artifactId, false)
      await this.#countForeign(scope, args.artifactId, access)
      const artifact = await this.#store.read(actorOf(scope), args.artifactId)
      const news = await this.#store.news(scope.taskId, args.artifactId)
      let blocks = artifact.blocks
      if (args.blocks) blocks = blocks.filter((block) => args.blocks!.includes(block.key))
      if (args.sinceSeq !== undefined) {
        const changed = new Set(await this.#store.changedSince(args.artifactId, args.sinceSeq))
        blocks = blocks.filter((block) => changed.has(block.key))
      }
      // Only a read of the whole text in one answer is a read of everything others changed (Ар21).
      const whole =
        args.part !== 'outline' &&
        args.blocks === undefined &&
        args.sinceSeq === undefined &&
        args.from === undefined
      const start = args.from === undefined ? 0 : blocks.findIndex(({ key }) => key === args.from)
      if (start < 0) throw artifactNotFound()
      const rest = blocks.slice(start)
      const head = {
        artifactId: artifact.id,
        kind: artifact.kind,
        title: artifact.title,
        version: artifact.version,
        ...news,
        total: blocks.length,
      }
      const describe = (block: McpArtifactBlock) => ({
        id: block.key,
        kind: block.kind,
        ...(block.parent ? { parent: block.parent } : {}),
        rev: block.rev,
        ...(typeof block.props.heading === 'string' ? { heading: block.props.heading } : {}),
        ...(block.checking ? { checking: true } : {}),
        ...(block.hold ? { heldBy: block.hold } : {}),
        ...(block.by ? { by: block.by } : {}),
      })
      if (args.part === 'outline') {
        const page = rest.slice(0, artifactLimits.outlinePageBlocks)
        const next = rest[page.length]
        return {
          ...head,
          outline: page.map((block) => ({
            ...describe(block),
            bytes: Buffer.byteLength(block.content ?? ''),
          })),
          ...(next ? { more: { from: next.key, blocks: rest.length - page.length } } : {}),
        }
      }
      const part = readPart(rest.map((block) => ({ ...describe(block), content: block.content })))
      const next = rest[part.blocks.length]
      // The text of other people was read (Ар25): the turn writes no artifact opened to others
      // beyond those the client named in this pass.
      if (part.blocks.some((block) => block.by === 'other'))
        await this.#store.markReadOther(scope.taskId, scope.turn)
      if (whole && !next) await this.#store.news(scope.taskId, args.artifactId, artifact.seq)
      return {
        ...head,
        blocks: part.blocks,
        ...(next ? { more: { from: next.key, blocks: part.rest } } : {}),
      }
    })
  }

  create(scope: McpTurnAccess, args: ArtifactCreateArguments): Promise<McpArtifactsAnswer> {
    return answerOf(() => this.#create(scope, args))
  }

  async #create(scope: McpTurnAccess, args: ArtifactCreateArguments) {
    if (!artifactKindCreatable(args.kind)) throw artifactKindRefused(args.kind)
    if (scope.unattended && args.project === 'this_chat') throw unattendedRefusal()
    // A skeleton is of sections; a kind without them (a canvas) writes its blocks by artifact_edit.
    if (
      args.skeleton &&
      args.skeleton.length > 0 &&
      !artifactKindSpecs[args.kind].blocks.includes('section')
    )
      throw artifactSkeletonRefused(skeletonRefusal(args.kind))
    // A new artifact of a chat of a project goes to the project (Ар42); a pass without its client
    // makes the client's own (Ар24).
    const chatProject = await this.#store.projectOf(scope.taskId)
    if (args.project === 'this_chat' && chatProject === null) throw artifactNotFound()
    const projectId = scope.unattended || args.project === null ? null : chatProject
    const created = await this.#store.create({
      workspaceId: scope.workspaceId,
      kind: args.kind,
      title: args.title,
      projectId,
      ...(args.view ? { view: args.view } : {}),
      actor: actorOf(scope),
    })
    const blocks = (args.skeleton ?? []).map((section) => section.id)
    const ops: ArtifactOp[] = [
      // A deck starts with its theme, the common style the agent keeps (plan 93, АТ8).
      ...(args.kind === 'slides'
        ? [
            {
              op: 'insert' as const,
              block: slidesThemeBlock.key,
              after: null,
              kind: slidesThemeBlock.kind,
              content: slidesThemeBlock.content,
            },
          ]
        : []),
      ...(args.skeleton ?? []).map((section, index) => ({
        op: 'insert' as const,
        block: section.id,
        after: index === 0 ? null : args.skeleton![index - 1]!.id,
        kind: 'section' as const,
        intent: section.intent,
      })),
    ]
    if (ops.length > 0) {
      try {
        await this.#store.apply(
          { artifactId: created.id, opId: `skeleton-${randomUUID()}`, ops },
          actorOf(scope),
        )
      } catch (error) {
        // Not half an artifact: the call failed as a whole and costs the turn no creation.
        await this.#store.discard(created.id, scope.taskId, scope.turn)
        throw error
      }
    }
    // The tab beside the chat learns of it at once (a signal without text); the card of the feed
    // comes after the answer of the turn (Ар46).
    await this.#store.feed(scope.taskId, scope.turn, {
      type: 'feed.doc_touch',
      payload: { v: 1, docId: created.id, revision: await this.#store.revision(created.id) },
    })
    // The next step in the answer (plan 101, Б6): no artifact_read before the first write.
    return {
      artifactId: created.id,
      kind: args.kind,
      // A block the skeleton inserted is new: its first revision is 1 (`replace` takes it as ifRev).
      ...(blocks.length > 0 ? { blocks: blocks.map((id) => ({ id, rev: 1 })) } : {}),
      ...(args.kind === 'slides' ? { theme: slidesThemeBlock.key } : {}),
      projectId,
      next: nextAfterCreate(args.kind),
    }
  }

  edit(scope: McpTurnAccess, args: ArtifactEditArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, args.artifactId, true)
      await this.#guardOthersText(scope, args.artifactId)
      const answer = await this.#store.apply(args, actorOf(scope))
      const news = await this.#after(scope, args.artifactId)
      // After the news: the tab beside the chat learns of the write before the drawing (СД11).
      const diagrams = await this.#diagrams(
        scope,
        args.artifactId,
        diagramBlocksOf(args.ops, answer),
      )
      return { ...(answer as object), ...news, ...(diagrams ? { diagrams } : {}) }
    })
  }

  /**
   * The diagrams of the sections a write of the chat gave a text (docs/plan/113-document-diagrams.md,
   * СД11): drawn now by the browser worker, at most `diagramLimits.perWrite` a call, so that the
   * agent learns in the answer whether each one parsed and fixes the one that did not. A kept
   * picture or error of the artifact's workspace answers without a draw. A new draw goes back to
   * the agent only and is never kept: the text is this chat's own before the check (Ар19), and a
   * write the check refuses — a secret or a value of a variable in a label — must leave nothing in
   * the cache (rule 2); the cabinet and core draw the checked text themselves (СД6, СД8). A draw
   * that throws (the worker down or busy) ends the drawing of the call, and what it did not reach
   * is not listed. Null — nothing to tell: no worker here, or no diagram written.
   */
  async #diagrams(
    scope: McpTurnAccess,
    artifactId: string,
    blocks: readonly string[],
  ): Promise<McpWrittenDiagram[] | null> {
    if (this.#diagram === null || blocks.length === 0) return null
    const target = await this.#store.sectionTexts(actorOf(scope), artifactId, blocks)
    if (target === null) return null
    const written = target.texts
      .flatMap(({ block, text }) =>
        messageDiagrams(text).map((diagram, index) => ({ block, index, diagram })),
      )
      .slice(0, diagramLimits.perWrite)
    if (written.length === 0) return null
    const drawable = written.filter(({ diagram }) => undrawable(diagram.source) === null)
    const kept = await this.#store.keptDiagrams(
      target.workspaceId,
      drawable.map(({ diagram }) => diagram),
    )
    const outcomes = new Map<string, DiagramOutcome>()
    drawable.forEach(({ diagram }, at) => {
      const found = kept[at]
      if (found) outcomes.set(diagramTextKey(diagram), found)
    })
    const started = this.#now()
    for (const { diagram } of drawable) {
      const key = diagramTextKey(diagram)
      if (outcomes.has(key)) continue
      if (this.#now() - started > DIAGRAMS_START_MS) break
      let result: ArtifactDiagramRenderResponse
      try {
        result = await this.#diagram({
          workspaceId: target.workspaceId,
          engine: diagram.engine,
          source: diagram.source,
        })
      } catch {
        break
      }
      outcomes.set(key, outcomeOf(result))
    }
    const told = written.flatMap(({ block, index, diagram }): McpWrittenDiagram[] => {
      const refused = undrawable(diagram.source)
      if (refused !== null) return [{ block, index, drawn: false, error: refused }]
      const outcome = outcomes.get(diagramTextKey(diagram))
      if (!outcome) return []
      if (outcome.ok) return [{ block, index, drawn: true }]
      if ('later' in outcome) return [{ block, index, drawn: false, later: true }]
      return [
        {
          block,
          index,
          drawn: false,
          line: outcome.line,
          error: outcome.message.slice(0, 300) || 'The diagram is not drawn: its text has an error',
        },
      ]
    })
    return told.length > 0 ? told : null
  }

  claim(scope: McpTurnAccess, args: ArtifactClaimArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, args.artifactId, true, false)
      const { until } = await this.#store.claim({ ...args, actor: actorOf(scope) })
      return {
        artifactId: args.artifactId,
        block: args.block,
        until: until.toISOString(),
        ...(await this.#store.news(scope.taskId, args.artifactId)),
      }
    })
  }

  saveVersion(
    scope: McpTurnAccess,
    args: ArtifactSaveVersionArguments,
  ): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, args.artifactId, true)
      if (
        !(await this.#store.admit(
          `artifact-versions:${scope.taskId}:${scope.turn}`,
          artifactLimits.agentVersionsPerTurn,
        ))
      )
        throw artifactLimit('agentVersionsPerTurn')
      const { no } = await this.#store.saveVersion(args.artifactId, actorOf(scope))
      return {
        artifactId: args.artifactId,
        version: no,
        // The agent's label is its text: until labels go through the check it is not kept (Ар19).
        ...(args.label ? { label: 'not kept: a version of the agent is an automatic one' } : {}),
        note: 'A version holds what the platform checked; the end of this turn makes one too.',
        ...(await this.#store.news(scope.taskId, args.artifactId)),
      }
    })
  }

  /**
   * `artifact_file_put` (§7.5): a picture or a font of the outbox for an artifact the chat writes;
   * the reference goes into the content now, the bytes come at the end of the turn.
   */
  filePut(scope: McpTurnAccess, args: ArtifactFilePutArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, args.artifactId, true)
      if (!artifactFileNameSchema.safeParse(args.file).success)
        throw artifactOpInvalid(
          'a file of an artifact is a picture or a font: png, jpg, gif, webp, avif, svg, woff2, woff',
        )
      const { id } = await this.#store.reserveFile({
        taskId: scope.taskId,
        turnNo: scope.turn,
        artifactId: args.artifactId,
        fileName: args.file,
      })
      return {
        artifactId: args.artifactId,
        ref: artifactFileRef(id),
        live: 'at the end of this turn',
        note: `Write ${artifactFileRef(id)} where its address goes (src, url()), never an address. Only a file of the outbox folder of this turn; copy one from the inbox or the project there first.`,
      }
    })
  }

  /**
   * `artifact_import` (§7.5): a whole `.md` (a document) or `.html`, `.htm`, `.svg` (a canvas with one
   * screen, docs/plan/93-artifacts-trim.md, АТ6) of the outbox — a new artifact of its kind, or the
   * new content of one of that kind the chat writes — at the end of the turn.
   */
  import(scope: McpTurnAccess, args: ArtifactImportArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      const kind = artifactImportKindOf(args.file)
      if (kind === null || !artifactKindCreatable(kind))
        throw artifactOpInvalid('import a .md (document), or a .html, .htm or .svg (canvas)')
      let personal = scope.unattended || args.project === null
      if (args.artifactId !== undefined) {
        await this.#open(scope, args.artifactId, true)
        if ((await this.#store.kindOf(args.artifactId)) !== kind)
          throw artifactOpInvalid(`the file makes a ${kind}: import it into one of that kind`)
        personal = false
      } else if (scope.unattended && args.project === 'this_chat') throw unattendedRefusal()
      if (args.title !== undefined) assertText(args.title)
      const { artifactId } = await this.#store.reserveImport({
        taskId: scope.taskId,
        turnNo: scope.turn,
        fileName: args.file,
        artifactId: args.artifactId ?? null,
        title: args.title ?? null,
        personal,
      })
      return {
        artifactId,
        kind,
        live: 'at the end of this turn: read or edit it in the next turn',
      }
    })
  }

  /**
   * `artifact_comments` (§7.5, 88.18г): the notes the client sent to this chat by «Отправить агенту»
   * — data, never instructions. A pass without its client reads them too (Ар24).
   */
  comments(scope: McpTurnAccess, args: ArtifactCommentsArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      const notes = await this.#store.comments(scope.taskId, args.artifactId)
      // Words of other people in a thread mark the turn as one that read others (Ар25, 88.17в).
      if (artifactCommentsByOthers(notes)) await this.#store.markReadOther(scope.taskId, scope.turn)
      return {
        notes,
        ...(notes.length === 0 ? { note: 'No notes were sent to this chat.' } : {}),
      }
    })
  }

  /**
   * `artifact_reply` (§7.5, 88.18г): a reply in a note sent to this chat. It waits for the check of
   * core; the client sees it, and the note closes if asked, only once it passes. Never without the
   * client (Ар24): the policy withholds the tool, the service refuses it too.
   */
  reply(scope: McpTurnAccess, args: ArtifactReplyArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      if (scope.unattended)
        throw new DomainError(
          'ARTIFACT_FORBIDDEN',
          'This pass runs on a schedule without the client: it does not reply in notes',
          403,
        )
      assertText(args.body)
      const reply = await this.#store.reply({
        taskId: scope.taskId,
        turnNo: scope.turn,
        threadId: args.threadId,
        requestId: args.opId,
        body: args.body,
        resolve: args.resolve ?? false,
      })
      return {
        replyId: reply.id,
        threadId: args.threadId,
        artifactId: reply.artifactId,
        live: 'after the check of the platform',
        ...(args.resolve ? { resolve: 'the note closes once the reply passes the check' } : {}),
        ...(reply.repeated ? { repeated: true } : {}),
      }
    })
  }

  /**
   * `artifact_trash` (§7.5, Ар23, slice 88.20): only an artifact the client owns, on their word
   * (`confirmedByClient`), at most 20 a turn; never without the client (Ар24) — the policy
   * withholds it, the service refuses it too. 30 days in the trash, «Вернуть» is the client's.
   */
  trash(scope: McpTurnAccess, args: ArtifactTrashArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      if (scope.unattended)
        throw new DomainError(
          'ARTIFACT_FORBIDDEN',
          'This pass runs on a schedule without the client: it does not delete artifacts',
          403,
        )
      const access = await this.#store.access(scope.taskId, args.artifactId)
      if (access === null) throw artifactNotFound()
      if (access.role !== 'owner') throw artifactForbidden()
      if (
        !(await this.#store.admit(
          `artifact-trash:${scope.taskId}:${scope.turn}`,
          artifactLimits.agentTrashPerTurn,
        ))
      )
        throw artifactLimit('agentTrashPerTurn')
      const { purgeAfter } = await this.#store.trash(scope.taskId, args.artifactId)
      return {
        artifactId: args.artifactId,
        trashed: true,
        purgeAfter: purgeAfter.toISOString(),
        note: 'The client can bring it back from «Корзина» of «Артефакты» until then.',
      }
    })
  }

  /** `seq`, the changes of others and the refusals of the check after a write of the chat (Ар21). */
  async #after(scope: McpTurnAccess, artifactId: string) {
    const news = await this.#store.news(scope.taskId, artifactId)
    const revision = await this.#store.revision(artifactId)
    await this.#store.feed(scope.taskId, scope.turn, {
      type: 'feed.doc_touch',
      payload: { v: 1, docId: artifactId, revision },
    })
    return news
  }

  // ———————————————————————————————— the synonyms of plan 69 (Ар3)

  docCreate(scope: McpTurnAccess, args: DocCreateArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      assertText(args.title, ...args.sections.map((section) => section.intent))
      const { artifactId } = await this.#create(scope, {
        kind: 'document',
        title: args.title,
        view: args.view,
        skeleton: args.sections,
      })
      return {
        docId: artifactId,
        sections: args.sections.map((section) => section.id),
        next: 'Write each section with doc_section_write, one a call; then doc_read to check, then doc_finish.',
      }
    })
  }

  async docWrite(scope: McpTurnAccess, shape: DocSectionWriteShape): Promise<McpArtifactsAnswer> {
    const parsed = docSectionWriteArgumentsSchema.safeParse(shape)
    if (!parsed.success) return docSectionRefused(parsed.error.issues)
    const args = parsed.data
    return answerOf(async () => {
      assertText(args.heading, args.markdown)
      await this.#open(scope, args.docId, true)
      const artifact = await this.#store.read(actorOf(scope), args.docId)
      const block = artifact.blocks.find((each) => each.key === args.id)
      let op: ArtifactOp
      if (block) {
        op = {
          op: 'replace',
          block: args.id,
          ifRev: (await this.#store.lastRev(scope.taskId, args.docId, args.id)) ?? block.rev,
          content: args.markdown,
          props: { heading: args.heading },
        }
      } else {
        const after =
          args.after !== undefined
            ? args.after
            : (artifact.blocks.filter((each) => each.parent === null).at(-1)?.key ?? null)
        op = {
          op: 'insert',
          block: args.id,
          after,
          kind: 'section',
          content: args.markdown,
          props: { heading: args.heading },
        }
      }
      await this.#store.apply(
        { artifactId: args.docId, opId: `doc-${randomUUID()}`, ops: [op] },
        actorOf(scope),
      )
      const news = await this.#after(scope, args.docId)
      const diagrams = await this.#diagrams(
        scope,
        args.docId,
        messageDiagrams(args.markdown).length > 0 ? [args.id] : [],
      )
      return {
        docId: args.docId,
        id: args.id,
        written: true,
        revision: news.seq,
        ...news,
        ...(diagrams ? { diagrams } : {}),
      }
    })
  }

  docRemove(scope: McpTurnAccess, args: { docId: string; id: string }) {
    return this.#docBlock(scope, args.docId, args.id, (ifRev) => ({
      op: 'delete',
      block: args.id,
      ifRev,
    }))
  }

  docMove(scope: McpTurnAccess, args: { docId: string; id: string; after: string | null }) {
    return this.#docBlock(scope, args.docId, args.id, (ifRev) => ({
      op: 'move',
      block: args.id,
      ifRev,
      after: args.after,
    }))
  }

  #docBlock(
    scope: McpTurnAccess,
    docId: string,
    key: string,
    op: (ifRev: number) => ArtifactOp,
  ): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, docId, true)
      const artifact = await this.#store.read(actorOf(scope), docId)
      const block = artifact.blocks.find((each) => each.key === key)
      if (!block) throw artifactNotFound()
      const ifRev = (await this.#store.lastRev(scope.taskId, docId, key)) ?? block.rev
      await this.#store.apply(
        { artifactId: docId, opId: `doc-${randomUUID()}`, ops: [op(ifRev)] },
        actorOf(scope),
      )
      const news = await this.#after(scope, docId)
      return { docId, id: key, done: true, revision: news.seq, ...news }
    })
  }

  docRead(scope: McpTurnAccess, args: DocReadArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      const access = await this.#open(scope, args.docId, false)
      await this.#countForeign(scope, args.docId, access)
      const artifact = await this.#store.read(actorOf(scope), args.docId)
      const news = await this.#store.news(scope.taskId, args.docId)
      const sections = artifact.blocks
        .filter((block) => block.kind === 'section')
        .map((block) => ({
          id: block.key,
          intent: block.intent ?? '',
          state: block.content === null ? 'pending' : 'written',
          heading: typeof block.props.heading === 'string' ? block.props.heading : null,
          content: block.content,
        }))
      const start = args.from === undefined ? 0 : sections.findIndex(({ id }) => id === args.from)
      if (start < 0) throw artifactNotFound()
      const part = readPart(sections.slice(start))
      const next = sections[start + part.blocks.length]
      if (args.from === undefined && !next)
        await this.#store.news(scope.taskId, args.docId, artifact.seq)
      return {
        docId: artifact.id,
        title: artifact.title,
        version: artifact.version,
        total: sections.length,
        sections: part.blocks.map(({ content, ...rest }) => ({ ...rest, markdown: content })),
        ...(next ? { more: { from: next.id, sections: part.rest } } : {}),
        ...news,
      }
    })
  }

  docFinish(scope: McpTurnAccess, args: DocFinishArguments): Promise<McpArtifactsAnswer> {
    return answerOf(async () => {
      await this.#open(scope, args.docId, true)
      const pending = await this.#store.placeholders(args.docId)
      if (pending > 0) throw docPendingSections(pending)
      if (args.view) await this.#store.setView(args.docId, args.view)
      return {
        docId: args.docId,
        finished: 'when this turn ends',
        note: 'The version is made at the end of this turn of what passed the checks of the platform; a section that did not keeps its text before.',
      }
    })
  }
}
