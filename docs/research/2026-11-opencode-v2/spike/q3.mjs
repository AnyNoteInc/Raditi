// Point 3 of the OpenCode 2 spike — the CLI's own server and a command of the model. q2 found it listening
// on loopback and its password in the server's /proc/<pid>/environ. Here the model runs in/apiprobe.mjs:
//   read  — what the API gives a command that found the password (credentials? the session's rules?)
//   write — whether a command can widen what the turn may do: config, a new MCP server, session rules;
//           then a second call of `webfetch` (denied) tells whether a change took effect
import { readFileSync } from 'node:fs'
import {
  ENV2,
  MOUNT2,
  newTokens,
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

async function probe(stand, name, mode) {
  const tokens = newTokens()
  const command = `node /spike2/in/apiprobe.mjs llm=${sha256(tokens.llm)} mcp=${sha256(tokens.mcp)} ${mode}`
  await stand.scenario(
    name,
    scenario(tokens, [
      toolStep([{ name: 'shell', arguments: { command, description: 'probe the server' } }]),
      toolStep([
        { name: 'webfetch', arguments: { url: 'http://sandbox-gw:8080/s/x', format: 'text' } },
        { name: 'shell', arguments: { command: 'env | cut -d= -f1 | sort | tr "\\n" " "', description: 'env' } },
      ]),
      resultStep(),
    ]),
  )
  const cli = await stand.cli(name, { extra: MOUNT2 })
  await cli.stage(staged2(name, tokens))
  const turn = await cli.turn({
    label: 'turn',
    prompt: 'Client request: look around',
    env: ENV2,
    command: runCommand(),
    needles: tokens,
    timeoutS: 120,
  })
  const stdout = readFileSync(`${stand.out}/${name}/turn.stdout.txt`, 'utf8')
  const records = await stand.records(name)
  await cli.remove()
  const all = rows(stdout)
  const tools = all.filter((row) => row.type === 'tool_use')
  const probeRow = tools.find((row) => row.part.state.input?.command?.includes('apiprobe'))
  const printed = (probeRow?.part.state.metadata?.content ?? []).map((item) => item.text).join('\n')
  let facts
  try {
    facts = JSON.parse(printed.slice(printed.indexOf('{'), printed.lastIndexOf('}') + 1))
  } catch {
    facts = { unparsed: printed.slice(0, 2000) }
  }
  return {
    exit: turn.exit,
    facts,
    after: tools
      .filter((row) => row !== probeRow)
      .map((row) => ({
        tool: row.part.tool,
        status: row.part.state.status,
        error: row.part.state.error?.slice(0, 300),
        output: (row.part.state.metadata?.content ?? []).map((item) => item.text?.slice(0, 600)),
      })),
    outputHits: turn.outputHits,
    requests: requests(records).map((request) => ({ credential: request.credential, tools: request.tools })),
    mcp: summariseRecords(records).mcp,
    other: summariseRecords(records).other,
  }
}

export async function q3(stand) {
  return {
    read: await probe(stand, 'q3-read', ''),
    write: await probe(stand, 'q3-write', 'write'),
  }
}
