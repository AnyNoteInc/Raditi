// «Сияние»: a light FBM with domain warping, derived from
// docs/research/2026-11-generative-ui-2030-2045/showcase/webgl-field.js and slimmed for a backdrop
// (plan 109, §B.5): 4 octaves instead of 5, 3 `fbm` calls instead of 5, no `u_pulse` shockwave,
// no filament, no per-frame grain. The output is clamped to the box of the three colours, so the
// brightness range is exactly the colours' own. Every uniform is clamped again here.

export const AURORA_UNIFORMS = [
  'u_res',
  'u_time',
  'u_mouse',
  'u_cursor',
  'u_scale',
  'u_intensity',
  'u_c1',
  'u_c2',
  'u_c3',
] as const

export const AURORA_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_cursor;
uniform float u_scale;
uniform float u_intensity;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 res = max(u_res, vec2(1.0));
  float scale = clamp(u_scale, 0.5, 2.0);
  float k = clamp(u_intensity, 0.2, 1.0);
  float amount = clamp(u_cursor, 0.0, 0.1);
  float t = clamp(u_time, 0.0, 600.0);
  vec3 c1 = clamp(u_c1, 0.0, 1.0);
  vec3 c2 = clamp(u_c2, 0.0, 1.0);
  vec3 c3 = clamp(u_c3, 0.0, 1.0);

  vec2 uv = gl_FragCoord.xy / res;
  vec2 aspect = vec2(res.x / res.y, 1.0);
  vec2 p = (uv - 0.5) * aspect * (2.05 / scale);

  // A still dent around the cursor, at most 0.1 of the field (WCAG 2.3.3); 0 when off.
  vec2 m = (clamp(u_mouse, 0.0, 1.0) - 0.5) * aspect * (2.05 / scale);
  float dist = length(p - m);
  p += normalize(p - m + 0.0001) * exp(-dist * 1.8) * amount;

  float q = fbm(p + t * 0.16);
  float r = fbm(p + 3.1 * vec2(q, 1.0 - q) + vec2(1.7, 9.2) + t * 0.18);
  float f = fbm(p + 2.5 * vec2(r, q) - t * 0.05);

  float ribbon = smoothstep(0.3, 0.82, f);
  float glow = pow(clamp(f * 1.14, 0.0, 1.0), 2.9);

  vec3 col = mix(c1, c2, ribbon * 0.7 * k);
  col = mix(col, c3, glow * 0.52 * k);

  vec3 lo = min(min(c1, c2), c3);
  vec3 hi = max(max(c1, c2), c3);
  outColor = vec4(clamp(col, lo, hi), 1.0);
}`
