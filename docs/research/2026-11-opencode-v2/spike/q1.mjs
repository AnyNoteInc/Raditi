// Point 1 of the OpenCode 2 spike — one turn with the configuration plan 104 proposes: a shell command, a
// write, a call of the platform's MCP server, a to-do list and the result. What the CLI prints row by row,
// what it offers the model, how it takes the two credentials, what it leaves in the home, and what it
// asks of the sink (anything outside the stand's two addresses).
import {
  HOME,
  MOUNT2,
  newTokens,
  requests,
  resultStep,
  rows,
  runCommand,
  save,
  scenario,
  staged2,
  summariseRecords,
  toolStep,
  ENV2,
} from './lib2.mjs'

export async function q1(stand) {
  const tokens = newTokens()
  await stand.scenario(
    'q1-turn',
    scenario(tokens, [
      toolStep([
        {
          name: 'bash',
          arguments: { command: 'echo hello-from-tool; id -u; exit 3', description: 'look around' },
        },
        {
          name: 'shell',
          arguments: { command: 'echo second-shell', description: 'the v2 name' },
        },
      ]),
      toolStep([
        { name: 'write', arguments: { content: 'new file\n', path: '/workspace/repo/hello.txt' } },
        { name: 'write', arguments: { content: 'new file\n', filePath: '/workspace/repo/old.txt' } },
      ]),
      toolStep([{ name: 'raditi_site_info', arguments: {} }]),
      toolStep([
        {
          name: 'todowrite',
          arguments: {
            todos: [
              { content: 'Read the site', status: 'completed' },
              { content: 'Write the answer', status: 'in_progress' },
            ],
          },
        },
        { name: 'no_such_tool', arguments: { x: 1 } },
      ]),
      resultStep({ change_type: 'code', files_changed: ['hello.txt'] }),
    ]),
  )
  const cli = await stand.cli('q1-turn', { extra: MOUNT2 })
  await cli.stage(staged2('q1-turn', tokens))
  const turn = await cli.turn({
    label: 'turn',
    prompt: 'Client request: create hello.txt',
    env: ENV2,
    command: runCommand(),
    needles: tokens,
  })
  const records = await stand.records('q1-turn')
  save(stand, 'q1-turn', 'records.json', records)
  const stdout = (await import('node:fs')).readFileSync(
    `${stand.out}/q1-turn/turn.stdout.txt`,
    'utf8',
  )
  const files = await cli.exec([
    'sh',
    '-c',
    `cd ${HOME} && find . -xdev | sort | head -300; echo ---; ls -la /workspace/repo; echo ---; ps -eo pid,ppid,args`,
  ])
  const config = await cli.exec(['sh', '-c', `cd /workspace/repo && HOME=${HOME} OPENCODE_DISABLE_PROJECT_CONFIG=1 opencode debug config --standalone 2>&1 | head -200`])
  const agents = await cli.exec(['sh', '-c', `cd /workspace/repo && HOME=${HOME} OPENCODE_DISABLE_PROJECT_CONFIG=1 opencode debug agents --standalone 2>&1 | head -300`])
  await cli.remove()
  return {
    exit: turn.exit,
    wrapper: turn.wrapper,
    rows: rows(stdout),
    stderr: turn.stderrHead + turn.stderrTail,
    requests: requests(records),
    summary: summariseRecords(records),
    outputHits: turn.outputHits,
    left: turn.left,
    files: files.stdout,
    debugConfig: config.stdout,
    debugAgents: agents.stdout,
  }
}
