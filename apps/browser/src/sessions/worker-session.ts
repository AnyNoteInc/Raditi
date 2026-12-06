import { setTimeout as delay } from 'node:timers/promises'

import {
  admitBrowserAgentAction,
  admitBrowserInput,
  admitBrowserUserCommand,
  agentTakesBrowserControl,
  browserAgentActionSettled,
  browserAddressOpens,
  browserAgentActionStarted,
  browserDownloadPart,
  browserObservationLimits,
  browserPageShown,
  browserScreenshotLimits,
  browserStreamQualityRule,
  browserTaskError,
  browserToolResultSchema,
  browserTreeRefs,
  browserViewerLeft,
  browserViewportResized,
  clipTree,
  encodeBrowserFrame,
  initialBrowserControl,
  isBrowserInputInViewport,
  isDomainError,
  redactResultAddresses,
  redactTreeAddresses,
  releaseBrowserControl,
  takeBrowserControl,
  BROWSER_DEFAULT_VIEWPORT,
  BrowserStreamQuality,
  type BrowserAction,
  type BrowserChooser,
  type BrowserClientMessage,
  type BrowserCloseReason,
  type BrowserControl,
  type BrowserControlStep,
  type BrowserDialog,
  type BrowserFile,
  type BrowserHelp,
  type BrowserInputEvent,
  type BrowserSessionRuntime,
  type BrowserSessionState,
  type BrowserSessionStatus,
  type BrowserStreamRefusal,
  type BrowserTab,
  type BrowserTaskCode,
  type BrowserTaskPolicy,
  type BrowserToolName,
  type BrowserToolResult,
  type BrowserViewport,
  type CloudBrowserActResult,
  type CloudBrowserAction,
  type CloudBrowserEvent,
  type CloudBrowserFactory,
  type CloudBrowserFrame,
  type CloudBrowserSession,
  type FlowFrame,
  type StreamAck,
} from '@repo/domain'

import { browserCodeOf, errorName } from '../common/browser-codes.ts'
import type { BrowserWorkerMetrics } from '../metrics/worker-metrics.ts'
import type { BrowserWorkerStore } from '../store/worker-store.ts'

/** A frame as every viewer gets it: the 48-byte header and the JPEG, encoded once. */
export interface EncodedFrame extends FlowFrame {
  data: Uint8Array
  /** When Chromium painted it, on this machine's clock (the header's `timestamp`). */
  timestamp: number
}

/**
 * One connection of a tab of the cabinet, as the session sees it (the stream server implements
 * it): the session pushes its state and frames and says when the session ends.
 */
export interface SessionViewer {
  readonly id: string
  readonly userId: string
  state(state: BrowserSessionState): void
  frame(frame: EncodedFrame): void
  refused(reason: BrowserStreamRefusal): void
  /** The session ended: the viewer says why and closes its connection. */
  closed(reason: BrowserCloseReason): void
  /**
   * The page took the viewer's input `seq` by `at` (docs/plan/85-browser-stream-mobile.md, ТР7):
   * a frame painted later shows it.
   */
  inputDone?(seq: number, at: number): void
  /** Its acknowledgements since `since`, oldest first: what the quality is judged by (ТР9). */
  acks?(since: number): readonly StreamAck[]
  /** The JPEG quality of the screencast it is sent, now and at each change (ТР9). */
  quality?(quality: number): void
}

/** What a session needs of the worker; one object for all its sessions. */
export interface SessionContext {
  runtime: BrowserSessionRuntime
  browsers: CloudBrowserFactory
  store: BrowserWorkerStore
  files: {
    read(input: { taskId: string; attachmentIds: readonly string[] }): Promise<BrowserFile[]>
  }
  /**
   * Snapshots for the client (`web_screenshot`): the bytes into the inbox under the task, then
   * the row of the dialog that shows it; answers its number among the task's snapshots.
   */
  screenshots: {
    save(input: {
      taskId: string
      sessionId: string
      bytes: Uint8Array
      width: number
      height: number
    }): Promise<{ number: number }>
  }
  metrics: BrowserWorkerMetrics
  settings: SessionSettings
  now: () => number
  /** One line for the operator: an event name and an error's name, never a value. */
  warn(event: string, error?: unknown): void
}

export interface SessionSettings {
  stream: { maxFps: number; quality: number }
  /** «Взять управление» waits at most this long for the agent's running action (Б15). */
  agentActionTimeoutMs: number
  /** The agent's call answers within this; the action itself may still finish in the page. */
  actionBudgetMs: number
  /** An action that waited this long for the one before it is refused unrun. */
  queueWaitMs: number
  /** last_activity_at is written at most this often. */
  touchEveryMs: number
}

export interface SessionSpec {
  id: string
  taskId: string
  /** A chat without a site: any public https site opens, nothing there is an object of the task. */
  openWeb: boolean
  policy: BrowserTaskPolicy
  allowedHosts: readonly string[]
  /** Names of the platform (`BROWSER_PLATFORM_HOSTS`), closed in every session (К37). */
  platformHosts: readonly string[]
  /** PAGES_BASE_DOMAIN: the agent's published pages open by address (Ст26); null — none. */
  pageDomain: string | null
  /** The first page; null — an empty one, in a chat without a site. */
  startUrl: string | null
  /** Milliseconds since the epoch: the session ends there whatever happens in it. */
  deadline: number
}

interface Observation {
  id: string
  pageId: number
  tree: string
  refs: Set<string>
}

const OBSERVATION_MAX = 999_999_999
const U32 = 0x1_0000_0000

/** A writing event of the client: the page may change by it (Б28); moves and scrolls do not. */
const writes = (event: BrowserInputEvent): boolean =>
  event.kind === 'text' ||
  (event.kind === 'key' && event.type === 'down') ||
  (event.kind === 'mouse' && event.type === 'down')

/** Messages of the client waiting for the page; past this they are refused (`busy`). */
const INPUT_BACKLOG = 256
/** The quality of the screencast is judged at most this often (ТР9). */
const QUALITY_CHECK_MS = 500

/**
 * Questions of a page whose «OK» confirms what it asks — «Удалить навсегда?» — or sends what is
 * typed into it: refused to a pass without the client (docs/plan/82-scheduled-tasks.md, Зп28,
 * Зп50). An alert's «OK» only closes it, and leaving a page with unsaved changes saves nothing.
 */
const CONFIRMING_DIALOGS: ReadonlySet<BrowserDialog['kind']> = new Set(['confirm', 'prompt'])

/**
 * The browser of one task (docs/plan/57-browser-tasks.md, Б10–Б28): its containers and context,
 * who controls it (the domain's machine), the agent's actions one at a time, the viewers and
 * their frames. Nothing of the session survives the worker: a
 * restart loses it, and the client signs in again in a new one (Б18).
 */
export class WorkerSession {
  readonly id: string
  readonly taskId: string
  #spec: SessionSpec
  readonly #context: SessionContext
  #status: BrowserSessionStatus = 'starting'
  #browser: CloudBrowserSession | null = null
  #control: BrowserControl = initialBrowserControl()
  #viewport: BrowserViewport = { ...BROWSER_DEFAULT_VIEWPORT }
  #tabs: BrowserTab[] = []
  #dialog: BrowserDialog | null = null
  #chooser: BrowserChooser | null = null
  #help: BrowserHelp | null = null
  #observation: Observation | null = null
  #observationSeq = 0
  /**
   * The agent's latest action came from a pass of a scheduled run without its client (Зп28, Зп50):
   * until an action says otherwise, the pages send nothing but reads, on any site
   * (`CloudBrowserConnection.readsOnly`) — a request that comes after the action that caused it
   * (an editor's autosave) as well.
   */
  #readOnly = false
  /** Requests the read-only rule denied, ever: an action that saw one refused is told so. */
  #readOnlyRefusals = 0
  #wrote = false
  #lastActivity: number
  #lastTouch = Number.NEGATIVE_INFINITY
  readonly #viewers = new Map<string, SessionViewer>()
  /** The quality of the screencast, by the worst viewer's link (docs/plan/85…, ТР9). */
  #quality: BrowserStreamQuality | null = null
  #qualityCheckedAt = 0
  readonly #frames = {
    stop: null as (() => Promise<void>) | null,
    /** Start and stop of the screencast, one at a time. */
    chain: Promise.resolve(),
    seq: 0,
    last: null as EncodedFrame | null,
    nextSlot: 0,
  }
  /** The agent's actions and core's checks: one at a time, in order (Б15). */
  #actions: Promise<void> = Promise.resolve()
  /** The client's input and commands, in the order they came. */
  #input: Promise<void> = Promise.resolve()
  #inputPending = 0
  /** Writes of hand-overs and of the help request, in the order they happened. */
  #writes: Promise<void> = Promise.resolve()
  #readyTimer: ReturnType<typeof setTimeout> | undefined
  /** Docker starting the containers: an end waits for it, so its stop finds all of them. */
  #containers: Promise<unknown> | null = null
  #closing: Promise<BrowserSessionStatus> | null = null
  readonly #onEnded: (session: WorkerSession) => void

  constructor(
    spec: SessionSpec,
    context: SessionContext,
    onEnded: (session: WorkerSession) => void,
  ) {
    this.id = spec.id
    this.taskId = spec.taskId
    this.#spec = spec
    this.#context = context
    this.#onEnded = onEnded
    this.#lastActivity = context.now()
  }

  get status(): BrowserSessionStatus {
    return this.#status
  }

  get live(): boolean {
    return this.#status === 'starting' || this.#status === 'ready'
  }

  /** The end under way (or over): it settles once the row is closed in the database. */
  get ending(): Promise<BrowserSessionStatus> | null {
    return this.#closing
  }

  get viewerCount(): number {
    return this.#viewers.size
  }

  get deadline(): number {
    return this.#spec.deadline
  }

  /**
   * Keeps the session past its deadline: its turn goes on and core moved its row on
   * (docs/plan/70-turn-without-time-limit.md, ВР20). The containers first, with a lease the
   * watchdog honours; never earlier than before.
   */
  async extend(deadline: number): Promise<void> {
    if (!this.live || deadline <= this.#spec.deadline) return
    await this.#context.runtime.extend(this.#spec.id, deadline)
    if (deadline > this.#spec.deadline) this.#spec = { ...this.#spec, deadline }
  }

  get lastActivity(): number {
    return this.#lastActivity
  }

  // -------------------------------------------------------------------------------------------
  // Start and end
  // -------------------------------------------------------------------------------------------

  /** The containers, the context on the start page and `ready` in the database. */
  async start(): Promise<void> {
    const { runtime, browsers, store, metrics } = this.#context
    const spec = this.#spec
    const startedAt = this.#context.now()
    try {
      const containers = runtime.start({
        sessionId: spec.id,
        taskId: spec.taskId,
        // What the containers are labelled by: the chat (`leaseScopeOf`).
        siteId: spec.taskId,
        allowedHosts: spec.allowedHosts,
        localSites: [],
        openWeb: spec.openWeb,
        deadline: spec.deadline,
      })
      this.#containers = containers
      const { endpoint } = await containers
      // A close that came meanwhile stopped the containers before they were all there.
      if (!this.live) {
        await runtime.stop(spec.id).catch(() => undefined)
        throw browserTaskError('BROWSER_SESSION_UNAVAILABLE')
      }
      // The adapter opens the start page itself (Б31: the stack's list of posts).
      const browser = await browsers.open({
        endpoint,
        allowedHosts: spec.allowedHosts,
        localSites: [],
        openWeb: spec.openWeb,
        platformHosts: spec.platformHosts,
        pageDomain: spec.pageDomain,
        startUrl: spec.startUrl,
        viewport: this.#viewport,
        policy: spec.policy,
        readsOnly: () => this.#readOnly,
        onReadOnlyRefusal: () => {
          this.#readOnlyRefusals += 1
        },
        onEvent: (event) => this.#event(event),
      })
      if (!this.live) {
        await browser.close().catch(() => undefined)
        await runtime.stop(spec.id).catch(() => undefined)
        throw browserTaskError('BROWSER_SESSION_UNAVAILABLE')
      }
      this.#browser = browser
      // A hand-over while the browser started is told now (Б37).
      browser.setController(this.#control.controller)
      // core closed the row meanwhile: the session is not to be.
      if (!(await store.markReady(spec.id))) throw browserTaskError('BROWSER_SESSION_UNAVAILABLE')
      this.#tabs = browser.tabs()
      this.#status = 'ready'
      const shown = browser.shown()
      if (shown !== null) this.#apply(browserPageShown(this.#control, shown))
      this.#publish()
      this.#syncFrames()
      metrics.sessionStarted('ok', this.#context.now() - startedAt)
    } catch (error) {
      this.#context.warn('browser_session_start_failed', error)
      // A start a close cancelled meanwhile is no failure of the worker's.
      if (this.live) {
        metrics.sessionStarted('error', this.#context.now() - startedAt)
        await this.#end('failed', 'crashed', errorName(error))
      }
      throw browserTaskError('BROWSER_SESSION_UNAVAILABLE')
    }
  }

  /** Closes the session as core or the worker asks; a second call answers the first one's end. */
  close(reason: BrowserCloseReason): Promise<BrowserSessionStatus> {
    // Stopping the worker or a dead browser loses the sign-in: the session is lost (Б18).
    const status = reason === 'crashed' || reason === 'shutdown' ? 'lost' : 'closed'
    return this.#end(status, reason)
  }

  #end(
    status: 'closed' | 'failed' | 'lost',
    reason: BrowserCloseReason,
    errorCode?: string,
  ): Promise<BrowserSessionStatus> {
    if (this.#closing) return this.#closing
    this.#status = status
    this.#context.metrics.sessionClosed(reason)
    clearTimeout(this.#readyTimer)
    const viewers = [...this.#viewers.values()]
    this.#viewers.clear()
    this.#closing = (async () => {
      for (const viewer of viewers) viewer.closed(reason)
      const browser = this.#browser
      this.#browser = null
      this.#frames.stop = null
      this.#frames.last = null
      // The context goes first: nothing of the sign-in outlives it (Б19).
      await browser
        ?.close()
        .catch((error: unknown) => this.#context.warn('browser_close_failed', error))
      // Containers docker is still creating would outlive a stop that does not wait for them.
      await this.#containers?.catch(() => undefined)
      await this.#context.runtime
        .stop(this.id)
        .catch((error: unknown) => this.#context.warn('browser_runtime_stop_failed', error))
      let final: BrowserSessionStatus = status
      try {
        const row = await this.#context.store.close({
          sessionId: this.id,
          status,
          reason,
          ...(errorCode && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(errorCode) ? { errorCode } : {}),
        })
        if (row) final = row.status
      } catch (error) {
        this.#context.warn('browser_session_close_not_recorded', error)
      }
      this.#onEnded(this)
      return final
    })()
    return this.#closing
  }

  // -------------------------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------------------------

  state(): BrowserSessionState {
    const control = this.#control
    const shown = this.#tabs.find((tab) => tab.pageId === control.pageId)
    return {
      session: this.id,
      status: this.#status,
      controller: control.controller,
      controlEpoch: control.controlEpoch,
      manualReady: control.manualReady,
      holder: control.holder,
      pageId: control.pageId,
      viewportVersion: control.viewportVersion,
      viewport: { ...this.#viewport },
      url: shown?.url ?? '',
      title: shown?.title ?? '',
      tabs: this.#tabs.slice(0, 8),
      ...(this.#dialog ? { dialog: this.#dialog } : {}),
      ...(this.#chooser ? { chooser: this.#chooser } : {}),
      ...(this.#help ? { help: this.#help } : {}),
    }
  }

  #publish(): void {
    if (this.#viewers.size === 0) return
    const state = this.state()
    for (const viewer of this.#viewers.values()) viewer.state(state)
  }

  /** One step of the control machine, and what it asks for (Б15–Б17). */
  #apply(step: BrowserControlStep): void {
    const before = this.#control
    this.#control = step.control
    const browser = this.#browser
    if (step.releaseInputs && browser)
      // After the input already on its way: a key it presses after the release stays down (Б17).
      // The chain never rejects, so the client's next input still runs.
      this.#input = this.#input.then(() =>
        browser.releaseInputs().catch((error: unknown) => {
          this.#context.warn('browser_release_inputs_failed', error)
        }),
      )
    if (
      before.controller !== step.control.controller ||
      before.controlEpoch !== step.control.controlEpoch
    ) {
      // Б16: whoever gets the browser next acts on a new tree; references read before the
      // hand-over may name what the client has changed since.
      this.#observation = null
      // Б37: the pages' requests are judged for whoever holds the browser now.
      browser?.setController(step.control.controller)
      const record = {
        sessionId: this.id,
        controller: step.control.controller,
        controlEpoch: step.control.controlEpoch,
      }
      this.#write(() => this.#context.store.recordControl(record), 'browser_control_not_recorded')
    }
    // A wait for the agent's action belongs to the hand-over that started it.
    if (before.controlEpoch !== step.control.controlEpoch) clearTimeout(this.#readyTimer)
    if (step.changed) this.#publish()
  }

  #write(work: () => Promise<unknown>, event: string): void {
    this.#writes = this.#writes.then(work).then(
      () => undefined,
      (error: unknown) => this.#context.warn(event, error),
    )
  }

  #touch(): void {
    const now = this.#context.now()
    this.#lastActivity = now
    if (now - this.#lastTouch < this.#context.settings.touchEveryMs) return
    this.#lastTouch = now
    this.#write(() => this.#context.store.touch(this.id), 'browser_activity_not_recorded')
  }

  /**
   * The first click, input or upload of a pass (Б28): «проверьте сайт» if the task ends without
   * result. `agentTakesControl` starts the next pass, so `last_wrote_at` tells it from the last one.
   */
  #markWrote(): void {
    this.#touch()
    if (this.#wrote) return
    this.#wrote = true
    this.#write(() => this.#context.store.markWrote(this.id), 'browser_write_not_recorded')
  }

  /** Watching counts as activity: a session someone looks at is not idle. */
  keepAliveWhileWatched(): void {
    if (this.#viewers.size > 0) this.#lastActivity = this.#context.now()
  }

  /** Activity the worker did not see itself — the client looking at the dialog (И18) — at `at`. */
  noteActivity(at: number): void {
    if (at > this.#lastActivity) this.#lastActivity = at
  }

  /** The browser is gone without a close: the session is lost and the client signs in again. */
  connected(): boolean {
    return this.#status !== 'ready' || (this.#browser?.isConnected() ?? false)
  }

  // -------------------------------------------------------------------------------------------
  // What the browser tells
  // -------------------------------------------------------------------------------------------

  #event(event: CloudBrowserEvent): void {
    if (!this.live) return
    switch (event.kind) {
      case 'page': {
        const index = this.#tabs.findIndex((tab) => tab.pageId === event.page.pageId)
        if (index >= 0) this.#tabs[index] = event.page
        else this.#tabs.push(event.page)
        if (event.page.pageId === this.#control.pageId) this.#publish()
        return
      }
      case 'tabs': {
        this.#tabs = event.tabs
        if (event.shown !== null && event.shown !== this.#control.pageId) {
          // A tree of another page is no tree to act on.
          this.#observation = null
          this.#apply(browserPageShown(this.#control, event.shown))
          this.#frames.last = null
        } else this.#publish()
        return
      }
      case 'navigation': {
        if (this.#observation?.pageId === event.pageId) this.#observation = null
        return
      }
      case 'dialog':
        this.#dialog = event.dialog
        this.#publish()
        return
      case 'chooser':
        this.#chooser = event.chooser
        this.#publish()
        return
      case 'closed':
        void this.#end('lost', 'crashed')
        return
    }
  }

  // -------------------------------------------------------------------------------------------
  // Viewers and frames
  // -------------------------------------------------------------------------------------------

  /** A tab of the cabinet starts watching; false — the session ended or the id is taken. */
  attach(viewer: SessionViewer): boolean {
    if (!this.live || this.#viewers.has(viewer.id)) return false
    // The first viewer brings a new link: the quality starts again from the configured one.
    if (this.#viewers.size === 0) this.#quality = null
    this.#viewers.set(viewer.id, viewer)
    this.#touch()
    viewer.quality?.(this.#streamQuality().quality)
    // The state and the last picture at once: a new viewer does not wait for the page to change.
    viewer.state(this.state())
    const last = this.#frames.last
    if (
      last &&
      last.pageId === this.#control.pageId &&
      last.viewportVersion === this.#control.viewportVersion
    )
      viewer.frame(last)
    this.#syncFrames()
    return true
  }

  detach(viewerId: string): void {
    if (!this.#viewers.delete(viewerId)) return
    this.#touch()
    // The pause holds (Б17); only the keys and buttons it held are let go.
    this.#apply(browserViewerLeft(this.#control, viewerId))
    this.#syncFrames()
  }

  /** The screencast runs while someone watches a ready session; one change at a time. */
  #syncFrames(restart = false): void {
    const run = async () => {
      const wanted = this.#status === 'ready' && this.#viewers.size > 0 && this.#browser !== null
      if (this.#frames.stop && (!wanted || restart)) {
        const stop = this.#frames.stop
        this.#frames.stop = null
        await stop().catch((error: unknown) =>
          this.#context.warn('browser_frames_stop_failed', error),
        )
      }
      restart = false
      const browser = this.#browser
      if (!wanted || this.#frames.stop || !browser) return
      try {
        this.#frames.stop = await browser.startFrames((frame) => this.#frame(frame), {
          size: { ...this.#viewport },
          quality: this.#streamQuality().quality,
        })
      } catch (error) {
        this.#context.warn('browser_frames_start_failed', error)
      }
    }
    this.#frames.chain = this.#frames.chain.then(run, run)
  }

  #streamQuality(): BrowserStreamQuality {
    this.#quality ??= new BrowserStreamQuality(
      this.#context.settings.stream.quality,
      this.#context.now(),
    )
    return this.#quality
  }

  /**
   * At most twice a second, with a frame: the worst viewer's link may change the quality, and the
   * screencast starts again with the new one (ТР9).
   */
  #judgeQuality(now: number): void {
    if (now - this.#qualityCheckedAt < QUALITY_CHECK_MS) return
    this.#qualityCheckedAt = now
    const since = now - browserStreamQualityRule.baseMs
    const viewers = [...this.#viewers.values()].map((viewer) => viewer.acks?.(since) ?? [])
    const next = this.#streamQuality().observe(viewers, now)
    if (next === null) return
    for (const viewer of this.#viewers.values()) viewer.quality?.(next)
    this.#syncFrames(true)
  }

  /**
   * One frame of the shown page, encoded once for every viewer. Its promise holds Chromium's
   * acknowledgement until the next slot of `maxFps`, so Chromium paints no faster (Б13).
   */
  #frame(frame: CloudBrowserFrame): Promise<void> {
    const control = this.#control
    if (!this.live || frame.pageId !== control.pageId) return Promise.resolve()
    const seq = (this.#frames.seq = (this.#frames.seq + 1) % U32)
    let data: Uint8Array
    try {
      data = encodeBrowserFrame(
        {
          flags: 0,
          frameSeq: seq,
          pageId: frame.pageId,
          viewportVersion: control.viewportVersion,
          controlEpoch: control.controlEpoch,
          width: frame.width,
          height: frame.height,
          timestamp: frame.timestamp,
          sessionId: this.id,
        },
        frame.jpeg,
      )
    } catch {
      // An image the header cannot carry (too large, not a JPEG) is dropped, not sent.
      return Promise.resolve()
    }
    const encoded: EncodedFrame = {
      seq,
      pageId: frame.pageId,
      viewportVersion: control.viewportVersion,
      bytes: data.byteLength,
      data,
      timestamp: frame.timestamp,
    }
    this.#frames.last = encoded
    for (const viewer of this.#viewers.values()) viewer.frame(encoded)
    const now = this.#context.now()
    this.#judgeQuality(now)
    const interval = 1000 / this.#context.settings.stream.maxFps
    const slot = Math.max(now, this.#frames.nextSlot)
    this.#frames.nextSlot = slot + interval
    return slot + interval - now > 0 ? delay(slot + interval - now) : Promise.resolve()
  }

  // -------------------------------------------------------------------------------------------
  // The client (the stream)
  // -------------------------------------------------------------------------------------------

  /**
   * A message of a viewer, `ack`, `pong` and `hello` aside (the stream server's own). Hand-overs
   * take effect at once; what reaches the page goes in the order it came.
   */
  message(viewer: SessionViewer, message: BrowserClientMessage): void {
    if (!this.live || !this.#viewers.has(viewer.id)) return
    switch (message.t) {
      case 'take':
        this.#touch()
        this.#take(viewer.id)
        return
      case 'release':
        this.#touch()
        this.#apply(releaseBrowserControl(this.#control))
        return
      // Not the session's: the gateway's own, the stream's, and the cabinet's numbers (plan 85, ТР3).
      case 'hello':
      case 'ack':
      case 'pong':
      case 'stats':
        return
      default:
        // A page that stopped answering does not pile the client's input up behind it.
        if (this.#inputPending >= INPUT_BACKLOG) return viewer.refused('busy')
        this.#inputPending += 1
        this.#input = this.#input.then(() =>
          this.#command(viewer, message)
            .catch((error: unknown) => {
              this.#context.warn('browser_client_command_failed', error)
            })
            .finally(() => {
              this.#inputPending -= 1
            }),
        )
    }
  }

  /** «Взять управление»: the agent's running action keeps its short time, then the client's. */
  #take(viewer: string): void {
    this.#apply(takeBrowserControl(this.#control, viewer))
    const control = this.#control
    if (control.controller !== 'user' || control.manualReady) return
    clearTimeout(this.#readyTimer)
    const epoch = control.controlEpoch
    this.#readyTimer = setTimeout(() => {
      // An action past its own timeout no longer holds the client back (Б15).
      if (this.#control.controller === 'user' && this.#control.controlEpoch === epoch)
        this.#apply(browserAgentActionSettled(this.#control))
    }, this.#context.settings.agentActionTimeoutMs)
    this.#readyTimer.unref?.()
  }

  async #command(
    viewer: SessionViewer,
    message: Exclude<
      BrowserClientMessage,
      { t: 'hello' | 'ack' | 'pong' | 'stats' | 'take' | 'release' }
    >,
  ): Promise<void> {
    const browser = this.#browser
    if (!this.live || !browser || !this.#viewers.has(viewer.id)) return
    if (message.t === 'input') {
      const verdict = admitBrowserInput(this.#control, {
        viewer: viewer.id,
        pageId: message.pageId,
        controlEpoch: message.controlEpoch,
        viewportVersion: message.viewportVersion,
      })
      if (!verdict.ok) return viewer.refused(verdict.reason)
      if (!isBrowserInputInViewport(message.event, this.#viewport))
        return viewer.refused('outside_viewport')
      if (writes(message.event)) this.#markWrote()
      else this.#touch()
      // A key or a click the page did not take in time is lost, as on a slow link.
      const done = await browser.input(message.event).then(
        () => true,
        () => false,
      )
      if (done && message.seq !== undefined) viewer.inputDone?.(message.seq, this.#context.now())
      return
    }
    const command = admitBrowserUserCommand(this.#control, viewer.id)
    if (!command.ok) return viewer.refused(command.reason)
    this.#touch()
    switch (message.t) {
      case 'navigate': {
        if (!this.#mayOpen(message.url)) return viewer.refused('address_denied')
        await browser.navigate(message.url).catch((error: unknown) => {
          if (browserCodeOf(error) === 'BROWSER_ACTION_DENIED') viewer.refused('address_denied')
        })
        return
      }
      case 'tab':
        if (!this.#tabs.some((tab) => tab.pageId === message.pageId))
          return viewer.refused('page_unknown')
        await browser.selectTab(message.pageId).catch(() => viewer.refused('page_unknown'))
        return
      case 'dialog':
        if (this.#dialog?.id !== message.id) return viewer.refused('dialog_unknown')
        // Accepting may send a form, leave a page or remove something.
        if (message.accept) this.#markWrote()
        await browser
          .resolveDialog(message.id, message.accept, message.text)
          .catch(() => viewer.refused('dialog_unknown'))
        return
      case 'files': {
        if (this.#chooser?.id !== message.chooserId) return viewer.refused('chooser_unknown')
        let files: BrowserFile[] = []
        if (message.attachmentIds.length > 0) {
          try {
            files = await this.#context.files.read({
              taskId: this.taskId,
              attachmentIds: message.attachmentIds,
            })
          } catch {
            return viewer.refused('attachment_unknown')
          }
          this.#markWrote()
        }
        await browser.setChooserFiles(message.chooserId, files).catch(() => undefined)
        return
      }
      case 'viewport': {
        const size = { width: message.width, height: message.height }
        await browser.setViewport(size)
        this.#viewport = size
        this.#frames.last = null
        this.#apply(browserViewportResized(this.#control))
        // The screencast keeps the size it started with: it starts again at the new one.
        this.#syncFrames(true)
        return
      }
    }
  }

  /** Whether an address opens in this session at all (К12, К37). */
  #opens(url: string): boolean {
    const { openWeb, allowedHosts, platformHosts, pageDomain } = this.#spec
    return browserAddressOpens(url, {
      openWeb,
      allowedHosts,
      localSites: [],
      platformHosts,
      pageDomain,
    })
  }

  #mayOpen(url: string): boolean {
    if (!this.#opens(url)) return false
    try {
      const target = new URL(url)
      // The client's own navigation: judged for whoever holds the browser (Б37).
      return !this.#spec.policy.pageDenied(
        `${target.pathname}${target.search}`,
        this.#control.controller,
      )
    } catch {
      return false
    }
  }

  // -------------------------------------------------------------------------------------------
  // The agent
  // -------------------------------------------------------------------------------------------

  /** core's turn starts (`ensure` with `takeControl`, Б16): the agent takes the browser back. */
  agentTakesControl(): void {
    if (!this.live) return
    this.#wrote = false
    this.#apply(agentTakesBrowserControl(this.#control))
    if (this.#help) {
      this.#help = null
      this.#write(() => this.#context.store.clearHelp(this.id), 'browser_help_not_cleared')
      this.#publish()
    }
  }

  /**
   * One action of the agent (`POST …/actions`): in its turn after the ones before it, refused
   * when the client controls the browser. The answer comes within `actionBudgetMs`; the next
   * action waits until this one has really finished in the page. `readOnly` — a pass of a
   * scheduled run without its client (docs/plan/82-scheduled-tasks.md, Зп28, Зп50): a file sent to
   * a page and a page's question confirmed are refused (`BROWSER_READ_ONLY`), and from this action
   * on — until one says otherwise — the pages send nothing but reads, on any site: a form a key or
   * a link sends, an editor's XHR, a link with a secret in its query.
   */
  act(action: BrowserAction, options: { readOnly?: boolean } = {}): Promise<BrowserToolResult> {
    const readOnly = options.readOnly === true
    const queuedAt = this.#context.now()
    return new Promise<BrowserToolResult>((resolve, reject) => {
      const run = async () => {
        // In the order of the actions: the pass of this one is the pass the pages now serve.
        this.#readOnly = readOnly
        const outcome: { result: 'ok' | BrowserTaskCode; answeredAt?: number } = { result: 'ok' }
        const settle = (error: unknown) => {
          // The first outcome stands: a timeout already answered is not answered again.
          if (outcome.result !== 'ok') return
          outcome.answeredAt ??= this.#context.now()
          outcome.result = browserCodeOf(error)
          // A failure of the worker's own (storage, the database) reaches the agent as a failed
          // action like a page's; the operator's log names it, never its message.
          if (outcome.result === 'BROWSER_ACTION_FAILED' && !isDomainError(error))
            this.#context.warn('browser_action_failed', error)
          reject(browserTaskError(outcome.result))
        }
        try {
          const browser = this.#browser
          if (!this.live || this.#status !== 'ready' || !browser || !browser.isConnected())
            return settle(browserTaskError('BROWSER_SESSION_UNAVAILABLE'))
          if (this.#context.now() - queuedAt > this.#context.settings.queueWaitMs)
            return settle(browserTaskError('BROWSER_TIMEOUT'))
          if (admitBrowserAgentAction(this.#control) !== 'ok')
            return settle(browserTaskError('BROWSER_USER_IN_CONTROL'))
          this.#apply(browserAgentActionStarted(this.#control))
          const timer = setTimeout(
            () => settle(browserTaskError('BROWSER_TIMEOUT')),
            this.#context.settings.actionBudgetMs,
          )
          const refusals = this.#readOnlyRefusals
          try {
            const result = await this.#perform(browser, action, readOnly)
            outcome.answeredAt ??= this.#context.now()
            resolve(result)
          } catch (error) {
            // The page went nowhere because what it sent was a write of a pass without the
            // client: the agent is told that, not that the site is closed to it.
            settle(
              readOnly &&
                this.#readOnlyRefusals > refusals &&
                browserCodeOf(error) === 'BROWSER_ACTION_DENIED'
                ? browserTaskError('BROWSER_READ_ONLY')
                : error,
            )
          } finally {
            clearTimeout(timer)
            this.#apply(browserAgentActionSettled(this.#control))
            this.#touch()
          }
        } finally {
          // The time the agent waited: a page still busy after a timeout is not counted.
          const answeredAt = outcome.answeredAt ?? this.#context.now()
          this.#context.metrics.action(action.tool, outcome.result, answeredAt - queuedAt)
          if (outcome.result === 'BROWSER_SESSION_UNAVAILABLE' && this.live && !this.connected())
            void this.#end('lost', 'crashed')
        }
      }
      this.#actions = this.#actions.then(run, run)
    })
  }

  async #perform(
    browser: CloudBrowserSession,
    action: BrowserAction,
    readOnly: boolean,
  ): Promise<BrowserToolResult> {
    switch (action.tool) {
      case 'web_observe': {
        if (action.ref !== undefined && !this.#observation?.refs.has(action.ref))
          throw browserTaskError('BROWSER_STALE_OBSERVATION')
        return this.#checked({ tool: 'web_observe', ...(await this.#observe(browser, action)) })
      }
      case 'web_open': {
        if (!this.#opens(action.url)) throw browserTaskError('BROWSER_ADDRESS_DENIED')
        const { observe, ...open } = action
        const landed = await browser.act(open)
        if (!observe) return this.#outcome('web_open', landed)
        // One call instead of two (plan 101, Б9): the observation of the page it landed on, read,
        // kept and cut as `web_observe` would. The page did open even when the read fails: the
        // answer then says where it landed, without a tree, and the agent observes again.
        const observed = await this.#observe(browser, {}).catch(() => null)
        if (observed === null) return this.#outcome('web_open', landed)
        return this.#checked({ tool: 'web_open', ...observed })
      }
      case 'web_click': {
        const { observation, ...rest } = action
        this.#ref(observation, rest.ref)
        return this.#act('web_click', browser, rest)
      }
      case 'web_press': {
        const { observation, ref: named, ...rest } = action
        const ref = named === undefined ? undefined : this.#ref(observation, named)
        const press: CloudBrowserAction = ref === undefined ? rest : { ...rest, ref }
        return this.#act('web_press', browser, press)
      }
      case 'web_fill': {
        const { observation, ...rest } = action
        this.#ref(observation, rest.ref)
        this.#markWrote()
        return this.#outcome('web_fill', await browser.act(rest))
      }
      case 'web_type':
        this.#markWrote()
        return this.#outcome('web_type', await browser.act(action))
      case 'web_scroll': {
        const { observation, ref: named, ...rest } = action
        if (named === undefined) return this.#outcome('web_scroll', await browser.act(rest))
        return this.#outcome(
          'web_scroll',
          await browser.act({ ...rest, ref: this.#ref(observation, named) }),
        )
      }
      case 'web_upload': {
        // A file reaches a site the moment a page takes it: nobody to ask.
        if (readOnly) throw browserTaskError('BROWSER_READ_ONLY')
        const ref = action.ref === undefined ? undefined : this.#ref(action.observation, action.ref)
        const files = await this.#context.files.read({
          taskId: this.taskId,
          attachmentIds: action.attachmentIds,
        })
        this.#markWrote()
        const result = await browser.act({
          tool: 'web_upload',
          ...(ref === undefined ? {} : { ref }),
          files,
        })
        return this.#outcome('web_upload', result, { uploaded: result.uploaded ?? files.length })
      }
      case 'web_dialog':
        if (readOnly && action.accept && this.#dialog && CONFIRMING_DIALOGS.has(this.#dialog.kind))
          throw browserTaskError('BROWSER_READ_ONLY')
        if (action.accept) this.#markWrote()
        return this.#outcome('web_dialog', await browser.act(action))
      case 'web_wait': {
        const result = await browser.act(action)
        return this.#outcome('web_wait', result, { matched: result.matched ?? false })
      }
      case 'web_tab':
        return this.#tab(browser, action)
      case 'web_help': {
        const help: BrowserHelp = { reason: action.reason, message: action.message }
        if (!(await this.#context.store.recordHelp({ sessionId: this.id, ...help })))
          throw browserTaskError('BROWSER_SESSION_UNAVAILABLE')
        this.#help = help
        this.#publish()
        return this.#checked({ tool: 'web_help', requested: true, reason: action.reason })
      }
      case 'web_screenshot': {
        // Taken only while the agent holds the browser, and kept only when it still does: a
        // snapshot never shows what the client typed in their own turn (Б15–Б17).
        const epoch = this.#control.controlEpoch
        const shot = await browser.screenshot({
          qualities: browserScreenshotLimits.qualities,
          maxBytes: browserScreenshotLimits.bytes,
        })
        if (this.#control.controlEpoch !== epoch || this.#control.controller !== 'agent')
          throw browserTaskError('BROWSER_USER_IN_CONTROL')
        const { number } = await this.#context.screenshots.save({
          taskId: this.taskId,
          sessionId: this.id,
          bytes: shot.bytes,
          width: shot.width,
          height: shot.height,
        })
        return this.#checked({ tool: 'web_screenshot', page: shot.page, attached: true, number })
      }
      // A chat's browser keeps no object of a task (docs/plan/83-remove-projects.md, БП9): the
      // tool stays in the agent's list and finds nothing to read (plan 115, 1.4).
      case 'web_verify':
        return this.#checked({ tool: 'web_verify', objects: [], matched: false })
      case 'web_download': {
        // The site's files the pages downloaded (the owner's decision of 09.11.2026): the list,
        // or one piece of the text of one of them. They never leave the session's memory.
        const downloads = await browser.downloads()
        if (action.number === undefined) return this.#checked({ tool: 'web_download', downloads })
        const file = browser.downloadText(action.number)
        if (file === null) throw browserTaskError('BROWSER_ACTION_FAILED')
        const part = action.part ?? 1
        const piece = browserDownloadPart(file.text, part)
        if (part > piece.parts) throw browserTaskError('BROWSER_ACTION_FAILED')
        return this.#checked({
          tool: 'web_download',
          downloads,
          file: {
            number: action.number,
            name: file.name,
            part,
            parts: piece.parts,
            text: piece.text,
          },
        })
      }
    }
  }

  /** A reference of the latest observation, or the observation is stale (Б20). */
  #ref(observation: string | undefined, ref: string): string {
    const latest = this.#observation
    if (!latest || latest.id !== observation || latest.pageId !== this.#control.pageId)
      throw browserTaskError('BROWSER_STALE_OBSERVATION')
    if (!latest.refs.has(ref)) throw browserTaskError('BROWSER_STALE_OBSERVATION')
    return ref
  }

  /** A click or a press: it may write on the page, so the session counts as written (Зп50). */
  async #act(
    tool: 'web_click' | 'web_press',
    browser: CloudBrowserSession,
    action: CloudBrowserAction,
  ): Promise<BrowserToolResult> {
    this.#markWrote()
    return this.#outcome(tool, await browser.act(action))
  }

  async #tab(
    browser: CloudBrowserSession,
    action: Extract<BrowserAction, { tool: 'web_tab' }>,
  ): Promise<BrowserToolResult> {
    if (action.action !== 'list') {
      const pageId = action.pageId ?? 0
      if (!browser.tabs().some((tab) => tab.pageId === pageId))
        throw browserTaskError('BROWSER_ACTION_FAILED')
      if (action.action === 'select') await browser.selectTab(pageId)
      else await browser.closeTab(pageId)
      this.#observation = null
    }
    const tabs = browser.tabs()
    const shown = browser.shown()
    return this.#checked({
      tool: 'web_tab',
      page: tabs.find((tab) => tab.pageId === shown) ?? null,
      tabs: tabs.slice(0, 8),
    })
  }

  /**
   * Reads the shown page (or the subtree of `ref`) as `web_observe` answers it, and keeps the
   * observation whose references the next actions name.
   */
  async #observe(browser: CloudBrowserSession, args: { ref?: string; maxChars?: number }) {
    const epoch = this.#control.controlEpoch
    const observed = await browser.observe(args.ref === undefined ? {} : { ref: args.ref })
    this.#observationSeq = (this.#observationSeq % OBSERVATION_MAX) + 1
    const id = `o${this.#observationSeq}`
    // A tree read while the client took the browser is answered but not kept: its
    // references come back stale (Б16).
    this.#observation =
      this.#control.controlEpoch === epoch
        ? {
            id,
            pageId: observed.page.pageId,
            tree: observed.tree,
            refs: browserTreeRefs(observed.tree),
          }
        : null
    // The links lose their secret parameters before the cut: a marker may be longer than
    // the value it hides, and the cut tree must stay within its bound.
    const clipped = clipTree(
      redactTreeAddresses(observed.tree),
      args.maxChars ?? browserObservationLimits.defaultChars,
    )
    return {
      observation: id,
      page: observed.page,
      tabs: browser.tabs(),
      controller: this.#control.controller,
      tree: clipped.text,
      truncated: clipped.truncated,
      ...this.#waiting(),
    }
  }

  /** Where an action left the browser, and what now waits for the agent. */
  #outcome(
    tool: Exclude<BrowserToolName, 'web_observe' | 'web_tab' | 'web_help' | 'web_verify'>,
    result: CloudBrowserActResult,
    extra: { matched?: boolean; uploaded?: number } = {},
  ): BrowserToolResult {
    return this.#checked({
      tool,
      page: result.page,
      ...this.#waiting(),
      ...extra,
    } as BrowserToolResult)
  }

  /** The dialog or file chooser of the shown page. */
  #waiting() {
    const dialog = this.#dialog
    const chooser = this.#chooser
    return {
      ...(dialog
        ? {
            dialog: {
              kind: dialog.kind,
              message: dialog.message,
              ...(dialog.defaultValue === undefined ? {} : { defaultValue: dialog.defaultValue }),
            },
          }
        : {}),
      ...(chooser ? { chooser: { multiple: chooser.multiple, accept: chooser.accept } } : {}),
    }
  }

  /**
   * The answer as the contract has it; anything else is a failed action, not a broken one. Every
   * address in it loses its secret parameters and its fragment first (CLAUDE.md rule 2): the page,
   * the tabs, the objects of a check, the links of a tree — what the session keeps stays whole.
   */
  #checked(result: BrowserToolResult): BrowserToolResult {
    const parsed = browserToolResultSchema.safeParse(redactResultAddresses(result))
    if (parsed.success) return parsed.data
    this.#context.warn('browser_tool_result_refused')
    throw browserTaskError('BROWSER_ACTION_FAILED')
  }
}
