// The operator reads the sealed raw log of a task's turns (docs/plan/101-harness-reliability.md,
// К2, ОН19; spec §14). The audit entry is written before anything is read; the environment of the
// core role comes from the command. `--help` lists the keys.
import process from 'node:process'

import { runRawLogCommand } from '../src/turn-logs/raw-log-cli.ts'

try {
  await runRawLogCommand(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
