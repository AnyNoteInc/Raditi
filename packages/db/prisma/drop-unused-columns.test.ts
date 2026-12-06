// The contract migration of plan 115, 1.5 (docs/plan/115-codebase-reduction.md): fifteen columns no
// code reads or writes and the type ReceiptStatus go; the checks that also guarded live columns
// stay, without the dropped ones; a charge in roubles or an issued receipt stops it. Runs the real
// migrations in disposable schemas.
import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createMigratedSchema, type MigratedSchema } from './migrated-schema.ts'

const databaseUrl = process.env.DATABASE_URL
/** The last migration before the change. */
const before = '20261202090000_ops_views'
const migration = '20261206100000_drop_unused_columns'
const at = new Date('2026-12-05T12:00:00Z')
type Values = Record<string, unknown>

const v7 = () => {
  const id = randomUUID()
  return `${id.slice(0, 14)}7${id.slice(15)}`
}

const dropped: Record<string, string[]> = {
  orders: ['receipt_status'],
  task_turns: ['litellm_key_hash'],
  agent_drivers: ['image'],
  plans: ['tasks_per_day'],
  subscription_accounts: [
    'limits',
    'credits_seen',
    'refresh_started_at',
    'refresh_finished_at',
    'refresh_failures',
    'client_identity',
  ],
  tasks: ['billed_rub'],
  chat_sessions: ['agent_driver_id', 'last_turn_id'],
  llm_calls: ['upstream_response_id'],
  git_connection_repositories: ['pushed_at'],
}

async function insert(schema: MigratedSchema, table: string, values: Values) {
  const columns = Object.keys(values)
  await schema.db.query(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
    Object.values(values),
  )
}

/** A workspace with a plan, a task and an order, as the tree before the change wrote them. */
async function earlier(schema: MigratedSchema, task: Values = {}, order: Values = {}) {
  const ids = { workspace: randomUUID(), plan: randomUUID(), task: v7(), order: randomUUID() }
  await insert(schema, 'workspaces', { id: ids.workspace, name: 'Synthetic', updated_at: at })
  await insert(schema, 'plans', {
    id: ids.plan,
    slug: `synthetic-${ids.plan}`,
    name: 'Synthetic plan',
    kind: 'quota',
    price: '1990.00',
    credits_per_month: 200,
    tasks_per_day: 5,
    updated_at: at,
  })
  await insert(schema, 'tasks', {
    id: ids.task,
    workspace_id: ids.workspace,
    status: 'awaiting_user',
    needs_browser: false,
    updated_at: at,
    ...task,
  })
  await insert(schema, 'orders', {
    id: ids.order,
    workspace_id: ids.workspace,
    kind: 'topup',
    amount: '500.00',
    idempotence_key: randomUUID(),
    updated_at: at,
    ...order,
  })
  return ids
}

const rowOf = async (schema: MigratedSchema, table: string, id: string) =>
  (await schema.db.query(`SELECT * FROM "${table}" WHERE id = $1`, [id])).rows[0] as Values

describe.skipIf(!databaseUrl)('dropping the unused columns: the migration', () => {
  let schema: MigratedSchema
  let ids: Awaited<ReturnType<typeof earlier>>
  const rows: Record<string, Values> = {}

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'drop_unused_columns')
    await schema.migrate(before)
    ids = await earlier(schema)
    rows.plans = await rowOf(schema, 'plans', ids.plan)
    rows.tasks = await rowOf(schema, 'tasks', ids.task)
    rows.orders = await rowOf(schema, 'orders', ids.order)
    await schema.migrate(migration)
  }, 60_000)

  afterAll(async () => {
    await schema?.drop()
  })

  const columns = async (table: string) => {
    const { rows: found } = await schema.db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2`,
      [schema.name, table],
    )
    return found.map(({ column_name }) => column_name)
  }

  const definition = async (name: string) => {
    const { rows: found } = await schema.db.query<{ def: string }>(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = $1 AND c.conname = $2`,
      [schema.name, name],
    )
    return found[0]?.def ?? null
  }

  it('drops the columns and nothing else of the rows', async () => {
    for (const [table, gone] of Object.entries(dropped)) {
      const left = await columns(table)
      expect(left.length).toBeGreaterThan(0)
      for (const column of gone) expect(left, `${table}.${column}`).not.toContain(column)
    }
    for (const [table, id] of [
      ['plans', ids.plan],
      ['tasks', ids.task],
      ['orders', ids.order],
    ] as const) {
      const now = await rowOf(schema, table, id)
      const kept = Object.fromEntries(
        Object.entries(rows[table]!).filter(([column]) => !dropped[table]!.includes(column)),
      )
      expect(now).toEqual(kept)
    }
  })

  it('drops the type ReceiptStatus, the unique index of the key hash and the keys of a chat', async () => {
    const type = await schema.db.query(
      `SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = $1 AND t.typname = 'ReceiptStatus'`,
      [schema.name],
    )
    expect(type.rowCount).toBe(0)
    const indexes = await schema.db.query(
      `SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = 'task_turns_litellm_key_hash_key'`,
      [schema.name],
    )
    expect(indexes.rowCount).toBe(0)
    for (const name of [
      'tasks_billed_check',
      'chat_sessions_agent_driver_id_fkey',
      'chat_sessions_last_turn_id_fkey',
    ])
      expect(await definition(name), name).toBeNull()
  })

  it('keeps the checks of the live columns', async () => {
    expect(await definition('plans_limits_check')).toBe(
      'CHECK ((((credits_per_month IS NULL) OR (credits_per_month > 0)) AND ((pack_credits IS NULL) OR (pack_credits > 0))))',
    )
    expect(await definition('subscription_accounts_json_check')).toBe(
      "CHECK ((jsonb_typeof(limit_windows) = 'array'::text))",
    )
    expect(await definition('subscription_accounts_numbers_check')).toBe(
      'CHECK (((credential_version >= 0) AND (usage_missing_streak >= 0)))',
    )
  })

  it.each([
    ['credits_per_month', 0],
    ['pack_credits', 0],
  ])('refuses a plan with %s = %s', async (column, value) => {
    await expect(
      schema.db.query(`UPDATE plans SET "${column}" = $1 WHERE id = $2`, [value, ids.plan]),
    ).rejects.toThrow(/plans_limits_check/)
  })
})

describe.skipIf(!databaseUrl)('dropping the unused columns: money stops it', () => {
  it.each([
    ['a charge in roubles', { billed_rub: '12.00' }, {}, /billed_rub holds charges/],
    ['an issued receipt', {}, { receipt_status: 'succeeded' }, /receipt_status holds receipts/],
  ])(
    'refuses %s',
    async (_, task, order, message) => {
      const schema = await createMigratedSchema(databaseUrl ?? '', 'drop_unused_money')
      try {
        await schema.migrate(before)
        await earlier(schema, task, order)
        await expect(schema.migrate(migration)).rejects.toThrow(message)
      } finally {
        await schema.drop()
      }
    },
    60_000,
  )
})
