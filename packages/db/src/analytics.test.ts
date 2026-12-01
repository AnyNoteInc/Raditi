import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import type { PrismaClient } from './generated/prisma/client.ts'

const databaseUrl = process.env.DATABASE_URL

/**
 * The analytics_* views of the business dashboards (docs/plan/110) on one synthetic month and
 * the first day of the next: a paying client, the owner's internal workspace, a synthetic one
 * that never counts; calls through a plan and through the API; a charge that left a failed pass
 * out, a cancelled chat, a live one not charged yet; the operator's costs with and without the
 * statement of the API.
 */
describe.skipIf(!databaseUrl)('PostgreSQL: the analytics views (plan 110)', () => {
  let schema: MigratedSchema
  let db: PrismaClient
  const ids = { client: '', internal: '', synthetic: '', clientTask: '', liveTask: '' }

  const at = (iso: string) => new Date(iso)
  /** Rows of a view with every money column as text rounded to kopecks. */
  const rows = async (sql: string) => (await schema.db.query(sql)).rows

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'analytics')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)

    await db.creditRate.create({
      data: { effectiveFrom: at('2026-01-01T00:00:00Z'), rubPerCredit: '6.000000', basis: 'test' },
    })
    const tariff = await db.plan.create({
      data: {
        slug: `start-${randomUUID()}`,
        name: 'Старт',
        kind: 'quota',
        price: '1990.00',
        creditsPerMonth: 200,
      },
    })
    const pack = await db.plan.create({
      data: {
        slug: `pack-${randomUUID()}`,
        name: 'Пакет',
        kind: 'pack',
        price: '1490.00',
        packCredits: 100,
      },
    })

    async function owner(name: string, dataClass: 'client' | 'synthetic', internal = false) {
      const user = await db.user.create({
        data: { name, email: `${randomUUID()}@example.test`, emailVerified: true },
      })
      const workspace = await db.workspace.create({
        data: { name: `Пространство ${name}`, dataClass, internal, createdById: user.id },
      })
      await db.member.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      })
      return { user, workspace }
    }
    const client = await owner('Анна', 'client')
    const internal = await owner('Владелец', 'client', true)
    const synthetic = await owner('Стенд', 'synthetic')
    ids.client = client.workspace.id
    ids.internal = internal.workspace.id
    ids.synthetic = synthetic.workspace.id

    await db.subscription.create({
      data: {
        workspaceId: client.workspace.id,
        planId: tariff.id,
        status: 'active',
        currentPeriodStart: at('2026-11-05T09:00:00Z'),
        currentPeriodEnd: at('2026-12-05T09:00:00Z'),
        periodAnchor: at('2026-11-05T09:00:00Z'),
      },
    })
    const order = (
      workspaceId: string,
      kind: 'subscription' | 'pack',
      amount: string,
      paidAt: Date,
      refund?: { amount: string; at: Date },
    ) =>
      db.order.create({
        data: {
          workspaceId,
          kind,
          planId: kind === 'pack' ? pack.id : tariff.id,
          amount,
          status: refund ? 'refunded' : 'paid',
          idempotenceKey: randomUUID(),
          paidAt,
          refundedAmount: refund?.amount ?? null,
          refundedAt: refund?.at ?? null,
        },
      })
    await order(client.workspace.id, 'subscription', '1990.00', at('2026-11-05T09:00:00Z'))
    // Paid on the 10th, half refunded on the first of December of Moscow (21:30 UTC of the 1st).
    await order(client.workspace.id, 'pack', '1490.00', at('2026-11-10T09:00:00Z'), {
      amount: '500.00',
      at: at('2026-12-01T21:30:00Z'),
    })
    await order(internal.workspace.id, 'subscription', '1990.00', at('2026-11-21T09:00:00Z'))

    const account = async (
      unit: 'credit_tariff' | 'credit_pack' | 'credit_gift',
      balance: string,
    ) => db.billingAccount.create({ data: { workspaceId: client.workspace.id, unit, balance } })
    await account('credit_tariff', '100.00')
    await account('credit_pack', '40.00')
    const gift = await account('credit_gift', '0.00')
    const ledger = (
      kind: 'grant' | 'adjust' | 'charge',
      amount: string,
      balanceAfter: string,
      when: Date,
    ) =>
      db.creditLedger.create({
        data: {
          accountId: gift.id,
          unit: 'credit_gift',
          kind,
          amount,
          balanceAfter,
          idempotencyKey: randomUUID(),
          createdAt: when,
        },
      })
    // A manual adjustment on top of the gift, as on production: the balance never reaches zero,
    // yet the 50 credits of the gift are spent on the 12th.
    await ledger('grant', '50.00', '50.00', at('2026-11-05T08:00:00Z'))
    await ledger('adjust', '300.00', '350.00', at('2026-11-06T08:00:00Z'))
    await ledger('charge', '-30.00', '320.00', at('2026-11-10T08:00:00Z'))
    await ledger('charge', '-20.00', '300.00', at('2026-11-12T08:00:00Z'))

    // Two pools of the model: a plan (provider kind subscription) and the API.
    const driver = await db.agentDriver.create({
      data: { id: `t-${randomUUID().slice(0, 8)}`, image: 'raditi/agent-test', capabilities: {} },
    })
    // Both providers of kind subscription, as on production: the API is told by its slug.
    async function pool(label: string, slug: 'zai-coding' | 'zai-api') {
      const provider = await db.llmProvider.create({
        data: { slug, name: label, kind: 'subscription' },
      })
      const model = await db.llmModel.create({
        data: { providerId: provider.id, slug: 'glm', name: 'GLM', modelClass: 'standard' },
      })
      const price = await db.llmModelPrice.create({
        data: {
          modelId: model.id,
          effectiveFrom: at('2026-01-01T00:00:00Z'),
          inputPer1m: '152',
          outputPer1m: '478',
          vatRate: '0.0000',
          sourceUrl: 'https://example.ru/prices',
        },
      })
      const credentialRef = await db.credentialRef.create({
        data: { kind: 'subscription', vaultPath: `subs/test-${randomUUID()}` },
      })
      const subscriptionAccount = await db.subscriptionAccount.create({
        data: {
          providerId: provider.id,
          driverId: driver.id,
          label: `${label}-${randomUUID()}`,
          credentialRefId: credentialRef.id,
          plan: slug === 'zai-api' ? 'payg' : 'lite',
          maxConcurrentTurns: 1,
          maxConcurrentRequests: 2,
        },
      })
      return { modelId: model.id, priceId: price.id, accountId: subscriptionAccount.id }
    }
    const plan = await pool('plan', 'zai-coding')
    const api = await pool('api', 'zai-api')

    let epoch = 0
    async function call(
      taskId: string,
      attempt: number,
      via: typeof plan,
      costRub: string,
      occurredAt: Date,
      extra: { planCredits?: string; billable?: boolean } = {},
    ) {
      const key = await db.llmKey.create({
        data: {
          keyHash: randomUUID().replaceAll('-', '').repeat(2),
          taskId,
          taskAttempt: attempt,
          sessionId: randomUUID(),
          turnNo: attempt,
          firstEpoch: (epoch += 1),
          driverId: driver.id,
          modelId: via.modelId,
          subscriptionAccountId: via.accountId,
          budgetRub: '135.00',
          issuedAt: new Date(occurredAt.getTime() - 1_000),
          expiresAt: new Date(occurredAt.getTime() + 60_000),
          validUntil: new Date(occurredAt.getTime() + 60_000),
        },
      })
      const gatewayCall = await db.llmCall.create({
        data: {
          keyId: key.id,
          subscriptionAccountId: via.accountId,
          modelId: via.modelId,
          route: '/zai/v4/chat/completions',
          state: 'completed',
          reservedRub: '1.00',
          requestBytes: 100,
          startedAt: occurredAt,
          finishedAt: occurredAt,
        },
      })
      await db.tokenUsage.create({
        data: {
          gatewayCallId: gatewayCall.id,
          keyId: key.id,
          subscriptionAccountId: via.accountId,
          taskId,
          taskAttempt: attempt,
          driverId: driver.id,
          modelId: via.modelId,
          priceId: via.priceId,
          inputUncachedTokens: 1000,
          outputTokens: 10,
          costRub,
          planCredits: extra.planCredits ?? null,
          // A call the platform cut is estimated and not billable (token_usage_estimate_check).
          billable: extra.billable ?? true,
          estimated: extra.billable === false,
          estimateReason: extra.billable === false ? 'aborted_platform' : null,
          occurredAt,
        },
      })
    }
    const task = (
      workspaceId: string,
      userId: string,
      status: 'awaiting_user' | 'cancelled',
      createdAt: Date,
    ) =>
      db.task.create({
        data: { workspaceId, createdById: userId, status, attempt: 2, createdAt },
      })

    // The client's chat: a failed pass on the plan (attempt 1), then a pass through the API
    // (attempt 2) and one call the platform cut. The charge covers both attempts but counts the
    // second alone — the rule before 22.11.2026.
    const clientTask = await task(
      client.workspace.id,
      client.user.id,
      'awaiting_user',
      at('2026-11-10T08:00:00Z'),
    )
    ids.clientTask = clientTask.id
    await call(clientTask.id, 1, plan, '60.0000000000', at('2026-11-10T09:00:00Z'), {
      planCredits: '30',
    })
    await call(clientTask.id, 2, api, '13.0000000000', at('2026-11-11T09:00:00Z'))
    await call(clientTask.id, 2, plan, '1.0000000000', at('2026-11-11T09:05:00Z'), {
      billable: false,
    })
    await db.auditLog.create({
      data: {
        actorType: 'system',
        actorId: 'billing',
        workspaceId: client.workspace.id,
        action: 'billing.task.charge',
        targetType: 'task',
        targetId: clientTask.id,
        meta: { firstAttempt: 1, lastAttempt: 2, costRub: '13.0000000000', charged: 3 },
        createdAt: at('2026-11-11T10:00:00Z'),
      },
    })
    // A live chat with a call on the first of December of Moscow (22:30 UTC of 30.11), not charged.
    const liveTask = await task(
      client.workspace.id,
      client.user.id,
      'awaiting_user',
      at('2026-11-30T22:00:00Z'),
    )
    ids.liveTask = liveTask.id
    await call(liveTask.id, 1, api, '2.6000000000', at('2026-11-30T22:30:00Z'))
    // The owner's chat, cancelled before any charge.
    const ownerTask = await task(
      internal.workspace.id,
      internal.user.id,
      'cancelled',
      at('2026-11-21T10:00:00Z'),
    )
    await call(ownerTask.id, 1, plan, '6.0000000000', at('2026-11-21T10:00:00Z'), {
      planCredits: '10',
    })
    // A synthetic workspace: its calls count nowhere.
    const syntheticTask = await task(
      synthetic.workspace.id,
      synthetic.user.id,
      'awaiting_user',
      at('2026-11-15T10:00:00Z'),
    )
    await call(syntheticTask.id, 1, plan, '100.0000000000', at('2026-11-15T10:00:00Z'), {
      planCredits: '1000',
    })

    // search_web: three calls that reached the provider and a refusal on the client's chat, one
    // call of the owner — 0,50 ₽ a call that reached it (ЭК17).
    const search = (workspaceId: string, taskId: string, status: string, createdAt: Date) =>
      db.webSearchCall.create({
        data: {
          workspaceId,
          taskId,
          sessionId: 'search',
          turnNo: 1,
          firstEpoch: 1,
          status,
          // A finished call carries its latency; a refusal — zero (web_search_calls_finished_check).
          latencyMs: status.startsWith('refused') ? 0 : 900,
          finishedAt: createdAt,
          createdAt,
        },
      })
    await search(client.workspace.id, clientTask.id, 'ok', at('2026-11-11T09:01:00Z'))
    await search(client.workspace.id, clientTask.id, 'ok', at('2026-11-11T09:02:00Z'))
    await search(client.workspace.id, clientTask.id, 'timeout', at('2026-11-11T09:03:00Z'))
    await search(client.workspace.id, clientTask.id, 'refused_busy', at('2026-11-11T09:04:00Z'))
    await search(client.workspace.id, clientTask.id, 'rate_limited', at('2026-11-11T09:05:00Z'))
    await search(internal.workspace.id, ownerTask.id, 'ok', at('2026-11-21T10:01:00Z'))
    await search(synthetic.workspace.id, syntheticTask.id, 'ok', at('2026-11-15T10:01:00Z'))

    await db.operatingCost.createMany({
      data: [
        { month: at('2026-11-01'), category: 'model_plan', amount: '1472.00' },
        { month: at('2026-11-01'), category: 'infra', amount: '3000.00' },
        { month: at('2026-12-01'), category: 'model_api', amount: '50.00' },
      ],
    })
  }, 120_000)

  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  it('knows the client workspaces with their owner and tariff, never a synthetic one', async () => {
    const found = await rows(
      `SELECT workspace_id, owner_name, internal, tariff FROM analytics_workspaces ORDER BY owner_name`,
    )
    expect(found).toEqual([
      { workspace_id: ids.client, owner_name: 'Анна', internal: false, tariff: 'Старт' },
      { workspace_id: ids.internal, owner_name: 'Владелец', internal: true, tariff: null },
    ])
  })

  it('counts revenue on the Moscow day of payment and refunds on the day of refund', async () => {
    const found = await rows(
      `SELECT day::text, workspace_id, internal, kind, paid_rub::text, refunded_rub::text, payments
       FROM analytics_revenue_daily ORDER BY day, kind`,
    )
    expect(found).toEqual([
      {
        day: '2026-11-05',
        workspace_id: ids.client,
        internal: false,
        kind: 'subscription',
        paid_rub: '1990.00',
        refunded_rub: '0',
        payments: 1,
      },
      {
        day: '2026-11-10',
        workspace_id: ids.client,
        internal: false,
        kind: 'pack',
        paid_rub: '1490.00',
        refunded_rub: '0',
        payments: 1,
      },
      {
        day: '2026-11-21',
        workspace_id: ids.internal,
        internal: true,
        kind: 'subscription',
        paid_rub: '1990.00',
        refunded_rub: '0',
        payments: 1,
      },
      {
        day: '2026-12-02',
        workspace_id: ids.client,
        internal: false,
        kind: 'pack',
        paid_rub: '0',
        refunded_rub: '500.00',
        payments: 0,
      },
    ])
  })

  it('splits the calls by plan and API, in credits of the client and the estimate of the API', async () => {
    const found = await rows(
      `SELECT day::text, account_kind, calls, billable_calls, round(accounting_rub, 2)::text AS accounting,
         round(customer_credits, 4)::text AS credits, plan_credits::text, round(api_estimate_rub, 2)::text AS api
       FROM analytics_model_usage_daily WHERE workspace_id = '${ids.client}' ORDER BY day, account_kind`,
    )
    expect(found).toEqual([
      {
        day: '2026-11-10',
        account_kind: 'plan',
        calls: 1,
        billable_calls: 1,
        accounting: '60.00',
        credits: '10.0000',
        plan_credits: '30.0000',
        api: '0.00',
      },
      {
        day: '2026-11-11',
        account_kind: 'api',
        calls: 1,
        billable_calls: 1,
        accounting: '13.00',
        credits: '2.1667',
        plan_credits: '0',
        api: '10.00',
      },
      {
        day: '2026-11-11',
        account_kind: 'plan',
        calls: 1,
        billable_calls: 0,
        accounting: '1.00',
        credits: '0.1667',
        plan_credits: '0',
        api: '0.00',
      },
      {
        day: '2026-12-01',
        account_kind: 'api',
        calls: 1,
        billable_calls: 1,
        accounting: '2.60',
        credits: '0.4333',
        plan_credits: '0',
        api: '2.00',
      },
    ])
    const synthetic = await rows(
      `SELECT count(*)::int AS n FROM analytics_model_usage_daily WHERE workspace_id = '${ids.synthetic}'`,
    )
    expect(synthetic).toEqual([{ n: 0 }])
  })

  it('shares the plan by plan credits and takes the API statement over the estimate', async () => {
    const found = await rows(
      `SELECT month::text, workspace_id, round(plan_share_rub, 2)::text AS plan, round(api_rub, 2)::text AS api,
         api_is_estimate, plan_missing
       FROM analytics_model_cost_monthly ORDER BY month, internal`,
    )
    expect(found).toEqual([
      // 1 472 ₽ of the plan: 30 of 40 plan credits to the client, 10 to the owner.
      {
        month: '2026-11-01',
        workspace_id: ids.client,
        plan: '1104.00',
        api: '10.00',
        api_is_estimate: true,
        plan_missing: false,
      },
      {
        month: '2026-11-01',
        workspace_id: ids.internal,
        plan: '368.00',
        api: '0.00',
        api_is_estimate: true,
        plan_missing: false,
      },
      // December: the statement of 50 ₽ goes to the only API user of the month.
      {
        month: '2026-12-01',
        workspace_id: ids.client,
        plan: '0.00',
        api: '50.00',
        api_is_estimate: false,
        plan_missing: true,
      },
    ])
  })

  it('values what is owed for paid credits, and nothing for gifts', async () => {
    const found = await rows(
      `SELECT unit, balance::text, round(liability_rub, 2)::text AS liability
       FROM analytics_credit_balances WHERE workspace_id = '${ids.client}' ORDER BY unit`,
    )
    expect(found).toEqual([
      { unit: 'credit_gift', balance: '0.00', liability: '0.00' },
      { unit: 'credit_pack', balance: '40.00', liability: '596.00' },
      { unit: 'credit_tariff', balance: '100.00', liability: '995.00' },
    ])
  })

  it('sums the flow of credits by day, account and kind', async () => {
    const found = await rows(
      `SELECT day::text, unit, kind, credits::text, entries FROM analytics_credit_flow_daily ORDER BY day`,
    )
    expect(found).toEqual([
      { day: '2026-11-05', unit: 'credit_gift', kind: 'grant', credits: '50.00', entries: 1 },
      { day: '2026-11-06', unit: 'credit_gift', kind: 'adjust', credits: '300.00', entries: 1 },
      { day: '2026-11-10', unit: 'credit_gift', kind: 'charge', credits: '-30.00', entries: 1 },
      { day: '2026-11-12', unit: 'credit_gift', kind: 'charge', credits: '-20.00', entries: 1 },
    ])
  })

  it('finds the work no charge took, by reason', async () => {
    const found = await rows(
      `SELECT day::text, workspace_id, reason, round(accounting_rub, 2)::text AS rub, tasks
       FROM analytics_unbilled_work_daily ORDER BY day, reason`,
    )
    expect(found).toEqual([
      { day: '2026-11-11', workspace_id: ids.client, reason: 'charge_gap', rub: '60.00', tasks: 1 },
      {
        day: '2026-11-11',
        workspace_id: ids.client,
        reason: 'not_billable',
        rub: '1.00',
        tasks: 1,
      },
      {
        day: '2026-11-21',
        workspace_id: ids.internal,
        reason: 'never_charged',
        rub: '6.00',
        tasks: 1,
      },
      {
        day: '2026-12-01',
        workspace_id: ids.client,
        reason: 'not_yet_charged',
        rub: '2.60',
        tasks: 1,
      },
    ])
  })

  it('walks each owner through the funnel', async () => {
    const found = await rows(
      `SELECT name, internal, chats, first_chat_at, first_charge_at, gift_spent_at, first_paid_at,
         paid_orders, paid_rub::text
       FROM analytics_funnel ORDER BY name`,
    )
    expect(found).toEqual([
      {
        name: 'Анна',
        internal: false,
        chats: 2,
        first_chat_at: at('2026-11-10T08:00:00Z'),
        first_charge_at: at('2026-11-10T08:00:00Z'),
        gift_spent_at: at('2026-11-12T08:00:00Z'),
        first_paid_at: at('2026-11-05T09:00:00Z'),
        paid_orders: 2,
        paid_rub: '3480.00',
      },
      {
        name: 'Владелец',
        internal: true,
        chats: 1,
        first_chat_at: at('2026-11-21T10:00:00Z'),
        first_charge_at: null,
        gift_spent_at: null,
        first_paid_at: at('2026-11-21T09:00:00Z'),
        paid_orders: 1,
        paid_rub: '1990.00',
      },
    ])
  })

  it('adds up profit and loss: every payment, internal workspaces too (ЭК9), every cost', async () => {
    const found = await rows(
      `SELECT month::text, paid_rub::text, refunded_rub::text, net_revenue_rub::text, payments,
         payment_fee_rub, tax_rub, model_plan_rub::text, round(model_api_rub, 2)::text AS model_api,
         model_api_is_estimate, infra_rub::text, round(accounting_rub, 2)::text AS accounting
       FROM analytics_pnl_monthly ORDER BY month`,
    )
    expect(found).toEqual([
      {
        month: '2026-11-01',
        paid_rub: '5470.00',
        refunded_rub: '0',
        net_revenue_rub: '5470.00',
        payments: 3,
        payment_fee_rub: null,
        tax_rub: null,
        model_plan_rub: '1472.00',
        model_api: '10.00',
        model_api_is_estimate: true,
        infra_rub: '3000.00',
        accounting: '80.00',
      },
      {
        month: '2026-12-01',
        paid_rub: '0',
        refunded_rub: '500.00',
        net_revenue_rub: '-500.00',
        payments: 0,
        payment_fee_rub: null,
        tax_rub: null,
        model_plan_rub: '0',
        model_api: '50.00',
        model_api_is_estimate: false,
        infra_rub: '0',
        accounting: '2.60',
      },
    ])
  })

  it('counts search_web calls that reached the provider at 0,50 ₽ (ЭК17)', async () => {
    const found = await rows(
      `SELECT day::text, workspace_id, calls, ok_calls, failed_calls, refused_calls,
         search_rub::text FROM analytics_search_daily ORDER BY day`,
    )
    expect(found).toEqual([
      {
        day: '2026-11-11',
        workspace_id: ids.client,
        calls: 3,
        ok_calls: 2,
        failed_calls: 1,
        refused_calls: 2,
        search_rub: '1.50',
      },
      {
        day: '2026-11-21',
        workspace_id: ids.internal,
        calls: 1,
        ok_calls: 1,
        failed_calls: 0,
        refused_calls: 0,
        search_rub: '0.50',
      },
    ])
    const pnl = await rows(
      `SELECT month::text, search_rub::text FROM analytics_pnl_monthly ORDER BY month`,
    )
    expect(pnl).toEqual([
      { month: '2026-11-01', search_rub: '2.00' },
      { month: '2026-12-01', search_rub: '0' },
    ])
  })

  it('sums the operating costs by month and category', async () => {
    const found = await rows(
      `SELECT month::text, category, amount_rub::text, entries FROM analytics_operating_costs_monthly ORDER BY month, category`,
    )
    expect(found).toEqual([
      { month: '2026-11-01', category: 'infra', amount_rub: '3000.00', entries: 1 },
      { month: '2026-11-01', category: 'model_plan', amount_rub: '1472.00', entries: 1 },
      { month: '2026-12-01', category: 'model_api', amount_rub: '50.00', entries: 1 },
    ])
  })

  it('refuses a month that is not the first day and a negative amount, takes zero', async () => {
    await expect(
      db.operatingCost.create({
        data: { month: at('2026-11-02'), category: 'infra', amount: '1.00' },
      }),
    ).rejects.toThrow(/operating_costs_month_check/)
    await expect(
      db.operatingCost.create({
        data: { month: at('2026-11-01'), category: 'infra', amount: '-1.00' },
      }),
    ).rejects.toThrow(/operating_costs_amount_check/)
    const zero = await db.operatingCost.create({
      data: { month: at('2027-01-01'), category: 'model_api', amount: '0.00' },
    })
    await db.operatingCost.delete({ where: { id: zero.id } })
  })
})
