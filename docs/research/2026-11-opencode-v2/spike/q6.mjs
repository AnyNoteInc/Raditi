// Point 6 of the OpenCode 2 spike — what the driver configures beyond one agent:
//   a. hiding `opencode_worktree_remove` (its permission action is `edit`): policies `tool.use`
//   b. the helper `look` (plan 88, Ар32) as a subagent: v2 runs subagents in the background — what the main
//      agent gets, when the result comes, how `run` waits (`background_wait`). The helper has a provider of
//      its own here, so the fake answers its requests from a scenario of their own.
//   c. skills: the id is the folder's name, not the `name` of the frontmatter; `permissions` by that id
import { readFileSync } from 'node:fs'
import {
  ENV2,
  GATEWAY_HOST,
  MODEL,
  MOUNT2,
  newTokens,
  permissions,
  pool,
  requests,
  resultStep,
  rows,
  runCommand,
  scenario,
  staged2,
  textStep,
  toolStep,
} from './lib2.mjs'

async function turnOf(stand, name, { steps, edit, files, extraScenarios = [] }) {
  const tokens = newTokens()
  await stand.scenario(name, scenario(tokens, steps))
  for (const [run, more] of extraScenarios) await stand.scenario(run, scenario(tokens, more))
  const cli = await stand.cli(name, { extra: MOUNT2 })
  await cli.stage({ ...staged2(name, tokens, edit), files })
  const turn = await cli.turn({
    label: 'turn',
    prompt: 'Client request: look',
    env: { ...ENV2, OPENCODE_LOG_LEVEL: 'warn' },
    command: runCommand([], { logLevel: 'warn' }),
    needles: tokens,
    timeoutS: 150,
    inspect: false,
  })
  const stdout = readFileSync(`${stand.out}/${name}/turn.stdout.txt`, 'utf8')
  const stderr = readFileSync(`${stand.out}/${name}/turn.stderr.txt`, 'utf8')
  const records = await stand.records(name)
  const extra = []
  for (const [run] of extraScenarios) extra.push({ run, requests: requests(await stand.records(run)) })
  await cli.remove()
  return {
    exit: turn.exit,
    wallS: Math.round(turn.wallMs / 100) / 10,
    rows: rows(stdout).map((row) => ({
      type: row.type,
      session: row.sessionID?.slice(-6),
      tool: row.part?.tool,
      status: row.part?.state?.status,
      reason: row.part?.reason,
      input: row.part?.state?.input,
      output: (row.part?.state?.output ?? row.part?.state?.error ?? row.part?.text)?.slice?.(0, 400),
      jobs: row.jobs,
      error: row.error,
    })),
    stderr: stderr.split('\n').filter((line) => /level=(WARN|ERROR)|^\S/.test(line) && line).slice(0, 6).map((line) => line.slice(0, 300)),
    requests: requests(records).map((request) => ({ tools: request.tools, messages: request.messages, model: request.model })),
    extra,
  }
}

export async function q6(stand) {
  const out = {}
  out.a_worktree = await pool(
    [
      ['policy-underscore', [{ action: 'tool.use', resource: 'opencode_worktree_remove:*', effect: 'deny' }]],
      ['policy-dot', [{ action: 'tool.use', resource: 'opencode.worktree_remove:*', effect: 'deny' }]],
      ['policy-namespace', [{ action: 'tool.use', resource: 'opencode_*', effect: 'deny' }, { action: 'tool.use', resource: 'opencode.*', effect: 'deny' }]],
    ].map(([label, policies]) => () =>
      turnOf(stand, `q6-wt-${label}`, {
        steps: [resultStep()],
        edit: (value) => {
          value.policies = [...value.policies, ...policies]
        },
      }).then((result) => ({ label, exit: result.exit, tools: result.requests[0]?.tools, stderr: result.stderr })),
    ),
    3,
  )

  const lookRun = 'q6-look-helper'
  out.b_look = await turnOf(stand, 'q6-look', {
    steps: [
      toolStep([
        {
          name: 'subagent',
          arguments: { agent: 'look', description: 'look at the slide', prompt: 'Look at artifact art_1, frame 1.' },
        },
      ]),
      textStep('Waiting for the helper.'),
      resultStep({ summary: 'AFTER-LOOK' }),
    ],
    extraScenarios: [[lookRun, [textStep('LOOK-ANSWER: the title is cut on the right.')]]],
    edit: (value) => {
      value.providers['raditi-vision'] = {
        ...value.providers.raditi,
        settings: { baseURL: `http://${GATEWAY_HOST}:8080/s/${lookRun}/zai/v4`, apiKey: '{file:/run/raditi/secrets/llm}' },
        models: {
          [`${MODEL}-vision`]: {
            name: 'GLM vision',
            capabilities: { tools: true, input: ['text', 'image'], output: ['text'], reasoning: { supported: true } },
            compatibility: { reasoningField: 'reasoning_content' },
            limit: { context: 200_000, output: 32_000 },
          },
        },
      }
      value.policies.push({ action: 'provider.use', resource: 'raditi-vision', effect: 'allow' })
      value.agents.look = {
        mode: 'subagent',
        model: `raditi-vision/${MODEL}-vision`,
        description: 'Looks at the pictures of a screen and tells what looks wrong.',
        system: 'You look at a screen. Answer in English.',
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          { action: 'raditi_site_info', resource: '*', effect: 'allow' },
        ],
      }
      value.permissions = permissions({
        extra: [
          { action: 'subagent', resource: '*', effect: 'deny' },
          { action: 'subagent', resource: 'look', effect: 'allow' },
        ],
      })
    },
  })

  out.c_skills = await turnOf(stand, 'q6-skill', {
    steps: [
      toolStep([
        { name: 'skill', arguments: { id: 'folder-name' } },
        { name: 'skill', arguments: { id: 'front-name' } },
        { name: 'skill', arguments: { id: 'hidden-skill' } },
      ]),
      resultStep(),
    ],
    files: {
      '/workspace/skills/folder-name/SKILL.md':
        '---\nname: front-name\ndescription: A stand skill whose folder and name differ.\n---\nSKILL-BODY-MARK\n',
      '/workspace/skills/hidden-skill/SKILL.md':
        '---\nname: hidden-skill\ndescription: A stand skill the rules deny.\n---\nHIDDEN-BODY-MARK\n',
    },
    edit: (value) => {
      value.skills = ['/workspace/skills']
      value.permissions = permissions({
        extra: [
          { action: 'skill', resource: '*', effect: 'deny' },
          { action: 'skill', resource: 'folder-name', effect: 'allow' },
          { action: 'external_directory', resource: '/workspace/skills', effect: 'allow' },
          { action: 'external_directory', resource: '/workspace/skills/*', effect: 'allow' },
        ],
      })
    },
  })
  return out
}
