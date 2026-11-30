import { num, pct, rgba } from '../../css-values.ts'
import { DRIFT_BLOBS, driftAlpha } from '../../poster.ts'
import { stageChildStyle, type MotionRenderer, type RendererEnv } from '../renderer.ts'

/**
 * «Пятна»: four `div`s with a radial gradient, moved by `transform` only, so the compositor does the
 * work and the main thread does nothing (plan 109, §B.5). The keyframes live in
 * CabinetBackdropLayer under `@media (prefers-reduced-motion: no-preference)`; this module only
 * builds the blobs, sets their numbers as custom properties and plays or pauses them.
 */
export const DRIFT_BLOB_ATTRIBUTE = 'data-backdrop-blob'

function paint(root: HTMLElement, blobs: HTMLElement[], env: RendererEnv): void {
  // The stage is opaque like the canvases: it covers the poster underneath, so the poster's blobs
  // do not stay behind and double the moving ones once the stage fades in.
  root.style.backgroundColor = env.colours[0]
  const scale = Math.min(2, Math.max(0.5, env.scale))
  const speed = Math.min(1, Math.max(0.2, env.speed))
  const alpha = driftAlpha(env.intensity)
  DRIFT_BLOBS.forEach((blob, index) => {
    const element = blobs[index]
    if (!element) return
    const width = blob.w * scale
    const height = blob.h * scale
    const colour = env.colours[blob.colour]
    element.style.left = pct(blob.x - width / 2)
    element.style.top = pct(blob.y - height / 2)
    element.style.width = pct(width)
    element.style.height = pct(height)
    element.style.backgroundImage = `radial-gradient(closest-side, ${rgba(colour, alpha)} 0%, ${rgba(colour, 0)} 100%)`
    // translate() percentages are of the blob itself; the travel is given in percent of the layer.
    element.style.setProperty('--backdrop-drift-x', pct((blob.dx / width) * 100))
    element.style.setProperty('--backdrop-drift-y', pct((blob.dy / height) * 100))
    element.style.setProperty('--backdrop-drift-period', `${num(blob.period / speed)}s`)
  })
}

export function createRenderer(env: RendererEnv): MotionRenderer | null {
  const doc = env.document
  const root = doc.createElement('div')
  stageChildStyle(root)
  root.dataset.backdropRenderer = 'css'
  root.style.overflow = 'hidden'
  const blobs = DRIFT_BLOBS.map(() => {
    const element = doc.createElement('div')
    element.setAttribute(DRIFT_BLOB_ATTRIBUTE, '')
    element.style.position = 'absolute'
    element.style.willChange = 'transform'
    element.style.animationPlayState = 'paused'
    root.append(element)
    return element
  })
  paint(root, blobs, env)

  return {
    kind: 'css',
    fps: 0,
    element: root,
    canvas: null,
    resize() {},
    draw() {},
    update(next) {
      paint(root, blobs, next)
    },
    setPlaying(playing) {
      for (const element of blobs) element.style.animationPlayState = playing ? 'running' : 'paused'
    },
    restore() {
      return true
    },
    dispose() {
      root.remove()
    },
  }
}
