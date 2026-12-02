import { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client'
import {
  browserToolNames,
  type BrowserCloseReason,
  type BrowserTaskCode,
  type BrowserToolName,
} from '@repo/domain'

/** Why a frame never reached a viewer (FrameFlow's drops). */
export const frameDropReasons = ['replaced', 'stale'] as const
export type FrameDropReason = (typeof frameDropReasons)[number]

/** What an action of the agent ended with: `ok` or one of the fixed codes (§3.7). */
export type BrowserActionResult = 'ok' | BrowserTaskCode

/** How a start of a session ended: ready, or failed while the session was still wanted. */
export const sessionStartResults = ['ok', 'error'] as const
export type SessionStartResult = (typeof sessionStartResults)[number]

/** Why the worker closed a session it held, folded from `closeReason` into a short closed list. */
export const sessionCloseKinds = ['idle', 'max_age', 'client', 'agent', 'error', 'other'] as const
export type SessionCloseKind = (typeof sessionCloseKinds)[number]

/**
 * `browser_sessions.close_reason` → the label: the task's own end is the agent's, a task the
 * client cancelled is the client's, a dead browser is an error, the rest (a session nobody owns,
 * the worker stopping) is `other`.
 */
const closeKindOf: Record<BrowserCloseReason, SessionCloseKind> = {
  idle: 'idle',
  expired: 'max_age',
  task_cancelled: 'client',
  task_done: 'agent',
  task_failed: 'agent',
  crashed: 'error',
  orphaned: 'other',
  shutdown: 'other',
}

export function sessionCloseKind(reason: BrowserCloseReason): SessionCloseKind {
  return closeKindOf[reason]
}

/**
 * What the worker counts (spec §19): sessions and viewers now, frames sent and dropped, the
 * agent's actions by tool and result. No label carries a session, task, user or address.
 */
export interface BrowserWorkerMetrics {
  frameSent(): void
  framesDropped(reason: FrameDropReason, count: number): void
  /** `ms` — from the action's arrival to its answer, queue included; none when never queued. */
  action(tool: BrowserToolName, result: BrowserActionResult, ms?: number): void
  /** From the worker starting a session (containers, Chromium, forwarder) to `ready`. */
  sessionStarted(result: SessionStartResult, ms: number): void
  /** A session the worker held closed, once, for this reason. */
  sessionClosed(reason: BrowserCloseReason): void
  /**
   * Times of the stream in milliseconds (docs/plan/85-browser-stream-mobile.md, ТР2): a frame from
   * leaving the worker to its acknowledgement, a `ping` to its `pong`, and the cabinet's medians of
   * a period — drawing a frame, an input to the first frame that shows it.
   */
  streamTime(kind: StreamTimeKind, ms: number): void
}

export const streamTimeKinds = ['ack', 'rtt', 'draw', 'input'] as const
export type StreamTimeKind = (typeof streamTimeKinds)[number]

export const noMetrics: BrowserWorkerMetrics = {
  frameSent: () => undefined,
  framesDropped: () => undefined,
  action: () => undefined,
  sessionStarted: () => undefined,
  sessionClosed: () => undefined,
  streamTime: () => undefined,
}

/** Seconds, from a frame on a fast link to one a slow phone waits for. */
const STREAM_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2.5, 5]
/** Seconds, from a warm start to one that pulls an image or waits on a slow Chromium. */
const SESSION_START_BUCKETS = [0.5, 1, 2, 3, 5, 7.5, 10, 15, 20, 30, 45, 60, 90, 120]
/** Seconds, from a read of the page to an upload or a navigation that runs to the budget. */
const ACTION_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 7.5, 10, 15, 20, 30, 45, 60, 90, 120]

const seconds = (ms: number | undefined): number | null =>
  ms !== undefined && Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null

/** The metrics on the worker's registry; the gauges read the live numbers when scraped. */
export function registerBrowserWorkerMetrics(
  registry: Registry,
  live: { sessions: () => number; viewers: () => number },
): BrowserWorkerMetrics {
  new Gauge({
    name: 'raditi_browser_sessions',
    help: 'Browser sessions the worker holds',
    registers: [registry],
    collect() {
      this.set(live.sessions())
    },
  })
  new Gauge({
    name: 'raditi_browser_viewers',
    help: 'Stream connections the worker serves',
    registers: [registry],
    collect() {
      this.set(live.viewers())
    },
  })
  const sent = new Counter({
    name: 'raditi_browser_frames_sent_total',
    help: 'Frames sent to viewers',
    registers: [registry],
  })
  const dropped = new Counter({
    name: 'raditi_browser_frames_dropped_total',
    help: 'Frames never sent to a viewer, by reason',
    labelNames: ['reason'],
    registers: [registry],
  })
  for (const reason of frameDropReasons) dropped.inc({ reason }, 0)
  const actions = new Counter({
    name: 'raditi_browser_actions_total',
    help: 'Actions of the agent, by tool and result',
    labelNames: ['tool', 'result'],
    registers: [registry],
  })
  for (const tool of browserToolNames) actions.inc({ tool, result: 'ok' }, 0)
  const actionTimes = new Histogram({
    name: 'raditi_browser_action_seconds',
    help: 'Time of an action of the agent, queue included, by tool',
    labelNames: ['tool'],
    buckets: ACTION_BUCKETS,
    registers: [registry],
  })
  for (const tool of browserToolNames) actionTimes.zero({ tool })
  const starts = new Histogram({
    name: 'raditi_browser_session_start_seconds',
    help: 'Time from starting a browser session to it being ready, by result',
    labelNames: ['result'],
    buckets: SESSION_START_BUCKETS,
    registers: [registry],
  })
  for (const result of sessionStartResults) starts.zero({ result })
  const closed = new Counter({
    name: 'raditi_browser_sessions_closed_total',
    help: 'Browser sessions the worker closed, by reason',
    labelNames: ['reason'],
    registers: [registry],
  })
  for (const reason of sessionCloseKinds) closed.inc({ reason }, 0)
  const times = Object.fromEntries(
    streamTimeKinds.map((kind) => [
      kind,
      new Histogram({
        name: `raditi_browser_stream_${kind}_seconds`,
        help: streamTimeHelp[kind],
        buckets: STREAM_BUCKETS,
        registers: [registry],
      }),
    ]),
  ) as Record<StreamTimeKind, Histogram>
  return {
    frameSent: () => sent.inc(),
    framesDropped: (reason, count) => {
      if (count > 0) dropped.inc({ reason }, count)
    },
    action: (tool, result, ms) => {
      actions.inc({ tool, result })
      const s = seconds(ms)
      if (s !== null) actionTimes.observe({ tool }, s)
    },
    sessionStarted: (result, ms) => {
      const s = seconds(ms)
      if (s !== null) starts.observe({ result }, s)
    },
    sessionClosed: (reason) => closed.inc({ reason: sessionCloseKind(reason) }),
    streamTime: (kind, ms) => {
      const s = seconds(ms)
      if (s !== null) times[kind].observe(s)
    },
  }
}

const streamTimeHelp: Record<StreamTimeKind, string> = {
  ack: 'From sending a frame to a viewer to its acknowledgement',
  rtt: 'From a ping of the stream to its pong',
  draw: "The cabinet's median of decoding and drawing a frame, per period",
  input: "The cabinet's median from an input to the first frame that shows it, per period",
}
