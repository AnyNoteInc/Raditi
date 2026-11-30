import process from 'node:process'

import { runCostsCommand } from '../src/billing/costs-cli.ts'

try {
  await runCostsCommand('internal', process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
