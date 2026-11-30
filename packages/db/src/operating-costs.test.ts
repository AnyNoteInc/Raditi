import { randomUUID } from 'node:crypto'

import { isDomainError } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import {
  addOperatingCost,
  listOperatingCosts,
  operatingCostTotals,
  removeOperatingCost,
  setWorkspaceInternal,
} from './operating-costs.ts'

const databaseUrl = process.env.DATABASE_URL
const november = new Date('2026-11-01T00:00:00.000Z')

async function codeOf(act: () => Promise<unknown>): Promise<string | null> {
  try {
    await act()
    return null
  } catch (error) {
    return isDomainError(error) ? error.message : String(error)
  }
}

describe.skipIf(!databaseUrl)(
  'PostgreSQL: the operator costs and internal workspaces (plan 110)',
  () => {
    let schema: MigratedSchema
    let db: PrismaClient
    let accountLabel = ''

    beforeAll(async () => {
      schema = await createMigratedSchema(databaseUrl ?? '', 'operating_costs')
      await schema.migrate()
      db = schemaClient(databaseUrl ?? '', schema)
      const provider = await db.llmProvider.create({
        data: { slug: `test-${randomUUID()}`, name: 'Тест', kind: 'subscription' },
      })
      const driver = await db.agentDriver.create({
        data: { id: `t-${randomUUID().slice(0, 8)}`, image: 'raditi/agent-test', capabilities: {} },
      })
      const credentialRef = await db.credentialRef.create({
        data: { kind: 'subscription', vaultPath: `subs/test-${randomUUID()}` },
      })
      accountLabel = `zai-coding-${randomUUID().slice(0, 8)}`
      await db.subscriptionAccount.create({
        data: {
          providerId: provider.id,
          driverId: driver.id,
          label: accountLabel,
          credentialRefId: credentialRef.id,
          plan: 'lite',
          maxConcurrentTurns: 1,
          maxConcurrentRequests: 2,
        },
      })
    }, 60_000)

    afterAll(async () => {
      await db?.$disconnect()
      await schema?.drop()
    })

    it('adds costs with an account and a note, totals and lists the month, audits each write', async () => {
      const plan = await addOperatingCost(db, {
        month: november,
        category: 'model_plan',
        amount: '1472.5',
        account: accountLabel,
        note: 'Lite, ноябрь',
        operator: 'victor',
      })
      expect(plan).toMatchObject({
        month: '2026-11',
        category: 'model_plan',
        amount: '1472.50',
        account: accountLabel,
        note: 'Lite, ноябрь',
        createdBy: 'victor',
      })
      await addOperatingCost(db, {
        month: november,
        category: 'infra',
        amount: '3000',
        operator: 'victor',
      })
      await addOperatingCost(db, {
        month: november,
        category: 'infra',
        amount: '250.25',
        operator: 'victor',
      })

      expect(await operatingCostTotals(db, november)).toEqual({
        categories: [
          { category: 'model_plan', amount: '1472.50', entries: 1 },
          { category: 'infra', amount: '3250.25', entries: 2 },
        ],
        total: '4722.75',
      })
      expect((await listOperatingCosts(db, november)).map((cost) => cost.amount)).toEqual([
        '1472.50',
        '3000.00',
        '250.25',
      ])
      expect(await listOperatingCosts(db, new Date('2026-12-01T00:00:00.000Z'))).toEqual([])

      const audit = await db.auditLog.findMany({
        where: { action: 'ops.cost.add', targetId: plan.id },
        select: { actorType: true, actorId: true, meta: true },
      })
      expect(audit).toEqual([
        {
          actorType: 'operator',
          actorId: 'victor',
          meta: {
            month: '2026-11',
            category: 'model_plan',
            amount: '1472.50',
            account: accountLabel,
          },
        },
      ])
    })

    it('refuses an unknown account and writes nothing', async () => {
      const before = await db.operatingCost.count()
      expect(
        await codeOf(() =>
          addOperatingCost(db, {
            month: november,
            category: 'model_api',
            amount: '10',
            account: 'no-such-account',
            operator: 'victor',
          }),
        ),
      ).toBe('OPERATING_COST_ACCOUNT_NOT_FOUND')
      expect(await db.operatingCost.count()).toBe(before)
    })

    it('removes a cost and keeps what it was in the audit log', async () => {
      const cost = await addOperatingCost(db, {
        month: november,
        category: 'other',
        amount: '99.99',
        operator: 'victor',
      })
      expect(await removeOperatingCost(db, cost.id, 'victor')).toMatchObject({ amount: '99.99' })
      expect(await db.operatingCost.findUnique({ where: { id: cost.id } })).toBeNull()
      const audit = await db.auditLog.findFirst({
        where: { action: 'ops.cost.remove', targetId: cost.id },
        select: { meta: true },
      })
      expect(audit?.meta).toMatchObject({ category: 'other', amount: '99.99' })
      expect(await codeOf(() => removeOperatingCost(db, cost.id, 'victor'))).toBe(
        'OPERATING_COST_NOT_FOUND',
      )
    })

    it('marks a workspace internal once, audits the change and not a repeat', async () => {
      const workspace = await db.workspace.create({ data: { name: 'Своё' } })
      const mark = (internal: boolean) =>
        setWorkspaceInternal(db, { workspaceId: workspace.id, internal, operator: 'victor' })

      expect(await mark(true)).toEqual({ name: 'Своё', before: false, after: true })
      expect(await mark(true)).toEqual({ name: 'Своё', before: true, after: true })
      expect(await mark(false)).toEqual({ name: 'Своё', before: true, after: false })
      expect(
        await db.auditLog.count({
          where: { action: 'ops.workspace.internal', targetId: workspace.id },
        }),
      ).toBe(2)
      expect(
        await codeOf(() =>
          setWorkspaceInternal(db, {
            workspaceId: randomUUID(),
            internal: true,
            operator: 'victor',
          }),
        ),
      ).toBe('WORKSPACE_NOT_FOUND')
    })
  },
)
