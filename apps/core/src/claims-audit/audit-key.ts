import { Prisma, uuidv7, type PrismaClient } from '@repo/db'
import { gatewayTransaction } from '@repo/turn-keys'

import { createQuickKey, quickEditsOff, type QuickKey } from '../artifact-edits/quick-key-issuer.ts'

// The key of one audit of claims (docs/plan/101-harness-reliability.md, К3, ОН20): the platform
// pays. The key belongs not to the client's chat but to the service task «Проверка ответов» of
// the workspace (`kind = 'claims_audit'`, `billable = false`): a task that is not billable takes
// no reserve and no charge, and its calls do not count in the windows of the workspace (Л7). Its
// `token_usage` rows still keep what the platform spent; `credit_ledger` is never touched. The
// profile and the accounts are those of quick edits (plan 98, БПр1, БПр3): the platform's own
// calls on the API offer of Z.ai. One key per turn audited (its session label): a second audit of
// the same turn finds it and does nothing.

/** The title of the service task: never shown in a chat (no chat session, no creator). */
export const CLAIMS_AUDIT_TASK_TITLE = 'Проверка ответов агента'

/** The session label of the key of the audit of one turn of one chat (≤ 64 characters). */
export const claimsAuditSession = (taskId: string, turn: number): string =>
  `audit-${taskId}-${turn}`

/**
 * The key, or null when this turn was audited already. Throws `QUICK_EDITS_OFF` when no profile
 * or account of the platform's own calls is there, `CROSS_BORDER_NOT_CLEARED` when the client's
 * data may not go to the provider, `LLM_PRICE_MISSING` without a price.
 */
export async function issueClaimsAuditKey(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: {
    workspaceId: string
    /** The chat whose turn is audited. */
    taskId: string
    turn: number
    estimatedInputTokens: number
    /** The backends that take the platform's own calls, in the order of preference. */
    backends: readonly string[]
  },
): Promise<QuickKey | null> {
  if (input.backends.length === 0) throw quickEditsOff()
  return gatewayTransaction(prisma, async (tx) => {
    // The service task of the workspace, made on its first audit; the partial unique index makes
    // two first audits at once find one task. Done from the start: nothing ever runs it, so the
    // sweeps of chats (`kind = 'chat'`) never see it.
    await tx.$executeRaw`
      INSERT INTO tasks (id, workspace_id, kind, status, billable, title, title_source,
                         updated_at, finished_at)
      VALUES (${uuidv7()}::uuid, ${input.workspaceId}::uuid, 'claims_audit', 'done', false,
              ${CLAIMS_AUDIT_TASK_TITLE}, 'client', now(), now())
      ON CONFLICT (workspace_id) WHERE kind = 'claims_audit' AND deleted_at IS NULL
      DO NOTHING`
    const [task] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM tasks
      WHERE workspace_id = ${input.workspaceId}::uuid AND kind = 'claims_audit'
        AND deleted_at IS NULL AND NOT billable
      FOR UPDATE`
    if (!task) throw quickEditsOff()
    const session = claimsAuditSession(input.taskId, input.turn)
    const [audited] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM llm_keys WHERE task_id = ${task.id}::uuid AND session_id = ${session} LIMIT 1`
    if (audited) return null
    // Each audit is its own "turn" of the service task: the task row is locked above.
    const [next] = await tx.$queryRaw<{ turn: number }[]>`
      SELECT (COALESCE(max(turn_no), 0) + 1)::int AS turn FROM llm_keys
      WHERE task_id = ${task.id}::uuid`
    return createQuickKey(tx, {
      workspace: Prisma.sql`JOIN workspaces w ON w.id = ${input.workspaceId}::uuid`,
      backends: input.backends,
      estimatedInputTokens: input.estimatedInputTokens,
      key: { taskId: task.id, taskAttempt: 1, sessionId: session, turnNo: next?.turn ?? 1 },
    })
  })
}
