import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createBrowserWorkerClient } from '@repo/browser-link'

import {
  BROWSER_TOOL_RESPONSE_MAX_BYTES,
  browserDownloadLimits,
  browserDownloadPart,
  browserTaskCodes,
  browserTaskError,
  conflict,
  DomainError,
  type BrowserActionRequest,
  type BrowserToolResult,
  type KvSecret,
} from '@repo/domain'
import { newTurnKeys } from '@repo/turn-keys'
import { describe, expect, it, vi } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import { contentMaskPath, ContentPrivacy } from '../privacy/content-privacy.ts'
import {
  McpWebService,
  WEB_LEAVE_SITE,
  webRefusal,
  webRefusalOf,
  type McpWebOptions,
} from './mcp-web.ts'
import type { McpWebAdmission, McpWebStore } from './mcp-web-store.ts'

const SITE = 'https://site.example.test/'
const PAGE = { pageId: 1, url: `${SITE}wp-admin/post-new.php`, title: 'Добавить запись' }

function scopeOf(): McpTurnAccess {
  return {
    keyId: randomUUID(),
    taskId: randomUUID(),
    workspaceId: randomUUID(),
    sessionId: 'synthetic',
    turn: 2,
    firstEpoch: 1,
    epoch: 1,
    requirements: { repository: false, browser: true },
  }
}

/** What the worker answers each tool with when a test does not say otherwise. */
function resultOf(request: BrowserActionRequest): BrowserToolResult {
  const { action } = request
  switch (action.tool) {
    case 'web_observe':
      return {
        tool: 'web_observe',
        observation: 'o1',
        page: PAGE,
        tabs: [PAGE],
        controller: 'agent',
        tree: '- textbox "Добавить заголовок" [ref=e3]',
        truncated: false,
      }
    case 'web_tab':
      return { tool: 'web_tab', page: PAGE, tabs: [PAGE] }
    case 'web_upload':
      return { tool: 'web_upload', page: PAGE, uploaded: action.attachmentIds.length }
    case 'web_wait':
      return { tool: 'web_wait', page: PAGE, matched: true }
    case 'web_help':
      return { tool: 'web_help', requested: true, reason: action.reason }
    case 'web_verify':
      return { tool: 'web_verify', objects: [], matched: true }
    case 'web_screenshot':
      return { tool: 'web_screenshot', page: PAGE, attached: true, number: 1 }
    case 'web_download':
      return { tool: 'web_download', downloads: [] }
    default:
      return { tool: action.tool, page: PAGE }
  }
}

function fixture<Scope extends McpTurnAccess = McpTurnAccess>(
  options: { scope?: Scope; store?: Partial<McpWebStore>; service?: McpWebOptions } = {},
) {
  const scope = (options.scope ?? scopeOf()) as Scope
  const sessionId = randomUUID()
  const assignmentId = randomUUID()
  const clock = { now: 1_000_000 }
  const admission = (): McpWebAdmission => ({
    assignmentId,
    session: { id: sessionId, status: 'ready' },
    now: new Date(clock.now),
    deadlineAt: new Date(clock.now + 600_000),
  })
  const base = {
    admit: vi.fn<McpWebStore['admit']>(async () => admission()),
    sessionState: vi.fn<McpWebStore['sessionState']>(async () => 'ready'),
    attachmentsOfTask: vi.fn<McpWebStore['attachmentsOfTask']>(async () => true),
  } satisfies McpWebStore
  const store = { ...base, ...options.store } as typeof base
  const worker = {
    action: vi.fn(
      async (
        _session: string,
        request: BrowserActionRequest,
        _options?: { signal?: AbortSignal },
      ) => resultOf(request),
    ),
  }
  // Vault: the contact map of the task (CAS).
  const records = new Map<string, KvSecret>()
  const secrets = {
    kvRead: vi.fn(async (path: string): Promise<KvSecret | null> => records.get(path) ?? null),
    kvWrite: vi.fn(async (path: string, data: Record<string, string>, opts?: { cas?: number }) => {
      const version = records.get(path)?.version ?? 0
      if (opts?.cas !== version) throw conflict('Synthetic CAS mismatch')
      records.set(path, { data: { ...data }, version: version + 1 })
      return { version: version + 1 }
    }),
  }
  const service = new McpWebService(
    { store, worker, privacy: new ContentPrivacy(secrets) },
    { now: () => clock.now, ...options.service },
  )
  /** A contact the task already knows, as the marker the agent saw. */
  const known = (value: string) => {
    const id = randomUUID()
    const path = contentMaskPath({
      siteId: scope.taskId,
      taskId: scope.taskId,
    })
    const entries = JSON.parse(records.get(path)?.data.entries ?? '[]') as unknown[]
    records.set(path, {
      version: (records.get(path)?.version ?? 0) + 1,
      data: { entries: JSON.stringify([...entries, { id, kind: 'email', value }]) },
    })
    return `[[raditi:email:${id}]]`
  }
  return { scope, sessionId, assignmentId, clock, store, worker, records, secrets, service, known }
}

/** The refusal of a call: its fixed code and fixed text, nothing else. */
const refused = (code: keyof typeof browserTaskCodes) =>
  expect.objectContaining({ name: 'DomainError', code })

describe('the web tools of a chat without a site (plan 61, §5.3, §5.5)', () => {
  const chat = (): McpTurnAccess => scopeOf()

  it('reads a page as it is, and still gives back a contact marker of an earlier turn', async () => {
    const { scope, service, worker, records, known } = fixture({ scope: chat() })
    worker.action.mockResolvedValueOnce({
      tool: 'web_observe',
      observation: 'o1',
      page: PAGE,
      tabs: [PAGE],
      controller: 'agent',
      tree: '- text "anna@example.test" [ref=e5]',
      truncated: false,
    })
    // The data of a page is the client's own (the owner's decision of 09.11.2026): no marker.
    const answer = await service.call(scope, 'web_observe', {})
    expect(JSON.stringify(answer)).toContain('anna@example.test')
    expect(records.has(`kv/content-masks/${scope.taskId}/${scope.taskId}`)).toBe(false)
    // A marker the map of the task kept from before (under the id of the task) gives its contact.
    const marker = known('boris@example.test')
    await service.call(scope, 'web_fill', {
      observation: 'o1',
      ref: 'e5',
      text: marker,
    })
    expect(worker.action.mock.calls.at(-1)?.[1].action).toMatchObject({
      text: 'boris@example.test',
    })
  })

  it('opens a full address, and no path: there is no site to take it', async () => {
    const { scope, service, worker } = fixture({ scope: chat() })
    await service.call(scope, 'web_open', { url: 'https://other.example.test/' })
    await expect(service.call(scope, 'web_open', { url: '/news/' })).rejects.toEqual(
      refused('BROWSER_ADDRESS_DENIED'),
    )
    expect(worker.action.mock.calls.map((call) => call[1].action)).toEqual([
      { tool: 'web_open', url: 'https://other.example.test/' },
    ])
  })

  it('passes observe on with the address, and masks the tree of the open answer', async () => {
    const { scope, service, worker } = fixture({ scope: chat() })
    const landed = 'https://other.example.test/reset?key=AbC123'
    worker.action.mockResolvedValueOnce({
      tool: 'web_open',
      observation: 'o1',
      page: { pageId: 1, url: landed, title: 'Сброс' },
      tabs: [{ pageId: 1, url: landed, title: 'Сброс' }],
      controller: 'agent',
      tree: '- link "Удалить" [ref=e7]:\n  - /url: delete?_wpnonce=0a1b2c',
      truncated: false,
    })
    const answer = await service.call(scope, 'web_open', { url: landed, observe: true })
    expect(worker.action.mock.calls.at(-1)?.[1].action).toEqual({
      tool: 'web_open',
      url: landed,
      observe: true,
    })
    expect(answer).toMatchObject({ tool: 'web_open', observation: 'o1', truncated: false })
    expect(JSON.stringify(answer)).not.toMatch(/AbC123|0a1b2c/)
  })
})

describe('the web tools of a browser task', () => {
  it('passes an action to the session of the task in the admitted turn', async () => {
    const { scope, service, worker, store, sessionId, assignmentId } = fixture()
    const answer = await service.call(scope, 'web_click', { observation: 'o1', ref: 'e3' })
    expect(store.admit).toHaveBeenCalledExactlyOnceWith(scope)
    expect(worker.action).toHaveBeenCalledExactlyOnceWith(
      sessionId,
      {
        taskId: scope.taskId,
        assignmentId,
        action: { tool: 'web_click', observation: 'o1', ref: 'e3' },
      },
      { signal: expect.any(AbortSignal) },
    )
    expect(answer).toEqual({ tool: 'web_click', page: PAGE })
  })

  it('asks the worker to only read in a pass of a scheduled run without its client (plan 82, Зп28)', async () => {
    const { scope, service, worker, sessionId, assignmentId } = fixture({
      scope: { ...scopeOf(), unattended: true },
    })
    worker.action.mockRejectedValueOnce(browserTaskError('BROWSER_READ_ONLY'))
    // The worker's refusal of a save reaches the agent with its fixed code and text.
    await expect(
      service.call(scope, 'web_click', { observation: 'o1', ref: 'e5' }),
    ).rejects.toMatchObject({
      code: 'BROWSER_READ_ONLY',
      message: browserTaskCodes.BROWSER_READ_ONLY.message,
    })
    // Every action of the pass says so, a read too.
    await service.call(scope, 'web_observe', {})
    expect(worker.action.mock.calls.map((call) => call[1])).toEqual([
      {
        taskId: scope.taskId,
        assignmentId,
        action: { tool: 'web_click', observation: 'o1', ref: 'e5' },
        readOnly: true,
      },
      { taskId: scope.taskId, assignmentId, action: { tool: 'web_observe' }, readOnly: true },
    ])
    expect(worker.action.mock.calls.every((call) => call[0] === sessionId)).toBe(true)
    // Once the client wrote, the pass is an ordinary chat's: no flag at all.
    const attended = fixture({ scope: { ...scopeOf(), unattended: false } })
    await attended.service.call(attended.scope, 'web_observe', {})
    expect(attended.worker.action.mock.calls[0]?.[1]).not.toHaveProperty('readOnly')
  })

  it('asks the worker for a snapshot for the client and gives the model only its number', async () => {
    const { scope, service, worker } = fixture()
    const answer = await service.call(scope, 'web_screenshot', {})
    expect(worker.action.mock.calls[0]?.[1].action).toEqual({ tool: 'web_screenshot' })
    expect(answer).toEqual({ tool: 'web_screenshot', page: PAGE, attached: true, number: 1 })
  })

  it('refuses every call when the turn or the session is gone, before the worker', async () => {
    const { scope, service, worker } = fixture({
      store: {
        admit: vi.fn<McpWebStore['admit']>(async () => {
          throw new Error('connection to db.internal refused')
        }),
      },
    })
    const error = await service.call(scope, 'web_observe', {}).catch((caught: unknown) => caught)
    expect(error).toEqual(refused('BROWSER_SESSION_UNAVAILABLE'))
    expect((error as DomainError).message).toBe(
      browserTaskCodes.BROWSER_SESSION_UNAVAILABLE.message,
    )
    expect(JSON.stringify(error)).not.toContain('db.internal')
    expect(worker.action).not.toHaveBeenCalled()
  })

  it('refuses a turn credential in anything it would send, before the database', async () => {
    const { scope, service, store, worker } = fixture()
    const keys = newTurnKeys()
    for (const [tool, args] of [
      ['web_fill', { observation: 'o1', ref: 'e3', text: `ключ ${keys.llmApiKey}` }],
      ['web_type', { text: keys.mcpToken }],
      ['web_open', { url: `/wp-admin/?k=${keys.mcpToken}` }],
      ['web_dialog', { accept: true, text: keys.llmApiKey }],
      ['web_help', { reason: 'other', message: `Ключ ${keys.mcpToken}` }],
    ] as const)
      await expect(service.call(scope, tool, args as never)).rejects.toEqual(
        refused('BROWSER_ACTION_DENIED'),
      )
    expect(store.admit).not.toHaveBeenCalled()
    expect(worker.action).not.toHaveBeenCalled()
  })

  it("sends only files of the task's messages", async () => {
    const { scope, service, store, worker } = fixture()
    const ids = [randomUUID(), randomUUID()]
    await service.call(scope, 'web_upload', { attachmentIds: ids })
    expect(store.attachmentsOfTask).toHaveBeenCalledWith(scope.taskId, ids)
    expect(worker.action.mock.calls[0]![1].action).toEqual({
      tool: 'web_upload',
      attachmentIds: ids,
    })
    store.attachmentsOfTask.mockResolvedValueOnce(false)
    await expect(
      service.call(scope, 'web_upload', { observation: 'o1', ref: 'e7', attachmentIds: ids }),
    ).rejects.toEqual(refused('BROWSER_ATTACHMENT_UNKNOWN'))
    expect(worker.action).toHaveBeenCalledTimes(1)
  })

  it('types the contacts the markers of the task hide, and refuses a marker it does not know', async () => {
    const { scope, service, worker, known } = fixture()
    const marker = known('anna@example.test')
    await service.call(scope, 'web_fill', {
      observation: 'o1',
      ref: 'e3',
      text: `Пишите: ${marker}`,
    })
    await service.call(scope, 'web_type', { text: marker })
    expect(worker.action.mock.calls.map((call) => call[1].action)).toEqual([
      { tool: 'web_fill', observation: 'o1', ref: 'e3', text: 'Пишите: anna@example.test' },
      { tool: 'web_type', text: 'anna@example.test' },
    ])
    await expect(
      service.call(scope, 'web_type', { text: `[[raditi:email:${randomUUID()}]]` }),
    ).rejects.toEqual(refused('BROWSER_ACTION_FAILED'))
    // What the agent waits for or asks the client keeps its markers: nothing of it reaches the site.
    await service.call(scope, 'web_help', { reason: 'confirm', message: `Ответить ${marker}?` })
    expect(worker.action.mock.calls.at(-1)![1].action).toEqual({
      tool: 'web_help',
      reason: 'confirm',
      message: `Ответить ${marker}?`,
    })
  })

  it('gives the agent the contacts of the page as they are (the owner’s decision of 09.11.2026)', async () => {
    const { scope, service, worker, records } = fixture()
    const at = `${SITE}wp-admin/edit.php?s=anna@example.test`
    worker.action.mockResolvedValueOnce({
      tool: 'web_observe',
      observation: 'o4',
      page: { pageId: 1, url: at, title: 'Записи — anna@example.test' },
      tabs: [{ pageId: 1, url: at, title: 'Записи — anna@example.test' }],
      controller: 'agent',
      tree: '- text "Автор: anna@example.test, +7 (999) 123-45-67" [ref=e5]',
      truncated: false,
      dialog: { kind: 'confirm', message: 'Написать anna@example.test?' },
      checkpoint: { kind: 'post', objectId: '79991234567', state: 'seen' },
    })
    const answer = await service.call(scope, 'web_observe', {})
    const text = JSON.stringify(answer)
    expect(text).toContain('anna@example.test')
    expect(text).toContain('+7 (999) 123-45-67')
    expect(text).not.toContain('[[raditi:')
    expect(answer).toMatchObject({
      observation: 'o4',
      controller: 'agent',
      dialog: { message: 'Написать anna@example.test?' },
      checkpoint: { kind: 'post', objectId: '79991234567', state: 'seen' },
    })
    // No contact map is written for a page any more.
    expect(records.has(contentMaskPath({ siteId: scope.taskId, taskId: scope.taskId }))).toBe(false)
  })

  it('gives what a check of the site reads as it is: titles and addresses of the objects', async () => {
    const { scope, service, worker } = fixture()
    worker.action.mockResolvedValueOnce({
      tool: 'web_verify',
      matched: true,
      objects: [
        {
          kind: 'post',
          objectId: '12',
          state: 'verified',
          object: {
            kind: 'post',
            objectId: '12',
            title: 'Пишите на anna@example.test',
            status: 'publish',
            url: `${SITE}?p=12`,
            editUrl: `${SITE}wp-admin/post.php?post=12&action=edit`,
            images: 2,
            files: 1,
            featuredImage: true,
          },
        },
      ],
    })
    const answer = await service.call(scope, 'web_verify', { expect: 'publish' })
    expect(answer).toMatchObject({
      matched: true,
      objects: [
        {
          objectId: '12',
          state: 'verified',
          object: { title: 'Пишите на anna@example.test', status: 'publish', images: 2 },
        },
      ],
    })
  })

  it('gives the model no secret of an address, even from a worker that left one', async () => {
    const { scope, service, worker } = fixture()
    const reset = `${SITE}wp-login.php?action=rp&key=AbC123&login=admin`
    worker.action.mockResolvedValueOnce({
      tool: 'web_observe',
      observation: 'o2',
      page: { pageId: 1, url: reset, title: 'Новый пароль' },
      tabs: [
        { pageId: 1, url: reset, title: 'Новый пароль' },
        { pageId: 2, url: `${SITE}wp-admin/admin.php?page=crm#/subscribers/12`, title: 'CRM' },
      ],
      controller: 'agent',
      tree: '- link "В корзину" [ref=e7]:\n  - /url: post.php?post=12&action=trash&_wpnonce=0a1b2c',
      truncated: false,
    })
    const answer = await service.call(scope, 'web_observe', {})
    expect(answer).toMatchObject({
      page: { url: `${SITE}wp-login.php?action=rp&key=[hidden]&login=admin` },
      tabs: [{ url: expect.any(String) }, { url: `${SITE}wp-admin/admin.php?page=crm#[hidden]` }],
      tree: '- link "В корзину" [ref=e7]:\n  - /url: post.php?post=12&action=trash&_wpnonce=[hidden]',
    })
    expect(JSON.stringify(answer)).not.toMatch(/AbC123|0a1b2c|subscribers/)

    worker.action.mockResolvedValueOnce({
      tool: 'web_verify',
      matched: true,
      objects: [
        {
          kind: 'post',
          objectId: '12',
          state: 'verified',
          object: {
            kind: 'post',
            objectId: '12',
            title: 'Новость',
            status: 'draft',
            url: `${SITE}?p=12&preview=true&preview_nonce=f00d`,
            editUrl: `${SITE}wp-admin/post.php?post=12&action=edit`,
            images: 0,
            files: 0,
            featuredImage: false,
          },
        },
      ],
    })
    expect(await service.call(scope, 'web_verify', {})).toMatchObject({
      objects: [
        {
          object: {
            url: `${SITE}?p=12&preview=true&preview_nonce=[hidden]`,
            editUrl: `${SITE}wp-admin/post.php?post=12&action=edit`,
          },
        },
      ],
    })
  })

  it('never takes a marker a page writes for one of the task, and names no fault of the map', async () => {
    const { scope, service, worker, secrets } = fixture()
    const forged = `[[raditi:email:${randomUUID()}]]`
    worker.action.mockResolvedValueOnce({
      ...(resultOf({
        taskId: scope.taskId,
        assignmentId: randomUUID(),
        action: { tool: 'web_observe' },
      }) as Extract<BrowserToolResult, { tool: 'web_observe' }>),
      tree: `- text "${forged}"`,
    })
    // The page's text comes as it is; typed back, a marker the task does not know is refused.
    expect(JSON.stringify(await service.call(scope, 'web_observe', {}))).toContain(forged)
    await expect(
      service.call(scope, 'web_fill', { observation: 'o1', ref: 'e1', text: forged }),
    ).rejects.toEqual(refused('BROWSER_ACTION_FAILED'))
    // A map that cannot be read leaves the browser out of reach, and says nothing of Vault.
    secrets.kvRead.mockRejectedValueOnce(new Error('vault.internal:8200 sealed'))
    const unavailable = await service
      .call(scope, 'web_fill', { observation: 'o1', ref: 'e1', text: forged })
      .catch((caught: unknown) => caught)
    expect(unavailable).toEqual(refused('BROWSER_SESSION_UNAVAILABLE'))
    expect(JSON.stringify(unavailable)).not.toMatch(/vault/)
  })

  it('answers a refusal of the worker with its fixed code and text, anything else as its own', async () => {
    const { scope, service, worker } = fixture()
    for (const code of [
      'BROWSER_USER_IN_CONTROL',
      'BROWSER_STALE_OBSERVATION',
      'BROWSER_CHECKPOINT_UNVERIFIED',
      'BROWSER_UPLOAD_REFUSED',
    ] as const) {
      worker.action.mockRejectedValueOnce(browserTaskError(code))
      const error = await service
        .call(scope, 'web_click', { observation: 'o1', ref: 'e3' })
        .catch((caught: unknown) => caught)
      expect(error).toEqual(refused(code))
      expect((error as DomainError).message).toBe(browserTaskCodes[code].message)
    }
    // Another refusal of the worker (a wrong token, a bad request) leaves the browser out of reach.
    worker.action.mockRejectedValueOnce(
      new DomainError('UNAUTHORIZED', 'The browser worker refused the request', 401),
    )
    await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
      refused('BROWSER_SESSION_UNAVAILABLE'),
    )
    // The budget of the call ran out: the action may have happened, the agent looks again.
    worker.action.mockRejectedValueOnce(
      new DOMException('The operation timed out.', 'TimeoutError'),
    )
    await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(refused('BROWSER_TIMEOUT'))
  })

  it('gives the worker what is left of the call and of the turn', async () => {
    const { scope, service, worker, store, clock, sessionId, assignmentId } = fixture({
      service: { callBudgetMs: 50_000 },
    })
    let signal: AbortSignal | undefined
    worker.action.mockImplementationOnce(async (_session, request, options) => {
      signal = options?.signal
      return resultOf(request)
    })
    await service.call(scope, 'web_observe', {})
    expect(signal?.aborted).toBe(false)
    // The turn ends in half a second: no action starts in it.
    store.admit.mockResolvedValueOnce({
      assignmentId,
      session: { id: sessionId, status: 'ready' },
      now: new Date(clock.now),
      deadlineAt: new Date(clock.now + 500),
    })
    await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
      refused('BROWSER_SESSION_UNAVAILABLE'),
    )
    expect(worker.action).toHaveBeenCalledTimes(1)
  })

  describe('a browser that is still starting (plan 61, К11)', () => {
    /** A call that finds the session `starting`; each pause moves the clock by `stepMs`. */
    function starting(options: { stepMs?: number; budgetMs?: number; turnMs?: number } = {}) {
      const stepMs = options.stepMs ?? 1_000
      const clock = { now: 1_000_000 }
      const sleep = vi.fn(async (ms: number) => {
        clock.now += stepMs
        expect(ms).toBe(250)
      })
      const g = fixture({
        service: {
          callBudgetMs: options.budgetMs ?? 50_000,
          now: () => clock.now,
          sleep,
        },
      })
      // The first call of the turn opens the session; the wait ends with a browser that is up.
      let admitted = 0
      g.store.admit.mockImplementation(async () => ({
        assignmentId: g.assignmentId,
        session: { id: g.sessionId, status: admitted++ === 0 ? 'starting' : 'ready' },
        now: new Date(clock.now),
        deadlineAt: new Date(clock.now + (options.turnMs ?? 600_000)),
      }))
      g.store.sessionState.mockResolvedValue('starting')
      return { ...g, clock, sleep }
    }

    it('waits for it and acts, with what is left of the call after the wait', async () => {
      const g = starting()
      g.store.sessionState
        .mockResolvedValueOnce('starting')
        .mockResolvedValueOnce('starting')
        .mockResolvedValueOnce('ready')
      let budget: number | undefined
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      g.worker.action.mockImplementationOnce(async (_session, request) => {
        budget = timeout.mock.calls.at(-1)?.[0]
        return resultOf(request)
      })
      await expect(g.service.call(g.scope, 'web_observe', {})).resolves.toMatchObject({
        tool: 'web_observe',
      })
      expect(g.store.sessionState).toHaveBeenCalledTimes(3)
      expect(g.store.sessionState).toHaveBeenCalledWith(g.sessionId)
      // 50 s less the two seconds of the wait: the budget is counted after it, not before.
      expect(budget).toBe(48_000)
      timeout.mockRestore()
    })

    it('admits the call again after the wait: the turn may have ended meanwhile', async () => {
      const g = starting()
      g.store.admit
        .mockResolvedValueOnce({
          assignmentId: g.assignmentId,
          session: { id: g.sessionId, status: 'starting' },
          now: new Date(g.clock.now),
          deadlineAt: new Date(g.clock.now + 600_000),
        })
        .mockRejectedValueOnce(new Error('the key was revoked'))
      g.store.sessionState.mockResolvedValue('ready')
      const help = { reason: 'confirm', message: 'Подтвердите публикацию' } as const
      await expect(g.service.call(g.scope, 'web_help', help)).rejects.toEqual(
        refused('BROWSER_SESSION_UNAVAILABLE'),
      )
      expect(g.store.admit).toHaveBeenCalledTimes(2)
      expect(g.worker.action).not.toHaveBeenCalled()
    })

    it('acts for no other turn than the one that waited', async () => {
      const g = starting()
      g.store.sessionState.mockResolvedValue('ready')
      const opened = {
        session: { id: g.sessionId, status: 'starting' as const },
        now: new Date(g.clock.now),
        deadlineAt: new Date(g.clock.now + 600_000),
      }
      g.store.admit
        .mockResolvedValueOnce({ ...opened, assignmentId: g.assignmentId })
        .mockResolvedValueOnce({
          ...opened,
          assignmentId: randomUUID(),
          session: { id: g.sessionId, status: 'ready' },
        })
      await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_SESSION_UNAVAILABLE'),
      )
      expect(g.worker.action).not.toHaveBeenCalled()
    })

    it('counts the turn again after the wait: the action gets what is left of it', async () => {
      const g = starting()
      g.store.sessionState.mockResolvedValue('ready')
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      const opened = { assignmentId: g.assignmentId, now: new Date(g.clock.now) }
      g.store.admit
        .mockResolvedValueOnce({
          ...opened,
          session: { id: g.sessionId, status: 'starting' },
          deadlineAt: new Date(g.clock.now + 600_000),
        })
        .mockResolvedValueOnce({
          ...opened,
          session: { id: g.sessionId, status: 'ready' },
          deadlineAt: new Date(g.clock.now + 7_000),
        })
      await g.service.call(g.scope, 'web_observe', {})
      expect(timeout).toHaveBeenLastCalledWith(7_000)
      timeout.mockRestore()
    })

    it('answers BROWSER_STARTING when the browser it waited for gave way to another', async () => {
      const g = starting()
      g.store.sessionState.mockResolvedValue('ready')
      g.store.admit.mockImplementation(async () => ({
        assignmentId: g.assignmentId,
        session: { id: randomUUID(), status: 'starting' },
        now: new Date(g.clock.now),
        deadlineAt: new Date(g.clock.now + 600_000),
      }))
      await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_STARTING'),
      )
      expect(g.worker.action).not.toHaveBeenCalled()
    })

    it('answers BROWSER_STARTING when the call may not wait any longer: no failure', async () => {
      const g = starting()
      await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_STARTING'),
      )
      // 35 s of the 50 s, then at least 15 s stay for an action.
      expect(g.clock.now - 1_000_000).toBeGreaterThan(35_000)
      expect(g.clock.now - 1_000_000).toBeLessThanOrEqual(36_000)
      expect(g.sleep.mock.calls.length).toBe(36)
      expect(g.worker.action).not.toHaveBeenCalled()
    })

    it('counts the end of the turn as the end of the wait', async () => {
      const g = starting({ turnMs: 10_000 })
      await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_STARTING'),
      )
      expect(g.sleep).not.toHaveBeenCalled()
    })

    it.each([['failed'], ['closed'], ['lost'], [null]] as const)(
      'stops waiting for a session that went %s',
      async (status) => {
        const g = starting()
        g.store.sessionState.mockResolvedValueOnce('starting').mockResolvedValueOnce(status)
        await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
          refused('BROWSER_SESSION_UNAVAILABLE'),
        )
        expect(g.worker.action).not.toHaveBeenCalled()
      },
    )

    it('takes an outage of the database while it waits as no browser', async () => {
      const g = starting()
      g.store.sessionState.mockRejectedValueOnce(new Error('database down'))
      await expect(g.service.call(g.scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_SESSION_UNAVAILABLE'),
      )
    })

    it('never asks the state of a browser that is up', async () => {
      const { scope, service, store } = fixture()
      await service.call(scope, 'web_observe', {})
      expect(store.sessionState).not.toHaveBeenCalled()
    })

    it('passes on the refusal of a workspace that holds all its browsers', async () => {
      const { scope, service, store, worker } = fixture()
      store.admit.mockRejectedValueOnce(browserTaskError('BROWSER_WORKSPACE_BUSY'))
      await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_WORKSPACE_BUSY'),
      )
      expect(worker.action).not.toHaveBeenCalled()
    })
  })

  it('runs one call of a turn at a time and admits a waiting one again', async () => {
    const { scope, service, worker, store } = fixture()
    let release!: () => void
    const order: string[] = []
    worker.action.mockImplementationOnce(async (_session, request) => {
      order.push('first:start')
      await new Promise<void>((resolve) => {
        release = resolve
      })
      order.push('first:end')
      return resultOf(request)
    })
    worker.action.mockImplementationOnce(async (_session, request) => {
      order.push('second')
      return resultOf(request)
    })
    const first = service.call(scope, 'web_click', { observation: 'o1', ref: 'e3' })
    const second = service.call(scope, 'web_observe', {})
    await vi.waitFor(() => expect(order).toEqual(['first:start']))
    release()
    await Promise.all([first, second])
    expect(order).toEqual(['first:start', 'first:end', 'second'])
    // Each admitted before the lock; the one that waited once more under it.
    expect(store.admit).toHaveBeenCalledTimes(3)
    // A waiting call whose turn ended meanwhile does not reach the worker.
    let started = false
    worker.action.mockImplementationOnce(async (_session, request) => {
      started = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return resultOf(request)
    })
    const third = service.call(scope, 'web_click', { observation: 'o1', ref: 'e3' })
    const fourth = service.call(scope, 'web_observe', {})
    await vi.waitFor(() => {
      expect(started).toBe(true)
      expect(store.admit).toHaveBeenCalledTimes(5)
    })
    store.admit.mockRejectedValueOnce(new Error('turn ended'))
    release()
    await third
    await expect(fourth).rejects.toEqual(refused('BROWSER_SESSION_UNAVAILABLE'))
    expect(worker.action).toHaveBeenCalledTimes(3)
  })

  it('passes the worst part of a download within the bound of an answer, whole', async () => {
    const { scope, service, worker } = fixture()
    // Every byte of the part escapes to two in JSON: tabs, line breaks and quotes; and a full list.
    const text = '\t"\n'.repeat(60_000)
    const piece = browserDownloadPart(text, 1)
    const downloads = Array.from({ length: browserDownloadLimits.perSession }, (_, index) => ({
      number: index + 1,
      name: `${'Заявки на обучение '.repeat(10)}${index}.xlsx`,
      sizeBytes: browserDownloadLimits.fileBytes,
      kind: 'workbook' as const,
    }))
    worker.action.mockResolvedValueOnce({
      tool: 'web_download',
      downloads,
      file: { number: 1, name: downloads[0]!.name, part: 1, parts: piece.parts, text: piece.text },
    })
    const answer = (await service.call(scope, 'web_download', { number: 1 })) as {
      file: { text: string }
      truncated?: boolean
    }
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(
      BROWSER_TOOL_RESPONSE_MAX_BYTES,
    )
    expect(answer.file.text).toBe(piece.text)
    expect(answer.truncated).toBeUndefined()
  })

  it('keeps an answer within 64 KiB, cut where nothing is split, and says so', async () => {
    const { scope, service, worker } = fixture()
    const line = (index: number) =>
      `- text "Строка ${index}: пишите anna@example.test, заявка с сайта, перезвонить днём"`
    const tree = Array.from({ length: 1200 }, (_, index) => line(index)).join('\n')
    worker.action.mockResolvedValueOnce({
      tool: 'web_observe',
      observation: 'o9',
      page: PAGE,
      tabs: [PAGE],
      controller: 'agent',
      tree,
      truncated: false,
    })
    const answer = (await service.call(scope, 'web_observe', {})) as { tree: string }
    const size = Buffer.byteLength(JSON.stringify(answer))
    expect(size).toBeLessThanOrEqual(BROWSER_TOOL_RESPONSE_MAX_BYTES)
    expect(answer).toMatchObject({ observation: 'o9', truncated: true })
    // Whole lines.
    for (const kept of answer.tree.split('\n')) expect(kept).toMatch(/перезвонить днём"$/)
    const object = (index: number) => ({
      kind: 'post' as const,
      objectId: String(index + 1),
      state: 'verified' as const,
      object: {
        kind: 'post' as const,
        objectId: String(index + 1),
        title: 'Заголовок '.repeat(99),
        status: 'draft' as const,
        url: `${SITE}?p=${index + 1}&${'x'.repeat(1900)}`,
        editUrl: `${SITE}wp-admin/post.php?post=${index + 1}&${'y'.repeat(1900)}`,
        images: 0,
        files: 0,
        featuredImage: false,
      },
    })
    worker.action.mockResolvedValueOnce({
      tool: 'web_verify',
      matched: false,
      objects: Array.from({ length: 32 }, (_, index) => object(index)),
    })
    const verified = (await service.call(scope, 'web_verify', {})) as { objects: unknown[] }
    expect(Buffer.byteLength(JSON.stringify(verified))).toBeLessThanOrEqual(
      BROWSER_TOOL_RESPONSE_MAX_BYTES,
    )
    expect(verified).toMatchObject({ matched: false, truncated: true })
    expect(verified.objects.length).toBeGreaterThan(0)
    expect(verified.objects.length).toBeLessThan(32)
  })

  it('reaches the worker with its token, the session of the task and the turn, and its code', async () => {
    const token = 'w'.repeat(48)
    const seen: Array<{ url?: string; authorization?: string; body: unknown }> = []
    const answers = [
      {
        ok: true,
        result: {
          tool: 'web_observe',
          observation: 'o1',
          page: PAGE,
          tabs: [PAGE],
          controller: 'agent',
          tree: '- heading "Записи" [level=1]',
          truncated: false,
        },
      },
      { ok: false, code: 'BROWSER_USER_IN_CONTROL' },
    ]
    const read = async (incoming: IncomingMessage) => {
      const chunks: Buffer[] = []
      for await (const chunk of incoming) chunks.push(chunk as Buffer)
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    }
    const server = createServer((incoming, response) => {
      void read(incoming).then((body) => {
        seen.push({ url: incoming.url, authorization: incoming.headers.authorization, body })
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify(answers.shift()))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { scope, store, sessionId, assignmentId } = fixture()
      const { port } = server.address() as AddressInfo
      const service = new McpWebService({
        store,
        worker: createBrowserWorkerClient({ baseUrl: `http://127.0.0.1:${port}`, token }),
        privacy: new ContentPrivacy({ kvRead: async () => null }),
      })
      expect(await service.call(scope, 'web_observe', {})).toMatchObject({
        observation: 'o1',
        tree: '- heading "Записи" [level=1]',
      })
      await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
        refused('BROWSER_USER_IN_CONTROL'),
      )
      expect(seen[0]).toEqual({
        url: `/v1/sessions/${sessionId}/actions`,
        authorization: `Bearer ${token}`,
        body: { taskId: scope.taskId, assignmentId, action: { tool: 'web_observe' } },
      })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})

describe('pages that are no content, and sites that failed twice (plan 101, С8)', () => {
  const sorry = 'https://www.google.com/sorry/index?continue=https://www.google.com/search%3Fq%3Dx'
  const wall = (code: string, leaveSite: boolean) =>
    expect.objectContaining({
      name: 'DomainError',
      code,
      message: leaveSite
        ? expect.stringContaining(WEB_LEAVE_SITE)
        : expect.not.stringContaining(WEB_LEAVE_SITE),
    })

  it('refuses a search engine «sorry» page and an anti-bot check of web_open', async () => {
    const { scope, service, worker } = fixture()
    worker.action.mockResolvedValueOnce({
      tool: 'web_open',
      page: { pageId: 1, url: sorry, title: 'https://www.google.com/search?q=x' },
    })
    await expect(
      service.call(scope, 'web_open', { url: 'https://www.google.com/search?q=x' }),
    ).rejects.toEqual(wall('SEARCH_ENGINE', false))
    worker.action.mockResolvedValueOnce({
      tool: 'web_open',
      page: { pageId: 1, url: 'https://shop.example.test/', title: 'Just a moment...' },
    })
    await expect(
      service.call(scope, 'web_open', { url: 'https://shop.example.test/' }),
    ).rejects.toEqual(wall('PAGE_BLOCKED', false))
  })

  it('refuses an empty result page that web_observe reads, but not one element of it', async () => {
    const { scope, service, worker } = fixture()
    const page = { pageId: 1, url: 'https://www.bing.com/search?q=x', title: 'x - Поиск' }
    const observed = {
      tool: 'web_observe' as const,
      observation: 'o2',
      page,
      tabs: [page],
      controller: 'agent' as const,
      tree: '- searchbox "Введите запрос" [ref=e1]',
      truncated: false,
    }
    worker.action.mockResolvedValueOnce(observed)
    await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
      wall('SEARCH_ENGINE', false),
    )
    worker.action.mockResolvedValueOnce(observed)
    await expect(service.call(scope, 'web_observe', { ref: 'e1' })).resolves.toMatchObject({
      tool: 'web_observe',
    })
  })

  it('says to leave a site from its second failure in the turn, and only in that turn', async () => {
    const { scope, service, worker } = fixture()
    const blocked = {
      tool: 'web_open' as const,
      page: { pageId: 1, url: 'https://news.example.test/a', title: 'DDoS-Guard' },
    }
    worker.action.mockResolvedValueOnce(blocked)
    await expect(
      service.call(scope, 'web_open', { url: 'https://news.example.test/a' }),
    ).rejects.toEqual(wall('PAGE_BLOCKED', false))
    // Observing the same blocked page again is no new failure.
    worker.action.mockResolvedValueOnce({
      tool: 'web_observe',
      observation: 'o3',
      page: blocked.page,
      tabs: [blocked.page],
      controller: 'agent',
      tree: '',
      truncated: false,
    })
    await expect(service.call(scope, 'web_observe', {})).rejects.toEqual(
      wall('PAGE_BLOCKED', false),
    )
    // A timeout of another page of the same site is its second failure.
    worker.action.mockRejectedValueOnce(browserTaskError('BROWSER_TIMEOUT'))
    await expect(
      service.call(scope, 'web_open', { url: 'https://www.news.example.test/b' }),
    ).rejects.toEqual(wall('BROWSER_TIMEOUT', true))
    // Another site, and the same site in the next turn, start from nothing.
    worker.action.mockRejectedValueOnce(browserTaskError('BROWSER_TIMEOUT'))
    await expect(
      service.call(scope, 'web_open', { url: 'https://other.example.test/' }),
    ).rejects.toEqual(wall('BROWSER_TIMEOUT', false))
    worker.action.mockResolvedValueOnce(blocked)
    await expect(
      service.call({ ...scope, turn: scope.turn + 1 }, 'web_open', {
        url: 'https://news.example.test/a',
      }),
    ).rejects.toEqual(wall('PAGE_BLOCKED', false))
    // Nor does the same turn number of a retried attempt (another session).
    worker.action.mockResolvedValueOnce(blocked)
    await expect(
      service.call({ ...scope, sessionId: `${scope.sessionId}-retry` }, 'web_open', {
        url: 'https://news.example.test/a',
      }),
    ).rejects.toEqual(wall('PAGE_BLOCKED', false))
    // A refusal of the platform is no failure of the site.
    worker.action.mockRejectedValueOnce(browserTaskError('BROWSER_ADDRESS_DENIED'))
    await expect(
      service.call(scope, 'web_open', { url: 'https://other.example.test/' }),
    ).rejects.toEqual(wall('BROWSER_ADDRESS_DENIED', false))
  })

  it('answers a refusal of a page with its fixed words only, never the address', async () => {
    const { scope, service, worker } = fixture()
    worker.action.mockResolvedValue({
      tool: 'web_open',
      page: {
        pageId: 1,
        url: 'https://secret-host.example.test/p?token=x',
        title: 'Just a moment...',
      },
    })
    for (const leaveSite of [false, true]) {
      const error = await service
        .call(scope, 'web_open', { url: 'https://secret-host.example.test/p?token=x' })
        .catch((caught: unknown) => caught)
      expect(webRefusalOf(error)).toEqual(wall('PAGE_BLOCKED', leaveSite))
      expect(JSON.stringify({ message: (error as Error).message })).not.toMatch(/secret-host|token/)
    }
    expect(
      webRefusalOf(new DomainError('PAGE_BLOCKED', 'https://secret-host.example.test/', 403))
        .message,
    ).toBe(webRefusal('PAGE_BLOCKED').message)
  })
})
