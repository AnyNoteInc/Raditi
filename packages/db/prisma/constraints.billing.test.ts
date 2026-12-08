// What billing asks of the database beyond the checks of the ledger in constraints.test.ts
// (docs/plan/37-billing-plan.md, «Модель данных», «Порядок счетов и правило списания» and «Что
// меняется в базе»; spec §16, §17): one account per unit with the three credit accounts in whole
// numbers, the reserve of an attempt on several accounts, one live subscription per workspace
// with the anchor of its periods, the period and the refund of an order, one unfinished
// subscription order, the terms of a plan. Runs on a private schema with every migration
// applied, so it needs DATABASE_URL and is skipped without it.
import { randomUUID } from 'node:crypto'

import { creditAccountUnits, liveSubscriptionStatuses, subscriptionStatuses } from '@repo/domain'
import { beforeAll, describe, expect, it } from 'vitest'

import { uuidv7 } from '../src/uuidv7.ts'
import {
  FOREIGN_KEY_VIOLATION,
  NOT_NULL_VIOLATION,
  suiteSchema,
  UNIQUE_VIOLATION,
} from './migrated-schema.ts'

const databaseUrl = process.env.DATABASE_URL
const at = new Date('2026-10-04T12:00:00Z')
const start = new Date('2026-09-10T06:30:00Z')
const end = new Date('2026-10-10T06:30:00Z')
/** In the order credits are spent: the tariff, the gift, the pack. */
const creditUnits = Object.values(creditAccountUnits)
type Values = Record<string, unknown>

describe.skipIf(!databaseUrl)('constraints of billing', () => {
  const suite = suiteSchema(databaseUrl, 'constraints_billing')
  const { insert, refuses, query } = suite
  /** Two tariffs and a pack, written once for the subscriptions and the orders below. */
  const ids = { plan: randomUUID(), otherPlan: randomUUID(), pack: randomUUID() }

  async function workspace() {
    const id = randomUUID()
    await insert('workspaces', { id, name: 'Synthetic workspace', updated_at: at })
    return id
  }

  /** A tariff of 30 credits a month for 4900 ₽ unless `values` say otherwise. */
  const planRow = (id: string, values: Values = {}) => ({
    id,
    slug: `test-${id}`,
    name: 'Synthetic plan',
    kind: 'quota',
    price: '4900.00',
    credits_per_month: 30,
    updated_at: at,
    ...values,
  })

  async function account(workspaceId: string, unit: string, values: Values = {}) {
    const id = randomUUID()
    await insert('billing_accounts', {
      id,
      workspace_id: workspaceId,
      unit,
      updated_at: at,
      ...values,
    })
    return id
  }

  /** The three credit accounts of a new workspace, 100 credits on each. */
  async function creditAccounts() {
    const workspaceId = await workspace()
    return {
      tariff: await account(workspaceId, 'credit_tariff', { balance: '100.00' }),
      gift: await account(workspaceId, 'credit_gift', { balance: '100.00' }),
      pack: await account(workspaceId, 'credit_pack', { balance: '100.00' }),
    }
  }

  async function task() {
    const id = uuidv7()
    await insert('tasks', { id, workspace_id: await workspace(), updated_at: at })
    return id
  }

  /** A reserve of 5 for a task of its own unless `values` name the task. */
  const hold = async (accountId: string, unit: string, values: Values = {}) =>
    insert('credit_holds', {
      id: randomUUID(),
      account_id: accountId,
      unit,
      task_id: values.task_id ?? (await task()),
      amount: '5.00',
      expires_at: end,
      ...values,
    })

  const entry = (accountId: string, unit: string, values: Values = {}) =>
    insert('credit_ledger', {
      id: randomUUID(),
      account_id: accountId,
      unit,
      kind: 'grant',
      amount: '10.00',
      balance_after: '10.00',
      idempotency_key: `test:${randomUUID()}`,
      ...values,
    })

  /** An active subscription to the first tariff unless `values` say otherwise. */
  async function subscription(workspaceId: string, values: Values = {}) {
    const id = randomUUID()
    await insert('subscriptions', {
      id,
      workspace_id: workspaceId,
      plan_id: ids.plan,
      current_period_start: start,
      current_period_end: end,
      period_anchor: start,
      updated_at: at,
      ...values,
    })
    return id
  }

  /** A pending subscription order of 4900 ₽ unless `values` say otherwise. */
  async function order(workspaceId: string, values: Values = {}) {
    const id = randomUUID()
    await insert('orders', {
      id,
      workspace_id: workspaceId,
      kind: 'subscription',
      plan_id: ids.plan,
      amount: '4900.00',
      idempotence_key: randomUUID(),
      updated_at: at,
      ...values,
    })
    return id
  }

  function update(table: string, id: string, values: Values) {
    const columns = Object.keys(values)
    return query(
      `UPDATE "${table}" SET ${columns.map((column, index) => `"${column}" = $${index + 2}`).join(', ')}
       WHERE id = $1`,
      [id, ...Object.values(values)],
    )
  }

  /** The named indexes that exist, as the catalogue prints them, without the name of the schema. */
  async function indexes(names: string[]) {
    const { rows } = await query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = ANY($2::text[])`,
      [suite.schema.name, names],
    )
    return Object.fromEntries(
      rows.map((row: Values) => [
        row.indexname,
        String(row.indexdef).replaceAll(`${suite.schema.name}.`, ''),
      ]),
    ) as Record<string, string>
  }

  beforeAll(async () => {
    await insert('plans', planRow(ids.plan))
    await insert('plans', planRow(ids.otherPlan, { price: '12900.00', credits_per_month: 80 }))
    await insert(
      'plans',
      planRow(ids.pack, {
        kind: 'pack',
        price: '1990.00',
        credits_per_month: null,
        pack_credits: 10,
      }),
    )
  })

  // A workspace keeps its credits on three accounts — the tariff, the gift, the pack — next to
  // the wallet in roubles. A reserve and an entry copy the unit of their account.
  describe('credit accounts', () => {
    it('has the wallet and the three credit accounts of the domain as its units', async () => {
      const { rows } = await query(
        `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typnamespace = $1::regnamespace AND t.typname = 'BillingUnit'`,
        [suite.schema.name],
      )
      expect(rows.map((row: Values) => row.enumlabel).sort()).toEqual(
        ['rub', ...creditUnits].sort(),
      )
    })

    it('accepts the three credit accounts and the wallet of one workspace, one account per unit', async () => {
      const workspaceId = await workspace()
      const accounts = [
        ['credit_tariff', '300.00', '45.00'],
        ['credit_gift', '35.00', '35.00'],
        ['credit_pack', '100.00', '2.00'],
        ['rub', '1000.50', '300.25'],
      ] as const
      for (const [unit, balance, held] of accounts)
        await account(workspaceId, unit, { balance, held })
      for (const [unit] of accounts)
        await refuses(
          () => account(workspaceId, unit),
          'billing_accounts_workspace_id_unit_key',
          UNIQUE_VIOLATION,
        )
    })

    it.each(creditUnits)('rejects a fractional balance or hold of %s', async (unit) => {
      const workspaceId = await workspace()
      for (const values of [{ balance: '1.50' }, { balance: '2.00', held: '0.50' }])
        await refuses(
          () => account(workspaceId, unit, values),
          'billing_accounts_credit_whole_check',
        )
      const id = await account(workspaceId, unit, { balance: '2.00' })
      await refuses(
        () => update('billing_accounts', id, { balance: '1.99' }),
        'billing_accounts_credit_whole_check',
      )
    })

    it('reserves and moves purchased credits in whole credits only', async () => {
      const id = await account(await workspace(), 'credit_pack', { balance: '10.00' })
      await hold(id, 'credit_pack', { amount: '1.00' })
      await refuses(
        () => hold(id, 'credit_pack', { amount: '0.50' }),
        'credit_holds_credit_whole_check',
      )
      await entry(id, 'credit_pack')
      for (const values of [{ amount: '0.50' }, { amount: '1.00', balance_after: '10.50' }])
        await refuses(() => entry(id, 'credit_pack', values), 'credit_ledger_credit_whole_check')
    })

    it('rejects a reserve or an entry under the unit of another account', async () => {
      const { tariff, gift, pack } = await creditAccounts()
      const reserve = (accountId: string, unit: string) =>
        refuses(
          () => hold(accountId, unit, { amount: '1.00' }),
          'credit_holds_account_id_unit_fkey',
          FOREIGN_KEY_VIOLATION,
        )
      const move = (accountId: string, unit: string) =>
        refuses(
          () => entry(accountId, unit),
          'credit_ledger_account_id_unit_fkey',
          FOREIGN_KEY_VIOLATION,
        )
      await reserve(tariff, 'credit_pack')
      await move(pack, 'credit_tariff')
      await move(pack, 'credit_gift')
      for (const other of ['credit_tariff', 'credit_pack', 'rub']) {
        await reserve(gift, other)
        await move(gift, other)
      }
    })
  })

  // A reserve of an attempt stands on several accounts, one row on each. The tariff credits of a
  // day are counted over the rows of an account by the moment of placing, its charges by the
  // moment of settling (docs/plan/37-billing-plan.md, «Дневной лимит в кредитах»).
  describe('reserves by account', () => {
    it('accepts the rows of one attempt on the three accounts, one row per account', async () => {
      const { tariff, gift, pack } = await creditAccounts()
      const taskId = await task()
      await hold(tariff, 'credit_tariff', { task_id: taskId })
      await hold(gift, 'credit_gift', { task_id: taskId })
      await hold(pack, 'credit_pack', { task_id: taskId })
      await refuses(
        () => hold(gift, 'credit_gift', { task_id: taskId }),
        'credit_holds_task_id_attempt_account_id_key',
        UNIQUE_VIOLATION,
      )
      // The next attempt of the task has rows of its own on the same accounts.
      await hold(tariff, 'credit_tariff', { task_id: taskId, attempt: 2 })
      await hold(gift, 'credit_gift', { task_id: taskId, attempt: 2 })
      await refuses(
        () => hold(tariff, 'credit_tariff', { task_id: taskId, attempt: 2 }),
        'credit_holds_task_id_attempt_account_id_key',
        UNIQUE_VIOLATION,
      )
    })

    it('requires the moment of placing', async () => {
      const { tariff } = await creditAccounts()
      await expect(hold(tariff, 'credit_tariff', { placed_at: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
        column: 'placed_at',
      })
    })

    // What a row paid is there exactly when the row is captured.
    it('rejects what a row paid on an active reserve of gift credits', async () => {
      const { gift } = await creditAccounts()
      await refuses(
        () => hold(gift, 'credit_gift', { amount: '45.00', charged: '0' }),
        'credit_holds_charged_check',
      )
    })

    it('keys a reserve by attempt and account, and finds the rows of an account by both moments', async () => {
      expect(
        await indexes([
          'credit_holds_task_id_attempt_account_id_key',
          'credit_holds_account_id_placed_at_idx',
          'credit_holds_account_id_settled_at_idx',
        ]),
      ).toEqual({
        credit_holds_task_id_attempt_account_id_key:
          'CREATE UNIQUE INDEX credit_holds_task_id_attempt_account_id_key ON credit_holds USING btree (task_id, attempt, account_id)',
        credit_holds_account_id_placed_at_idx:
          'CREATE INDEX credit_holds_account_id_placed_at_idx ON credit_holds USING btree (account_id, placed_at)',
        credit_holds_account_id_settled_at_idx:
          'CREATE INDEX credit_holds_account_id_settled_at_idx ON credit_holds USING btree (account_id, settled_at)',
      })
    })
  })

  describe('subscriptions', () => {
    describe.each(liveSubscriptionStatuses)(
      'next to a %s subscription of the workspace',
      (first) => {
        it.each(subscriptionStatuses)(
          'a second one in %s is refused exactly when the domain calls it live',
          async (second) => {
            const workspaceId = await workspace()
            await subscription(workspaceId, { status: first })
            const another = () => subscription(workspaceId, { status: second })
            if (liveSubscriptionStatuses.includes(second))
              await refuses(another, 'subscriptions_workspace_live_key', UNIQUE_VIOLATION)
            else await another()
          },
        )
      },
    )

    it('accepts a live subscription after any number of ended ones', async () => {
      const workspaceId = await workspace()
      for (const status of ['cancelled', 'expired', 'cancelled', 'expired'])
        await subscription(workspaceId, { status })
      const live = await subscription(workspaceId, { status: 'active' })
      // The ended one cannot come back while another is live; it can once that one has ended.
      const ended = await subscription(workspaceId, { status: 'expired' })
      await refuses(
        () => update('subscriptions', ended, { status: 'active' }),
        'subscriptions_workspace_live_key',
        UNIQUE_VIOLATION,
      )
      await update('subscriptions', live, { status: 'cancelled' })
      await update('subscriptions', ended, { status: 'active' })
    })

    it('lets a subscription move between the live statuses', async () => {
      const id = await subscription(await workspace(), { status: 'active' })
      await update('subscriptions', id, { status: 'past_due', past_due_since: at })
      await update('subscriptions', id, { status: 'active', past_due_since: null })
    })

    it('gives every workspace its own live subscription', async () => {
      await subscription(await workspace(), { status: 'active' })
      await subscription(await workspace(), { status: 'active' })
    })

    it.each([
      ['ends at its start', start],
      ['ends before its start', new Date(start.getTime() - 1)],
    ])('rejects a period that %s', async (_, periodEnd) => {
      const workspaceId = await workspace()
      await refuses(
        () => subscription(workspaceId, { current_period_end: periodEnd }),
        'subscriptions_period_check',
      )
      // An ended subscription keeps the rule too.
      const id = await subscription(workspaceId, { status: 'expired' })
      await refuses(
        () => update('subscriptions', id, { current_period_start: end }),
        'subscriptions_period_check',
      )
    })

    it('requires the anchor of the periods', async () => {
      await expect(subscription(await workspace(), { period_anchor: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
        column: 'period_anchor',
      })
    })

    it('schedules a plan that exists and keeps it from deletion', async () => {
      const workspaceId = await workspace()
      await refuses(
        () => subscription(workspaceId, { next_plan_id: randomUUID() }),
        'subscriptions_next_plan_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
      const scheduled = randomUUID()
      await insert('plans', planRow(scheduled))
      const id = await subscription(workspaceId, { next_plan_id: scheduled })
      await refuses(
        () => query('DELETE FROM plans WHERE id = $1', [scheduled]),
        'subscriptions_next_plan_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
      // The change is cancelled: nothing holds the plan any more.
      await update('subscriptions', id, { next_plan_id: null })
      await query('DELETE FROM plans WHERE id = $1', [scheduled])
    })

    it('stores how the saved payment method is shown and the one being bound', async () => {
      const id = await subscription(await workspace(), {
        payment_method_id: 'pm-synthetic',
        payment_method_type: 'bank_card',
        payment_method_card_type: 'Mir',
        payment_method_last4: '4444',
        pending_payment_method_id: 'pm-synthetic-next',
        renewal_notice_period_end: end,
      })
      const { rows } = await query(
        `SELECT payment_method_type, payment_method_card_type, payment_method_last4,
           pending_payment_method_id, renewal_notice_period_end, past_due_since, next_plan_id
         FROM subscriptions WHERE id = $1`,
        [id],
      )
      expect(rows).toEqual([
        {
          payment_method_type: 'bank_card',
          payment_method_card_type: 'Mir',
          payment_method_last4: '4444',
          pending_payment_method_id: 'pm-synthetic-next',
          renewal_notice_period_end: end,
          past_due_since: null,
          next_plan_id: null,
        },
      ])
    })

    it('writes the two partial unique indexes over the statuses the domain calls live', async () => {
      const status = (value: string) => `'${value}'::"SubscriptionStatus"`
      expect(
        await indexes([
          'subscriptions_workspace_live_key',
          'orders_workspace_pending_subscription_key',
        ]),
      ).toEqual({
        subscriptions_workspace_live_key:
          `CREATE UNIQUE INDEX subscriptions_workspace_live_key ` +
          `ON subscriptions USING btree (workspace_id) ` +
          `WHERE (status = ANY (ARRAY[${liveSubscriptionStatuses.map(status).join(', ')}]))`,
        orders_workspace_pending_subscription_key:
          `CREATE UNIQUE INDEX orders_workspace_pending_subscription_key ` +
          `ON orders USING btree (workspace_id) ` +
          `WHERE ((kind = 'subscription'::"OrderKind") AND (status = 'pending'::"OrderStatus"))`,
      })
    })
  })

  describe('orders', () => {
    it('accepts the paid period of a subscription order and a pack order without one', async () => {
      const workspaceId = await workspace()
      await order(workspaceId, { period_start: start, period_end: end })
      await order(workspaceId, { kind: 'pack', plan_id: ids.pack, amount: '1990.00' })
    })

    it.each([
      ['a start without an end', { period_start: start }],
      ['an end without a start', { period_end: end }],
      ['an end at the start', { period_start: start, period_end: start }],
      ['an end before the start', { period_start: end, period_end: start }],
    ])('rejects a period with %s', async (_, period) => {
      const workspaceId = await workspace()
      await refuses(() => order(workspaceId, period), 'orders_period_check')
    })

    it.each(['0.01', '4899.99', '4900.00'])(
      'accepts a refund of %s ₽ of 4900 ₽',
      async (refund) => {
        await order(await workspace(), {
          status: 'refunded',
          refunded_amount: refund,
          refunded_at: at,
          yookassa_refund_id: `refund-${randomUUID()}`,
        })
      },
    )

    it.each(['4900.01', '0.00', '-1.00'])('rejects a refund of %s ₽ of 4900 ₽', async (refund) => {
      const workspaceId = await workspace()
      await refuses(
        () => order(workspaceId, { status: 'refunded', refunded_amount: refund }),
        'orders_refunded_amount_check',
      )
    })

    it('records a ЮKassa refund on one order only', async () => {
      const workspaceId = await workspace()
      const refund = `refund-${randomUUID()}`
      await order(workspaceId, { status: 'paid', yookassa_refund_id: refund })
      await refuses(
        () => order(workspaceId, { status: 'paid', yookassa_refund_id: refund }),
        'orders_yookassa_refund_id_key',
        UNIQUE_VIOLATION,
      )
      // Orders without a refund do not collide.
      await order(workspaceId, { status: 'paid' })
      await order(workspaceId, { status: 'paid' })
    })

    it('refuses a second pending subscription order of the workspace', async () => {
      const workspaceId = await workspace()
      const pending = await order(workspaceId)
      const second = () => order(workspaceId, { plan_id: ids.otherPlan })
      await refuses(second, 'orders_workspace_pending_subscription_key', UNIQUE_VIOLATION)
      // Finished subscription orders and unfinished orders of another kind stand next to it.
      for (const status of ['paid', 'failed', 'refunded', 'cancelled'])
        await order(workspaceId, { status })
      await order(workspaceId, { kind: 'pack', plan_id: ids.pack })
      await order(workspaceId, { kind: 'pack', plan_id: ids.pack })
      await order(workspaceId, { kind: 'topup', plan_id: null })
      // Another workspace has its own unfinished order.
      await order(await workspace())
      // Once the first one is finished, the next checkout may start, and it cannot be reopened.
      await update('orders', pending, { status: 'failed', failure_reason: 'card_expired' })
      await second()
      await refuses(
        () => update('orders', pending, { status: 'pending' }),
        'orders_workspace_pending_subscription_key',
        UNIQUE_VIOLATION,
      )
    })
  })

  // The terms a customer buys: a pack says how many credits it holds, and a count of credits
  // that is given is above zero.
  describe('plans', () => {
    it('rejects a pack without its credits', async () => {
      await refuses(
        () => insert('plans', planRow(randomUUID(), { kind: 'pack', pack_credits: null })),
        'plans_kind_fields_check',
      )
    })

    it.each(['credits_per_month', 'pack_credits'])(
      'rejects a plan with %s of zero',
      async (column) => {
        await refuses(
          () => insert('plans', planRow(randomUUID(), { [column]: 0 })),
          'plans_limits_check',
        )
      },
    )

    it('keeps one plan per slug', async () => {
      const { slug } = planRow(ids.plan)
      await refuses(
        () => insert('plans', planRow(randomUUID(), { slug })),
        'plans_slug_key',
        UNIQUE_VIOLATION,
      )
    })
  })
})
