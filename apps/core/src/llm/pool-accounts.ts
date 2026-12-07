import { Prisma, type PrismaClient } from '@repo/db'
import { crossBorderNotCleared, type PoolAccountSnapshot } from '@repo/domain'
import { decodeLimitWindows } from '@repo/turn-keys'

import { forecastWindows } from './pool-forecast.ts'

/**
 * The accounts of a pool as pickAccount reads them, `where` naming which (`a` the account, `p` its
 * provider). `reported` — with the windows of the last probe; `forecast` — with what the calls of
 * the account took since and what its open calls hold (plan 71, §2.1). `providerEnabled` — whether
 * the provider of any of them is on. `where` is a Prisma.sql fragment with its values bound, never
 * Prisma.raw of outside text.
 */
export async function readPoolAccounts(
  db: Pick<PrismaClient, '$queryRaw'>,
  backend: PoolAccountSnapshot['backend'],
  where: Prisma.Sql,
): Promise<{
  reported: PoolAccountSnapshot[]
  forecast: PoolAccountSnapshot[]
  providerEnabled: boolean
  /** When the windows of each account were last seen: null — never dated. */
  limitsSeenAt: ReadonlyMap<string, Date | null>
}> {
  const accounts = await db.$queryRaw<
    Array<{
      id: string
      enabled: boolean
      status: PoolAccountSnapshot['status']
      health: PoolAccountSnapshot['health']
      healthReason: string | null
      healthChangedAt: Date | null
      retireRequestedAt: Date | null
      coolingUntil: Date | null
      breakerOpenUntil: Date | null
      limitWindows: unknown
      limitsSeenAt: Date | null
      activeTurns: bigint
      maxConcurrentTurns: number
      lastUsedAt: Date | null
      providerEnabled: boolean
      closedPlanCredits: string | null
      openPlanCredits: string | null
    }>
  >`
    SELECT a.id, (a.enabled AND a.credential_version > 0 AND a.credentials_revoked_at IS NULL) AS enabled,
      a.status::text AS status, a.health::text AS health, a.health_reason AS "healthReason",
      a.health_changed_at AS "healthChangedAt", a.retire_requested_at AS "retireRequestedAt",
      a.cooling_until AS "coolingUntil", a.breaker_open_until AS "breakerOpenUntil",
      a.limit_windows AS "limitWindows", a.limits_seen_at AS "limitsSeenAt",
      a.max_concurrent_turns AS "maxConcurrentTurns",
      a.last_used_at AS "lastUsedAt", p.enabled AS "providerEnabled",
      COALESCE((SELECT SUM(u.plan_credits) FROM token_usage u
        WHERE u.subscription_account_id = a.id AND a.limits_seen_at IS NOT NULL
          AND u.occurred_at >= a.limits_seen_at), 0)::text AS "closedPlanCredits",
      COALESCE((SELECT SUM(c.reserved_plan_credits) FROM llm_calls c
        WHERE c.subscription_account_id = a.id AND c.state = 'open'), 0)::text AS "openPlanCredits",
      (SELECT count(*) FROM llm_keys k
        WHERE k.subscription_account_id = a.id AND k.revoke_requested_at IS NULL
          AND k.revoked_at IS NULL AND k.expires_at > clock_timestamp()) AS "activeTurns"
    FROM subscription_accounts a JOIN llm_providers p ON p.id = a.provider_id
    WHERE ${where}`
  const reported = accounts.map(
    ({
      providerEnabled: _enabled,
      limitsSeenAt: _seen,
      closedPlanCredits: _closed,
      openPlanCredits: _open,
      ...a
    }) => ({
      ...a,
      backend,
      activeTurns: Number(a.activeTurns),
      limitWindows: decodeLimitWindows(a.limitWindows),
    }),
  )
  return {
    reported,
    forecast: reported.map((a, index) => ({
      ...a,
      limitWindows: forecastWindows(a.limitWindows, {
        closedSinceProbe: accounts[index]!.closedPlanCredits ?? '0',
        openReserved: accounts[index]!.openPlanCredits ?? '0',
      }),
    })),
    providerEnabled: accounts.some((account) => account.providerEnabled),
    limitsSeenAt: new Map(accounts.map((account) => [account.id, account.limitsSeenAt])),
  }
}

/**
 * Whether the data of a client may go to `providerId` today (Moscow date): a clearance not revoked.
 * `share` locks the clearance for the transaction, as the issue of a key does.
 */
export async function crossBorderCleared(
  tx: Pick<PrismaClient, '$queryRaw'>,
  providerId: string,
  { share }: { share: boolean },
): Promise<boolean> {
  const [clearance] = await tx.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM cross_border_clearances c
    WHERE c.provider_id = ${providerId}::uuid AND c.revoked_at IS NULL
      AND c.transfer_allowed_from <= (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date
    ${share ? Prisma.sql`FOR SHARE OF c` : Prisma.empty}`
  return clearance !== undefined
}

/** CROSS_BORDER_NOT_CLEARED unless the data of a client may go to `providerId` (locked). */
export async function requireCrossBorderCleared(
  tx: Pick<PrismaClient, '$queryRaw'>,
  providerId: string,
): Promise<void> {
  if (!(await crossBorderCleared(tx, providerId, { share: true }))) throw crossBorderNotCleared()
}
