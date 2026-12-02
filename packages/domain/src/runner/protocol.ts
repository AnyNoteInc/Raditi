import { z } from 'zod'

import {
  conflict,
  DomainError,
  driverPrepareInvalid,
  isDomainError,
  publicationTooLarge,
  repositoryTooLarge,
  repositoryUnsupported,
  sandboxCommandFailed,
  snapshotTooLarge,
  turnOutputRejected,
  turnOutputTooLarge,
} from '../errors.ts'
import { publicationLimits, publicationShaSchema, repoBranchSchema } from '../git/publication.ts'
import { sessionStateSchema, snapshotLimits } from '../sessions/session-state.ts'
import { outboxLimits } from '../tasks/chat-files.ts'
import {
  SNAPSHOT_SCHEMA_VERSION,
  snapshotManifestSchema,
  snapshotMetadataSchema,
} from '../sessions/snapshot-manifest.ts'
import {
  agentDriverIds,
  agentEventSchema,
  agentOutputLimits,
  preparedFilesSchema,
  preparedRunLimits,
} from '../ports/agent-driver.ts'
import {
  execCursorSchema,
  execExitSchema,
  execSpecSchema,
  MAX_SANDBOX_LEASE_MS,
  sandboxLabelsSchema,
  sandboxSpecSchema,
  type DestroyReason,
} from '../ports/sandbox-provider.ts'
import { attachmentLimits } from '../attachments/rules.ts'
import {
  assertTurnInbox,
  assertTurnProjectFiles,
  turnInboxLimits,
  turnInboxPathSchema,
  turnMayHoldInbox,
  turnProjectFilesLimits,
  turnProjectPathSchema,
  turnSkillPathSchema,
} from '../ports/turn-executor.ts'
import { accountSkillLimits, turnSkillFilesLimits } from '../account-skills/limits.ts'
import { projectLimits } from '../projects/limits.ts'
import { execLost, siteLeaseFenceSchema, snapshotHasCredential } from '../ports/turn-runner.ts'
import { envVarValueSchema } from '../workspace-env/env-vars.ts'

/**
 * Pull protocol between core and a runner VM — spec §8 «Раннер на песочной ВМ». The runner
 * long-polls core for commands and posts reports; it has no inbound port and no platform
 * credentials. Every message is a strict zod object: unknown fields are refused, not ignored.
 */

export const RUNNER_API_PREFIX = '/runner/v1'
export const runnerApiPaths = Object.freeze({
  poll: `${RUNNER_API_PREFIX}/poll`,
  reports: `${RUNNER_API_PREFIX}/reports`,
  reconcile: `${RUNNER_API_PREFIX}/reconcile`,
  openTasks: `${RUNNER_API_PREFIX}/open-tasks`,
})
const assignmentPath = (assignmentId: string) =>
  `${RUNNER_API_PREFIX}/assignments/${z.uuid().parse(assignmentId)}`
/** GET: the base bundle of a prepare command that has one (docs/plan/84-projects.md, ПР12). */
export const runnerBundlePath = (assignmentId: string) => `${assignmentPath(assignmentId)}/bundle`
/**
 * GET: the file of an open prepare at this place of its `inbox` (a turn whose chat has files of
 * the client), never more than its `sizeBytes`.
 */
export const runnerInboxPath = (assignmentId: string, index: number) =>
  runnerFilePath(assignmentId, 'inbox', index)

/**
 * Where a runner fetches the files a prepare puts into the sandbox: `inbox` — of the chat,
 * `project` — of the chat's project (docs/plan/84-projects.md, ПР8), `skills` — of the skills of
 * the account (docs/plan/97-skills.md, Нв13), by their place in the command.
 */
export const turnFileRoots = ['inbox', 'project', 'skills'] as const
export type TurnFileRoot = (typeof turnFileRoots)[number]

/** GET: the file of an open prepare at this place of its `inbox` or `projectFiles`. */
export const runnerFilePath = (assignmentId: string, root: TurnFileRoot, index: number) =>
  `${assignmentPath(assignmentId)}/${root}/${z
    .number()
    .int()
    .nonnegative()
    .lt(
      root === 'inbox'
        ? turnInboxLimits.files
        : root === 'project'
          ? turnProjectFilesLimits.files
          : turnSkillFilesLimits.files,
    )
    .parse(index)}`
/** GET: 32 bytes of the data key, `no-store`; only for an open restore or seal command. */
export const runnerKeyPath = (assignmentId: string, purpose: 'restore' | 'seal') =>
  `${assignmentPath(assignmentId)}/keys/${purpose}`
/** The parts a capture may upload: the candidate of a turn with a repository and the outbox. */
export type RunnerCandidatePart = 'patch' | 'untracked' | 'outbox'

/**
 * PUT: an untrusted captured part before the captured report — `patch` and `untracked` of a
 * capture with `baseSha` (docs/plan/84-projects.md, ПР12), and `outbox`, the files the agent left
 * for the client (docs/plan/66-chat-visuals.md, В8), of any capture that has one.
 */
export const runnerCandidatePath = (assignmentId: string, part: RunnerCandidatePart) =>
  `${assignmentPath(assignmentId)}/candidate/${part}`

/** The fence of the binary endpoints above, which have no JSON body. */
export const runnerHeaders = Object.freeze({
  session: 'x-raditi-runner-session',
  epoch: 'x-raditi-epoch',
  command: 'x-raditi-command',
})

/** Domain constants, not configuration: both sides must agree on them. */
export const runnerTimings = Object.freeze({
  /** Core holds a poll without commands this long. */
  pollHoldMs: 25_000,
  /** The poll is the heartbeat: a runner silent this long has lost its turns. */
  silentAfterMs: 90_000,
  /** A prepare command no runner took in this time fails the turn (RUNNER_UNAVAILABLE). */
  claimTimeoutMs: 30_000,
  /**
   * A delivered prepare its runner's polls miss this long — not held, not answered — fails the
   * turn (RUNNER_UNAVAILABLE) and frees the runner's slot.
   */
  prepareMissingMs: 2 * 60_000,
})

export const runnerLimits = Object.freeze({
  /** Serialized events of one output report. */
  outputBatchBytes: 1024 * 1024,
  /**
   * Serialized raw output one output or exit report carries for the sealed log
   * (docs/plan/101-harness-reliability.md, К2): the runner drops what does not fit, with a marker.
   */
  rawBatchBytes: 1024 * 1024,
  /** Raw stdout lines of one report: bounds the parse, the bytes bound the rest. */
  rawLines: 16_384,
  /** A JSON request body: an output batch, its raw output and their envelope. */
  bodyBytes: 2 * 1024 * 1024 + 64 * 1024,
  commands: 64,
  /**
   * The turns one runner may hold: not a limit of turns but of the protocol's lists (owner's
   * request of 13.11.2026, docs/plan/70-turn-without-time-limit.md, ВР26).
   */
  capacity: 1024,
  /** The tasks of the warm containers one open-tasks request asks about (docs/plan/93). */
  warmTasks: 16,
  /** Waiting assignments one claim offers the store, oldest first. */
  claimIds: 256,
  /** A container per turn the runner holds. */
  inventory: 1024,
  /** turnCredentials(): the LLM key, the MCP token and every secret file. */
  credentials: preparedRunLimits.secretFiles + 2,
  /** The values of the client's variables of one turn (plan 53, Р13): a site has up to 64. */
  envValues: 256,
  events: agentOutputLimits.turnEvents,
  /** One step of a prepare a runner times (runnerPrepareTimingsSchema); a longer one is capped. */
  prepareStepMs: 60 * 60 * 1000,
  /** Warm containers one runner may report waiting, or as its limit (runnerPollStatsSchema). */
  warmContainers: 1024,
})

// --- Runner identity ---------------------------------------------------------------------------

const RUNNER_ID = '[a-z0-9][a-z0-9-]{0,62}'
export const runnerIdSchema = z.string().regex(new RegExp(`^${RUNNER_ID}$`))
const RUNNER_TOKEN = new RegExp(`^rnr_(${RUNNER_ID})\\.[A-Za-z0-9_-]{43}$`)

/**
 * `rnr_<runnerId>.<256-bit base64url secret>`, read from RUNNER_TOKEN_FILE on the VM. Core keeps
 * only SHA-256 hashes of whole tokens. null for anything else; the token is never echoed.
 */
export function parseRunnerToken(token: string): { runnerId: string } | null {
  const match = RUNNER_TOKEN.exec(token)
  return match?.[1] ? { runnerId: match[1] } : null
}

// --- Shared pieces -----------------------------------------------------------------------------

const uuid = z.uuid()
const epoch = z.number().int().positive()
const sandboxRef = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)
const turnMs = z.number().int().positive().max(MAX_SANDBOX_LEASE_MS)
const fence = siteLeaseFenceSchema.strict()

/**
 * A presigned S3 request on the wire. A bearer capability: never logged, never in a sandbox.
 * The expiry is signed into the URL; the runner learns nothing else about S3.
 */
const presignedSchema = z
  .object({
    method: z.enum(['GET', 'PUT']),
    url: z
      .url({ protocol: /^https?$/ })
      .max(8192)
      .refine((url) => {
        const parsed = URL.parse(url)
        return parsed?.username === '' && parsed.password === '' && parsed.hash === ''
      }, 'expected a URL without credentials or fragment'),
    headers: z
      .record(z.string().regex(/^[a-z0-9-]{1,64}$/), z.string().max(1024))
      .refine((headers) => Object.keys(headers).length <= 8, 'too many signed headers'),
  })
  .strict()
export const presignedGetSchema = presignedSchema.extend({ method: z.literal('GET') }).strict()
/** Create-only: `If-None-Match: *` is signed, so the URL never overwrites an object. */
export const presignedPutSchema = presignedSchema
  .extend({ method: z.literal('PUT') })
  .strict()
  .refine((put) => put.headers['if-none-match'] === '*', 'expected a create-only PUT')

const destroyReasonSchema = z.enum([
  'completed',
  'failed',
  'cancelled',
  'timeout',
  'gc',
]) satisfies z.ZodType<DestroyReason>

/**
 * What the home part's AAD binds: the manifest without its parts (snapshotAad), with `git` for a
 * turn with a repository (docs/plan/84-projects.md, ПР12).
 */
export const snapshotSealBaseSchema = snapshotMetadataSchema
  .extend({
    schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
    createdAt: z.iso.datetime(),
  })
  .strict()

// --- Commands: core → runner -------------------------------------------------------------------

const command = <K extends string, T extends z.ZodRawShape>(type: K, shape: T) =>
  z
    .object({
      type: z.literal(type),
      commandId: uuid,
      assignmentId: uuid,
      fence,
      /** Validity from receipt: the runner drops an expired command unanswered. */
      ttlMs: turnMs,
      ...shape,
    })
    .strict()

const turnEnvValuesSchema = z.array(envVarValueSchema).min(1).max(runnerLimits.envValues)

const prepareCommand = command('prepare', {
  sandbox: sandboxSpecSchema,
  /**
   * Left of the whole turn when a poll takes the command; the runner counts it from sending that
   * poll, so the container's deadline never outlives the turn's (spec §8).
   */
  remainingMs: turnMs,
  restore: z
    .object({
      /** Checked by core against the trusted snapshot reference. */
      manifest: snapshotManifestSchema,
      /** `home` alone: the working copy comes from the bundle (TurnRestoreSource). */
      parts: z.object({ home: presignedGetSchema }).strict(),
    })
    .strict()
    .optional(),
  /**
   * Fetched from runnerBundlePath() and checked before the import (docs/plan/84-projects.md,
   * ПР12). Absent for a turn without a repository: the runner makes the working directory empty.
   */
  bundle: z
    .object({
      /** The commit of the repository publication starts from. */
      baseSha: publicationShaSchema,
      /** The root commit the single ref of the bundle points at; the sandbox starts from it. */
      sandboxBaseSha: publicationShaSchema,
      branch: repoBranchSchema,
      sha256: sha256Hex,
      sizeBytes: z.number().int().positive().max(publicationLimits.bundleBytes),
    })
    .strict()
    .optional(),
  /**
   * The files of the client the runner fetches from runnerInboxPath() by their place here and
   * writes at their paths after the restore (TurnPrepareInput.inbox), only for the turn of their
   * chat (turnMayHoldInbox).
   */
  inbox: z
    .array(
      z
        .object({
          path: turnInboxPathSchema,
          sizeBytes: z.number().int().positive().max(attachmentLimits.fileBytes),
        })
        .strict(),
    )
    .min(1)
    .max(turnInboxLimits.files)
    .optional(),
  /**
   * The files of the chat's project the runner fetches from runnerFilePath(…, 'project', n) and
   * writes at their paths after the inbox (TurnPrepareInput.projectFiles).
   */
  projectFiles: z
    .array(
      z
        .object({
          path: turnProjectPathSchema,
          sizeBytes: z.number().int().positive().max(projectLimits.fileBytes),
        })
        .strict(),
    )
    .min(1)
    .max(turnProjectFilesLimits.files)
    .optional(),
  /**
   * The files of the skills of the account the runner fetches from runnerFilePath(…, 'skills', n)
   * and writes at their paths after the files of the project (TurnPrepareInput.skillFiles).
   */
  skillFiles: z
    .array(
      z
        .object({
          path: turnSkillPathSchema,
          sizeBytes: z.number().int().nonnegative().max(accountSkillLimits.fileBytes),
          executable: z.boolean(),
        })
        .strict(),
    )
    .min(1)
    .max(turnSkillFilesLimits.files)
    .optional(),
  driverId: z.enum(agentDriverIds),
  /** Checked by core (preparedRunSchema, preparedRunExposesSecret) and again by the runner. */
  prepared: preparedFilesSchema,
  argv: execSpecSchema.shape.argv,
  credentials: z
    .array(z.string().min(1).max(preparedRunLimits.secretChars))
    .min(1)
    .max(runnerLimits.credentials),
  /**
   * The values of the client's variables the turn's commands get (TurnPrepareInput.envValues):
   * masked in the output before it is parsed, refused in the home archive.
   */
  envValues: turnEnvValuesSchema.optional(),
})

const adoptCommand = command('adopt', {
  containerId: sandboxRef,
  labels: sandboxLabelsSchema,
  /** `removal` allows only destroy; `work` re-checks the container for quiesce and capture. */
  purpose: z.enum(['work', 'removal']),
  work: z
    .object({
      remainingMs: turnMs,
      driverId: z.enum(agentDriverIds),
      /** Omitted when the runner session that prepared the turn still holds them. */
      credentials: z
        .array(z.string().min(1).max(preparedRunLimits.secretChars))
        .min(1)
        .max(runnerLimits.credentials)
        .optional(),
      /** Sent with the credentials only. */
      envValues: turnEnvValuesSchema.optional(),
    })
    .strict()
    .optional(),
})

export const runnerCommandSchema = z
  .discriminatedUnion('type', [
    prepareCommand,
    /**
     * Only after core asserted its fence. Without `timeoutMs` the agent has no time limit
     * (docs/plan/70-turn-without-time-limit.md, ВР1); core sends one only to a runner that
     * cannot extend its turns (`runnerFeatures`).
     */
    command('launch', { timeoutMs: turnMs.optional() }),
    /**
     * The turn was renewed: its container and the gateway of its attempt live `remainingMs` from
     * the receipt, never less than before (ВР4). Only to a runner that names `extend`.
     */
    command('extend', { remainingMs: turnMs }),
    adoptCommand,
    /** Re-attach to the agent after a restart, from the journal cursor. */
    command('resume', {
      execId: sandboxRef,
      cursor: execCursorSchema,
      eventCount: z.number().int().nonnegative().max(runnerLimits.events),
    }),
    command('quiesce', {}),
    command('capture', {
      home: sessionStateSchema,
      /**
       * The commit the bundle checked the sandbox out at (docs/plan/84-projects.md, ПР12): the
       * runner takes the patch against it and the new files too. Absent — `home` alone.
       */
      baseSha: publicationShaSchema.optional(),
    }),
    command('seal', {
      base: snapshotSealBaseSchema,
      /** The captured home size, signed into the PUT as its Content-Length. */
      sizeBytes: z.number().int().nonnegative().max(snapshotLimits.archiveBytes),
      put: presignedPutSchema,
    }),
    /** Kill the agent's exec now; the container stays for capture or destroy. */
    command('abort', {}),
    command('destroy', { reason: destroyReasonSchema }),
  ])
  .superRefine((cmd, ctx) => {
    const labels =
      cmd.type === 'prepare' ? cmd.sandbox.labels : cmd.type === 'adopt' ? cmd.labels : null
    if (
      labels &&
      (labels.siteId !== cmd.fence.siteId ||
        labels.taskId !== cmd.fence.taskId ||
        (cmd.type === 'prepare' && labels.leaseEpoch !== cmd.fence.epoch))
    )
      ctx.addIssue({ code: 'custom', message: 'sandbox labels differ from the fence' })
    if (cmd.type === 'prepare') {
      if (cmd.sandbox.secrets.length !== 0)
        ctx.addIssue({ code: 'custom', message: 'turn secrets are installed only after restore' })
      if (cmd.sandbox.hardTimeoutMs > cmd.remainingMs)
        ctx.addIssue({ code: 'custom', message: 'the container would outlive the turn' })
      if (cmd.inbox) {
        try {
          assertTurnInbox(cmd.inbox, turnMayHoldInbox(cmd.sandbox.labels))
        } catch {
          ctx.addIssue({ code: 'custom', path: ['inbox'], message: 'invalid files of the client' })
        }
      }
      if (cmd.projectFiles) {
        try {
          assertTurnProjectFiles(cmd.projectFiles, turnMayHoldInbox(cmd.sandbox.labels))
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['projectFiles'],
            message: 'invalid files of the project',
          })
        }
      }
    }
    if (cmd.type === 'adopt' && (cmd.purpose === 'work') !== (cmd.work !== undefined))
      ctx.addIssue({ code: 'custom', message: 'adoption for work needs its turn state' })
  })
export type RunnerCommand = z.infer<typeof runnerCommandSchema>

// --- Poll and reconcile ------------------------------------------------------------------------

/** Phases of an assignment as the runner sees it, for the poll's view of active turns. */
export const runnerAssignmentPhases = [
  'preparing',
  'prepared',
  'running',
  'exited',
  'quiesced',
  'captured',
  'sealed',
  'destroyed',
  'failed',
] as const

/** A turn container the runner's Docker holds, found by labels. */
const runnerContainerSchema = z
  .object({
    containerId: sandboxRef,
    labels: sandboxLabelsSchema,
    ageMs: z.number().int().nonnegative(),
  })
  .strict()

/**
 * What a runner can do beyond the first protocol. `extend` — it extends a turn's container on the
 * command `extend` (docs/plan/70-turn-without-time-limit.md, ВР4): a runner without it gets the
 * old fixed deadline of a turn, MAX_SANDBOX_LEASE_MS, until it is replaced.
 */
export const runnerFeatures = ['extend'] as const
export type RunnerFeature = (typeof runnerFeatures)[number]

/**
 * What the egress proxy of a turn's gateway (infra/sandbox/gateway.mjs, client-egress.mjs) decided
 * of a connection or a request of the sandbox: `ok`, how it ended otherwise, or what refused it.
 * `other` — anything the proxy logs beyond this list. A contract test holds the gateway's own
 * list (egressResults) to this one. Never a host, an address or a path.
 */
export const sandboxEgressResults = [
  'ok',
  'client_closed',
  'client_error',
  'client_lingered',
  'connect_timeout',
  'connect_error',
  'upstream_error',
  'idle',
  'busy',
  'method',
  'resolve',
  'forbidden_client',
  'forbidden_host',
  'forbidden_address',
  'forbidden_sni',
  'forbidden_request',
  'other',
] as const
export type SandboxEgressResult = (typeof sandboxEgressResults)[number]

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/**
 * What only the runner sees of its VM (docs/plan/112-tech-dashboards.md, 3.7), carried by its
 * polls for core's metrics. `warm` — the warm containers waiting for the next turn of their task
 * now, and how many may wait at once (0 and 0 without the pool). `egress` — the egress results of
 * its sandboxes' gateways since this runner session began: cumulative, so a lost poll loses
 * nothing; core counts only the growth past the last value it saw of the session.
 */
export const runnerPollStatsSchema = z
  .object({
    warm: z
      .object({
        idle: z.number().int().nonnegative().max(runnerLimits.warmContainers),
        limit: z.number().int().nonnegative().max(runnerLimits.warmContainers),
      })
      .strict(),
    egress: z.partialRecord(z.enum(sandboxEgressResults), count),
  })
  .strict()
export type RunnerPollStats = z.infer<typeof runnerPollStatsSchema>

/**
 * The poll. Fields added since the first protocol (`features`, `stats`) are optional: a newer
 * core takes an older runner's poll. The other way round the strict schema of an older core
 * refuses a field it does not know — the server deploys core before the runner (the runner's
 * compose service depends on core's), so a runner never meets an older core there.
 */
export const runnerPollRequestSchema = z
  .object({
    /** A fresh uuid per process start: a restarted runner is a new session. */
    runnerSession: uuid,
    features: z.array(z.enum(runnerFeatures)).max(runnerFeatures.length).optional(),
    capacity: z.number().int().nonnegative().max(runnerLimits.capacity),
    inventory: z.array(runnerContainerSchema).max(runnerLimits.inventory),
    active: z
      .array(
        z.object({ assignmentId: uuid, epoch, phase: z.enum(runnerAssignmentPhases) }).strict(),
      )
      .max(runnerLimits.capacity),
    stats: runnerPollStatsSchema.optional(),
  })
  .strict()
export type RunnerPollRequest = z.infer<typeof runnerPollRequestSchema>

/**
 * The envelope of a poll's answer. The runner checks each command on its own with
 * runnerCommandSchema, so one it cannot read does not drop the others.
 */
export const runnerPollResponseSchema = z
  .object({ commands: z.array(z.unknown()).max(runnerLimits.commands) })
  .strict()

export const runnerReconcileRequestSchema = z
  .object({
    runnerSession: uuid,
    inventory: z.array(runnerContainerSchema).max(runnerLimits.inventory),
  })
  .strict()

/** Containers no assignment at its current epoch owns; the runner removes them. */
export const runnerReconcileResponseSchema = z
  .object({ remove: z.array(sandboxRef).max(runnerLimits.inventory) })
  .strict()

/**
 * The warm containers of a runner (spec §8, «Тёплая песочница»; docs/plan/93): the tasks whose
 * completed turns left a container waiting for their next turn. The runner has no database, so
 * core says which of them may still run a turn. Core answers only of tasks this runner held a turn
 * of; a failure, or an older core without the route, ends every wait.
 */
export const runnerOpenTasksRequestSchema = z
  .object({
    runnerSession: uuid,
    taskIds: z.array(uuid).min(1).max(runnerLimits.warmTasks),
  })
  .strict()
export type RunnerOpenTasksRequest = z.infer<typeof runnerOpenTasksRequestSchema>

export const runnerOpenTasksResponseSchema = z
  .object({ open: z.array(uuid).max(runnerLimits.warmTasks) })
  .strict()

// --- Reports: runner → core --------------------------------------------------------------------

/**
 * Codes a runner may report for a failed command or a lost turn. Core rebuilds the error with
 * its own message (runnerFailure): runner text never reaches the journal or the client.
 */
export const runnerFailureCodes = [
  'CONFLICT',
  'DRIVER_PREPARE_INVALID',
  'SANDBOX_COMMAND_FAILED',
  'SNAPSHOT_LOAD_FAILED',
  'SNAPSHOT_NOT_WRITTEN',
  'SNAPSHOT_CREDENTIAL',
  'SNAPSHOT_SAVE_FAILED',
  'SNAPSHOT_TOO_LARGE',
  'TURN_OUTPUT_REJECTED',
  'TURN_OUTPUT_TOO_LARGE',
  'EXEC_LOST',
  'CREDENTIALS_LOST',
  'PUBLICATION_TOO_LARGE',
  'REPOSITORY_TOO_LARGE',
  'REPOSITORY_UNSUPPORTED',
] as const
export type RunnerFailureCode = (typeof runnerFailureCodes)[number]

/**
 * The raw output of the agent's CLI an output, exit or failure report carries for core's sealed log
 * (TurnRawOutput, docs/plan/101-harness-reliability.md, К2; docs/plan/102-harness-eval.md, И5):
 * complete stdout lines without the wrapper's draft rows, and stderr text as read — an unfinished
 * last line included — since the runner's previous report; unmasked, as a local executor hands
 * them over; core masks them before they are stored. Optional: an older runner sends none, and
 * core then logs nothing of that exec.
 *
 * `stderrCut`: the runner dropped stderr at the batch limit, so the stderr line in progress there
 * is cut. Core masks stderr by whole lines and holds an unfinished line until its newline; on this
 * signal it discards that line — never flushes its start, which may be half of a secret no mask
 * matches — and marks the drop itself. The next stderr the runner sends starts a new line.
 * `skipped`: what the runner dropped at the batch limit, for core's metric. Both optional (И5): an
 * older runner sends neither, and an older core refuses them (deploy core first).
 */
export const runnerRawOutputSchema = z
  .object({
    stdout: z.array(z.string()).min(1).max(runnerLimits.rawLines).optional(),
    stderr: z.string().min(1).optional(),
    stderrCut: z.literal(true).optional(),
    skipped: z
      .object({
        stdoutLines: z.number().int().positive().optional(),
        stderrBytes: z.number().int().positive().optional(),
      })
      .strict()
      .refine((value) => value.stdoutLines !== undefined || value.stderrBytes !== undefined, {
        message: 'skipped names nothing',
      })
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.stdout === undefined &&
      value.stderr === undefined &&
      value.stderrCut === undefined &&
      value.skipped === undefined
    )
      ctx.addIssue({ code: 'custom', message: 'raw output carries nothing' })
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > runnerLimits.rawBatchBytes)
      ctx.addIssue({ code: 'custom', message: 'raw output exceeds its limit' })
  })
export type RunnerRawOutput = z.infer<typeof runnerRawOutputSchema>

const stepMs = z.number().int().nonnegative().max(runnerLimits.prepareStepMs)

/**
 * The steps of a prepare as the runner timed them (TurnPrepareTimings), in whole ms, each capped
 * at runnerLimits.prepareStepMs by the runner: `bundleMs` — the import of the turn's repository
 * bundle (absent without one); `restoreMs` — the download, decryption and unpacking of the
 * previous snapshot (absent without one); `filesMs` — the files of the turn: the client's, the
 * project's, the skills and the driver's.
 */
export const runnerPrepareTimingsSchema = z
  .object({ bundleMs: stepMs.optional(), restoreMs: stepMs.optional(), filesMs: stepMs.optional() })
  .strict()
export type RunnerPrepareTimings = z.infer<typeof runnerPrepareTimingsSchema>

const report = <K extends string, T extends z.ZodRawShape>(type: K, shape: T) =>
  z
    .object({
      type: z.literal(type),
      runnerSession: uuid,
      assignmentId: uuid,
      epoch,
      ...shape,
    })
    .strict()

const candidatePart = (maxBytes: number) =>
  z.object({ sha256: sha256Hex, sizeBytes: z.number().int().nonnegative().max(maxBytes) }).strict()

export const runnerReportSchema = z
  .discriminatedUnion('type', [
    /**
     * The container of a prepare exists; sent before the restore. From its answer on core owns
     * the container's removal, and the runner waits for that answer before restoring. The
     * answer may wait for a destroy of the same assignment: commands keep arriving meanwhile.
     */
    report('created', { commandId: uuid, containerId: sandboxRef }),
    /**
     * `timings` — how long the steps of the prepare took on the runner (metrics only; optional,
     * so an older runner's report passes, and like the poll's `stats` a field an older core
     * refuses: core deploys first).
     */
    report('prepared', {
      commandId: uuid,
      containerId: sandboxRef,
      timings: runnerPrepareTimingsSchema.optional(),
    }),
    /** Answers adopt; a missing container answers it with `destroyed`, another one with CONFLICT. */
    report('adopted', { commandId: uuid, containerId: sandboxRef }),
    /** Answers launch or resume. */
    report('running', { commandId: uuid, execId: sandboxRef }),
    /** Accepted only when `from` equals the journal cursor; `to` at or before it is a replay. */
    report('output', {
      execId: sandboxRef,
      from: execCursorSchema,
      to: execCursorSchema,
      events: z.array(agentEventSchema).max(runnerLimits.events),
      raw: runnerRawOutputSchema.optional(),
    }),
    /** `raw`: what the runner read after its last output batch. */
    report('exited', {
      execId: sandboxRef,
      exit: execExitSchema,
      raw: runnerRawOutputSchema.optional(),
    }),
    report('quiesced', { commandId: uuid }),
    /**
     * Sent after both candidate parts of a capture with `baseSha` (docs/plan/84-projects.md,
     * ПР12) and the outbox — the agent's files for the client (docs/plan/66, В8) — were uploaded
     * to core; a capture without `baseSha` uploads no candidate part and names none.
     */
    report('captured', {
      commandId: uuid,
      homeBytes: z.number().int().nonnegative().max(snapshotLimits.archiveBytes),
      patch: candidatePart(snapshotLimits.patchBytes).optional(),
      untracked: candidatePart(snapshotLimits.archiveBytes).optional(),
      outbox: candidatePart(outboxLimits.archiveBytes).optional(),
    }),
    report('sealed', {
      commandId: uuid,
      sha256: sha256Hex,
      sizeBytes: z.number().int().nonnegative().max(snapshotLimits.archiveBytes),
      iv: z.string().regex(/^[0-9a-f]{24}$/),
      tag: z.string().regex(/^[0-9a-f]{32}$/),
    }),
    /** Without a command when the runner removed the container on its own (LEASE_LOST). */
    report('destroyed', { commandId: uuid.optional(), containerId: sandboxRef }),
    report('failed', {
      commandId: uuid.optional(),
      code: z.enum(runnerFailureCodes),
      /**
       * A failed exec (no command): the raw output read after the last accepted output batch
       * (docs/plan/102-harness-eval.md, И5); core masks it, and drops the unfinished last stderr
       * line, as the output ended without it.
       */
      raw: runnerRawOutputSchema.optional(),
      /**
       * Answers a prepare: it created no container, or its provider removed the one it created.
       * Core may then free the site at once (spec §8).
       */
      absent: z.literal(true).optional(),
    }),
  ])
  .superRefine((value, ctx) => {
    if (
      value.type === 'captured' &&
      (value.patch === undefined) !== (value.untracked === undefined)
    )
      ctx.addIssue({ code: 'custom', message: 'expected both candidate parts or neither' })
    if (value.type === 'failed' && value.absent && value.commandId === undefined)
      ctx.addIssue({ code: 'custom', message: 'only the answer to a prepare can be absent' })
    if (value.type === 'failed' && value.raw !== undefined && value.commandId !== undefined)
      ctx.addIssue({ code: 'custom', message: 'only a failed exec carries raw output' })
    if (value.type !== 'output') return
    if (value.to.stdout < value.from.stdout || value.to.stderr < value.from.stderr)
      ctx.addIssue({ code: 'custom', message: 'the output cursor moved backwards' })
    if (
      new TextEncoder().encode(JSON.stringify(value.events)).byteLength >
      runnerLimits.outputBatchBytes
    )
      ctx.addIssue({ code: 'custom', message: 'output batch exceeds its limit' })
  })
export type RunnerReport = z.infer<typeof runnerReportSchema>

/**
 * 409 answers. FENCE_SUPERSEDED: recovery took the turn over under a newer fence; the runner
 * switches to it, drops the reports of commands issued under the older epoch and sends output
 * again only after the next resume. LEASE_LOST: kill the exec and remove the container.
 * SESSION_RETIRED: this runner session is no longer the runner's (a newer one polls, or core
 * gave it up as silent): it stops without touching any container — the newer session or
 * recovery may hold them — and the runner restarts under a new session.
 */
export const runnerConflictSchema = z.discriminatedUnion('error', [
  z.object({ error: z.literal('FENCE_SUPERSEDED'), fence }).strict(),
  z.object({ error: z.literal('LEASE_LOST') }).strict(),
  z.object({ error: z.literal('SESSION_RETIRED') }).strict(),
  /** A gap in the output: the runner re-attaches from `expected`. */
  z.object({ error: z.literal('CURSOR_MISMATCH'), expected: execCursorSchema }).strict(),
])
export type RunnerConflict = z.infer<typeof runnerConflictSchema>

/**
 * Every other refusal is `{ error }` with one of these codes and nothing about the cause.
 * COMMAND_CLOSED: core no longer waits for this command or exec; the runner drops that work and
 * waits for the next command. UNAVAILABLE: retry with backoff until the turn deadline.
 */
export const runnerApiErrors = Object.freeze({
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  COMMAND_CLOSED: 410,
  TOO_LARGE: 413,
  INTERNAL: 500,
  UNAVAILABLE: 503,
})
export type RunnerApiErrorCode = keyof typeof runnerApiErrors
export const runnerErrorSchema = z
  .object({
    error: z.enum(Object.keys(runnerApiErrors) as [RunnerApiErrorCode, ...RunnerApiErrorCode[]]),
  })
  .strict()

// --- Errors ------------------------------------------------------------------------------------

/** No runner took the turn in time; nothing ran, and the turn may be retried. */
export const runnerUnavailable = (message = 'No sandbox runner took the turn'): DomainError =>
  new DomainError('RUNNER_UNAVAILABLE', message, 503)

/**
 * This core stops: the runners keep their turns, and the next core's recovery takes them over.
 * Unlike RUNNER_UNAVAILABLE, nothing is known to be wrong with the runner or the turn.
 */
export const coreStopping = (): DomainError =>
  new DomainError('CORE_STOPPING', 'Core is shutting down', 503)

export const isCoreStopping = (error: unknown): boolean =>
  isDomainError(error) && error.code === 'CORE_STOPPING'

/** The error core raises for a runner's failure report, with a message of its own. */
export function runnerFailure(code: RunnerFailureCode): DomainError {
  switch (code) {
    case 'CONFLICT':
      return conflict('A container already exists for this turn')
    case 'DRIVER_PREPARE_INVALID':
      return driverPrepareInvalid('The runner refused the prepared turn files')
    case 'SANDBOX_COMMAND_FAILED':
      return sandboxCommandFailed('The runner could not complete a sandbox command')
    case 'SNAPSHOT_LOAD_FAILED':
      return new DomainError('SNAPSHOT_LOAD_FAILED', 'The runner could not restore the turn', 502)
    case 'SNAPSHOT_NOT_WRITTEN':
      return new DomainError(
        'SNAPSHOT_NOT_WRITTEN',
        'The runner could not capture the turn; nothing was written',
        502,
      )
    case 'SNAPSHOT_CREDENTIAL':
      return snapshotHasCredential()
    case 'SNAPSHOT_SAVE_FAILED':
      return new DomainError(
        'SNAPSHOT_SAVE_FAILED',
        'The runner could not store the home part',
        502,
      )
    case 'SNAPSHOT_TOO_LARGE':
      return snapshotTooLarge()
    case 'TURN_OUTPUT_REJECTED':
      return turnOutputRejected()
    case 'TURN_OUTPUT_TOO_LARGE':
      return turnOutputTooLarge()
    case 'EXEC_LOST':
      return execLost()
    case 'CREDENTIALS_LOST':
      return execLost('The runner no longer holds the turn credentials')
    case 'PUBLICATION_TOO_LARGE':
      return publicationTooLarge()
    case 'REPOSITORY_TOO_LARGE':
      return repositoryTooLarge()
    case 'REPOSITORY_UNSUPPORTED':
      return repositoryUnsupported()
  }
}
