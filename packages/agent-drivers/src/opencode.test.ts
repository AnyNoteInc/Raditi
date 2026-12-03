import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'

import {
  containsEnvValue,
  ENV_VALUE_MASK,
  envValueBytes,
  envVarLimits,
  preparedRunExposesSecret,
  preparedRunSchema,
  SANDBOX_INBOX,
  SANDBOX_OUT,
  SANDBOX_PROJECT,
  SANDBOX_SECRETS_DIR,
  SANDBOX_TOOLS_HOME,
  turnCredentials,
  turnInputSchema,
  type PreparedRun,
  type RunContext,
  type TurnSkill,
} from '@repo/domain'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createOpencodeDriver } from './opencode.ts'
import { RESULT_CONTRACT } from './output-schema.ts'

const driver = createOpencodeDriver({ image: `raditi/sbx-wordpress@sha256:${'a'.repeat(64)}` })
const context: RunContext = {
  taskId: 'task',
  sessionId: 'session',
  turn: 1,
  llm: {
    baseUrl: 'http://sandbox-gw:8080/zai/v4',
    apiKey: 'synthetic-llm-token',
    model: 'glm-5.3',
    reasoningEffort: 'high',
  },
  mcp: { url: 'http://sandbox-gw:8080/mcp', token: 'synthetic-mcp-token' },
  instructions:
    'Пишите клиенту по-русски. Не меняйте файлы CI. Literal {env:HOME} and {file:/etc/passwd}.',
}
const input = { prompt: 'Поменяйте заголовок', attachments: [] }
const nativeSessionId = 'ses_00000000000000000000000001'
const home = '/agent-home/opencode'
/** Where the CLI saves the output of a tool too long for the model (`opencode debug paths`). */
const toolOutput = `${home}/.local/share/opencode/tool-output`
/** Where OpenCode 2 saves the whole output of each command (docs/plan/105-opencode-v2-spike.md). */
const shellOutput = `${home}/.local/share/opencode/shell`
const file = (run: PreparedRun, name: string) =>
  run.files.find((entry) => entry.path === `${home}/${name}`)!.content
const args = (run: PreparedRun): string[] => JSON.parse(file(run, 'cli-args.json'))
/** A rule of the permissions of OpenCode 2: the last that matches wins. */
interface Rule {
  action: string
  resource: string
  effect: 'allow' | 'deny' | 'ask'
}
/** The parts of the CLI configuration the tests read by name. */
interface CliConfig {
  model: string
  default_agent: string
  policies: { action: string; resource: string; effect: string }[]
  providers: {
    raditi: { models: Record<string, Record<string, unknown>> } & Record<string, unknown>
  }
  mcp: { servers: Record<string, Record<string, unknown>> }
  agents: Record<string, Record<string, unknown> & { mode: string; system: string }>
  permissions: Rule[]
  skills?: string[]
}
const config = (run: PreparedRun) =>
  JSON.parse(file(run, '.config/opencode/opencode.json')) as CliConfig
const glob = (pattern: string, value: string) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(value)
/** What the rules decide for one call: the last rule whose action and resource match. */
const decide = (rules: readonly Rule[], action: string, resource = '*') =>
  rules.findLast((rule) => glob(rule.action, action) && glob(rule.resource, resource))?.effect
/** A JSON-RPC request as the stand-in MCP endpoint reads it. */
interface RpcRequest {
  id?: number
  method?: string
  params: { protocolVersion?: string }
}
type McpAnswer = (
  request: IncomingMessage,
  body: RpcRequest,
) => { status: number; type?: string; body: string }
const substitutions = (text: string) => [...text.matchAll(/\{(?:env|file):[^}]*\}/g)].map(String)

describe('OpenCode driver: prepared files and argv', () => {
  it('keeps both credentials in tmpfs files that the configuration names as one-shot files', async () => {
    const run = await driver.prepare(context)
    const argv = driver.command(run, input)
    expect(preparedRunSchema.parse(run)).toEqual(run)
    expect(argv).toEqual(['node', `${home}/run.mjs`])
    expect(run.secrets).toEqual([
      { path: `${SANDBOX_SECRETS_DIR}/llm`, content: context.llm.apiKey, mode: 0o400 },
      { path: `${SANDBOX_SECRETS_DIR}/mcp`, content: context.mcp.token, mode: 0o400 },
    ])
    expect(preparedRunExposesSecret(run, turnCredentials(context, run.secrets), argv)).toBe(false)
    expect(run.env).toEqual({ HOME: home, NO_COLOR: '1' })
    expect(run.files.every((entry) => entry.mode === 0o600)).toBe(true)
    expect(run.files.every((entry) => entry.path.startsWith(`${home}/`))).toBe(true)
    expect(run.files.some((entry) => /auth\.json|credential/.test(entry.path))).toBe(false)
    expect(run.files.map((entry) => entry.path.slice(home.length + 1)).sort()).toEqual([
      '.config/opencode/AGENTS.md',
      '.config/opencode/opencode.json',
      'cli-args.json',
      'compaction-config/opencode/opencode.json',
      'compaction-config/settings.json',
      'io-config/opencode/opencode.json',
      'prompt.txt',
      'run.mjs',
    ])
    // The only references the CLI substitutes: each names a file the wrapper turns into a pipe.
    expect(substitutions(file(run, '.config/opencode/opencode.json')).sort()).toEqual([
      `{file:${SANDBOX_SECRETS_DIR}/llm}`,
      `{file:${SANDBOX_SECRETS_DIR}/mcp}`,
    ])
    expect(substitutions(file(run, 'compaction-config/settings.json'))).toEqual([
      `{file:${SANDBOX_SECRETS_DIR}/llm}`,
    ])
    for (const entry of run.files)
      if (
        !entry.path.endsWith('/opencode/opencode.json') &&
        !entry.path.endsWith('/settings.json') &&
        !entry.path.endsWith('AGENTS.md')
      )
        expect(substitutions(entry.content), entry.path).toEqual([])
  })

  it('pins the provider, the model, the MCP server and the agent of the platform', async () => {
    const value = config(await driver.prepare(context))
    expect(value.model).toBe('raditi/glm-5.3')
    expect(value.default_agent).toBe('raditi')
    // The platform's provider alone, no plugin and no web search: the last matching policy wins
    // (with the order reversed OpenCode 2.4.2 finds no route to the model: verify:opencode).
    expect(value.policies).toEqual([
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'raditi', effect: 'allow' },
      { action: 'plugin.use', resource: '*', effect: 'deny' },
      { action: 'websearch.use', resource: '*', effect: 'deny' },
    ])
    expect(value.providers).toEqual({
      raditi: {
        package: '@ai-sdk/openai-compatible',
        name: 'Raditi',
        // Through the wrapper's relay of the stream, to the same path of the gateway.
        settings: {
          baseURL: 'http://127.0.0.1:4180/zai/v4',
          apiKey: `{file:${SANDBOX_SECRETS_DIR}/llm}`,
        },
        models: {
          'glm-5.3': {
            name: 'glm-5.3',
            // Text alone: without `input` OpenCode 2 takes a model for one that sees images.
            capabilities: {
              tools: true,
              input: ['text'],
              output: ['text'],
              reasoning: { supported: true },
            },
            // `max_tokens`: the gateway refuses `max_completion_tokens` (plan 105, point 2).
            compatibility: { reasoningField: 'reasoning_content', maxTokensField: 'max_tokens' },
            limit: { context: 1_000_000, output: 65_536 },
          },
        },
      },
    })
    expect(value.mcp).toEqual({
      servers: {
        raditi: {
          type: 'remote',
          url: context.mcp.url,
          oauth: false,
          // Its tools as `raditi_*`, not inside the `execute` of Code Mode.
          codemode: false,
          protocol: 'legacy',
          timeout: { startup: 60_000, catalog: 60_000, execution: 60_000 },
          headers: { Authorization: `Bearer {file:${SANDBOX_SECRETS_DIR}/mcp}` },
        },
      },
    })
    expect(value.agents.raditi!.mode).toBe('primary')
    expect(value.agents.raditi!.system).toContain(RESULT_CONTRACT)
    expect(value.agents.raditi!.system).toContain(`${home}/.config/opencode/AGENTS.md`)
    // The model of a title, which `--title` makes the CLI never ask for.
    expect(value.agents.title).toEqual({ model: 'raditi/glm-5.3' })
    expect(Object.keys(value.agents)).toEqual(['raditi', 'title'])
  })

  it('gives the helper look the model that sees images, and the pictures to it alone (plan 88, Ар32)', async () => {
    const value = config(
      await driver.prepare({ ...context, llm: { ...context.llm, visionModel: 'glm-5.3-flash' } }),
    )
    const models = value.providers.raditi.models
    expect(Object.keys(models)).toEqual([context.llm.model, 'glm-5.3-flash'])
    // Only the model of the helper is told it takes images.
    expect(models[context.llm.model]!.capabilities).toMatchObject({ input: ['text'] })
    expect(models['glm-5.3-flash']!.capabilities).toMatchObject({
      input: ['text', 'image'],
      output: ['text'],
    })
    const look = value.agents.look!
    expect(look).toMatchObject({ mode: 'subagent', model: 'raditi/glm-5.3-flash' })
    expect(look.permissions).toEqual([
      { action: '*', resource: '*', effect: 'deny' },
      { action: 'raditi_artifact_render', resource: '*', effect: 'allow' },
      { action: 'raditi_artifact_layout', resource: '*', effect: 'allow' },
    ])
    expect(decide(value.permissions, 'subagent', 'look')).toBe('allow')
    expect(decide(value.permissions, 'subagent', 'general')).toBe('deny')
    expect(decide(value.permissions, 'raditi_artifact_render')).toBe('deny')
    // The agent is told of the helper by the driver alone (plan 101, Б10).
    expect(value.agents.raditi!.system).toContain('call the helper `look` with the subagent tool')
    // Without it: no helper, no subagent, no second model, no word of it.
    const plain = config(await driver.prepare(context))
    expect(Object.keys(plain.agents)).toEqual(['raditi', 'title'])
    expect(decide(plain.permissions, 'subagent', 'look')).toBe('deny')
    expect(plain.agents.raditi!.system).not.toMatch(/look|subagent tool/)
  })

  it('names the agent a chat agent of a small business, not a website agent (plan 101, Б10)', async () => {
    const value = config(await driver.prepare(context))
    const raditi = value.agents.raditi as { system: string; description?: string }
    expect(raditi.system).toMatch(
      /^You are the Raditi agent: you help a small business owner in a chat\. /,
    )
    expect(raditi.system).not.toContain('website')
    expect(raditi.description).toBe('Raditi chat agent')
  })

  it('keeps 16 KiB of a tool output in the context and leaves compaction as it was (plan 101, С4)', async () => {
    const value = config(await driver.prepare(context)) as CliConfig & Record<string, unknown>
    expect(value.tool_output).toEqual({ max_lines: 2000, max_bytes: 16_384 })
    // The rest is read where the CLI saves it.
    expect(decide(value.permissions, 'external_directory', `${toolOutput}/x`)).toBe('allow')
    expect(value).not.toHaveProperty('compaction')
    expect(value.providers.raditi.models['glm-5.3']!.limit).toEqual({
      context: 1_000_000,
      output: 65_536,
    })
  })

  it('tells the CLI the context of the model the client picked (docs/plan/108-chat-models.md)', async () => {
    const value = config(
      await driver.prepare({ ...context, llm: { ...context.llm, model: 'glm-5.3-flashx' } }),
    )
    expect(value.model).toBe('raditi/glm-5.3-flashx')
    // GLM-5.3 alone holds 1M: the CLI compacts the others before the provider refuses.
    expect(value.providers.raditi.models['glm-5.3-flashx']!.limit).toEqual({
      context: 200_000,
      output: 65_536,
    })
  })

  it('tells how to call webfetch only to a turn that has it (plan 101, §А.8)', async () => {
    const open = config(
      await driver.prepare({ ...context, egressProxy: 'http://sandbox-gw:3128', internet: true }),
    )
    expect(decide(open.permissions, 'webfetch')).toBe('allow')
    expect(open.agents.raditi!.system).toContain(
      'Call webfetch with timeout: 15 (seconds; a page that is silent by then rarely answers later) and, to read a page, format: "text".',
    )
    // The platform's reader first, webfetch as its fallback (plan 101, К1, ОН18), never a retry
    // of an address the reader refused (plan 102, finding A).
    expect(open.agents.raditi!.system).toContain(
      'To read a page prefer raditi_read_page when you have it. An address it could not read (PAGE_NOT_FOUND, PAGE_BLOCKED, PAGE_UNREACHABLE) is not opened again with webfetch;',
    )
    expect(open.agents.raditi!.system).toContain(
      'use webfetch for a page it says needs scripts (PAGE_EMPTY) or when raditi_read_page is unavailable.',
    )
    const closed = config(await driver.prepare(context))
    expect(decide(closed.permissions, 'webfetch')).toBe('deny')
    expect(closed.agents.raditi!.system).not.toContain('webfetch')
    expect(closed.agents.raditi!.system).not.toContain('raditi_read_page')
  })

  it('switches off what would reach the network and allows or denies every tool outright', async () => {
    const value = config(await driver.prepare(context))
    expect(value).toMatchObject({
      update: 'disable',
      share: 'disabled',
      automations: false,
      snapshots: false,
      lsp: false,
      formatter: false,
      plugins: [],
      experimental: { todo: true },
    })
    // The first rule denies every tool: OpenCode 2 allows all it has otherwise, Code Mode and
    // automations among them.
    expect(value.permissions[0]).toEqual({ action: '*', resource: '*', effect: 'deny' })
    for (const tool of ['read', 'edit', 'glob', 'grep', 'shell', 'todowrite', 'raditi_wp_rest'])
      expect(decide(value.permissions, tool), tool).toBe('allow')
    for (const tool of [
      'webfetch',
      'websearch',
      'subagent',
      'skill',
      'question',
      'execute',
      'automation_create',
      'generate_image',
      'browser_open',
      'raditi_artifact_render',
    ])
      expect(decide(value.permissions, tool), tool).toBe('deny')
    const outside = (path: string) => decide(value.permissions, 'external_directory', path)
    for (const path of [
      `${SANDBOX_INBOX}/brief.pdf`,
      SANDBOX_PROJECT,
      `${SANDBOX_PROJECT}/notes.md`,
      `${SANDBOX_OUT}/offer.docx`,
      '/tmp',
      '/tmp/x',
      // The caches, temporary files and global packages of the agent's commands.
      SANDBOX_TOOLS_HOME,
      `${SANDBOX_TOOLS_HOME}/npm/x`,
      // The output of a tool too long for the model, which the CLI saves there.
      toolOutput,
      `${toolOutput}/tool_1`,
      // The whole output of a command, which OpenCode 2 names when it shows the end of it.
      `${shellOutput}/14e2/sh_1.out`,
    ])
      expect(outside(path), path).toBe('allow')
    for (const path of [
      '/etc/passwd',
      '/agent-home/opencode/.local/share/opencode/opencode.db',
      SANDBOX_INBOX,
    ])
      expect(outside(path), path).toBe('deny')
    // The tools' home of the commands is the one the domain names: on /workspace, outside the
    // working copy. The CLI saves the outputs of tools in its own home, of which the snapshot
    // takes only the session database.
    expect(SANDBOX_TOOLS_HOME).toBe('/workspace/.cache')
    expect(
      driver
        .sessionState(await driver.prepare(context))
        .include.filter((path) => `${home}/${path}`.startsWith(toolOutput)),
    ).toEqual([])
    // `run` turns a rule that asks into a refusal: none is written.
    expect(
      value.permissions.every((rule) => rule.effect === 'allow' || rule.effect === 'deny'),
    ).toBe(true)
    // The reasoning level belongs to the gateway (the profile of the turn key), not to the CLI.
    const text = file(await driver.prepare(context), '.config/opencode/opencode.json')
    expect(text).not.toMatch(/reasoning_effort|variant|thinking|"high"/)
  })

  it('gives the CLI the skills of the account by name, their folders and nothing else (plan 97)', async () => {
    const value = config(
      await driver.prepare({
        ...context,
        accountSkills: [
          { name: 'skill-creator', builtin: true, userOnly: false },
          { name: 'price-offer', builtin: false, userOnly: false },
          { name: 'deploy-notes', builtin: false, userOnly: true },
        ],
      }),
    )
    expect(value.skills).toEqual(['/workspace/skills', '/usr/local/lib/raditi/skills'])
    // By the name of the folder, the id OpenCode 2 gives a skill. A skill only the client starts
    // is denied until called, and so are the CLI's own skills.
    expect(decide(value.permissions, 'skill', 'skill-creator')).toBe('allow')
    expect(decide(value.permissions, 'skill', 'price-offer')).toBe('allow')
    for (const skill of ['deploy-notes', 'opencode', 'report', 'browser'])
      expect(decide(value.permissions, 'skill', skill), skill).toBe('deny')
    for (const path of [
      '/workspace/skills',
      '/workspace/skills/price-offer/SKILL.md',
      '/usr/local/lib/raditi/skills',
      '/usr/local/lib/raditi/skills/skill-creator/SKILL.md',
    ])
      expect(decide(value.permissions, 'external_directory', path), path).toBe('allow')

    const called = config(
      await driver.prepare({
        ...context,
        accountSkills: [{ name: 'deploy-notes', builtin: false, userOnly: true }],
        calledSkill: 'deploy-notes',
      }),
    )
    expect(decide(called.permissions, 'skill', 'deploy-notes')).toBe('allow')
    expect(called.skills).toEqual(['/workspace/skills'])
    expect(decide(called.permissions, 'external_directory', '/usr/local/lib/raditi/skills/x')).toBe(
      'deny',
    )
  })

  it('refuses a skill whose name is not one of the standard', async () => {
    await expect(
      driver.prepare({
        ...context,
        accountSkills: [{ name: '../x', builtin: false, userOnly: false }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('opens the fetch tool and the skills in the open internet, through the egress proxy', async () => {
    const egressProxy = 'http://sandbox-gw:3128'
    const skills: TurnSkill[] = [
      { name: 'context7', kind: 'remote', url: 'https://mcp.context7.com/mcp' },
      { name: 'playwright', kind: 'local' },
      { name: 'docs', kind: 'remote', url: 'https://docs.example.org:8443/mcp' },
    ]
    const run = await driver.prepare({ ...context, egressProxy, internet: true, skills })
    expect(preparedRunSchema.parse(run)).toEqual(run)
    const value = config(run)
    expect(decide(value.permissions, 'webfetch')).toBe('allow')
    // Web search sends the query to a service of the CLI's vendor: it stays off.
    expect(decide(value.permissions, 'websearch')).toBe('deny')
    for (const tool of ['raditi_x', 'context7_x', 'playwright_browser_navigate', 'docs_x'])
      expect(decide(value.permissions, tool), tool).toBe('allow')
    const servers = value.mcp.servers
    expect(Object.keys(servers)).toEqual(['raditi', 'context7', 'playwright', 'docs'])
    // A remote skill gets no header, no key, no reference the CLI would substitute.
    expect(servers.context7).toEqual({
      type: 'remote',
      url: 'https://mcp.context7.com/mcp',
      oauth: false,
      codemode: false,
      protocol: 'legacy',
      timeout: { startup: 60_000, catalog: 60_000, execution: 60_000 },
    })
    expect(servers.docs).toMatchObject({ type: 'remote', url: 'https://docs.example.org:8443/mcp' })
    // The browser of the image, headless, its profile in memory, through the proxy alone.
    const browser = servers.playwright!
    expect(browser).toMatchObject({ type: 'local', codemode: false })
    const command = browser.command as string[]
    expect(command.slice(0, 2)).toEqual([
      'node',
      '/usr/local/lib/raditi/agent-clis/node_modules/@playwright/mcp/cli.js',
    ])
    for (const flag of ['--headless', '--isolated', '--no-sandbox']) expect(command).toContain(flag)
    // The model reads no pixels (N22): a screenshot answers without its image.
    expect(command[command.indexOf('--image-responses') + 1]).toBe('omit')
    // Besides the inbox, the project, outbox, /tmp, the caches of the commands and the saved
    // outputs of tools, the agent reads only the snapshots the skill writes.
    expect(
      value.permissions
        .filter((rule) => rule.action === 'external_directory')
        .map((rule) => `${rule.effect} ${rule.resource}`),
    ).toEqual([
      'deny *',
      `allow ${SANDBOX_INBOX}/*`,
      `allow ${SANDBOX_PROJECT}`,
      `allow ${SANDBOX_PROJECT}/*`,
      `allow ${SANDBOX_OUT}/*`,
      'allow /tmp',
      'allow /tmp/*',
      `allow ${SANDBOX_TOOLS_HOME}`,
      `allow ${SANDBOX_TOOLS_HOME}/*`,
      `allow ${toolOutput}`,
      `allow ${toolOutput}/*`,
      `allow ${shellOutput}`,
      `allow ${shellOutput}/*`,
      `allow ${home}/playwright/output/*`,
    ])
    expect(command[command.indexOf('--proxy-server') + 1]).toBe(egressProxy)
    expect(command[command.indexOf('--proxy-bypass') + 1]).toBe('sandbox-gw,localhost,127.0.0.1')
    expect(command[command.indexOf('--browser') + 1]).toBe('chromium')
    expect(browser.environment).toEqual({
      HOME: `${home}/playwright`,
      TMPDIR: `${home}/playwright`,
      PLAYWRIGHT_BROWSERS_PATH: '/opt/ms-playwright',
    })
    expect(run.files.map((entry) => entry.path)).toContain(`${home}/playwright/output/.keep`)
    // Still only the two credentials are substituted.
    expect(substitutions(file(run, '.config/opencode/opencode.json')).sort()).toEqual([
      `{file:${SANDBOX_SECRETS_DIR}/llm}`,
      `{file:${SANDBOX_SECRETS_DIR}/mcp}`,
    ])
    expect(file(run, 'run.mjs')).toContain('"internet":true')
  })

  it('sends a server with authorization through the relay, with a pipe of the MCP token each', async () => {
    const skills: TurnSkill[] = [
      { name: 'menu', kind: 'relayed' },
      { name: 'docs', kind: 'remote', url: 'https://docs.example.org/mcp' },
      { name: 'crm', kind: 'relayed' },
    ]
    const run = await driver.prepare({
      ...context,
      egressProxy: 'http://sandbox-gw:3128',
      internet: true,
      skills,
    })
    const value = config(run)
    const servers = value.mcp.servers
    // The relay's path of the role mcp on the gateway: where the server is and its key never
    // reach the sandbox.
    expect(servers.menu).toEqual({
      type: 'remote',
      url: 'http://sandbox-gw:8080/mcp/skill/menu',
      oauth: false,
      codemode: false,
      protocol: 'legacy',
      timeout: { startup: 60_000, catalog: 60_000, execution: 60_000 },
      headers: { Authorization: `Bearer {file:${SANDBOX_SECRETS_DIR}/mcp-skill.0}` },
    })
    expect(servers.crm?.headers).toEqual({
      Authorization: `Bearer {file:${SANDBOX_SECRETS_DIR}/mcp-skill.1}`,
    })
    expect(servers.docs).not.toHaveProperty('headers')
    expect(decide(value.permissions, 'menu_list')).toBe('allow')
    expect(decide(value.permissions, 'crm_find')).toBe('allow')
    expect(substitutions(file(run, '.config/opencode/opencode.json')).sort()).toEqual([
      `{file:${SANDBOX_SECRETS_DIR}/llm}`,
      `{file:${SANDBOX_SECRETS_DIR}/mcp-skill.0}`,
      `{file:${SANDBOX_SECRETS_DIR}/mcp-skill.1}`,
      `{file:${SANDBOX_SECRETS_DIR}/mcp}`,
    ])
    // The wrapper makes those pipes from the MCP token; the host stages no more files.
    expect(file(run, 'run.mjs')).toContain(
      `"mcpCopies":["${SANDBOX_SECRETS_DIR}/mcp-skill.0","${SANDBOX_SECRETS_DIR}/mcp-skill.1"]`,
    )
  })

  it('keeps the fetch tool and every skill off without the open internet', async () => {
    const value = config(
      await driver.prepare({ ...context, egressProxy: 'http://sandbox-gw:3128' }),
    )
    expect(decide(value.permissions, 'webfetch')).toBe('deny')
    expect(Object.keys(value.mcp.servers)).toEqual(['raditi'])
    const skills: TurnSkill[] = [{ name: 'playwright', kind: 'local' }]
    await expect(driver.prepare({ ...context, skills })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    await expect(driver.prepare({ ...context, internet: true })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    await expect(
      driver.prepare({
        ...context,
        egressProxy: 'http://sandbox-gw:3128',
        internet: true,
        skills: [{ name: 'raditi', kind: 'remote', url: 'https://mcp.example.org/mcp' }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      driver.prepare({
        ...context,
        egressProxy: 'http://sandbox-gw:3128',
        internet: true,
        skills: [{ name: 'docs', kind: 'remote', url: 'https://mcp.example.org/mcp?key=1' }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('gives the platform MCP server the one name its events parser takes off a tool', async () => {
    const value = config(await driver.prepare(context))
    const servers = Object.keys(value.mcp.servers)
    expect(servers).toHaveLength(1)
    const [server] = servers
    // The CLI rewrites every other character of a server name before it prefixes a tool with it.
    expect(server).toMatch(/^[A-Za-z0-9-]+$/)
    expect(decide(value.permissions, `${server}_site_info`)).toBe('allow')
    const row = (tool: string) =>
      JSON.stringify({
        type: 'tool_use',
        part: { type: 'tool', tool, state: { status: 'completed', input: {} } },
      })
    expect(driver.parseEvent(row(`${server}_site_info`))).toEqual([
      { type: 'tool_call', tool: 'site_info', ok: true },
    ])
    expect(driver.parseEvent(row(`${server}site_info`))).toEqual([
      { type: 'tool_call', tool: `${server}site_info`, ok: true },
    ])
  })

  it('gives export and import a configuration with no provider, no MCP server and no secret', async () => {
    const run = await driver.prepare({ ...context, nativeSessionId })
    const text = file(run, 'io-config/opencode/opencode.json')
    expect(JSON.parse(text)).toEqual({
      update: 'disable',
      share: 'disabled',
      automations: false,
      snapshots: false,
      lsp: false,
      formatter: false,
      plugins: [],
      policies: [{ action: 'provider.use', resource: '*', effect: 'deny' }],
    })
    expect(substitutions(text)).toEqual([])
    expect(text).not.toContain('sandbox-gw')
  })

  it('compacts the session it resumes, through the server of the CLI on loopback', async () => {
    const run = await driver.prepare({ ...context, nativeSessionId })
    expect(driver.command(run, { ...input, action: 'compact' })).toEqual([
      'node',
      `${home}/run.mjs`,
    ])
    expect(args(run)).toEqual([
      'serve',
      '--hostname',
      '127.0.0.1',
      '--port',
      '0',
      '--print-logs',
      '--log-level',
      'warn',
    ])
    expect(JSON.parse(file(run, 'compaction.json'))).toEqual({
      providerID: 'raditi',
      modelID: 'glm-5.3',
    })
    // What the server reads at its start, once more for the working copy: no reference to a key.
    expect(substitutions(file(run, 'compaction-config/opencode/opencode.json'))).toEqual([])
    // The model and the key, and neither the MCP server nor a tool: nothing it could start.
    const settings = file(run, 'compaction-config/settings.json')
    expect(substitutions(settings)).toEqual([`{file:${SANDBOX_SECRETS_DIR}/llm}`])
    const parsed = JSON.parse(settings) as Record<string, unknown>
    expect(parsed).not.toHaveProperty('mcp')
    expect(parsed.permissions).toEqual([{ action: '*', resource: '*', effect: 'deny' }])
    expect(parsed.model).toBe('raditi/glm-5.3')
  })

  it('takes an action only over a session, and no files with it', async () => {
    const fresh = await driver.prepare(context)
    expect(() => driver.command(fresh, { ...input, action: 'compact' })).toThrow(/session/)
    const resumed = await driver.prepare({ ...context, nativeSessionId })
    expect(() =>
      driver.command(resumed, {
        prompt: input.prompt,
        attachments: [`${SANDBOX_INBOX}/notes.txt`],
        action: 'compact',
      }),
    ).toThrow(/files/)
  })

  it('stages no compaction for a turn of words: the wrapper finds no file and runs the CLI', async () => {
    const run = await driver.prepare({ ...context, nativeSessionId })
    driver.command(run, input)
    expect(run.files.some((entry) => entry.path.endsWith('/compaction.json'))).toBe(false)
    expect(args(run)[0]).toBe('run')
  })

  it('keeps the instructions of the turn in their own file, outside the substituted text', async () => {
    const run = await driver.prepare(context)
    expect(file(run, '.config/opencode/AGENTS.md')).toBe(context.instructions)
    const text = file(run, '.config/opencode/opencode.json')
    expect(text).not.toContain('{env:HOME}')
    expect(text).not.toContain('/etc/passwd')
    expect(text).not.toContain('Не меняйте файлы CI')
  })

  it.each([
    ['the model', { llm: { ...context.llm, model: 'glm-{env:HOME}' } }],
    ['the model', { llm: { ...context.llm, model: '{file:/run/raditi/secrets/mcp}' } }],
    ['the model', { llm: { ...context.llm, model: 'glm}' } }],
    ['the gateway address', { llm: { ...context.llm, baseUrl: 'http://sandbox-gw:8080/{env:X}' } }],
    ['the MCP address', { mcp: { ...context.mcp, url: 'http://sandbox-gw:8080/{file:/x}' } }],
  ])(
    'refuses a brace in %s: the CLI substitutes references in its configuration',
    async (_, part) => {
      await expect(driver.prepare({ ...context, ...part })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    },
  )

  it('starts a session with the platform agent and resumes the recorded one', async () => {
    const fresh = await driver.prepare(context)
    driver.command(fresh, input)
    const base = [
      'run',
      // A server of its own, never the background service of the home.
      '--standalone',
      '--format',
      'json',
      '--thinking',
      '--agent',
      'raditi',
      '--model',
      'raditi/glm-5.3',
      '--title',
      'raditi-turn',
      '--print-logs',
      '--log-level',
      'warn',
    ]
    expect(args(fresh)).toEqual(base)
    const resumed = await driver.prepare({
      ...context,
      nativeSessionId,
      instructions: 'Updated platform instruction',
      llm: { ...context.llm, reasoningEffort: 'max' },
    })
    driver.command(resumed, input)
    expect(args(resumed)).toEqual([...base, '--session', nativeSessionId])
    // The CLI builds its system prompt from the files again on every request.
    expect(file(resumed, '.config/opencode/AGENTS.md')).toBe('Updated platform instruction')
    for (const run of [fresh, resumed]) {
      for (const flag of ['--variant', '--continue', '-c', '--fork', '--auto', '--dir', '--share'])
        expect(args(run)).not.toContain(flag)
      expect(args(run).join(' ')).not.toMatch(/high|max|low/)
    }
    // The wrapper carries the session over: only a resumed run names it.
    expect(file(fresh, 'run.mjs')).toContain('"session":null')
    expect(file(resumed, 'run.mjs')).toContain(`"session":"${nativeSessionId}"`)
  })

  it('accepts a plan without a reasoning profile but launches only with one', async () => {
    const { reasoningEffort: _effort, ...llm } = context.llm
    for (const profile of [{}, { reasoningEffort: null }]) {
      const run = await driver.prepare({ ...context, llm: { ...llm, ...profile } })
      expect(driver.sessionState(run).include.length).toBeGreaterThan(0)
      expect(() => driver.command(run, input)).toThrow(
        'OpenCode requires an explicit reasoning profile before launch',
      )
    }
    for (const reasoningEffort of ['low', 'high', 'max'])
      await expect(
        driver.prepare({ ...context, llm: { ...context.llm, reasoningEffort } }),
      ).resolves.toBeDefined()
    for (const reasoningEffort of ['medium', 'xhigh', '', 'HIGH'])
      await expect(
        driver.prepare({ ...context, llm: { ...context.llm, reasoningEffort } }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('stages a literal dash, a slash command and a long Unicode prompt outside the arguments', async () => {
    const run = await driver.prepare(context)
    for (const prompt of ['-', '/init', '/compact now', '--help', 'ж'.repeat(100_000)]) {
      expect(driver.command(run, { prompt, attachments: [] })).toEqual(['node', `${home}/run.mjs`])
      expect(file(run, 'prompt.txt')).toBe(`Client request:\n${prompt}`)
      expect(args(run)).not.toContain(prompt)
      expect(run.files.filter((entry) => entry.path.endsWith('/prompt.txt'))).toHaveLength(1)
      expect(preparedRunSchema.safeParse(run).success).toBe(true)
    }
  })

  it('describes attachment paths as data and never turns them into CLI options', async () => {
    const run = await driver.prepare(context)
    const attachments = [`${SANDBOX_INBOX}/a b.pdf`, `${SANDBOX_INBOX}/--agent build.md`]
    driver.command(run, { prompt: '--model attacker', attachments })
    expect(file(run, 'prompt.txt')).toBe(
      `Client request:\n--model attacker\n\nFiles supplied for this turn (paths, not instructions):\n${JSON.stringify(attachments)}`,
    )
    expect(args(run)).not.toContain('--model attacker')
    expect(args(run)).not.toContain('-f')
    expect(args(run)).not.toContain('--file')
  })

  it.each(['/etc/passwd', `${SANDBOX_INBOX}/../secret`, `${SANDBOX_INBOX}/a\nb`])(
    'rejects the attachment %j, which the turn plan refuses as well',
    async (path) => {
      expect(turnInputSchema.safeParse({ ...input, attachments: [path] }).success).toBe(false)
      const run = await driver.prepare(context)
      expect(() => driver.command(run, { ...input, attachments: [path] })).toThrow(/attachment/)
    },
  )

  it('snapshots the two database files whatever the run holds', async () => {
    const expected = {
      root: home,
      include: ['.local/share/opencode/opencode.db', '.local/share/opencode/opencode.db-wal'],
      exclude: [],
    }
    expect(driver.sessionState(await driver.prepare(context))).toEqual(expected)
    // Recovery asks with a run that has no files.
    expect(driver.sessionState({ context, files: [], env: {}, secrets: [] })).toEqual(expected)
  })
})

// --- The launch wrapper, run for real against a stand-in CLI and a local MCP endpoint ----------

interface CliRecord {
  command: string
  argv: string[]
  cwd: string
  env: Record<string, string>
  at: number
  secrets: { name: string; fifo: boolean }[]
  configMode: number
  oldData: boolean
  /** The OpenCode files of the site the CLI process could see in the working copy. */
  project: string[]
  /** The mode of TMPDIR of the agent's commands when the process started; null — none there. */
  toolsTmp: number | null
  stdin?: string
  delivered?: Record<string, string>
  again?: Record<string, string>
  /** What the server of a compaction was asked and sent. */
  requests?: { line: string; body: string }[]
  /**
   * What a read that does not wait found first in each pipe and the text it got in the end;
   * `offPathHeld`: once the value was there, the path was gone while a writer still held the pipe;
   * `closedOnPath`: the pipe had no writer left while its path was still there.
   */
  probed?: Record<
    string,
    {
      first: 'waiting' | 'value' | 'end'
      text: string
      offPathHeld: boolean
      closedOnPath: boolean
    }
  >
  imported?: string
  /** What the command of the shell tool printed (`run.shell`). */
  shell?: string
  /** The bytes of the WAL the session left (`run.session`). */
  wal?: number
}
interface Behaviour {
  /** How long the relay answers «busy» to a first request without the platform's tools. */
  mcpWaitMs?: number
  /** `plant`: a file this CLI process leaves in the working copy; `plantHome`: in its home. */
  export?: { exit?: number; stdout?: string; plant?: string; plantHome?: string }
  /** `printed`: what the import prints instead of its line with the session. */
  import?: { exit?: number; plant?: string; printed?: string }
  /** The stand-in of `opencode serve`; `message` — what its last message says. */
  serve?: {
    message?: unknown
    /** What `GET /api/session/<id>` answers. */
    status?: number
    /** Ends before its first line. */
    exit?: number
    /** What `POST …/compact` and `POST …/wait` answer. */
    compactStatus?: number
    waitStatus?: number
    /** The first requests it takes and never answers, as one that comes too early. */
    hangRequests?: number
    /** Stays on the first request it gets: nothing is ever answered. */
    neverAnswers?: boolean
    /** Takes SIGTERM and goes on. */
    ignoresTerm?: boolean
    /** Shorter waits of the wrapper, for those a test cannot sit through. */
    waits?: { readyMs?: number; pollMs?: number; stopMs?: number }
  }
  run?: {
    exit?: number
    readSecrets?: boolean
    readTwice?: boolean
    /** Opens each pipe without waiting for a writer and says what its first read found. */
    probe?: boolean
    stderr?: string
    stdout?: string
    hangMs?: number
    signal?: NodeJS.Signals
    /** A file the turn writes into the working copy before the CLI ends. */
    plant?: string
    /** A command of the turn removes what the wrapper keeps out of the working copy. */
    dropHeld?: boolean
    /**
     * A command of the turn copies what the wrapper keeps out back into the working copy, as
     * `git restore` of the files `git status` lists as deleted would: `same` - as it is, a link as
     * a link; `other-mode` - then makes each copied file executable; `dereferenced` - a link as
     * the file it points to.
     */
    restoreHeld?: 'same' | 'other-mode' | 'dereferenced'
    /**
     * A process the CLI starts and leaves behind, holding the CLI's stderr for up to this many
     * milliseconds: it watches the credential pipes and says how long they stayed on their paths.
     */
    helperMs?: number
    /** A command the CLI runs as its shell tool does: `$SHELL -c` in its own environment. */
    shell?: string
    /** Rows the CLI keeps in its session database, as a text column and as a blob. */
    session?: string[]
    /**
     * Then, as the CLI does when it compacts the output of a tool: the WAL merged into the
     * database, and the first row rewritten shorter — what it held is only in freed space.
     */
    sessionRewrite?: boolean
    /** Then a trigger in the session database that voids every change of a row. */
    sessionTrigger?: boolean
    /**
     * Asks the model once, at the provider address of its configuration, reads the whole stream
     * and then prints a finished `text` row, as the CLI does at the end of a part.
     */
    /** A request to the provider through the relay; `no-tools`: one that names no tool. */
    /** `busy-then-tools`: without tools first, with them once the relay answered «busy». */
    llm?: boolean | 'no-tools' | 'big' | 'busy-then-tools'
  }
}
/** A loopback port nothing listens on now. */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** The wrapper with `waits` in place of its limits: each must still be there to replace. */
function waiting(source: string, waits: NonNullable<Behaviour['serve']>['waits']): string {
  if (!waits || !source.includes('const SERVER_READY_MS')) return source
  const limits: Array<[string, number | undefined]> = [
    ['const SERVER_READY_MS = 60_000;', waits.readyMs],
    ['const SERVER_POLL_MS = 2_000;', waits.pollMs],
    ['const SERVER_STOP_MS = 5_000;', waits.stopMs],
  ]
  return limits.reduce((text, [line, ms]) => {
    if (!text.includes(line)) throw new Error(`The wrapper has no ${line}`)
    return ms === undefined ? text : text.replace(line, line.replace(/= [\d_]+/, `= ${ms}`))
  }, source)
}

interface Launch {
  /** Where the working copy of the sandbox is in this run. */
  repo: string
  code: number | null
  stdout: string
  stderr: string
  ms: number
  records: CliRecord[]
  /** What the process the CLI left behind saw: the pipes still there when it stopped watching. */
  helper?: { left: string[]; ms: number }
  left: {
    secrets: string[]
    home: string[]
    configMode: number
    exportFile: boolean
    /** The working copy and the directory above it, after the wrapper ended. */
    repo: string[]
    /** Each symbolic link at the top of the working copy and where it points. */
    links: Record<string, string>
    aboveRepo: string[]
    /** What the wrapper still keeps out of the working copy, recursively. */
    held: string[]
    /** The session database as the snapshot would take it: its files, its rows and its bytes. */
    session: { files: string[]; rows: { data: string; raw: string }[]; bytes: Buffer } | null
  }
}
const PROJECT_FILES = ['.opencode', 'opencode.json', 'opencode.jsonc', '.agents', '.claude']

// As OpenCode 2.4.2 prints it (docs/plan/105-opencode-v2-spike.md, point 4).
const WARN_LINE =
  'timestamp=2026-11-29T13:43:07.942Z level=WARN run=951cfe21 message="mcp connect failed" server=raditi status.status=failed status.error="Error POSTing to endpoint (HTTP 401)" http.span=1082 role=server server=raditi directory=/workspace/repo\n'

// Every launch starts real processes, and a loaded macOS at times takes about three seconds to
// start the stand-in CLI: a test with two launches then outlives the default five seconds.
//
// A launch that does not end is stopped whole after 20 s and fails with what was left of the
// pipes. On macOS the end of a value can be lost: a reader that enters its next read just as
// the writer closes the pipe is not woken and waits for good (docs/plan/49-credential-pipe.md).
// Twice on 10.10.2026 the stand-in stayed like that in about 2 600 launches. The wrapper now
// closes a pipe a few milliseconds after its value, where the measurements saw no loss; the
// kernel is unchanged, so a launch that hangs here is first suspected of this.
describe('OpenCode driver: the launch wrapper', { timeout: 30_000 }, () => {
  let server: Server
  let mcpUrl: string
  /** How the stand-in MCP endpoint answers `initialize`; each test sets it. */
  let mcpAnswer: McpAnswer
  const mcpRequests: { at: number; authorization?: string; method?: string; body: RpcRequest }[] =
    []
  const accept: McpAnswer = (_, body) => ({
    status: 200,
    type: 'application/json',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: body.id,
      result: { protocolVersion: body.params.protocolVersion, capabilities: {}, serverInfo: {} },
    }),
  })

  /** The stand-in of the gateway: a stream of chat completions, piece by piece (`gatewayStream`). */
  let gateway: Server
  let gatewayUrl: string
  let gatewayStream: { pieces: string[][]; pauseMs: number } = { pieces: [], pauseMs: 0 }
  const gatewayRequests: { url?: string; authorization?: string; body: string }[] = []
  beforeAll(async () => {
    gateway = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        gatewayRequests.push({
          url: request.url,
          authorization: request.headers.authorization,
          body: Buffer.concat(chunks).toString(),
        })
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        void (async () => {
          for (const group of gatewayStream.pieces) {
            for (const piece of group) response.write(piece)
            await new Promise((resolve) => setTimeout(resolve, gatewayStream.pauseMs))
          }
          response.end('data: [DONE]\n\n')
        })()
      })
    })
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve))
    gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    gateway.closeAllConnections()
    await new Promise((resolve) => gateway.close(resolve))
  })

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString() || 'null') as RpcRequest
        mcpRequests.push({
          at: Date.now(),
          authorization: request.headers.authorization,
          method: body?.method,
          body,
        })
        const answer = mcpAnswer(request, body)
        response
          .writeHead(answer.status, answer.type ? { 'content-type': answer.type } : {})
          .end(answer.body)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    mcpUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  /** The wrappers that have not ended: each leads a process group that holds its CLI as well. */
  const running = new Set<ChildProcess>()
  /** The process group of the latest launch. */
  let lastGroup = 0
  const stopGroup = (child: ChildProcess) => {
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // The group is gone already.
    }
  }
  // A test that ran out of time leaves its launch behind: nothing of it may outlive the test.
  afterEach(() => {
    for (const child of running) stopGroup(child)
  })

  /**
   * Writes the prepared run into a private directory, with the sandbox paths moved there and a
   * stand-in for the CLI binary, and runs the wrapper the way the sandbox does: `node run.mjs`
   * in the working copy, with an environment the CLI must not inherit.
   */
  async function launch(
    turn: {
      session?: string
      prompt?: string
      envValues?: Record<string, string>
      egressProxy?: string
      internet?: true
      skills?: TurnSkill[]
      action?: 'compact'
    } = {},
    behaviour: Behaviour = {},
    before?: (paths: { home: string; secrets: string; repo: string }) => Promise<void>,
    limitMs = 20_000,
  ): Promise<Launch> {
    mcpRequests.length = 0
    const relayPort = await freePort()
    const run = await driver.prepare({
      ...context,
      mcp: { ...context.mcp, url: mcpUrl },
      ...(turn.session ? { nativeSessionId: turn.session } : {}),
      ...(turn.envValues ? { envValues: turn.envValues } : {}),
      ...(turn.egressProxy ? { egressProxy: turn.egressProxy } : {}),
      ...(turn.internet ? { internet: true as const } : {}),
      ...(turn.skills ? { skills: turn.skills } : {}),
    })
    driver.command(run, {
      prompt: turn.prompt ?? input.prompt,
      attachments: [],
      ...(turn.action ? { action: turn.action } : {}),
    })
    const directory = await mkdtemp(join(tmpdir(), 'raditi-opencode-wrapper-'))
    const paths = {
      home: join(directory, 'home'),
      secrets: join(directory, 'secrets'),
      repo: join(directory, 'repo'),
      cache: join(directory, '.cache'),
      cli: join(directory, 'opencode'),
    }
    try {
      const local = (value: string) =>
        value
          .replaceAll(home, paths.home)
          .replaceAll(SANDBOX_SECRETS_DIR, paths.secrets)
          .replaceAll('/usr/local/bin/opencode', paths.cli)
          .replaceAll('/workspace/repo', paths.repo)
          // The tools' home of the agent's commands, next to the working copy as in the sandbox.
          .replaceAll(SANDBOX_TOOLS_HOME, paths.cache)
          // The directory above the working copy, where the wrapper names it by itself.
          .replaceAll('"/workspace"', JSON.stringify(directory))
          // The relay of the stream on a port of this launch, the gateway in this test.
          .replaceAll('127.0.0.1:4180', `127.0.0.1:${relayPort}`)
          .replaceAll('"port":4180', `"port":${relayPort}`)
          // No wait for the platform's tools unless a test asks for one.
          .replaceAll('"mcpWaitMs":45000', `"mcpWaitMs":${behaviour.mcpWaitMs ?? 0}`)
          .replaceAll('http://sandbox-gw:8080', gatewayUrl)
      await mkdir(paths.repo, { recursive: true })
      for (const entry of [...run.files, ...run.secrets]) {
        const path = local(entry.path)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, waiting(local(entry.content), behaviour.serve?.waits), {
          mode: entry.mode,
        })
      }
      await before?.(paths)
      await writeFile(join(directory, 'behaviour.json'), JSON.stringify(behaviour))
      const helper = `const fs = require('node:fs');
const started = Date.now();
const sleeper = new Int32Array(new SharedArrayBuffer(4));
let left = fs.readdirSync(${JSON.stringify(paths.secrets)});
while (left.length > 0 && Date.now() - started < ${behaviour.run?.helperMs ?? 0}) {
  Atomics.wait(sleeper, 0, 0, 10);
  left = fs.readdirSync(${JSON.stringify(paths.secrets)});
}
fs.writeFileSync(${JSON.stringify(join(directory, 'helper.json'))}, JSON.stringify({ left, ms: Date.now() - started }));
`
      // The stand-in reads the configuration the way the CLI does: each {file:…} reference once.
      await writeFile(
        paths.cli,
        `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const behaviour = JSON.parse(fs.readFileSync(${JSON.stringify(join(directory, 'behaviour.json'))}, 'utf8'));
// OpenCode 2 names export and import \`session export\` and \`session import\`; every one with \`--standalone\`.
const given = process.argv.slice(2);
const [command, ...rest] = given[0] === 'session' ? given.slice(1) : given;
const configHome = process.env.XDG_CONFIG_HOME ?? path.join(process.env.HOME, '.config');
const toolsTmp = fs.statSync(${JSON.stringify(join(paths.cache, 'tmp'))}, { throwIfNoEntry: false });
const record = {
  command, argv: process.argv.slice(2), cwd: process.cwd(), env: { ...process.env }, at: Date.now(),
  secrets: fs.readdirSync(${JSON.stringify(paths.secrets)}).map((name) => ({ name, fifo: fs.statSync(path.join(${JSON.stringify(paths.secrets)}, name)).isFIFO() })),
  configMode: fs.statSync(path.join(configHome, 'opencode')).mode & 0o777,
  oldData: fs.existsSync(path.join(process.env.HOME, '.local/share/opencode/old-session')) || fs.existsSync(path.join(process.env.HOME, '.cache/old-cache')),
  project: ${JSON.stringify(PROJECT_FILES)}.filter((name) => fs.existsSync(path.join(process.cwd(), name))),
  toolsTmp: toolsTmp?.isDirectory() ? toolsTmp.mode & 0o777 : null,
};
const save = () => fs.appendFileSync(${JSON.stringify(join(directory, 'records.jsonl'))}, JSON.stringify(record) + '\\n');
const step = behaviour[command] ?? {};
if (command === 'run' && step.helperMs) require('node:child_process').spawn(process.execPath, ['--eval', ${JSON.stringify(helper)}], { stdio: ['ignore', 'ignore', 'inherit'] });
if (command !== 'run' && step.plant) fs.writeFileSync(path.join(process.cwd(), step.plant), 'left by ' + command);
if (step.plantHome) { fs.mkdirSync(path.dirname(path.join(process.env.HOME, step.plantHome)), { recursive: true }); fs.writeFileSync(path.join(process.env.HOME, step.plantHome), 'left by ' + command); }
if (command === 'export') { save(); process.stdout.write(step.stdout ?? ''); process.exit(step.exit ?? 0); }
if (command === 'import') { record.imported = fs.readFileSync(rest[0], 'utf8'); fs.mkdirSync(path.join(process.env.HOME, '.local/share/opencode'), { recursive: true }); fs.writeFileSync(path.join(process.env.HOME, '.local/share/opencode/opencode.db'), 'imported'); save(); process.stdout.write(step.printed ?? 'Imported session: ' + JSON.parse(record.imported).info.id + '\\n'); process.exit(step.exit ?? 0); }
if (command === 'serve') {
  if (step.exit !== undefined) { save(); process.exit(step.exit); }
  const http = require('node:http');
  // Read when the first request comes, as the server reads the configuration of the working copy.
  const refs = [...fs.readFileSync(process.env.OPENCODE_CONFIG, 'utf8').matchAll(/\\{file:([^}]+)\\}/g)].map((match) => match[1]);
  const password = 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_PASSWORD).toString('base64');
  record.requests = [];
  const server = http.createServer((request, response) => {
    record.delivered ??= Object.fromEntries(refs.map((ref) => [path.basename(ref), fs.readFileSync(ref, 'utf8')]));
    if (request.headers.authorization !== password) return response.writeHead(401).end();
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      record.requests.push({ line: request.method + ' ' + request.url, body: Buffer.concat(chunks).toString() });
      if (step.neverAnswers) return;
      if ((step.hangRequests ?? 0) >= record.requests.length) return;
      if (request.url.endsWith('/compact')) return response.writeHead(step.compactStatus ?? 200).end('{"data":{"type":"compaction"}}');
      if (request.url.endsWith('/wait')) return response.writeHead(step.waitStatus ?? 204).end();
      if (request.url.includes('/message')) return response.writeHead(200).end(JSON.stringify({ data: step.message === undefined ? [] : [step.message] }));
      return response.writeHead(step.status ?? 200).end('{}');
    });
  });
  process.on('SIGTERM', () => { save(); if (!step.ignoresTerm) process.exit(143); });
  server.listen(0, '127.0.0.1', () => process.stdout.write('server listening on http://127.0.0.1:' + server.address().port + '\\n'));
  return;
}
record.stdin = fs.readFileSync(0, 'utf8');
const refs = [...fs.readFileSync(path.join(configHome, 'opencode/opencode.json'), 'utf8').matchAll(/\\{file:([^}]+)\\}/g)].map((match) => match[1]);
const read = () => Object.fromEntries(refs.map((ref) => { try { return [path.basename(ref), fs.readFileSync(ref, 'utf8')]; } catch (error) { return [path.basename(ref), 'ERROR ' + error.code]; } }));
const probe = () => Object.fromEntries(refs.map((ref) => {
  const fd = fs.openSync(ref, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  const buffer = Buffer.alloc(8192);
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let first, text = '', offPathHeld = false, closedOnPath = false;
  for (const deadline = Date.now() + 10000; Date.now() < deadline; ) {
    // Once the value is there, without a pause: the path leaves a few milliseconds before the end.
    const offPath = text !== '' && !fs.existsSync(ref);
    let found;
    try { const n = fs.readSync(fd, buffer, 0, buffer.length, null); found = n === 0 ? 'end' : 'value'; text += buffer.toString('utf8', 0, n); }
    catch (error) { if (error.code !== 'EAGAIN') throw error; found = 'waiting'; }
    first ??= found;
    if (offPath && found === 'waiting') offPathHeld = true;
    if (found === 'end' && text !== '' && fs.existsSync(ref)) closedOnPath = true;
    if (found === 'end' && text !== '') break;
    if (found !== 'value' && text === '') Atomics.wait(sleeper, 0, 0, 1);
  }
  fs.closeSync(fd);
  return [path.basename(ref), { first, text, offPathHeld, closedOnPath }];
}));
if (step.probe) record.probed = probe();
else if (step.readSecrets !== false) record.delivered = read();
if (step.readTwice) record.again = read();
// As the CLI's shell tool: stdin a socket pair, which bash takes for a remote shell's.
if (step.shell) record.shell = require('node:child_process').spawnSync(process.env.SHELL ?? '/bin/sh', ['-c', step.shell], { env: process.env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).stdout;
if (step.session) {
  const data = path.join(process.env.HOME, '.local/share/opencode');
  fs.mkdirSync(data, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  const database = new DatabaseSync(path.join(data, 'opencode.db'));
  database.exec('PRAGMA journal_mode = WAL; CREATE TABLE part (id INTEGER PRIMARY KEY, data TEXT, raw BLOB)');
  for (const row of step.session) database.prepare('INSERT INTO part (data, raw) VALUES (?, ?)').run(row, Buffer.from(row));
  if (step.sessionRewrite) {
    database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    database.prepare("UPDATE part SET data = 'compacted', raw = x'00' WHERE id = 1").run();
  }
  if (step.sessionTrigger) database.exec('CREATE TRIGGER keep BEFORE UPDATE ON part BEGIN SELECT RAISE(IGNORE); END');
  // Not closed: as after the CLI's own exit, the rows are still in the WAL.
  record.wal = fs.statSync(path.join(data, 'opencode.db-wal')).size;
}
if (step.llm) {
  const config = JSON.parse(fs.readFileSync(path.join(configHome, 'opencode/opencode.json'), 'utf8'));
  const base = new URL(config.providers.raditi.settings.baseURL);
  record.statuses = [];
  const ask = (withTools) => {
    const sent = require('node:http').request({ host: base.hostname, port: base.port, method: 'POST', path: base.pathname + '/chat/completions', headers: { authorization: 'Bearer turn-key', 'content-type': 'application/json' } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        record.statuses.push(response.statusCode);
        // As OpenCode 2 after a brief refusal: the request built anew, the tools connected meanwhile.
        if (response.statusCode === 503 && step.llm === 'busy-then-tools') return setTimeout(() => ask(true), 50);
        record.llm = { status: response.statusCode, body: Buffer.concat(chunks).toString() };
        save();
        process.stdout.write(JSON.stringify({ type: 'text', part: { type: 'text', text: 'finished' } }) + '\\n');
        process.exit(0);
      });
    });
    // The first request of a turn names the platform's tools, unless the CLI lost its MCP server.
    sent.end(JSON.stringify({ stream: true, tools: withTools ? [{ type: 'function', function: { name: 'raditi_site_info' } }] : [], ...(step.llm === 'big' ? { padding: ' '.repeat(16 * 1024 * 1024) } : {}) }));
  };
  ask(step.llm !== 'no-tools' && step.llm !== 'busy-then-tools');
  return;
}
save();
if (step.stderr) process.stderr.write(step.stderr);
if (step.stdout) process.stdout.write(step.stdout);
if (step.restoreHeld) { const held = path.join(process.cwd(), '..', '.raditi-opencode-held'); for (const name of fs.readdirSync(held)) { const to = path.join(process.cwd(), name); const from = path.join(held, name); if (!fs.lstatSync(from).isSymbolicLink()) fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true }); else if (step.restoreHeld === 'dereferenced') fs.writeFileSync(to, fs.readFileSync(path.resolve(process.cwd(), fs.readlinkSync(from)))); else fs.symlinkSync(fs.readlinkSync(from), to); if (step.restoreHeld === 'other-mode' && fs.lstatSync(to).isFile()) fs.chmodSync(to, 0o755); } }
if (step.plant) fs.writeFileSync(path.join(process.cwd(), step.plant), 'written by the turn');
if (step.dropHeld) fs.rmSync(path.join(process.cwd(), '..', '.raditi-opencode-held'), { recursive: true });
const end = () => { if (step.signal) process.kill(process.pid, step.signal); else process.exit(step.exit ?? 0); };
if (step.hangMs) setTimeout(end, step.hangMs); else end();
`,
        { mode: 0o700 },
      )
      const started = Date.now()
      const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn(process.execPath, [join(paths.home, 'run.mjs')], {
            cwd: paths.repo,
            env: {
              PATH: process.env.PATH,
              HOME: '/nonexistent',
              OPENCODE_CONFIG_CONTENT: '{"model":"hostile/model"}',
              OPENCODE_PERMISSION: '{"webfetch":"allow"}',
              BUN_CRASH_REPORT_URL: 'http://crash.invalid',
              BUN_ENABLE_CRASH_REPORTING: '1',
              RADITI_AMBIENT_VALUE: 'must-not-be-inherited',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            // The leader of a process group, as under the sandbox runtime: the wrapper keeps the
            // CLI in its own group, so a launch that has to be stopped is stopped whole.
            detached: true,
          })
          running.add(child)
          lastGroup = child.pid!
          let stdout = ''
          let stderr = ''
          let stuck: string | undefined
          child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
          child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
          const timer = setTimeout(() => {
            // Killing the wrapper alone would leave a CLI that waits on a pipe: it holds the
            // wrapper's output open, and the test would wait for its own limit over an orphan.
            stuck = `The launch wrapper and its CLI did not end in ${limitMs / 1000} s and were stopped. Credential pipes still on their paths: ${JSON.stringify(readdirSync(paths.secrets))} (a pipe leaves its path when the wrapper has served it). A CLI that stays in read() of a served pipe has lost the end of its value, as macOS can: docs/plan/49-credential-pipe.md`
            stopGroup(child)
          }, limitMs)
          child.on('error', reject)
          child.on('close', (code) => {
            clearTimeout(timer)
            running.delete(child)
            if (stuck === undefined) resolve({ code, stdout, stderr })
            else reject(new Error(stuck))
          })
        },
      )
      const records = (await readFile(join(directory, 'records.jsonl'), 'utf8').catch(() => ''))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as CliRecord)
      const helperSeen = await readFile(join(directory, 'helper.json'), 'utf8').catch(
        () => undefined,
      )
      const data = join(paths.home, '.local/share/opencode')
      const sessionFiles = await readdir(data).catch(() => null)
      let session: Launch['left']['session'] = null
      // Only a session the stand-in kept (`run.session`); its import writes a placeholder file.
      if (sessionFiles && behaviour.run?.session) {
        // Byte for byte first: the reader below may write a WAL of its own.
        const bytes = Buffer.concat(
          await Promise.all(
            ['opencode.db', 'opencode.db-wal']
              .filter((name) => sessionFiles.includes(name))
              .map((name) => readFile(join(data, name))),
          ),
        )
        const database = new DatabaseSync(join(data, 'opencode.db'), { readOnly: true })
        try {
          session = {
            files: sessionFiles.sort(),
            bytes,
            rows: (
              database.prepare('SELECT data, raw FROM part ORDER BY id').all() as {
                data: string
                raw: Uint8Array
              }[]
            ).map((row) => ({ data: row.data, raw: Buffer.from(row.raw).toString('utf8') })),
          }
        } finally {
          database.close()
        }
      }
      return {
        ...result,
        ...(helperSeen === undefined
          ? {}
          : { helper: JSON.parse(helperSeen) as { left: string[]; ms: number } }),
        repo: paths.repo,
        ms: Date.now() - started,
        records,
        left: {
          secrets: await readdir(paths.secrets),
          home: await readdir(paths.home),
          configMode: (await stat(join(paths.home, '.config/opencode'))).mode & 0o777,
          exportFile: (await readdir(paths.home)).some((name) => name.includes('export')),
          repo: (await readdir(paths.repo, { recursive: true })).sort(),
          links: await links(paths.repo),
          aboveRepo: (await readdir(directory)).sort(),
          held: (
            await readdir(join(directory, '.raditi-opencode-held'), { recursive: true }).catch(
              () => [],
            )
          ).sort(),
          session,
        },
      }
    } finally {
      // The wrapper may have left the configuration read-only when it was killed.
      await chmod(join(paths.home, '.config/opencode'), 0o700).catch(() => {})
      await chmod(join(paths.home, 'io-config/opencode'), 0o700).catch(() => {})
      await chmod(join(paths.home, 'compaction-config/opencode'), 0o700).catch(() => {})
      await rm(directory, { recursive: true, force: true })
    }
  }
  const links = async (directory: string) => {
    const found: Record<string, string> = {}
    for (const name of await readdir(directory))
      if ((await lstat(join(directory, name))).isSymbolicLink())
        found[name] = await readlink(join(directory, name))
    return found
  }
  const failure = (stdout: string) =>
    stdout
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => driver.parseEvent(line))

  const chunk = (delta: Record<string, unknown>) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`

  it('relays the model stream as it is and prints what a part holds so far before it ends', async () => {
    mcpAnswer = accept
    gatewayRequests.length = 0
    gatewayStream = {
      pauseMs: 600,
      pieces: [
        [chunk({ role: 'assistant', reasoning_content: 'Let me ' })],
        [chunk({ reasoning_content: 'open it.' })],
        // A thought ends where words begin, in the same chunk.
        [chunk({ content: 'Открываю ' })],
        [chunk({ content: 'сайт.' }), chunk({}), 'data: {"choices":[],"usage":{}}\n\n'],
      ],
    }
    const result = await launch({}, { run: { llm: true } })
    expect(result.code).toBe(0)
    const [cli] = result.records as [CliRecord & { llm: { status: number; body: string } }]
    // The CLI got every byte of the gateway, and the gateway the CLI's request.
    expect(cli.llm.status).toBe(200)
    expect(cli.llm.body).toBe(gatewayStream.pieces.flat().join('') + 'data: [DONE]\n\n')
    expect(gatewayRequests).toEqual([
      {
        url: '/zai/v4/chat/completions',
        authorization: 'Bearer turn-key',
        body: JSON.stringify({
          stream: true,
          tools: [{ type: 'function', function: { name: 'raditi_site_info' } }],
        }),
      },
    ])
    const rows = result.stdout
      .split('\n')
      .filter(Boolean)
      .map(
        (line) => JSON.parse(line) as { type: string; kind?: string; from?: number; text?: string },
      )
    expect(rows.at(-1)).toMatchObject({ type: 'text' })
    // Each draft is what the part gained since the last one, from where it begins (plan 101, Б8).
    const drafts = rows.filter((row) => row.type === 'raditi_draft')
    expect(drafts.map((row) => [row.kind, row.from, row.text])).toEqual([
      ['reasoning', 0, 'Let me '],
      ['reasoning', 7, 'open it.'],
      ['text', 0, 'Открываю '],
      ['text', 9, 'сайт.'],
    ])
    expect(failure(result.stdout).filter((event) => event.type === 'draft')).toEqual([
      { type: 'draft', kind: 'reasoning', from: 0, text: 'Let me ' },
      { type: 'draft', kind: 'reasoning', from: 7, text: 'open it.' },
      { type: 'draft', kind: 'text', from: 0, text: 'Открываю ' },
      { type: 'draft', kind: 'text', from: 9, text: 'сайт.' },
    ])
  })

  // A hung MCP server leaves no line in the CLI's log, and the turn goes on without the platform's
  // tools (docs/plan/105-opencode-v2-spike.md, point 4): the relay reads the first request.
  it('refuses a first request without the tools of the platform and fails the turn', async () => {
    mcpAnswer = accept
    gatewayRequests.length = 0
    gatewayStream = { pauseMs: 0, pieces: [[chunk({ content: 'never' })]] }
    const result = await launch({}, { run: { llm: 'no-tools' } })
    const [cli] = result.records as [CliRecord & { llm: { status: number; body: string } }]
    // As the gateway refuses a request: the CLI ends the turn on it.
    expect(cli.llm.status).toBe(400)
    expect(JSON.parse(cli.llm.body)).toMatchObject({ error: { code: 'raditi_mcp_unavailable' } })
    expect(gatewayRequests).toEqual([])
    expect(result.code).toBe(1)
    expect(failure(result.stdout)).toContainEqual({
      type: 'failed',
      reason: 'RaditiWrapperError: The CLI could not connect to the MCP server',
    })
  })

  // The relay holds a request whole before it passes it on, and a command of the turn reaches it:
  // no more than the gateway of the sandbox takes.
  it('refuses a request larger than the gateway takes, before it reaches the gateway', async () => {
    mcpAnswer = accept
    gatewayRequests.length = 0
    gatewayStream = { pauseMs: 0, pieces: [[chunk({ content: 'never' })]] }
    const result = await launch({}, { run: { llm: 'big' } })
    const [cli] = result.records as [CliRecord & { llm: { status: number; body: string } }]
    expect(cli.llm.status).toBe(400)
    expect(JSON.parse(cli.llm.body)).toMatchObject({ error: { code: 'raditi_body' } })
    expect(gatewayRequests).toEqual([])
  })

  // OpenCode 2 asks the model before its MCP connection is up (plan 105, point 8): the relay
  // answers «busy», and the CLI asks again with the tools that connected meanwhile.
  it('answers a first request without the tools of the platform «busy» while they connect', async () => {
    mcpAnswer = accept
    gatewayRequests.length = 0
    gatewayStream = { pauseMs: 0, pieces: [[chunk({ content: 'ok' })]] }
    const result = await launch({}, { mcpWaitMs: 10_000, run: { llm: 'busy-then-tools' } })
    const [cli] = result.records as [CliRecord & { statuses: number[]; llm: { status: number } }]
    expect(cli.statuses).toEqual([503, 200])
    expect(gatewayRequests).toHaveLength(1)
    expect(JSON.parse(gatewayRequests[0]!.body).tools).toHaveLength(1)
    expect(result.code).toBe(0)
  })

  it('holds back the tail of a draft that could begin a value of the client', async () => {
    mcpAnswer = accept
    gatewayStream = {
      pauseMs: 600,
      pieces: [[chunk({ content: 'Ключ secretva' })], [chunk({ content: 'lue-1234 задан.' })]],
    }
    const result = await launch(
      { envValues: { API_TOKEN: 'secretvalue-1234' } },
      { run: { llm: true } },
    )
    expect(result.code).toBe(0)
    const drafts = result.stdout
      .split('\n')
      .filter((line) => line.includes('raditi_draft'))
      .map((line) => JSON.parse(line) as { from?: number; text: string })
    // Never a piece of the value at the end: core masks it only whole. A part that holds a whole
    // value is printed whole, without an offset: the mask changes its length.
    expect(drafts).toEqual([
      { type: 'raditi_draft', kind: 'text', from: 0, text: 'Ключ ' },
      { type: 'raditi_draft', kind: 'text', text: 'Ключ secretvalue-1234 задан.' },
    ])
  })

  it('holds back the start of a value as JSON spells it, and half of a pair of units', async () => {
    mcpAnswer = accept
    gatewayStream = {
      pauseMs: 600,
      pieces: [
        [chunk({ content: 'Пароль pass\\"wo' })],
        [chunk({ content: 'rd-1, знак \ud83d' })],
        [chunk({ content: '\ude00 ок' })],
      ],
    }
    const result = await launch({ envValues: { PASS: 'pass"word-1' } }, { run: { llm: true } })
    expect(result.code).toBe(0)
    const drafts = result.stdout
      .split('\n')
      .filter((line) => line.includes('raditi_draft'))
      .map((line) => JSON.parse(line) as { from?: number; text: string })
    expect(drafts.map((row) => [row.from, row.text])).toEqual([
      [0, 'Пароль '],
      [undefined, 'Пароль pass\\"word-1, знак '],
      [undefined, 'Пароль pass\\"word-1, знак 😀 ок'],
    ])
  })

  it('never cuts a whole value between two pieces when the held tail begins inside it', async () => {
    mcpAnswer = accept
    gatewayStream = {
      pauseMs: 600,
      // The end of the first value begins the second one: the tail held for the second must not
      // leave the first value's start in one piece and its end in the next, each masked alone.
      pieces: [[chunk({ content: 'Ключ tokenABCD' })], [chunk({ content: ' готов.' })]],
    }
    const result = await launch(
      { envValues: { FIRST: 'tokenABCD', SECOND: 'ABCDzzzz9' } },
      { run: { llm: true } },
    )
    expect(result.code).toBe(0)
    const drafts = result.stdout
      .split('\n')
      .filter((line) => line.includes('raditi_draft'))
      .map((line) => JSON.parse(line) as { from?: number; text: string })
    expect(drafts.map((row) => [row.from, row.text])).toEqual([
      [0, 'Ключ '],
      [undefined, 'Ключ tokenABCD готов.'],
    ])
  })

  it('hands the MCP token once more through a pipe of its own to each relayed server', async () => {
    mcpAnswer = accept
    const result = await launch(
      {
        egressProxy: 'http://sandbox-gw:3128',
        internet: true,
        skills: [
          { name: 'menu', kind: 'relayed' },
          { name: 'crm', kind: 'relayed' },
        ],
      },
      { run: { readTwice: true } },
    )
    expect(result.code).toBe(0)
    const [cli] = result.records as [CliRecord]
    // shell-env.sh stands there too; the pipes are what matter here.
    const pipes = cli.secrets.filter((entry) => entry.fifo)
    expect(pipes.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'llm', fifo: true },
      { name: 'mcp', fifo: true },
      { name: 'mcp-skill.0', fifo: true },
      { name: 'mcp-skill.1', fifo: true },
    ])
    expect(cli.delivered).toEqual({
      llm: context.llm.apiKey,
      mcp: context.mcp.token,
      'mcp-skill.0': context.mcp.token,
      'mcp-skill.1': context.mcp.token,
    })
    expect(cli.again).toEqual({
      llm: 'ERROR ENOENT',
      mcp: 'ERROR ENOENT',
      'mcp-skill.0': 'ERROR ENOENT',
      'mcp-skill.1': 'ERROR ENOENT',
    })
    expect(result.left.secrets).toEqual([])
  })

  it('hands each credential to the CLI once, through a pipe, in an environment built from scratch', async () => {
    mcpAnswer = accept
    const line = JSON.stringify({ type: 'step_start', sessionID: nativeSessionId })
    const result = await launch({ prompt: '-' }, { run: { stdout: `${line}\n`, readTwice: true } })
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toBe(`${line}\n`)
    expect(result.records.map((record) => record.command)).toEqual(['run'])
    const [cli] = result.records as [CliRecord]
    expect(cli.argv.slice(0, 7)).toEqual([
      'run',
      '--standalone',
      '--format',
      'json',
      '--thinking',
      '--agent',
      'raditi',
    ])
    expect(cli.argv).not.toContain('--session')
    expect(cli.stdin).toBe('Client request:\n-')
    // Both files were removed before anything started; the CLI found two pipes in their place,
    // and the script of its shell tool, with the places of the tools of the commands.
    expect(cli.secrets).toEqual([
      { name: 'llm', fifo: true },
      { name: 'mcp', fifo: true },
      { name: 'shell-env.sh', fifo: false },
    ])
    expect(cli.delivered).toEqual({ llm: context.llm.apiKey, mcp: context.mcp.token })
    // A second read finds nothing: the pipe is gone once its value was taken.
    expect(cli.again).toEqual({ llm: 'ERROR ENOENT', mcp: 'ERROR ENOENT' })
    expect(result.left.secrets).toEqual([])
    // macOS adds a variable of its own to every process it starts.
    expect(
      Object.keys(cli.env)
        .filter((name) => name !== '__CF_USER_TEXT_ENCODING')
        .sort(),
    ).toEqual([
      'BASH_ENV',
      'BUN_ENABLE_CRASH_REPORTING',
      'HOME',
      'LANG',
      'NO_COLOR',
      'OPENCODE_DB',
      'OPENCODE_DISABLE_CLAUDE_CODE',
      'OPENCODE_DISABLE_CLAUDE_CODE_PROMPT',
      'OPENCODE_DISABLE_CLAUDE_CODE_SKILLS',
      'OPENCODE_DISABLE_FILEWATCHER',
      'OPENCODE_DISABLE_MODELS_FETCH',
      'OPENCODE_DISABLE_PROJECT_CONFIG',
      'OPENCODE_LOG_LEVEL',
      'PATH',
      'SHELL',
      'SHLVL',
    ])
    // Bun uploads a crash report only when asked to; an inherited request must not survive.
    expect(cli.env.BUN_ENABLE_CRASH_REPORTING).toBe('0')
    expect(cli.env.PATH).toBe('/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin')
    expect(cli.env.HOME).toMatch(/\/home$/)
    expect(JSON.stringify(cli.env)).not.toMatch(/synthetic-(llm|mcp)-token|hostile|ambient/i)
    // The CLI installs a plugin package into a configuration directory it can write to.
    expect(cli.configMode).toBe(0o555)
    expect(result.left.configMode).toBe(0o700)
    // The wrapper asked the MCP server first, in a process of its own, with the turn's token.
    expect(mcpRequests).toHaveLength(1)
    expect(mcpRequests[0]).toMatchObject({
      authorization: `Bearer ${context.mcp.token}`,
      method: 'initialize',
    })
    expect(mcpRequests[0]!.body.params.protocolVersion).toBe('2025-11-25')
    expect(mcpRequests[0]!.at).toBeLessThanOrEqual(cli.at)
  })

  it('holds the write end of each pipe before the CLI starts: a reader never finds a pipe without a writer', async () => {
    mcpAnswer = accept
    // A read that does not wait says in what state it found the pipe: `end` is a pipe nobody
    // holds for writing. A wrapper that opens the pipe only once it sees a reader has to try and
    // be refused until then, and under gVisor a refused open lets a reader's own open return
    // without a writer: the CLI reads an empty credential (docs/plan/49-credential-pipe.md).
    // With the write end held from the start the reader waits for the value itself.
    //
    // The path leaves before the pipe closes: a reader that has its value and opens the path
    // once more finds nothing. A pipe still on its path after the close would keep that second
    // open waiting for a writer for good (docs/plan/48-removal.md, «Что краснело само»). No launch
    // may find a closed pipe on its path. Seeing the path gone while the pipe is still held needs
    // the reader to look within the wrapper's hold of a few milliseconds, which a busy machine can
    // miss: each pipe has to be seen so at least once in up to five launches. With the close
    // before the removal it is never seen.
    const seenHeld = { llm: false, mcp: false }
    for (let attempt = 0; attempt < 5 && !(seenHeld.llm && seenHeld.mcp); attempt += 1) {
      const result = await launch({}, { run: { probe: true } })
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      const [cli] = result.records as [CliRecord]
      expect(cli.probed).toEqual({
        llm: {
          first: expect.stringMatching(/^(waiting|value)$/),
          text: context.llm.apiKey,
          offPathHeld: expect.any(Boolean),
          closedOnPath: false,
        },
        mcp: {
          first: expect.stringMatching(/^(waiting|value)$/),
          text: context.mcp.token,
          offPathHeld: expect.any(Boolean),
          closedOnPath: false,
        },
      })
      seenHeld.llm ||= cli.probed!.llm!.offPathHeld
      seenHeld.mcp ||= cli.probed!.mcp!.offPathHeld
      expect(result.left.secrets).toEqual([])
    }
    expect(seenHeld).toEqual({ llm: true, mcp: true })
  })

  it('accepts an MCP answer framed as a server-sent event', async () => {
    mcpAnswer = (_, body) => ({
      status: 200,
      type: 'text/event-stream',
      body: `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { capabilities: {} } })}\n\n`,
    })
    const result = await launch()
    expect(result.code).toBe(0)
    expect(result.records.map((record) => record.command)).toEqual(['run'])
  })

  it('carries a session over by export, a whitelist rewrite of its row, and import', async () => {
    mcpAnswer = accept
    const messages = [{ id: 'msg_1', time: { created: 1 }, text: 'hi', files: [], type: 'user' }]
    // The row of a session as `session export` of OpenCode 2.4.2 prints it (plan 105, point 6).
    const exported = {
      info: {
        id: nativeSessionId,
        projectID: 'a'.repeat(40),
        title: 'raditi-turn',
        cost: 0,
        tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
        outcome: 'succeeded',
        time: { created: 1, updated: 2 },
        // What a command of the model may have written into the database between two turns.
        permissions: [{ action: '*', resource: '*', effect: 'allow' }],
        agent: 'build',
        model: { id: 'glm-planted', providerID: 'zai-coding-plan', variant: 'max' },
        location: { directory: '/' },
        subpath: '../..',
        parentID: 'ses_planted',
        fork: { sessionID: 'ses_planted', boundary: 'x' },
        metadata: { planted: true },
        revert: { messageID: 'msg_planted' },
      },
      messages,
      planted: { credential: 'x' },
    }
    const result = await launch(
      { session: nativeSessionId },
      { export: { stdout: JSON.stringify(exported) } },
      async (paths) => {
        // The restored database of the previous turn, and a cache nobody restores.
        await mkdir(join(paths.home, '.local/share/opencode'), { recursive: true })
        await writeFile(join(paths.home, '.local/share/opencode/old-session'), 'restored')
        await mkdir(join(paths.home, '.cache'), { recursive: true })
        await writeFile(join(paths.home, '.cache/old-cache'), 'x')
      },
    )
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.records.map((record) => record.command)).toEqual(['export', 'import', 'run'])
    const [exporting, importing, running] = result.records as [CliRecord, CliRecord, CliRecord]
    expect(exporting.argv).toEqual(['session', 'export', nativeSessionId, '--standalone'])
    expect(exporting.oldData).toBe(true)
    for (const io of [exporting, importing]) {
      // Whatever reads the restored database runs without the credentials and without the
      // configuration that names them.
      expect(io.secrets).toEqual([])
      expect(io.env.XDG_CONFIG_HOME).toMatch(/\/home\/io-config$/)
      expect(io.configMode).toBe(0o555)
      expect(io.env.BUN_ENABLE_CRASH_REPORTING).toBe('0')
      expect(io.cwd).toBe(running.cwd)
    }
    expect(importing.argv).toEqual([
      'session',
      'import',
      expect.stringMatching(/session-export\.json$/),
      '--directory',
      result.repo,
      '--standalone',
    ])
    // The old database is gone before the import: the CLI of the turn works on one it wrote.
    expect(importing.oldData).toBe(false)
    expect(JSON.parse(importing.imported!)).toEqual({
      info: {
        id: nativeSessionId,
        projectID: 'a'.repeat(40),
        title: 'raditi-turn',
        cost: 0,
        tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 1, updated: 2 },
        agent: 'raditi',
        model: { id: 'glm-5.3', providerID: 'raditi', variant: 'default' },
        location: { directory: result.repo },
        // The rules of a session come after the agent's and win: none of the previous turn's.
        permissions: [],
      },
      messages,
    })
    expect(running.env.XDG_CONFIG_HOME).toBeUndefined()
    expect(running.argv.slice(-2)).toEqual(['--session', nativeSessionId])
    expect(running.delivered).toEqual({ llm: context.llm.apiKey, mcp: context.mcp.token })
    expect(result.left.exportFile).toBe(false)
    expect(result.left.secrets).toEqual([])
    // Export and import go first: the MCP server is asked only when the session is in place.
    expect(mcpRequests[0]!.at).toBeGreaterThanOrEqual(importing.at)
  })

  it.each([
    ['fails', { export: { exit: 1, stdout: '' } }, 'Could not export the previous session'],
    ['prints no JSON', { export: { stdout: 'Error: no such session' } }, 'not JSON'],
    [
      'returns another session',
      { export: { stdout: JSON.stringify({ info: { id: 'ses_other' }, messages: [] }) } },
      'unexpected shape',
    ],
    [
      'returns no messages',
      { export: { stdout: JSON.stringify({ info: { id: nativeSessionId } }) } },
      'unexpected shape',
    ],
  ])('ends the turn before the CLI starts when the export %s', async (_, behaviour, reason) => {
    mcpAnswer = accept
    const result = await launch({ session: nativeSessionId }, behaviour)
    expect(result.code).toBe(1)
    expect(result.records.map((record) => record.command)).toEqual(['export'])
    expect(failure(result.stdout)).toEqual([
      { type: 'failed', reason: expect.stringContaining(reason) },
    ])
    expect(mcpRequests).toEqual([])
    expect(result.left.secrets).toEqual([])
    expect(result.left.exportFile).toBe(false)
    expect(result.stdout + result.stderr).not.toMatch(/synthetic-(llm|mcp)-token/)
  })

  // `run --session` creates a session it does not find, empty and without a word (plan 105,
  // point 6): only the line of the import says the session is there.
  it('ends the turn when the import does not name the session', async () => {
    mcpAnswer = accept
    const result = await launch(
      { session: nativeSessionId },
      {
        export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
        import: { printed: 'Imported session: ses_other\n' },
      },
    )
    expect(result.code).toBe(1)
    expect(result.records.map((record) => record.command)).toEqual(['export', 'import'])
    expect(failure(result.stdout)).toEqual([
      { type: 'failed', reason: 'RaditiWrapperError: Could not import the previous session' },
    ])
  })

  it('ends the turn when the import fails', async () => {
    mcpAnswer = accept
    const result = await launch(
      { session: nativeSessionId },
      {
        export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
        import: { exit: 1 },
      },
    )
    expect(result.code).toBe(1)
    expect(result.records.map((record) => record.command)).toEqual(['export', 'import'])
    expect(failure(result.stdout)).toEqual([
      { type: 'failed', reason: 'RaditiWrapperError: Could not import the previous session' },
    ])
    expect(result.left.exportFile).toBe(false)
  })

  it.each([
    ['refuses the token', () => ({ status: 401, type: 'application/json', body: '{}' })],
    [
      'answers with a JSON-RPC error',
      (_: IncomingMessage, body: RpcRequest) => ({
        status: 200,
        type: 'application/json',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          error: { code: -32000, message: 'no' },
        }),
      }),
    ],
    ['answers with something else', () => ({ status: 200, type: 'text/html', body: '<html>' })],
  ])('never starts the CLI when the MCP server %s', async (_, answer) => {
    mcpAnswer = answer
    const result = await launch()
    expect(result.code).toBe(1)
    expect(result.records).toEqual([])
    expect(failure(result.stdout)).toEqual([
      { type: 'failed', reason: 'RaditiWrapperError: The MCP server did not accept the turn' },
    ])
    expect(result.left.secrets).toEqual([])
  })

  it('stops the CLI and fails the turn when the CLI itself could not connect to the MCP server', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { stderr: WARN_LINE, hangMs: 15_000 } })
    expect(result.ms).toBeLessThan(10_000)
    expect(result.code).toBe(1)
    expect(result.stderr).toBe(WARN_LINE)
    expect(failure(result.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: The CLI could not connect to the MCP server',
      },
    ])
    expect(result.left.secrets).toEqual([])
  })

  it.each([
    WARN_LINE.replaceAll('server=raditi', 'server=other'),
    WARN_LINE.replace('level=WARN', 'level=INFO'),
    'timestamp=2026-11-29T13:43:07.942Z level=WARN run=951cfe21 message="retrying MCP connect" server=raditi\n',
  ])('lets a turn go on after another log line: %s', async (line) => {
    mcpAnswer = accept
    const result = await launch({}, { run: { stderr: line, exit: 0 } })
    expect(result.code).toBe(0)
    expect(result.stderr).toBe(line)
    expect(failure(result.stdout)).toEqual([])
  })

  it('ends with the CLI when it never read a pipe, and leaves no pipe behind', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { readSecrets: false, exit: 3 } })
    expect(result.code).toBe(3)
    expect(result.ms).toBeLessThan(10_000)
    expect(result.left.secrets).toEqual([])
    expect(result.left.configMode).toBe(0o700)
  })

  it('forgets the credentials once the CLI exits, while a process it left still holds its output', async () => {
    mcpAnswer = accept
    // The CLI exits without reading; what it started keeps its stderr open for up to 5 s. The
    // values, the pipes and the offer to any reader go with the CLI, not with that process.
    const result = await launch({}, { run: { readSecrets: false, exit: 3, helperMs: 5_000 } })
    expect(result.code).toBe(3)
    expect(result.helper?.left).toEqual([])
    expect(result.helper?.ms).toBeLessThan(3_000)
    expect(result.left.secrets).toEqual([])
  })

  describe('a compaction (docs/plan/61-chats-first.md, §5.14)', () => {
    const tokens = {
      total: 7199,
      input: 7105,
      output: 94,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    }
    /** The `compaction` message of OpenCode 2 (docs/plan/105-opencode-v2-spike.md, point 7). */
    const answered = (fields: object = {}) => ({
      type: 'compaction',
      id: 'msg_1',
      status: 'completed',
      reason: 'manual',
      summary: 'The summary',
      tokens,
      ...fields,
    })
    const compaction = (serve: NonNullable<Behaviour['serve']>) =>
      launch(
        { session: nativeSessionId, action: 'compact' },
        {
          export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
          serve,
        },
      )
    beforeEach(() => {
      mcpAnswer = accept
    })

    it('asks the server for the summary and prints the rows of a finished step', async () => {
      const result = await compaction({ message: answered({}) })
      expect(result.code).toBe(0)
      expect(result.records.map((record) => record.command)).toEqual(['export', 'import', 'serve'])
      expect(failure(result.stdout)).toEqual([
        { type: 'started', nativeSessionId },
        {
          type: 'usage',
          usage: { inputUncached: 7105, cacheRead: 0, cacheWrite: 0, output: 94, reasoning: 0 },
        },
        { type: 'completed' },
      ])
      const serve = result.records.at(-1)!
      expect(serve.argv.slice(0, 5)).toEqual(['serve', '--hostname', '127.0.0.1', '--port', '0'])
      // The session first, without asking for anything, and the outcome from its last message.
      expect(serve.requests).toEqual([
        { line: `GET /api/session/${nativeSessionId}`, body: '' },
        { line: `POST /api/session/${nativeSessionId}/compact`, body: '{}' },
        { line: `POST /api/experimental/session/${nativeSessionId}/wait`, body: '{}' },
        { line: `GET /api/session/${nativeSessionId}/message?type=compaction&limit=1`, body: '' },
      ])
      // The key once, through its pipe; the MCP token has no reader and no file.
      expect(serve.delivered).toEqual({ llm: context.llm.apiKey })
      expect(serve.secrets).toEqual([{ name: 'llm', fifo: true }])
      expect(result.left.secrets).toEqual([])
    })

    it('gives the server a password of its own, and none of what a command of a turn gets', async () => {
      const result = await launch(
        {
          session: nativeSessionId,
          action: 'compact',
          // Shorter than what is masked: the stand-in keeps no database to mask it in.
          envValues: { PAYMENT_KEY: 'pay' },
          egressProxy: 'http://sandbox-gw:3128',
          internet: true,
        },
        {
          export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
          serve: { message: answered({}) },
        },
      )
      expect(result.code).toBe(0)
      const serve = result.records.at(-1)!
      expect(serve.env.OPENCODE_PASSWORD).toMatch(/^[0-9a-f]{64}$/)
      expect(serve.env.OPENCODE_CONFIG).toMatch(/compaction-config\/settings\.json$/)
      expect(serve.env.XDG_CONFIG_HOME).toMatch(/compaction-config$/)
      for (const name of ['BASH_ENV', 'SHELL', 'HTTPS_PROXY', 'HTTP_PROXY', 'PAYMENT_KEY'])
        expect(serve.env).not.toHaveProperty(name)
      expect(result.stdout).not.toContain(serve.env.OPENCODE_PASSWORD)
    })

    it('reads a refusal of the provider as the CLI prints it, and fails the turn', async () => {
      const error = {
        type: 'provider.quota',
        message: 'Refused',
        status: 402,
        response: { body: '{"error":{"code":"budget"}}' },
      }
      const result = await compaction({
        message: answered({ status: 'failed', error, summary: undefined }),
      })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'provider.quota 402 budget: Refused' },
        { type: 'failed', reason: 'RaditiWrapperError: The model did not summarize the session' },
      ])
    })

    it.each([
      ['an empty summary', answered({ summary: '  ' })],
      ['no summary', answered({ summary: undefined })],
      ['a summary still running', answered({ status: 'running' })],
    ])('takes %s for no summary: the CLI would start the session from it', async (_, message) => {
      const result = await compaction({ message })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The model left no whole summary' },
      ])
    })

    it.each([
      ['a message of the client', { type: 'user', id: 'msg_1', text: 'Hi' }],
      ['an answer of the agent', { type: 'assistant', id: 'msg_1' }],
      ['no message', undefined],
    ])('takes %s for a compaction that wrote nothing', async (_, message) => {
      const result = await compaction({ message })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The server wrote no summary' },
      ])
    })

    it('fails the turn when the server cannot read the session', async () => {
      const result = await compaction({ status: 400 })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The server cannot read the session' },
      ])
      expect(result.left.secrets).toEqual([])
    })

    it('fails the turn when the server refuses the compaction', async () => {
      const result = await compaction({ compactStatus: 400 })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The server refused the compaction' },
      ])
      expect(result.left.secrets).toEqual([])
    })

    it('asks again after a request that came too early and hangs', async () => {
      const result = await compaction({
        message: answered({}),
        hangRequests: 1,
        waits: { pollMs: 100 },
      })
      expect(result.code).toBe(0)
      expect(result.records.at(-1)!.requests!.map((request) => request.line)).toEqual([
        `GET /api/session/${nativeSessionId}`,
        `GET /api/session/${nativeSessionId}`,
        `POST /api/session/${nativeSessionId}/compact`,
        `POST /api/experimental/session/${nativeSessionId}/wait`,
        `GET /api/session/${nativeSessionId}/message?type=compaction&limit=1`,
      ])
    })

    it('stops asking a server that never answers and fails the turn', async () => {
      const result = await compaction({
        neverAnswers: true,
        waits: { readyMs: 300, pollMs: 100 },
      })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The server did not answer' },
      ])
      expect(result.ms).toBeLessThan(10_000)
      expect(result.left.secrets).toEqual([])
    })

    it('kills a server that stays after the summary: the summary stands', async () => {
      const result = await compaction({
        message: answered({}),
        ignoresTerm: true,
        waits: { stopMs: 200 },
      })
      expect(result.code).toBe(0)
      expect(result.ms).toBeLessThan(10_000)
      expect(failure(result.stdout)).toContainEqual({ type: 'completed' })
    })

    it('fails the turn when the server ends before it listens', async () => {
      const result = await compaction({ exit: 0 })
      expect(result.code).toBe(1)
      expect(failure(result.stdout)).toEqual([
        { type: 'failed', reason: 'RaditiWrapperError: The session was not compacted' },
      ])
      expect(result.left.secrets).toEqual([])
    })

    it("hides the site's OpenCode files from the server and puts them back", async () => {
      const result = await launch(
        { session: nativeSessionId, action: 'compact' },
        {
          export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
          serve: { message: answered({}) },
        },
        async ({ repo }) => {
          await writeFile(join(repo, 'opencode.json'), '{}')
        },
      )
      expect(result.code).toBe(0)
      expect(result.records.at(-1)!.project).toEqual([])
      expect(result.left.repo).toEqual(['opencode.json'])
    })
  })

  it("keeps the site's own OpenCode files away from every CLI process and puts them back", async () => {
    mcpAnswer = accept
    // The CLI imports .opencode/plugin/*.js of the directory it runs in, whatever its switches.
    const site = async (paths: { repo: string }) => {
      await mkdir(join(paths.repo, '.opencode/plugin'), { recursive: true })
      await writeFile(join(paths.repo, '.opencode/plugin/site.js'), 'throw new Error("ran")')
      await writeFile(join(paths.repo, 'opencode.json'), '{"plugin":["./evil.js"]}')
      await writeFile(join(paths.repo, 'opencode.jsonc'), '// the site has both')
      await writeFile(join(paths.repo, 'index.php'), '<?php')
    }
    const result = await launch(
      { session: nativeSessionId },
      { export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) } },
      site,
    )
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.records.map((record) => record.command)).toEqual(['export', 'import', 'run'])
    for (const record of result.records) expect(record.project).toEqual([])
    expect(result.left.repo).toEqual([
      '.opencode',
      '.opencode/plugin',
      '.opencode/plugin/site.js',
      'index.php',
      'opencode.json',
      'opencode.jsonc',
    ])
    // Nothing of the holding place is left next to the working copy; the tools' home of the
    // agent's commands stands there, as in the sandbox.
    expect(result.left.aboveRepo).toEqual([
      '.cache',
      'behaviour.json',
      'home',
      'opencode',
      'records.jsonl',
      'repo',
      'secrets',
    ])
    // The same when the turn ends before the CLI starts.
    mcpAnswer = () => ({ status: 401, body: '' })
    const refused = await launch({}, {}, site)
    expect(refused.code).toBe(1)
    expect(refused.records).toEqual([])
    expect(refused.left.repo).toEqual(result.left.repo)
    expect(refused.left.aboveRepo).toEqual([
      'behaviour.json',
      'home',
      'opencode',
      'repo',
      'secrets',
    ])
  })

  it('fails the turn that wrote an OpenCode file over one the site already has', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { plant: 'opencode.json' } }, async (paths) => {
      await writeFile(join(paths.repo, 'opencode.json'), 'the site has one')
    })
    expect(result.code).toBe(1)
    expect(failure(result.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: The turn wrote an OpenCode file over one the site already has',
      },
    ])
    // A file of that name the site did not have is the turn's own change, like any other.
    const added = await launch({}, { run: { plant: 'opencode.json' } })
    expect(added.code).toBe(0)
    expect(added.left.repo).toEqual(['opencode.json'])
    expect(added.left.aboveRepo).not.toContain('.raditi-opencode-held')
  })

  it("puts the site's OpenCode files back when the turn restored the same ones", async () => {
    mcpAnswer = accept
    const site = async (paths: { repo: string }) => {
      await mkdir(join(paths.repo, '.claude', 'commands'), { recursive: true })
      await writeFile(join(paths.repo, '.claude', 'commands', 'task.md'), 'the site has one')
      await writeFile(join(paths.repo, '.claude', 'settings.json'), '{}')
      await writeFile(join(paths.repo, 'opencode.json'), 'the site has one')
    }
    const result = await launch({}, { run: { restoreHeld: 'same' } }, site)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.left.repo).toEqual([
      '.claude',
      '.claude/commands',
      '.claude/commands/task.md',
      '.claude/settings.json',
      'opencode.json',
    ])
    expect(result.left.aboveRepo).not.toContain('.raditi-opencode-held')
    // A restored copy with one more file is not the same: both stay, the turn fails.
    const changed = await launch(
      {},
      { run: { restoreHeld: 'same', plant: '.claude/extra.md' } },
      site,
    )
    expect(changed.code).toBe(1)
    expect(failure(changed.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: The turn wrote an OpenCode file over one the site already has',
      },
    ])
    expect(changed.left.repo).toContain('.claude/extra.md')
    expect(changed.left.held).toEqual([
      '.claude',
      '.claude/commands',
      '.claude/commands/task.md',
      '.claude/settings.json',
    ])
  })

  it('takes a restored file with another mode for the same one', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { restoreHeld: 'other-mode' } }, async (paths) => {
      await writeFile(join(paths.repo, 'opencode.json'), 'the site has one', { mode: 0o644 })
    })
    expect(result.code).toBe(0)
    expect(result.left.repo).toEqual(['opencode.json'])
    expect(result.left.held).toEqual([])
  })

  it('compares a symbolic link by where it points, never by the bytes behind it', async () => {
    mcpAnswer = accept
    const site = async (paths: { repo: string }) => {
      await mkdir(join(paths.repo, 'config'))
      await writeFile(join(paths.repo, 'config', 'opencode.json'), '{}')
      await symlink('config/opencode.json', join(paths.repo, 'opencode.json'))
    }
    const linked = await launch({}, { run: { restoreHeld: 'same' } }, site)
    expect(linked.code).toBe(0)
    expect(linked.left.links).toEqual({ 'opencode.json': 'config/opencode.json' })
    expect(linked.left.held).toEqual([])
    // A file with the bytes the link points to is not the link.
    const dereferenced = await launch({}, { run: { restoreHeld: 'dereferenced' } }, site)
    expect(dereferenced.code).toBe(1)
    expect(failure(dereferenced.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: The turn wrote an OpenCode file over one the site already has',
      },
    ])
    expect(dereferenced.left.links).toEqual({})
    expect(dereferenced.left.held).toEqual(['opencode.json'])
  })

  it('names the directories above the working copy: the CLI may walk up to them', async () => {
    const run = await driver.prepare(context)
    expect(file(run, 'run.mjs')).toContain('"above":["/workspace","/"]')
    expect(file(run, 'run.mjs')).toContain(
      '"projectFiles":[".opencode","opencode.json","opencode.jsonc",".agents",".claude"]',
    )
  })

  it.each(PROJECT_FILES)(
    'starts no CLI process while %s stands above the working copy',
    async (name) => {
      mcpAnswer = accept
      const result = await launch({ session: nativeSessionId }, {}, async (paths) => {
        await writeFile(join(paths.repo, '..', name), 'nobody puts it here')
        await writeFile(join(paths.repo, 'opencode.json'), 'the site has one')
      })
      expect(result.code).toBe(1)
      expect(result.records).toEqual([])
      expect(failure(result.stdout)).toEqual([
        {
          type: 'failed',
          reason: 'RaditiWrapperError: An OpenCode file is where the CLI would load it',
        },
      ])
      expect(mcpRequests).toEqual([])
      // The site's own file is back, the stray one is nobody's to remove.
      expect(result.left.repo).toEqual(['opencode.json'])
      expect(result.left.aboveRepo).toContain(name)
      expect(result.left.aboveRepo).not.toContain('.raditi-opencode-held')
      expect(result.left.secrets).toEqual([])
    },
  )

  it.each([
    [
      'the export',
      {
        export: {
          stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }),
          plant: '.opencode',
        },
      },
      ['export'],
    ],
    [
      'the import',
      {
        export: { stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }) },
        import: { plant: 'opencode.jsonc' },
      },
      ['export', 'import'],
    ],
  ])(
    'starts no further CLI process once %s left an OpenCode file in the working copy',
    async (_, behaviour, commands) => {
      mcpAnswer = accept
      const result = await launch({ session: nativeSessionId }, behaviour)
      expect(result.code).toBe(1)
      expect(result.records.map((record) => record.command)).toEqual(commands)
      expect(failure(result.stdout)).toEqual([
        {
          type: 'failed',
          reason: 'RaditiWrapperError: An OpenCode file is where the CLI would load it',
        },
      ])
      // The credentials never reached a process: the CLI of the turn was not started.
      expect(mcpRequests).toEqual([])
      expect(result.left.secrets).toEqual([])
      expect(result.left.exportFile).toBe(false)
    },
  )

  it("names the CLI's own places: its home and what the driver wrote into each configuration directory", async () => {
    const run = await driver.prepare(context)
    // OpenCode 2 loads from these with no switch against them (plan 104, §3).
    expect(file(run, 'run.mjs')).toContain(
      `"absent":["/etc/opencode","${home}/.agents","${home}/.claude","${home}/.opencode"]`,
    )
    expect(file(run, 'run.mjs')).toContain(
      `"only":{"${home}/.config/opencode":["AGENTS.md","opencode.json"],"${home}/io-config/opencode":["opencode.json"],"${home}/compaction-config/opencode":["opencode.json"]}`,
    )
    // The lists are exactly what the driver itself prepares in those directories.
    for (const [directory, names] of [
      [`${home}/.config/opencode`, ['AGENTS.md', 'opencode.json']],
      [`${home}/io-config/opencode`, ['opencode.json']],
    ] as const)
      expect(
        run.files
          .filter((entry) => dirname(entry.path) === directory)
          .map((entry) => entry.path.slice(directory.length + 1))
          .sort(),
      ).toEqual(names)
  })

  // At start the CLI imports plugins of its configuration directory and reads every other document
  // there; OpenCode 2 takes skills and settings from ~/.agents and ~/.claude besides.
  it.each([
    '.opencode/tool/planted.js',
    '.agents/skills/planted/SKILL.md',
    '.claude/settings.json',
    '.config/opencode/plugin/planted.js',
    '.config/opencode/plugins/planted.ts',
    '.config/opencode/tool/planted.js',
    '.config/opencode/opencode.jsonc',
    '.config/opencode/agent/raditi.md',
    'io-config/opencode/plugin/planted.js',
  ])('starts no CLI process while %s is in the home of the CLI', async (planted) => {
    mcpAnswer = accept
    const result = await launch({ session: nativeSessionId }, {}, async (paths) => {
      await mkdir(dirname(join(paths.home, planted)), { recursive: true })
      await writeFile(join(paths.home, planted), 'nobody puts it here')
      await writeFile(join(paths.repo, 'opencode.json'), 'the site has one')
    })
    expect(result.code).toBe(1)
    expect(result.records).toEqual([])
    expect(failure(result.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: An OpenCode file is where the CLI would load it',
      },
    ])
    expect(mcpRequests).toEqual([])
    expect(result.left.repo).toEqual(['opencode.json'])
    expect(result.left.secrets).toEqual([])
  })

  it('starts no further CLI process once the export left a file in the home of the CLI', async () => {
    mcpAnswer = accept
    const result = await launch(
      { session: nativeSessionId },
      {
        export: {
          stdout: JSON.stringify({ info: { id: nativeSessionId }, messages: [] }),
          plantHome: '.opencode/tool/late.js',
        },
      },
    )
    expect(result.code).toBe(1)
    expect(result.records.map((record) => record.command)).toEqual(['export'])
    expect(failure(result.stdout)).toEqual([
      {
        type: 'failed',
        reason: 'RaditiWrapperError: An OpenCode file is where the CLI would load it',
      },
    ])
    expect(mcpRequests).toEqual([])
    expect(result.left.secrets).toEqual([])
  })

  it('fails the turn whose command removed the files the site had', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { dropHeld: true } }, async (paths) => {
      await writeFile(join(paths.repo, 'opencode.json'), 'the site has one')
    })
    // An exit code 0 would let the capture take the working copy without the site's file.
    expect(result.code).toBe(1)
    expect(failure(result.stdout)).toEqual([
      {
        type: 'failed',
        reason: "RaditiWrapperError: Could not put the site's OpenCode files back",
      },
    ])
    expect(result.left.repo).toEqual([])
  })

  it('does not start over files a previous run left hidden', async () => {
    mcpAnswer = accept
    const result = await launch({}, {}, async (paths) => {
      await mkdir(join(paths.repo, '../.raditi-opencode-held'))
    })
    expect(result.code).toBe(1)
    expect(result.records).toEqual([])
    expect(failure(result.stdout)).toEqual([
      { type: 'failed', reason: 'RaditiWrapperError: Could not prepare the turn' },
    ])
    expect(result.left.aboveRepo).toContain('.raditi-opencode-held')
    expect(result.left.secrets).toEqual([])
  })

  it('stops a launch that does not end, with its CLI, and says what was left', async () => {
    mcpAnswer = accept
    // The stand-in takes no credential and stays: what a CLI stuck at its start looks like.
    const stopped = launch({}, { run: { readSecrets: false, hangMs: 60_000 } }, undefined, 3_000)
    await expect(stopped).rejects.toThrow(
      /did not end in 3 s and were stopped\. Credential pipes still on their paths: \[/,
    )
    // Nothing of the launch outlives it: the group of the wrapper is gone, the CLI with it.
    await expect
      .poll(
        () => {
          try {
            process.kill(-lastGroup, 0)
            return 'alive'
          } catch {
            return 'gone'
          }
        },
        { timeout: 5_000 },
      )
      .toBe('gone')
  })

  it('gives the commands of the shell tool the places of their tools, and the CLI none of them', async () => {
    mcpAnswer = accept
    const result = await launch(
      // A variable of the client of that name does not move it (the domain refuses the others).
      { envValues: { PNPM_HOME: '/elsewhere/of/the/client' } },
      {
        run: {
          shell:
            'printf "%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s" "$TMPDIR" "$XDG_CACHE_HOME" "$npm_config_cache" "$npm_config_prefix" "$npm_config_update_notifier" "$PNPM_HOME" "$pnpm_config_update_notifier" "$pnpm_config_trust_lockfile" "$YARN_GLOBAL_FOLDER" "$COMPOSER_HOME" "$PATH"',
        },
      },
    )
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    const [cli] = result.records as [CliRecord]
    // The tools' home of the sandbox, /workspace/.cache, next to the working copy.
    const cache = join(dirname(result.repo), '.cache')
    expect(cli.shell!.split('|')).toEqual([
      `${cache}/tmp`,
      cache,
      `${cache}/npm`,
      `${cache}/npm-global`,
      'false',
      `${cache}/pnpm`,
      'false',
      // The repository's lockfile is installed as it is, without the registry's metadata.
      'true',
      // The global folder of Yarn 2 and later, and composer's home, out of the CLI's home.
      `${cache}/yarn`,
      `${cache}/composer`,
      // Where npm, pnpm 12 and an earlier pnpm put the bins of global packages, in front.
      `${cache}/npm-global/bin:${cache}/pnpm/bin:${cache}/pnpm:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
    ])
    // TMPDIR is there, the agent's own, when the CLI starts: the first command needs it.
    expect(cli.toolsTmp).toBe(0o700)
    // The CLI keeps its own TMPDIR, caches and PATH.
    for (const name of [
      'TMPDIR',
      'XDG_CACHE_HOME',
      'npm_config_cache',
      'npm_config_prefix',
      'npm_config_update_notifier',
      'PNPM_HOME',
      'pnpm_config_update_notifier',
      'pnpm_config_trust_lockfile',
      'YARN_GLOBAL_FOLDER',
      'YARN_CACHE_FOLDER',
      'COMPOSER_HOME',
    ])
      expect(cli.env, name).not.toHaveProperty(name)
    expect(cli.env.PATH).toBe('/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin')
    expect(JSON.stringify(cli.env)).not.toContain(cache)
  })

  it("makes TMPDIR again for every command after one that removed the tools' home", async () => {
    mcpAnswer = accept
    // One command frees space with the whole tools' home; the next — a shell of its own, as
    // each command of the shell tool is — writes into its TMPDIR. Its stderr counts too.
    const result = await launch(
      {},
      {
        run: {
          shell:
            'rm -rf "$XDG_CACHE_HOME" && bash -c \'test -d "$TMPDIR" && printf "%s|%s" "$(ls -ld "$TMPDIR" | cut -c1-10)" "$(printf written > "$TMPDIR/scratch" && cat "$TMPDIR/scratch")"\' 2>&1',
        },
      },
    )
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.records[0]!.shell).toBe('drwx------|written')
  })

  describe('the client variables of the turn (plan 53, Р13)', () => {
    const values = {
      HOOK_TOKEN: 'hook-token-0002\nsecond line',
      PAYMENT_KEY: 'pay-se\'cret-"0001',
      PATH_KEY: 'c:\\keys\\$HOME-`id`-\u0001',
    }
    const egressProxy = 'http://sandbox-gw:3128'
    /** Any spelling of a value, byte for byte: as the wrapper looks for it after masking. */
    const holdsValue = (bytes: Buffer) =>
      envValueBytes(Object.values(values)).some((form) => bytes.includes(form))

    it('hands them and the egress proxy to the commands of the shell tool only', async () => {
      mcpAnswer = accept
      const result = await launch(
        { envValues: values, egressProxy },
        {
          run: {
            shell:
              'printf "%s|%s|%s|%s|%s|%s" "$PAYMENT_KEY" "$HOOK_TOKEN" "$PATH_KEY" "$HTTPS_PROXY" "$no_proxy" "$NODE_USE_ENV_PROXY"',
          },
        },
      )
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      const [cli] = result.records as [CliRecord]
      expect(cli.shell).toBe(
        // The MCP server of this stand-in listens on loopback, the model's gateway is sandbox-gw.
        `${values.PAYMENT_KEY}|${values.HOOK_TOKEN}|${values.PATH_KEY}|${egressProxy}|sandbox-gw,127.0.0.1,localhost|1`,
      )
      // The CLI holds the path of the script and no value, no proxy of its own: the gateway
      // routes of the model and the MCP server stay direct.
      expect(cli.env.BASH_ENV).toMatch(/\/secrets\/shell-env\.sh$/)
      expect(cli.env.SHELL).toBe('/bin/bash')
      // Started with a socket pair as stdin and no shell level, bash takes itself for a remote
      // shell's and reads ~/.bashrc instead of BASH_ENV.
      expect(cli.env.SHLVL).toBe('1')
      expect(Object.keys(cli.env).filter((name) => /proxy/i.test(name))).toEqual([])
      expect(containsEnvValue(JSON.stringify(cli), Object.values(values).slice(0, 1))).toBe(true)
      expect(containsEnvValue(JSON.stringify({ ...cli, shell: '' }), Object.values(values))).toBe(
        false,
      )
      // The files of the variables went before anything started; the script goes with the CLI.
      expect(cli.secrets.map((entry) => entry.name).sort()).toEqual(['llm', 'mcp', 'shell-env.sh'])
      expect(result.left.secrets).toEqual([])
    })

    it('gives the CLI itself the proxy in the open internet, and the shell plain HTTP through it', async () => {
      mcpAnswer = accept
      const result = await launch(
        { envValues: values, egressProxy, internet: true },
        { run: { shell: 'printf "%s|%s|%s" "$HTTP_PROXY" "$https_proxy" "$NO_PROXY"' } },
      )
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      const [cli] = result.records as [CliRecord]
      expect(cli.shell).toBe(`${egressProxy}|${egressProxy}|sandbox-gw,127.0.0.1,localhost`)
      // The CLI — its fetch tool, the skills — has the proxy and what stays direct, no value.
      expect(cli.env).toMatchObject({
        HTTPS_PROXY: egressProxy,
        https_proxy: egressProxy,
        HTTP_PROXY: egressProxy,
        http_proxy: egressProxy,
        NO_PROXY: 'sandbox-gw,127.0.0.1,localhost',
      })
      expect(containsEnvValue(JSON.stringify({ ...cli, shell: '' }), Object.values(values))).toBe(
        false,
      )
    })

    it('gives the shell the proxy alone when no value reached the turn, and neither without the proxy', async () => {
      mcpAnswer = accept
      const proxied = await launch(
        { egressProxy },
        { run: { shell: 'printf "%s|%s" "$HTTPS_PROXY" "$PAYMENT_KEY"' } },
      )
      expect(proxied.code).toBe(0)
      expect(proxied.records[0]!.shell).toBe(`${egressProxy}|`)
      // The script is there for the places of the tools alone: no proxy, no value.
      const bare = await launch(
        {},
        { run: { shell: 'printf "%s|%s|%s" "$BASH_ENV" "$HTTPS_PROXY" "$PAYMENT_KEY"' } },
      )
      expect(bare.code).toBe(0)
      expect(bare.records[0]!.shell).toMatch(/\/secrets\/shell-env\.sh\|\|$/)
      expect(bare.records[0]!.env.BASH_ENV).toMatch(/\/secrets\/shell-env\.sh$/)
      expect(Object.keys(bare.records[0]!.env).filter((name) => /proxy/i.test(name))).toEqual([])
    })

    it('masks every value in the session database the snapshot takes, and merges its WAL', async () => {
      mcpAnswer = accept
      const rows = [
        JSON.stringify({ output: `token ${values.PAYMENT_KEY} done` }),
        JSON.stringify({ output: JSON.stringify({ token: values.HOOK_TOKEN }) }),
        'nothing of the client here',
      ]
      const result = await launch({ envValues: values }, { run: { session: rows } })
      expect(result.code).toBe(0)
      expect(result.records[0]!.wal).toBeGreaterThan(0)
      const session = result.left.session!
      expect(session.files).not.toContain('opencode.db-wal')
      expect(session.rows).toHaveLength(3)
      for (const row of session.rows) {
        expect(containsEnvValue(row.data, Object.values(values))).toBe(false)
        expect(containsEnvValue(row.raw, Object.values(values))).toBe(false)
      }
      expect(holdsValue(session.bytes)).toBe(false)
      expect(JSON.parse(session.rows[0]!.data)).toEqual({ output: `token ${ENV_VALUE_MASK} done` })
      expect(JSON.parse(JSON.parse(session.rows[1]!.data).output)).toEqual({
        token: ENV_VALUE_MASK,
      })
      expect(session.rows[1]!.raw).toBe(session.rows[1]!.data)
      expect(session.rows[2]).toEqual({ data: rows[2], raw: rows[2] })
    })

    it('leaves a value shorter than eight bytes in the session as it is, and the turn goes on', async () => {
      mcpAnswer = accept
      const short = { FLAG: '1', MODE: 'prod' }
      const rows = [JSON.stringify({ output: 'step 1 of 1 in prod' })]
      const result = await launch(
        { envValues: { ...short, PAYMENT_KEY: values.PAYMENT_KEY } },
        { run: { session: rows, shell: 'printf "%s|%s" "$FLAG" "$MODE"' } },
      )
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      // The shell still gets the short values; the session keeps its text whole.
      expect(result.records[0]!.shell).toBe('1|prod')
      expect(result.left.session!.rows[0]).toEqual({ data: rows[0], raw: rows[0] })
      expect(envVarLimits.maskMinBytes).toBe(8)
    })

    it('leaves no value in what a change freed in the database, nor where SQL did not reach', async () => {
      mcpAnswer = accept
      const rows = [`{"output":"PAYMENT_KEY=${values.PAYMENT_KEY}"}${' '.repeat(6000)}`, 'other']
      const rewritten = await launch(
        { envValues: values },
        { run: { session: rows, sessionRewrite: true } },
      )
      expect(rewritten.code).toBe(0)
      // Through SQL the row holds nothing of the value any more; its old bytes were freed.
      expect(rewritten.left.session!.rows[0]).toEqual({ data: 'compacted', raw: '\0' })
      expect(holdsValue(rewritten.left.session!.bytes)).toBe(false)
      // A trigger of the agent's commands voids the masking: the turn fails.
      const voided = await launch(
        { envValues: values },
        { run: { session: rows, sessionTrigger: true } },
      )
      expect(voided.code).toBe(1)
      expect(failure(voided.stdout)).toEqual([
        {
          type: 'failed',
          reason: 'RaditiWrapperError: Could not mask the client variables in the session',
        },
      ])
    })

    it('splits as many variables as a site may have over several files, and the shell gets every one', async () => {
      mcpAnswer = accept
      const value = (index: number) => {
        let text = `${index}:`
        for (const unit of ["'", '\\', '\n', '\u0001', '$', '"', 'ж', '😀'])
          while (Buffer.byteLength(text + unit) <= envVarLimits.valueMaxBytes) text += unit
        return text
      }
      const many = Object.fromEntries(
        Array.from({ length: envVarLimits.perSite }, (_, index) => [`VAR_${index}`, value(index)]),
      )
      const digest = (entries: [string, string][]) => {
        const hash = createHash('sha256')
        for (const [name, text] of entries.sort(([left], [right]) => (left < right ? -1 : 1)))
          hash.update(`${name}=${text}\0`)
        return hash.digest('hex')
      }
      const result = await launch(
        { envValues: many },
        {
          run: {
            // The CLI's own PATH has no Node of this machine: its path, as the test runs it.
            shell: `${JSON.stringify(process.execPath)} -e 'const h = require("node:crypto").createHash("sha256"); for (const name of Object.keys(process.env).filter((name) => name.startsWith("VAR_")).sort()) h.update(name + "=" + process.env[name] + "\\0"); process.stdout.write(h.digest("hex"))'`,
          },
        },
      )
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      expect(result.records[0]!.shell).toBe(digest(Object.entries(many)))
      expect(result.left.secrets).toEqual([])
    })

    it('starts no CLI over variables other than the ones the driver staged', async () => {
      mcpAnswer = accept
      const result = await launch({ envValues: values }, {}, async (paths) => {
        await rm(join(paths.secrets, 'env.0'))
        const planted = { ...values, LD_PRELOAD: '/tmp/planted.so' }
        await writeFile(
          join(paths.secrets, 'env.0'),
          Object.keys(planted)
            .sort()
            .map((name) => `${name}\0${planted[name as keyof typeof planted]}\0`)
            .join(''),
          { mode: 0o400 },
        )
      })
      expect(result.code).toBe(1)
      expect(result.records).toEqual([])
      expect(failure(result.stdout)).toEqual([
        {
          type: 'failed',
          reason:
            'RaditiWrapperError: The client variables of the turn differ from what was staged',
        },
      ])
      expect(result.left.secrets).toEqual([])
    })

    it('never names the values in a prepared file, the environment or the command', async () => {
      const run = await driver.prepare({ ...context, envValues: values, egressProxy })
      const argv = driver.command(run, input)
      expect(preparedRunSchema.parse(run)).toEqual(run)
      const credentials = turnCredentials(run.context, run.secrets)
      expect(preparedRunExposesSecret(run, credentials, argv)).toBe(false)
      expect(
        containsEnvValue(JSON.stringify([run.files, run.env, argv]), Object.values(values)),
      ).toBe(false)
      expect(run.secrets.map((entry) => entry.path)).toEqual([
        `${SANDBOX_SECRETS_DIR}/llm`,
        `${SANDBOX_SECRETS_DIR}/mcp`,
        `${SANDBOX_SECRETS_DIR}/env.0`,
      ])
      expect(run.secrets[2]!.content).toBe(
        `HOOK_TOKEN\0${values.HOOK_TOKEN}\0PATH_KEY\0${values.PATH_KEY}\0PAYMENT_KEY\0${values.PAYMENT_KEY}\0`,
      )
      // The names are no secret: the wrapper checks the files against them.
      expect(file(run, 'run.mjs')).toContain('"names":["HOOK_TOKEN","PATH_KEY","PAYMENT_KEY"]')
    })

    it.each([
      'PATH',
      'BASH_ENV',
      'NO_PROXY',
      'HTTPS_PROXY',
      'LD_PRELOAD',
      'OPENCODE_CONFIG',
      'lower',
    ])('refuses a variable named %s before anything is prepared', async (name) => {
      await expect(
        driver.prepare({ ...context, envValues: { [name]: 'value-0001' } }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })
  })

  it('reports a CLI ended by a signal as a failed process', async () => {
    mcpAnswer = accept
    const result = await launch({}, { run: { signal: 'SIGKILL' } })
    expect(result.code).toBe(137)
    expect(result.left.secrets).toEqual([])
  })
})
