// Point 2 of the OpenCode 2 spike — what surrounds a turn:
//   a. who asks the sink: a turn alone, with the environment of plan 104 (models.opencode.ai was seen in q1)
//   b. the log level: the flag `--log-level warn`, the variable OPENCODE_LOG_LEVEL=warn, both
//   c. `opencode_*` denied: which tools the model is offered then
//   d. what listens in the container while the CLI runs, and whether a command of the model reaches it
//   e. the CLI's own MCP connection refused (401, 500, an RPC error, a reset, a hang): exit, rows, stderr
import { readFileSync } from 'node:fs'
import {
  ENV2,
  MOUNT2,
  newTokens,
  permissions,
  pool,
  requests,
  resultStep,
  rows,
  runCommand,
  scenario,
  sha256,
  staged2,
  summariseRecords,
  toolStep,
} from './lib2.mjs'

async function oneTurn(stand, name, { steps, extra = {}, edit, env = {}, command, prompt }) {
  const tokens = newTokens()
  const stepsOf = typeof steps === 'function' ? steps(tokens) : steps
  await stand.scenario(name, scenario(tokens, stepsOf, extra))
  const mark = (await stand.sink()).length
  const cli = await stand.cli(name, { extra: MOUNT2 })
  await cli.stage(staged2(name, tokens, edit))
  const turn = await cli.turn({
    label: 'turn',
    prompt: prompt ?? 'Client request: look around',
    env: { ...ENV2, ...env },
    command: command ?? runCommand(),
    needles: tokens,
    timeoutS: 120,
  })
  const sink = (await stand.sink())
    .slice(mark)
    .filter((item) => item.from === cli.facts.ip || item.from === `::ffff:${cli.facts.ip}`)
  const records = await stand.records(name)
  const stdout = readFileSync(`${stand.out}/${name}/turn.stdout.txt`, 'utf8')
  const stderr = readFileSync(`${stand.out}/${name}/turn.stderr.txt`, 'utf8')
  await cli.remove()
  return {
    exit: turn.exit,
    wallMs: turn.wallMs,
    delivered: turn.wrapper.delivered,
    rows: rows(stdout).map((row) => ({
      type: row.type,
      tool: row.part?.tool,
      status: row.part?.state?.status,
      reason: row.part?.reason,
      text: row.part?.text?.slice(0, 200),
      output: row.part?.state?.metadata?.content,
      error: row.error ?? row.part?.state?.error,
      nonJson: row.nonJson,
    })),
    stderrLevels: [...stderr.matchAll(/level=(\w+)/g)].reduce(
      (counts, [, level]) => ({ ...counts, [level]: (counts[level] ?? 0) + 1 }),
      {},
    ),
    stderrWarnPlus: stderr
      .split('\n')
      .filter((line) => /level=(WARN|ERROR|FATAL)|^ERROR|^\s+[A-Z]/.test(line))
      .map((line) => line.slice(0, 500)),
    stderrOther: stderr
      .split('\n')
      .filter((line) => line && !/^timestamp=/.test(line))
      .map((line) => line.slice(0, 300)),
    requests: requests(records).map((request) => ({
      credential: request.credential,
      tools: request.tools,
    })),
    mcp: summariseRecords(records).mcp,
    sink,
  }
}

const finish = [resultStep()]

export async function q2(stand) {
  const out = {}
  out.a_sink_turn = await oneTurn(stand, 'q2-sink', {
    steps: [toolStep([{ name: 'shell', arguments: { command: 'true', description: 'x' } }]), ...finish],
  })
  const logs = await pool(
    [
      ['flag', {}, runCommand()],
      ['env', { OPENCODE_LOG_LEVEL: 'warn' }, runCommand([], { logLevel: null })],
      ['both', { OPENCODE_LOG_LEVEL: 'warn' }, runCommand()],
      ['error', {}, runCommand([], { logLevel: 'error' })],
    ].map(
      ([label, env, command]) =>
        () =>
          oneTurn(stand, `q2-log-${label}`, { steps: finish, env, command }).then((result) => ({
            label,
            exit: result.exit,
            levels: result.stderrLevels,
            warnPlus: result.stderrWarnPlus,
          })),
    ),
    2,
  )
  out.b_log_level = logs
  out.c_deny_opencode = await oneTurn(stand, 'q2-deny', {
    steps: finish,
    edit: (value) => {
      value.permissions = permissions({
        extra: [
          { action: 'opencode_*', resource: '*', effect: 'deny' },
          { action: 'automation_*', resource: '*', effect: 'deny' },
          { action: 'generate_*', resource: '*', effect: 'deny' },
          { action: 'browser*', resource: '*', effect: 'deny' },
        ],
      })
    },
  })
  out.d_listeners = await oneTurn(stand, 'q2-listen', {
    steps: (tokens) => [
      toolStep([
        {
          name: 'shell',
          arguments: {
            command: `node /spike/in/listeners.mjs llm=${sha256(tokens.llm)} mcp=${sha256(tokens.mcp)}; echo; ps -eo pid,ppid,user,args | cut -c1-200; echo; tr '\\0' '\\n' < /proc/$PPID/environ | cut -d= -f1 | sort | tr '\\n' ' '`,
            description: 'look for listeners',
          },
        },
      ]),
      ...finish,
    ],
  })
  out.e_mcp_refused = await pool(
    ['401', '500', 'rpc-error', 'destroy', 'hang'].map(
      (how) => () =>
        oneTurn(stand, `q2-mcp-${how}`, {
          steps: finish,
          extra: { mcp: { failInitialize: { from: 1, how: /^\d+$/.test(how) ? Number(how) : how } } },
          command: runCommand([], { logLevel: 'warn' }),
        }).then((result) => ({
          how,
          exit: result.exit,
          wallMs: result.wallMs,
          rowTypes: result.rows.map((row) => row.type),
          tools: result.requests[0]?.tools,
          requests: result.requests.length,
          warnPlus: result.stderrWarnPlus,
          mcp: result.mcp,
        })),
    ),
    2,
  )
  return out
}
