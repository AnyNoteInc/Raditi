// Test helper: the real migrations in a schema created for one test file and dropped after it.
// A DATABASE_URL that points at a developer's database never has its own tables written.
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'

import { PrismaPg } from '@prisma/adapter-pg'
import { Client } from 'pg'
import { afterAll, beforeAll, expect } from 'vitest'

import { PrismaClient } from '../src/generated/prisma/client.ts'

const migrations = new URL('./migrations/', import.meta.url)

export interface MigratedSchema {
  /** Random and lowercase: safe to interpolate into SQL. */
  readonly name: string
  /** A connection whose search_path is this schema alone; `public` is never visible. */
  readonly db: Client
  /** Applies the next migrations in order, up to and including `through`; all of them without it. */
  migrate(through?: string): Promise<void>
  /** Drops the schema with everything in it and closes the connection. */
  drop(): Promise<void>
}

export async function createMigratedSchema(
  databaseUrl: string,
  prefix: string,
): Promise<MigratedSchema> {
  const name = `${prefix}_${randomUUID().replaceAll('-', '')}`
  const db = new Client({ connectionString: databaseUrl })
  await db.connect()
  let created = false
  let applied = ''
  const drop = async () => {
    try {
      // A migration with its own BEGIN leaves the session inside it when a statement fails.
      await db.query('ROLLBACK')
      if (created) await db.query(`DROP SCHEMA "${name}" CASCADE`)
    } finally {
      await db.end()
    }
  }
  try {
    await db.query(`CREATE SCHEMA "${name}"`)
    created = true
    // Session scope survives the BEGIN/COMMIT wrappers of the migration files.
    await db.query(`SET search_path TO "${name}"`)
  } catch (error) {
    await drop()
    throw error
  }
  return {
    name,
    db,
    async migrate(through) {
      const names = (await readdir(migrations, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
      if (through !== undefined && !names.includes(through))
        throw new Error(`Unknown migration ${through}`)
      for (const migration of names) {
        if (migration <= applied || (through !== undefined && migration > through)) continue
        await db.query(await readFile(new URL(`${migration}/migration.sql`, migrations), 'utf8'))
        applied = migration
      }
    },
    drop,
  }
}

type Values = Record<string, unknown>

export interface SuiteSchema {
  /** The schema with every migration applied; there from the first test on. */
  readonly schema: MigratedSchema
  /** Shorthand of `schema.db.query`. */
  query: Client['query']
  /**
   * Writes one row, the keys being its columns, and returns the row as the database keeps it.
   * The values go to `pg` as they are: an object becomes JSON, an array a PostgreSQL array — a
   * JSON array is passed as its text.
   */
  insert(table: string, values: Values): Promise<Values>
  /**
   * A statement that must fail on `constraint` — a CHECK unless `code` names another SQLSTATE.
   * Whatever it wrote before failing is rolled back and the connection stays usable.
   */
  refuses(query: () => Promise<unknown>, constraint: string, code?: string): Promise<void>
}

const CHECK_VIOLATION = '23514'
export const FOREIGN_KEY_VIOLATION = '23503'
export const UNIQUE_VIOLATION = '23505'
export const NOT_NULL_VIOLATION = '23502'

/**
 * The schema of today for one suite of constraints: created and migrated before its tests,
 * dropped after them. The rows of the tests stay in it, so a test names its own.
 */
export function suiteSchema(databaseUrl: string | undefined, prefix: string): SuiteSchema {
  let schema: MigratedSchema
  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', prefix)
    await schema.migrate()
  }, 60_000)
  afterAll(async () => {
    await schema?.drop()
  })
  const query = ((...args: Parameters<Client['query']>) =>
    schema.db.query(...args)) as Client['query']
  return {
    get schema() {
      return schema
    },
    query,
    async insert(table, values) {
      const columns = Object.keys(values)
      const { rows } = await schema.db.query(
        `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
         VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING *`,
        Object.values(values),
      )
      return rows[0] as Values
    },
    async refuses(act, constraint, code = CHECK_VIOLATION) {
      await schema.db.query('BEGIN')
      try {
        await expect(act()).rejects.toMatchObject({ code, constraint })
      } finally {
        await schema.db.query('ROLLBACK')
      }
    },
  }
}

/** A Prisma client of the schema: model queries are qualified with it, raw ones resolve in it. */
export function schemaClient(databaseUrl: string, schema: MigratedSchema): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg(
      { connectionString: databaseUrl, options: `-c search_path=${schema.name}` },
      { schema: schema.name },
    ),
    log: [],
  })
}
