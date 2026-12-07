import { userInfo } from 'node:os'

import { createPrismaClient, type DbConfig, type PrismaClient } from '@repo/db'
import { appEnvSchema, type Env } from '@repo/domain'
import { z } from 'zod'

// The arguments of the operator's commands on a complaint — of pages (docs/plan/73-pages-sites.md,
// Дер18) and of artifacts (docs/plan/88-artifacts.md, Ар57): one address, `--reason`, and the
// optional `--operator`. Parsed strictly before the environment is read or anything connected.

/** A refusal the operator reads as it is: in Russian, without a stack. */
export class OperatorCommandError extends Error {}

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value))

const optionsSchema = z.strictObject({
  address: z.string().min(1).max(700),
  reason: oneLine(500),
  operator: oneLine(128).optional(),
})

export type OperatorOptions =
  { help: true } | { help: false; value: z.output<typeof optionsSchema> }

const flags: Record<string, keyof z.input<typeof optionsSchema>> = {
  '--reason': 'reason',
  '--operator': 'operator',
}

/** `invalid` — the refusal in the words of the command («Неверные параметры команды …»). */
export function parseOperatorArguments(
  written: readonly string[],
  invalid: () => Error,
): OperatorOptions {
  const args = written[0] === '--' ? written.slice(1) : written
  if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) return { help: true }
  const value: Record<string, unknown> = {}
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!
    if (!arg.startsWith('-')) {
      if (Object.hasOwn(value, 'address')) throw invalid()
      value.address = arg
      continue
    }
    const name = flags[arg]
    if (!name || Object.hasOwn(value, name)) throw invalid()
    const next = args[++at]
    if (!next || next.startsWith('--')) throw invalid()
    value[name] = next
  }
  const parsed = optionsSchema.safeParse(value)
  if (!parsed.success) throw invalid()
  return { help: false, value: parsed.data }
}

/** The name in the audit log: given, or the user of the OS. */
export function operatorName(given: string | undefined): string {
  if (given !== undefined) return given
  let name: string | undefined
  try {
    name = userInfo().username
  } catch {
    // A uid without a passwd entry: a container.
  }
  const parsed = oneLine(128).safeParse(name)
  if (!parsed.success)
    throw new OperatorCommandError('Имя оператора не определено: укажите --operator <имя>.')
  return parsed.data
}

export type Write = (text: string) => void

/**
 * The frame of an operator's command: `--help`; the target of the address, before the environment
 * is read; APP_ENV and the connections the command names (`connections` throws when a variable is
 * missing, `envProblem` says which); the operator's name; a database client for `run`, closed after
 * it. A refusal of the command reads as it is; anything else as `failed`, with its cause.
 */
export async function runOperatorCommand<T, C extends { db: DbConfig }>(command: {
  args: readonly string[]
  env: Env
  write: Write
  invalid: () => Error
  help: string
  target: (address: string) => T
  connections: (env: Env) => C
  envProblem: string
  failed: string
  run: (input: {
    db: PrismaClient
    connections: C
    target: T
    reason: string
    operator: string
  }) => Promise<void>
}): Promise<void> {
  try {
    const options = parseOperatorArguments(command.args, command.invalid)
    if (options.help) {
      command.write(command.help)
      return
    }
    const target = command.target(options.value.address)
    if (!appEnvSchema.safeParse(command.env.APP_ENV).success)
      throw new OperatorCommandError('Задайте APP_ENV: development, test или production.')
    let connections: C
    try {
      connections = command.connections(command.env)
    } catch {
      throw new OperatorCommandError(command.envProblem)
    }
    const operator = operatorName(options.value.operator)
    const db = createPrismaClient({ ...connections.db, log: [] })
    try {
      await command.run({ db, connections, target, reason: options.value.reason, operator })
    } finally {
      await db.$disconnect().catch(() => undefined)
    }
  } catch (error) {
    if (error instanceof OperatorCommandError) throw new Error(error.message, { cause: error })
    throw new Error(command.failed, { cause: error })
  }
}
