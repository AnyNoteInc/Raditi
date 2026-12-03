/**
 * The bounds of artifacts (docs/plan/88-artifacts.md, Ар52, §7.2, §7.12). Constants, not tariff
 * settings: the agent's tools, core, the cabinet and the renderer read the same numbers.
 */

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

export const artifactLimits = Object.freeze({
  /** Blocks, versions, files and copies of one workspace together; without a tariff — 200 MiB. */
  workspaceBytes: GiB,
  workspaceBytesWithoutTariff: 200 * MiB,
  /** Artifacts of a workspace, the trash not counted. */
  workspaceArtifacts: 1000,
  /** Blocks of one artifact. */
  blocks: 200,
  /** One block: its content in bytes of UTF-8 (a frame's part — with the ids the server adds). */
  blockBytes: 32 * KiB,
  /** One batch of operations: its JSON in bytes, and its JSON values (keys not counted). */
  batchJsonBytes: 90 * KiB,
  batchJsonNodes: 4000,
  /** Operations of one batch (§7.2). */
  batchOps: 50,
  /** The checked text of one artifact. */
  artifactBytes: 2 * MiB,
  /** A version (`chat_document_versions.size_bytes`). */
  versionBytes: 2 * MiB,
  /** The files of one artifact, and one file. */
  filesBytes: 50 * MiB,
  fileBytes: 5 * MiB,
  /** Versions kept: the last automatic ones, and the named ones (those named by the agent are automatic). */
  automaticVersions: 50,
  namedVersions: 100,
  versionLabelChars: 60,
  /** The journal of operations of one artifact: whichever comes first. */
  journalDays: 30,
  journalOps: 10_000,
  /** What one turn of the agent may do (Ар21, rule 4). */
  agentWritesPerTurn: 120,
  agentArtifactsPerTurn: 20,
  agentCreatesPerTurn: 10,
  agentTrashPerTurn: 20,
  agentVersionsPerTurn: 10,
  agentImportsPerTurn: 5,
  /** Artifacts of other people one turn reads. */
  foreignReadsPerTurn: 20,
  /** `artifact_read`: the outline by pages, the blocks by parts. */
  outlinePageBlocks: 200,
  readPartBytes: 48 * KiB,
  /** `artifact_list`: rows of one answer. */
  listRows: 50,
  /** `changedSinceYourRead`: the ids an answer names before `more`. */
  changedIdsShown: 50,
  /** Imports from the outbox (`artifact_import`). */
  importBytes: 2 * MiB,
  /** Leases: of a person while typing, and of the agent by `artifact_claim`. */
  humanLeaseSeconds: 30,
  /** Artifacts one message of the client may name with `@artifact:<id>` (Ар47). */
  mentionsPerMessage: 10,
  claimSeconds: 120,
  /** How often core checks the agent's writes, as the sections of plan 74. */
  checkIntervalMs: 1500,
  /** Manual edits are glued into one version within this window. */
  versionGlueMinutes: 5,
  /** Links and recipients of one artifact. */
  linksPerArtifact: 10,
  recipientsPerArtifact: 50,
  /** Invitations: from one user a day, and to one artifact. */
  invitesPerUserDay: 50,
  invitesPerArtifact: 10,
  /** Opening a link from one address: 30 in 10 minutes. */
  linkOpensPerWindow: 30,
  linkOpenWindowMinutes: 10,
  /** Manual edits a second of one user. */
  manualEditsPerSecond: 10,
  /** Comments of an artifact, and one comment. */
  comments: 2000,
  commentChars: 2000,
  /** The agent's answers in threads, an hour, of one artifact. */
  agentRepliesPerHour: 60,
  /** Live frames on a canvas: only in view and at a scale of 30 % and more (spike 6). */
  liveFrames: 4,
  liveFrameMinScale: 0.3,
  /** Open tabs of artifacts and files beside a chat (Ар44). */
  openTabs: 8,
  /** Lines of `<project-artifacts>` in the instructions of a pass (Ар26). */
  projectArtifactLines: 30,
  /** Days in the trash. */
  trashDays: 30,
  /** A link's own terms besides «без срока» (Ар33). */
  linkTermsDays: [7, 30] as readonly number[],
  /** A link's token in bytes before encoding. */
  linkTokenBytes: 32,
  /** A cookie of the token without a session (Ар33). */
  shareCookieMinutes: 60,
  /** Hidden keeping of the deleted content of shared artifacts, and the journal of facts (Ар56). */
  hiddenKeepMonths: 6,
  factsJournalYears: 3,
})

/** The renderer of frames and diagrams in `apps/browser` (§7.12, spikes 3 and 7). */
export const artifactRenderLimits = Object.freeze({
  loadMs: 3000,
  /** The responsiveness probe until the clock is frozen; two probes without an answer stop it. */
  probeIntervalMs: 500,
  probesMissedToStop: 2,
  settleMs: 1000,
  scrollPassMs: 2500,
  scrollPassPx: 16_000,
  probeMs: 5000,
  pngMaxCssPx: 16_000,
  thumbnailWidths: [480, 195] as readonly number[],
  /** One width with every output, and one call of `artifact_layout`. */
  widthMs: 30_000,
  layoutCallMs: 20_000,
  /**
   * Frames `artifact_layout` draws a turn for one artifact (§7.5; plan 101, С7): two a frame of
   * it, at least `layoutsPerTurn`, at most `layoutsPerTurnMax` — also the ceiling of the turn over
   * every artifact. A frame unchanged since its check in this turn is not drawn again and spends
   * nothing.
   */
  layoutsPerTurn: 20,
  layoutsPerFrame: 2,
  layoutsPerTurnMax: 120,
  /** Frames one call of `artifact_layout` may name. */
  layoutFramesPerCall: 120,
  /**
   * A call of `artifact_layout` with several frames starts no new one after this (plan 101, С7):
   * each may wait the 35 s of the worker's render, all within the 60 s of an MCP call of the CLI;
   * the frames not reached come back to be sent again.
   */
  layoutBatchStartMs: 15_000,
  /** Frames drawn at once by one call: the pool is 2 containers of 2 renders, a screen takes 2. */
  layoutBatchParallel: 2,
  layoutReportChars: 1500,
  /** Quotes of the frame's text the report may carry. */
  layoutQuoteChars: 32,
  /**
   * A script error Chromium names a property in (`Failed to read the 'x' property from 'Y'`): quoted
   * whole enough to show the property, so the model tells its own error from the platform's (plan 101, Б1).
   */
  layoutErrorQuoteChars: 96,
  /** A slide of «Презентация» is one view of 1280×720 (16:9, 88.25). */
  viewportWidths: { desktop: 1440, phone: 390, slide: 1280 },
  viewportHeights: { desktop: 900, phone: 844, slide: 720 },
  v8HeapMb: 512,
  rendersPerContainer: 2,
  /** A render container: 1 CPU, memory, shm; recreated after 200 renders or 30 minutes. */
  containerCpus: 1,
  containerMemoryMiB: 1536,
  containerShmMiB: 256,
  containerRenders: 200,
  containerMinutes: 30,
  /** `artifact_render` for the helper `look`: checks a turn, pictures a check, strips of JPEG. */
  looksPerTurn: 3,
  picturesPerLook: 4,
  stripPx: 2000,
  /**
   * A diagram of Mermaid or PlantUML in an answer of the chat (docs/plan/91-chat-diagrams.md): text
   * and edges counted by the platform before the render, the render, the SVG.
   */
  diagramChars: 50_000,
  diagramEdges: 200,
  diagramRenderMs: 10_000,
  diagramSvgBytes: 512 * KiB,
})

/**
 * The diagrams of documents and pages (docs/plan/113-document-diagrams.md): what core draws at once,
 * what a page for reading carries, what a publication and a write of the agent wait for.
 */
export const diagramLimits = Object.freeze({
  /**
   * Diagrams core draws at once (СД4): the pool is 2 containers × 2 renders, shared with frames and
   * exports — a document of ten diagrams would get `RENDER_BUSY` on most of them otherwise.
   */
  drawsAtOnce: 2,
  /** The pictures of one page for reading, in base64 (СД7): the page itself is up to 2 MiB. */
  pageBytes: MiB,
  /** Diagrams a publication of the agent draws before its page (СД8); the rest stays code. */
  publishDraws: 12,
  /** How long a publication of the agent waits for its diagrams (СД8). */
  publishMs: 45_000,
  /** Diagrams `raditi_artifact_edit` draws after a write of a section (СД11). */
  perWrite: 5,
})

/**
 * The frames `artifact_layout` may draw a turn for an artifact of `frames` frames (plan 101, С7):
 * clamp(2 × frames, 20, 120) — a deck of 22 slides is checked whole, twice where it is fixed.
 */
export function artifactLayoutBudget(frames: number): number {
  const { layoutsPerFrame, layoutsPerTurn, layoutsPerTurnMax } = artifactRenderLimits
  return Math.min(layoutsPerTurnMax, Math.max(layoutsPerTurn, layoutsPerFrame * frames))
}
