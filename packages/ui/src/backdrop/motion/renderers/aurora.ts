import type { RendererEnv, MotionRenderer } from '../renderer.ts'
import { AURORA_FRAGMENT, AURORA_UNIFORMS } from '../shaders/aurora.glsl.ts'
import { createQuadRenderer, fieldUniforms } from '../webgl.ts'

/** «Сияние»: WebGL2 FBM field at 0.5 × CSS px, 30 fps. */
export function createRenderer(env: RendererEnv): MotionRenderer | null {
  return createQuadRenderer(env, {
    fragment: AURORA_FRAGMENT,
    uniforms: AURORA_UNIFORMS,
    setUniforms(set, frame, size) {
      fieldUniforms(set, frame, size)
      set.vec2(
        'u_mouse',
        Math.min(1, Math.max(0, frame.cursor.x)),
        Math.min(1, Math.max(0, frame.cursor.y)),
      )
      set.float('u_cursor', Math.min(0.1, Math.max(0, frame.cursor.amount)))
    },
  })
}
