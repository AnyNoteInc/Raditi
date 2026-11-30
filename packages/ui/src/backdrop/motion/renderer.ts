// The contract between MotionEngine and a renderer module. Renderers are loaded with a dynamic
// `import()`, so a cabinet with the default backdrop never downloads them (plan 109, §B.5).

export type MotionPreset = 'drift' | 'aurora' | 'waves' | 'snow'

export type Rgb = readonly [number, number, number]

export type RendererFrame = {
  /** Field time in seconds, already multiplied by speed; continuous, never wraps. */
  time: number
  /** Three sRGB colours, 0–1, eased towards the target by the engine. */
  colours: readonly [Rgb, Rgb, Rgb]
  intensity: number
  scale: number
  /** Cursor position 0–1 (y up) and displacement amount 0–0.1; amount 0 means no cursor. */
  cursor: { x: number; y: number; amount: number }
}

export type RendererEnv = {
  document: Document
  devicePixelRatio: number
  /** Hex colours of the preset, already checked; the CSS renderer paints them directly. */
  colours: readonly [string, string, string]
  speed: number
  intensity: number
  scale: number
}

export type MotionRenderer = {
  /** `css` animates on the compositor and needs no frame loop. */
  readonly kind: 'webgl' | 'canvas2d' | 'css'
  /** The frame-rate cap of the loop (0 for `css`). */
  readonly fps: number
  /** The element the engine appends to its stage. */
  readonly element: HTMLElement
  /** The canvas whose context may be lost, if any. */
  readonly canvas: HTMLCanvasElement | null
  /** CSS size of the layer and the governor's resolution factor (1, then 0.7). */
  resize(width: number, height: number, governorScale: number): void
  draw(frame: RendererFrame): void
  /** `css` renderers start and stop their animations here. */
  setPlaying(playing: boolean): void
  /** CSS renderers take new parameters without a frame loop. */
  update?(env: RendererEnv): void
  /** Re-creates GPU resources after `webglcontextrestored`; `false` when that fails. */
  restore(): boolean
  /** Frees everything; with `lose`, also drops the WebGL context (WEBGL_lose_context). */
  dispose(options: { lose: boolean }): void
}

export type RendererModule = {
  /** `null` when the technique is not available here (no WebGL2, software rendering, no 2D). */
  createRenderer(env: RendererEnv): MotionRenderer | null
}

/**
 * Shaders see time folded into 0…TIME_WRAP: large times lose float precision in their hash. The fold
 * runs back and forth (a triangle wave) rather than jumping to 0, because a jump would swap the
 * whole field in one frame, a flash (WCAG 2.3.1, plan 109 И5). The field only turns its direction.
 */
export const TIME_WRAP = 600

export function fieldTime(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0
  const phase = time % (2 * TIME_WRAP)
  return phase <= TIME_WRAP ? phase : 2 * TIME_WRAP - phase
}

export const WEBGL_PIXEL_CAP = 1_000_000
export const WEBGL_RENDER_SCALE = 0.5
export const CANVAS_DPR_CAP = 1.5
const CANVAS_PIXEL_CAP = 3_000_000

/**
 * The back-buffer size of a renderer: WebGL draws at 0.5 × CSS px whatever the DPR, at most 1 MP;
 * Canvas2D uses the DPR up to 1.5. Both follow the governor's factor.
 */
export function backbufferSize(
  kind: 'webgl' | 'canvas2d',
  width: number,
  height: number,
  devicePixelRatio: number,
  governorScale: number,
): { width: number; height: number; ratio: number } {
  const safe = (value: number, fallback: number) =>
    Number.isFinite(value) && value > 0 ? value : fallback
  const cssWidth = safe(width, 1)
  const cssHeight = safe(height, 1)
  const governor = Math.min(1, safe(governorScale, 1))
  let ratio =
    kind === 'webgl'
      ? WEBGL_RENDER_SCALE * governor
      : Math.min(safe(devicePixelRatio, 1), CANVAS_DPR_CAP) * governor
  const cap = kind === 'webgl' ? WEBGL_PIXEL_CAP : CANVAS_PIXEL_CAP
  const pixels = cssWidth * ratio * cssHeight * ratio
  if (pixels > cap) ratio *= Math.sqrt(cap / pixels)
  return {
    width: Math.max(1, Math.floor(cssWidth * ratio)),
    height: Math.max(1, Math.floor(cssHeight * ratio)),
    ratio,
  }
}

/** Fills the stage, never takes a pointer, hidden from assistive technology. */
export function stageChildStyle(element: HTMLElement): void {
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute('role', 'presentation')
  element.style.position = 'absolute'
  element.style.inset = '0'
  element.style.width = '100%'
  element.style.height = '100%'
  element.style.pointerEvents = 'none'
  element.style.display = 'block'
}
