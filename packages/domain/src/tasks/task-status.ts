import { conflict, type DomainError } from '../errors.ts'

/** Task statuses — spec §7. The only allowed values anywhere in the platform. */
export const taskStatuses = [
  'queued',
  'preparing',
  'running',
  'awaiting_user',
  'awaiting_approval',
  'deploying',
  'verifying',
  'done',
  'failed',
  'rolled_back',
  'cancelled',
] as const

export type TaskStatus = (typeof taskStatuses)[number]

/**
 * What a task is: a chat of turns of the agent, or the service task «Быстрые правки» of a person,
 * whose attempts are single model calls from core and never a turn (docs/plan/98-quick-edits.md,
 * БПр2), or the service task «Проверка ответов агента» of a workspace that holds the keys of the
 * audits of claims, never billed (docs/plan/101-harness-reliability.md, К3, ОН20). Must equal the
 * enum TaskKind of the database.
 */
export const taskKinds = ['chat', 'quick_edits', 'claims_audit'] as const
export type TaskKind = (typeof taskKinds)[number]

export const terminalTaskStatuses: readonly TaskStatus[] = [
  'done',
  'failed',
  'rolled_back',
  'cancelled',
]

const transitions: Record<TaskStatus, readonly TaskStatus[]> = {
  queued: ['preparing', 'cancelled'],
  // the site is busy with another operation (SITE_BUSY): back to the queue, not a failure.
  // The key of the pass cannot cover a first call: the platform asks «Продолжить?» before a
  // turn — awaiting_approval when the dialog has a candidate (docs/plan/53-chat-preview-release.md, Р8).
  preparing: ['running', 'queued', 'awaiting_user', 'awaiting_approval', 'failed', 'cancelled'],
  // a pass that left a candidate waits for `/release` (Р6); one that changed nothing and had no
  // candidate ends the dialog (Р7)
  running: ['awaiting_user', 'awaiting_approval', 'done', 'failed', 'cancelled'],
  // the client's answer starts the next turn of the same task; `/undo` of a turn that asked brings
  // the candidate of the turn before back: the dialog waits with it; `/redo` of a turn that did not
  // ask brings the turn's own back (docs/plan/61, §5.14)
  awaiting_user: ['queued', 'awaiting_approval', 'cancelled'],
  // `/release` → deploying; the client's words → the next pass over the candidate; `/cancel` →
  // cancelled. «Обновить» that finds the whole change on main already leaves nothing to release:
  // done, as a pass without changes (docs/plan/53-chat-preview-release.md, Р6, Р7, R3). `/undo`
  // of the turn that made the only candidate leaves the chat open for the next words; `/redo` opens
  // the question of its turn again, or finds nothing to release (§5.14).
  awaiting_approval: ['deploying', 'queued', 'awaiting_user', 'cancelled', 'done'],
  // A release refused without a write to the hosting (a conflict, an outdated candidate, a job
  // that did not start) returns the dialog to its candidate (docs/plan/53-chat-preview-release.md, Р6).
  deploying: ['verifying', 'awaiting_approval', 'rolled_back', 'failed'],
  verifying: ['done', 'rolled_back'],
  done: [],
  // Declared, no procedure takes it: «Попробовать ещё» is awaiting_approval → queued, for a
  // dialog that kept its candidate (spec §7)
  failed: ['queued'],
  rolled_back: [],
  cancelled: [],
}

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return transitions[from].includes(to)
}

export function nextStatuses(from: TaskStatus): readonly TaskStatus[] {
  return transitions[from]
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) throw invalidTransition(from, to)
}

const invalidTransition = (from: TaskStatus, to: TaskStatus): DomainError =>
  conflict(`Task cannot move from ${from} to ${to}`)
