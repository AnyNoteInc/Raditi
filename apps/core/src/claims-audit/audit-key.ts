import { randomBytes } from 'node:crypto'

import type { PrismaClient } from '@repo/db'
import { crossBorderNotCleared, llmPriceMissing } from '@repo/domain'
import {
  gatewayTransaction,
  lockSubscriptionPool,
  newQuickKey,
  QUICK_KEY_TTL_MS,
  turnKeyHash,
} from '@repo/turn-keys'

import {
  QUICK_DRIVER,
  QUICK_REASONING_EFFORT,
  quickEditsOff,
  quickKeyBudgetRub,
  type QuickKey,
} from '../artifact-edits/quick-key-issuer.ts'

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

/** RFC 9562 version 7, as every new task's id (CHECK tasks_chat_id_check). */
function uuidv7(): string {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(Date.now(), 0, 6)
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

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
    const [profile] = await tx.$queryRaw<
      {
        modelId: string
        providerId: string
        backendId: string
        model: string
        reserveOutputTokens: number
        dataClass: string
      }[]
    >`
      SELECT m.id AS "modelId", p.id AS "providerId", p.slug AS "backendId",
        m.provider_model_id AS model,
        m.reserve_output_tokens AS "reserveOutputTokens", w.data_class::text AS "dataClass"
      FROM llm_models m JOIN llm_providers p ON p.id = m.provider_id
      JOIN agent_drivers d ON d.id = ${QUICK_DRIVER} AND d.enabled
      JOIN workspaces w ON w.id = ${input.workspaceId}::uuid
      WHERE p.slug = ANY(${[...input.backends]}::text[]) AND p.enabled AND m.enabled AND m.quick
        AND m.provider_model_id IS NOT NULL AND m.reserve_output_tokens > 0
      ORDER BY array_position(${[...input.backends]}::text[], p.slug::text), m.slug LIMIT 1
      FOR SHARE OF m, p, d`
    if (!profile) throw quickEditsOff()
    if (profile.dataClass === 'client') {
      const clearance = await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM cross_border_clearances c
        WHERE c.provider_id = ${profile.providerId}::uuid AND c.revoked_at IS NULL
          AND c.transfer_allowed_from <= (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date
        FOR SHARE OF c`
      if (!clearance[0]) throw crossBorderNotCleared()
    }
    const price = await tx.llmModelPrice.findFirst({
      where: { modelId: profile.modelId, effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
      select: { inputPer1m: true, outputPer1m: true },
    })
    if (!price) throw llmPriceMissing()
    await lockSubscriptionPool(tx, profile.backendId)
    const [account] = await tx.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM subscription_accounts a
      WHERE a.provider_id = ${profile.providerId}::uuid AND a.driver_id = ${QUICK_DRIVER}
        AND a.enabled AND a.credential_version > 0 AND a.credentials_revoked_at IS NULL
        AND a.retire_requested_at IS NULL AND a.status = 'active' AND a.health = 'ok'
        AND (a.cooling_until IS NULL OR a.cooling_until <= clock_timestamp())
        AND (a.breaker_open_until IS NULL OR a.breaker_open_until <= clock_timestamp())
      ORDER BY a.last_used_at NULLS FIRST, a.id LIMIT 1`
    if (!account) throw quickEditsOff()
    // Each audit is its own "turn" of the service task: the task row is locked above.
    const [next] = await tx.$queryRaw<{ turn: number }[]>`
      SELECT (COALESCE(max(turn_no), 0) + 1)::int AS turn FROM llm_keys
      WHERE task_id = ${task.id}::uuid`
    const secret = newQuickKey()
    const expiresAt = new Date(Date.now() + QUICK_KEY_TTL_MS)
    const key = await tx.llmKey.create({
      data: {
        keyHash: turnKeyHash(secret),
        taskId: task.id,
        taskAttempt: 1,
        sessionId: session,
        turnNo: next?.turn ?? 1,
        firstEpoch: 1,
        driverId: QUICK_DRIVER,
        modelId: profile.modelId,
        subscriptionAccountId: account.id,
        reasoningEffort: QUICK_REASONING_EFFORT,
        // As a quick edit's: the gateway reserves the profile's whole output for the call.
        budgetRub: quickKeyBudgetRub(
          input.estimatedInputTokens,
          price,
          profile.reserveOutputTokens,
        ),
        expiresAt,
        validUntil: expiresAt,
      },
      select: { id: true },
    })
    await tx.subscriptionAccount.update({
      where: { id: account.id },
      data: { lastUsedAt: new Date() },
    })
    return { keyId: key.id, backendId: profile.backendId, secret, model: profile.model }
  })
}
