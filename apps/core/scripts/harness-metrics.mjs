// The operator's metrics of the harness before and after a release (docs/plan/106-harness-followups.md,
// Н5, НР3; М1–М9 of docs/plan/101-harness-reliability.md, appendix А §6.1). Read only: one
// READ ONLY transaction with a statement timeout; aggregates only, no task or user id in the output.
// DATABASE_URL and APP_ENV come from the command; `--help` lists the keys.
//
//   pnpm --filter core harness:metrics -- --before 2026-12-01 --after 2026-12-01 --days 14 --json m.json
//   docker compose run --rm --entrypoint node core scripts/harness-metrics.mjs --before … --after … --json -
//
// In the image, `--json -` prints the JSON to stdout (a file inside a one-off container is lost).
import process from 'node:process'

import { runHarnessMetrics } from '../src/turns/harness-metrics.ts'

try {
  await runHarnessMetrics(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
