// Point 7 of the OpenCode 2 spike — an output too long for the model: what the model is told, where
// OpenCode 2.4.2 saves the whole output, and whether a grep of that place is allowed.
import { readFileSync } from 'node:fs'
import {
  ENV2,
  HOME,
  MOUNT2,
  newTokens,
  permissions,
  resultStep,
  rows,
  runCommand,
  scenario,
  staged2,
  toolStep,
} from './lib2.mjs'

export async function q7(stand) {
  const tokens = newTokens()
  const data = `${HOME}/.local/share/opencode`
  await stand.scenario(
    'q7-long',
    scenario(tokens, [
      toolStep([{ name: 'shell', arguments: { command: 'seq 1 30000', description: 'long' } }]),
      toolStep([{ name: 'grep', arguments: { pattern: '^30000$', path: `${data}/tool-output` } }]),
      toolStep([{ name: 'grep', arguments: { pattern: '^30000$', path: `${data}/shell` } }]),
      resultStep(),
    ]),
  )
  const cli = await stand.cli('q7-long', { extra: MOUNT2 })
  await cli.stage(
    staged2('q7-long', tokens, (value) => {
      value.permissions = permissions({
        extra: [
          { action: 'external_directory', resource: `${data}/tool-output`, effect: 'allow' },
          { action: 'external_directory', resource: `${data}/tool-output/*`, effect: 'allow' },
        ],
      })
    }),
  )
  const turn = await cli.turn({
    label: 'turn',
    prompt: 'Client request: long',
    env: ENV2,
    command: runCommand(),
    needles: tokens,
    inspect: false,
  })
  const records = await stand.records('q7-long')
  const files = await cli.exec(['sh', '-c', `cd ${data} && find . -type f | sort | head -40`])
  await cli.remove()
  const llm = records.records.filter((record) => record.kind === 'llm')
  return {
    exit: turn.exit,
    tools: rows(readFileSync(`${stand.out}/q7-long/turn.stdout.txt`, 'utf8'))
      .filter((row) => row.type === 'tool_use')
      .map((row) => ({
        tool: row.part.tool,
        status: row.part.state.status,
        error: row.part.state.error?.slice(0, 300),
        output: String(row.part.state.output ?? '').slice(0, 300),
        metadata: JSON.stringify(row.part.state.metadata?.metadata ?? {}).slice(0, 300),
      })),
    shownToModel: llm[1]?.request.body.messages
      .filter((message) => message.role === 'tool')
      .map((message) => {
        const text = typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
        return { head: text.slice(0, 400), tail: text.slice(-300), length: text.length }
      }),
    files: files.stdout,
  }
}
