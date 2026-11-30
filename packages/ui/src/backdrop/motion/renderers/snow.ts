import {
  backbufferSize,
  stageChildStyle,
  type MotionRenderer,
  type RendererEnv,
  type Rgb,
} from '../renderer.ts'

/** «Снегопад»: Canvas2D, at most 120 flakes up to 5 px across, DPR ≤ 1.5, 24 fps (§B.5). */
export const SNOW_FPS = 24
export const SNOW_MAX_FLAKES = 120
export const SNOW_MAX_RADIUS = 2.5

type Flake = {
  x: number
  y: number
  r: number
  fall: number
  sway: number
  phase: number
  alpha: number
}

/** mulberry32: the same sky on every visit, and tests that do not depend on chance. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function snowFlakes(intensity: number): Flake[] {
  const k = Math.min(1, Math.max(0.2, Number.isFinite(intensity) ? intensity : 0.6))
  const count = Math.min(SNOW_MAX_FLAKES, Math.round(40 + 80 * k))
  const next = random(0x736e6f77)
  return Array.from({ length: count }, () => ({
    x: next(),
    y: next(),
    r: 1 + next() * (SNOW_MAX_RADIUS - 1),
    fall: 0.04 + next() * 0.05,
    sway: 0.004 + next() * 0.01,
    phase: next() * Math.PI * 2,
    alpha: 0.55 + next() * 0.35,
  }))
}

function css(colour: Rgb, alpha = 1): string {
  const [r, g, b] = colour.map((channel) =>
    Math.round(Math.min(1, Math.max(0, Number.isFinite(channel) ? channel : 0)) * 255),
  )
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha)).toFixed(3)})`
}

export function createRenderer(env: RendererEnv): MotionRenderer | null {
  const canvas = env.document.createElement('canvas')
  let context: CanvasRenderingContext2D | null
  try {
    context = canvas.getContext('2d', { alpha: false })
  } catch {
    context = null
  }
  if (!context) return null
  const ctx = context
  stageChildStyle(canvas)
  canvas.dataset.backdropRenderer = 'canvas2d'

  let flakes = snowFlakes(env.intensity)
  let intensity = env.intensity
  const view = { width: 1, height: 1, ratio: 1 }

  return {
    kind: 'canvas2d',
    fps: SNOW_FPS,
    element: canvas,
    canvas: null,
    resize(width, height, governorScale) {
      const next = backbufferSize('canvas2d', width, height, env.devicePixelRatio, governorScale)
      view.width = Math.max(1, width)
      view.height = Math.max(1, height)
      view.ratio = next.ratio
      if (canvas.width !== next.width) canvas.width = next.width
      if (canvas.height !== next.height) canvas.height = next.height
    },
    draw(frame) {
      if (frame.intensity !== intensity) {
        intensity = frame.intensity
        flakes = snowFlakes(intensity)
      }
      const { width, height, ratio } = view
      const k = Math.min(1, Math.max(0.2, frame.intensity))
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.fillStyle = css(frame.colours[0])
      ctx.fillRect(0, 0, width, height)
      const glow = ctx.createLinearGradient(0, 0, 0, height)
      glow.addColorStop(0, css(frame.colours[1], 0))
      glow.addColorStop(1, css(frame.colours[1], 0.25 * k))
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, width, height)
      const scale = Math.min(2, Math.max(0.5, frame.scale))
      for (const flake of flakes) {
        const y = (((flake.y + frame.time * flake.fall) % 1) + 1) % 1
        const x = flake.x + Math.sin(frame.time * 0.8 + flake.phase) * flake.sway
        ctx.fillStyle = css(frame.colours[2], flake.alpha)
        ctx.beginPath()
        ctx.arc(
          x * width,
          y * height,
          Math.min(SNOW_MAX_RADIUS, flake.r * Math.min(1, scale)),
          0,
          Math.PI * 2,
        )
        ctx.fill()
      }
    },
    setPlaying() {},
    restore() {
      return true
    },
    dispose() {
      canvas.width = 1
      canvas.height = 1
      canvas.remove()
    },
  }
}
