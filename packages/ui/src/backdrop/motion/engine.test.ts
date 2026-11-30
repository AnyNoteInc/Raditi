import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MotionEngine, type MotionEngineState, type MotionParams } from './engine.ts'
import { TIME_WRAP, fieldTime, type MotionRenderer, type RendererModule } from './renderer.ts'
import { createRenderer as createAurora } from './renderers/aurora.ts'
import { createRenderer as createDrift } from './renderers/css-drift.ts'
import { WEBGL_CONTEXT_OPTIONS } from './webgl.ts'

// ── a controllable page ──────────────────────────────────────────────────────────────────────

class FakeMediaList extends EventTarget {
  matches = false
  readonly media: string
  constructor(media: string) {
    super()
    this.media = media
  }
  set(matches: boolean) {
    this.matches = matches
    this.dispatchEvent(new Event('change'))
  }
}

let lists: Map<string, FakeMediaList>
let frames: Map<number, FrameRequestCallback>
let frameId: number
let clock: number
let idle: Array<{ callback: () => void; options?: { timeout: number } }>
let resizeCallbacks: Array<() => void>

function media(query: string): FakeMediaList {
  let list = lists.get(query)
  if (!list) {
    list = new FakeMediaList(query)
    lists.set(query, list)
  }
  return list
}

/** Advances the clock and runs the frames that were requested. */
function step(ms: number) {
  clock += ms
  const callbacks = [...frames.values()]
  frames.clear()
  for (const callback of callbacks) callback(clock)
}

function steps(count: number, ms: number) {
  for (let index = 0; index < count; index += 1) step(ms)
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    value: hidden ? 'hidden' : 'visible',
    configurable: true,
  })
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function flush() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

function fakeRenderer(kind: MotionRenderer['kind'] = 'webgl') {
  const canvas = document.createElement('canvas')
  return {
    kind,
    fps: kind === 'css' ? 0 : 30,
    element: canvas,
    canvas: kind === 'webgl' ? canvas : null,
    resize: vi.fn(),
    draw: vi.fn(),
    setPlaying: vi.fn(),
    restore: vi.fn(() => true),
    dispose: vi.fn(),
  } satisfies MotionRenderer
}

const params: MotionParams = {
  preset: 'aurora',
  colours: ['#241710', '#ff6b24', '#ffc547'],
  speed: 0.5,
  intensity: 0.6,
  scale: 1,
  cursor: false,
  reducedInterface: false,
  touchAllowed: false,
}

let host: HTMLDivElement
let states: MotionEngineState[]
let renderer: ReturnType<typeof fakeRenderer>
let loadRenderer: ReturnType<typeof vi.fn<(preset: string) => Promise<RendererModule>>>
let engine: MotionEngine | null

function make(options: { params?: Partial<MotionParams>; onEconomy?: () => void } = {}) {
  engine = new MotionEngine({
    params: { ...params, ...options.params },
    loadRenderer,
    onState: (state) => states.push(state),
    onEconomy: options.onEconomy,
    now: () => clock,
  })
  return engine
}

async function running(options: Parameters<typeof make>[0] = {}) {
  const motion = make(options)
  motion.attach(host)
  idle.shift()?.callback()
  await flush()
  return motion
}

beforeEach(() => {
  lists = new Map()
  frames = new Map()
  frameId = 0
  clock = 1000
  idle = []
  resizeCallbacks = []
  states = []
  engine = null
  renderer = fakeRenderer()
  loadRenderer = vi.fn(async () => ({ createRenderer: () => renderer }))
  host = document.createElement('div')
  document.body.append(host)
  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })
  setHidden(false)
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => media(query)),
  )
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++frameId, callback)
      return frameId
    }),
  )
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => frames.delete(id)),
  )
  vi.stubGlobal(
    'requestIdleCallback',
    vi.fn((callback: () => void, options?: { timeout: number }) => {
      idle.push({ callback, options })
      return idle.length
    }),
  )
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback)
      }
      observe() {}
      disconnect() {
        resizeCallbacks = []
      }
    },
  )
})

afterEach(() => {
  engine?.dispose()
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (document as { hidden?: boolean }).hidden
  delete (document as { visibilityState?: string }).visibilityState
  delete (document as { readyState?: string }).readyState
})

// ── tests ─────────────────────────────────────────────────────────────────────────────────────

describe('MotionEngine start', () => {
  it('shows the poster until the page is idle, then starts the renderer', async () => {
    const motion = make()
    motion.attach(host)
    expect(motion.state).toEqual({ kind: 'poster', reasons: [] })
    expect(loadRenderer).not.toHaveBeenCalled()
    expect(idle).toHaveLength(1)
    expect(idle[0]?.options).toEqual({ timeout: 3000 })

    idle[0]?.callback()
    expect(motion.state).toEqual({ kind: 'starting' })
    await flush()
    expect(loadRenderer).toHaveBeenCalledWith('aurora')
    expect(motion.state).toEqual({ kind: 'running' })
    expect(renderer.draw).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-backdrop-stage]')?.contains(renderer.element)).toBe(true)
    expect(states.map((state) => state.kind)).toEqual(['poster', 'starting', 'running'])
    expect(motion.pendingFrames).toBe(1)
  })

  it('waits for load before asking for idle time', async () => {
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true })
    const motion = make()
    motion.attach(host)
    expect(idle).toHaveLength(0)
    window.dispatchEvent(new Event('load'))
    expect(idle).toHaveLength(1)
  })

  it('falls back to setTimeout(1500) where requestIdleCallback is missing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('requestIdleCallback', undefined)
    const motion = make()
    motion.attach(host)
    vi.advanceTimersByTime(1499)
    expect(motion.state.kind).toBe('poster')
    vi.advanceTimersByTime(1)
    expect(motion.state.kind).toBe('starting')
    await flush()
    expect(motion.state.kind).toBe('running')
  })

  it('never loads a renderer while a reason holds it, and starts when the reason clears', async () => {
    media('(prefers-reduced-motion: reduce)').matches = true
    const motion = make()
    motion.attach(host)
    idle.shift()?.callback()
    await flush()
    expect(motion.state).toEqual({ kind: 'poster', reasons: ['reduced-motion'] })
    expect(loadRenderer).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)

    media('(prefers-reduced-motion: reduce)').set(false)
    await flush()
    expect(motion.state.kind).toBe('running')
  })

  it('treats motion.interface = reduced like the system setting', async () => {
    const motion = await running({ params: { reducedInterface: true } })
    expect(motion.state).toEqual({ kind: 'poster', reasons: ['reduced-motion'] })
    motion.setParams({ reducedInterface: false })
    await flush()
    expect(motion.state.kind).toBe('running')
  })

  it('holds still below md, on a touch-only device unless allowed, and with save-data', async () => {
    media('(max-width: 899.95px)').matches = true
    media('(pointer: coarse)').matches = true
    Object.defineProperty(navigator, 'connection', {
      value: Object.assign(new EventTarget(), { saveData: true }),
      configurable: true,
    })
    try {
      const motion = await running()
      expect(motion.state).toEqual({
        kind: 'poster',
        reasons: ['narrow', 'save-data', 'touch-default'],
      })
      motion.setParams({ touchAllowed: true })
      expect(motion.reasons).toEqual(['narrow', 'save-data'])
      media('(any-pointer: fine)').set(true)
      motion.setParams({ touchAllowed: false })
      expect(motion.reasons).toEqual(['narrow', 'save-data'])
    } finally {
      delete (navigator as { connection?: unknown }).connection
    }
  })

  it('falls back to the still frame when the renderer is not available', async () => {
    loadRenderer.mockResolvedValue({ createRenderer: () => null })
    const motion = await running()
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'unsupported' })
    expect(frames.size).toBe(0)
  })

  it('falls back when the renderer module fails to load', async () => {
    loadRenderer.mockRejectedValue(new Error('chunk'))
    const motion = await running()
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'error' })
  })
})

describe('MotionEngine loop', () => {
  it('caps the frame rate and clamps dt to 100 ms', async () => {
    await running()
    renderer.draw.mockClear()
    step(16)
    expect(renderer.draw).toHaveBeenCalledTimes(1) // the first frame after start sets the clock
    step(16)
    expect(renderer.draw).toHaveBeenCalledTimes(1) // 16 ms < 1000/30 − 1
    step(17)
    expect(renderer.draw).toHaveBeenCalledTimes(2)
    const before = renderer.draw.mock.lastCall?.[0].time ?? 0
    step(5000)
    const after = renderer.draw.mock.lastCall?.[0].time ?? 0
    expect(after - before).toBeCloseTo(0.1 * 0.5)
  })

  it('never jumps the field: time runs on, the shaders fold it back and forth', async () => {
    await running({ params: { speed: 1 } })
    steps(18_000, 34) // 612 s at speed 1
    const time = renderer.draw.mock.lastCall?.[0].time ?? 0
    expect(time).toBeGreaterThan(TIME_WRAP)
    // A wrap to 0 would swap the whole field in one frame (a flash, И5); the fold is continuous.
    for (let t = 0; t < 3 * TIME_WRAP; t += 0.05) {
      expect(Math.abs(fieldTime(t + 0.05) - fieldTime(t))).toBeLessThanOrEqual(0.0500001)
      expect(fieldTime(t)).toBeGreaterThanOrEqual(0)
      expect(fieldTime(t)).toBeLessThanOrEqual(TIME_WRAP)
    }
    expect(fieldTime(Number.NaN)).toBe(0)
  })

  it('falls back to the still frame when a draw throws', async () => {
    const motion = await running()
    renderer.draw.mockImplementation(() => {
      throw new Error('draw failed')
    })
    step(40)
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'error' })
    expect(frames.size).toBe(0)
  })

  it('eases colours towards new values by 0.05 per frame', async () => {
    const motion = await running()
    step(40)
    motion.setParams({ colours: ['#000000', '#000000', '#000000'] })
    step(40)
    const first = renderer.draw.mock.lastCall?.[0].colours[1][0] ?? 0
    expect(first).toBeCloseTo(1 * 0.95, 5)
    step(40)
    expect(renderer.draw.mock.lastCall?.[0].colours[1][0]).toBeCloseTo(0.95 * 0.95, 5)
  })

  it('ignores colours that are not #rrggbb', async () => {
    const motion = await running()
    motion.setParams({ colours: ['red', 'url(x)'] })
    step(40)
    step(40)
    expect(renderer.draw.mock.lastCall?.[0].colours[1][0]).toBeCloseTo(1, 5)
  })

  it('stops requesting frames in a hidden tab and resumes when visible', async () => {
    const motion = await running()
    expect(frames.size).toBe(1)
    setHidden(true)
    expect(motion.state).toEqual({ kind: 'paused', reasons: ['hidden'] })
    expect(frames.size).toBe(0)
    expect(motion.pendingFrames).toBe(0)
    const requested = vi.mocked(requestAnimationFrame).mock.calls.length
    steps(20, 40)
    expect(vi.mocked(requestAnimationFrame).mock.calls).toHaveLength(requested)
    setHidden(false)
    expect(motion.state.kind).toBe('running')
    expect(frames.size).toBe(1)
  })

  it('pauses live on reduced motion and on the user button', async () => {
    const motion = await running()
    media('(prefers-reduced-motion: reduce)').set(true)
    expect(motion.state).toEqual({ kind: 'paused', reasons: ['reduced-motion'] })
    expect(frames.size).toBe(0)
    motion.addPause('user')
    expect(motion.state).toEqual({ kind: 'paused', reasons: ['reduced-motion', 'user'] })
    media('(prefers-reduced-motion: reduce)').set(false)
    expect(motion.state).toEqual({ kind: 'paused', reasons: ['user'] })
    motion.removePause('user')
    expect(motion.state.kind).toBe('running')
  })

  it('plays and pauses a CSS renderer without any animation frame', async () => {
    renderer = fakeRenderer('css')
    const motion = await running({ params: { preset: 'drift' } })
    expect(motion.state.kind).toBe('running')
    expect(renderer.setPlaying).toHaveBeenLastCalledWith(true)
    expect(frames.size).toBe(0)
    motion.addPause('user')
    expect(renderer.setPlaying).toHaveBeenLastCalledWith(false)
  })

  it('resizes on ResizeObserver within the next frame', async () => {
    await running()
    renderer.resize.mockClear()
    resizeCallbacks[0]?.()
    expect(renderer.resize).not.toHaveBeenCalled()
    step(40)
    expect(renderer.resize).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 1)
  })
})

describe('MotionEngine governor', () => {
  it('steps down three times, then shows the still frame and reports economy', async () => {
    const onEconomy = vi.fn()
    const motion = await running({ onEconomy })
    step(40)
    renderer.resize.mockClear()
    steps(60, 200)
    expect(renderer.resize).toHaveBeenLastCalledWith(expect.any(Number), expect.any(Number), 0.7)
    expect(motion.state.kind).toBe('running')
    steps(60, 200)
    expect(motion.state.kind).toBe('running')
    // At 20 fps a 34 ms frame no longer passes the cap: the frame rate really dropped.
    renderer.draw.mockClear()
    step(34)
    expect(renderer.draw).not.toHaveBeenCalled()
    steps(60, 200)
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'governor' })
    expect(onEconomy).toHaveBeenCalledTimes(1)
    expect(renderer.dispose).toHaveBeenCalledWith({ lose: true })
    expect(frames.size).toBe(0)
  })
})

describe('MotionEngine context loss', () => {
  function lose() {
    const event = new Event('webglcontextlost', { cancelable: true })
    renderer.element.dispatchEvent(event)
    return event
  }

  it('prevents the default, stops, and restores on the restored event', async () => {
    const motion = await running()
    const event = lose()
    expect(event.defaultPrevented).toBe(true)
    expect(motion.state).toEqual({ kind: 'lost' })
    expect(frames.size).toBe(0)
    const stage = host.querySelector<HTMLElement>('[data-backdrop-stage]')
    expect(stage?.style.opacity).toBe('0')
    renderer.element.dispatchEvent(new Event('webglcontextrestored'))
    expect(renderer.restore).toHaveBeenCalledTimes(1)
    expect(motion.state.kind).toBe('running')
    expect(states.map((state) => state.kind)).toEqual([
      'poster',
      'starting',
      'running',
      'lost',
      'starting',
      'running',
    ])
  })

  it('gives up on a second loss within five minutes', async () => {
    const motion = await running()
    lose()
    renderer.element.dispatchEvent(new Event('webglcontextrestored'))
    clock += 4 * 60_000
    lose()
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'context-lost' })
    expect(renderer.dispose).toHaveBeenCalledWith({ lose: true })
  })

  it('delays a restore that comes within a minute of the previous one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const motion = await running()
    lose()
    clock += 5 * 60_000 + 1 // the next loss is not a "second loss within 5 min"
    renderer.element.dispatchEvent(new Event('webglcontextrestored'))
    clock += 10
    // A fresh loss right after the restore: the earlier loss is more than 5 min old.
    lose()
    expect(motion.state.kind).toBe('lost')
    renderer.element.dispatchEvent(new Event('webglcontextrestored'))
    expect(renderer.restore).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000 - 10 - 1)
    expect(renderer.restore).toHaveBeenCalledTimes(1)
    clock += 60_000
    vi.advanceTimersByTime(1)
    expect(renderer.restore).toHaveBeenCalledTimes(2)
    expect(motion.state.kind).toBe('running')
  })

  it('falls back when the restore fails', async () => {
    const motion = await running()
    renderer.restore.mockReturnValue(false)
    lose()
    renderer.element.dispatchEvent(new Event('webglcontextrestored'))
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'error' })
  })
})

describe('MotionEngine dispose', () => {
  it('cancels the frame, removes every listener and frees the renderer', async () => {
    const removeDocument = vi.spyOn(document, 'removeEventListener')
    const motion = await running()
    const reduced = media('(prefers-reduced-motion: reduce)')
    const removeMedia = vi.spyOn(reduced, 'removeEventListener')
    const canvasRemove = vi.spyOn(renderer.element, 'removeEventListener')
    expect(frames.size).toBe(1)
    motion.dispose()
    engine = null
    expect(cancelAnimationFrame).toHaveBeenCalled()
    expect(frames.size).toBe(0)
    expect(removeDocument).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(removeMedia).toHaveBeenCalledWith('change', expect.any(Function))
    expect(canvasRemove).toHaveBeenCalledWith('webglcontextlost', expect.any(Function))
    expect(canvasRemove).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function))
    expect(renderer.dispose).toHaveBeenCalledWith({ lose: true })
    expect(resizeCallbacks).toHaveLength(0)
    expect(host.querySelector('[data-backdrop-stage]')).toBeNull()

    const count = states.length
    setHidden(true)
    reduced.set(true)
    motion.addPause('user')
    expect(states).toHaveLength(count)
  })

  it('drops a renderer that arrives after dispose', async () => {
    let resolve: (module: RendererModule) => void = () => {}
    loadRenderer.mockReturnValue(new Promise((done) => (resolve = done)))
    const motion = make()
    motion.attach(host)
    idle.shift()?.callback()
    motion.dispose()
    engine = null
    resolve({ createRenderer: () => renderer })
    await flush()
    expect(renderer.draw).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })

  it('cancels the pending idle callback', () => {
    const motion = make()
    motion.attach(host)
    motion.dispose()
    engine = null
    expect(cancelIdleCallback).toHaveBeenCalledWith(1)
  })
})

describe('MotionEngine with the WebGL2 aurora renderer', () => {
  function fakeGl() {
    const loseContext = vi.fn()
    const gl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      COMPILE_STATUS: 3,
      LINK_STATUS: 4,
      ARRAY_BUFFER: 5,
      STATIC_DRAW: 6,
      FLOAT: 7,
      TRIANGLE_STRIP: 8,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      deleteBuffer: vi.fn(),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      createVertexArray: vi.fn(() => ({})),
      bindVertexArray: vi.fn(),
      deleteVertexArray: vi.fn(),
      getAttribLocation: vi.fn(() => 0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getUniformLocation: vi.fn((_program: unknown, name: string) => ({ name })),
      uniform1f: vi.fn(),
      uniform2f: vi.fn(),
      uniform3f: vi.fn(),
      useProgram: vi.fn(),
      viewport: vi.fn(),
      drawArrays: vi.fn(),
      isContextLost: vi.fn(() => false),
      getExtension: vi.fn(() => ({ loseContext })),
    }
    return { gl, loseContext }
  }

  it('asks for the exact low-power context and loses it on dispose', async () => {
    const { gl, loseContext } = fakeGl()
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((() => gl) as unknown as HTMLCanvasElement['getContext'])
    loadRenderer.mockResolvedValue({ createRenderer: createAurora })
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      width: 2400,
      height: 1600,
    } as DOMRect)
    const motion = await running()
    expect(getContext).toHaveBeenCalledWith('webgl2', WEBGL_CONTEXT_OPTIONS)
    expect(WEBGL_CONTEXT_OPTIONS).toEqual({
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    })
    expect(motion.state.kind).toBe('running')
    // 0.5 × 2400 × 1600 = 0.96 MP: under the 1 MP cap.
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 1200, 800)
    expect(gl.drawArrays).toHaveBeenCalledWith(8, 0, 4)
    const cursor = gl.uniform1f.mock.calls.find(([location]) => location?.name === 'u_cursor')
    expect(cursor?.[1]).toBe(0)
    const canvas = host.querySelector('canvas')
    expect(canvas?.getAttribute('aria-hidden')).toBe('true')
    expect(canvas?.getAttribute('role')).toBe('presentation')

    motion.dispose()
    engine = null
    expect(loseContext).toHaveBeenCalledTimes(1)
    expect(gl.deleteProgram).toHaveBeenCalled()
    expect(gl.deleteBuffer).toHaveBeenCalled()
    expect(host.querySelector('canvas')).toBeNull()
  })

  it('keeps the still frame when the shader does not compile', async () => {
    const { gl } = fakeGl()
    gl.getShaderParameter.mockReturnValue(false)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => gl) as unknown as HTMLCanvasElement['getContext'],
    )
    loadRenderer.mockResolvedValue({ createRenderer: createAurora })
    const motion = await running()
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'unsupported' })
  })

  it('keeps the still frame without WebGL2 (software rendering refused)', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    loadRenderer.mockResolvedValue({ createRenderer: createAurora })
    const motion = await running()
    expect(motion.state).toEqual({ kind: 'static-fallback', cause: 'unsupported' })
  })

  it('follows a fine pointer only when the cursor is on, with at most 0.1', async () => {
    const { gl } = fakeGl()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => gl) as unknown as HTMLCanvasElement['getContext'],
    )
    media('(pointer: fine)').matches = true
    loadRenderer.mockResolvedValue({ createRenderer: createAurora })
    await running({ params: { cursor: true } })
    step(40)
    const cursor = gl.uniform1f.mock.calls.filter(([location]) => location?.name === 'u_cursor')
    expect(cursor.at(-1)?.[1]).toBeCloseTo(0.1)
  })
})

describe('CSS drift renderer', () => {
  it('paints an opaque stage that covers the poster, with the blobs where the poster has them', () => {
    const drift = createDrift({
      document,
      devicePixelRatio: 1,
      colours: ['#241710', '#ff6b24', '#ffc547'],
      speed: 0.5,
      intensity: 0.6,
      scale: 1,
    })
    expect(drift?.element.style.backgroundColor).toBe('rgb(36, 23, 16)')
    expect(drift?.element.querySelectorAll('[data-backdrop-blob]')).toHaveLength(4)
    drift?.update?.({
      document,
      devicePixelRatio: 1,
      colours: ['#000000', '#ff6b24', '#ffc547'],
      speed: 0.5,
      intensity: 0.6,
      scale: 1,
    })
    expect(drift?.element.style.backgroundColor).toBe('rgb(0, 0, 0)')
  })
})
