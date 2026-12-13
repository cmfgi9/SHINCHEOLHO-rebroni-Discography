/* Lumen Score — 빛의 성운 (Nebula) · 손짓(터치 중력)
 * 수천 개의 빛 입자가 보이지 않는 흐름(컬 노이즈 흐름장)을 따라 궤적을 남기며 흐른다.
 *  - 저음이 세면 가운데로 응집, 고음이 세면 바깥으로 확산, 소리가 밝을수록(음색) 흐름이 거칠어진다
 *  - 곡을 미리 알기에: 절정 직전(build)에는 빛이 가운데로 빨려 들어 모이고, 터지는 순간(drop) 바깥으로 퍼진다
 *  - 손짓: 누르고 있으면 손끝으로 끌려오고(블랙홀), 짧게 톡 치면 밀려나는 물결
 * 좌표는 화면 짧은 변 기준 비율이라 미리 보기·내보내기(해상도 무관)에서 같은 움직임. 난수는 씨앗 고정.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // 값 노이즈(3차원) — 정수 해시 + 부드러운 보간
  function h3(x, y, z) {
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const sm = (t) => t * t * (3 - 2 * t);
  function noise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const fx = sm(x - xi), fy = sm(y - yi), fz = sm(z - zi);
    const l = (a, b, t) => a + (b - a) * t;
    const c00 = l(h3(xi, yi, zi), h3(xi + 1, yi, zi), fx), c10 = l(h3(xi, yi + 1, zi), h3(xi + 1, yi + 1, zi), fx);
    const c01 = l(h3(xi, yi, zi + 1), h3(xi + 1, yi, zi + 1), fx), c11 = l(h3(xi, yi + 1, zi + 1), h3(xi + 1, yi + 1, zi + 1), fx);
    return l(l(c00, c10, fy), l(c01, c11, fy), fz);
  }

  /* ---- 손짓 기록 → 시각 t의 상태 ----
   * events: [{ t, u, v, k:'d'|'m'|'u' }] (시각 순, u·v = 화면 비율 0~1)
   * 누르고 0.3초 넘게 있으면 끌어당김(세기는 0.5초 동안 차오름), 0.3초 안에 떼면 0.8초 동안 밀어내는 물결 */
  MV.gestureAt = function (ev, t) {
    if (!ev || !ev.length || t < ev[0].t) return [];
    let lo = 0, hi = ev.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t <= t) lo = m + 1; else hi = m; }
    const i = lo - 1, e = ev[i];
    let d = i;
    while (d > 0 && ev[d].k !== 'd') d--;
    const t0 = ev[d].t;
    if (e.k !== 'u') {
      const hold = t - t0;
      return hold < 0.3 ? [] : [{ u: e.u, v: e.v, kind: 'pull', s: clamp((hold - 0.3) / 0.5, 0, 1) }];
    }
    const age = t - e.t;
    if (e.t - t0 < 0.3 && age < 0.8) return [{ u: e.u, v: e.v, kind: 'push', s: 1 - age / 0.8, age }];
    return [];
  };

  class Nebula {
    constructor() { this.n = 0; this.trail = null; }

    reset(count) {
      const n = (this.n = count || this.n || 1800);
      this.rand = mulberry32(0xbe11a);
      this.x = new Float32Array(n); this.y = new Float32Array(n);
      this.px = new Float32Array(n); this.py = new Float32Array(n);
      this.vx = new Float32Array(n); this.vy = new Float32Array(n);
      this.age = new Float32Array(n); this.life = new Float32Array(n);
      this.col = new Uint8Array(n); this.big = new Uint8Array(n);
      for (let i = 0; i < n; i++) { this._spawn(i, 0.7); this.age[i] = this.rand() * this.life[i]; }
      this.time = 0;
      this.dropI = 0;
      this.lastT = -1;
      if (this.trail) this.trail.getContext('2d').clearRect(0, 0, this.trail.width, this.trail.height);
    }

    _spawn(i, rad) {
      const R = this.rand, a = R() * Math.PI * 2, r = Math.sqrt(R()) * rad;
      this.x[i] = this.px[i] = Math.cos(a) * r;
      this.y[i] = this.py[i] = Math.sin(a) * r * 0.85;
      this.vx[i] = this.vy[i] = 0;
      this.age[i] = 0;
      this.life[i] = 4 + R() * 6;
      this.col[i] = (R() * 255) | 0;
      this.big[i] = R() < 0.05 ? 1 : 0;
    }

    // touches: [{ x, y (비율 좌표, 가운데 기준), kind, s }]
    // mo: 움직임(MV.Motion) — dt는 움직임 시간으로 들어온다. 박·마디 모드에서는 다음 박으로 숨을 들이쉬고 박에서 내쉰다
    update(t, dt, A, s, touches, mo) {
      if (!this.n) this.reset();
      if (dt <= 0) return;
      const io = clamp(Math.round((t - A.offO) * A.fpsO), 0, A.dyn.length - 1);
      const bass = A.bass[io], treble = A.treble[io], bright = A.bright[io], build = mo.build(t, io), energy = A.energy[io], D = mo.drops;
      this.time += dt * (0.4 + 0.9 * energy);
      // 터지는 순간(drop): 바깥으로 한 번 퍼뜨린다 (이동했으면 지난 것은 건너뜀)
      let burst = 0;
      if (this.lastT < 0 || t < this.lastT || t - this.lastT > 0.5) { this.dropI = 0; while (this.dropI < D.length && D[this.dropI].t <= t) this.dropI++; }
      while (this.dropI < D.length && D[this.dropI].t <= t) burst = Math.max(burst, (mo.bar ? 0.2 : 0.5) + 0.7 * D[this.dropI++].s);
      this.lastT = t;
      const flowK = 0.05 + 0.16 * energy + 0.12 * bright, fs = 1.5 + 1.2 * bright, z = this.time * 0.12;
      const pull = 0.12 * bass + 1.6 * build * build + (mo.on ? 0.9 * mo.inhale(t) : 0), push = 0.22 * treble + (mo.on ? (mo.bar ? 1.1 : 0.7) * mo.kick(t) : 0);
      const damp = Math.pow(0.25, dt), e = 0.002;
      const n = this.n;
      for (let i = 0; i < n; i++) {
        let x = this.x[i], y = this.y[i];
        this.px[i] = x; this.py[i] = y;
        this.age[i] += dt;
        if (this.age[i] > this.life[i] || x * x + y * y > 1.6) { this._spawn(i, build > 0.3 ? 0.25 : 0.75); continue; }
        // 흐름장: 노이즈 퍼텐셜의 컬 (발산 없는 소용돌이 흐름)
        const n1 = noise3(x * fs, (y + e) * fs, z), n2 = noise3(x * fs, (y - e) * fs, z);
        const n3 = noise3((x + e) * fs, y * fs, z), n4 = noise3((x - e) * fs, y * fs, z);
        const fx = ((n1 - n2) / (2 * e)) * flowK * 0.08, fy = (-(n3 - n4) / (2 * e)) * flowK * 0.08;
        const r = Math.sqrt(x * x + y * y) + 1e-4, dx = x / r, dy = y / r;
        let ax = -dx * pull * (0.25 + r) + dx * push * (1.2 - r);
        let ay = -dy * pull * (0.25 + r) + dy * push * (1.2 - r);
        for (const g of touches) {
          const tx = g.x - x, ty = g.y - y, d2 = tx * tx + ty * ty + 0.004;
          if (g.kind === 'pull') { const f = (0.06 * g.s) / d2; ax += tx * Math.min(f, 6); ay += ty * Math.min(f, 6); }
          else {
            const ring = Math.exp(-Math.pow(Math.sqrt(d2) - g.age * 0.9, 2) / 0.01); // 퍼져 나가는 고리
            ax -= tx / Math.sqrt(d2) * 3 * g.s * ring; ay -= ty / Math.sqrt(d2) * 3 * g.s * ring;
          }
        }
        let vx = this.vx[i] * damp + ax * dt, vy = this.vy[i] * damp + ay * dt;
        if (burst) { const k = burst * (1.1 - r * 0.5) * (0.6 + 0.8 * this.rand()); vx += dx * k; vy += dy * k; }
        this.vx[i] = vx; this.vy[i] = vy;
        this.x[i] = x + (vx + fx) * dt;
        this.y[i] = y + (vy + fy) * dt;
      }
      this.level = 0.35 + 0.65 * s.dyn;
    }

    draw(vis, geo) {
      const ctx = vis.ctx, P = vis.P, W = vis.W, H = vis.H;
      const S = Math.min(W, H) * 0.62, cx = geo.cx, cy = geo.cy;
      // 궤적 버퍼(반 해상도): 매 프레임 조금씩 지워 꼬리를 남긴다
      const tw = Math.max(1, Math.round(vis.cv.width / 2)), th = Math.max(1, Math.round(vis.cv.height / 2));
      if (!this.trail || this.trail.width !== tw || this.trail.height !== th) {
        this.trail = document.createElement('canvas');
        this.trail.width = tw; this.trail.height = th;
      }
      const g = this.trail.getContext('2d'), k = tw / W;
      const gain = vis.preset === 'nebula' ? 2.2 : 1; // 성운 장면에서는 주인공
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = `rgba(0,0,0,${(0.1 + 0.08 * (1 - this.level)).toFixed(3)})`;
      g.fillRect(0, 0, tw, th);
      g.globalCompositeOperation = 'lighter';
      g.setTransform(k, 0, 0, k, 0, 0);
      g.lineCap = 'round';
      const cols = (P.glows.length ? P.glows : [P.primary]).map((c) => vis.synRot(c, vis.hueNow)), nc = cols.length; // 공감각: 지금 음 높이만큼 색상 회전
      // 색별로 한 번에 그린다 (선 그리기 호출을 줄임)
      for (let c = 0; c < nc; c++) {
        g.strokeStyle = rgba(cols[c], Math.min(0.85, 0.32 * this.level * gain));
        g.lineWidth = Math.max(1, (Math.min(W, H) / 700) * (gain > 1 ? 1.5 : 1));
        g.beginPath();
        for (let i = 0; i < this.n; i++) {
          if (this.col[i] % nc !== c) continue;
          const a = this.age[i] / this.life[i];
          if (a < 0.04 || a > 0.96) continue;
          g.moveTo(cx + this.px[i] * S, cy + this.py[i] * S);
          g.lineTo(cx + this.x[i] * S, cy + this.y[i] * S);
        }
        g.stroke();
      }
      ctx.drawImage(this.trail, 0, 0, W, H);
      // 몇몇은 별처럼 빛나는 머리
      ctx.globalAlpha = Math.min(1, 0.55 * this.level * gain);
      for (let i = 0; i < this.n; i++) {
        if (!this.big[i]) continue;
        const a = this.age[i] / this.life[i], sz = Math.min(W, H) * 0.018 * Math.sin(Math.PI * a);
        if (sz < 1) continue;
        ctx.drawImage(vis._sprite(cols[this.col[i] % nc]), cx + this.x[i] * S - sz / 2, cy + this.y[i] * S - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
    }
  }

  MV.Nebula = Nebula;
})();
