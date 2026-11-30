// The operator's post-mortem of a task's turns from the database (docs/plan/101-harness-reliability.md,
// С6, mode A). Read only; DATABASE_URL and APP_ENV come from the command. `--help` lists the keys.
// Mode B (opening the turn's encrypted snapshot) is not implemented: it waits for the owner's rules.
import process from 'node:process'

import { runTurnPostmortem } from '../src/turns/turn-postmortem.ts'

try {
  await runTurnPostmortem(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
