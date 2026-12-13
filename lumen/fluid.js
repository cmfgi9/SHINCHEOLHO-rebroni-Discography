/* Lumen Score — 빛의 유체 (Fluid)
 * WebGL2 유체 시뮬레이션(안정 유체: 이류 → 소용돌이 강화 → 발산 → 압력(야코비) → 기울기 빼기) 위에서
 * 음악이 물감과 힘을 넣는다.
 *  - 음표가 시작될 때: 5도권 위치(가운데 둘레)에서 그 음 색 물감이 소용돌이치며 뿜어짐(세기 = 음 세기)
 *  - 부르는 동안: 가운데를 도는 '목소리' 샘에서 지금 음 색이 조금씩 흘러나옴
 *  - 강박: 가운데서 작은 물결, 터지는 순간(drop): 큰 폭발, 절정 직전(build): 가운데로 휘감겨 듦
 *  - 음색이 밝을수록 소용돌이가 잘게, 조용할수록 물감이 빨리 옅어짐
 *  - 손짓: 누르고 있으면 손끝으로 빨려 들고, 톡 치면 밀려남
 * 시뮬레이션은 작은 격자(짧은 변 128, 가벼운 모드 64)·물감은 448(256)로 돌리고 2D 캔버스에 더하기로 얹는다.
 * 난수 없음 — 같은 간격으로 진행하면 같은 결과. WebGL2·반정밀 렌더 타깃이 없으면 ok=false(그리는 쪽이 성운으로 대신).
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function lb(arr, t, key) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if ((key ? arr[m][key] : arr[m]) < t) lo = m + 1; else hi = m; }
    return lo;
  }

  const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
uniform vec2 texel;
out vec2 vUv, vL, vR, vT, vB;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vL = vUv - vec2(texel.x, 0.0); vR = vUv + vec2(texel.x, 0.0);
  vT = vUv + vec2(0.0, texel.y); vB = vUv - vec2(0.0, texel.y);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;
  const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv, vL, vR, vT, vB;
out vec4 o;
`;
  const FS = {
    splat: `uniform sampler2D uT; uniform float aspect, radius; uniform vec2 point; uniform vec3 color;
void main() { vec2 p = vUv - point; p.x *= aspect; o = vec4(texture(uT, vUv).xyz + exp(-dot(p, p) / radius) * color, 1.0); }`,
    advect: `uniform sampler2D uVel, uSrc; uniform vec2 vt; uniform float dt, keep;
void main() { vec2 c = vUv - dt * texture(uVel, vUv).xy * vt; o = keep * texture(uSrc, c); }`,
    divergence: `uniform sampler2D uVel;
void main() {
  float L = texture(uVel, vL).x, R = texture(uVel, vR).x, T = texture(uVel, vT).y, B = texture(uVel, vB).y;
  vec2 C = texture(uVel, vUv).xy;
  if (vL.x < 0.0) L = -C.x; if (vR.x > 1.0) R = -C.x; if (vT.y > 1.0) T = -C.y; if (vB.y < 0.0) B = -C.y;
  o = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`,
    curl: `uniform sampler2D uVel;
void main() {
  float L = texture(uVel, vL).y, R = texture(uVel, vR).y, T = texture(uVel, vT).x, B = texture(uVel, vB).x;
  o = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
}`,
    vort: `uniform sampler2D uVel, uCurl; uniform float curl, dt;
void main() {
  float L = texture(uCurl, vL).x, R = texture(uCurl, vR).x, T = texture(uCurl, vT).x, B = texture(uCurl, vB).x, C = texture(uCurl, vUv).x;
  vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  f /= length(f) + 1e-4; f *= curl * C; f.y *= -1.0;
  o = vec4(clamp(texture(uVel, vUv).xy + f * dt, -1000.0, 1000.0), 0.0, 1.0);
}`,
    pressure: `uniform sampler2D uP, uDiv;
void main() {
  float L = texture(uP, vL).x, R = texture(uP, vR).x, T = texture(uP, vT).x, B = texture(uP, vB).x;
  o = vec4((L + R + B + T - texture(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`,
    grad: `uniform sampler2D uP, uVel;
void main() {
  float L = texture(uP, vL).x, R = texture(uP, vR).x, T = texture(uP, vT).x, B = texture(uP, vB).x;
  o = vec4(texture(uVel, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
}`,
    scale: `uniform sampler2D uT; uniform float k;
void main() { o = k * texture(uT, vUv); }`,
    display: `uniform sampler2D uT; uniform float gain;
void main() {
  vec3 c = max(texture(uT, vUv).rgb * gain, 0.0);
  // 색 비율은 지키고 밝기만 부드럽게 눌러 준다(여러 색이 겹쳐도 하얗게 바래지 않게)
  float m = max(c.r, max(c.g, c.b));
  float tm = 1.25 * m / (1.0 + m);
  c = m > 1e-4 ? c * (tm / m) : vec3(0.0);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(mix(vec3(l), c, 1.25), 0.0, 1.0); // 채도 살짝
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`,
  };

  let support = null;
  function makeGL(cv) {
    const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null;
    return gl;
  }

  class Fluid {
    // 이 기기가 유체를 그릴 수 있는지(한 번만 시험)
    static supported() {
      if (support === null) {
        try {
          const gl = makeGL(document.createElement('canvas'));
          support = !!gl;
          if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch (e) { support = false; }
      }
      return support;
    }

    constructor(lite) {
      this.lite = !!lite;
      this.ok = false;
      this.tried = false;
      this.key = '';
      this.lastT = -1;
      this.phase = 0;
      this.clock = 0;
    }

    _init() {
      this.tried = true;
      this.cv = document.createElement('canvas');
      const gl = (this.gl = makeGL(this.cv));
      if (!gl) return false;
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const vs = sh(gl.VERTEX_SHADER, VS);
      this.prog = {};
      for (const [name, src] of Object.entries(FS)) {
        const p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, HEAD + src));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = { loc: gl.getUniformLocation(p, info.name), type: info.type }; }
        this.prog[name] = { p, u };
      }
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(0);
      gl.disable(gl.BLEND);
      return true;
    }

    _fbo(w, h) {
      const gl = this.gl, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo, w, h, tx: [1 / w, 1 / h] };
    }
    _double(w, h) {
      const o = { r: this._fbo(w, h), w: this._fbo(w, h) };
      o.swap = () => { const t = o.r; o.r = o.w; o.w = t; };
      return o;
    }
    _free(f) { if (!f) return; const gl = this.gl; for (const x of f.r ? [f.r, f.w] : [f]) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); } }

    // 화면 비율에 맞춰 격자 크기를 정한다 (비율이 바뀔 때만 다시 만듦)
    _size(W, H) {
      const s = this.lite ? 64 : 128, d = this.lite ? 256 : 448;
      const dims = (n) => (W >= H ? [Math.round((n * W) / H), n] : [n, Math.round((n * H) / W)]);
      const [sw, sh] = dims(s), [dw, dh] = dims(d);
      const key = sw + 'x' + sh;
      if (key === this.key) return;
      this.key = key;
      for (const f of [this.vel, this.dye, this.prs, this.div, this.crl]) this._free(f);
      this.vel = this._double(sw, sh);
      this.prs = this._double(sw, sh);
      this.div = this._fbo(sw, sh);
      this.crl = this._fbo(sw, sh);
      this.dye = this._double(dw, dh);
      this.cv.width = dw; this.cv.height = dh;
      this.aspect = sw / sh;
    }

    _run(name, uni, target) {
      const gl = this.gl, P = this.prog[name];
      gl.useProgram(P.p);
      let unit = 0;
      for (const k in uni) {
        const u = P.u[k];
        if (!u) continue;
        const v = uni[k];
        if (v && v.tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.tex); gl.uniform1i(u.loc, unit++); }
        else if (typeof v === 'number') gl.uniform1f(u.loc, v);
        else if (v.length === 2) gl.uniform2f(u.loc, v[0], v[1]);
        else gl.uniform3f(u.loc, v[0], v[1], v[2]);
      }
      if (target) { gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); gl.viewport(0, 0, target.w, target.h); }
      else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.cv.width, this.cv.height); }
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }

    reset() {
      this.lastT = -1;
      this.phase = 0;
      this.clock = 0;
      if (!this.ok) return;
      for (const f of [this.vel, this.dye, this.prs]) {
        for (const x of [f.r, f.w]) { this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, x.fbo); this.gl.clearColor(0, 0, 0, 1); this.gl.clear(this.gl.COLOR_BUFFER_BIT); }
      }
    }

    dispose() {
      if (this.gl) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
      this.gl = null; this.ok = false;
    }

    // 물감·힘 넣기. x, y = 화면 px, fx, fy = 힘(px 방향, 격자 칸/초), col = [r,g,b] 0..1, rad = 짧은 변 비율
    _splat(W, H, x, y, fx, fy, col, rad) {
      const S = Math.min(W, H), r = (rad * S) / H, radius = r * r;
      const point = [x / W, 1 - y / H];
      if (fx || fy) {
        this._run('splat', { texel: this.vel.r.tx, uT: this.vel.r, aspect: this.aspect, radius, point, color: [fx, -fy, 0] }, this.vel.w);
        this.vel.swap();
      }
      if (col) {
        this._run('splat', { texel: this.dye.r.tx, uT: this.dye.r, aspect: this.aspect, radius: radius * 1.3, point, color: col }, this.dye.w);
        this.dye.swap();
      }
    }

    update(vis, t, dt, A, s, geo, touches) {
      if (!this.tried) {
        try { this.ok = this._init(); } catch (e) { console.warn('fluid', e); this.ok = false; }
        if (this.ok) { this._size(vis.W, vis.H); this.reset(); }
      }
      if (!this.ok || dt <= 0) return;
      const W = vis.W, H = vis.H, S = Math.min(W, H), P = vis.P;
      this._size(W, H);
      // 박·마디 모드: dt는 움직임 시간 — 박에서 물이 빠르게 흐르고 사이에는 느려진다
      const mo = vis.motion, D = mo.drops;
      dt = Math.min(dt, mo.on ? 1 / 6 : 1 / 30);
      this.clock += dt;
      const io = s.io, dyn = A.dyn[io], energy = A.energy[io], bright = A.bright[io], build = mo.build(t, io);
      const cx = geo.cx, cy = geo.cy;
      const c01 = (c, k) => [(c[0] / 255) * k, (c[1] / 255) * k, (c[2] / 255) * k];
      const pc = (m) => ((Math.round(m) % 12) + 12) % 12;
      const colOf = (m) => vis.synRot(P.pitchColors[pc(m)], vis.pitchHue(m));

      // 이동(되감기·건너뛰기)했으면 지난 사건은 건너뛴다
      if (this.lastT < 0 || t < this.lastT || t - this.lastT > 0.5) {
        this.noteI = lb(A.notes, t, 't0'); this.beatI = lb(A.beats, t); this.dropI = lb(D, t, 't');
      }
      this.lastT = t;

      // 음표: 5도권 자리에서 소용돌이치며 뿜어짐
      while (this.noteI < A.notes.length && A.notes[this.noteI].t0 <= t) {
        const n = A.notes[this.noteI++];
        const a = (((pc(n.midi) * 7) % 12) / 12) * TAU - Math.PI / 2 + this.clock * 0.05;
        const r = S * 0.2, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        const F = 260 + 700 * n.vel, ox = Math.cos(a), oy = Math.sin(a);
        this._splat(W, H, x, y, (0.55 * ox - 0.85 * oy) * F, (0.55 * oy + 0.85 * ox) * F, c01(colOf(n.midi), 0.35 + 0.55 * n.vel), 0.045);
      }
      // 강박: 가운데서 작은 물결
      while (this.beatI < A.beats.length && A.beats[this.beatI] <= t) {
        const strong = A.downbeat[this.beatI];
        if (strong || (mo.on && !mo.bar)) { // 박 모드는 박마다, 나머지는 강박에만
          const G = !mo.on ? 1 : mo.bar ? 3 : strong ? 2.2 : 1.3;
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * TAU + this.beatI * 0.37, F = 220 * (0.3 + dyn) * G;
            this._splat(W, H, cx + Math.cos(a) * S * 0.04, cy + Math.sin(a) * S * 0.04, Math.cos(a) * F, Math.sin(a) * F, c01(P.primary, 0.05), 0.03);
          }
        }
        this.beatI++;
      }
      // 터지는 순간: 큰 폭발
      while (this.dropI < D.length && D[this.dropI].t <= t) {
        const d = D[this.dropI++];
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * TAU, F = 700 + 900 * d.s;
          this._splat(W, H, cx + Math.cos(a) * S * 0.05, cy + Math.sin(a) * S * 0.05, Math.cos(a) * F, Math.sin(a) * F, c01(k % 2 ? P.highlight : P.accent, 0.05 + 0.06 * d.s), 0.04);
        }
      }
      // 부르는 동안: 가운데를 도는 목소리 샘
      this.phase += dt * (0.5 + 1.1 * energy);
      if (!Number.isNaN(s.pitch) && s.conf > 0.2) {
        const lo = A.pitchRange[0], hi = A.pitchRange[1], h = clamp((s.pitch - lo) / Math.max(1, hi - lo), 0, 1);
        const a = this.phase, r = S * (0.08 + 0.14 * h), x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        const F = 90 + 260 * dyn;
        this._splat(W, H, x, y, -Math.sin(a) * F, Math.cos(a) * F, c01(colOf(s.pitch), 0.08 * s.conf * (0.4 + dyn)), 0.03);
      }
      // 절정 직전: 가운데로 휘감겨 듦
      if (build > 0.15) {
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * TAU + this.clock * 0.7, x = cx + Math.cos(a) * S * 0.32, y = cy + Math.sin(a) * S * 0.32;
          const Fi = 320 * build, Ft = 220 * build;
          this._splat(W, H, x, y, -Math.cos(a) * Fi - Math.sin(a) * Ft, -Math.sin(a) * Fi + Math.cos(a) * Ft, null, 0.08);
        }
      }
      // 손짓
      for (const g of touches) {
        if (g.kind === 'pull') {
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * TAU + this.clock, x = g.x + Math.cos(a) * S * 0.09, y = g.y + Math.sin(a) * S * 0.09, F = 420 * g.s;
            this._splat(W, H, x, y, -Math.cos(a) * F, -Math.sin(a) * F, null, 0.05);
          }
        } else {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * TAU, rr = S * (0.03 + g.age * 0.25), F = 800 * g.s;
            this._splat(W, H, g.x + Math.cos(a) * rr, g.y + Math.sin(a) * rr, Math.cos(a) * F, Math.sin(a) * F, null, 0.035);
          }
        }
      }

      // 물리 한 걸음 (박·마디 모드의 박 자리는 시간이 빨리 가므로 1/30초 안쪽 걸음으로 나눈다 — 한 번에 크게 가면 무늬가 깨진다)
      const steps = mo.on ? Math.max(1, Math.ceil(dt * 30 - 1e-6)) : 1;
      for (let i = 0; i < steps; i++) this._step(dt / steps, bright, dyn);
    }
    _step(dt, bright, dyn) {
      const v = this.vel, tx = v.r.tx;
      this._run('curl', { texel: tx, uVel: v.r }, this.crl);
      this._run('vort', { texel: tx, uVel: v.r, uCurl: this.crl, curl: 8 + 30 * bright, dt }, v.w); v.swap();
      this._run('divergence', { texel: tx, uVel: v.r }, this.div);
      this._run('scale', { texel: tx, uT: this.prs.r, k: 0.8 }, this.prs.w); this.prs.swap();
      const iters = this.lite ? 12 : 20;
      for (let i = 0; i < iters; i++) { this._run('pressure', { texel: tx, uP: this.prs.r, uDiv: this.div }, this.prs.w); this.prs.swap(); }
      this._run('grad', { texel: tx, uP: this.prs.r, uVel: v.r }, v.w); v.swap();
      this._run('advect', { texel: tx, uVel: v.r, uSrc: v.r, vt: tx, dt, keep: Math.exp(-dt * 0.25) }, v.w); v.swap();
      this._run('advect', { texel: this.dye.r.tx, uVel: v.r, uSrc: this.dye.r, vt: tx, dt, keep: Math.exp(-dt * (0.55 + 0.8 * (1 - dyn))) }, this.dye.w); this.dye.swap();
    }

    draw(vis, gain) {
      if (!this.ok) return;
      this._run('display', { texel: this.dye.r.tx, uT: this.dye.r, gain }, null);
      vis.ctx.drawImage(this.cv, 0, 0, vis.W, vis.H);
    }
  }

  MV.Fluid = Fluid;
})();
