// The OpenCode 2 spike (docs/plan/104-opencode-v2.md, О0б) on the G1 stand of plan 40: the same network,
// fake provider, MCP stub, sink, CLI container and one-shot credential pipes
// (docs/research/2026-10-opencode-glm/scripts/g1). What differs is here: the image, the configuration in
// the V2 shape, the environment and the command line of the CLI.
//   SPIKE_IMAGE=raditi-oc2-spike:2.4.2 SPIKE_DOCKER_RUNC=unix://… SPIKE_OUT=<outside the repo> node spike2.mjs runc <point>…
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.SPIKE_IMAGE) process.env.SPIKE_IMAGE = 'raditi-oc2-spike:2.4.2'
const g1 = await import('../../2026-10-opencode-glm/scripts/g1/lib.mjs')
export const {
  AGENTS_MARKER,
  AGENT_MARKER,
  GATEWAY_HOST,
  HOME,
  MODEL,
  RESULT,
  Stand,
  chunks,
  newTokens,
  pool,
  resultStep,
  save,
  sha256,
  sleep,
  summariseEvents,
  summariseRecords,
  textStep,
  toolStep,
} = g1

export const HERE2 = dirname(fileURLToPath(import.meta.url))
/** Where this directory is mounted in a CLI container, next to the G1 scripts at /spike. */
export const MOUNT2 = ['-v', `${HERE2}:/spike2:ro`]

/** The V1 switches of G1's HARD_ENV, dropped: 2.4.2 reads none of them (source reading, plan 104 §2). */
const DROPPED = {
  OPENCODE_DISABLE_AUTOUPDATE: undefined,
  OPENCODE_DISABLE_LSP_DOWNLOAD: undefined,
  OPENCODE_DISABLE_DEFAULT_PLUGINS: undefined,
  OPENCODE_PURE: undefined,
  OPENCODE_DISABLE_EXTERNAL_SKILLS: undefined,
  OPENCODE_DISABLE_SHARE: undefined,
}
/** The environment plan 104 proposes for the CLI of a turn; a run may override or drop a name. */
export const ENV2 = {
  ...DROPPED,
  BUN_ENABLE_CRASH_REPORTING: '0',
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  OPENCODE_DISABLE_MODELS_FETCH: '1',
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
  OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
  OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1',
  OPENCODE_DISABLE_FILEWATCHER: '1',
  OPENCODE_DB: 'opencode.db',
}

const RESULT_PROMPT =
  'Answer with one JSON object: summary, change_type, client_message, files_changed, questions, needs_approval, risk.'

/** The permission rules of a turn, in the V2 shape: the first rule denies everything, the rest allow. */
export function permissions({ extra = [] } = {}) {
  const allow = (action, resource = '*') => ({ action, resource, effect: 'allow' })
  const deny = (action, resource = '*') => ({ action, resource, effect: 'deny' })
  return [
    deny('*'),
    allow('read'),
    allow('edit'),
    allow('glob'),
    allow('grep'),
    allow('shell'),
    allow('todowrite'),
    allow('raditi_*'),
    deny('execute'),
    deny('webfetch'),
    deny('websearch'),
    deny('subagent'),
    deny('skill'),
    deny('question'),
    deny('external_directory'),
    ...extra,
  ]
}

/** The configuration plan 104 proposes, in the V2 shape. `edit` may change the object before it is written. */
export function config2(runId, edit) {
  const base = `http://${GATEWAY_HOST}:8080/s/${runId}`
  const value = {
    $schema: 'https://opencode.ai/config.json',
    model: `raditi/${MODEL}`,
    default_agent: 'raditi',
    update: 'disable',
    share: 'disabled',
    automations: false,
    snapshots: false,
    formatter: false,
    lsp: false,
    plugins: [],
    permissions: permissions(),
    policies: [
      { action: 'plugin.use', resource: '*', effect: 'deny' },
      { action: 'websearch.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'raditi', effect: 'allow' },
    ],
    providers: {
      raditi: {
        name: 'Raditi gateway',
        package: '@ai-sdk/openai-compatible',
        settings: { baseURL: `${base}/zai/v4`, apiKey: '{file:/run/raditi/secrets/llm}' },
        models: {
          [MODEL]: {
            name: 'GLM-5.3',
            capabilities: {
              tools: true,
              input: ['text'],
              output: ['text'],
              reasoning: { supported: true },
            },
            compatibility: { reasoningField: 'reasoning_content' },
            limit: { context: 1_000_000, output: 131_072 },
          },
        },
      },
    },
    mcp: {
      servers: {
        raditi: {
          type: 'remote',
          url: `${base}/mcp`,
          oauth: false,
          codemode: false,
          protocol: 'legacy',
          timeout: { startup: 20_000, catalog: 20_000, execution: 60_000 },
          headers: { Authorization: 'Bearer {file:/run/raditi/secrets/mcp}' },
        },
      },
    },
    agents: {
      raditi: {
        mode: 'primary',
        description: 'Raditi website agent (stand)',
        system: `${AGENT_MARKER}\n${RESULT_PROMPT}`,
      },
      title: { model: `raditi/${MODEL}` },
    },
    experimental: { todo: true },
  }
  return edit ? (edit(value) ?? value) : value
}

/** The command line plan 104 proposes for a turn; `args` come after it. */
export const runCommand = (args = [], { logLevel = 'warn', standalone = true } = {}) => [
  'opencode',
  'run',
  ...(standalone ? ['--standalone'] : []),
  '--format',
  'json',
  '--thinking',
  '--agent',
  'raditi',
  '--model',
  `raditi/${MODEL}`,
  '--title',
  'raditi-turn',
  '--print-logs',
  ...(logLevel ? ['--log-level', logLevel] : []),
  ...args,
]

export const staged2 = (runId, tokens, edit) => ({
  configText: JSON.stringify(config2(runId, edit), null, 2),
  agentsMd: `${AGENTS_MARKER}\nWork only inside /workspace/repo.\n`,
  secrets: tokens,
})
export const scenario = (tokens, steps, extra = {}) => ({
  llmKeySha256: sha256(tokens.llm),
  mcpTokenSha256: sha256(tokens.mcp),
  steps,
  ...extra,
})

/** Every JSON row of stdout, as it is. */
export function rows(stdout) {
  return stdout
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return { nonJson: line.slice(0, 400) }
      }
    })
}

/** What the fake saw of each provider request: the tools offered, the messages, the credential. */
export function requests(records) {
  return records.records
    .filter((record) => record.kind === 'llm')
    .map((record) => ({
      ms: record.ms,
      credential: record.request.credentialKinds?.authorization ?? 'none',
      model: record.request.summary?.model,
      tools: record.request.summary?.tools,
      fields: record.request.summary?.fields,
      messages: record.request.summary?.messages,
      thinking: record.request.summary?.thinking,
      reasoning_effort: record.request.summary?.reasoning_effort,
      max_tokens: record.request.summary?.max_tokens,
      systemHead: record.request.summary?.systemHead,
      status: record.response?.status,
    }))
}

export { join }
