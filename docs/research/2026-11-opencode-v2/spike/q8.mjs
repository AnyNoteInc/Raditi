// Point 8 of the OpenCode 2 spike — a slow but healthy MCP server: does the CLI wait for it before
// its first request to the model (the relay of the driver refuses a first request without the
// platform's tools, plan 104, ОК15)? The handshake and the catalogue answer after 1, 3 and 8 s.
import { readFileSync } from 'node:fs'
import {
  ENV2,
  MOUNT2,
  newTokens,
  pool,
  requests,
  resultStep,
  rows,
  runCommand,
  scenario,
  staged2,
  summariseRecords,
} from './lib2.mjs'

export async function q8(stand) {
  return pool(
    [
      [1000, false],
      [3000, false],
      [8000, false],
      [3000, true],
      [8000, true],
    ].map(([delayMs, busy]) => async () => {
      const name = `q8-slow-${delayMs}${busy ? '-busy' : ''}`
      const tokens = newTokens()
      await stand.scenario(
        name,
        scenario(tokens, [resultStep()], {
          mcp: { delayMs },
          ...(busy ? { busyWithoutTools: { prefix: 'raditi_', retryAfter: 2 } } : {}),
        }),
      )
      const cli = await stand.cli(name, { extra: MOUNT2 })
      await cli.stage(staged2(name, tokens))
      const turn = await cli.turn({
        label: 'turn',
        prompt: 'Client request: look',
        env: { ...ENV2, OPENCODE_LOG_LEVEL: 'warn' },
        command: runCommand(),
        needles: tokens,
        inspect: false,
      })
      const records = await stand.records(name)
      const stdout = readFileSync(`${stand.out}/${name}/turn.stdout.txt`, 'utf8')
      await cli.remove()
      const llm = records.records.filter((record) => record.kind === 'llm')
      const mcp = records.records.filter((record) => record.kind === 'mcp')
      return {
        delayMs,
        busy,
        exit: turn.exit,
        llmStatuses: llm.map((record) => `${record.response?.status}@${record.ms}:${(record.request.summary?.tools ?? []).filter((name) => name.startsWith('raditi_')).length}`),
        wallMs: turn.wallMs,
        firstLlmMs: llm[0]?.ms,
        mcp: summariseRecords(records).mcp,
        mcpTimes: mcp.map((record) => `${record.rpc ?? record.request.method}@${record.ms}`),
        tools: requests(records)[0]?.tools,
        rowTypes: rows(stdout).map((row) => row.type),
      }
    }),
    5,
  )
}
