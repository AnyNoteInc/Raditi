import { randomUUID } from 'node:crypto'

import {
  attachmentKey,
  isDomainError,
  PageBrowserError,
  type BrowserClientMessage,
  type BrowserCloseReason,
  type BrowserSessionState,
  type BrowserStreamRefusal,
} from '@repo/domain'
import { afterEach, describe, expect, it } from 'vitest'

import { AttachmentFiles } from '../attachments/attachments.ts'
import { TaskScreenshots } from '../attachments/screenshots.ts'
import { SessionManager, sessionTimingDefaults } from './session-manager.ts'
import { countingMetrics, FakeBrowsers, FakeInbox, FakeStore } from '../testing/fakes.ts'
import { sessionHarness, TEST_SITE as SITE } from '../testing/harness.ts'
import type { EncodedFrame, SessionViewer } from './worker-session.ts'

const EDIT_12 = `${SITE}/wp-admin/post.php?post=12&action=edit`

class ViewerProbe implements SessionViewer {
  readonly id = randomUUID()
  readonly userId = randomUUID()
  readonly states: BrowserSessionState[] = []
  readonly frames: EncodedFrame[] = []
  readonly refusals: BrowserStreamRefusal[] = []
  ended: BrowserCloseReason | null = null

  state(state: BrowserSessionState): void {
    this.states.push(state)
  }

  frame(frame: EncodedFrame): void {
    this.frames.push(frame)
  }

  refused(reason: BrowserStreamRefusal): void {
    this.refusals.push(reason)
  }

  closed(reason: BrowserCloseReason): void {
    this.ended = reason
  }

  get last(): BrowserSessionState {
    const state = this.states.at(-1)
    if (!state) throw new Error('no state')
    return state
  }
}

/** Lets the chains of a session (writes, input, actions) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work
  } catch (error) {
    if (isDomainError(error)) return error.code
    throw error
  }
  throw new Error('expected a refusal')
}

const managers: SessionManager[] = []

function setup(settings: Parameters<typeof sessionHarness>[0] = {}) {
  const harness = sessionHarness(settings)
  managers.push(harness.manager)
  return harness
}

afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.shutdown()
})

describe('SessionManager.ensure', () => {
  it('refuses a session it cannot hold, and loses one an earlier process started', async () => {
    const { store, runtime, manager } = setup({ maxSessions: 1 })
    const ensure = (row: ReturnType<FakeStore['open']>, overrides = {}) =>
      manager.ensure({
        sessionId: row.id,
        taskId: row.taskId,
        takeControl: true,
        ...overrides,
      })
    const unknown = { ...store.open(), id: randomUUID() }
    expect(await codeOf(ensure(unknown))).toBe('NOT_FOUND')
    const other = store.open()
    expect(await codeOf(ensure(other, { taskId: randomUUID() }))).toBe('NOT_FOUND')

    // Started by a worker before this one: its sign-in is gone with it (Б18).
    const held = store.open({ readyAt: new Date() })
    expect(await codeOf(ensure(held))).toBe('BROWSER_SESSION_UNAVAILABLE')
    expect(store.sessions.get(held.id)).toMatchObject({ status: 'lost', closeReason: 'crashed' })
    expect(runtime.stopped).toContain(held.id)

    await ensure(other)
    expect(await codeOf(ensure(store.open()))).toBe('BROWSER_SESSION_UNAVAILABLE')
  })

  it('marks a session that could not start failed and leaves nothing behind', async () => {
    const { store, runtime, browsers, manager } = setup()
    browsers.failOpen = true
    const row = store.open()
    const code = await codeOf(
      manager.ensure({
        sessionId: row.id,
        taskId: row.taskId,
        takeControl: true,
      }),
    )
    expect(code).toBe('BROWSER_SESSION_UNAVAILABLE')
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'failed', closeReason: 'crashed' })
    expect(runtime.stopped).toEqual([row.id])
    expect(manager.session(row.id)).toBeNull()
  })

  it('starts one browser for ensures of one session that come together, and answers each', async () => {
    const { runtime, browsers, store, manager } = setup()
    const row = store.open()
    const request = { sessionId: row.id, taskId: row.taskId }
    // core's job retried while a turn reclaims the same session: same tick, three callers.
    const states = await Promise.all([
      manager.ensure({ ...request, takeControl: true }),
      manager.ensure({ ...request, takeControl: false }),
      manager.ensure({ ...request, sessionId: row.id.toUpperCase(), takeControl: false }),
    ])
    expect(runtime.started).toHaveLength(1)
    expect(browsers.opened).toHaveLength(1)
    // Each caller waited for the one start: none is answered a browser that is not there yet.
    expect(states.map((state) => state.status)).toEqual(['ready', 'ready', 'ready'])
    expect(manager.list().sessions).toEqual([
      { sessionId: row.id, taskId: row.taskId, status: 'ready' },
    ])
    // A caller of another task that comes while it starts is refused, never handed the browser.
    const next = store.open()
    const [own, other] = await Promise.all([
      manager.ensure({
        sessionId: next.id,
        taskId: next.taskId,
        takeControl: true,
      }),
      codeOf(
        manager.ensure({
          sessionId: next.id,
          taskId: randomUUID(),
          takeControl: true,
        }),
      ),
    ])
    expect(own.status).toBe('ready')
    expect(other).toBe('CONFLICT')
    expect(runtime.started).toHaveLength(2)
  })

  it('gives every caller of a start that fails the same refusal, and leaves nothing behind', async () => {
    const { runtime, browsers, store, manager } = setup()
    browsers.failOpen = true
    const row = store.open()
    const ensure = () =>
      codeOf(
        manager.ensure({
          sessionId: row.id,
          taskId: row.taskId,
          takeControl: true,
        }),
      )
    expect(await Promise.all([ensure(), ensure()])).toEqual([
      'BROWSER_SESSION_UNAVAILABLE',
      'BROWSER_SESSION_UNAVAILABLE',
    ])
    expect(runtime.started).toHaveLength(1)
    expect(runtime.held.size).toBe(0)
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'failed', closeReason: 'crashed' })
    // The failed row is never started again: the next `web_*` call opens a new session (К11).
    browsers.failOpen = false
    expect(await ensure()).toBe('CONFLICT')
    expect(runtime.started).toHaveLength(1)
    expect(manager.size).toBe(0)
  })

  it('closes a session whose containers are starting once they exist, and only then answers', async () => {
    const { runtime, browsers, store, manager } = setup()
    let started = () => {}
    runtime.startGate = new Promise((resolve) => (started = () => resolve(undefined)))
    const row = store.open()
    const ensuring = codeOf(
      manager.ensure({
        sessionId: row.id,
        taskId: row.taskId,
        takeControl: true,
      }),
    )
    await settle()
    expect(runtime.held.has(row.id)).toBe(true)
    // Whether docker still held the containers when the close was answered.
    let heldWhenAnswered: boolean | null = null
    const closing = manager.close(row.id, 'task_cancelled').then((result) => {
      heldWhenAnswered = runtime.held.has(row.id)
      return result
    })
    await settle()
    expect(heldWhenAnswered).toBeNull()
    started()
    expect(await closing).toEqual({ sessionId: row.id, status: 'closed' })
    expect(heldWhenAnswered).toBe(false)
    expect(await ensuring).toBe('BROWSER_SESSION_UNAVAILABLE')
    expect(browsers.opened.every((browser) => browser.closed)).toBe(true)
    expect(runtime.held.size).toBe(0)
    expect(store.sessions.get(row.id)).toMatchObject({
      status: 'closed',
      closeReason: 'task_cancelled',
    })
    expect(manager.size).toBe(0)
  })

  it('starts no container for a session closed while its row is read', async () => {
    const { runtime, store, manager } = setup()
    const row = store.open()
    // The read of the row is the first thing a start waits for.
    let read = () => {}
    store.sessionGate = new Promise((resolve) => (read = () => resolve(undefined)))
    const ensuring = codeOf(
      manager.ensure({
        sessionId: row.id,
        taskId: row.taskId,
        takeControl: true,
      }),
    )
    await settle()
    const closing = manager.close(row.id, 'task_cancelled')
    await settle()
    store.sessionGate = null
    read()
    expect(await closing).toEqual({ sessionId: row.id, status: 'closed' })
    expect(await ensuring).toBe('CONFLICT')
    expect(runtime.started).toEqual([])
    expect(store.sessions.get(row.id)).toMatchObject({
      status: 'closed',
      closeReason: 'task_cancelled',
    })
    expect(manager.size).toBe(0)
  })

  it('answers every session unavailable while its images are not configured', async () => {
    const store = new FakeStore()
    const manager = new SessionManager({
      runtime: null,
      browsers: new FakeBrowsers(),
      store,
      files: new AttachmentFiles(store, new FakeInbox()),
      screenshots: new TaskScreenshots(store, new FakeInbox()),
      metrics: countingMetrics().metrics,
      now: Date.now,
      warn: () => undefined,
      settings: {
        ...sessionTimingDefaults,
        idleMinutes: 30,
        maxHours: 4,
        maxSessions: 4,
        platformHosts: [],
        pageDomain: null,
        stream: { maxFps: 12, quality: 70 },
      },
    })
    const row = store.open()
    expect(manager.configured).toBe(false)
    expect(
      await codeOf(
        manager.ensure({
          sessionId: row.id,
          taskId: row.taskId,
          takeControl: true,
        }),
      ),
    ).toBe('BROWSER_SESSION_UNAVAILABLE')
  })
})

describe('the browser of a chat without a site (plan 61, К12)', () => {
  const PLATFORM = { platformHosts: ['raditi.ru'] }

  it('starts on an empty page with no host, sign-in or site of its own', async () => {
    const { runtime, ensuredWithoutSite } = setup(PLATFORM)
    const { row, state, browser } = await ensuredWithoutSite()
    expect(runtime.started).toEqual([
      expect.objectContaining({
        sessionId: row.id,
        taskId: row.taskId,
        // The key of the containers' labels: a chat has no site to name.
        siteId: row.taskId,
        allowedHosts: [],
        localSites: [],
        openWeb: true,
      }),
    ])
    expect(browser.connection).toMatchObject({
      allowedHosts: [],
      localSites: [],
      openWeb: true,
      platformHosts: ['raditi.ru'],
      startUrl: null,
    })
    expect(state).toMatchObject({ status: 'ready', url: 'about:blank', controller: 'agent' })
  })

  it('hands the next turn of a chat the browser it has', async () => {
    const { manager, runtime, ensuredWithoutSite } = setup()
    const { row, session } = await ensuredWithoutSite()
    const next = await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    expect(next).toMatchObject({ status: 'ready', url: 'about:blank' })
    expect(manager.session(row.id)).toBe(session)
    expect(runtime.started).toHaveLength(1)
  })

  it('opens any public https address, and refuses the rest for the agent and the client', async () => {
    const { ensuredWithoutSite, act, manager } = setup(PLATFORM)
    const { row, session, browser } = await ensuredWithoutSite()
    await act(row, { tool: 'web_open', url: 'https://example.com/news' })
    await act(row, { tool: 'web_open', url: 'https://example.com:8443/' })
    expect(browser.acted).toHaveLength(2)
    for (const url of [
      'http://example.com/',
      'https://93.184.216.34/',
      'https://example.com:8080/',
      'https://localhost/',
      'https://user:secret@example.com/',
      'https://raditi.ru/',
      'https://app.raditi.ru/chats',
    ])
      expect(await codeOf(act(row, { tool: 'web_open', url })), url).toBe('BROWSER_ADDRESS_DENIED')
    expect(browser.acted).toHaveLength(2)

    const viewer = new ViewerProbe()
    session.attach(viewer)
    session.message(viewer, { t: 'take' })
    await settle()
    const go = (url: string) => session.message(viewer, { t: 'navigate', url })
    go('https://example.org/')
    go('https://app.raditi.ru/')
    go('http://example.org/')
    await settle()
    expect(browser.navigated).toEqual(['https://example.org/'])
    expect(viewer.refusals).toEqual(['address_denied', 'address_denied'])
    expect(manager.size).toBe(1)
  })

  it('answers web_open with observe with the observation of the page it landed on', async () => {
    const { ensuredWithoutSite, act } = setup()
    const { row, browser } = await ensuredWithoutSite()
    browser.onAct = async () => {
      browser.go('https://example.com/news?token=abc')
    }
    const opened = await act(row, {
      tool: 'web_open',
      url: 'https://example.com/news?token=abc',
      observe: true,
    })
    expect(opened).toMatchObject({
      tool: 'web_open',
      observation: 'o1',
      controller: 'agent',
      truncated: false,
      tree: browser.tree,
    })
    expect((opened as { page: { url: string } }).page.url).not.toContain('abc')
    // The browser never sees the flag; the references of the observation are kept.
    expect(browser.acted.at(-1)).toEqual({
      tool: 'web_open',
      url: 'https://example.com/news?token=abc',
    })
    await act(row, { tool: 'web_click', observation: 'o1', ref: 'e5' })
    expect(await act(row, { tool: 'web_observe' })).toMatchObject({ observation: 'o2' })

    // Without the flag, or when the read fails, the answer only says where the page landed.
    const plain = await act(row, { tool: 'web_open', url: 'https://example.com/' })
    expect(plain).not.toHaveProperty('tree')
    browser.onObserve = async () => {
      throw new Error('read failed')
    }
    const unread = await act(row, { tool: 'web_open', url: 'https://example.com/', observe: true })
    expect(unread).toMatchObject({ tool: 'web_open' })
    expect(unread).not.toHaveProperty('tree')
  })

  it('records no object and holds nothing back: a press anywhere is only a press', async () => {
    const { ensuredWithoutSite, act, store } = setup()
    const { row, browser } = await ensuredWithoutSite()
    const observed = async () => {
      const result = await act(row, { tool: 'web_observe' })
      return (result as { observation: string }).observation
    }
    // On the empty page too: the save shortcut holds nothing back, and the next page opens.
    await act(row, { tool: 'web_press', key: 'Control+S' })
    await act(row, { tool: 'web_open', url: 'https://example.com/' })
    browser.go('https://example.com/wp-admin/post.php?post=12&action=edit')
    await act(row, {
      tool: 'web_click',
      observation: await observed(),
      ref: 'e5', // «Опубликовать», a commit in a session with a site
    })
    await act(row, { tool: 'web_open', url: 'https://example.com/' })
    expect(store.checkpointRows.size).toBe(0)
    expect(await act(row, { tool: 'web_verify' })).toMatchObject({ objects: [], matched: false })
    expect(browser.verified).toEqual([])
  })

  it('goes past the limit of 20 objects: there are none to count', async () => {
    const { ensuredWithoutSite, act } = setup()
    const { row, browser } = await ensuredWithoutSite()
    for (let index = 0; index < 25; index += 1) {
      browser.go(`https://example.com/wp-admin/post.php?post=${index + 1}&action=edit`)
      const { observation } = (await act(row, { tool: 'web_observe' })) as { observation: string }
      await act(row, { tool: 'web_click', observation, ref: 'e5' })
    }
    expect(browser.acted).toHaveLength(25)
  })

  it('gives a file of the chat to a page, and no file of another task', async () => {
    const { ensuredWithoutSite, act, store, inbox } = setup()
    const { row, browser } = await ensuredWithoutSite()
    const id = randomUUID()
    const workspaceId = randomUUID()
    const key = attachmentKey(workspaceId, id)
    store.attachments.set(id, {
      id,
      taskId: row.taskId,
      workspaceId,
      s3Key: key,
      fileName: 'report.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2,
    })
    inbox.objects.set(key, new Uint8Array([1, 2]))
    await act(row, { tool: 'web_upload', attachmentIds: [id] })
    expect(browser.acted.at(-1)).toMatchObject({
      tool: 'web_upload',
      files: [{ name: 'report.pdf', mimeType: 'application/pdf' }],
    })
    store.attachments.get(id)!.taskId = randomUUID()
    expect(await codeOf(act(row, { tool: 'web_upload', attachmentIds: [id] }))).toBe(
      'BROWSER_ATTACHMENT_UNKNOWN',
    )
  })

  it('records a write of a pass and the request for help, as any session', async () => {
    const { ensuredWithoutSite, act, store } = setup()
    const { row } = await ensuredWithoutSite()
    await act(row, { tool: 'web_type', text: 'поиск' })
    await act(row, { tool: 'web_help', reason: 'login', message: 'Войдите, пожалуйста.' })
    await settle()
    expect(store.wrote).toBe(1)
    expect(store.helps).toEqual([{ reason: 'login', message: 'Войдите, пожалуйста.' }])
  })
})

describe('control of the browser', () => {
  it('moves the epoch on every hand-over and refuses the agent while the client controls', async () => {
    const { store, manager, ensured, act } = setup()
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    expect(session.attach(viewer)).toBe(true)

    session.message(viewer, { t: 'take' })
    expect(viewer.last).toMatchObject({
      controller: 'user',
      controlEpoch: 1,
      holder: viewer.id,
      manualReady: true,
    })
    // Б15: the agent's tools are refused while the client controls; it never sees the page.
    expect(await codeOf(act(row, { tool: 'web_observe' }))).toBe('BROWSER_USER_IN_CONTROL')

    // Input of the holder for the page and size it saw, and the epoch it saw.
    const input = (controlEpoch: number): BrowserClientMessage => ({
      t: 'input',
      pageId: 1,
      controlEpoch,
      viewportVersion: 1,
      event: { kind: 'text', text: 'Пароль123' },
    })
    session.message(viewer, input(1))
    await settle()
    expect(browser.inputs).toEqual([{ kind: 'text', text: 'Пароль123' }])
    // Another tab cannot type into the holder's control.
    const other = new ViewerProbe()
    session.attach(other)
    session.message(other, input(1))
    session.message(viewer, input(0))
    await settle()
    expect(other.refusals).toEqual(['not_holder'])
    expect(viewer.refusals).toEqual(['stale_epoch'])
    expect(browser.inputs).toHaveLength(1)

    // «Продолжить работу агента» while a turn runs; then a new turn takes control back.
    session.message(viewer, { t: 'release' })
    expect(viewer.last).toMatchObject({ controller: 'agent', controlEpoch: 2, holder: null })
    session.message(other, { t: 'take' })
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    expect(viewer.last).toMatchObject({ controller: 'agent', controlEpoch: 4 })
    await settle()
    expect(store.controls).toEqual([
      { controller: 'user', controlEpoch: 1 },
      { controller: 'agent', controlEpoch: 2 },
      { controller: 'user', controlEpoch: 3 },
      { controller: 'agent', controlEpoch: 4 },
    ])
    // Nothing the client typed reached the database.
    expect(JSON.stringify([...store.sessions.values(), store.controls])).not.toContain('Пароль123')
  })

  it('tells the browser who holds it on every hand-over: the policy judges for them (Б37)', async () => {
    const { manager, ensured } = setup()
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    session.message(viewer, { t: 'take' })
    session.message(viewer, { t: 'release' })
    session.message(viewer, { t: 'take' })
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    // The start tells the browser first: the agent holds a new session.
    expect(browser.controllers).toEqual(['agent', 'user', 'agent', 'user', 'agent'])
  })

  it('lets the client act only once the agent’s running action has settled, or timed out', async () => {
    const { ensured, act } = setup({ agentActionTimeoutMs: 60 })
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    let finish = () => {}
    browser.onAct = () => new Promise((resolve) => (finish = () => resolve(undefined)))
    await act(row, { tool: 'web_observe' })
    const running = act(row, { tool: 'web_type', text: 'текст' })
    await settle()
    session.message(viewer, { t: 'take' })
    expect(viewer.last).toMatchObject({ controller: 'user', manualReady: false })
    session.message(viewer, {
      t: 'input',
      pageId: 1,
      controlEpoch: 1,
      viewportVersion: 1,
      event: { kind: 'key', type: 'down', key: 'a', code: 'KeyA', modifiers: [] },
    })
    await settle()
    expect(viewer.refusals).toEqual(['not_ready'])
    finish()
    await running
    expect(viewer.last).toMatchObject({ manualReady: true })

    // An action that hangs holds the client back no longer than the agent's action timeout.
    session.message(viewer, { t: 'release' })
    browser.onAct = () => new Promise(() => {})
    void act(row, { tool: 'web_type', text: 'ещё' }).catch(() => undefined)
    await settle()
    session.message(viewer, { t: 'take' })
    expect(viewer.last.manualReady).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(viewer.last.manualReady).toBe(true)
  })

  it('drops the agent’s observation on every hand-over: what the client changed is read anew', async () => {
    const { manager, ensured, act } = setup()
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    const fill = (observation: string) =>
      act(row, { tool: 'web_fill', observation, ref: 'e6', text: 'Старый заголовок' })
    await act(row, { tool: 'web_observe' })
    // The client corrects the title by hand, without leaving the page, and gives the browser back.
    session.message(viewer, { t: 'take' })
    session.message(viewer, {
      t: 'input',
      pageId: 1,
      controlEpoch: 1,
      viewportVersion: 1,
      event: { kind: 'text', text: 'Исправленный заголовок' },
    })
    await settle()
    session.message(viewer, { t: 'release' })
    expect(await codeOf(fill('o1'))).toBe('BROWSER_STALE_OBSERVATION')
    // Б16: a new turn after a pause takes the browser back the same way.
    await act(row, { tool: 'web_observe' })
    session.message(viewer, { t: 'take' })
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    expect(await codeOf(fill('o2'))).toBe('BROWSER_STALE_OBSERVATION')
    // A tree read while the client took the browser is answered, and its references are stale.
    let finish = () => {}
    browser.onObserve = () => new Promise((resolve) => (finish = () => resolve(undefined)))
    const reading = act(row, { tool: 'web_observe' })
    await settle()
    session.message(viewer, { t: 'take' })
    session.message(viewer, { t: 'release' })
    finish()
    expect(await reading).toMatchObject({ observation: 'o3' })
    browser.onObserve = async () => undefined
    expect(await codeOf(fill('o3'))).toBe('BROWSER_STALE_OBSERVATION')
    // Read again: the new tree is the one to act on.
    expect(await act(row, { tool: 'web_observe' })).toMatchObject({ observation: 'o4' })
    expect(await fill('o4')).toMatchObject({ tool: 'web_fill' })
    expect(browser.acted.filter((action) => action.tool === 'web_fill')).toHaveLength(1)
  })

  it('lets go of held keys only after the input already on its way has reached the page', async () => {
    const { ensured } = setup()
    const { session, browser } = await ensured()
    const holder = new ViewerProbe()
    const other = new ViewerProbe()
    session.attach(holder)
    session.attach(other)
    session.message(holder, { t: 'take' })
    // A capital letter: Shift is down, the letter is on its way.
    let finish = () => {}
    browser.onInput = () => new Promise((resolve) => (finish = () => resolve(undefined)))
    session.message(holder, {
      t: 'input',
      pageId: 1,
      controlEpoch: 1,
      viewportVersion: 1,
      event: { kind: 'key', type: 'down', key: 'A', code: 'KeyA', modifiers: ['Shift'] },
    })
    await settle()
    // Another tab takes over: what the first one held is let go — after its key, not before.
    session.message(other, { t: 'take' })
    await settle()
    expect(browser.order).toEqual([])
    finish()
    await settle()
    expect(browser.order).toEqual(['input', 'release'])
    // The chain goes on: the new holder's input reaches the page.
    browser.onInput = async () => undefined
    session.message(other, {
      t: 'input',
      pageId: 1,
      controlEpoch: 2,
      viewportVersion: 1,
      event: { kind: 'text', text: 'б' },
    })
    await settle()
    expect(browser.order).toEqual(['input', 'release', 'input'])
  })

  it('lets go of what a viewer held when it leaves, and keeps the pause', async () => {
    const { ensured } = setup()
    const { session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    session.message(viewer, { t: 'take' })
    const released = browser.released
    session.detach(viewer.id)
    await settle()
    expect(browser.released).toBe(released + 1)
    expect(session.state()).toMatchObject({ controller: 'user', holder: viewer.id })
  })
})

describe('the agent’s actions', () => {
  it('acts on references of the latest observation only', async () => {
    const { ensured, act } = setup()
    const { row, browser } = await ensured()
    const first = await act(row, { tool: 'web_observe' })
    expect(first).toMatchObject({ tool: 'web_observe', observation: 'o1', controller: 'agent' })
    const second = await act(row, { tool: 'web_observe' })
    expect(second).toMatchObject({ observation: 'o2' })
    const click = (observation: string, ref: string) =>
      act(row, { tool: 'web_click', observation, ref })
    expect(await codeOf(click('o1', 'e7'))).toBe('BROWSER_STALE_OBSERVATION')
    // A reference the tree never had.
    expect(await codeOf(click('o2', 'e99'))).toBe('BROWSER_STALE_OBSERVATION')
    expect(await click('o2', 'e7')).toMatchObject({ tool: 'web_click', page: { pageId: 1 } })
    // The page navigated: the tree it was read from is gone.
    browser.go(`${SITE}/wp-admin/edit.php?paged=2`)
    expect(await codeOf(click('o2', 'e7'))).toBe('BROWSER_STALE_OBSERVATION')
    expect(browser.acted).toHaveLength(1)
    // The worker numbers the observations; the adapter never sees one.
    expect(browser.acted[0]).toEqual({ tool: 'web_click', ref: 'e7' })
  })

  it('gives the agent addresses without their secrets, and keeps them whole for itself', async () => {
    const { ensured, act } = setup()
    const { row, browser } = await ensured()
    const raw = `${EDIT_12}&_wpnonce=0a1b2c#top`
    browser.go(raw)
    browser.emit({
      kind: 'tabs',
      tabs: [
        { pageId: 1, url: raw, title: 'Новость' },
        { pageId: 2, url: `${SITE}/wp-login.php?action=rp&key=AbC123&login=admin`, title: '' },
      ],
      shown: 1,
    })
    browser.tree = [
      '- button "Опубликовать" [ref=e5]',
      '- link "В корзину" [ref=e7]:',
      '  - /url: post.php?post=12&action=trash&_wpnonce=0a1b2c',
    ].join('\n')
    await settle()
    const observed = await act(row, { tool: 'web_observe' })
    expect(observed).toMatchObject({
      page: { url: `${EDIT_12}&_wpnonce=[hidden]#[hidden]` },
      tabs: [
        { url: `${EDIT_12}&_wpnonce=[hidden]#[hidden]` },
        { url: `${SITE}/wp-login.php?action=rp&key=[hidden]&login=admin` },
      ],
    })
    expect(observed).toHaveProperty(
      'tree',
      expect.stringContaining('- /url: post.php?post=12&action=trash&_wpnonce=[hidden]'),
    )
    expect(JSON.stringify(observed)).not.toContain('0a1b2c')
    expect(JSON.stringify(observed)).not.toContain('AbC123')
    // A reference of the redacted tree is the page's own: the worker acts on it.
    expect(await act(row, { tool: 'web_click', observation: 'o1', ref: 'e7' })).toMatchObject({
      page: { url: `${EDIT_12}&_wpnonce=[hidden]#[hidden]` },
    })
  })

  it('records the first write of each pass: the feed tells this pass from the last (plan 61)', async () => {
    const { store, manager, ensured, act } = setup()
    const { row } = await ensured()
    await act(row, { tool: 'web_type', text: 'Новость дня' })
    await act(row, { tool: 'web_type', text: 'и ещё' })
    await settle()
    expect(store.wrote).toBe(1)
    // A late start asks nothing of the agent's pass: only a turn that takes control begins one.
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: false,
    })
    await act(row, { tool: 'web_type', text: 'и ещё раз' })
    await settle()
    expect(store.wrote).toBe(1)
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    await settle()
    expect(store.wrote).toBe(1)
    await act(row, { tool: 'web_type', text: 'следующий проход' })
    await settle()
    expect(store.wrote).toBe(2)
  })

  it('only reads in a pass of a scheduled run without its client (plan 82, Зп28, Зп50)', async () => {
    const { ensuredWithoutSite, act, counts, store, inbox } = setup()
    const { row, browser } = await ensuredWithoutSite()
    const readOnly = { readOnly: true }
    const reads = () => browser.connection.readsOnly?.()
    // Before any action of a pass without its client, the pages send what they send.
    expect(reads()).toBe(false)
    await act(row, { tool: 'web_open', url: 'https://shop.example.com/cart' }, readOnly)
    // From this action on, every request of every page reads only (page-rules asks it).
    expect(reads()).toBe(true)
    browser.tree = '- button "Оформить заказ" [ref=e5]\n- textbox "Промокод" [ref=e6]'
    await act(row, { tool: 'web_observe' }, readOnly)
    // A click whose form the route refused is told as a read-only pass, not as a closed site.
    browser.onAct = async (action) => {
      if (action.tool !== 'web_click') return
      browser.connection.onReadOnlyRefusal?.()
      throw new PageBrowserError('denied')
    }
    expect(
      await codeOf(act(row, { tool: 'web_click', observation: 'o1', ref: 'e5' }, readOnly)),
    ).toBe('BROWSER_READ_ONLY')
    // A page that refused for another reason is that refusal, as ever.
    browser.onAct = async (action) => {
      if (action.tool === 'web_click') throw new PageBrowserError('denied')
    }
    expect(
      await codeOf(act(row, { tool: 'web_click', observation: 'o1', ref: 'e5' }, readOnly)),
    ).toBe('BROWSER_ACTION_DENIED')
    browser.onAct = async () => undefined
    // No file reaches a page: it would be sent the moment the page takes it.
    const id = randomUUID()
    const workspaceId = randomUUID()
    store.attachments.set(id, {
      id,
      taskId: row.taskId,
      workspaceId,
      s3Key: attachmentKey(workspaceId, id),
      fileName: 'report.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2,
    })
    inbox.objects.set(attachmentKey(workspaceId, id), new Uint8Array([1, 2]))
    expect(await codeOf(act(row, { tool: 'web_upload', attachmentIds: [id] }, readOnly))).toBe(
      'BROWSER_READ_ONLY',
    )
    expect(inbox.read).toEqual([])
    // «Удалить навсегда?»: the page's question is not confirmed, only dismissed.
    browser.emit({
      kind: 'dialog',
      dialog: { id: 'd1', kind: 'confirm', message: 'Удалить навсегда?' },
    })
    expect(await codeOf(act(row, { tool: 'web_dialog', accept: true }, readOnly))).toBe(
      'BROWSER_READ_ONLY',
    )
    await act(row, { tool: 'web_dialog', accept: false }, readOnly)
    // An alert's «OK» only closes it.
    browser.emit({ kind: 'dialog', dialog: { id: 'd2', kind: 'alert', message: 'Готово' } })
    await act(row, { tool: 'web_dialog', accept: true }, readOnly)
    // A prompt sends what is typed into it: not confirmed either, only dismissed.
    browser.emit({
      kind: 'dialog',
      dialog: { id: 'd3', kind: 'prompt', message: 'Введите код из письма' },
    })
    expect(await codeOf(act(row, { tool: 'web_dialog', accept: true }, readOnly))).toBe(
      'BROWSER_READ_ONLY',
    )
    await act(row, { tool: 'web_dialog', accept: false }, readOnly)
    // Leaving a page with unsaved changes saves nothing: «Leave» goes.
    browser.emit({ kind: 'dialog', dialog: { id: 'd4', kind: 'beforeunload', message: '' } })
    await act(row, { tool: 'web_dialog', accept: true }, readOnly)
    // Reading, following a link and typing into a field go on.
    await act(row, { tool: 'web_fill', observation: 'o1', ref: 'e6', text: 'КОФЕ' }, readOnly)
    expect(browser.acted.filter((action) => action.tool === 'web_dialog')).toEqual([
      { tool: 'web_dialog', accept: false },
      { tool: 'web_dialog', accept: true },
      { tool: 'web_dialog', accept: false },
      { tool: 'web_dialog', accept: true },
    ])
    expect(counts.actions.filter((action) => action.endsWith('BROWSER_READ_ONLY'))).toEqual([
      'web_click:BROWSER_READ_ONLY',
      'web_upload:BROWSER_READ_ONLY',
      'web_dialog:BROWSER_READ_ONLY',
      'web_dialog:BROWSER_READ_ONLY',
    ])
    // Once the client answered, the next pass sends what it sends.
    await act(row, { tool: 'web_observe' })
    expect(reads()).toBe(false)
    await act(row, { tool: 'web_upload', attachmentIds: [id] })
    expect(browser.acted.at(-1)).toMatchObject({ tool: 'web_upload' })
  })

  it('uploads only attachments bound to the session’s task, read from the inbox', async () => {
    const { store, inbox, ensured, act } = setup()
    const { row, browser } = await ensured()
    const workspaceId = randomUUID()
    const attach = (taskId: string, bytes: Uint8Array, key?: string) => {
      const id = randomUUID()
      const s3Key = key ?? attachmentKey(workspaceId, id)
      store.attachments.set(id, {
        id,
        taskId,
        workspaceId,
        s3Key,
        fileName: 'фото.jpg',
        contentType: 'image/jpeg',
        sizeBytes: bytes.byteLength,
      })
      inbox.objects.set(s3Key, bytes)
      return id
    }
    const own = attach(row.taskId, new Uint8Array([1, 2, 3]))
    const foreign = attach(randomUUID(), new Uint8Array([4]))
    const misplaced = attach(row.taskId, new Uint8Array([5]), `inbox/${randomUUID()}/other`)
    await act(row, { tool: 'web_observe' })
    for (const id of [foreign, misplaced, randomUUID()])
      expect(
        await codeOf(
          act(row, { tool: 'web_upload', observation: 'o1', ref: 'e6', attachmentIds: [own, id] }),
        ),
      ).toBe('BROWSER_ATTACHMENT_UNKNOWN')
    // Nothing of another task was read; no id but the task's was looked up in the inbox.
    expect(inbox.read).toEqual([])
    const uploaded = await act(row, {
      tool: 'web_upload',
      observation: 'o1',
      ref: 'e6',
      attachmentIds: [own],
    })
    expect(uploaded).toMatchObject({ tool: 'web_upload', uploaded: 1 })
    expect(browser.acted.at(-1)).toEqual({
      tool: 'web_upload',
      ref: 'e6',
      files: [{ name: 'фото.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) }],
    })
    // A stored object of another size than recorded is not the file that was sent.
    inbox.objects.set(attachmentKey(workspaceId, own), new Uint8Array([1, 2, 3, 4]))
    expect(
      await codeOf(
        act(row, { tool: 'web_upload', observation: 'o1', ref: 'e6', attachmentIds: [own] }),
      ),
    ).toBe('BROWSER_ATTACHMENT_UNKNOWN')
  })

  it('records the agent’s request for help, which the next turn clears', async () => {
    const { store, manager, ensured, act } = setup()
    const { row, session } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    expect(
      await act(row, { tool: 'web_help', reason: 'login', message: 'Войдите в админку' }),
    ).toEqual({ tool: 'web_help', requested: true, reason: 'login' })
    expect(store.helps).toEqual([{ reason: 'login', message: 'Войдите в админку' }])
    expect(viewer.last.help).toEqual({ reason: 'login', message: 'Войдите в админку' })
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    await settle()
    expect(viewer.last.help).toBeUndefined()
    expect(store.cleared).toBe(1)
  })

  it('refuses an action of another task', async () => {
    const { manager, ensured } = setup()
    const { row } = await ensured()
    expect(
      await codeOf(
        manager.act(row.id, {
          taskId: randomUUID(),
          assignmentId: randomUUID(),
          action: { tool: 'web_observe' },
        }),
      ),
    ).toBe('BROWSER_SESSION_UNAVAILABLE')
  })
})

describe('the end of a session', () => {
  it('closes idle and expired sessions; a watched one is not idle', async () => {
    const { store, runtime, manager, clock, ensured } = setup()
    const idle = await ensured()
    const watched = await ensured()
    watched.session.attach(new ViewerProbe())
    clock.skew += 31 * 60_000
    await manager.sweep()
    expect(store.sessions.get(idle.row.id)).toMatchObject({ status: 'closed', closeReason: 'idle' })
    expect(manager.session(watched.row.id)).not.toBeNull()
    clock.skew += 5 * 3_600_000
    await manager.sweep()
    expect(store.sessions.get(watched.row.id)).toMatchObject({
      status: 'closed',
      closeReason: 'expired',
    })
    expect(runtime.stopped.sort()).toEqual([idle.row.id, watched.row.id].sort())
  })

  it('keeps a watched session past its hours while core moves its row on, then lets it expire', async () => {
    // docs/plan/70-turn-without-time-limit.md, ВР20: the turn of the session goes on.
    const { store, runtime, manager, clock, ensured } = setup()
    const { row, session } = await ensured()
    session.attach(new ViewerProbe())
    const first = session.deadline
    // Its turn renews it: the row moves on before the deadline comes.
    store.sessions.get(row.id)!.expiresAt = new Date(first + 3 * 3_600_000)
    clock.skew += first - Date.now() - 5 * 60_000
    await manager.sweep()
    expect(runtime.extended).toEqual([{ sessionId: row.id, deadline: first + 3 * 3_600_000 }])
    expect(session.deadline).toBe(first + 3 * 3_600_000)
    // Its first deadline passes: it lives on.
    clock.skew += 10 * 60_000
    await manager.sweep()
    expect(manager.session(row.id)).not.toBeNull()
    // The turn ended and the row stopped moving: the session goes at its last deadline.
    clock.skew += 3 * 3_600_000
    await manager.sweep()
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'expired' })
  })

  // The chat of the task counts as watching its browser (docs/plan/59, И18; owner's answer of
  // 30.10.2026): the cabinet records the client looking at the dialog in the session's row.
  it('keeps a session whose dialog the client looks at, and closes it once nobody does', async () => {
    // Idle after 10 minutes here, so that both sweeps come before the hour of the session.
    const { store, manager, clock, ensured } = setup({ idleMinutes: 10 })
    const { row } = await ensured()
    clock.skew += 11 * 60_000
    store.sessions.get(row.id)!.lastActivityAt = new Date(Date.now() + clock.skew - 60_000)
    await manager.sweep()
    expect(manager.session(row.id)).not.toBeNull()
    expect(store.sessions.get(row.id)?.status).toBe('ready')
    // The client left the dialog: ten minutes later nobody acted, watched or looked.
    clock.skew += 11 * 60_000
    await manager.sweep()
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'idle' })
  })

  it('keeps an idle session that core ensures while the sweep reads its row', async () => {
    const { store, manager, clock, ensured } = setup()
    const { row } = await ensured()
    let answer = () => {}
    const read = store.session.bind(store)
    store.session = async (sessionId: string) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return read(sessionId)
    }
    clock.skew += 31 * 60_000
    const sweeping = manager.sweep()
    await manager.ensure({
      sessionId: row.id,
      taskId: row.taskId,
      takeControl: true,
    })
    answer()
    await sweeping
    expect(manager.session(row.id)).not.toBeNull()
    expect(store.sessions.get(row.id)?.status).toBe('ready')
  })

  it('closes an idle session whose row read hangs, and does not hold the sweep for it', async () => {
    const { store, manager, clock, ensured, warnings } = setup({ activityReadMs: 20 })
    const hanging = await ensured()
    const other = await ensured()
    const read = store.session.bind(store)
    store.session = async (sessionId: string) =>
      sessionId === hanging.row.id ? new Promise<never>(() => {}) : read(sessionId)
    clock.skew += 31 * 60_000
    // One sweep closes both: the read that never answers holds neither.
    await manager.sweep()
    for (const { row } of [hanging, other])
      expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'idle' })
    expect(warnings).toContain('browser_activity_not_read')
  })

  it('closes an idle session when its row cannot be read, as before', async () => {
    const { store, manager, clock, ensured } = setup()
    const { row } = await ensured()
    const read = store.session.bind(store)
    store.session = async (sessionId: string) =>
      sessionId === row.id ? Promise.reject(new Error('database is away')) : read(sessionId)
    clock.skew += 31 * 60_000
    await manager.sweep()
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'idle' })
  })

  it('answers an ensure of a session still ending once its row is closed, not before', async () => {
    const { store, runtime, manager, clock, ensured } = setup()
    const { row } = await ensured()
    // Removing the containers takes a while.
    let removed = () => {}
    runtime.stopGate = new Promise((resolve) => (removed = () => resolve(undefined)))
    clock.skew += 31 * 60_000
    const sweeping = manager.sweep()
    // The sweep reads the row of the idle session first (И18), then starts to close it.
    await settle()
    const ensuring = manager
      .ensure({
        sessionId: row.id,
        taskId: row.taskId,
        takeControl: true,
      })
      .then(
        () => 'ensured',
        // What core reads next: its replace-once branch needs the row closed (Б18).
        (error: unknown) =>
          `${isDomainError(error) ? error.code : 'error'}:${store.sessions.get(row.id)?.status}`,
      )
    await settle()
    expect(store.sessions.get(row.id)?.status).toBe('ready')
    removed()
    expect(await ensuring).toBe('CONFLICT:closed')
    await sweeping
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'idle' })
  })

  it('closes everything of a session once: viewers, context, containers, the row', async () => {
    const { store, runtime, manager, ensured } = setup()
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    expect(await manager.close(row.id, 'task_done')).toEqual({
      sessionId: row.id,
      status: 'closed',
    })
    expect(viewer.ended).toBe('task_done')
    expect(browser.closed).toBe(true)
    expect(runtime.held.has(row.id)).toBe(false)
    expect(store.sessions.get(row.id)).toMatchObject({ status: 'closed', closeReason: 'task_done' })
    expect(manager.session(row.id)).toBeNull()
    expect(manager.list().sessions).toEqual([])
    // A second close is no error; a session this worker never held is closed in the database.
    expect(await manager.close(row.id, 'task_done')).toEqual({
      sessionId: row.id,
      status: 'closed',
    })
    const elsewhere = store.open()
    expect(await manager.close(elsewhere.id, 'orphaned')).toEqual({
      sessionId: elsewhere.id,
      status: 'closed',
    })
    expect(await codeOf(manager.close(randomUUID(), 'orphaned'))).toBe('NOT_FOUND')
  })

  it('loses a session whose browser is gone, and every session when the worker stops', async () => {
    const { store, manager, ensured } = setup()
    const crashed = await ensured()
    crashed.browser.disconnect()
    await settle()
    expect(store.sessions.get(crashed.row.id)).toMatchObject({
      status: 'lost',
      closeReason: 'crashed',
    })
    const live = await ensured()
    await manager.shutdown()
    expect(store.sessions.get(live.row.id)).toMatchObject({
      status: 'lost',
      closeReason: 'shutdown',
    })
    expect(live.browser.closed).toBe(true)
  })

  it('removes the containers an earlier process left', async () => {
    const { runtime, manager, ensured } = setup()
    const { row } = await ensured()
    runtime.held.add('left-by-earlier-process')
    await manager.removeLeftovers()
    expect(runtime.stopped).toEqual(['left-by-earlier-process'])
    expect(runtime.held.has(row.id)).toBe(true)
  })
})

describe('frames', () => {
  it('runs the screencast while someone watches, and hands each frame to every viewer', async () => {
    const { ensured } = setup()
    const { session, browser } = await ensured()
    expect(browser.streaming).toBe(false)
    const first = new ViewerProbe()
    session.attach(first)
    await settle()
    expect(browser.frameStarts).toEqual([{ size: { width: 1280, height: 800 }, quality: 70 }])
    await browser.frame()
    const second = new ViewerProbe()
    session.attach(second)
    // The newcomer gets the last frame at once.
    expect(first.frames).toHaveLength(1)
    expect(second.frames).toEqual(first.frames)
    expect(first.frames[0]).toMatchObject({ seq: 1, pageId: 1, viewportVersion: 1 })
    session.detach(first.id)
    session.detach(second.id)
    await settle()
    expect(browser.streaming).toBe(false)
  })

  it('steps the quality down for a thin link, starts the screencast again and tells the viewers (plan 85, ТР9)', async () => {
    const { ensured, clock } = setup()
    const { session, browser } = await ensured()
    const now = () => Date.now() + clock.skew
    const qualities: number[] = []
    const viewer = Object.assign(new ViewerProbe(), {
      // The link's own time is 60 ms; its last two seconds take 400 ms a frame.
      acks: () => {
        const at = now()
        return [
          { at: at - 10_000, ms: 60 },
          ...Array.from({ length: 10 }, (_, index) => ({ at: at - 2_000 + index * 200, ms: 400 })),
        ]
      },
      quality: (quality: number) => qualities.push(quality),
    })
    session.attach(viewer)
    await settle()
    expect(qualities).toEqual([70])
    // Within 4 s of the start the quality holds whatever the link.
    await browser.frame()
    await settle()
    expect(browser.frameStarts.map((start) => start.quality)).toEqual([70])
    clock.skew += 5_000
    await browser.frame()
    await settle()
    expect(qualities).toEqual([70, 55])
    expect(browser.frameStarts.at(-1)).toEqual({ size: { width: 1280, height: 800 }, quality: 55 })
    // A viewer that comes back after everyone left starts from the configured quality again.
    session.detach(viewer.id)
    await settle()
    const next = Object.assign(new ViewerProbe(), {
      quality: (quality: number) => qualities.push(quality),
    })
    session.attach(next)
    await settle()
    expect(qualities.at(-1)).toBe(70)
    expect(browser.frameStarts.at(-1)?.quality).toBe(70)
  })

  it('starts the screencast again at the new size when the holder changes the window', async () => {
    const { ensured } = setup()
    const { session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    session.message(viewer, { t: 'take' })
    session.message(viewer, { t: 'viewport', width: 1440, height: 900 })
    await settle()
    expect(browser.viewports).toEqual([{ width: 1440, height: 900 }])
    expect(viewer.last).toMatchObject({
      viewportVersion: 2,
      viewport: { width: 1440, height: 900 },
    })
    expect(browser.frameStarts.at(-1)).toEqual({ size: { width: 1440, height: 900 }, quality: 70 })
    // Input measured on the old size is refused.
    session.message(viewer, {
      t: 'input',
      pageId: 1,
      controlEpoch: 1,
      viewportVersion: 1,
      event: { kind: 'mouse', type: 'move', x: 10, y: 10, button: 'none', clickCount: 0 },
    })
    await settle()
    expect(viewer.refusals).toEqual(['stale_viewport'])
  })
})

describe('a snapshot for the client (web_screenshot)', () => {
  it('stores a JPEG of the shown page under its task and answers only its number', async () => {
    const { store, inbox, ensured, act } = setup()
    const { row, browser } = await ensured()
    const first = await act(row, { tool: 'web_screenshot' })
    expect(first).toEqual({
      tool: 'web_screenshot',
      page: expect.any(Object),
      attached: true,
      number: 1,
    })
    // Б20: no byte, no address of the image in the answer the agent reads.
    expect(JSON.stringify(first)).not.toMatch(/screenshots\/|jpeg|base64/)
    expect(browser.screenshots).toEqual([{ qualities: [80, 60, 40], maxBytes: 1024 * 1024 }])
    const [key, written] = [...inbox.written.entries()][0]!
    expect(key).toMatch(new RegExp(`^screenshots/${row.taskId}/[0-9a-f-]{36}\\.jpg$`))
    expect(written.contentType).toBe('image/jpeg')
    expect(store.screenshotRows).toEqual([
      expect.objectContaining({ taskId: row.taskId, sessionId: row.id, number: 1, width: 1280 }),
    ])
    expect(key).toContain(store.screenshotRows[0]!.screenshotId)
    expect(await act(row, { tool: 'web_screenshot' })).toMatchObject({ number: 2 })
    // Not a change of the site: no checkpoint, no first write of the session.
    expect(store.checkpointRows.size).toBe(0)
    expect(store.wrote).toBe(0)
  })

  it('is refused while the client controls the browser, and when the client takes it meanwhile', async () => {
    const { store, inbox, ensured, act } = setup()
    const { row, session, browser } = await ensured()
    const viewer = new ViewerProbe()
    session.attach(viewer)
    session.message(viewer, { t: 'take' })
    expect(await codeOf(act(row, { tool: 'web_screenshot' }))).toBe('BROWSER_USER_IN_CONTROL')
    expect(browser.screenshots).toEqual([])
    session.message(viewer, { t: 'release' })
    await settle()

    // The client takes the browser while the snapshot is being taken: it is not kept.
    browser.onScreenshot = async () => {
      session.message(viewer, { t: 'take' })
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    expect(await codeOf(act(row, { tool: 'web_screenshot' }))).toBe('BROWSER_USER_IN_CONTROL')
    expect(inbox.written.size).toBe(0)
    expect(store.screenshotRows).toEqual([])
  })

  it('keeps at most fifty snapshots of a task', async () => {
    const { store, inbox, ensured, act } = setup()
    const { row } = await ensured()
    for (let index = 0; index < 50; index += 1)
      store.screenshotRows.push({
        taskId: row.taskId,
        sessionId: row.id,
        screenshotId: randomUUID(),
        width: 1,
        height: 1,
        number: index + 1,
      })
    expect(await codeOf(act(row, { tool: 'web_screenshot' }))).toBe('BROWSER_ACTION_DENIED')
    expect(inbox.written.size).toBe(0)
  })
})

describe('the files the site gave to download (web_download, the owner’s decision of 09.11.2026)', () => {
  it('lists them, gives a text part by part, and refuses what does not read', async () => {
    const { store, inbox, ensured, act } = setup()
    const { row, browser } = await ensured()
    expect(await act(row, { tool: 'web_download' })).toEqual({
      tool: 'web_download',
      downloads: [],
    })
    const lines = Array.from({ length: 3_000 }, (_, index) => `Заявка ${index};anna@example.test\n`)
    browser.downloaded.push(
      { number: 1, name: 'entries.csv', sizeBytes: 100_000, kind: 'text', text: lines.join('') },
      { number: 2, name: 'scan.pdf', sizeBytes: 9, kind: 'binary', text: null },
    )
    const first = (await act(row, { tool: 'web_download', number: 1 })) as {
      downloads: unknown[]
      file: { part: number; parts: number; text: string }
    }
    expect(first.downloads).toHaveLength(2)
    expect(first.file).toMatchObject({ part: 1, name: 'entries.csv' })
    expect(first.file.parts).toBeGreaterThan(1)
    // The contacts are the client's own data and come as they are.
    expect(first.file.text.startsWith('Заявка 0;anna@example.test\n')).toBe(true)
    let joined = first.file.text
    for (let part = 2; part <= first.file.parts; part++) {
      const next = (await act(row, { tool: 'web_download', number: 1, part })) as {
        file: { text: string }
      }
      joined += next.file.text
    }
    expect(joined).toBe(lines.join(''))
    for (const action of [
      { tool: 'web_download', number: 1, part: first.file.parts + 1 },
      { tool: 'web_download', number: 2 },
      { tool: 'web_download', number: 3 },
    ] as const)
      expect(await codeOf(act(row, action))).toBe('BROWSER_ACTION_FAILED')
    // A read, not a change of the site, and nothing of it stored anywhere.
    expect(store.checkpointRows.size).toBe(0)
    expect(store.wrote).toBe(0)
    expect(inbox.written.size).toBe(0)
  })
})

describe('the metrics of sessions and actions (plan 112, §3.8)', () => {
  it('times a start that got ready, and one that failed', async () => {
    const { counts, browsers, store, manager, ensured } = setup()
    await ensured()
    expect(counts.starts).toEqual([{ result: 'ok', ms: expect.any(Number) }])
    browsers.failOpen = true
    const row = store.open()
    expect(
      await codeOf(manager.ensure({ sessionId: row.id, taskId: row.taskId, takeControl: true })),
    ).toBe('BROWSER_SESSION_UNAVAILABLE')
    expect(counts.starts.map((start) => start.result)).toEqual(['ok', 'error'])
    expect(counts.starts.every((start) => start.ms >= 0)).toBe(true)
    // The failed start closed its session once, as an error of the browser.
    expect(counts.closed).toEqual(['crashed'])
  })

  it('counts no start of a session closed while it started', async () => {
    const { counts, store, manager } = setup()
    const row = store.open()
    let read = () => {}
    store.sessionGate = new Promise((resolve) => (read = () => resolve(undefined)))
    const ensuring = codeOf(
      manager.ensure({ sessionId: row.id, taskId: row.taskId, takeControl: true }),
    )
    await settle()
    const closing = manager.close(row.id, 'task_cancelled')
    await settle()
    store.sessionGate = null
    read()
    await closing
    await ensuring
    expect(counts.starts).toEqual([])
  })

  it('counts each close of a held session once, by its reason', async () => {
    const { counts, manager, clock, ensured } = setup()
    const done = await ensured()
    await manager.close(done.row.id, 'task_done')
    await manager.close(done.row.id, 'task_done')
    await ensured()
    clock.skew += 31 * 60_000
    await manager.sweep()
    expect(counts.closed).toEqual(['task_done', 'idle'])
  })

  it('times each action from its arrival to its answer', async () => {
    const { counts, ensured, act } = setup()
    const { row, browser } = await ensured()
    browser.onAct = () => new Promise((resolve) => setTimeout(() => resolve(), 30))
    await act(row, { tool: 'web_open', url: 'https://example.com/news' })
    expect(counts.actions.at(-1)).toBe('web_open:ok')
    expect(counts.actionMs.at(-1)).toBeGreaterThanOrEqual(25)
  })
})
