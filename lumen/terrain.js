/* Lumen Score — 소리 지형 (Sound Terrain)
 * 곡 전체를 앞쪽(+Z = 시간)으로 펼친 산맥. 카메라는 가운데 골짜기를 따라 지금 재생 위치로 날아간다.
 *  - 가로(X): 가운데 = 골짜기(저음이 잔물결), 양옆으로 갈수록 5도권 순서의 음 12개 — 산줄기마다 그 음의 화성 세기
 *  - 높이: 그 순간의 에너지 × 화성 세기 (절정 구간은 더 높게) — 곡을 미리 알기에 다가올 절정이 지평선에 높은 산으로 보인다
 *  - 등고선 = 높이, 가로선 = 박(마디선은 더 밝게), 빛나는 띠 = 지금, 멜로디 = 골짜기 위를 날아가는 빛의 리본(2D로 투영해 그림)
 *  - 배경 이미지는 지평선 너머 하늘(안개로 녹아들며 투명해짐). 색은 지금 팔레트(배경이 바뀌면 따라감)
 * 카메라·지형은 시간만으로 정해진다(결정적). WebGL2가 없으면 ok=false(그리는 쪽이 성운으로 대신).
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const SPEED = 3;    // 1초 = 3 단위 앞으로
  const XW = 13;      // 가로 폭 반쪽
  const HS = 3;       // 높이 배율
  const FOG_N = 20, FOG_F = 52;
  const PRE = 2;      // 곡 시작 앞에도 2초만큼 땅을 깐다(처음 화면이 잘리지 않게)

  function h2(x, y) {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  // 부드러운 값 노이즈(격자 사이를 보간) — 산의 결
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  // 4×4 행렬(열 우선)
  function perspective(fy, asp, n, f) {
    const t = 1 / Math.tan(fy / 2);
    return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0];
  }
  function lookAt(e, c, up) {
    let z = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
    let l = Math.hypot(...z); z = z.map((v) => v / l);
    let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
    l = Math.hypot(...x); x = x.map((v) => v / l);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const d = (a) => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1];
  }
  function mul(A, B) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += A[k * 4 + r] * B[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }

  const VS = `#version 300 es
precision highp float;
layout(location = 0) in float aH;
layout(location = 1) in vec3 aN;
layout(location = 2) in vec3 aC;   // 음(0~11) · 화성 세기 · 골짜기 바깥 정도
layout(location = 3) in vec2 aB;   // 박 위상 · 마디 위상
uniform mat4 uM;
uniform int uNC;
uniform float uDX, uDZ, uX0, uZ0;
uniform vec3 uEye;
out vec3 vN, vC; out vec2 vB; out float vH, vZ, vDist;
void main() {
  int i = gl_VertexID % uNC, r = gl_VertexID / uNC;
  vec3 p = vec3(uX0 + float(i) * uDX, aH, uZ0 + float(r) * uDZ);
  vN = aN; vC = aC; vB = aB; vH = aH; vZ = p.z; vDist = distance(p, uEye);
  gl_Position = uM * vec4(p, 1.0);
}`;
  const FS = `#version 300 es
precision highp float;
in vec3 vN, vC; in vec2 vB; in float vH, vZ, vDist;
uniform vec3 uShadow, uPrimary, uHigh;
uniform vec3 uPitch[12];
uniform float uNowZ, uFlash, uHS;
out vec4 o;
float lineAt(float c, float w) { float d = min(fract(c), 1.0 - fract(c)); return 1.0 - smoothstep(0.0, fwidth(c) * w, d); }
void main() {
  int pc = int(vC.x + 0.5);
  vec3 pcol = uPitch[pc];
  float hn = clamp(vH / uHS, 0.0, 1.0);
  vec3 base = mix(uShadow, uPrimary, 0.12 + 0.38 * hn);
  base = mix(base, pcol, 0.4 * vC.y * vC.z);
  vec3 L = normalize(vec3(-0.45, 0.65, -0.55)); // 카메라 쪽 왼편 위에서 오는 빛
  float dif = 0.22 + 0.9 * max(dot(normalize(vN), L), 0.0);
  vec3 col = base * dif * 0.75;
  float near = exp(-abs(vZ - uNowZ) * 0.06);
  float past = 1.0 - smoothstep(uNowZ - 0.2, uNowZ + 0.2, vZ);
  // 등고선: 지나온 곳은 또렷하게, 앞으로 올 곳은 은은하게
  float lc = lineAt(vH * 4.0, 1.3) * vC.z;
  col += mix(pcol, uHigh, 0.3) * lc * (0.3 + 0.6 * near + 0.3 * past) * (0.4 + 0.6 * hn);
  // 박·마디 가로선
  float lb = lineAt(vB.x, 1.2), lm = lineAt(vB.y, 1.6);
  col += uHigh * (0.1 * lb + 0.35 * lm) * (0.25 + 0.75 * near);
  // 지금
  col += mix(uHigh, uPrimary, 0.3) * exp(-abs(vZ - uNowZ) * 9.0) * 0.35;
  col *= 1.0 + uFlash;
  float a = smoothstep(0.6, 2.2, vDist) * (1.0 - smoothstep(${FOG_N.toFixed(1)}, ${FOG_F.toFixed(1)}, vDist));
  o = vec4(col * a, a);
}`;

  let support = null;
  function makeGL(cv) {
    return cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, preserveDrawingBuffer: true });
  }

  class Terrain {
    static supported() {
      if (support === null) {
        try { const gl = makeGL(document.createElement('canvas')); support = !!gl; gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
        catch (e) { support = false; }
      }
      return support;
    }
    constructor(lite) { this.lite = !!lite; this.ok = false; this.tried = false; this.A = null; this.flash = 0; this.dropI = 0; this.lastT = -1; }

    _init() {
      this.tried = true;
      this.cv = document.createElement('canvas');
      const gl = (this.gl = makeGL(this.cv));
      if (!gl) return false;
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = (this.prog = gl.createProgram());
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      this.u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace('[0]', ''); this.u[name] = gl.getUniformLocation(p, name); }
      return true;
    }

    // 분석 결과로 지형 격자를 한 번 만든다
    _build(A) {
      const gl = this.gl;
      this.A = A;
      const NC = (this.NC = this.lite ? 80 : 128), RPS = this.lite ? 4 : 6;
      const R = (this.R = Math.ceil((A.duration + PRE) * RPS) + 2);
      this.dz = SPEED / RPS;
      this.dx = (2 * XW) / (NC - 1);
      const H = new Float32Array(NC * R), C = new Float32Array(NC * R * 3), B = new Float32Array(NC * R * 2);
      const nP = A.pitch.length;
      const lb = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; };
      const bars = A.beats.filter((_, k) => A.downbeat[k]);
      const phase = (arr, t) => {
        if (!arr.length) return 0.5 + t * 1e-5; // 박이 없는 곡: 박·마디 가로선을 긋지 않는다
        const k = lb(arr, t);
        if (k <= 0) return (t - arr[0]) / Math.max(0.2, (arr[1] || arr[0] + 0.5) - arr[0]);
        if (k >= arr.length) return arr.length - 1 + (t - arr[arr.length - 1]) / 0.5;
        return k - 1 + (t - arr[k - 1]) / Math.max(1e-3, arr[k] - arr[k - 1]);
      };
      const secLevel = (t) => { for (const s of A.sections) if (t >= s.t0 && t < s.t1) return s.climax ? 1.35 : 0.8 + 0.4 * s.level; return 0.8; };
      for (let r = 0; r < R; r++) {
        const tt = r / RPS - PRE, pre = clamp(1 + tt / PRE, 0, 1); // 시작 전은 낮게
        const io = clamp(Math.round((tt - A.offO) * A.fpsO), 0, A.dyn.length - 1);
        const e = A.energy[io] * pre, bass = A.bass[io] * pre, lvl = secLevel(tt);
        const ip = clamp(Math.round((tt - A.offP) * A.fpsP), 0, nP - 1);
        const bp = phase(A.beats, tt), mp = phase(bars, tt);
        for (let i = 0; i < NC; i++) {
          const u = (i / (NC - 1)) * 2 - 1, side = Math.abs(u);
          const out = clamp((side - 0.03) / 0.08, 0, 1), valley = out * out * (3 - 2 * out);
          const bf = clamp(((side - 0.04) / 0.96) * 12, 0, 11.999), k = Math.floor(bf), pc = (k * 7) % 12;
          const ridge = Math.pow(Math.sin(Math.PI * (bf - k)), 0.8); // 산줄기마다 가운데가 봉우리
          let cv = 0;
          for (let d = -6; d <= 6; d += 3) cv += A.chroma[clamp(ip + d, 0, nP - 1) * 12 + pc];
          cv = clamp(cv / 5, 0, 1);
          const noise = vnoise(i / 5, r / 4) * 0.65 + vnoise(i / 1.7, r / 1.5) * 0.35;
          let h = valley * ((0.18 + 1.9 * e * lvl) * (0.12 + 0.88 * cv * cv) * (0.35 + 0.65 * ridge) * (0.6 + 0.6 * side) + noise * 0.4 * (0.4 + side))
            + (1 - valley) * bass * 0.12;
          const j = r * NC + i;
          H[j] = h * HS;
          C[j * 3] = pc; C[j * 3 + 1] = cv; C[j * 3 + 2] = valley;
          B[j * 2] = bp; B[j * 2 + 1] = mp;
        }
      }
      // 부드럽게(가로·세로 3칸)
      const S = new Float32Array(H.length);
      for (let r = 0; r < R; r++) for (let i = 0; i < NC; i++) {
        let s = 0, w = 0;
        for (let dr = -1; dr <= 1; dr++) for (let di = -1; di <= 1; di++) {
          const rr = r + dr, ii = i + di;
          if (rr < 0 || rr >= R || ii < 0 || ii >= NC) continue;
          const ww = dr || di ? 1 : 2; s += H[rr * NC + ii] * ww; w += ww;
        }
        S[r * NC + i] = s / w;
      }
      const N = new Float32Array(NC * R * 3);
      for (let r = 0; r < R; r++) for (let i = 0; i < NC; i++) {
        const hl = S[r * NC + Math.max(0, i - 1)], hr = S[r * NC + Math.min(NC - 1, i + 1)];
        const hb = S[Math.max(0, r - 1) * NC + i], hf = S[Math.min(R - 1, r + 1) * NC + i];
        const nx = (hl - hr) / (2 * this.dx), nz = (hb - hf) / (2 * this.dz), l = Math.hypot(nx, 1, nz), j = (r * NC + i) * 3;
        N[j] = nx / l; N[j + 1] = 1 / l; N[j + 2] = nz / l;
      }
      this.heights = S;
      const idx = new Uint32Array((R - 1) * (NC - 1) * 6);
      let q = 0;
      for (let r = 0; r < R - 1; r++) for (let i = 0; i < NC - 1; i++) {
        const a = r * NC + i, b = a + 1, c = a + NC, d = c + 1;
        idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
      }
      if (this.vao) { gl.deleteVertexArray(this.vao); for (const b of this.bufs) gl.deleteBuffer(b); }
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.bufs = [];
      const attr = (loc, data, size) => {
        const b = gl.createBuffer(); this.bufs.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(loc);
      };
      attr(0, S, 1); attr(1, N, 3); attr(2, C, 3); attr(3, B, 2);
      const ib = gl.createBuffer(); this.bufs.push(ib);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      this.RPS = RPS;
    }

    // 지형 위 높이(골짜기 가운데) — 카메라 높이에 쓴다
    _groundAt(t) {
      const r = clamp(Math.round((t + PRE) * this.RPS), 0, this.R - 1), c = this.NC >> 1;
      return this.heights[r * this.NC + c];
    }
    // 카메라: 시간만으로 정해진다
    camera(t, W, H, rise = 0) {
      const A = this.A, io = clamp(Math.round((t - A.offO) * A.fpsO), 0, A.dyn.length - 1);
      // 강약·절정 직전은 0.6초 평균으로(흔들림 없이)
      let d = 0, b = 0, n = 0;
      for (let k = -9; k <= 9; k += 3) { const j = clamp(io + k, 0, A.dyn.length - 1); d += A.dyn[j]; b += A.build[j]; n++; }
      d /= n; b = b / n + rise * 0.35;
      const z = t * SPEED, sway = Math.sin(t * 0.21) * 0.15 + Math.sin(t * 0.077) * 0.1;
      const camH = this._groundAt(t) + 0.85 + 0.35 * d + 1.3 * b; // 절정 직전엔 높이 올라 다가올 산을 본다
      const eye = [sway, camH, z - 2.6];
      // 지평선을 화면 아래쪽(세로 60%·가로 63%)에 두어 하늘(배경 그림·얼굴)을 비켜 간다. 절정 직전엔 앞의 산을 내려다본다
      const portrait = H > W * 1.2;
      const target = [-sway, camH + 16 * (portrait ? 0.14 : 0.12) - 1.2 * b, z + 13.4];
      const P = perspective((portrait ? 72 : 52) * Math.PI / 180, W / H, 0.1, 80);
      const V = lookAt(eye, target, [Math.sin(t * 0.13) * 0.04, 1, 0]);
      return { M: mul(P, V), eye };
    }
    project(M, W, H, x, y, z) {
      const cx = M[0] * x + M[4] * y + M[8] * z + M[12], cy = M[1] * x + M[5] * y + M[9] * z + M[13], cw = M[3] * x + M[7] * y + M[11] * z + M[15];
      if (cw < 0.2) return null;
      return [(cx / cw * 0.5 + 0.5) * W, (1 - (cy / cw * 0.5 + 0.5)) * H, cw];
    }

    reset() { this.lastT = -1; this.flash = 0; }

    // 지형을 그려 2D 화면(g, 기본 vis.ctx)에 얹는다
    draw(vis, t, dt, A, g) {
      if (!this.tried) {
        try { this.ok = this._init(); } catch (e) { console.warn('terrain', e); this.ok = false; }
      }
      if (!this.ok) return;
      if (this.A !== A) this._build(A);
      const gl = this.gl, W = vis.W, H = vis.H, P = vis.P, mo = vis.motion, D = mo.drops;
      const pw = vis.cv.width, ph = vis.cv.height;
      if (this.cv.width !== pw || this.cv.height !== ph) { this.cv.width = pw; this.cv.height = ph; }
      // 터지는 순간: 선이 번쩍
      if (this.lastT < 0 || t < this.lastT || t - this.lastT > 0.5) { this.dropI = 0; while (this.dropI < D.length && D[this.dropI].t <= t) this.dropI++; }
      while (this.dropI < D.length && D[this.dropI].t <= t) this.flash = Math.max(this.flash, (mo.bar ? 0.3 : 0.6) + 0.8 * D[this.dropI++].s);
      this.flash *= Math.pow(0.08, Math.max(0, dt));
      this.lastT = t;
      // 박·마디 모드: 카메라가 박에서 앞으로 훅 나아간다('지금' 띠와 음표는 제 시각 그대로 — 0.3초 넘게 앞서지 않게)
      const cam = (this.cam = this.camera(mo.at(t, 0.3), W, H, mo.bar ? 0.5 * mo.inhale(t) : 0));
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);
      const u = this.u, c3 = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];
      gl.uniformMatrix4fv(u.uM, false, cam.M);
      gl.uniform1i(u.uNC, this.NC);
      gl.uniform1f(u.uDX, this.dx); gl.uniform1f(u.uDZ, this.dz); gl.uniform1f(u.uX0, -XW); gl.uniform1f(u.uZ0, -PRE * SPEED);
      gl.uniform3fv(u.uEye, cam.eye);
      gl.uniform3fv(u.uShadow, c3(P.shadow)); gl.uniform3fv(u.uPrimary, c3(P.primary)); gl.uniform3fv(u.uHigh, c3(P.highlight));
      const pcs = new Float32Array(36);
      for (let k = 0; k < 12; k++) { const c = vis.synRot(P.pitchColors[k], vis.hueNow); pcs[k * 3] = c[0] / 255; pcs[k * 3 + 1] = c[1] / 255; pcs[k * 3 + 2] = c[2] / 255; }
      gl.uniform3fv(u.uPitch, pcs);
      gl.uniform1f(u.uNowZ, t * SPEED); gl.uniform1f(u.uFlash, this.flash); gl.uniform1f(u.uHS, HS);
      // 보이는 줄만: 카메라 조금 뒤 ~ 안개 끝
      const r0 = clamp(Math.floor((t + PRE - 1.2) * this.RPS), 0, this.R - 2), r1 = clamp(Math.ceil((t + PRE + FOG_F / SPEED) * this.RPS), r0 + 1, this.R - 1);
      const per = (this.NC - 1) * 6;
      gl.drawElements(gl.TRIANGLES, (r1 - r0) * per, gl.UNSIGNED_INT, r0 * per * 4);
      (g || vis.ctx).drawImage(this.cv, 0, 0, W, H);
    }

    // 멜로디: 골짜기 위를 날아가는 빛의 리본 (빛 합성 단계에서 2D로)
    drawRibbon(vis, t, dyn) {
      if (!this.ok || !this.cam) return;
      const A = this.A, ctx = vis.ctx, W = vis.W, H = vis.H, M = this.cam.M, P = vis.P;
      const lo = A.pitchRange[0], hi = A.pitchRange[1], step = 1 / 15;
      const pos = (tt, m) => this.project(M, W, H, Math.sin(tt * 0.7) * 0.35, this._groundAt(tt) + 0.2 + 0.85 * clamp((m - lo) / Math.max(1, hi - lo), 0, 1), tt * SPEED);
      const k = Math.min(W, H) / 900;
      ctx.lineCap = 'round';
      let prev = null;
      for (let tt = Math.max(0, t - 0.3); tt < t + 13; tt += step) {
        const ip = clamp(Math.round((tt - A.offP) * A.fpsP), 0, A.pitch.length - 1), m = A.pitch[ip];
        if (Number.isNaN(m)) { prev = null; continue; }
        const p = pos(tt, m);
        if (!p) { prev = null; continue; }
        if (prev) {
          const fut = tt > t, far = clamp(1 - (tt - t) / 13, 0, 1);
          const col = vis.synRot(P.pitchColors[((Math.round(m) % 12) + 12) % 12], vis.pitchHue(m));
          const al = (fut ? 0.3 + 0.5 * far : 0.95) * (0.4 + 0.6 * A.conf[ip]), w = Math.max(1.2, ((k * (fut ? 18 : 22)) / p[2]) * (0.6 + dyn));
          const rgb = `${col[0] | 0},${col[1] | 0},${col[2] | 0}`;
          ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]);
          ctx.strokeStyle = `rgba(${rgb},${(al * 0.22).toFixed(3)})`; ctx.lineWidth = w * 2.6; ctx.stroke(); // 번짐
          ctx.strokeStyle = `rgba(${rgb},${al.toFixed(3)})`; ctx.lineWidth = w; ctx.stroke();
        }
        prev = p;
      }
      // 지금 부르는 음: 빛 구슬
      const ip = clamp(Math.round((t - A.offP) * A.fpsP), 0, A.pitch.length - 1), m = A.pitch[ip];
      if (!Number.isNaN(m)) {
        const p = pos(t, m);
        if (p) {
          const col = vis.synRot(P.pitchColors[((Math.round(m) % 12) + 12) % 12], vis.pitchHue(m)), sz = (k * (70 + 110 * dyn)) / p[2];
          ctx.globalAlpha = 0.85;
          ctx.drawImage(vis._sprite(col), p[0] - sz / 2, p[1] - sz / 2, sz, sz);
          ctx.globalAlpha = 1;
        }
      }
    }

    dispose() { if (this.gl) this.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.gl = null; this.ok = false; }
  }

  MV.Terrain = Terrain;
})();
