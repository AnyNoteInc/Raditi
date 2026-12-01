import {
  recordRunOutcome,
  scheduledRunClosed,
  type PrismaClient,
  type ScheduledRunOutcome,
} from '@repo/db'
import {
  DomainError,
  isDomainError,
  missingRequiredConsents,
  reasoningEffortSchema,
  scheduleLimits,
  scheduledRunReasons,
  type ScheduledRunReason,
  type ScheduleIntakeResponse,
} from '@repo/domain'

import type { ChatContext } from '../chat/context.ts'
import { createDialog } from '../chat/tasks.ts'
import { loadLatestConsents } from '../consents.ts'
import { deterministicUuidV7 } from '../deterministic-uuid.ts'

// A run of a scheduled task starts its chat (docs/plan/82-scheduled-tasks.md, §4.3, Зп17–Зп24):
// core wrote the run with a snapshot of the task under its lock and hands its id here; web starts
// the chat by the same `createDialog` as the cabinet, from the snapshot, never from the task as it
// is now. No long transaction: every step reads; the chat is made by its own transaction, which
// takes the task of the run first and writes the run `started` with the chat — a chat of a run is
// never without its run, nor made for a run the sweep or core closed meanwhile. A refusal is
// written by a short transaction only while the run still waits. The id of the chat is derived
// from the run, so a repeat of the delivery finds the chat the first one made.

const HOUR_MS = 60 * 60 * 1000

/** The namespace of the ids of chats of runs (`deterministicUuidV7`). */
export const SCHEDULE_CHAT_NAMESPACE = 'schedule'

/** The id of the chat of a run: the same for every delivery of it (Зп20). */
export const scheduledChatId = (run: { id: string; dueAt: Date }): string =>
  deterministicUuidV7(SCHEDULE_CHAT_NAMESPACE, run.id, run.dueAt)

/**
 * «Запустить сейчас» did not start (Зп24): the reason is told in the cabinet in words, without a
 * notice. A refusal of `createDialog` itself is told by its own error instead.
 */
export const scheduleRunRefused = (reason: ScheduledRunReason) =>
  new DomainError('SCHEDULE_RUN_REFUSED', 'The run of the scheduled task did not start', 409, {
    reason,
  })

/** What a start came to, with the refusal of `createDialog` that refused it, if one did. */
export interface StartedRun {
  response: ScheduleIntakeResponse
  /** The error `createDialog` refused the chat with: «Запустить сейчас» shows it as it is. */
  refusal?: DomainError
}

/**
 * Why `createDialog` refused the chat of a run (§4.3, Зп48): a reason of the client or of the
 * platform — recorded, the delivery done — or `retry`: a failure that may pass, so the run keeps
 * waiting and core delivers it again. `TASK_NOT_ACCEPTED` and NOT_FOUND are faults of the platform.
 */
export function refusalReasonOf(error: unknown): ScheduledRunReason | 'retry' {
  if (!isDomainError(error)) return 'retry'
  switch (error.code) {
    case 'BILLING_NOT_ENOUGH_CREDITS':
      return 'no_credits'
    case 'BILLING_TASK_NEEDS_SUBSCRIPTION':
      return 'needs_tariff'
    case 'BILLING_CREDITS_HELD':
      return 'credits_held'
    case 'BILLING_WINDOW_LIMIT_REACHED':
      return 'weekly_limit'
    // The free turns of the day are spent too (docs/plan/111-free-model.md, БМ5).
    case 'BILLING_DAILY_LIMIT_REACHED':
    case 'FREE_MODEL_DAILY_LIMIT':
      return 'daily_limit'
    case 'BILLING_CREDIT_RATE_MISSING':
      return 'platform'
    case 'TASK_NOT_ACCEPTED':
      return 'platform'
    case 'WORKSPACE_KEY_UNAVAILABLE':
      return 'retry'
    // The project of the run went into «Архив» or the trash meanwhile (docs/plan/84, ПР19).
    case 'PROJECT_NOT_FOUND':
    case 'PROJECT_ARCHIVED':
      return 'project_gone'
    case 'GIT_CONNECTION_REAUTH':
      return 'project_unavailable'
  }
  if (error.code.startsWith('TASK_TEXT_')) return 'text_refused'
  // 503 and any other failure of the server may pass: core asks again (8 attempts, Зп21).
  if (error.httpStatus >= 500) return 'retry'
  return 'platform'
}

/** The outcome a run recorded, as web answers core. */
function responseOf(run: {
  status: string
  reason: string | null
  taskId: string | null
}): ScheduleIntakeResponse | null {
  if (run.status === 'started' && run.taskId !== null)
    return { outcome: 'started', taskId: run.taskId }
  if (run.status !== 'refused' && run.status !== 'skipped') return null
  const reason = (scheduledRunReasons as readonly string[]).includes(run.reason ?? '')
    ? (run.reason as ScheduledRunReason)
    : 'platform'
  return { outcome: run.status, reason }
}

const runSelect = {
  id: true,
  scheduledTaskId: true,
  dueAt: true,
  trigger: true,
  status: true,
  reason: true,
  taskId: true,
  name: true,
  instructions: true,
  effort: true,
  projectId: true,
  createdAt: true,
} as const

/** What the run holds now; null — it still waits. A run that is gone is answered `skipped/paused`. */
async function recordedOf(db: PrismaClient, runId: string): Promise<ScheduleIntakeResponse | null> {
  const run = await db.scheduledRun.findUnique({
    where: { id: runId },
    select: { status: true, reason: true, taskId: true },
  })
  if (run === null) return { outcome: 'skipped', reason: 'paused' }
  return responseOf(run)
}

/**
 * Writes the outcome while the run waits (§4.3, (е)) and answers what the run holds then: a sweep
 * or another delivery that recorded it first is answered with what it recorded.
 */
async function record(
  db: PrismaClient,
  runId: string,
  outcome: ScheduledRunOutcome,
  now: Date,
): Promise<ScheduleIntakeResponse> {
  await recordRunOutcome(db, runId, outcome, now)
  return (
    (await recordedOf(db, runId)) ??
    (outcome.status === 'started'
      ? { outcome: 'started', taskId: outcome.taskId }
      : { outcome: outcome.status, reason: outcome.reason })
  )
}

/**
 * Starts the chat of a run (§4.3), the steps in their order: (а) a run that does not wait answers
 * what it recorded — one there is not, `skipped/paused`; (б) its chat is there (deleted too): it is
 * `started` with it; (в) it came late — a later run of the task waits or started, or its moment is
 * older than the catch-up limit — `skipped/missed`; its task was deleted, or switched off since a
 * run of its schedule was written — `skipped/paused`; (г) the creator has documents to accept —
 * `refused/consent` (Зп48); its project put away — `refused/project_gone`, the sign-in with GitLab
 * of its repository to renew — `refused/project_unavailable` (ПР19); (д) `createDialog` from the
 * snapshot, named by the task — a chat in the creator's personal workspace, where the task is
 * (Зп45), in the project of the run — it writes the run `started` with
 * its chat, or makes nothing when the run was closed meanwhile; (е) the outcome:
 * what the run holds then.
 *
 * Throws only for a failure that may pass — Vault, a refusal of 503, what is not a DomainError — so
 * the run keeps waiting and core delivers it again.
 */
export async function startRun(
  db: PrismaClient,
  chat: ChatContext,
  input: { runId: string; now: Date },
): Promise<StartedRun> {
  const { now } = input
  const run = await db.scheduledRun.findUnique({ where: { id: input.runId }, select: runSelect })
  // (а)
  if (run === null) return { response: { outcome: 'skipped', reason: 'paused' } }
  const recorded = responseOf(run)
  if (recorded !== null) return { response: recorded }
  if (run.status !== 'pending') return { response: { outcome: 'skipped', reason: 'paused' } }

  // (б)
  const taskId = scheduledChatId(run)
  const made = await db.task.findUnique({ where: { id: taskId }, select: { id: true } })
  if (made !== null)
    return { response: await record(db, run.id, { status: 'started', taskId }, now) }

  // (в)
  const skip = (reason: ScheduledRunReason) =>
    record(db, run.id, { status: 'skipped', reason }, now).then((response) => ({ response }))
  const later = await db.scheduledRun.findFirst({
    where: {
      scheduledTaskId: run.scheduledTaskId,
      id: { not: run.id },
      dueAt: { gt: run.dueAt },
      status: { in: ['pending', 'started'] },
    },
    select: { id: true },
  })
  if (later !== null || now.getTime() - run.dueAt.getTime() > scheduleLimits.catchUpHours * HOUR_MS)
    return skip('missed')
  const task = await db.scheduledTask.findUnique({
    where: { id: run.scheduledTaskId },
    select: {
      createdById: true,
      enabled: true,
      pausedReason: true,
      deletedAt: true,
    },
  })
  if (task === null || task.deletedAt !== null) return skip('paused')
  // A run of the schedule of a task switched off since it was written; «Один раз» is switched off
  // by the very claim that wrote its run (`completed`), and «Запустить сейчас» runs a paused one.
  if (run.trigger === 'schedule' && !task.enabled && task.pausedReason !== 'completed')
    return skip('paused')

  // (г)
  const refuse = (reason: ScheduledRunReason, refusal?: DomainError) =>
    record(db, run.id, { status: 'refused', reason }, now).then((response) => ({
      response,
      ...(refusal === undefined ? {} : { refusal }),
    }))
  const userId = task.createdById
  if (missingRequiredConsents(await loadLatestConsents(db, userId)).length > 0)
    return refuse('consent')
  const unavailable = await projectRefusal(db, run.projectId)
  if (unavailable !== null) return refuse(unavailable)

  // (д)
  const effort = reasoningEffortSchema.catch('high').parse(run.effort)
  let created: string
  try {
    created = (
      await createDialog(db, chat, {
        userId,
        taskId,
        text: run.instructions,
        effort,
        title: run.name,
        // A new chat of the project (docs/plan/84-projects.md, ПР19): it takes its instructions,
        // its context, its memory and its repository as any chat of it does.
        projectId: run.projectId,
        scheduledRunId: run.id,
        now,
      })
    ).taskId
  } catch (error) {
    // The sweep or core closed the run while the chat was being made: no chat, its outcome stands.
    if (isDomainError(error) && error.code === scheduledRunClosed().code)
      return {
        response: (await recordedOf(db, run.id)) ?? { outcome: 'skipped', reason: 'paused' },
      }
    const reason = refusalReasonOf(error)
    if (reason === 'retry') throw error
    return refuse(reason, error as DomainError)
  }
  // (е) The chat's transaction wrote `started`; a chat a delivery beside this one made is its.
  return {
    response:
      (await recordedOf(db, run.id)) ??
      (await record(db, run.id, { status: 'started', taskId: created }, now)),
  }
}

/**
 * Why the project of a run takes no chat now (docs/plan/84-projects.md, ПР19): it is in «Архив» or
 * the trash — `project_gone`, which stops the task —, or the sign-in with GitLab of its repository
 * has to be renewed — `project_unavailable`, a refusal of the client: three in a row stop the task
 * (Зп22). null — none, or no project. `createDialog` checks the project again in its transaction.
 */
async function projectRefusal(
  db: PrismaClient,
  projectId: string | null,
): Promise<ScheduledRunReason | null> {
  if (projectId === null) return null
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      archivedAt: true,
      deletedAt: true,
      repository: { select: { connection: { select: { state: true } } } },
    },
  })
  if (project === null || project.archivedAt !== null || project.deletedAt !== null)
    return 'project_gone'
  if (project.repository?.connection?.state === 'reauth_needed') return 'project_unavailable'
  return null
}

/** The intake of web (`/api/webhooks/scheduled-runs`): the answer core gets for the run. */
export async function startScheduledRun(
  db: PrismaClient,
  chat: ChatContext,
  input: { runId: string; now: Date },
): Promise<ScheduleIntakeResponse> {
  return (await startRun(db, chat, input)).response
}
