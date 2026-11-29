import type { BrowserTaskPolicy } from './policy.ts'
import type { BrowserVerificationPlan, BrowserVerificationReading } from './checkpoint.ts'
import type { BrowserDownload, BrowserDownloadText } from './downloads.ts'
import type {
  BrowserChooser,
  BrowserController,
  BrowserDialog,
  BrowserTab,
  BrowserViewport,
} from './session.ts'
import type { BrowserInputEvent } from './stream-messages.ts'
import type { BrowserAction } from './tools.ts'

/**
 * Ports of the cloud browser of a task (docs/plan/57-browser-tasks.md, §2): the browser itself
 * (`CloudBrowserFactory`, Playwright in `@repo/browser-providers`) and the containers it runs in
 * (`BrowserSessionRuntime`, Docker in `@repo/sandbox-providers`). Only the browser worker
 * (`apps/browser`) holds them; the agent and the cabinet reach a session through the worker's
 * tools and stream, never through these.
 *
 * Invariants of every implementation:
 * - the control endpoint of a browser is a secret (its path is the key to the whole Playwright
 *   protocol): never logged, labelled, put in an argument, an error or an answer;
 * - nothing of the session's sign-in leaves the browser: no profile, cookie or `storageState` is
 *   saved anywhere (Б19), keys the client presses are never logged or recorded;
 * - the agent and the client open only addresses `browserAddressOpens` admits and the stack's
 *   policy does not deny (Б21: it is the platform's browser); a page of the site may take the
 *   browser on to another site `browserForeignPageAllowed` admits, which the policy does not
 *   judge (docs/plan/60-browser-foreign-redirects.md, Ч1, Ч5); a name of the platform never
 *   (docs/plan/61-chats-first.md, К37);
 * - errors carry no address, selector, value of a field or text of a page.
 */

/** A file of the task the worker read from `raditi-inbox`, given to a page. */
export interface BrowserFile {
  name: string
  mimeType: string
  bytes: Uint8Array
}

type ActionOf<T extends BrowserAction['tool']> = Extract<BrowserAction, { tool: T }>
type ByRef<T> = Omit<T, 'observation'>

/**
 * An action of the agent as the browser performs it: the worker has checked the observation
 * (references are of the latest one of the shown page) and read the attachments, so a reference
 * comes alone and an upload carries the files — without a reference, into the file chooser that
 * waits. `web_observe`, `web_tab`, `web_help`, `web_verify`, `web_screenshot` and `web_download` are the
 * worker's own (`observe`, the tab methods, its state, `verify`, `screenshot`, `downloads`).
 */
export type CloudBrowserAction =
  | Omit<ActionOf<'web_open'>, 'observe'>
  | ByRef<ActionOf<'web_click'>>
  | ByRef<ActionOf<'web_fill'>>
  | ActionOf<'web_type'>
  | ByRef<ActionOf<'web_press'>>
  | ByRef<ActionOf<'web_scroll'>>
  | (Omit<ActionOf<'web_upload'>, 'observation' | 'attachmentIds'> & { files: BrowserFile[] })
  | ActionOf<'web_dialog'>
  | ActionOf<'web_wait'>

/** Where an action left the browser; `matched` of `web_wait`, `uploaded` of `web_upload`. */
export interface CloudBrowserActResult {
  page: BrowserTab
  matched?: boolean
  uploaded?: number
}

/**
 * The tree of the shown page (Playwright's `ai` mode), whole: the worker numbers it, keeps it to
 * check references and cuts what it answers. The values of password and one-time-code fields are
 * already hidden (`redactSecretValues` with the references of such inputs the adapter found).
 */
export interface CloudBrowserObservation {
  page: BrowserTab
  tree: string
}

/** One JPEG of `page.screencast` of the shown page. */
export interface CloudBrowserFrame {
  pageId: number
  jpeg: Uint8Array
  /** When Chromium painted it, milliseconds since the epoch. */
  timestamp: number
  width: number
  height: number
}

/** What the browser tells the worker as it happens; the worker keeps the session state. */
export type CloudBrowserEvent =
  /** The address or the title of a page changed. */
  | { kind: 'page'; page: BrowserTab }
  /** A tab opened, closed or was shown; `shown` is null when none is left. */
  | { kind: 'tabs'; tabs: BrowserTab[]; shown: number | null }
  /** A document committed in the main frame of a page: where checkpoints are found. */
  | { kind: 'navigation'; pageId: number; url: string }
  /** A JavaScript dialog opened, or the one that waited was answered (null). */
  | { kind: 'dialog'; dialog: BrowserDialog | null }
  /** A file chooser opened, or the one that waited was filled or cancelled (null). */
  | { kind: 'chooser'; chooser: BrowserChooser | null }
  /** The browser or the connection to it is gone; the session is lost. */
  | { kind: 'closed' }

export interface CloudBrowserConnection {
  /** `ws://127.0.0.1:<port>/<secret path>` from `BrowserSessionRuntime.start`: never logged. */
  endpoint: string
  /** `host:port` the session may reach (`browserAllowedHosts`). */
  allowedHosts: readonly string[]
  /** Exact origins of local sites outside production (`BROWSER_LOCAL_SITES`); empty in it. */
  localSites: readonly string[]
  /** A chat without a site (docs/plan/61-chats-first.md, К12): any public https site opens. */
  openWeb: boolean
  /** `BROWSER_PLATFORM_HOSTS`: names no page of any session reaches (К37). */
  platformHosts: readonly string[]
  /** `PAGES_BASE_DOMAIN`: the agent's published pages under it open (docs/plan/69-pages.md, Ст26). */
  pageDomain: string | null
  /** The first page: the site's origin and the stack's `startPath`; null — an empty page. */
  startUrl: string | null
  viewport: BrowserViewport
  /** The stack's policy (`SiteAdapter.browserTaskPolicy`), on every navigation and request. */
  policy: BrowserTaskPolicy
  /**
   * Whether the pages may send only reads now (docs/plan/82-scheduled-tasks.md, Зп28, Зп50): the
   * agent's latest action came from a pass of a scheduled run without its client. Asked of every
   * request of every page and frame, on any site, before anything else; the client at the controls
   * is not limited. Absent — never.
   */
  readsOnly?: () => boolean
  /** Told when that rule, not the policy, denied a request: the worker names the refusal. */
  onReadOnlyRefusal?: () => void
  onEvent: (event: CloudBrowserEvent) => void
}

/**
 * One context in one browser for one task: tabs, the agent's actions, the client's input, the
 * screencast. A method fails with `PageBrowserError` (`timeout`, `denied`, `closed`), which the
 * worker turns into a fixed code; calls come one at a time from the worker's queue.
 */
export interface CloudBrowserSession {
  tabs(): BrowserTab[]
  /** The page the stream shows and actions and input go to; null when none is open. */
  shown(): number | null
  selectTab(pageId: number): Promise<void>
  closeTab(pageId: number): Promise<void>
  /** Opens an address in the shown page (the client's `navigate`, the start page). */
  navigate(url: string): Promise<BrowserTab>
  /** The tree of the shown page, or of the subtree of `ref` of its latest tree. */
  observe(input: { ref?: string }): Promise<CloudBrowserObservation>
  act(action: CloudBrowserAction): Promise<CloudBrowserActResult>
  /**
   * The role and accessible name of the element that has the focus in the shown page, in any of
   * its frames (the block editor's canvas is one): what a key the agent presses without a
   * reference lands on (Б22, Б34). Read from a fresh tree of the page by the browser's own script,
   * not one of the page; references of the latest tree stay on their elements. null — none has
   * it, or a dialog waits.
   */
  focused(): Promise<{ role: string; name: string } | null>
  /**
   * A JPEG of the viewport of the shown page for the client (`web_screenshot`): at the qualities
   * given in order until one is at most `maxBytes`. Refused under a dialog that waits (the page
   * draws nothing then) and when none fits. The pixels go to the client, never to the model.
   */
  screenshot(options: {
    qualities: readonly number[]
    maxBytes: number
  }): Promise<{ page: BrowserTab; bytes: Uint8Array; width: number; height: number }>
  /**
   * Starts the screencast of the shown page (and of each page shown after it). `onFrame`'s promise
   * holds Chromium's acknowledgement of the frame, so a slow consumer slows the capture itself.
   * Answers the function that stops it.
   */
  startFrames(
    onFrame: (frame: CloudBrowserFrame) => Promise<void>,
    options: { size: BrowserViewport; quality: number },
  ): Promise<() => Promise<void>>
  /** Input of the client into the shown page; the worker has admitted it (control, page, size). */
  input(event: BrowserInputEvent): Promise<void>
  /** Lets go of every key and mouse button `input` holds down. */
  releaseInputs(): Promise<void>
  resolveDialog(id: string, accept: boolean, text?: string): Promise<void>
  /** Gives files to the chooser that waits; none — cancels it. */
  setChooserFiles(chooserId: string, files: BrowserFile[]): Promise<void>
  setViewport(viewport: BrowserViewport): Promise<void>
  /**
   * Who holds the browser from now on (Б15, Б37): the policy judges every later request and
   * navigation of the pages for them — the agent's when never set.
   */
  setController(controller: BrowserController): void
  /**
   * Runs a read of the site with the session's own sign-in (the context's request API, no page
   * script): the plan's steps in order within `browserVerificationLimits`, then its `read`. Any
   * failure of a step is `unreadable`, never a guess.
   */
  verify(plan: BrowserVerificationPlan): Promise<BrowserVerificationReading>
  /**
   * The files pages of the session downloaded, oldest first, after those still under way finish
   * (at most `browserDownloadLimits.settleMs`). Their bytes stay in the session's memory alone.
   */
  downloads(): Promise<BrowserDownload[]>
  /** The text of a download (`kind` `text` or `workbook`); null — no such one, or not readable. */
  downloadText(number: number): BrowserDownloadText | null
  /** false once the browser or the connection is gone. */
  isConnected(): boolean
  /** Closes the context and the connection; the containers are the runtime's. */
  close(): Promise<void>
}

export interface CloudBrowserFactory {
  open(connection: CloudBrowserConnection, signal?: AbortSignal): Promise<CloudBrowserSession>
}

// ---------------------------------------------------------------------------------------------
// The containers of a session
// ---------------------------------------------------------------------------------------------

/** A local site outside production: its exact origin and the fixed `ip:port` it is served at. */
export interface BrowserLocalSite {
  origin: string
  target: string
}

export interface BrowserSessionRuntimeSpec {
  sessionId: string
  taskId: string
  /** The key of its labels: the session's site, or its task in a chat without one. */
  siteId: string
  /** The allowlist of the egress proxy (`browserAllowedHosts`); empty only with `openWeb`. */
  allowedHosts: readonly string[]
  /** A chat without a site (docs/plan/61-chats-first.md, К12): a session with no host of its own. */
  openWeb: boolean
  /**
   * A render container of frames of artifacts (docs/plan/88-artifacts.md, §7.12): its proxy lets
   * nothing through — no host, no open web, no page of the agent. Only with no hosts and no open
   * web. Absent — false.
   */
  closed?: boolean
  /** Reached without DNS; never in production. */
  localSites: readonly BrowserLocalSite[]
  /** Milliseconds since the epoch: past it the host's watchdog removes what is left. */
  deadline: number
}

/**
 * The containers of one session (Б10): Chromium on its own internal network without the host,
 * its only way out an egress proxy with the session's hosts, its control port forwarded to the
 * host's loopback behind a secret path. Idempotent by `sessionId`; holds no state of its own.
 */
export interface BrowserSessionRuntime {
  /** Creates what is missing and answers the control endpoint, a secret: never logged. */
  start(spec: BrowserSessionRuntimeSpec, signal?: AbortSignal): Promise<{ endpoint: string }>
  /** Removes the containers, the networks and their files; stopping twice is no error. */
  stop(sessionId: string): Promise<void>
  /**
   * Keeps the session past its deadline: a lease the host's watchdog honours, until `deadline`
   * (epoch ms; docs/plan/70-turn-without-time-limit.md, ВР20). Never earlier than before.
   */
  extend(sessionId: string, deadline: number): Promise<void>
  /** Sessions this runtime holds anything of, for the collector. */
  list(): Promise<string[]>
}
