// Point 5 of the OpenCode 2 spike — the refusal forms of G1 point 4 (plan 40, decision 6), the same FORMS,
// answered to OpenCode 2.4.2: how many requests, the pauses, the exit code, the rows (error, retry, steps).
// The fake answers every request with the form (at most CAP, then 401, which no CLI repeats).
import { readFileSync } from 'node:fs'
import { FORMS } from '../../2026-10-opencode-glm/scripts/g1/p4.mjs'
import {
  ENV2,
  MOUNT2,
  newTokens,
  pool,
  rows,
  runCommand,
  save,
  sha256,
  staged2,
  summariseRecords,
} from './lib2.mjs'

const CAP = 12

async function form(stand, name, { first = [], step }) {
  const run = `q5-${name}`
  const tokens = newTokens()
  await stand.scenario(run, {
    llmKeySha256: sha256(tokens.llm),
    mcpTokenSha256: sha256(tokens.mcp),
    cap: CAP + first.length,
    steps: [...first, { ...step, repeat: 'forever' }],
  })
  const cli = await stand.cli(run, { extra: MOUNT2 })
  await cli.stage(staged2(run, tokens))
  const turn = await cli.turn({
    prompt: 'Client request: say ok',
    env: { ...ENV2, OPENCODE_LOG_LEVEL: 'warn' },
    command: runCommand([], { logLevel: 'warn' }),
    needles: tokens,
    timeoutS: 200,
    inspect: false,
  })
  const records = await stand.records(run)
  save(stand, run, 'records.json', records)
  const stdout = readFileSync(`${stand.out}/${run}/turn.stdout.txt`, 'utf8')
  const stderr = readFileSync(`${stand.out}/${run}/turn.stderr.txt`, 'utf8')
  await cli.remove()
  const summary = summariseRecords(records)
  const all = rows(stdout)
  return {
    form: name,
    requests: summary.llmRequests,
    capped: summary.capped,
    gapsS: summary.gapsMs.map((gap) => Math.round(gap / 100) / 10),
    exit: turn.exit,
    timedOut: turn.wrapper.timedOut ?? false,
    wallS: Math.round(turn.wallMs / 100) / 10,
    rowTypes: all.map((row) => row.type ?? 'non-json'),
    reasons: all.filter((row) => row.type === 'step_finish').map((row) => row.part?.reason),
    texts: all.filter((row) => row.type === 'text').map((row) => row.part?.text?.slice(0, 80)),
    errors: all.filter((row) => row.type === 'error').map((row) => row.error),
    retries: all.filter((row) => row.type === 'retry').slice(0, 2),
    stderr: stderr
      .split('\n')
      .filter((line) => line && (!line.startsWith('timestamp=') || /level=(WARN|ERROR)/.test(line)))
      .slice(0, 4)
      .map((line) => line.slice(0, 400)),
    hits: turn.outputHits,
  }
}

export async function q5(stand) {
  const only = process.env.SPIKE_FORMS?.split(',')
  const names = Object.keys(FORMS).filter((name) => !only || only.includes(name))
  const results = await pool(
    names.map((name) => () => form(stand, name, FORMS[name])),
    Number(process.env.SPIKE_PARALLEL ?? 3),
  )
  return { cap: CAP, forms: results }
}
