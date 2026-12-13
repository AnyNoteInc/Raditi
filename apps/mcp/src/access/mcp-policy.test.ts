import { describe, expect, it } from 'vitest'

import { parseMcpHosts } from '../config/allowed-hosts.ts'
import { loadMcpConfig } from '../config/config.ts'
import { testMcpConfig } from '../testing/fakes.ts'
import type { McpTurnAccess } from './mcp-access.ts'
import {
  mcpArgumentsRefusal,
  mcpBodyAllowed,
  mcpCallNeedsClient,
  mcpHeadersAllowed,
  mcpSecurityOf,
  mcpToolFamiliesOf,
  type McpSecurity,
  type McpToolFamily,
} from './mcp-policy.ts'

/**
 * The families of a turn among those a test is about: search, reader, the artifacts and the
 * scheduled tasks come to every turn (plan 115, 2.1), the rest by the turn and the role.
 */
const among = (families: readonly McpToolFamily[], ...named: McpToolFamily[]) =>
  families.filter((family) => named.includes(family))

describe('MCP request policy', () => {
  it('turns on only what depends on the composition: the browser worker and the pages', () => {
    const config = testMcpConfig()
    const security = mcpSecurityOf({ ...config, browserWorker: null, pages: null })
    expect([security.webTools, security.pagesTools]).toEqual([undefined, undefined])
    // Only whether each is configured counts, not how.
    const full = mcpSecurityOf({ ...config, browserWorker: {} as never, pages: {} as never })
    expect([full.webTools, full.pagesTools]).toEqual([true, true])
  })

  it('accepts only exact upstream hosts and requires them in production', () => {
    expect(parseMcpHosts('mcp,10.0.0.2,[fd00::2],MCP', true)).toEqual([
      'mcp',
      '10.0.0.2',
      '[fd00::2]',
    ])
    expect(() => parseMcpHosts(undefined, true)).toThrow(/MCP_ALLOWED_HOSTS/)
    // Outside production the default matches LLM_GATEWAY_HOSTS: a Docker Desktop sandbox-gw
    // rewrites Host to host.docker.internal for both upstreams.
    expect(parseMcpHosts(undefined, false)).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
      'host.docker.internal',
    ])
    expect(
      mcpHeadersAllowed(
        { host: 'host.docker.internal:8082' },
        { allowedHosts: parseMcpHosts('', false), allowLocalOrigin: false },
      ),
    ).toBe(true)
    for (const value of ['*', '*.example.test', 'mcp:8082', 'https://mcp', '', 'mcp,', '::1'])
      expect(() => parseMcpHosts(value, true)).toThrow(/MCP_ALLOWED_HOSTS/)
    const security = { allowedHosts: ['mcp', '10.0.0.2'], allowLocalOrigin: false }
    expect(mcpHeadersAllowed({ host: 'mcp:8082' }, security)).toBe(true)
    expect(mcpHeadersAllowed({ host: '10.0.0.2:8082' }, security)).toBe(true)
    for (const host of [
      'evil.example',
      'mcp.evil.example',
      'mcp@evil.example',
      'mcp/extra',
      'mcp?x=1',
    ])
      expect(mcpHeadersAllowed({ host }, security)).toBe(false)
    expect(mcpHeadersAllowed({ host: 'mcp', origin: 'http://mcp' }, security)).toBe(false)
  })

  it('bounds parsed structures and refuses prototype keys and notification request ids', () => {
    const call = {
      jsonrpc: '2.0',
      id: 0,
      method: 'tools/call',
      params: { name: 'site_info', arguments: {} },
    }
    expect(mcpBodyAllowed(call)).toBe(true)
    expect(mcpBodyAllowed({ ...call, params: { name: 'site_info' } })).toBe(true)
    expect(
      mcpBodyAllowed({ ...call, params: { ...call.params, _meta: { progressToken: 0 } } }),
    ).toBe(true)
    expect(
      mcpBodyAllowed({ ...call, params: { name: 'site_info', arguments: { siteId: 'foreign' } } }),
    ).toBe(false)
    for (const key of ['__proto__', 'constructor', 'prototype'])
      expect(mcpBodyAllowed({ ...call, params: JSON.parse(`{"${key}":{}}`) })).toBe(false)
    expect(
      mcpBodyAllowed({ ...call, params: { name: 'site_info', many: Array(5000).fill(1) } }),
    ).toBe(false)
    expect(mcpBodyAllowed({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBe(true)
    expect(mcpBodyAllowed({ jsonrpc: '2.0', id: 1, method: 'notifications/initialized' })).toBe(
      false,
    )
  })

  it('canonicalises equivalent IPv6 configuration and Host headers', () => {
    const allowedHosts = parseMcpHosts('[0:0:0:0:0:0:0:1],[::1],[fd00:0:0:0:0:0:0:2]', true)
    expect(allowedHosts).toEqual(['[::1]', '[fd00::2]'])
    const security = { allowedHosts, allowLocalOrigin: false }
    for (const host of [
      '[::1]:8082',
      '[0:0:0:0:0:0:0:1]',
      '[fd00::2]',
      '[fd00:0:0:0:0:0:0:2]:8082',
    ])
      expect(mcpHeadersAllowed({ host }, security)).toBe(true)
    expect(mcpHeadersAllowed({ host: '[fd00::3]' }, security)).toBe(false)
  })

  it('validates every allowed method before the SDK can reflect an invalid field', () => {
    const initialize = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
    }
    expect(mcpBodyAllowed(initialize)).toBe(true)
    expect(
      mcpBodyAllowed({
        ...initialize,
        params: { ...initialize.params, capabilities: { experimental: { private: 'invalid' } } },
      }),
    ).toBe(false)
    expect(
      mcpBodyAllowed({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { cursor: {} } }),
    ).toBe(false)
    expect(
      mcpBodyAllowed({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: {} },
      }),
    ).toBe(false)
    expect(
      mcpBodyAllowed({
        jsonrpc: '2.0',
        id: 1,
        method: 'logging/setLevel',
        params: { level: 'error' },
      }),
    ).toBe(false)
  })

  it('requires the exact upstream Host names in production', () => {
    const config = testMcpConfig()
    const env = {
      APP_ENV: 'production',
      DATABASE_URL: config.db.databaseUrl,
      VAULT_ADDR: 'https://vault.example.test',
      VAULT_ROLE_ID: 'role',
      VAULT_SECRET_ID: 'secret',
      SANDBOX_EGRESS_REFUSED_SUBNETS: '45.8.250.117/32',
    }
    expect(() => loadMcpConfig(env)).toThrow(/MCP_ALLOWED_HOSTS/)
    expect(loadMcpConfig({ ...env, MCP_ALLOWED_HOSTS: 'mcp' }).allowedHosts).toEqual(['mcp'])
  })

  it('offers web tools to a chat that needs a browser where the worker is configured', () => {
    const access = (requirements: McpTurnAccess['requirements']): McpTurnAccess => ({
      keyId: '01960000-0000-7000-8000-000000000001',
      taskId: '01960000-0000-7000-8000-000000000002',
      workspaceId: '01960000-0000-7000-8000-000000000003',
      sessionId: 'synthetic',
      turn: 1,
      firstEpoch: 1,
      epoch: 1,
      requirements,
    })
    const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
    const all: McpSecurity = { ...base, webTools: true }
    // Б20: the cloud browser of the chat.
    const web = (requirements: McpTurnAccess['requirements'], security: McpSecurity) =>
      among(mcpToolFamiliesOf(access(requirements), security), 'web')
    expect(web({ repository: false, browser: true }, all)).toEqual(['web'])
    expect(web({ repository: false, browser: true }, base)).toEqual([])
    expect(web({ repository: false, browser: false }, all)).toEqual([])
  })

  it('admits web calls only to the web family, by the arguments of the domain', () => {
    const call = (name: string, args?: unknown) => ({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, ...(args === undefined ? {} : { arguments: args }) },
    })
    const id = '01960000-0000-7000-8000-00000000000a'
    const allowed = [
      call('web_open', { url: '/wp-admin/post-new.php' }),
      call('web_observe'),
      call('web_observe', { maxChars: 8000, ref: 'f1e5' }),
      call('web_click', { observation: 'o3', ref: 'e12' }),
      call('web_click', { observation: 'o3', ref: 'e12', button: 'right', double: true }),
      call('web_fill', { observation: 'o3', ref: 'e12', text: 'Новость дня' }),
      call('web_type', { text: 'Первый абзац.' }),
      call('web_press', { key: 'Control+A' }),
      call('web_press', { key: 'Enter', observation: 'o3', ref: 'e2' }),
      call('web_scroll', { direction: 'down' }),
      call('web_tab', { action: 'list' }),
      call('web_tab', { action: 'select', pageId: 2 }),
      call('web_upload', { attachmentIds: [id] }),
      call('web_upload', { observation: 'o3', ref: 'e7', attachmentIds: [id] }),
      call('web_dialog', { accept: true }),
      call('web_wait', { ms: 2000, until: 'load' }),
      call('web_help', { reason: 'login', message: 'Пожалуйста, войдите в админку сайта.' }),
      call('web_verify'),
      call('web_verify', { expect: 'publish' }),
      // A snapshot for the client: the model gets its number, never its pixels (Б20).
      call('web_screenshot'),
    ]
    for (const body of allowed) {
      expect(mcpBodyAllowed(body, ['web'])).toBe(true)
      expect(mcpBodyAllowed(body, ['search', 'artifacts', 'pages'])).toBe(false)
      expect(mcpBodyAllowed(body)).toBe(false)
    }
    const refused = [
      // A session, a task or a site are never arguments.
      call('web_open', { url: '/', sessionId: id }),
      call('web_open', {}),
      call('web_open', { url: 'x'.repeat(2049) }),
      call('web_click', { ref: 'e12' }),
      call('web_click', { observation: 'o3', ref: 'button' }),
      call('web_fill', { observation: 'o3', ref: 'e1', text: 'a\u0000b' }),
      call('web_type', { text: '' }),
      call('web_press', { key: 'Control+Control+A' }),
      call('web_press', { key: 'Enter', ref: 'e2' }),
      call('web_scroll', { direction: 'down', amount: 10_001 }),
      call('web_tab', { action: 'list', pageId: 1 }),
      call('web_tab', { action: 'close' }),
      call('web_upload', { attachmentIds: [] }),
      call('web_upload', { attachmentIds: [id, id] }),
      call('web_upload', { attachmentIds: ['inbox/key'] }),
      call('web_wait', { ms: 15_001 }),
      call('web_help', { reason: 'password', message: 'x' }),
      call('web_verify', { expect: 'trash' }),
      // No scripts or cookies for the model, and no area of the page to choose for a snapshot.
      call('web_evaluate', { expression: 'document.cookie' }),
      call('web_screenshot', { fullPage: true }),
      call('web_screenshot', { ref: 'e1' }),
    ]
    for (const body of refused) expect(mcpBodyAllowed(body, ['web'])).toBe(false)
  })

  it('offers search_web to every turn, only where its key is configured', () => {
    const access: McpTurnAccess = {
      keyId: '01960000-0000-7000-8000-000000000001',
      taskId: '01960000-0000-7000-8000-000000000002',
      workspaceId: '01960000-0000-7000-8000-000000000003',
      sessionId: 'synthetic',
      turn: 1,
      firstEpoch: 1,
      epoch: 1,
      requirements: { repository: false, browser: false },
    }
    const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
    const chat = access
    // Every turn: the search, the reader, the artifacts and the scheduled tasks.
    expect(mcpToolFamiliesOf(chat, base)).toEqual([
      'search',
      'reader',
      'artifacts',
      'artifact_changes',
      'schedule',
      'schedule_changes',
    ])
    expect(
      mcpToolFamiliesOf(
        { ...chat, requirements: { repository: false, browser: true } },
        { ...base, webTools: true, pagesTools: true },
      ),
    ).toEqual([
      'web',
      'search',
      'reader',
      'artifacts',
      'artifact_changes',
      'artifact_layout',
      'pages',
      'pages_changes',
      'schedule',
      'schedule_changes',
    ])

    const call = (args: unknown) => ({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'search_web', arguments: args },
    })
    expect(mcpBodyAllowed(call({ query: 'wordpress register_post_type' }), ['search'])).toBe(true)
    // Not without the family, whatever else the request may call.
    expect(
      mcpBodyAllowed(call({ query: 'wordpress register_post_type' }), ['web', 'artifacts']),
    ).toBe(false)
    for (const args of [
      {},
      { query: 'x' },
      { query: 'a'.repeat(201) },
      { query: 'two\nlines' },
      { query: 'ok words', mode: 'advanced' },
      { query: ['wordpress'] },
    ])
      expect(mcpBodyAllowed(call(args), ['search'])).toBe(false)

    // The pages of the workspace (docs/plan/69-pages.md, Ст20): any turn, where they are configured.
    expect(
      among(mcpToolFamiliesOf(chat, { ...base, pagesTools: true }), 'pages', 'pages_changes'),
    ).toEqual(['pages', 'pages_changes'])
    expect(among(mcpToolFamiliesOf(chat, base), 'pages', 'pages_changes')).toEqual([])
    const page = (name: string, args: unknown) => ({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    expect(
      mcpBodyAllowed(page('page_publish', { file: 'p.html', title: 'П' }), ['pages_changes']),
    ).toBe(true)
    expect(mcpBodyAllowed(page('page_list', {}), ['pages'])).toBe(true)
    expect(mcpBodyAllowed(page('page_list', {}), ['search'])).toBe(false)
    expect(mcpBodyAllowed(page('page_list', {}), ['pages_changes'])).toBe(false)
    expect(
      mcpBodyAllowed(page('page_publish', { file: 'p.html', title: 'П', docId: access.taskId }), [
        'pages',
        'pages_changes',
      ]),
    ).toBe(false)

    // The artifacts (plan 88, Ар22): every turn; each call by its own strict schema. The synonyms
    // doc_* of plan 69 only with their own family, which the guard gives to tools/call alone (Ар3).
    expect(among(mcpToolFamiliesOf(chat, base), 'artifacts', 'artifact_changes')).toEqual([
      'artifacts',
      'artifact_changes',
    ])
    const docId = access.taskId
    const synonyms = ['artifacts', 'artifact_synonyms'] as const
    expect(mcpBodyAllowed(page('artifact_read', { artifactId: docId }), ['artifacts'])).toBe(true)
    expect(mcpBodyAllowed(page('artifact_list', {}), ['artifacts'])).toBe(true)
    expect(
      mcpBodyAllowed(page('artifact_read', { artifactId: docId, extra: 1 }), ['artifacts']),
    ).toBe(false)
    expect(
      mcpBodyAllowed(
        page('artifact_edit', {
          artifactId: docId,
          opId: 'a1',
          ops: [{ op: 'edit', block: 'intro', find: 'а', replace: 'б' }],
        }),
        ['artifacts'],
      ),
    ).toBe(true)
    expect(mcpBodyAllowed(page('artifact_trash', { artifactId: docId }), ['artifacts'])).toBe(false)
    expect(mcpBodyAllowed(page('doc_read', { docId }), ['artifacts'])).toBe(false)
    expect(mcpBodyAllowed(page('doc_read', { docId }), [...synonyms])).toBe(true)
    expect(mcpBodyAllowed(page('doc_read', { docId }), ['pages'])).toBe(false)
    expect(mcpBodyAllowed(page('doc_read', { docId, extra: 1 }), [...synonyms])).toBe(false)
    expect(
      mcpBodyAllowed(page('doc_section_move', { docId, id: 'a', after: null }), [...synonyms]),
    ).toBe(true)
    expect(mcpBodyAllowed(page('doc_section_move', { docId, id: 'a' }), [...synonyms])).toBe(false)
    expect(mcpBodyAllowed(page('doc_delete', { docId }), [...synonyms])).toBe(false)

    // The memory of the chat (plan 84, ПР18): only while it is on; each call by its own schema.
    const remembering = { ...chat, memory: { userId: access.taskId, projectId: null } }
    expect(among(mcpToolFamiliesOf(chat, base), 'memory')).toEqual([])
    expect(among(mcpToolFamiliesOf(remembering, base), 'memory')).toEqual(['memory'])
    const id = access.taskId
    expect(mcpBodyAllowed(page('memory_save', { kind: 'fact', text: 'а' }), ['memory'])).toBe(true)
    expect(mcpBodyAllowed(page('memory_save', { kind: 'fact', text: 'а' }), ['artifacts'])).toBe(
      false,
    )
    expect(mcpBodyAllowed(page('memory_list', {}), ['memory'])).toBe(true)
    expect(
      mcpBodyAllowed(page('memory_update', { id, text: 'б', expectedVersion: 1 }), ['memory']),
    ).toBe(true)
    expect(
      mcpBodyAllowed(page('memory_save', { kind: 'fact', text: 'а', projectId: id }), ['memory']),
    ).toBe(false)
    expect(mcpBodyAllowed(page('memory_forget', { id, expectedVersion: 0 }), ['memory'])).toBe(
      false,
    )

    // The repository (plan 84, 84.19): only a turn whose plan names one; no push, merge or branch.
    const repo = {
      ...chat,
      requirements: { repository: true, browser: false },
      repository: {
        projectId: id,
        projectRepositoryId: id,
        mode: 'write' as const,
        branch: 'raditi/x-00000000',
        baseSha: 'a'.repeat(40),
      },
    }
    expect(among(mcpToolFamiliesOf(chat, base), 'repo')).toEqual([])
    expect(among(mcpToolFamiliesOf(repo, base), 'repo')).toEqual(['repo'])
    expect(mcpBodyAllowed(page('repo_status', {}), ['repo'])).toBe(true)
    expect(mcpBodyAllowed(page('repo_status', {}), ['memory'])).toBe(false)
    expect(
      mcpBodyAllowed(page('repo_request_merge', { title: 'а', description: '' }), ['repo']),
    ).toBe(true)
    expect(
      mcpBodyAllowed(page('repo_request_merge', { title: 'а', description: '', target: 'main' }), [
        'repo',
      ]),
    ).toBe(false)
    // Merge and deploy are presses of the client only (84.22, ПР15): no call of any shape passes.
    for (const name of ['repo_push', 'repo_merge', 'repo_deploy', 'repo_accept', 'repo_play'])
      for (const args of [{}, { number: 7 }, { number: 7, mode: 'now' }, { jobId: '1' }])
        expect(
          mcpBodyAllowed(page(name, args), [
            'repo',
            'memory',
            'web',
            'pages',
            'artifacts',
            'search',
          ]),
        ).toBe(false)
    // The builds (84.21): reads only, strict arguments; no rerun, no cancel.
    expect(mcpBodyAllowed(page('repo_runs', { branch: 'chat', limit: 3 }), ['repo'])).toBe(true)
    expect(mcpBodyAllowed(page('repo_runs', { branch: 'feature' }), ['repo'])).toBe(false)
    expect(mcpBodyAllowed(page('repo_job_log', { runId: '1', jobId: '2' }), ['repo'])).toBe(true)
    expect(
      mcpBodyAllowed(page('repo_job_log', { runId: '1', jobId: '2', tailBytes: 10 ** 6 }), [
        'repo',
      ]),
    ).toBe(false)
    for (const name of ['repo_rerun', 'repo_cancel', 'repo_run_start'])
      expect(mcpBodyAllowed(page(name, {}), ['repo'])).toBe(false)
  })
})

describe('the scheduled tasks of the chat’s author (plan 82, Зп31, Зп32)', () => {
  const access: McpTurnAccess = {
    keyId: '01960000-0000-7000-8000-000000000001',
    taskId: '01960000-0000-7000-8000-000000000002',
    workspaceId: '01960000-0000-7000-8000-000000000003',
    sessionId: 'synthetic',
    turn: 1,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: true },
  }
  const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
  const call = (name: string, args?: unknown) => ({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })
  const create = {
    name: 'Курс валют',
    instructions: 'Пришли курс доллара по ЦБ на сегодня.',
    triggers: [{ kind: 'weekdays', time: '09:00' }],
    confirmedByClient: true,
  }

  it('are offered to every turn, and changed only by a turn the client watches', () => {
    const schedule = (turn: McpTurnAccess) =>
      among(mcpToolFamiliesOf(turn, base), 'schedule', 'schedule_changes')
    expect(schedule(access)).toEqual(['schedule', 'schedule_changes'])
    expect(schedule({ ...access, unattended: false })).toEqual(['schedule', 'schedule_changes'])
    // A pass of a scheduled run without its client: the list alone.
    expect(schedule({ ...access, unattended: true })).toEqual(['schedule'])
    // A chat without the browser has them alike (Зп54).
    expect(schedule({ ...access, requirements: { repository: false, browser: false } })).toEqual([
      'schedule',
      'schedule_changes',
    ])
  })

  it('leaves a pass without its client the pages to read and nothing to change (Зп28)', () => {
    const security: McpSecurity = { ...base, pagesTools: true }
    const content = ['artifacts', 'artifact_changes', 'pages', 'pages_changes'] as const
    expect(among(mcpToolFamiliesOf(access, security), ...content)).toEqual([...content])
    const unattended = mcpToolFamiliesOf({ ...access, unattended: true }, security)
    // Its artifacts it reads, and changes only the client's own (Ар24, the tool's own refusal);
    // a page is live for every visitor once the turn ends.
    expect(among(unattended, ...content)).toEqual(['artifacts', 'pages'])
    // Nor does it reply in a note (Ар24, 88.18г): the tool is withheld, not just refused.
    const reply = call('artifact_reply', {
      threadId: access.taskId,
      opId: access.taskId,
      body: 'Готово',
    })
    expect(mcpBodyAllowed(reply, unattended)).toBe(false)
    expect(mcpCallNeedsClient(reply)).toBe(true)
    for (const body of [
      call('page_publish', { file: 'p.html', title: 'Акции' }),
      call('page_publish', {
        file: 'p.html',
        title: 'Акции',
        pageId: access.taskId,
        expectedVersion: 2,
      }),
      call('page_edit', {
        pageId: access.taskId,
        expectedVersion: 2,
        edits: [{ old: 'Старая цена', new: 'Новая цена' }],
      }),
      call('page_update', { pageId: access.taskId, expectedVersion: 2, title: 'Акции' }),
      call('page_file_put', { treeId: access.taskId, file: 'app.js', path: '/_files/app.js' }),
      call('page_restore', { pageIds: [access.taskId] }),
    ]) {
      // A well-formed change: the client's turn calls it; a pass without the client cannot.
      expect(mcpBodyAllowed(body, ['pages', 'pages_changes']), JSON.stringify(body)).toBe(true)
      expect(mcpBodyAllowed(body, unattended), JSON.stringify(body)).toBe(false)
    }
    expect(mcpBodyAllowed(call('page_list', {}), unattended)).toBe(true)
    expect(mcpBodyAllowed(call('page_read', { pageId: access.taskId }), unattended)).toBe(true)
  })

  it('admits the list to the family schedule and the changes to schedule_changes alone', () => {
    expect(mcpBodyAllowed(call('schedule_list'), ['schedule'])).toBe(true)
    expect(mcpBodyAllowed(call('schedule_list', {}), ['schedule'])).toBe(true)
    expect(mcpBodyAllowed(call('schedule_list', { userId: access.taskId }), ['schedule'])).toBe(
      false,
    )
    expect(mcpBodyAllowed(call('schedule_list', {}), ['pages'])).toBe(false)
    const changes = [
      call('schedule_create', create),
      call('schedule_create', {
        ...create,
        effort: 'low',
        timezone: 'Asia/Novosibirsk',
        notify: false,
        triggers: [{ kind: 'once', inMinutes: 30 }],
      }),
      call('schedule_update', {
        scheduleId: access.taskId,
        enabled: false,
        confirmedByClient: true,
      }),
      call('schedule_update', {
        reservedId: access.taskId,
        triggers: [{ kind: 'weekly', time: '16:00', days: [1, 5] }],
        confirmedByClient: true,
      }),
      call('schedule_delete', { scheduleId: access.taskId, confirmedByClient: true }),
      call('schedule_delete', { reservedId: access.taskId, confirmedByClient: true }),
    ]
    for (const body of changes) {
      expect(mcpBodyAllowed(body, ['schedule_changes']), JSON.stringify(body)).toBe(true)
      // The list's family never calls a change: a pass without the client has only that.
      expect(mcpBodyAllowed(body, ['schedule', 'pages', 'web'])).toBe(false)
    }
    // The place of a template left for the client's words is the store's refusal, a result of
    // the tool (Зп59), not a request refused as a whole.
    expect(
      mcpBodyAllowed(
        call('schedule_create', {
          ...create,
          instructions: 'Открой сайт [впишите адрес сайта] и проверь главную.',
        }),
        ['schedule_changes'],
      ),
    ).toBe(true)
    // Runs closer than an hour are the tool's own refusal, not a request refused as a whole.
    expect(
      mcpBodyAllowed(
        call('schedule_create', {
          ...create,
          triggers: [
            { kind: 'daily', time: '09:00' },
            { kind: 'daily', time: '09:30' },
          ],
        }),
        ['schedule_changes'],
      ),
    ).toBe(true)
    const refused = [
      // Who and where are never arguments (Зп54).
      call('schedule_create', { ...create, workspaceId: access.workspaceId }),
      call('schedule_create', { ...create, chatId: access.taskId }),
      call('schedule_create', { ...create, confirmedByClient: false }),
      call('schedule_create', { ...create, confirmedByClient: undefined }),
      call('schedule_create', { ...create, name: ' Проверка' }),
      call('schedule_create', { ...create, triggers: [{ kind: 'daily', time: '9:00' }] }),
      call('schedule_create', { ...create, triggers: [{ kind: 'cron', expression: '* * * * *' }] }),
      call('schedule_create', { ...create, triggers: [{ kind: 'once', inMinutes: 1 }] }),
      call('schedule_create', { ...create, timezone: 'Mars/Olympus' }),
      call('schedule_create'),
      call('schedule_update', { scheduleId: access.taskId, confirmedByClient: true }),
      call('schedule_update', {
        scheduleId: access.taskId,
        reservedId: access.taskId,
        enabled: true,
        confirmedByClient: true,
      }),
      call('schedule_delete', { confirmedByClient: true }),
      call('schedule_delete', { scheduleId: access.taskId }),
    ]
    for (const body of refused)
      expect(mcpBodyAllowed(body, ['schedule', 'schedule_changes']), JSON.stringify(body)).toBe(
        false,
      )
  })

  it('names a well-formed call that needs the client’s word, of any tool', () => {
    expect(mcpCallNeedsClient(call('schedule_create', create))).toBe(true)
    expect(
      mcpCallNeedsClient(
        call('page_delete', { pageIds: [access.taskId], confirmedByClient: true }),
      ),
    ).toBe(true)
    // However it says it: the key is the question, not its value.
    expect(mcpCallNeedsClient(call('some_tool', { confirmedByClient: false }))).toBe(true)
    // A change of the tasks or of the pages a pass without its client is not offered, by its
    // name, whatever its arguments: what it publishes is live for every visitor (Зп28).
    for (const name of [
      'schedule_create',
      'schedule_update',
      'schedule_delete',
      'page_publish',
      'page_edit',
      'page_update',
      'page_delete',
      'page_restore',
      'page_file_put',
      'page_file_delete',
    ]) {
      expect(mcpCallNeedsClient(call(name, {})), name).toBe(true)
      expect(mcpCallNeedsClient(call(name)), name).toBe(true)
    }
    for (const body of [
      call('schedule_list', {}),
      call('schedule_list'),
      call('page_list', {}),
      call('page_read', { pageId: access.taskId }),
      call('page_tree', { treeId: access.taskId }),
      call('page_files', { treeId: access.taskId }),
      call('doc_create', { title: 'Отчёт' }),
      call('web_click', { observation: 'o1', ref: 'e5' }),
      { ...call('page_publish', {}), id: undefined },
      { ...call('page_delete', { confirmedByClient: true }), id: undefined },
      { ...call('page_delete', { confirmedByClient: true }), method: 'tools/list' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { ...call('page_delete', JSON.parse('{"__proto__":{},"confirmedByClient":true}')) },
      null,
      'tools/call',
    ])
      expect(mcpCallNeedsClient(body), JSON.stringify(body)).toBe(false)
  })
})

describe('the built-in server «ВКонтакте» (plan 99, ВК6, ВК15)', () => {
  const access: McpTurnAccess = {
    keyId: '01960000-0000-7000-8000-000000000001',
    taskId: '01960000-0000-7000-8000-000000000002',
    workspaceId: '01960000-0000-7000-8000-000000000003',
    sessionId: 'synthetic',
    turn: 1,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: false },
  }
  const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
  const security: McpSecurity = { ...base }
  const communityId = '01960000-0000-7000-8000-0000000000aa'
  const call = (name: string, args?: unknown) => ({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })

  it('is offered only while the workspace has it on, a pass without its client too', () => {
    const vk = (turn: McpTurnAccess) => among(mcpToolFamiliesOf(turn, security), 'vk', 'mail')
    expect(vk(access)).toEqual([])
    expect(vk({ ...access, builtinMcp: [] })).toEqual([])
    expect(vk({ ...access, builtinMcp: ['vk'] })).toEqual(['vk'])
    // A proposal publishes nothing: the card waits for the client (ВК6).
    expect(vk({ ...access, builtinMcp: ['vk'], unattended: true })).toEqual(['vk'])
  })

  it('calls its tools only in the family, by the arguments of the domain', () => {
    const calls = [
      call('vk_communities'),
      call('vk_communities', {}),
      call('vk_posts', { communityId, count: 5 }),
      call('vk_comments', { communityId, postId: 10 }),
      call('vk_stats', { communityId, days: 30 }),
      call('vk_post_propose', { communityId, text: 'Новость' }),
      call('vk_reply_propose', { communityId, postId: 10, commentId: 3, text: 'Спасибо!' }),
    ]
    for (const body of calls) {
      expect(mcpBodyAllowed(body, ['vk'])).toBe(true)
      // Off: not even called.
      expect(mcpBodyAllowed(body, [])).toBe(false)
    }
    for (const body of [
      call('vk_posts', { communityId: '-123' }),
      call('vk_post_propose', { communityId, text: 'x', groupId: 123 }),
      call('vk_post_propose', { communityId, text: '' }),
      call('vk_reply_propose', { communityId, postId: 10, text: 'x' }),
      call('vk_stats', { communityId, days: 365 }),
      call('vk_publish', { communityId, text: 'x' }),
    ])
      expect(mcpBodyAllowed(body, ['vk'])).toBe(false)
  })
})

describe('the built-in server «Почта» (plan 107, Пч1, Пч2, Пч6)', () => {
  const access: McpTurnAccess = {
    keyId: '01960000-0000-7000-8000-000000000001',
    taskId: '01960000-0000-7000-8000-000000000002',
    workspaceId: '01960000-0000-7000-8000-000000000003',
    sessionId: 'synthetic',
    turn: 1,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: false },
  }
  const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
  const security: McpSecurity = { ...base }
  const call = (args?: unknown, name = 'mail_send') => ({
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })
  const letter = { subject: 'Сводка за неделю', body: '# Итоги\n\n- заказов: 12' }

  it('is offered only while the workspace has it on, a pass without its client too', () => {
    const builtin = (turn: McpTurnAccess) => among(mcpToolFamiliesOf(turn, security), 'vk', 'mail')
    expect(builtin(access)).toEqual([])
    expect(builtin({ ...access, builtinMcp: ['vk'] })).toEqual(['vk'])
    expect(builtin({ ...access, builtinMcp: ['mail'] })).toEqual(['mail'])
    expect(builtin({ ...access, builtinMcp: ['vk', 'mail'] })).toEqual(['vk', 'mail'])
    // A scheduled run may mail the chat's author (Пч6).
    expect(builtin({ ...access, builtinMcp: ['mail'], unattended: true })).toEqual(['mail'])
    // Never a call that needs the client's word.
    expect(mcpCallNeedsClient(call(letter))).toBe(false)
  })

  it('calls mail_send only in the family, with a subject, a body and optional file references', () => {
    expect(mcpBodyAllowed(call(letter), ['mail'])).toBe(true)
    const attached = call({
      ...letter,
      attachments: [{ file: 'Отчёт.pdf' }, { attachmentId: access.taskId }],
    })
    expect(mcpBodyAllowed(attached, ['mail'])).toBe(true)
    expect(mcpBodyAllowed(attached, [])).toBe(false)
    // Off: not even called.
    expect(mcpBodyAllowed(call(letter), [])).toBe(false)
    expect(mcpBodyAllowed(call(letter), ['vk'])).toBe(false)
    for (const body of [
      call(),
      call({ ...letter, to: 'someone@example.com' }),
      call({ ...letter, bcc: 'someone@example.com' }),
      call({ ...letter, attachments: [{ file: '../Отчёт.pdf' }] }),
      call({ ...letter, attachments: [{ url: 'https://example.com/file.pdf' }] }),
      call({ ...letter, html: '<b>x</b>' }),
      call({ ...letter, subject: 'Тема\r\nBcc: someone@example.com' }),
      call({ ...letter, subject: 'Тема\u0000' }),
      call({ ...letter, subject: '' }),
      call({ ...letter, subject: 'x'.repeat(201) }),
      call({ ...letter, body: 'x'.repeat(20_001) }),
      call({ ...letter, body: 'Текст\u0007' }),
      call({ subject: letter.subject }),
      call(letter, 'mail_send_to'),
    ])
      expect(mcpBodyAllowed(body, ['mail']), JSON.stringify(body)).toBe(false)
  })
})

describe('the precise refusal of the arguments of artifact_* (plan 101, С3, ОН15)', () => {
  const artifactId = '7b8f2a4e-1c3d-4e5f-8a9b-0c1d2e3f4a5b'
  const body = (name: string, args?: unknown, extra: Record<string, unknown> = {}) => ({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }), ...extra },
  })
  const refusal = (name: string, args: unknown) => {
    const request = body(name, args)
    // The call is refused either way: the policy never lets it reach the tool.
    expect(mcpBodyAllowed(request, ['artifacts', 'artifact_changes', 'artifact_layout'])).toBe(
      false,
    )
    return mcpArgumentsRefusal(request, ['artifacts', 'artifact_changes', 'artifact_layout'])
  }

  it('names each field by its path and what it takes, in the words of the schema', () => {
    expect(
      refusal('artifact_edit', {
        artifactId,
        opId: 'a1',
        ops: [
          { op: 'edit', block: 'intro', find: 'а', replace: 'б' },
          { op: 'edit', block: 'intro', find: 'а', replace: 'б' },
          { op: 'edit', block: 'intro', find: 'а', replace: 'б' },
          { op: 'insert', after: null, kind: 'html', content: 5 },
        ],
      }),
    ).toEqual({
      code: 'ARTIFACT_OP_INVALID',
      message:
        'The arguments of artifact_edit do not fit its schema, nothing was done: ops[3].content: a string, or leave the key out. Fix these fields and call again.',
    })
    expect(
      refusal('artifact_edit', {
        artifactId,
        opId: 'a1',
        ops: [{ op: 'replace', block: 'a', content: 'x' }],
      })?.message,
    ).toContain('ops[0].ifRev: required — an integer')
    expect(
      refusal('artifact_edit', { artifactId, opId: 'a1', ops: [{ op: 'rewrite' }] })?.message,
    ).toContain('ops[0].op: one of "insert", "replace", "edit", "move", "delete", "props", "title"')
    expect(refusal('artifact_layout', { artifactId, frame: 'Слайд 1' })?.message).toContain(
      'frame: a section id is 1–40 lower-case letters, digits and hyphens, or leave the key out',
    )
    // `frames` of plan 101, С7: a list or "all"; into the list by its index, never echoing the key.
    expect(refusal('artifact_layout', { artifactId, frames: 'every' })?.message).toContain(
      'frames: a list, or exactly "all", or leave the key out',
    )
    expect(refusal('artifact_layout', { artifactId, frames: [] })?.message).toContain(
      'frames: at least 1 item',
    )
    const frameKey = refusal('artifact_layout', { artifactId, frames: ['s1', 'BAD KEY 7'] })!
    expect(frameKey.message).toContain(
      'frames[1]: a section id is 1–40 lower-case letters, digits and hyphens',
    )
    expect(frameKey.message).not.toContain('BAD KEY')
    // frame with frames fits the schema: the tool refuses it in its own words (С7).
    expect(
      mcpBodyAllowed(body('artifact_layout', { artifactId, frame: 's1', frames: 'all' }), [
        'artifact_layout',
      ]),
    ).toBe(true)
    expect(refusal('artifact_create', { kind: 'deck', title: 'План' })?.message).toContain(
      'kind: one of "document", "canvas", "slides", "image"',
    )
    expect(refusal('artifact_read', {})?.message).toContain('artifactId: required — a UUID')
    expect(refusal('artifact_edit', { artifactId, opId: 'a1', ops: [] })?.message).toContain(
      'ops: at least 1 item',
    )
    expect(refusal('artifact_trash', { artifactId, confirmedByClient: false })?.message).toContain(
      'confirmedByClient: exactly true',
    )
  })

  it('echoes nothing of the call: no value, no name of a key the schema does not know', () => {
    const unknown = refusal('artifact_read', { artifactId, sekretToken: 'tok-123' })!
    expect(unknown.message).toContain(
      'arguments: an unknown key — leave it out; the keys are artifactId, part, from, blocks, sinceSeq',
    )
    const props = refusal('artifact_edit', {
      artifactId,
      opId: 'a1',
      ops: [
        {
          op: 'insert',
          after: null,
          kind: 'frame',
          props: { PasswordKey: 1, apiKey: { value: 'sk-live-999' } },
          extraField: 'leak-me',
        },
      ],
    })!
    expect(props.message).toContain('ops[0].props: a key of the form')
    expect(props.message).toContain('ops[0].props: each value is a number, or a string')
    expect(props.message).toContain('ops[0]: an unknown key — leave it out')
    const values = refusal('artifact_layout', { artifactId: 'not-an-id-777', frame: 'BAD KEY 42' })!
    expect(values.message).toContain('artifactId: a UUID')
    for (const message of [unknown.message, props.message, values.message])
      for (const foreign of [
        'sekret',
        'tok-123',
        'Password',
        'apiKey',
        'sk-live',
        'extraField',
        'leak',
        'not-an-id',
        'BAD KEY',
      ])
        expect(message).not.toContain(foreign)
    expect(props.message.length).toBeLessThanOrEqual(900)
  })

  it('leaves every other refused request a bare refusal', () => {
    const wrong = { artifactId: 'x' }
    // A tool the request is not offered, or not of the artifacts.
    expect(mcpArgumentsRefusal(body('artifact_read', wrong), ['pages'])).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_trash', { artifactId }), ['artifacts'])).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_render', wrong), ['artifact_layout'])).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_render', wrong), ['artifact_vision'])).not.toBeNull()
    expect(mcpArgumentsRefusal(body('memory_save', { kind: 'x' }), ['memory'])).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_unknown', wrong), ['artifacts'])).toBeNull()
    expect(
      mcpArgumentsRefusal(body('doc_read', { docId: 'x' }), ['artifacts', 'artifact_synonyms']),
    ).toBeNull()
    // More than the arguments is wrong: the envelope, the params, the id, the bounds.
    expect(
      mcpArgumentsRefusal(body('artifact_read', wrong, { extra: 1 }), ['artifacts']),
    ).toBeNull()
    expect(
      mcpArgumentsRefusal({ ...body('artifact_read', wrong), id: undefined }, ['artifacts']),
    ).toBeNull()
    expect(
      mcpArgumentsRefusal({ ...body('artifact_read', wrong), extra: 1 }, ['artifacts']),
    ).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_read', 'text'), ['artifacts'])).toBeNull()
    expect(
      mcpArgumentsRefusal(body('artifact_read', JSON.parse('{"__proto__":{"a":1}}')), [
        'artifacts',
      ]),
    ).toBeNull()
    // Arguments that fit are not refused here at all.
    expect(mcpArgumentsRefusal(body('artifact_read', { artifactId }), ['artifacts'])).toBeNull()
    expect(mcpArgumentsRefusal(body('artifact_list'), ['artifacts'])).toBeNull()
  })
})

describe('the look of the cabinet of the chat’s author (plan 109, §C.1)', () => {
  const userId = '01960000-0000-7000-8000-0000000000e1'
  const access: McpTurnAccess = {
    keyId: '01960000-0000-7000-8000-000000000001',
    taskId: '01960000-0000-7000-8000-000000000002',
    workspaceId: '01960000-0000-7000-8000-000000000003',
    sessionId: 'synthetic',
    turn: 1,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: false },
    appearance: { userId, agentMayChange: true },
  }
  const base = { allowedHosts: ['mcp'], allowLocalOrigin: false }
  const security: McpSecurity = { ...base }
  const both = ['appearance', 'appearance_changes'] as const
  const call = (name: string, args?: unknown) => ({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })

  it('is offered with an author who allows it and a client who watches, and not otherwise', () => {
    const look = (turn: McpTurnAccess) => among(mcpToolFamiliesOf(turn, security), ...both)
    expect(look(access)).toEqual([...both])
    expect(look({ ...access, unattended: false })).toEqual([...both])
    // No author, the author turned it off, a pass without its client: neither family (К12).
    expect(look({ ...access, appearance: null })).toEqual([])
    expect(look({ ...access, appearance: undefined })).toEqual([])
    expect(look({ ...access, appearance: { userId, agentMayChange: false } })).toEqual([])
    expect(look({ ...access, unattended: true })).toEqual([])
    // The memory has nothing to do with it.
    expect(look({ ...access, memory: null })).toEqual([...both])
  })

  it('admits the reads to appearance and the changes to appearance_changes alone', () => {
    const reads = [
      call('appearance_get'),
      call('appearance_get', {}),
      call('appearance_get', { include: ['presets', 'catalog', 'images'] }),
      call('appearance_check', { changes: { scheme: 'dark' } }),
    ]
    const changes = [
      call('appearance_set', { changes: { colors: { accent: '#2F6FEB' } } }),
      call('appearance_set', {
        changes: { colorsFrom: { colours: [{ hex: '#112233', weight: 0.6 }] } },
      }),
      call('appearance_set', { changes: { background: { kind: 'motion', preset: 'aurora' } } }),
      call('appearance_reset'),
      call('appearance_reset', {}),
      call('appearance_reset', { parts: ['colors', 'background'] }),
    ]
    for (const body of reads) {
      expect(mcpBodyAllowed(body, ['appearance']), JSON.stringify(body)).toBe(true)
      expect(mcpBodyAllowed(body, ['appearance_changes']), JSON.stringify(body)).toBe(false)
    }
    for (const body of changes) {
      expect(mcpBodyAllowed(body, ['appearance_changes']), JSON.stringify(body)).toBe(true)
      expect(mcpBodyAllowed(body, ['appearance']), JSON.stringify(body)).toBe(false)
    }
    for (const body of [
      call('appearance_set', { changes: {} }),
      call('appearance_set', { changes: { roles: { light: { accent: '#000000' } } } }),
      call('appearance_set', { changes: { colors: { accent: 'red' } } }),
      call('appearance_set', { changes: { scheme: 'dark' }, userId }),
      call('appearance_reset', { parts: ['everything'] }),
      call('appearance_get', { include: ['secrets'] }),
    ])
      expect(mcpBodyAllowed(body, [...both]), JSON.stringify(body)).toBe(false)
  })

  it('answers a stale change of a pass without its client as SCHEDULE_FORBIDDEN, not a bare 400', () => {
    for (const body of [
      call('appearance_set', { changes: { scheme: 'dark' } }),
      call('appearance_set', {}),
      call('appearance_reset'),
    ])
      expect(mcpCallNeedsClient(body), JSON.stringify(body)).toBe(true)
    // The reads need nobody's word.
    expect(mcpCallNeedsClient(call('appearance_get', {}))).toBe(false)
    expect(mcpCallNeedsClient(call('appearance_check', { changes: { scheme: 'dark' } }))).toBe(
      false,
    )
  })

  it('refuses wrong arguments as APPEARANCE_INVALID: the path and what it takes, never the value', () => {
    const secret = 'expression(alert(1))'
    const refusalOf = (name: string, args: unknown) => {
      const body = call(name, args)
      expect(mcpBodyAllowed(body, [...both])).toBe(false)
      return mcpArgumentsRefusal(body, [...both])
    }
    const accent = refusalOf('appearance_set', { changes: { colors: { accent: secret } } })
    expect(accent?.code).toBe('APPEARANCE_INVALID')
    expect(accent?.message).toContain('changes.colors.accent')
    expect(accent?.message).not.toContain(secret)
    const scheme = refusalOf('appearance_check', { changes: { scheme: secret } })
    expect(scheme).toMatchObject({ code: 'APPEARANCE_INVALID' })
    expect(scheme?.message).toContain('changes.scheme')
    expect(scheme?.message).toContain('"dark"')
    expect(scheme?.message).not.toContain(secret)
    const unknown = refusalOf('appearance_set', { changes: { scheme: 'dark', [secret]: 1 } })
    expect(unknown?.code).toBe('APPEARANCE_INVALID')
    expect(unknown?.message).not.toContain(secret)
    const parts = refusalOf('appearance_reset', { parts: [secret] })
    expect(parts?.code).toBe('APPEARANCE_INVALID')
    expect(parts?.message).toContain('parts[0]')
    expect(parts?.message).not.toContain(secret)
    expect(refusalOf('appearance_set', { changes: {} })?.message).toContain('nothing to change')
    // Not offered, or arguments that fit: no refusal of the tool here.
    expect(
      mcpArgumentsRefusal(call('appearance_set', { changes: { scheme: secret } }), []),
    ).toBeNull()
    expect(
      mcpArgumentsRefusal(call('appearance_set', { changes: { scheme: 'dark' } }), [...both]),
    ).toBeNull()
    // The artifacts keep their own code.
    expect(
      mcpArgumentsRefusal(call('artifact_read', { artifactId: 'x' }), ['artifacts'])?.code,
    ).toBe('ARTIFACT_OP_INVALID')
  })
})
