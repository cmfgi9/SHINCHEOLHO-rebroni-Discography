/* Lumen Score — 소수 우주 (Prime Cosmos)
 * 소수 p를 극좌표 (반지름 p, 각도 p 라디안)에 찍으면 나선이 나타난다.
 *  - 2·3을 뺀 모든 소수는 6k+1 또는 6k−1. 2π ≈ 6.28이라 6씩 떨어진 수가 한 팔을 따라 이어져
 *    소수는 '두 갈래 나선'에만 모인다 → 두 팔을 음·양 두 색으로 칠하면 태극처럼 맞물린다.
 *  - 더 넓게 보면 44 ≈ 7×2π 라서 44개의 나선, 더 넓게는 710 ≈ 113×2π 라서 710개의 빛줄기.
 * 음악이 이 우주를 연다: 곡의 '활동량'(강약 + 음표)이 쌓일수록 보이는 범위가 넓어져(깔때기처럼 빨려 들며)
 * 조용한 곳에서는 천천히, 고조되는 곳에서는 빠르게 열린다. 새로 열린 소수는 지금 부르는 음의 색으로 빛난다.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;

  const P0 = 36, P_END = 320000;

  // 에라토스테네스의 체
  const primes = (() => {
    const sieve = new Uint8Array(P_END + 1);
    const out = [];
    for (let i = 2; i <= P_END; i++) {
      if (sieve[i]) continue;
      out.push(i);
      for (let j = i * i; j <= P_END; j += i) sieve[j] = 1;
    }
    return Int32Array.from(out);
  })();
  const N = primes.length;
  const cosP = new Float32Array(N), sinP = new Float32Array(N), cls = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const p = primes[i];
    cosP[i] = Math.cos(p);
    sinP[i] = Math.sin(p);
    cls[i] = p % 6 === 1 ? 0 : p % 6 === 5 ? 1 : 2; // 0 = 6k+1(양), 1 = 6k−1(음), 2 = 2·3
  }
  function countBelow(x) {
    let lo = 0, hi = N;
    while (lo < hi) { const m = (lo + hi) >> 1; if (primes[m] <= x) lo = m + 1; else hi = m; }
    return lo;
  }

  const STAGES = [
    { until: 700, title: '6k ± 1 · 두 갈래 나선', sub: '2·3을 뺀 모든 소수는 6의 배수 바로 곁에 — 음과 양 두 팔로 맞물린다', en: 'Every prime beyond 3 is 6k±1: two interlocking arms' },
    { until: 26000, title: '44 ≈ 7 × 2π · 44개의 나선', sub: '물러서면 두 팔이 마흔네 갈래 소용돌이로 열린다', en: '44/7 ≈ 2π: forty-four spirals' },
    { until: Infinity, title: '710 ≈ 113 × 2π · 710개의 빛줄기', sub: '더 멀리서 보면 나선은 곧게 뻗은 빛줄기가 된다', en: '710/113 ≈ 2π: rays of light' },
  ];

  class PrimeCosmos {
    constructor() {
      this.rot = 0;
      this.rotV = 0;
      this.tilt = 0.2;
      this.pulse = 0;
      this.stage = -1;
      this.stageAt = -10;
      this.curve = null;
    }

    setAnalysis(A) {
      // 활동량 = 기본값 + 큰 흐름의 세기 + 음표(멜로디가 우주를 연다)
      const fps = 20, n = Math.ceil(A.duration * fps) + 2;
      const w = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const io = clamp(Math.round((i / fps - A.offO) * A.fpsO), 0, A.energy.length - 1);
        w[i] = 0.12 + Math.pow(A.energy[io], 1.6);
      }
      for (const nt of A.notes) {
        const i = Math.floor(nt.t0 * fps);
        if (i < n) w[i] += 0.5 * (0.4 + nt.vel);
      }
      const C = new Float32Array(n);
      let s = 0;
      for (let i = 0; i < n; i++) { s += w[i]; C[i] = s; }
      for (let i = 0; i < n; i++) C[i] /= s || 1;
      this.curve = { C, fps };
      this.stage = -1;
    }

    pMaxAt(t) {
      if (!this.curve) return P0;
      const { C, fps } = this.curve;
      const x = clamp(t * fps, 0, C.length - 1), i = Math.floor(x), f = x - i;
      const c = C[i] + ((C[Math.min(C.length - 1, i + 1)] || C[i]) - C[i]) * f;
      return P0 * Math.pow(P_END / P0, c);
    }

    onBeat(strong) {
      this.rotV += strong ? 0.05 : 0.02;
      this.pulse = strong ? 1 : 0.5;
    }

    draw(vis, t, dt, geo, s, dyn) {
      const ctx = vis.ctx, P = vis.P;
      const pMax = this.pMaxAt(vis.mt), pPrev = this.pMaxAt(vis.mt - 0.5); // 움직임 시간: 박·마디 모드에서는 우주가 박에 넓어진다
      const count = countBelow(pMax), from = countBelow(pPrev);
      this.rotV *= Math.pow(0.08, dt);
      this.rot += vis.mdt * (0.025 + 0.06 * dyn) + this.rotV * dt * 6;
      this.pulse *= Math.pow(0.03, dt);
      this.tilt += (0.12 + 0.55 * geo.secLevel - this.tilt) * Math.min(1, dt * 0.6);

      const R = Math.min(geo.W, geo.H) * 0.47, cx = geo.cx, cy = geo.cy;
      const cr = Math.cos(this.rot), sr = Math.sin(this.rot);
      const ct = Math.cos(this.tilt), st = Math.sin(this.tilt);
      const D = R * 0.85, cam = R * 3.2;
      const yang = P.highlight, yin = P.accent;
      const u = geo.u, base = 0.28 + 0.45 * dyn + 0.25 * this.pulse;
      // 점이 적을 때(태극 단계)는 크고 빛나는 구슬로, 많아지면 픽셀 버퍼에 직접 찍어 한 번에 더한다
      // (수만 개를 사각형 그리기로 하면 프레임당 30ms 넘게 걸린다)
      const few = count < 2400;
      const grow = clamp(Math.sqrt(2400 / Math.max(1, count)), 1, 7);
      const sz = [0.9 * u * grow, 1.4 * u * grow, 2 * u * grow];
      const sprY = few ? vis._sprite(yang) : null, sprN = few ? vis._sprite(yin) : null;
      const alphaB = [0.45, 0.7, 0.9];
      const dpr = vis.cv.width / vis.W;
      const S = Math.ceil(R * 2.4), Sd = Math.ceil(S * dpr);
      let px = null;
      if (!few) {
        if (!this.buf || this.buf.width !== Sd) {
          this.buf = document.createElement('canvas');
          this.buf.width = this.buf.height = Sd;
          this.bctx = this.buf.getContext('2d');
          this.img = this.bctx.createImageData(Sd, Sd);
          this.px32 = new Uint32Array(this.img.data.buffer);
        }
        px = this.px32;
        px.fill(0);
      }
      // 음·양 × 안·중간·바깥 6가지 색을 32비트 한 칸으로 미리 묶어 둔다 (리틀 엔디언 ABGR)
      const packed = new Uint32Array(6);
      for (let c = 0; c < 2; c++) {
        const col = c === 0 ? yang : yin;
        for (let b = 0; b < 3; b++) {
          const a = clamp(base * alphaB[b], 0, 1);
          packed[c * 3 + b] = (255 << 24) | (Math.round(col[2] * a) << 16) | (Math.round(col[1] * a) << 8) | Math.round(col[0] * a);
        }
      }
      const half = S / 2;
      // 손짓: 손끝 가까운 점일수록 끌려가거나(누르고 있기) 밀려난다(톡) — 빛의 우주가 휘어진다
      const T = (vis.touchesPx || []).map((g) => ({ x: g.x - cx, y: g.y - cy, w: g.kind === 'pull' ? 0.5 * g.s : -0.4 * g.s })), nT = T.length;
      const sig = 2 * (R * 0.3) ** 2;
      const bend = (sx, sy) => {
        for (let q = 0; q < nT; q++) {
          const g = T[q], dx = g.x - sx, dy = g.y - sy, w = Math.exp(-(dx * dx + dy * dy) / sig) * g.w;
          sx += dx * w; sy += dy * w;
        }
        return [sx, sy];
      };
      for (let i = 0; i < count; i++) {
        const c = cls[i];
        if (c === 2) continue;
        const rn = primes[i] / pMax, r = rn * R;
        const x = r * (cosP[i] * cr - sinP[i] * sr), y = r * (sinP[i] * cr + cosP[i] * sr);
        const z = D * (1 - rn) * (1 - rn); // 가운데가 깊은 깔때기
        const y2 = y * ct - z * st, z2 = y * st + z * ct, k = cam / (cam + z2);
        const b = rn < 0.33 ? 0 : rn < 0.7 ? 1 : 2;
        const q = sz[b] * k;
        let sx = x * k, sy = y2 * k;
        if (nT) [sx, sy] = bend(sx, sy);
        if (few) {
          const g = q * 4.5;
          ctx.globalAlpha = clamp(base * alphaB[b] * 1.3, 0, 1);
          ctx.drawImage(c === 0 ? sprY : sprN, cx + sx - g / 2, cy + sy - g / 2, g, g);
          continue;
        }
        const qd = Math.max(1, Math.min(4, Math.round(q * dpr)));
        const X0 = Math.round((sx + half) * dpr - qd / 2), Y0 = Math.round((sy + half) * dpr - qd / 2);
        if (X0 < 0 || Y0 < 0 || X0 + qd >= Sd || Y0 + qd >= Sd) continue;
        const v = packed[c * 3 + b];
        for (let yy = 0; yy < qd; yy++) {
          const o = (Y0 + yy) * Sd + X0;
          for (let xx = 0; xx < qd; xx++) px[o + xx] = v;
        }
      }
      ctx.globalAlpha = 1;
      if (!few) {
        this.bctx.putImageData(this.img, 0, 0);
        ctx.drawImage(this.buf, cx - half, cy - half, S, S);
      }
      // 중심: 2와 3 — 두 씨앗
      const seed = u * (10 + 14 * dyn);
      ctx.globalAlpha = 0.5 + 0.4 * this.pulse;
      ctx.drawImage(vis._sprite(yang), cx - seed * 1.2, cy - seed / 2, seed, seed);
      ctx.drawImage(vis._sprite(yin), cx + seed * 0.2, cy - seed / 2, seed, seed);
      // 막 열린 소수: 지금 부르는 음의 색으로 반짝 (가장 바깥 가장자리 = 우주가 넓어지는 곳)
      const voiced = !Number.isNaN(s.pitch);
      const flareCol = voiced ? P.pitchColors[((Math.round(s.pitch) % 12) + 12) % 12] : P.primary;
      const start = Math.max(from, count - 90);
      for (let i = start; i < count; i++) {
        if (cls[i] === 2) continue;
        const p = primes[i], rn = p / pMax, r = rn * R;
        const fresh = clamp((p - pPrev) / Math.max(1, pMax - pPrev), 0, 1);
        const x = r * (cosP[i] * cr - sinP[i] * sr), y = r * (sinP[i] * cr + cosP[i] * sr);
        const z = D * (1 - rn) * (1 - rn);
        const y2 = y * ct - z * st, z2 = y * st + z * ct, k = cam / (cam + z2);
        const fz = u * (5 + 14 * dyn) * (0.4 + 0.6 * fresh) * k;
        ctx.globalAlpha = (0.25 + 0.6 * fresh) * (0.5 + 0.6 * dyn);
        let sx = x * k, sy = y2 * k;
        if (nT) [sx, sy] = bend(sx, sy);
        ctx.drawImage(vis._sprite(flareCol), cx + sx - fz / 2, cy + sy - fz / 2, fz, fz);
      }
      ctx.globalAlpha = 1;

      const stg = STAGES.findIndex((g) => pMax < g.until);
      if (stg !== this.stage) {
        this.stageAt = vis.wall; // 화면 시계 기준 — 멈춘 상태에서도 설명이 나타난다
        this.stage = stg;
      }
      this.info = { pMax, count };
    }

    // 포스터용 우주: 무늬가 가장 또렷한 '44개의 나선' 범위(소수 16000까지)를 위에서 본 모습으로.
    // 곡 전체를 이 범위에 펼쳐(가운데 = 곡의 시작, 바깥 = 끝) 소수마다 '열린 순간'에 부르던 음의 색·세기로 물들인다 → 곡마다 다른 무늬.
    poster(g, cx, cy, R, P, A) {
      if (!this.curve) return;
      const { C, fps } = this.curve, PM = 16000, L = Math.log(PM / P0);
      const ip = (t) => clamp(Math.round((t - A.offP) * A.fpsP), 0, A.pitch.length - 1);
      const io = (t) => clamp(Math.round((t - A.offO) * A.fpsO), 0, A.energy.length - 1);
      const sprites = new Map();
      const spr = (col) => { // 색마다 한 번만 만드는 빛 구슬
        const key = col.join();
        let c = sprites.get(key);
        if (c) return c;
        c = document.createElement('canvas');
        c.width = c.height = 32;
        const sg = c.getContext('2d'), gr = sg.createRadialGradient(16, 16, 0, 16, 16, 16);
        gr.addColorStop(0, rgba([col[0] + (255 - col[0]) * 0.6, col[1] + (255 - col[1]) * 0.6, col[2] + (255 - col[2]) * 0.6], 1));
        gr.addColorStop(0.2, rgba(col, 0.8));
        gr.addColorStop(0.55, rgba(col, 0.16));
        gr.addColorStop(1, rgba(col, 0));
        sg.fillStyle = gr;
        sg.fillRect(0, 0, 32, 32);
        sprites.set(key, c);
        return c;
      };
      const q = (v) => Math.round(v / 24) * 24; // 색 수를 줄여 구슬 재사용
      const prev = g.globalCompositeOperation;
      g.globalCompositeOperation = 'lighter';
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.5);
      glow.addColorStop(0, rgba(P.primary, 0.22));
      glow.addColorStop(1, rgba(P.primary, 0));
      g.fillStyle = glow;
      g.fillRect(cx - R * 0.5, cy - R * 0.5, R, R);
      let j = 0;
      for (let i = 0; i < N && primes[i] <= PM; i++) {
        if (cls[i] === 2) continue;
        const p = primes[i], c = p <= P0 ? 0 : Math.log(p / P0) / L;
        while (j < C.length - 1 && C[j] < c) j++;
        const t = j / fps, m = A.pitch[ip(t)];
        let pc = 0;
        if (Number.isNaN(m)) { let bv = -1; const o = ip(t) * 12; for (let k = 0; k < 12; k++) if (A.chroma[o + k] > bv) { bv = A.chroma[o + k]; pc = k; } }
        else pc = ((Math.round(m) % 12) + 12) % 12;
        const arm = cls[i] === 0 ? P.highlight : P.accent, pcol = P.pitchColors[pc];
        const col = [q(arm[0] * 0.4 + pcol[0] * 0.6), q(arm[1] * 0.4 + pcol[1] * 0.6), q(arm[2] * 0.4 + pcol[2] * 0.6)];
        const e = A.energy[io(t)], rn = p / PM;
        const sz = R * (0.014 + 0.026 * e) * (0.55 + 0.45 * Math.sqrt(rn));
        g.globalAlpha = clamp(0.35 + 0.6 * e, 0, 1);
        g.drawImage(spr(col), cx + rn * R * cosP[i] - sz / 2, cy + rn * R * sinP[i] - sz / 2, sz, sz);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = prev;
    }

    drawCaption(vis, t, k = 1) {
      const age = vis.wall - this.stageAt;
      if (this.stage < 0 || age < 0 || age > 7) return;
      const ctx = vis.ctx, P = vis.P, g = STAGES[this.stage];
      const a = k * (age < 0.8 ? age / 0.8 : age > 5.5 ? Math.max(0, 1 - (age - 5.5) / 1.5) : 1);
      const fs = clamp(vis.W * 0.0125, 11, 20), x = vis.W * 0.035, maxW = Math.max(vis.W * 0.22, fs * 17);
      const KR = `400 ${fs}px "Gowun Batang","Noto Serif KR","Batang",serif`;
      ctx.font = KR;
      const lines = wrap(ctx, g.sub, maxW);
      const EN = `italic 400 ${fs * 0.95}px "Cormorant Garamond", Georgia, serif`;
      ctx.font = EN;
      const en = wrap(ctx, g.en, maxW * 1.25);
      // 왼쪽 아래, 가운데 가사와 겹치지 않는 폭으로 — 블록 끝이 화면 90% 높이에 오게.
      // 정사각(앨범 커버)·작은 세로 화면처럼 가사 줄과 부딪히면 왼쪽 위, 구간 글자 바로 아래에
      const lh = fs * 1.45, more = (en.length - 1) * lh, tall = fs * 5.2 + (lines.length - 1) * lh + more;
      const hit = vis.W < vis.H * 1.25 && vis.H * 0.9 - tall - fs < vis.H * 0.81 + clamp(vis.W * 0.03, 18, 54) * 0.7;
      const y = hit ? vis.H * 0.17 + fs : vis.H * 0.9 - tall;
      if (vis.bgK > 0) vis._inkShade(x + maxW * 0.5, y + tall / 2, maxW, tall + fs * 9, a * 0.9); // 배경을 밝게 볼 때 글자 뒤 그늘
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `italic 500 ${fs * 1.45}px "Cormorant Garamond", Georgia, serif`;
      ctx.fillStyle = rgba(P.highlight, 0.9 * a);
      ctx.fillText(g.title, x, y);
      ctx.font = KR;
      ctx.fillStyle = rgba(P.highlight, 0.65 * a);
      lines.forEach((ln, i) => ctx.fillText(ln, x, y + fs * 1.9 + i * lh));
      const y2 = y + (lines.length - 1) * lh;
      ctx.font = EN;
      ctx.fillStyle = rgba(P.highlight, 0.45 * a);
      for (const [i, ln] of en.entries()) ctx.fillText(ln, x, y2 + fs * 3.4 + i * lh);
      // 음·양 범례
      const ly = y2 + more + fs * 5.2;
      ctx.fillStyle = rgba(P.highlight, 0.8 * a);
      ctx.fillRect(x, ly - 3, 6, 6);
      ctx.fillStyle = rgba(P.accent, 0.9 * a);
      ctx.fillRect(x + fs * 6.2, ly - 3, 6, 6);
      ctx.font = `400 ${fs * 0.85}px "Gowun Batang","Noto Serif KR","Batang",serif`;
      ctx.fillStyle = rgba(P.highlight, 0.6 * a);
      ctx.fillText('6k+1 · 양', x + 12, ly);
      ctx.fillText('6k−1 · 음', x + fs * 6.2 + 12, ly);
    }
  }

  function wrap(ctx, text, maxW) {
    const out = [];
    let line = '';
    for (const w of text.split(' ')) {
      const test = line ? line + ' ' + w : w;
      if (line && ctx.measureText(test).width > maxW) { out.push(line); line = w; }
      else line = test;
    }
    if (line) out.push(line);
    return out;
  }

  MV.PrimeCosmos = PrimeCosmos;
  MV.primeCount = N;
})();
