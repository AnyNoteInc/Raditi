/**
 * Always-Live Full-Viewport WebGL2 / GLSL Intent Field with Shockwave Pulse & Scene Moods
 * Fires a radial energy ripple across the background whenever the user switches scenes or GenUI prompts.
 */

const MOOD_PRESETS = {
  scene0:  { c1: [0.07, 0.04, 0.028], c2: [1.0, 0.42, 0.14], c3: [1.0, 0.77, 0.28], speed: 0.32 },
  morning: { c1: [0.075, 0.042, 0.03], c2: [1.0, 0.46, 0.15], c3: [1.0, 0.8, 0.32], speed: 0.28 },
  grocery: { c1: [0.06, 0.055, 0.035], c2: [0.92, 0.52, 0.16], c3: [0.35, 0.78, 0.52], speed: 0.24 },
  seller:  { c1: [0.09, 0.038, 0.028], c2: [1.0, 0.34, 0.12], c3: [1.0, 0.72, 0.2], speed: 0.38 },
  home:    { c1: [0.065, 0.046, 0.038], c2: [0.94, 0.56, 0.24], c3: [1.0, 0.85, 0.48], speed: 0.22 },
  travel:  { c1: [0.068, 0.048, 0.044], c2: [0.98, 0.48, 0.2], c3: [1.0, 0.82, 0.38], speed: 0.34 },
  shield:  { c1: [0.055, 0.055, 0.038], c2: [0.18, 0.62, 0.38], c3: [1.0, 0.77, 0.28], speed: 0.26 },
  scene2:  { c1: [0.078, 0.044, 0.034], c2: [0.95, 0.52, 0.18], c3: [1.0, 0.82, 0.36], speed: 0.3 },
  scene3:  { c1: [0.07, 0.042, 0.032], c2: [0.88, 0.44, 0.16], c3: [0.98, 0.76, 0.28], speed: 0.24 },
  scene4:  { c1: [0.12, 0.045, 0.022], c2: [1.0, 0.42, 0.14], c3: [1.0, 0.8, 0.28], speed: 0.35 },
};

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_pulse;
uniform float u_scene;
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
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  vec2 aspect = vec2(u_res.x / max(u_res.y, 1.0), 1.0);
  vec2 p = (uv - 0.5) * aspect * 2.05;

  // Dynamic shockwave ripple on scene / GenUI switch
  float rCenter = length(p);
  float waveRadius = (1.0 - u_pulse) * 2.4;
  float shock = exp(-abs(rCenter - waveRadius) * 7.5) * u_pulse * 0.45;
  p += normalize(p + 0.0001) * shock * 0.25;

  // Interactive cursor fluid attraction
  vec2 m = (u_mouse - 0.5) * aspect * 2.05;
  float dist = length(p - m);
  p += normalize(p - m + 0.0001) * exp(-dist * 1.8) * sin(u_time * 1.8 - dist * 4.5) * 0.16;

  float t = u_time + u_scene * 0.55;
  vec2 q = vec2(fbm(p + t * 0.16), fbm(p + vec2(5.2, 1.3) - t * 0.13));
  vec2 r = vec2(fbm(p + 3.1 * q + vec2(1.7, 9.2) + t * 0.18), fbm(p + 3.1 * q + vec2(8.3, 2.8) - t * 0.14));
  float f = fbm(p + 2.5 * r);

  float ribbon = smoothstep(0.3, 0.82, f);
  float glow = pow(clamp(f * 1.14, 0.0, 1.0), 2.9);
  float mouseHalo = exp(-dist * 2.2) * 0.34;
  float filament = pow(max(0.0, sin((p.x + q.x * 2.6) * 5.2 + t * 1.4)), 14.0) * 0.14;

  vec3 col = mix(u_c1, u_c2 * 0.56, ribbon * 0.7);
  col = mix(col, u_c3 * 0.74, glow * 0.52);
  col += u_c2 * mouseHalo * 0.58;
  col += u_c3 * (filament + shock * 0.85);

  float grain = (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * 0.028;
  col += grain;

  outColor = vec4(col, 1.0);
}`;

function initWebGLField() {
  const canvas = document.getElementById('intentFieldCanvas');
  if (!canvas) return;

  const coordEl = document.getElementById('cursorCoord');
  const state = {
    mx: 0.62, my: 0.44, tx: 0.62, ty: 0.44,
    time: 0,
    pulse: 0,
    scene: 0,
    targetScene: 0,
    speed: MOOD_PRESETS.scene0.speed,
    cur: { c1: [...MOOD_PRESETS.scene0.c1], c2: [...MOOD_PRESETS.scene0.c2], c3: [...MOOD_PRESETS.scene0.c3] },
    target: { c1: [...MOOD_PRESETS.scene0.c1], c2: [...MOOD_PRESETS.scene0.c2], c3: [...MOOD_PRESETS.scene0.c3] },
    reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };

  window.raditiField = {
    setMood(key) {
      const preset = MOOD_PRESETS[key] || MOOD_PRESETS.scene0;
      state.target.c1 = [...preset.c1];
      state.target.c2 = [...preset.c2];
      state.target.c3 = [...preset.c3];
      state.speed = preset.speed;
      if (!state.reduced) state.pulse = 1.0;
    },
    setScene(idx) {
      state.targetScene = idx;
      if (!state.reduced) state.pulse = 1.0;
      const sceneMoods = ['scene0', 'morning', 'scene2', 'scene3', 'scene4'];
      this.setMood(sceneMoods[idx] || 'scene0');
    },
    triggerPulse() {
      if (!state.reduced) state.pulse = 1.0;
    },
    setReduced(flag) {
      state.reduced = flag;
    },
  };

  window.addEventListener('pointermove', (e) => {
    state.tx = e.clientX / Math.max(window.innerWidth, 1);
    state.ty = 1 - e.clientY / Math.max(window.innerHeight, 1);
    if (coordEl) {
      const x = String(Math.round(state.tx * 100)).padStart(3, '0');
      const y = String(Math.round((1 - state.ty) * 100)).padStart(3, '0');
      coordEl.textContent = `X:${x} Y:${y}`;
    }
  }, { passive: true });

  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) {
    initCanvas2DFallback(canvas, state);
    return;
  }

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) { initCanvas2DFallback(canvas, state); return; }

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { initCanvas2DFallback(canvas, state); return; }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const posLoc = gl.getAttribLocation(prog, 'a_pos');
  const uRes = gl.getUniformLocation(prog, 'u_res');
  const uTime = gl.getUniformLocation(prog, 'u_time');
  const uMouse = gl.getUniformLocation(prog, 'u_mouse');
  const uPulse = gl.getUniformLocation(prog, 'u_pulse');
  const uScene = gl.getUniformLocation(prog, 'u_scene');
  const uC1 = gl.getUniformLocation(prog, 'u_c1');
  const uC2 = gl.getUniformLocation(prog, 'u_c2');
  const uC3 = gl.getUniformLocation(prog, 'u_c3');

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    resize();

    state.mx += (state.tx - state.mx) * 0.07;
    state.my += (state.ty - state.my) * 0.07;
    state.scene += (state.targetScene - state.scene) * 0.06;
    state.pulse = Math.max(0, state.pulse - dt * 1.35);
    if (!state.reduced) state.time += dt * state.speed;

    for (const k of ['c1', 'c2', 'c3']) {
      for (let i = 0; i < 3; i++) state.cur[k][i] += (state.target[k][i] - state.cur[k][i]) * 0.05;
    }

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, state.time);
    gl.uniform2f(uMouse, state.mx, state.my);
    gl.uniform1f(uPulse, state.pulse);
    gl.uniform1f(uScene, state.scene);
    gl.uniform3fv(uC1, state.cur.c1);
    gl.uniform3fv(uC2, state.cur.c2);
    gl.uniform3fv(uC3, state.cur.c3);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function initCanvas2DFallback(canvas, state) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
  resize();
  window.addEventListener('resize', resize, { passive: true });
  function draw() {
    if (!state.reduced) state.time += 0.014;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#120A07';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w * (0.5 + Math.sin(state.time) * 0.14), h * 0.42, 30, w * 0.5, h * 0.5, w * 0.62);
    g.addColorStop(0, 'rgba(255, 197, 71, 0.32)');
    g.addColorStop(0.5, 'rgba(255, 107, 36, 0.16)');
    g.addColorStop(1, 'rgba(18, 10, 7, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

initWebGLField();
