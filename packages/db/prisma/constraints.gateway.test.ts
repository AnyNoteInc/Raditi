// Constraints of the model gateway (spec §9, §16): the pool of subscription accounts, the keys
// of a turn and the binding of a task to an account, the reservation of a call, the usage facts
// with the rows they retain, the records of cross-border clearance, the output reserve of a
// model, and the windows of 5 hours and of the week (docs/plan/71-usage-limits.md, §2.2).
// Needs a PostgreSQL: runs when DATABASE_URL is set, in a schema of its own.
import { randomBytes, randomUUID } from 'node:crypto'

import { modelClasses } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { lockUsageWindows, openUsageWindows, workspaceUsageTerms } from '../src/usage-windows.ts'
import { uuidv7 } from '../src/uuidv7.ts'
import {
  FOREIGN_KEY_VIOLATION,
  NOT_NULL_VIOLATION,
  schemaClient,
  suiteSchema,
  UNIQUE_VIOLATION,
} from './migrated-schema.ts'

const databaseUrl = process.env.DATABASE_URL
const INVALID_TEXT_REPRESENTATION = '22P02'
const at = new Date('2026-09-30T12:00:00Z')
const expires = new Date('2026-09-30T12:10:00Z')
const validUntil = new Date('2026-09-30T12:15:00Z')
type Values = Record<string, unknown>

describe.skipIf(!databaseUrl)('constraints of the model gateway', () => {
  const suite = suiteSchema(databaseUrl, 'constraints_gateway')
  const { insert, refuses, query } = suite

  // The catalogue, the account, the task and the key that the rows of the suite hang on.
  const ids = {
    driver: `test-${randomUUID().slice(0, 8)}`,
    provider: randomUUID(),
    model: randomUUID(),
    price: randomUUID(),
    account: randomUUID(),
    task: uuidv7(),
    key: randomUUID(),
  }

  const workspace = (values: Values = {}) =>
    insert('workspaces', { id: randomUUID(), name: 'Synthetic', updated_at: at, ...values })

  const task = async (values: Values = {}) =>
    insert('tasks', {
      id: uuidv7(),
      workspace_id: (await workspace()).id,
      updated_at: at,
      ...values,
    })

  const provider = (values: Values = {}) => {
    const id = randomUUID()
    return insert('llm_providers', {
      id,
      slug: id,
      name: 'Synthetic subscription',
      kind: 'subscription',
      updated_at: at,
      ...values,
    })
  }

  const model = (values: Values = {}) => {
    const id = randomUUID()
    return insert('llm_models', {
      id,
      provider_id: ids.provider,
      slug: id,
      name: 'Synthetic model',
      model_class: 'light',
      updated_at: at,
      ...values,
    })
  }

  const price = (values: Values) =>
    insert('llm_model_prices', {
      id: randomUUID(),
      effective_from: at,
      input_per_1m: '123.456789',
      output_per_1m: '456.789012',
      vat_rate: '0.2200',
      source_url: 'https://prices.invalid/synthetic',
      ...values,
    })

  /** An account of the pool with a credential, a label and no provider account of its own. */
  const account = async (values: Values = {}) => {
    const credential = await insert('credential_refs', {
      id: randomUUID(),
      kind: 'subscription',
      vault_path: `subs/synthetic/${randomUUID()}`,
      updated_at: at,
    })
    return insert('subscription_accounts', {
      id: randomUUID(),
      provider_id: ids.provider,
      driver_id: ids.driver,
      label: `Synthetic ${randomUUID()}`,
      credential_ref_id: credential.id,
      plan: 'synthetic',
      max_concurrent_turns: 1,
      max_concurrent_requests: 2,
      updated_at: at,
      ...values,
    })
  }

  const setStatus = (id: unknown, status: 'active' | 'banned' | 'retired') =>
    query('UPDATE subscription_accounts SET status = $2 WHERE id = $1', [id, status])

  /** The key of the first turn of a task of its own, unless `values` names the task. */
  const key = async (values: Values = {}) =>
    insert('llm_keys', {
      id: randomUUID(),
      key_hash: randomBytes(32).toString('hex'),
      task_id: values.task_id ?? (await task()).id,
      task_attempt: 1,
      session_id: 'synthetic-session',
      turn_no: 1,
      first_epoch: 1,
      driver_id: ids.driver,
      model_id: ids.model,
      subscription_account_id: ids.account,
      budget_rub: '135.0000000000',
      issued_at: at,
      expires_at: expires,
      valid_until: validUntil,
      ...values,
    })

  const binding = (values: Values) =>
    insert('task_account_bindings', {
      driver_id: ids.driver,
      subscription_account_id: ids.account,
      ...values,
    })

  const call = (values: Values = {}) =>
    insert('llm_calls', {
      id: randomUUID(),
      key_id: ids.key,
      subscription_account_id: ids.account,
      model_id: ids.model,
      route: '/synthetic/responses',
      reserved_rub: '10.1234567890',
      request_bytes: 100,
      started_at: at,
      ...values,
    })

  /** The usage fact of `of`, or of a call of its own: written before the turn has a row. */
  const usage = async (values: Values = {}, of?: Values) => {
    const reserved = of ?? (await call())
    return insert('token_usage', {
      id: randomUUID(),
      gateway_call_id: reserved.id,
      key_id: reserved.key_id,
      subscription_account_id: reserved.subscription_account_id,
      task_id: ids.task,
      task_attempt: 1,
      driver_id: ids.driver,
      model_id: ids.model,
      price_id: ids.price,
      input_uncached_tokens: 100,
      output_tokens: 20,
      cost_rub: '0.0214814591',
      occurred_at: at,
      ...values,
    })
  }

  const clearance = (values: Values = {}) =>
    insert('cross_border_clearances', {
      id: randomUUID(),
      provider_id: ids.provider,
      countries: 'US,KZ',
      notice22_ref: 'synthetic-22',
      notice22_date: '2026-09-01',
      recipients_assessed_on: '2026-09-02',
      notice12_ref: 'synthetic-12',
      notice12_received_on: '2026-09-03',
      transfer_allowed_from: '2026-09-30',
      documents: 'synthetic-documents-v1',
      recorded_by: 'synthetic-operator',
      ...values,
    })

  beforeAll(async () => {
    await insert('agent_drivers', { id: ids.driver, capabilities: {}, updated_at: at })
    await provider({ id: ids.provider })
    await model({ id: ids.model })
    await price({ id: ids.price, model_id: ids.model })
    await account({ id: ids.account })
    await task({ id: ids.task })
    await key({ id: ids.key, task_id: ids.task })
  })

  // The profile classes of spec §9; the enum keeps the unused `service` after them.
  it('keeps the service class in the enum after the classes of the domain', async () => {
    expect((await query(`SELECT enum_range(NULL::"ModelClass")::text[] AS classes`)).rows).toEqual([
      { classes: [...modelClasses, 'service'] },
    ])
  })

  // A synthetic workspace is explicit: real data requires a clearance of the provider.
  it('marks a workspace client unless synthetic is explicit', async () => {
    expect(await workspace()).toMatchObject({ data_class: 'client' })
    expect(await workspace({ data_class: 'synthetic' })).toMatchObject({ data_class: 'synthetic' })
  })

  describe('subscription accounts', () => {
    it('starts active and healthy, switched off, with no windows and zero counters', async () => {
      expect(await account()).toMatchObject({
        status: 'active',
        health: 'ok',
        enabled: false,
        limit_windows: [],
        credential_version: 0,
        usage_missing_streak: 0,
        headroom_pct: null,
      })
    })

    it('requires a shell for every account', async () => {
      await expect(account({ driver_id: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
        column: 'driver_id',
      })
    })

    it.each([
      { max_concurrent_turns: 1, max_concurrent_requests: 1 },
      { max_concurrent_turns: 8, max_concurrent_requests: 16 },
    ])('accepts the inclusive concurrency boundaries %j', async (values) => {
      expect(await account(values)).toMatchObject(values)
    })

    it.each([
      { max_concurrent_turns: 0 },
      { max_concurrent_turns: 9 },
      { max_concurrent_requests: 0 },
      { max_concurrent_requests: 17 },
    ])('rejects the unsupported concurrency %j', async (values) => {
      await refuses(() => account(values), 'subscription_accounts_concurrency_check')
    })

    it.each([null, '0.00', '100.00'])('accepts the headroom %s', async (headroom) => {
      expect(await account({ headroom_pct: headroom })).toMatchObject({ headroom_pct: headroom })
    })

    it.each(['-0.01', '100.01'])('rejects the headroom %s', async (headroom) => {
      await refuses(
        () => account({ headroom_pct: headroom }),
        'subscription_accounts_headroom_check',
      )
    })

    it.each(['{}', 'null'])('rejects the windows %s, which are not an array', async (windows) => {
      await refuses(() => account({ limit_windows: windows }), 'subscription_accounts_json_check')
    })

    it.each(['credential_version', 'usage_missing_streak'])(
      'rejects a negative %s',
      async (column) => {
        await refuses(() => account({ [column]: -1 }), 'subscription_accounts_numbers_check')
      },
    )

    it('lets an account retire only switched off', async () => {
      const retired = { status: 'retired', enabled: false }
      expect(await account(retired)).toMatchObject(retired)
      await refuses(
        () => account({ status: 'retired', enabled: true }),
        'subscription_accounts_retired_check',
      )
    })

    // A retired account keeps its row for the history that references it, but does not reserve
    // its label or its provider account for ever: the same subscription returns to the pool as
    // a new row.
    it.each([
      ['label', 'subscription_accounts_label_key'],
      ['external_account_id', 'subscription_accounts_external_key'],
    ] as const)(
      'reserves the %s of an account until the account is retired',
      async (column, index) => {
        const identity = {
          label: `Synthetic ${randomUUID()}`,
          external_account_id: `synthetic-${randomUUID()}`,
        }
        const twin = { [column]: identity[column] }
        const first = await account(identity)
        await refuses(() => account(twin), index, UNIQUE_VIOLATION)
        // Out of the pool, yet only retirement releases the identity.
        await setStatus(first.id, 'banned')
        await refuses(() => account(twin), index, UNIQUE_VIOLATION)
        await setStatus(first.id, 'retired')
        // The history may hold any number of retired rows of one subscription.
        const successor = await account(identity)
        await setStatus(successor.id, 'retired')
        await account(twin)
        // A retired account does not come back beside its successor.
        await refuses(() => setStatus(first.id, 'active'), index, UNIQUE_VIOLATION)
      },
    )

    it('scopes the provider account to its provider and leaves accounts without one alone', async () => {
      const external = `synthetic-${randomUUID()}`
      await account({ external_account_id: external })
      await account({ provider_id: (await provider()).id, external_account_id: external })
      await account({ external_account_id: null })
      await account({ external_account_id: null })
    })
  })

  describe('turn keys and bindings', () => {
    // A key holds what the customer can pay (spec §20, «Только кредиты», КР6): any positive
    // budget, with ten fractional digits.
    it.each(['0.0100000000', '750.0000000000', '750.0000000001'])(
      'accepts the positive budget %s',
      async (budget) => {
        expect(await key({ budget_rub: budget })).toMatchObject({ budget_rub: budget })
      },
    )

    it.each(['0', '-0.0000000001'])('rejects the budget %s', async (budget) => {
      await refuses(() => key({ budget_rub: budget }), 'llm_keys_budget_check')
    })

    it.each(['', 'A'.repeat(64), 'g'.repeat(64), 'a'.repeat(63)])(
      'rejects the key hash %s, which is not 64 lowercase hex digits',
      async (hash) => {
        await refuses(() => key({ key_hash: hash }), 'llm_keys_hash_check')
      },
    )

    it.each(['task_attempt', 'turn_no', 'first_epoch'])('rejects a zero %s', async (column) => {
      await refuses(() => key({ [column]: 0 }), 'llm_keys_attempt_check')
    })

    it.each([
      { expires_at: at },
      { expires_at: new Date('2026-09-30T11:59:59Z') },
      { valid_until: new Date('2026-09-30T12:09:59Z') },
    ])('rejects the expiry ordering %j', async (values) => {
      await refuses(() => key(values), 'llm_keys_expiry_check')
    })

    it('lets a key stay valid no longer than it lives', async () => {
      expect(await key({ valid_until: expires })).toMatchObject({ valid_until: expires })
    })

    it.each([
      [{ revoked_at: expires }, 'llm_keys_revoked_check'],
      [{ usage_closed_at: expires }, 'llm_keys_usage_closed_check'],
      [{ last_refusal: 'budget_exhausted' }, 'llm_keys_refusal_check'],
      [{ last_refusal_at: expires }, 'llm_keys_refusal_check'],
    ] as const)('rejects the incomplete state %j of a key', async (values, constraint) => {
      await refuses(() => key(values), constraint)
    })

    it('records a refusal, revokes and closes the accounting in that order', async () => {
      const { id } = await key()
      const set = async (values: Values) => {
        const columns = Object.keys(values)
        const { rows } = await query(
          `UPDATE llm_keys SET ${columns.map((column, index) => `"${column}" = $${index + 2}`).join(', ')}
           WHERE id = $1 RETURNING *`,
          [id, ...Object.values(values)],
        )
        return rows[0] as Values
      }
      await set({ last_refusal: 'budget_exhausted', last_refusal_at: expires })
      await set({ revoke_requested_at: expires })
      await set({ revoked_at: expires })
      expect(await set({ usage_closed_at: validUntil })).toMatchObject({
        last_refusal: 'budget_exhausted',
        revoke_requested_at: expires,
        revoked_at: expires,
        usage_closed_at: validUntil,
      })
    })

    it('gives a turn of an epoch one key and a hash one key, and a new epoch a new key', async () => {
      const first = await key()
      const turn = { task_id: first.task_id }
      // Another hash does not make a second key of the same turn and epoch.
      await refuses(() => key(turn), 'llm_keys_task_id_turn_no_first_epoch_key', UNIQUE_VIOLATION)
      await refuses(
        () => key({ ...turn, first_epoch: 2, key_hash: first.key_hash }),
        'llm_keys_key_hash_key',
        UNIQUE_VIOLATION,
      )
      expect(await key({ ...turn, first_epoch: 2 })).toMatchObject({ ...turn, first_epoch: 2 })
    })

    it('starts a binding at zero rebinds and binds a task once', async () => {
      const bound = { task_id: (await task()).id }
      expect(await binding(bound)).toMatchObject({ rebinds: 0 })
      await refuses(() => binding(bound), 'task_account_bindings_pkey', UNIQUE_VIOLATION)
    })

    it('rejects a negative count of rebinds', async () => {
      const task_id = (await task()).id
      await refuses(() => binding({ task_id, rebinds: -1 }), 'task_account_bindings_rebinds_check')
    })
  })

  describe('call reservations', () => {
    const terminal = ['completed', 'failed', 'aborted', 'lost']

    it('starts open, without a finish time or response bytes', async () => {
      expect(await call()).toMatchObject({ state: 'open', finished_at: null, response_bytes: '0' })
    })

    it.each(terminal)('requires a finish time of a %s call', async (state) => {
      await refuses(() => call({ state }), 'llm_calls_finished_check')
    })

    it.each(terminal)('accepts a %s call with a finish time', async (state) => {
      expect(await call({ state, finished_at: expires })).toMatchObject({
        state,
        finished_at: expires,
      })
    })

    it('rejects an open call with a finish time', async () => {
      await refuses(() => call({ finished_at: expires }), 'llm_calls_finished_check')
    })

    it.each([
      [{ reserved_rub: '-0.0000000001' }, 'llm_calls_reserved_check'],
      [{ request_bytes: -1 }, 'llm_calls_request_bytes_check'],
      [{ response_bytes: '-1' }, 'llm_calls_response_bytes_check'],
    ] as const)('rejects the negative accounting %j', async (values, constraint) => {
      await refuses(() => call(values), constraint)
    })

    it('keeps ten fractional digits of the reserve and a response beyond 32 bits', async () => {
      expect(await call({ response_bytes: '4294967296' })).toMatchObject({
        reserved_rub: '10.1234567890',
        response_bytes: '4294967296',
      })
    })

    it('requires a UUID as the identifier of a call', async () => {
      await expect(call({ id: 'not-a-uuid' })).rejects.toMatchObject({
        code: INVALID_TEXT_REPRESENTATION,
      })
    })
  })

  describe('usage facts', () => {
    it('takes a fact before the turn has a row, measured and billable unless said otherwise', async () => {
      const reserved = await call()
      expect(await usage({}, reserved)).toMatchObject({
        turn_id: null,
        gateway_call_id: reserved.id,
        estimated: false,
        estimate_reason: null,
        billable: true,
        cost_rub: '0.0214814591',
        plan_credits: null,
      })
    })

    it('stores one fact for a call', async () => {
      const reserved = await call()
      await usage({}, reserved)
      await refuses(() => usage({}, reserved), 'token_usage_gateway_call_id_key', UNIQUE_VIOLATION)
    })

    it('requires a UUID as the identifier of the call', async () => {
      await expect(usage({ gateway_call_id: 'legacy-not-a-uuid' })).rejects.toMatchObject({
        code: INVALID_TEXT_REPRESENTATION,
      })
    })

    // The uncached input tokens are refused in constraints.test.ts.
    it.each(['cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens'])(
      'rejects negative %s',
      async (column) => {
        await refuses(() => usage({ [column]: -1 }), 'token_usage_tokens_check')
      },
    )

    it('rejects negative output tokens', async () => {
      // They break the count CHECK and reasoning <= output alike; PostgreSQL names the CHECK
      // that comes first by name.
      await refuses(() => usage({ output_tokens: -1 }), 'token_usage_reasoning_check')
    })

    it('rejects a negative cost without rounding it to zero', async () => {
      await refuses(() => usage({ cost_rub: '-0.0000000001' }), 'token_usage_cost_check')
    })

    it('rejects more reasoning tokens than output tokens', async () => {
      await refuses(() => usage({ reasoning_tokens: 21 }), 'token_usage_reasoning_check')
    })

    it('accepts a fact that costs nothing and an output that is all reasoning', async () => {
      expect(await usage({ reasoning_tokens: 20, cost_rub: '0' })).toMatchObject({
        output_tokens: 20,
        reasoning_tokens: 20,
        cost_rub: '0.0000000000',
      })
    })

    it('rejects a zero task attempt', async () => {
      await refuses(() => usage({ task_attempt: 0 }), 'token_usage_attempt_check')
    })

    // What a call took of the plan (docs/plan/71-usage-limits.md): nothing or more.
    it('keeps the plan credits of a call not negative', async () => {
      expect(await usage({ plan_credits: '0' })).toMatchObject({ plan_credits: '0.0000' })
      await refuses(() => usage({ plan_credits: '-0.0001' }), 'token_usage_plan_credits_check')
    })

    // An estimate names why the provider's usage is missing; the platform pays for what it
    // aborted or lost itself.
    it.each([
      ['aborted_client', true],
      ['aborted_platform', false],
      ['lost', false],
      ['no_usage', true],
      ['invalid_usage', true],
    ] as const)('accepts an estimate for %s with billable=%s', async (reason, billable) => {
      const estimate = { estimated: true, estimate_reason: reason, billable }
      expect(await usage(estimate)).toMatchObject(estimate)
    })

    it.each([
      { estimated: true },
      { estimated: false, estimate_reason: 'no_usage' },
      { estimated: true, estimate_reason: 'invented' },
      { billable: false },
      { estimated: true, estimate_reason: 'aborted_platform', billable: true },
      { estimated: true, estimate_reason: 'lost', billable: true },
      { estimated: true, estimate_reason: 'aborted_client', billable: false },
      { estimated: true, estimate_reason: 'no_usage', billable: false },
      { estimated: true, estimate_reason: 'invalid_usage', billable: false },
    ])('rejects the contradictory estimate and billing %j', async (values) => {
      await refuses(() => usage(values), 'token_usage_estimate_check')
    })
  })

  // A usage fact is evidence of a charge: the call, the key, the account and the price it names
  // stay while it does, and so does whatever a key or a binding still points at.
  describe('retained relations', () => {
    it.each([
      ['gateway_call_id', 'token_usage_gateway_call_id_fkey'],
      ['key_id', 'token_usage_key_id_fkey'],
      ['subscription_account_id', 'token_usage_account_fkey'],
    ])('rejects a usage fact whose %s names no row', async (column, constraint) => {
      await refuses(() => usage({ [column]: randomUUID() }), constraint, FOREIGN_KEY_VIOLATION)
    })

    it('rejects a usage fact priced by the price of another model', async () => {
      const other = await price({ model_id: (await model()).id })
      await refuses(
        () => usage({ price_id: other.id }),
        'token_usage_price_id_model_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })

    it('retains a completed call that a usage fact names', async () => {
      const completed = await call({ state: 'completed', finished_at: expires })
      await usage({}, completed)
      await refuses(
        () => query('DELETE FROM llm_calls WHERE id = $1', [completed.id]),
        'token_usage_gateway_call_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })

    it('retains the price a usage fact names and keeps it on its model', async () => {
      await usage()
      await refuses(
        () => query('DELETE FROM llm_model_prices WHERE id = $1', [ids.price]),
        'token_usage_price_id_model_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
      // Moving the price to another model does not carry the fact along.
      const other = await model()
      await refuses(
        () =>
          query('UPDATE llm_model_prices SET model_id = $2 WHERE id = $1', [ids.price, other.id]),
        'token_usage_price_id_model_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })

    it('retains a turn key while a call names it', async () => {
      const named = await key()
      await call({ key_id: named.id })
      await refuses(
        () => query('DELETE FROM llm_keys WHERE id = $1', [named.id]),
        'llm_calls_key_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })

    it('retains an account bound to a task when no key or call of it remains', async () => {
      const own = { subscription_account_id: (await account()).id }
      const issued = await key(own)
      const reserved = await call({ ...own, key_id: issued.id })
      await binding({ ...own, task_id: issued.task_id })
      await query('DELETE FROM llm_calls WHERE id = $1', [reserved.id])
      await query('DELETE FROM llm_keys WHERE id = $1', [issued.id])
      await refuses(
        () =>
          query('DELETE FROM subscription_accounts WHERE id = $1', [own.subscription_account_id]),
        'task_account_bindings_subscription_account_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })
  })

  describe('cross-border clearance records', () => {
    it('accepts a record whose dates are in order, in force until it is revoked', async () => {
      expect(await clearance()).toMatchObject({ countries: 'US,KZ', revoked_at: null })
    })

    it.each(['', 'us', 'USA', 'US,', 'US, KZ'])(
      'rejects the malformed list of countries «%s»',
      async (countries) => {
        await refuses(() => clearance({ countries }), 'cross_border_clearances_countries_check')
      },
    )

    it.each([
      { recipients_assessed_on: '2026-09-04' },
      { notice22_date: '2026-09-04' },
      { transfer_allowed_from: '2026-09-02' },
    ])('rejects the impossible order of dates %j', async (values) => {
      await refuses(() => clearance(values), 'cross_border_clearances_dates_check')
    })

    it('requires a provider that exists', async () => {
      await refuses(
        () => clearance({ provider_id: randomUUID() }),
        'cross_border_clearances_provider_id_fkey',
        FOREIGN_KEY_VIOLATION,
      )
    })
  })

  // What the gateway holds for the output of one call of the model.
  describe('the output reserve of a model', () => {
    it('gives a model 32000 tokens when the writer names no reserve', async () => {
      expect(await model()).toMatchObject({ reserve_output_tokens: 32000 })
    })

    it.each([1024, 131072])('accepts the inclusive boundary %i', async (reserve) => {
      expect(await model({ reserve_output_tokens: reserve })).toMatchObject({
        reserve_output_tokens: reserve,
      })
    })

    it.each([1023, 131073])('rejects the reserve %i outside the range', async (reserve) => {
      await refuses(
        () => model({ reserve_output_tokens: reserve }),
        'llm_models_reserve_output_tokens_check',
      )
    })

    it('rejects a model without a reserve', async () => {
      await expect(model({ reserve_output_tokens: null })).rejects.toMatchObject({
        code: NOT_NULL_VIOLATION,
        column: 'reserve_output_tokens',
      })
    })
  })

  // The windows of 5 hours and of the week (docs/plan/71-usage-limits.md, §2.2).
  describe('usage windows', () => {
    let prisma: PrismaClient
    beforeAll(() => {
      prisma = schemaClient(databaseUrl ?? '', suite.schema)
    })
    afterAll(async () => {
      await prisma?.$disconnect()
    })

    it.each([
      [0, 55],
      [60, 55],
    ])('refuses a plan with %i credits in 5 hours and %i in the week', async (per5h, perWeek) => {
      await refuses(
        () =>
          insert('plans', {
            id: randomUUID(),
            slug: `test-${randomUUID().slice(0, 8)}`,
            name: 'Synthetic',
            kind: 'quota',
            price: '0.00',
            credits_per_month: 200,
            credits_per_5h: per5h,
            credits_per_week: perWeek,
            updated_at: at,
          }),
        'plans_usage_windows_check',
      )
    })

    it('keeps a window as long as its kind, and one of a kind from one moment', async () => {
      const { id } = await workspace()
      const started = new Date('2026-11-13T10:00:00Z')
      const opened = (kind: string, ends: string) =>
        insert('workspace_usage_windows', {
          id: randomUUID(),
          workspace_id: id,
          kind,
          started_at: started,
          ends_at: new Date(ends),
        })
      await refuses(
        () => opened('5h', '2026-11-13T16:00:00Z'),
        'workspace_usage_windows_length_check',
      )
      await refuses(
        () => opened('month', '2026-12-13T10:00:00Z'),
        'workspace_usage_windows_length_check',
      )
      await opened('5h', '2026-11-13T15:00:00Z')
      await refuses(
        () => opened('5h', '2026-11-13T15:00:00Z'),
        'workspace_usage_windows_workspace_kind_started_key',
        UNIQUE_VIOLATION,
      )
    })

    it('opens one window of each kind for two first calls at once, and a new one after the end', async () => {
      const id = randomUUID()
      await workspace({ id })
      const open = (now: Date) =>
        prisma.$transaction(async (tx) => {
          await lockUsageWindows(tx, id)
          return openUsageWindows(tx, { workspaceId: id, now })
        })
      const now = new Date('2026-11-13T12:00:00Z')
      const opened = await Promise.all([open(now), open(now)])
      expect(opened.map((kinds) => kinds.length).sort()).toEqual([0, 2])
      const later = new Date('2026-11-13T17:00:00Z')
      expect(await open(later)).toEqual(['5h'])
      const { rows } = await query(
        `SELECT kind, started_at FROM workspace_usage_windows
          WHERE workspace_id = $1 ORDER BY started_at, kind`,
        [id],
      )
      expect(rows).toEqual([
        { kind: '5h', started_at: now },
        { kind: 'week', started_at: now },
        { kind: '5h', started_at: later },
      ])
    })

    it('reads no windows without a tariff (owner, 14.11.2026)', async () => {
      const id = randomUUID()
      await workspace({ id })
      await expect(workspaceUsageTerms(prisma, id)).resolves.toEqual({
        tier: 'none',
        limits: { '5h': null, week: null },
      })
    })
  })
})
