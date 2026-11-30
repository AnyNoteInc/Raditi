import { userInfo } from 'node:os'

import {
  addOperatingCost,
  createPrismaClient,
  dbConfigFromEnv,
  listOperatingCosts,
  operatingCostTotals,
  removeOperatingCost,
  setWorkspaceInternal,
  type OperatingCostMonth,
  type OperatingCostRow,
  type PrismaClient,
} from '@repo/db'
import {
  appEnvSchema,
  costAmountSchema,
  costMonthSchema,
  costMonthStart,
  isDomainError,
  operatingCostCategorySchema,
  type Env,
  type OperatingCostCategory,
} from '@repo/domain'
import { z } from 'zod'

// The operator's commands of the business dashboards (docs/plan/110-business-dashboards.md,
// 110.2): what the platform spends in a month and which workspaces are its own.
//
//   pnpm --filter core ops:costs -- add --month 2026-11 --category model_plan
//        --amount 1472 [--account zai-coding-1] [--note "…"] [--operator <name>]
//     Adds one cost of the month in roubles; prints the month's totals before and after. Not safe
//     to repeat: every run adds a row. Categories: model_plan (the plan of the model), model_api
//     (the API by its statement), infra, payment_fee, tax, marketing, team, other.
//
//   pnpm --filter core ops:costs -- list [--month 2026-11]
//     The costs of a month, or of every month, with their ids. Reads only.
//
//   pnpm --filter core ops:costs -- remove <UUID> --yes [--operator <name>]
//     Removes a cost written by mistake; the audit log keeps what it was.
//
//   pnpm --filter core ops:internal -- <workspace UUID> on|off [--operator <name>]
//     Marks a workspace as the platform's own (ЭК9): the dashboards leave its revenue out.
//
// Environment, given explicitly: APP_ENV and DATABASE_URL. On the server the commands run in the
// running core (a second container of core cannot take its pinned address on core-egress):
//   docker compose exec -T core node --env-file=/run/raditi/app.env scripts/ops-costs.mjs …
// Every write leaves an audit_log entry with the operator's name (--operator, else the OS user).
// Refusals are fixed texts: nothing the database wrote reaches the terminal but ids and amounts.

export type CostsCommand = 'costs' | 'internal'

const invalid = () => new Error('Неверные параметры команды. Используйте --help.')
class CostsCommandError extends Error {}

const operatorSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[\p{L}\p{N}._@ -]+$/u)
const uuid = z.uuid().transform((id) => id.toLowerCase())

const addSchema = z.strictObject({
  action: z.literal('add'),
  month: costMonthSchema,
  category: operatingCostCategorySchema,
  amount: costAmountSchema,
  account: z.string().min(1).max(255).optional(),
  note: z.string().trim().min(1).max(500).optional(),
  operator: operatorSchema.optional(),
})
const listSchema = z.strictObject({ action: z.literal('list'), month: costMonthSchema.optional() })
const removeSchema = z.strictObject({
  action: z.literal('remove'),
  id: uuid,
  yes: z.literal(true),
  operator: operatorSchema.optional(),
})
const internalSchema = z.strictObject({
  workspace: uuid,
  state: z.enum(['on', 'off']),
  operator: operatorSchema.optional(),
})

export type CostsOptions =
  | { command: CostsCommand; help: true }
  | { command: 'costs'; help: false; value: z.output<typeof addSchema> }
  | { command: 'costs'; help: false; value: z.output<typeof listSchema> }
  | { command: 'costs'; help: false; value: z.output<typeof removeSchema> }
  | { command: 'internal'; help: false; value: z.output<typeof internalSchema> }

const flags: Record<string, string> = {
  '--month': 'month',
  '--category': 'category',
  '--amount': 'amount',
  '--account': 'account',
  '--note': 'note',
  '--operator': 'operator',
  '--yes': 'yes',
}

/** Strict argument parsing completes before reading the environment or connecting anywhere. */
export function parseCostsArguments(
  command: CostsCommand,
  written: readonly string[],
): CostsOptions {
  const args = written[0] === '--' ? written.slice(1) : written
  if (args.length === 1 && ['--help', '-h'].includes(args[0]!)) return { command, help: true }
  const positional = command === 'costs' ? ['action', 'id'] : ['workspace', 'state']
  const value: Record<string, unknown> = {}
  let next = 0
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!
    if (!arg.startsWith('--')) {
      const name = positional[next++]
      if (name === undefined) throw invalid()
      value[name] = arg
      continue
    }
    const name = flags[arg]
    if (!name || Object.hasOwn(value, name)) throw invalid()
    if (name === 'yes') value[name] = true
    else {
      const given = args[++at]
      if (given === undefined || given.startsWith('--')) throw invalid()
      value[name] = given
    }
  }
  if (command === 'internal') {
    const parsed = internalSchema.safeParse(value)
    if (!parsed.success) throw invalid()
    return { command, help: false, value: parsed.data }
  }
  const schema = { add: addSchema, list: listSchema, remove: removeSchema }[String(value.action)]
  const parsed = schema?.safeParse(value)
  if (!parsed?.success) throw invalid()
  return { command, help: false, value: parsed.data } as CostsOptions
}

export function costsHelp(command: CostsCommand): string {
  if (command === 'internal') {
    return (
      'ops:internal -- <UUID рабочего пространства> on|off [--operator <имя>]\n' +
      'Помечает пространство как своё (владельца или тестовое): дашборды не считают его выручку.\n'
    )
  }
  return (
    'ops:costs -- add --month 2026-11 --category <статья> --amount <₽> [--account <аккаунт модели>] [--note "<пояснение>"] [--operator <имя>]\n' +
    'ops:costs -- list [--month 2026-11]\n' +
    'ops:costs -- remove <UUID расхода> --yes [--operator <имя>]\n' +
    `Статьи: ${Object.entries(categoryTexts)
      .map(([key, text]) => `${key} — ${text}`)
      .join('; ')}.\n` +
    'Сумма — в рублях строкой: 1472 или 1472.50. Повтор add добавляет ещё одну запись.\n'
  )
}

export const categoryTexts: Record<OperatingCostCategory, string> = {
  model_plan: 'модель, план',
  model_api: 'модель, API по выписке',
  infra: 'серверы и сервисы',
  payment_fee: 'комиссия за платежи',
  tax: 'налог',
  marketing: 'маркетинг',
  team: 'команда',
  other: 'прочее',
}

const refusalTexts: Record<string, string> = {
  OPERATING_COST_ACCOUNT_NOT_FOUND: 'Аккаунт модели с таким именем не найден. Записи не изменены.',
  OPERATING_COST_NOT_FOUND: 'Расход с таким UUID не найден.',
  WORKSPACE_NOT_FOUND: 'Рабочее пространство с таким UUID не найдено.',
}

/** Only fixed texts reach the operator; a database error may quote a connection string. */
export function costsFailure(error: unknown): Error {
  if (error instanceof CostsCommandError) return new Error(error.message)
  if (isDomainError(error)) {
    const known = refusalTexts[error.message]
    if (known) return new Error(known)
  }
  return new Error('Команда не завершена. Проверьте окружение и доступность базы данных.')
}

function operatorName(given: string | undefined): string {
  if (given !== undefined) return given
  let name: string | undefined
  try {
    name = userInfo().username
  } catch {
    // A uid without a passwd entry: a container.
  }
  const parsed = operatorSchema.safeParse(name)
  if (!parsed.success) {
    throw new CostsCommandError('Имя оператора не определено: укажите --operator <имя>.')
  }
  return parsed.data
}

export function totalsLines(month: string, totals: OperatingCostMonth): string[] {
  if (totals.categories.length === 0) return [`Расходы за ${month}: записей нет.`]
  return [
    `Расходы за ${month}:`,
    ...totals.categories.map(
      (total) =>
        `  ${categoryTexts[total.category]}: ${total.amount} ₽ (записей: ${total.entries})`,
    ),
    `  всего: ${totals.total} ₽`,
  ]
}

export function costLine(cost: OperatingCostRow): string {
  const account = cost.account === null ? '' : `, аккаунт ${cost.account}`
  const note = cost.note === null ? '' : ` — ${cost.note}`
  return `${cost.id}  ${cost.month}  ${categoryTexts[cost.category]}: ${cost.amount} ₽${account}${note}`
}

type Write = (text: string) => void

async function runCosts(
  prisma: PrismaClient,
  value: Extract<CostsOptions, { command: 'costs'; help: false }>['value'],
  write: Write,
): Promise<void> {
  const say = (lines: readonly string[]) => write(`${lines.join('\n')}\n`)
  if (value.action === 'list') {
    const costs = await listOperatingCosts(
      prisma,
      value.month === undefined ? undefined : costMonthStart(value.month),
    )
    say(costs.length === 0 ? ['Записей нет.'] : costs.map(costLine))
    return
  }
  if (value.action === 'remove') {
    const removed = await removeOperatingCost(prisma, value.id, operatorName(value.operator))
    say([`Удалено: ${costLine(removed)}`])
    return
  }
  const operator = operatorName(value.operator)
  const month = costMonthStart(value.month)
  say(totalsLines(value.month, await operatingCostTotals(prisma, month)))
  const cost = await addOperatingCost(prisma, {
    month,
    category: value.category,
    amount: value.amount,
    ...(value.account === undefined ? {} : { account: value.account }),
    ...(value.note === undefined ? {} : { note: value.note }),
    operator,
  })
  say([
    `Записано: ${costLine(cost)}`,
    ...totalsLines(value.month, await operatingCostTotals(prisma, month)),
  ])
}

export async function runCostsCommand(
  command: CostsCommand,
  args: readonly string[],
  env: Env = process.env,
  write: Write = (text) => void process.stdout.write(text),
): Promise<void> {
  const options = parseCostsArguments(command, args)
  if (options.help) {
    write(costsHelp(command))
    return
  }
  if (!appEnvSchema.safeParse(env.APP_ENV).success) {
    throw new Error('Задайте APP_ENV: development, test или production.')
  }
  try {
    let config
    try {
      config = dbConfigFromEnv(env)
    } catch (error) {
      throw new CostsCommandError(
        `Окружение задано неверно: ${error instanceof Error ? error.message : 'неизвестная ошибка'}`,
      )
    }
    const prisma = createPrismaClient({ ...config, log: [] })
    try {
      if (options.command === 'costs') await runCosts(prisma, options.value, write)
      else {
        const { workspace, state } = options.value
        const result = await setWorkspaceInternal(prisma, {
          workspaceId: workspace,
          internal: state === 'on',
          operator: operatorName(options.value.operator),
        })
        const now = result.after ? 'своё (не считается в выручке)' : 'клиентское'
        write(
          result.before === result.after
            ? `Пространство ${workspace} уже ${now}. Ничего не изменено.\n`
            : `Пространство ${workspace} теперь ${now}.\n`,
        )
      }
    } finally {
      await prisma.$disconnect().catch(() => undefined)
    }
  } catch (error) {
    throw costsFailure(error)
  }
}
