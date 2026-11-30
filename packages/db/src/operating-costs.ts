// The operator's monthly costs and the flag of the platform's own workspaces: what the business
// dashboards cannot read from the database by themselves (docs/plan/110, ЭК9, ЭК10). Written only
// by the operator commands `ops:costs` and `ops:internal` of core; every write leaves an
// audit_log entry of the operator. Amounts are Decimal strings both ways (rule 8).
import { notFound, type OperatingCostCategory } from '@repo/domain'

import type { PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

type Db = Pick<PrismaClient, '$transaction' | 'operatingCost' | 'workspace' | 'auditLog'>

export interface OperatingCostRow {
  id: string
  /** `2026-11`. */
  month: string
  category: OperatingCostCategory
  /** Roubles with two decimals. */
  amount: string
  account: string | null
  note: string | null
  createdBy: string | null
  createdAt: Date
}

export interface OperatingCostTotal {
  category: OperatingCostCategory
  amount: string
  entries: number
}

/** A month category by category, and its sum: Decimal strings (rule 8). */
export interface OperatingCostMonth {
  categories: OperatingCostTotal[]
  total: string
}

const monthOf = (month: Date) => month.toISOString().slice(0, 7)

const select = {
  id: true,
  month: true,
  category: true,
  amount: true,
  note: true,
  createdBy: true,
  createdAt: true,
  subscriptionAccount: { select: { label: true } },
} as const

type Selected = {
  id: string
  month: Date
  category: OperatingCostCategory
  amount: { toFixed(digits: number): string }
  note: string | null
  createdBy: string | null
  createdAt: Date
  subscriptionAccount: { label: string } | null
}

const row = (cost: Selected): OperatingCostRow => ({
  id: cost.id,
  month: monthOf(cost.month),
  category: cost.category,
  amount: cost.amount.toFixed(2),
  account: cost.subscriptionAccount?.label ?? null,
  note: cost.note,
  createdBy: cost.createdBy,
  createdAt: cost.createdAt,
})

/**
 * Adds one cost of a month. `account` is the label of a model account that is not retired; the
 * operator names it for the plan and the API (ЭК8). Not safe to repeat: every call adds a row —
 * the command prints the totals of the month first.
 */
export async function addOperatingCost(
  db: Db,
  input: {
    month: Date
    category: OperatingCostCategory
    amount: string
    account?: string
    note?: string
    operator: string
  },
): Promise<OperatingCostRow> {
  return db.$transaction(async (tx) => {
    let subscriptionAccountId: string | null = null
    if (input.account !== undefined) {
      const account = await tx.subscriptionAccount.findFirst({
        where: { label: input.account, status: { not: 'retired' } },
        select: { id: true },
      })
      if (account === null) throw notFound('OPERATING_COST_ACCOUNT_NOT_FOUND')
      subscriptionAccountId = account.id
    }
    const cost = await tx.operatingCost.create({
      data: {
        id: uuidv7(),
        month: input.month,
        category: input.category,
        amount: input.amount,
        subscriptionAccountId,
        note: input.note ?? null,
        createdBy: input.operator,
      },
      select,
    })
    await tx.auditLog.create({
      data: {
        actorType: 'operator',
        actorId: input.operator,
        action: 'ops.cost.add',
        targetType: 'operating_cost',
        targetId: cost.id,
        meta: {
          month: monthOf(cost.month),
          category: cost.category,
          amount: cost.amount.toFixed(2),
          account: input.account ?? null,
        },
      },
    })
    return row(cost)
  })
}

/** The costs of a month, or of every month, newest first. */
export async function listOperatingCosts(
  db: Pick<PrismaClient, 'operatingCost'>,
  month?: Date,
): Promise<OperatingCostRow[]> {
  const costs = await db.operatingCost.findMany({
    where: month === undefined ? {} : { month },
    orderBy: [{ month: 'desc' }, { category: 'asc' }, { createdAt: 'asc' }],
    select,
  })
  return costs.map(row)
}

/** What a month holds, category by category in the order of the enum, and its sum. */
export async function operatingCostTotals(
  db: Pick<PrismaClient, 'operatingCost'>,
  month: Date,
): Promise<OperatingCostMonth> {
  const sum = await db.operatingCost.aggregate({ where: { month }, _sum: { amount: true } })
  const groups = await db.operatingCost.groupBy({
    by: ['category'],
    where: { month },
    _sum: { amount: true },
    _count: { _all: true },
    orderBy: { category: 'asc' },
  })
  return {
    categories: groups.map((group) => ({
      category: group.category,
      amount: group._sum.amount?.toFixed(2) ?? '0.00',
      entries: group._count._all,
    })),
    total: sum._sum.amount?.toFixed(2) ?? '0.00',
  }
}

/** Removes one cost written by mistake; the audit entry keeps what it was. */
export async function removeOperatingCost(
  db: Db,
  id: string,
  operator: string,
): Promise<OperatingCostRow> {
  return db.$transaction(async (tx) => {
    const found = await tx.operatingCost.findUnique({ where: { id }, select })
    if (found === null) throw notFound('OPERATING_COST_NOT_FOUND')
    await tx.operatingCost.delete({ where: { id } })
    const removed = row(found)
    await tx.auditLog.create({
      data: {
        actorType: 'operator',
        actorId: operator,
        action: 'ops.cost.remove',
        targetType: 'operating_cost',
        targetId: id,
        meta: {
          month: removed.month,
          category: removed.category,
          amount: removed.amount,
          account: removed.account,
        },
      },
    })
    return removed
  })
}

/**
 * Marks a workspace as the platform's own (ЭК9) or takes the mark off. A synthetic workspace is
 * left out of the dashboards anyway; it can be marked all the same.
 */
export async function setWorkspaceInternal(
  db: Db,
  input: { workspaceId: string; internal: boolean; operator: string },
): Promise<{ name: string; before: boolean; after: boolean }> {
  return db.$transaction(async (tx) => {
    const found = await tx.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { name: true, internal: true },
    })
    if (found === null) throw notFound('WORKSPACE_NOT_FOUND')
    if (found.internal !== input.internal) {
      await tx.workspace.update({
        where: { id: input.workspaceId },
        data: { internal: input.internal },
      })
      await tx.auditLog.create({
        data: {
          actorType: 'operator',
          actorId: input.operator,
          workspaceId: input.workspaceId,
          action: 'ops.workspace.internal',
          targetType: 'workspace',
          targetId: input.workspaceId,
          meta: { internal: input.internal },
        },
      })
    }
    return { name: found.name, before: found.internal, after: input.internal }
  })
}
