// Point 9 of the OpenCode 2 spike — a platform tool that answers with a result marked isError (a
// refusal of the platform, `{ code, message }`): what the CLI prints for the part, and what the
// model gets of it in its next request.
import { readFileSync } from 'node:fs'
import {
  ENV2,
  MOUNT2,
  newTokens,
  resultStep,
  rows,
  runCommand,
  scenario,
  staged2,
  toolStep,
} from './lib2.mjs'

export async function q9(stand) {
  const tokens = newTokens()
  const refusal = JSON.stringify({ code: 'MEMORY_SECRET', message: 'A note may hold no secret.' })
  await stand.scenario(
    'q9-is-error',
    scenario(
      tokens,
      [toolStep([{ name: 'raditi_wp_rest', arguments: { method: 'GET', path: '/x' } }]), resultStep()],
      { mcp: { isError: { tool: 'wp_rest', text: refusal } } },
    ),
  )
  const cli = await stand.cli('q9-is-error', { extra: MOUNT2 })
  await cli.stage(staged2('q9-is-error', tokens))
  const turn = await cli.turn({
    label: 'turn',
    prompt: 'Client request: refused',
    env: ENV2,
    command: runCommand(),
    needles: tokens,
    inspect: false,
  })
  const records = await stand.records('q9-is-error')
  await cli.remove()
  const llm = records.records.filter((record) => record.kind === 'llm')
  return {
    exit: turn.exit,
    part: rows(readFileSync(`${stand.out}/q9-is-error/turn.stdout.txt`, 'utf8'))
      .filter((row) => row.type === 'tool_use')
      .map((row) => row.part.state),
    shownToModel: llm[1]?.request.body.messages.filter((message) => message.role === 'tool'),
  }
}
