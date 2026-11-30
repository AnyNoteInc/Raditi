/** A full-screen triangle strip; the fragment shaders read `gl_FragCoord`. */
export const QUAD_VERTEX = `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`
