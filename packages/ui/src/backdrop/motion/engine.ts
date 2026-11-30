import { clamp, hexToUnit, isHex } from '../css-values.ts'
import { FrameGovernor, GOVERNOR_REDUCED_FPS, GOVERNOR_SCALE_STEP } from './governor.ts'
import {
  MEDIA,
  isPauseReason,
  watchEnvironment,
  type EnvironmentReason,
  type PauseReason,
} from './pause-reasons.ts'
import {
  type MotionPreset,
  type MotionRenderer,
  type RendererEnv,
  type RendererModule,
  type Rgb,
} from './renderer.ts'

// The state machine of a motion backdrop (plan 109, §B.5):
//
// mount ─► [poster] ──(no pause reasons, after load + idle)──► [starting] ──ok──► [running]
//              │                          │ compile / context failure      │ a reason added
//              │                          ▼                                ▼
//              │                   [static-fallback] ◄── governor ×3  [paused{reasons}]
//              │                                                          │ no reasons left → [running]
// webglcontextlost → preventDefault(), stop → [lost] ─restored (≤ 1 per 60 s)─► [starting]
//                                               └─ second loss within 5 min ─► [static-fallback]
// dispose → cancelAnimationFrame, listeners off, WEBGL_lose_context.loseContext(), buffers freed

export type MotionEngineState =
  /** The CSS poster only; `reasons` keep motion from starting (empty while waiting for idle). */
  | { kind: 'poster'; reasons: PauseReason[] }
  | { kind: 'starting' }
  | { kind: 'running' }
  | { kind: 'paused'; reasons: PauseReason[] }
  | { kind: 'static-fallback'; cause: 'unsupported' | 'error' | 'context-lost' | 'governor' }
  | { kind: 'lost' }

export type MotionParams = {
  preset: MotionPreset
  /** 2–3 `#rrggbb`; invalid lists are ignored and the previous colours stay. */
  colours: readonly string[]
  speed: number
  intensity: number
  scale: number
  /** Aurora only, and only with a fine pointer and without reduced motion. */
  cursor: boolean
  /** `motion.interface = reduced` on the account. */
  reducedInterface: boolean
  /** The viewer turned motion on for this touch device (Оф12). */
  touchAllowed: boolean
}

export type MotionEngineOptions = {
  params: MotionParams
  onState?: (state: MotionEngineState) => void
  /** The governor stopped motion on this device: the caller stores `economy: 'auto'`. */
  onEconomy?: () => void
  /** Loads a renderer module; the default is a dynamic `import()` per preset. */
  loadRenderer?: (preset: MotionPreset) => Promise<RendererModule>
  /** The window to live in (tests); defaults to the global one. */
  window?: Window
  /** A monotonic clock in ms; defaults to `performance.now()`. */
  now?: () => number
}

export const IDLE_TIMEOUT_MS = 3000
export const IDLE_FALLBACK_MS = 1500
export const MAX_FRAME_DELTA_MS = 100
export const COLOUR_EASING = 0.05
export const CURSOR_EASING = 0.07
export const CURSOR_AMOUNT = 0.1
export const RESTORE_INTERVAL_MS = 60_000
export const SECOND_LOSS_WINDOW_MS = 5 * 60_000
export const FADE_IN_MS = 400

function defaultLoader(preset: MotionPreset): Promise<RendererModule> {
  switch (preset) {
    case 'drift':
      return import('./renderers/css-drift.ts')
    case 'aurora':
      return import('./renderers/aurora.ts')
    case 'waves':
      return import('./renderers/waves.ts')
    case 'snow':
      return import('./renderers/snow.ts')
  }
}

const PRESETS: readonly MotionPreset[] = ['drift', 'aurora', 'waves', 'snow']

function cleanParams(next: MotionParams, previous: MotionParams | null): MotionParams {
  const colours =
    next.colours.length >= 2 && next.colours.length <= 3 && next.colours.every(isHex)
      ? [...next.colours]
      : (previous?.colours ?? ['#000000', '#000000'])
  const number = (value: number, min: number, max: number, fallback: number) =>
    Number.isFinite(value) ? clamp(value, min, max) : fallback
  return {
    preset: PRESETS.includes(next.preset) ? next.preset : (previous?.preset ?? 'drift'),
    colours,
    speed: number(next.speed, 0.2, 1, 0.5),
    intensity: number(next.intensity, 0.2, 1, 0.6),
    scale: number(next.scale, 0.5, 2, 1),
    cursor: next.cursor === true,
    reducedInterface: next.reducedInterface === true,
    touchAllowed: next.touchAllowed === true,
  }
}

function unitColours(colours: readonly string[]): [Rgb, Rgb, Rgb] {
  const first = colours[0] ?? '#000000'
  const second = colours[1] ?? first
  const third = colours[2] ?? second
  return [hexToUnit(first), hexToUnit(second), hexToUnit(third)]
}

function hexColours(colours: readonly string[]): [string, string, string] {
  const first = colours[0] ?? '#000000'
  const second = colours[1] ?? first
  return [first, second, colours[2] ?? second]
}

function sameState(a: MotionEngineState, b: MotionEngineState): boolean {
  if (a.kind !== b.kind) return false
  if (
    (a.kind === 'poster' || a.kind === 'paused') &&
    (b.kind === 'poster' || b.kind === 'paused')
  ) {
    return a.reasons.join() === b.reasons.join()
  }
  if (a.kind === 'static-fallback' && b.kind === 'static-fallback') return a.cause === b.cause
  return true
}

/** Drives one motion backdrop; no React. */
export class MotionEngine {
  #params: MotionParams
  readonly #win: Window
  readonly #now: () => number
  readonly #load: (preset: MotionPreset) => Promise<RendererModule>
  readonly #onState?: (state: MotionEngineState) => void
  readonly #onEconomy?: () => void

  #state: MotionEngineState = { kind: 'poster', reasons: [] }
  readonly #external = new Set<PauseReason>()
  readonly #environment = new Set<EnvironmentReason>()
  #host: HTMLElement | null = null
  #stage: HTMLDivElement | null = null
  #renderer: MotionRenderer | null = null
  #ready = false
  #announced = false
  #disposed = false
  #token = 0
  #frame: number | null = null
  #lastDraw: number | null = null
  #time = 0
  #current: [Rgb, Rgb, Rgb]
  #target: [Rgb, Rgb, Rgb]
  #pointer = { x: 0.5, y: 0.5, targetX: 0.5, targetY: 0.5 }
  #sizeDirty = false
  #governor = new FrameGovernor()
  #governorScale = 1
  #fpsLimit: number | null = null
  #losses: number[] = []
  #lastRestore: number | null = null
  #restoreTimer: number | null = null
  #idle: { cancel(): void } | null = null
  #environmentWatch: ReturnType<typeof watchEnvironment> | null = null
  #cleanups: Array<() => void> = []
  #canvasCleanup: (() => void) | null = null
  #pointerCleanup: (() => void) | null = null

  constructor(options: MotionEngineOptions) {
    this.#params = cleanParams(options.params, null)
    this.#win = options.window ?? window
    this.#now = options.now ?? (() => this.#win.performance.now())
    this.#load = options.loadRenderer ?? defaultLoader
    this.#onState = options.onState
    this.#onEconomy = options.onEconomy
    this.#target = unitColours(this.#params.colours)
    this.#current = this.#target
  }

  get state(): MotionEngineState {
    return this.#state
  }

  /** Every active pause reason, the environment's and the caller's. */
  get reasons(): PauseReason[] {
    const all = new Set<PauseReason>([...this.#environment, ...this.#external])
    return [...all].sort()
  }

  /** The number of animation frames currently requested (0 or 1). */
  get pendingFrames(): number {
    return this.#frame === null ? 0 : 1
  }

  attach(host: HTMLElement): void {
    if (this.#disposed || this.#host) return
    this.#host = host
    const doc = this.#win.document
    const stage = doc.createElement('div')
    stage.dataset.backdropStage = ''
    stage.setAttribute('aria-hidden', 'true')
    stage.setAttribute('role', 'presentation')
    stage.style.position = 'absolute'
    stage.style.inset = '0'
    stage.style.pointerEvents = 'none'
    stage.style.opacity = '0'
    stage.style.overflow = 'hidden'
    host.append(stage)
    this.#stage = stage

    this.#environmentWatch = watchEnvironment(this.#win, this.#environmentOptions(), (reason, on) =>
      this.#setEnvironment(reason, on),
    )

    const Resize = (this.#win as Window & typeof globalThis).ResizeObserver
    if (typeof Resize === 'function') {
      const observer = new Resize(() => this.#onResize())
      observer.observe(host)
      this.#cleanups.push(() => observer.disconnect())
    }
    this.#watchLongFrames()

    // Start only after `load` and an idle moment: the backdrop never competes with LCP or INP.
    if (doc.readyState === 'complete') this.#afterLoad()
    else {
      const onLoad = () => this.#afterLoad()
      this.#win.addEventListener('load', onLoad, { once: true })
      this.#cleanups.push(() => this.#win.removeEventListener('load', onLoad))
    }
    // The first report, even when nothing changed since the constructor.
    if (!this.#announced) {
      this.#announced = true
      this.#state = this.#posterState()
      this.#onState?.(this.#state)
    }
    this.#syncPointer()
  }

  setParams(next: Partial<MotionParams>): void {
    if (this.#disposed) return
    const previous = this.#params
    this.#params = cleanParams({ ...previous, ...next }, previous)
    this.#target = unitColours(this.#params.colours)
    if (
      previous.reducedInterface !== this.#params.reducedInterface ||
      previous.touchAllowed !== this.#params.touchAllowed
    ) {
      this.#environmentWatch?.update(this.#environmentOptions())
    }
    this.#syncPointer()
    if (previous.preset !== this.#params.preset) {
      this.#teardownRenderer()
      if (this.#state.kind !== 'static-fallback' || this.#state.cause !== 'governor') {
        this.#emit(this.#posterState())
        this.#evaluate()
      }
      return
    }
    this.#renderer?.update?.(this.#rendererEnv())
    if (this.#state.kind === 'paused') this.#drawStill()
  }

  addPause(reason: PauseReason): void {
    if (this.#disposed || !isPauseReason(reason) || this.#external.has(reason)) return
    this.#external.add(reason)
    this.#evaluate()
  }

  removePause(reason: PauseReason): void {
    if (this.#disposed || !this.#external.delete(reason)) return
    this.#evaluate()
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#token += 1
    this.#cancelFrame()
    this.#idle?.cancel()
    this.#idle = null
    if (this.#restoreTimer !== null) this.#win.clearTimeout(this.#restoreTimer)
    this.#restoreTimer = null
    this.#environmentWatch?.dispose()
    this.#environmentWatch = null
    for (const cleanup of this.#cleanups.splice(0)) cleanup()
    this.#pointerCleanup?.()
    this.#pointerCleanup = null
    this.#teardownRenderer()
    this.#stage?.remove()
    this.#stage = null
    this.#host = null
  }

  // ── state ────────────────────────────────────────────────────────────────────────────────

  #emit(state: MotionEngineState): void {
    if (sameState(this.#state, state)) {
      this.#state = state
      return
    }
    this.#state = state
    this.#announced = true
    if (!this.#disposed) this.#onState?.(state)
  }

  #posterState(): MotionEngineState {
    return { kind: 'poster', reasons: this.reasons }
  }

  #evaluate(): void {
    if (this.#disposed || !this.#host) return
    const reasons = this.reasons
    switch (this.#state.kind) {
      case 'poster':
        if (this.#ready && reasons.length === 0) this.#start()
        else this.#emit(this.#posterState())
        return
      case 'running':
        if (reasons.length > 0) this.#pause()
        return
      case 'paused':
        if (reasons.length === 0) this.#resume()
        else this.#emit({ kind: 'paused', reasons })
        return
      default:
        return
    }
  }

  #setEnvironment(reason: EnvironmentReason, on: boolean): void {
    const had = this.#environment.has(reason)
    if (had === on) return
    if (on) this.#environment.add(reason)
    else this.#environment.delete(reason)
    if (reason === 'reduced-motion') this.#syncPointer()
    this.#evaluate()
  }

  #environmentOptions() {
    return {
      reducedInterface: this.#params.reducedInterface,
      touchAllowed: this.#params.touchAllowed,
    }
  }

  #afterLoad(): void {
    if (this.#disposed) return
    const onIdle = () => {
      this.#idle = null
      this.#ready = true
      this.#evaluate()
    }
    const win = this.#win as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(onIdle, { timeout: IDLE_TIMEOUT_MS })
      this.#idle = { cancel: () => win.cancelIdleCallback?.(id) }
    } else {
      // Safari has no requestIdleCallback.
      const id = win.setTimeout(onIdle, IDLE_FALLBACK_MS)
      this.#idle = { cancel: () => win.clearTimeout(id) }
    }
  }

  // ── renderer life ───────────────────────────────────────────────────────────────────────

  #rendererEnv(): RendererEnv {
    return {
      document: this.#win.document,
      devicePixelRatio: this.#win.devicePixelRatio || 1,
      colours: hexColours(this.#params.colours),
      speed: this.#params.speed,
      intensity: this.#params.intensity,
      scale: this.#params.scale,
    }
  }

  #start(): void {
    const token = ++this.#token
    const preset = this.#params.preset
    this.#emit({ kind: 'starting' })
    let loading: Promise<RendererModule>
    try {
      loading = this.#load(preset)
    } catch {
      this.#fallback('error')
      return
    }
    loading.then(
      (module) => {
        if (token !== this.#token || this.#disposed) return
        let renderer: MotionRenderer | null
        try {
          renderer = module.createRenderer(this.#rendererEnv())
        } catch {
          renderer = null
        }
        if (!renderer) {
          this.#fallback('unsupported')
          return
        }
        this.#renderer = renderer
        this.#stage?.append(renderer.element)
        this.#watchCanvas(renderer)
        this.#begin()
      },
      () => {
        if (token === this.#token && !this.#disposed) this.#fallback('error')
      },
    )
  }

  /** The renderer is ready (first start or restored context): first frame, fade in, go. */
  #begin(): void {
    const renderer = this.#renderer
    if (!renderer) return
    this.#current = this.#target
    this.#measure()
    try {
      renderer.draw(this.#frameInput())
    } catch {
      this.#fallback('error')
      return
    }
    this.#fadeIn()
    this.#lastDraw = null
    this.#governor.reset()
    if (this.reasons.length === 0) this.#resume()
    else {
      renderer.setPlaying(false)
      this.#emit({ kind: 'paused', reasons: this.reasons })
    }
  }

  #fadeIn(): void {
    const stage = this.#stage
    if (!stage) return
    const reduced =
      typeof this.#win.matchMedia === 'function' &&
      this.#win.matchMedia(MEDIA.reducedMotion).matches
    stage.style.transition = reduced ? 'none' : `opacity ${FADE_IN_MS}ms ease`
    stage.style.opacity = '1'
  }

  #teardownRenderer(): void {
    this.#token += 1
    this.#cancelFrame()
    this.#canvasCleanup?.()
    this.#canvasCleanup = null
    const renderer = this.#renderer
    this.#renderer = null
    if (renderer) {
      try {
        renderer.dispose({ lose: true })
      } catch {
        // Freeing must never throw out of the engine.
      }
    }
    if (this.#stage) {
      this.#stage.style.transition = 'none'
      this.#stage.style.opacity = '0'
    }
  }

  #fallback(cause: Extract<MotionEngineState, { kind: 'static-fallback' }>['cause']): void {
    this.#teardownRenderer()
    if (this.#restoreTimer !== null) this.#win.clearTimeout(this.#restoreTimer)
    this.#restoreTimer = null
    this.#emit({ kind: 'static-fallback', cause })
  }

  // ── loop ─────────────────────────────────────────────────────────────────────────────────

  #fps(): number {
    const cap = this.#renderer?.fps ?? 0
    return this.#fpsLimit === null ? cap : Math.min(cap, this.#fpsLimit)
  }

  #resume(): void {
    const renderer = this.#renderer
    if (!renderer) return
    this.#lastDraw = null
    this.#governor.reset()
    renderer.setPlaying(true)
    if (renderer.kind !== 'css') this.#requestFrame()
    this.#emit({ kind: 'running' })
  }

  #pause(): void {
    this.#cancelFrame()
    this.#lastDraw = null
    this.#governor.reset()
    this.#renderer?.setPlaying(false)
    this.#emit({ kind: 'paused', reasons: this.reasons })
  }

  #requestFrame(): void {
    if (this.#frame !== null || this.#disposed) return
    this.#frame = this.#win.requestAnimationFrame((now) => this.#tick(now))
  }

  #cancelFrame(): void {
    if (this.#frame !== null) this.#win.cancelAnimationFrame(this.#frame)
    this.#frame = null
  }

  #tick(now: number): void {
    this.#frame = null
    const renderer = this.#renderer
    if (this.#state.kind !== 'running' || !renderer || this.#disposed) return
    const fps = this.#fps()
    const target = 1000 / fps
    const last = this.#lastDraw
    if (last === null || now - last >= target - 1) {
      const interval = last === null ? null : now - last
      const dt = interval === null ? 0 : Math.min(Math.max(interval, 0), MAX_FRAME_DELTA_MS)
      // Continuous: a wrap would jump the field in one frame; WebGL folds it (`fieldTime`).
      this.#time += (dt / 1000) * this.#params.speed
      this.#lastDraw = now
      if (interval !== null) {
        const step = this.#governor.record(interval, target)
        if (step && this.#governorStep(step)) return
      }
      if (this.#sizeDirty) this.#measure()
      this.#ease()
      try {
        renderer.draw(this.#frameInput())
      } catch {
        // A throwing draw would end the loop silently while the state still says running.
        this.#fallback('error')
        return
      }
    }
    this.#requestFrame()
  }

  /** Returns true when the loop must stop (the still frame took over). */
  #governorStep(step: 'scale' | 'fps' | 'static'): boolean {
    if (step === 'scale') {
      this.#governorScale *= GOVERNOR_SCALE_STEP
      this.#sizeDirty = true
      return false
    }
    if (step === 'fps') {
      this.#fpsLimit = GOVERNOR_REDUCED_FPS
      return false
    }
    this.#fallback('governor')
    this.#onEconomy?.()
    return true
  }

  #ease(): void {
    const ease = (from: Rgb, to: Rgb): Rgb => [
      from[0] + (to[0] - from[0]) * COLOUR_EASING,
      from[1] + (to[1] - from[1]) * COLOUR_EASING,
      from[2] + (to[2] - from[2]) * COLOUR_EASING,
    ]
    this.#current = [
      ease(this.#current[0], this.#target[0]),
      ease(this.#current[1], this.#target[1]),
      ease(this.#current[2], this.#target[2]),
    ]
    const pointer = this.#pointer
    pointer.x += (pointer.targetX - pointer.x) * CURSOR_EASING
    pointer.y += (pointer.targetY - pointer.y) * CURSOR_EASING
  }

  #frameInput() {
    return {
      time: this.#time,
      colours: this.#current,
      intensity: this.#params.intensity,
      scale: this.#params.scale,
      cursor: {
        x: this.#pointer.x,
        y: this.#pointer.y,
        amount: this.#pointerCleanup ? CURSOR_AMOUNT : 0,
      },
    }
  }

  /** One frame without the loop: paused renderers repaint after a resize or new colours. */
  #drawStill(): void {
    const renderer = this.#renderer
    if (!renderer || renderer.kind === 'css' || this.#environment.has('hidden')) return
    this.#current = this.#target
    try {
      renderer.draw(this.#frameInput())
    } catch {
      this.#fallback('error')
    }
  }

  // ── size ─────────────────────────────────────────────────────────────────────────────────

  #measure(): void {
    this.#sizeDirty = false
    const host = this.#host
    const renderer = this.#renderer
    if (!host || !renderer) return
    const rect = host.getBoundingClientRect()
    const width = rect.width || host.clientWidth || this.#win.innerWidth || 1
    const height = rect.height || host.clientHeight || this.#win.innerHeight || 1
    renderer.resize(width, height, this.#governorScale)
  }

  #onResize(): void {
    if (this.#state.kind === 'running') {
      this.#sizeDirty = true
      return
    }
    if (this.#state.kind === 'paused') {
      this.#measure()
      this.#drawStill()
    }
  }

  // ── context loss ─────────────────────────────────────────────────────────────────────────

  #watchCanvas(renderer: MotionRenderer): void {
    const canvas = renderer.canvas
    if (!canvas) return
    const onLost = (event: Event) => {
      event.preventDefault()
      this.#onContextLost()
    }
    const onRestored = () => this.#onContextRestored()
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    this.#canvasCleanup = () => {
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
    }
  }

  #onContextLost(): void {
    const now = this.#now()
    this.#losses = this.#losses.filter((time) => now - time < SECOND_LOSS_WINDOW_MS)
    this.#losses.push(now)
    if (this.#losses.length >= 2) {
      this.#fallback('context-lost')
      return
    }
    this.#cancelFrame()
    this.#lastDraw = null
    // The lost canvas shows nothing useful: the poster underneath shows until the restore fades in.
    if (this.#stage) {
      this.#stage.style.transition = 'none'
      this.#stage.style.opacity = '0'
    }
    this.#emit({ kind: 'lost' })
  }

  #onContextRestored(): void {
    if (this.#state.kind !== 'lost' || this.#restoreTimer !== null) return
    const now = this.#now()
    const wait =
      this.#lastRestore === null ? 0 : Math.max(0, this.#lastRestore + RESTORE_INTERVAL_MS - now)
    if (wait === 0) this.#restore()
    else {
      this.#restoreTimer = this.#win.setTimeout(() => {
        this.#restoreTimer = null
        this.#restore()
      }, wait)
    }
  }

  #restore(): void {
    const renderer = this.#renderer
    if (this.#disposed || this.#state.kind !== 'lost' || !renderer) return
    this.#lastRestore = this.#now()
    this.#emit({ kind: 'starting' })
    let ok: boolean
    try {
      ok = renderer.restore()
    } catch {
      ok = false
    }
    if (!ok) {
      this.#fallback('error')
      return
    }
    this.#begin()
  }

  // ── cursor and long frames ───────────────────────────────────────────────────────────────

  #syncPointer(): void {
    const wanted =
      !this.#disposed &&
      this.#host !== null &&
      this.#params.preset === 'aurora' &&
      this.#params.cursor &&
      !this.#environment.has('reduced-motion') &&
      typeof this.#win.matchMedia === 'function' &&
      this.#win.matchMedia(MEDIA.finePointer).matches
    if (wanted && !this.#pointerCleanup) {
      const onMove = (event: PointerEvent) => {
        this.#pointer.targetX = clamp(event.clientX / Math.max(this.#win.innerWidth, 1), 0, 1)
        this.#pointer.targetY = clamp(1 - event.clientY / Math.max(this.#win.innerHeight, 1), 0, 1)
      }
      this.#win.addEventListener('pointermove', onMove, { passive: true })
      this.#pointerCleanup = () => this.#win.removeEventListener('pointermove', onMove)
    } else if (!wanted && this.#pointerCleanup) {
      this.#pointerCleanup()
      this.#pointerCleanup = null
    }
  }

  #watchLongFrames(): void {
    const Observer = (this.#win as Window & { PerformanceObserver?: typeof PerformanceObserver })
      .PerformanceObserver
    if (!Observer?.supportedEntryTypes?.includes('long-animation-frame')) return
    const observer = new Observer((list) => {
      if (this.#state.kind !== 'running' || !this.#renderer || this.#renderer.kind === 'css') return
      const target = 1000 / this.#fps()
      for (const entry of list.getEntries()) {
        const step = this.#governor.record(entry.duration, target)
        if (step && this.#governorStep(step)) return
      }
    })
    try {
      observer.observe({ type: 'long-animation-frame', buffered: false })
      this.#cleanups.push(() => observer.disconnect())
    } catch {
      // Not every engine accepts the type even when it lists it.
    }
  }
}
