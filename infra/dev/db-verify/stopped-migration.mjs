// The way out of a stopped migration, with the real Prisma CLI: a migration that refuses the rows
// it finds (RAISE in a check before its BEGIN) changes nothing, Prisma records it as
// failed and applies nothing more until the operator removes the cause and runs
// `prisma migrate resolve --rolled-back <migration>`; the next deploy applies it. The steps are
// the operator's in infra/app/README.md, «Выход из остановленной миграции».
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/** The migration the stage stops: it refuses a charge in roubles and an issued receipt. */
export const STOPPING_MIGRATION = '20261206100000_drop_unused_columns'

const at = new Date('2026-12-05T12:00:00Z')
// tasks.id is a UUID of version 7 (tasks_id_check).
const v7 = () => {
  const id = randomUUID()
  return `${id.slice(0, 14)}7${id.slice(15)}`
}

/**
 * `client` is connected to a database migrated up to the migration before STOPPING_MIGRATION;
 * `deploy()` is `prisma migrate deploy` with every migration and resolves with the exit code and
 * the output, `resolve()` is `prisma migrate resolve --rolled-back STOPPING_MIGRATION`. Leaves
 * the database with every migration applied and without the rows it wrote.
 */
export async function verifyStoppedMigration({ client, deploy, resolve, passed }) {
  const id = { workspace: randomUUID(), plan: randomUUID(), task: v7(), order: randomUUID() }
  const insert = (table, values) =>
    client.query(
      `INSERT INTO "${table}" (${Object.keys(values)
        .map((column) => `"${column}"`)
        .join(', ')}) VALUES (${Object.keys(values)
        .map((_, index) => `$${index + 1}`)
        .join(', ')})`,
      Object.values(values),
    )
  // Money as the tree before the migration wrote it: a task charged in roubles, an issued receipt.
  await insert('workspaces', { id: id.workspace, name: 'Stopped migration', updated_at: at })
  await insert('plans', {
    id: id.plan,
    slug: `stopped-migration-${id.plan.slice(0, 8)}`,
    name: 'Stopped migration',
    kind: 'quota',
    price: '1990.00',
    credits_per_month: 200,
    tasks_per_day: 5,
    updated_at: at,
  })
  await insert('tasks', {
    id: id.task,
    workspace_id: id.workspace,
    status: 'done',
    needs_browser: false,
    billed_rub: '12.50',
    updated_at: at,
  })
  await insert('orders', {
    id: id.order,
    workspace_id: id.workspace,
    kind: 'topup',
    amount: '500.00',
    idempotence_key: randomUUID(),
    receipt_status: 'succeeded',
    updated_at: at,
  })

  /** The columns the migration drops that are still there, and the rows of money. */
  const state = async () => ({
    columns: (
      await client.query(
        `SELECT table_name || '.' || column_name AS name FROM information_schema.columns
          WHERE table_schema = 'public'
            AND (table_name, column_name) IN (('tasks', 'billed_rub'), ('orders', 'receipt_status'))
          ORDER BY 1`,
      )
    ).rows.map((row) => row.name),
    task: (await client.query('SELECT id, status::text FROM tasks WHERE id = $1', [id.task])).rows,
    order: (await client.query('SELECT id, amount::text FROM orders WHERE id = $1', [id.order]))
      .rows,
  })
  const history = async () =>
    (
      await client.query(
        `SELECT finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack",
                coalesce(logs, '') AS logs
           FROM _prisma_migrations WHERE migration_name = $1 ORDER BY started_at`,
        [STOPPING_MIGRATION],
      )
    ).rows

  /** The deploy stops with `message`, changes nothing and blocks every later deploy. */
  const stopped = async (message, attempts) => {
    const before = await state()
    assert.deepEqual(before.columns, ['orders.receipt_status', 'tasks.billed_rub'])
    const refused = await deploy()
    assert.notEqual(refused.code, 0, 'The migration must stop')
    // The operator reads the output of Prisma and nothing else: the error of the migration, by
    // the code of RAISE, and its name.
    assert.match(refused.output, /Database error code: P0001/)
    assert.match(refused.output, message)
    assert.match(refused.output, new RegExp(STOPPING_MIGRATION))
    // And what to do next, in the message itself.
    assert.match(
      refused.output,
      new RegExp(
        `run "prisma migrate resolve --rolled-back ${STOPPING_MIGRATION}" and deploy again`,
      ),
    )
    assert.deepEqual(await state(), before, 'A stopped migration must change nothing')
    const recorded = await history()
    assert.equal(recorded.length, attempts)
    assert.deepEqual(
      recorded.map(({ finished, rolledBack }) => ({ finished, rolledBack })).at(-1),
      { finished: false, rolledBack: false },
    )
    assert.match(recorded.at(-1).logs, message)
    // Until the operator resolves the failure Prisma applies nothing.
    const blocked = await deploy()
    assert.notEqual(blocked.code, 0)
    assert.match(blocked.output, /P3009/)
    assert.match(blocked.output, new RegExp(STOPPING_MIGRATION))
    assert.deepEqual(await state(), before)
  }

  await stopped(/tasks\.billed_rub holds charges: archive them before dropping the column/, 1)
  passed('a stopped migration: prisma migrate deploy stops on a charge in roubles, changes nothing')
  // The operator archives the charges (here: they are dropped from the row), then resolves.
  await client.query('UPDATE tasks SET billed_rub = NULL WHERE id = $1', [id.task])
  await resolve()
  await stopped(/orders\.receipt_status holds receipts: archive them before dropping the column/, 2)
  passed('a stopped migration: after resolve --rolled-back it stops again, on an issued receipt')
  await client.query(`UPDATE orders SET receipt_status = 'pending' WHERE id = $1`, [id.order])
  await resolve()
  const applied = await deploy()
  assert.equal(applied.code, 0, applied.output)
  const after = await state()
  assert.deepEqual(after.columns, [])
  assert.deepEqual(after.task, [{ id: id.task, status: 'done' }])
  assert.deepEqual(after.order, [{ id: id.order, amount: '500.00' }])
  assert.deepEqual(
    (await history()).map(({ finished, rolledBack }) => ({ finished, rolledBack })),
    [
      { finished: false, rolledBack: true },
      { finished: false, rolledBack: true },
      { finished: true, rolledBack: false },
    ],
  )
  passed(
    'a stopped migration: once the cause is gone and it is resolved, the next deploy applies it',
  )

  // The later stages and the suites expect no row in public.
  await client.query('DELETE FROM orders WHERE id = $1', [id.order])
  await client.query('DELETE FROM tasks WHERE id = $1', [id.task])
  await client.query('DELETE FROM plans WHERE id = $1', [id.plan])
  await client.query('DELETE FROM workspaces WHERE id = $1', [id.workspace])
}
