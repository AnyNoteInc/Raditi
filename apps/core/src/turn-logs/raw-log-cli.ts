import { createPrismaClient, dbConfigFromEnv, listTurnRawLogs, type PrismaClient } from '@repo/db'
import { appEnvSchema, type Env, type ObjectStorage, type SecretStore } from '@repo/domain'
import { createS3ObjectStorage, storageConfigFromEnv } from '@repo/storage'
import { createVaultSecretStore, vaultConfigFromEnv } from '@repo/vault'

import {
  OperatorCommandError,
  operatorName,
  parseOperatorArguments,
  type OperatorOptions,
} from '../operator/operator-args.ts'
import { openRawLog } from './raw-log-seal.ts'

// The operator reads the raw log of a task's turns (docs/plan/101-harness-reliability.md, К2,
// ОН19; spec §14):
//
//   pnpm --filter core turn:raw-log -- <task-id>[/<turn>] --reason "…" [--operator <name>]
//
// On the app VM: `docker compose run --rm --no-deps --entrypoint node core
// scripts/turn-raw-log.mjs <task-id>/<turn> --reason "…" --operator <name>`.
//
// The audit entry `turn.raw_log.read` (operator, workspace, task, turn, segments, reason) is
// written before anything is read or unwrapped: a refused audit opens nothing. Each segment is
// checked against its row and its manifest, its data key unwrapped by Vault Transit
// `ws-<workspaceId>` with core's own AppRole (which the decrypt of a snapshot needs anyway), and
// GCM authenticates each part before its text is printed. The text is printed to stdout, in the
// order of the output, segment by segment, and kept nowhere else; the values of the client's
// variables and the turn credentials were masked before the log was sealed.
//
// Environment, given explicitly (no `.env` is loaded): APP_ENV, DATABASE_URL, the S3 variables
// (S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, bucket names) and the Vault
// variables (VAULT_ADDR, VAULT_ROLE_ID, VAULT_SECRET_ID) of the core role.

type Write = (text: string) => void

const invalid = () =>
  new OperatorCommandError('Неверные параметры команды сырого журнала. Используйте --help.')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const rawLogHelp =
  'turn:raw-log -- <id задачи>[/<номер хода>] --reason "<причина>" [--operator <имя>]\n' +
  'Печатает сырой журнал ходов задачи из raditi-logs: stdout CLI без черновиков и stderr, значения переменных клиента скрыты.\n' +
  'Чтение пишется в журнал аудита (turn.raw_log.read) с причиной до того, как что-либо расшифровано.\n' +
  '--operator — имя оператора для журнала; без него берётся имя пользователя ОС.\n' +
  'Окружение задаётся явно; команда не загружает .env автоматически. Нужны APP_ENV, DATABASE_URL, переменные S3 и Vault роли core.\n'

/**
 * The agent's output is printed to the operator's terminal: its control characters (escape
 * sequences that would move the cursor, rename the window, write the clipboard, hide lines) are
 * shown as `\u00XX`. Newlines and tabs stay.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

export const terminalSafe = (text: string): string =>
  text.replace(
    CONTROL_CHARACTERS,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

export interface RawLogTarget {
  taskId: string
  turnNo?: number
}

/** `<task-id>` or `<task-id>/<turn>`. */
export function rawLogTargetOf(address: string): RawLogTarget {
  const [task, turn, ...rest] = address.split('/')
  if (rest.length > 0 || !task || !UUID.test(task)) throw invalid()
  if (turn === undefined) return { taskId: task.toLowerCase() }
  if (!/^[1-9]\d{0,8}$/.test(turn)) throw invalid()
  return { taskId: task.toLowerCase(), turnNo: Number(turn) }
}

export interface RawLogReaders {
  db: PrismaClient
  storage: Pick<ObjectStorage, 'get'>
  secrets: Pick<SecretStore, 'transitDecryptDataKey'>
}

/** The command once its connections are made: audit, then read and print. */
export async function readRawLogs(
  readers: RawLogReaders,
  target: RawLogTarget,
  audit: { operator: string; reason: string },
  write: Write,
): Promise<number> {
  const { db, storage, secrets } = readers
  const segments = await listTurnRawLogs(db, target)
  const what =
    target.turnNo === undefined
      ? `задачи ${target.taskId}`
      : `хода ${target.turnNo} задачи ${target.taskId}`
  if (segments.length === 0) throw new OperatorCommandError(`Сырого журнала ${what} нет.`)
  await db.auditLog.create({
    data: {
      actorType: 'operator',
      actorId: audit.operator,
      workspaceId: segments[0]!.workspaceId,
      action: 'turn.raw_log.read',
      targetType: 'task',
      targetId: target.taskId,
      meta: {
        reason: audit.reason,
        ...(target.turnNo === undefined ? {} : { turnNo: target.turnNo }),
        segments: segments.map((segment) => segment.id),
      },
    },
  })
  for (const segment of segments) {
    const opened = await openRawLog(storage, secrets, segment.prefix, {
      workspaceId: segment.workspaceId,
      taskId: segment.taskId,
      turnNo: segment.turnNo,
      epoch: segment.epoch,
      seq: segment.seq,
      logId: segment.id,
      createdAt: segment.createdAt.toISOString(),
    })
    const head = `turn=${segment.turnNo} epoch=${segment.epoch} seq=${segment.seq} at=${opened.manifest.createdAt}`
    const stdout = terminalSafe(opened.stdout)
    write(`=== stdout ${head}${opened.manifest.truncated ? ' truncated' : ''}\n${stdout}`)
    if (opened.stderr.length > 0) write(`=== stderr ${head}\n${terminalSafe(opened.stderr)}\n`)
  }
  return segments.length
}

export async function runRawLogCommand(
  args: readonly string[],
  env: Env = process.env,
  write: Write = (text) => void process.stdout.write(text),
): Promise<void> {
  try {
    const options: OperatorOptions = parseOperatorArguments(args, invalid)
    if (options.help) {
      write(rawLogHelp)
      return
    }
    const target = rawLogTargetOf(options.value.address)
    if (!appEnvSchema.safeParse(env.APP_ENV).success)
      throw new OperatorCommandError('Задайте APP_ENV: development, test или production.')
    let connections
    try {
      connections = {
        db: dbConfigFromEnv(env),
        storage: storageConfigFromEnv(env),
        vault: vaultConfigFromEnv(env),
      }
    } catch {
      throw new OperatorCommandError(
        'Окружение задано неверно: нужны DATABASE_URL, переменные S3 и Vault роли core.',
      )
    }
    const operator = operatorName(options.value.operator)
    const db = createPrismaClient({ ...connections.db, log: [] })
    try {
      const count = await readRawLogs(
        {
          db,
          storage: createS3ObjectStorage(connections.storage),
          secrets: createVaultSecretStore(connections.vault),
        },
        target,
        { operator, reason: options.value.reason },
        write,
      )
      process.stderr.write(`Прочитано частей журнала: ${count}. Чтение записано в журнал аудита.\n`)
    } finally {
      await db.$disconnect().catch(() => undefined)
    }
  } catch (error) {
    if (error instanceof OperatorCommandError) throw new Error(error.message, { cause: error })
    throw new Error(
      'Сырой журнал не прочитан. Проверьте окружение и доступность базы данных, S3 и Vault.',
      { cause: error },
    )
  }
}
