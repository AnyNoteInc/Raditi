// «Волны»: four soft sine bands stacked from the bottom, edges by `smoothstep` (plan 109, §B.5).
// The output is clamped to the box of the three colours; every uniform is clamped again here.

export const WAVES_UNIFORMS = [
  'u_res',
  'u_time',
  'u_scale',
  'u_intensity',
  'u_c1',
  'u_c2',
  'u_c3',
] as const

export const WAVES_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform float u_scale;
uniform float u_intensity;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;

void main() {
  vec2 res = max(u_res, vec2(1.0));
  float scale = clamp(u_scale, 0.5, 2.0);
  float k = clamp(u_intensity, 0.2, 1.0);
  float t = clamp(u_time, 0.0, 600.0);
  vec3 c1 = clamp(u_c1, 0.0, 1.0);
  vec3 c2 = clamp(u_c2, 0.0, 1.0);
  vec3 c3 = clamp(u_c3, 0.0, 1.0);

  vec2 uv = gl_FragCoord.xy / res;
  float x = uv.x * (res.x / res.y) / scale;
  vec3 col = c1;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float level = 0.62 - fi * 0.14;
    float wave = level + 0.05 * k * sin(x * (2.4 + fi * 0.7) + t * (0.5 + fi * 0.13) + fi * 1.7);
    float band = 1.0 - smoothstep(wave - 0.015, wave + 0.035, uv.y);
    vec3 tone = mix(c2, c3, fi / 3.0);
    col = mix(col, tone, band * (0.16 + 0.06 * fi) * k);
  }

  vec3 lo = min(min(c1, c2), c3);
  vec3 hi = max(max(c1, c2), c3);
  outColor = vec4(clamp(col, lo, hi), 1.0);
}`
