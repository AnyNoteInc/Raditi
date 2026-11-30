import type { RendererEnv, MotionRenderer } from '../renderer.ts'
import { WAVES_FRAGMENT, WAVES_UNIFORMS } from '../shaders/waves.glsl.ts'
import { createQuadRenderer, fieldUniforms } from '../webgl.ts'

/** «Волны»: WebGL2 sine bands at 0.5 × CSS px, 30 fps. */
export function createRenderer(env: RendererEnv): MotionRenderer | null {
  return createQuadRenderer(env, {
    fragment: WAVES_FRAGMENT,
    uniforms: WAVES_UNIFORMS,
    setUniforms: fieldUniforms,
  })
}
