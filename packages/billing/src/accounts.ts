import type { Prisma } from '@repo/db'
import {
  creditAccountSnapshot,
  creditAccountUnits,
  toCredits,
  type CreditAccountKind,
  type Credits,
  type CreditAccountSnapshot,
  type CreditAccountUnit,
  type SubscriptionStatus,
} from '@repo/domain'

/**
 * The transaction every write of this package joins: the caller opens it (READ COMMITTED, the
 * default) and decides what else commits with the billing rows.
 */
export type BillingTx = Prisma.TransactionClient

/**
 * After this call the workspace has its three credit accounts: `credit_tariff` for the credits
 * of the tariff, `credit_gift` for the gift of the registration and `credit_pack` for purchased
 * ones, empty when created here. An existing account is left as it is; repeated and concurrent
 * calls are safe.
 */
export async function ensureAccounts(
  tx: Pick<BillingTx, 'billingAccount'>,
  workspaceId: string,
): Promise<void> {
  await tx.billingAccount.createMany({
    data: Object.values(creditAccountUnits).map((unit) => ({ workspaceId, unit })),
    skipDuplicates: true,
  })
}

/** A credit account whose row is locked until the transaction ends. */
export interface LockedCreditAccount {
  id: string
  unit: CreditAccountUnit
  /** `balance` and `held` as they are under the lock, in whole credits. */
  snapshot: CreditAccountSnapshot
  /**
   * `debt`: what the workspace owes — passes charged above the credits it had. Only the pack
   * account carries it (billing_accounts_debt_check); zero on the others.
   */
  debt: Credits
}

/**
 * Locks one credit account of the workspace, so that everything the transaction then reads and
 * writes on it is serialized with the other writers of the account. null when the workspace has
 * no such account yet. A transaction that needs more than one account locks them in the order
 * of `creditAccountKinds` — the tariff, then the gift, then the pack — and one that locks the
 * subscription row too (`expireTariffRemainder`, `carryTariffRemainder`, `placeCreditHold`,
 * `settleTaskCharge`, `releaseTask`, `expireTaskHolds` and `extendTaskHolds` do) locks it
 * before any of them; the row of the user (`grantSignupGift`) is locked before all of these. One order for everyone, so
 * two of them never wait for each other.
 */
export async function lockCreditAccount(
  tx: Pick<BillingTx, '$queryRaw'>,
  workspaceId: string,
  kind: CreditAccountKind,
): Promise<LockedCreditAccount | null> {
  const unit = creditAccountUnits[kind]
  const [row] = await tx.$queryRaw<
    { id: string; balance: Prisma.Decimal; held: Prisma.Decimal; debt: Prisma.Decimal }[]
  >`
    SELECT id, balance, held, debt FROM billing_accounts
    WHERE workspace_id = ${workspaceId}::uuid AND unit = ${unit}::"BillingUnit"
    FOR UPDATE
  `
  return row
    ? {
        id: row.id,
        unit,
        snapshot: creditAccountSnapshot(row),
        debt: toCredits(row.debt.toFixed()),
      }
    : null
}

/** A subscription under its lock: the columns the writers of this package read from the row. */
export interface LockedSubscription {
  id: string
  workspaceId: string
  status: SubscriptionStatus
  planId: string
  nextPlanId: string | null
  currentPeriodStart: Date
  currentPeriodEnd: Date
  periodAnchor: Date
  pastDueSince: Date | null
  cancelAtPeriodEnd: boolean
  cancelledAt: Date | null
  paymentMethodId: string | null
  pendingPaymentMethodId: string | null
  paymentMethodType: string | null
  paymentMethodCardType: string | null
  paymentMethodLast4: string | null
}

/**
 * The subscription, locked until the transaction ends: a renewal, a settlement, a refund and
 * every change of the tariff or of its payment method wait here. A settlement takes it after the
 * order row and before any credit account, the order every billing transaction keeps. NO KEY:
 * orders that refer to the subscription are not held up. Undefined when the row is gone.
 */
export async function lockSubscription(
  tx: Pick<BillingTx, '$queryRaw'>,
  subscriptionId: string,
): Promise<LockedSubscription | undefined> {
  const [row] = await tx.$queryRaw<LockedSubscription[]>`
    SELECT id, workspace_id AS "workspaceId", status::text AS status, plan_id AS "planId",
      next_plan_id AS "nextPlanId", current_period_start AS "currentPeriodStart",
      current_period_end AS "currentPeriodEnd", period_anchor AS "periodAnchor",
      past_due_since AS "pastDueSince", cancel_at_period_end AS "cancelAtPeriodEnd",
      cancelled_at AS "cancelledAt", payment_method_id AS "paymentMethodId",
      pending_payment_method_id AS "pendingPaymentMethodId",
      payment_method_type AS "paymentMethodType",
      payment_method_card_type AS "paymentMethodCardType",
      payment_method_last4 AS "paymentMethodLast4"
    FROM subscriptions WHERE id = ${subscriptionId}::uuid
    FOR NO KEY UPDATE
  `
  return row
}
