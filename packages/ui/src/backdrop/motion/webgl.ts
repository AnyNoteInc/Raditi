import {
  backbufferSize,
  fieldTime,
  stageChildStyle,
  type MotionRenderer,
  type RendererEnv,
  type RendererFrame,
} from './renderer.ts'
import { QUAD_VERTEX } from './shaders/quad.glsl.ts'

/** Exactly plan 109 §B.5: a software renderer fails here, and the backdrop stays a still frame. */
export const WEBGL_CONTEXT_OPTIONS = {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: false,
  powerPreference: 'low-power',
  failIfMajorPerformanceCaveat: true,
} as const satisfies WebGLContextAttributes

export const WEBGL_FPS = 30

type Program = {
  program: WebGLProgram
  shaders: WebGLShader[]
  buffer: WebGLBuffer
  vao: WebGLVertexArrayObject | null
  uniforms: Map<string, WebGLUniformLocation | null>
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function build(
  gl: WebGL2RenderingContext,
  fragment: string,
  uniformNames: readonly string[],
): Program | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, QUAD_VERTEX)
  const frag = compile(gl, gl.FRAGMENT_SHADER, fragment)
  const program = gl.createProgram()
  const buffer = gl.createBuffer()
  const free = () => {
    if (vertex) gl.deleteShader(vertex)
    if (frag) gl.deleteShader(frag)
    if (program) gl.deleteProgram(program)
    if (buffer) gl.deleteBuffer(buffer)
  }
  if (!vertex || !frag || !program || !buffer) {
    free()
    return null
  }
  gl.attachShader(program, vertex)
  gl.attachShader(program, frag)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    free()
    return null
  }
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const position = gl.getAttribLocation(program, 'a_pos')
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)
  const uniforms = new Map(uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]))
  return { program, shaders: [vertex, frag], buffer, vao, uniforms }
}

export type QuadUniforms = {
  float(name: string, value: number): void
  vec2(name: string, x: number, y: number): void
  vec3(name: string, value: readonly [number, number, number]): void
}

/** A WebGL2 renderer that draws one full-screen fragment shader. */
export function createQuadRenderer(
  env: RendererEnv,
  shader: {
    fragment: string
    uniforms: readonly string[]
    setUniforms(
      set: QuadUniforms,
      frame: RendererFrame,
      size: { width: number; height: number },
    ): void
  },
): MotionRenderer | null {
  const canvas = env.document.createElement('canvas')
  let gl: WebGL2RenderingContext | null
  try {
    gl = canvas.getContext('webgl2', WEBGL_CONTEXT_OPTIONS) as WebGL2RenderingContext | null
  } catch {
    gl = null
  }
  if (!gl) return null
  const context = gl
  let program = build(context, shader.fragment, shader.uniforms)
  if (!program) {
    // Free the context at once: browsers cap live WebGL contexts per page.
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  stageChildStyle(canvas)
  canvas.dataset.backdropRenderer = 'webgl'

  const size = { width: 1, height: 1 }
  const set: QuadUniforms = {
    float(name, value) {
      const location = program?.uniforms.get(name)
      if (location) context.uniform1f(location, Number.isFinite(value) ? value : 0)
    },
    vec2(name, x, y) {
      const location = program?.uniforms.get(name)
      if (location) context.uniform2f(location, x, y)
    },
    vec3(name, value) {
      const location = program?.uniforms.get(name)
      if (location) context.uniform3f(location, value[0], value[1], value[2])
    },
  }
  const free = (current: Program) => {
    context.deleteVertexArray(current.vao)
    context.deleteBuffer(current.buffer)
    for (const item of current.shaders) context.deleteShader(item)
    context.deleteProgram(current.program)
  }

  return {
    kind: 'webgl',
    fps: WEBGL_FPS,
    element: canvas,
    canvas,
    resize(width, height, governorScale) {
      const next = backbufferSize('webgl', width, height, env.devicePixelRatio, governorScale)
      size.width = next.width
      size.height = next.height
      if (canvas.width !== next.width) canvas.width = next.width
      if (canvas.height !== next.height) canvas.height = next.height
      context.viewport(0, 0, next.width, next.height)
    },
    draw(frame) {
      if (!program || context.isContextLost()) return
      context.useProgram(program.program)
      context.bindVertexArray(program.vao)
      shader.setUniforms(set, frame, size)
      context.drawArrays(context.TRIANGLE_STRIP, 0, 4)
      context.bindVertexArray(null)
    },
    setPlaying() {},
    restore() {
      // Objects of the lost context are gone with it; build them again on the restored one.
      program = build(context, shader.fragment, shader.uniforms)
      if (program) context.viewport(0, 0, size.width, size.height)
      return program !== null
    },
    dispose({ lose }) {
      if (program && !context.isContextLost()) free(program)
      program = null
      if (lose) context.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.width = 1
      canvas.height = 1
      canvas.remove()
    },
  }
}

/** Shared uniforms of the field shaders. */
export function fieldUniforms(
  set: QuadUniforms,
  frame: RendererFrame,
  size: { width: number; height: number },
): void {
  set.vec2('u_res', size.width, size.height)
  set.float('u_time', fieldTime(frame.time))
  set.float('u_scale', Math.min(2, Math.max(0.5, frame.scale)))
  set.float('u_intensity', Math.min(1, Math.max(0.2, frame.intensity)))
  set.vec3('u_c1', frame.colours[0])
  set.vec3('u_c2', frame.colours[1])
  set.vec3('u_c3', frame.colours[2])
}
