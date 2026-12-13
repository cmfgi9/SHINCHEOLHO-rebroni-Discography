/* Lumen Score — 나이테 (Sound Ring)
 * 곡 전체를 한 장의 원형 지문으로: 가운데에서 시작해 바깥으로 자라는 나선, 한 바퀴 = 4마디(한 악구).
 *  - 두께 = 강약, 결(물결) = 저음, 색 = 그 순간의 화성(으뜸 음 → 팔레트 음색), 밝기 = 소리의 밝기(음색)
 *  - 점 = 멜로디 음표, 가로지르는 짧은 금 = 구간이 바뀐 곳
 * 곡을 미리 분석했으므로 완성된 모양을 처음부터 안다 → 아직 오지 않은 부분은 희미하게, 지나간 부분은 빛나게.
 * 그림은 시간 t만으로 정해진다(캐시는 결과를 빨리 내기 위한 것뿐) — 내보낸 영상·포스터와 같다.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  const SPS = 24;     // 초당 표본 수
  const R0 = 0.14;    // 가운데 빈자리 (반지름 비율)

  class SoundRing {
    constructor() { this.S = null; this.cache = null; }

    setAnalysis(A) {
      this.A = A;
      const dur = A.duration;
      // 바퀴 경계: 4마디마다 (마디를 못 찾은 곡은 10초마다)
      const bars = A.beats.filter((_, k) => A.downbeat[k]);
      let starts = [];
      if (bars.length >= 8) { for (let k = 0; k < bars.length; k += 4) starts.push(bars[k]); }
      else for (let t = 0; t < dur; t += 10) starts.push(t);
      if (!starts.length || starts[0] > 0.5) starts.unshift(0); else starts[0] = 0;
      if (dur - starts[starts.length - 1] < 2 && starts.length > 1) starts.pop();
      starts.push(dur);
      const nR = starts.length - 1, gap = (1 - R0) / nR;
      const n = Math.max(2, Math.ceil(dur * SPS) + 1);
      const S = { n, nR, gap, x: new Float32Array(n), y: new Float32Array(n), w: new Float32Array(n), a: new Float32Array(n), pc: new Int8Array(n), mix: new Float32Array(n) };
      const io = (t) => clamp(Math.round((t - A.offO) * A.fpsO), 0, A.dyn.length - 1);
      const ip = (t) => clamp(Math.round((t - A.offP) * A.fpsP), 0, A.pitch.length - 1);
      let k = 0;
      this.pos = (t) => { // 시각 → (반지름 비율, 각도)
        while (k + 1 < nR && t >= starts[k + 1]) k++;
        while (k > 0 && t < starts[k]) k--;
        const f = clamp((t - starts[k]) / Math.max(0.01, starts[k + 1] - starts[k]), 0, 1);
        return [R0 + gap * (k + f), -Math.PI / 2 + TAU * f];
      };
      for (let i = 0; i < n; i++) {
        const t = Math.min(dur, i / SPS), o = io(t), p = ip(t);
        const [r0, th] = this.pos(t);
        const r = r0 + gap * (0.32 * A.bass[o] - 0.12) * (0.6 + 0.4 * Math.sin(t * 9.1));
        S.x[i] = r * Math.cos(th); S.y[i] = r * Math.sin(th);
        S.w[i] = gap * (0.07 + 0.4 * A.dyn[o] * A.dyn[o]);
        S.a[i] = 0.25 + 0.55 * A.dyn[o] + 0.2 * A.bright[o];
        // 으뜸 화성 음 (크로마 최대) — 뚜렷할수록 그 음의 색, 흐릴수록 밝은 기본색 쪽으로
        let best = 0, bv = -1, sum = 0;
        for (let c = 0; c < 12; c++) { const v = A.chroma[p * 12 + c]; sum += v; if (v > bv) { bv = v; best = c; } }
        S.pc[i] = best; S.mix[i] = clamp(sum > 0 ? (bv * 12) / sum - 1 : 0, 0, 3) / 3;
      }
      this.notes = A.notes.map((nt) => {
        const [r, th] = this.pos(nt.t0);
        return { t: nt.t0, x: r * Math.cos(th), y: r * Math.sin(th), s: 0.06 + 0.14 * nt.vel, pc: ((Math.round(nt.midi) % 12) + 12) % 12 };
      });
      this.ticks = A.sections.slice(1).map((s) => { const [r, th] = this.pos(s.t0); return { t: s.t0, r, th, climax: !!s.climax }; });
      this.S = S;
      this.cache = null;
    }

    // g 위 (cx, cy) 반지름 R에 표본 i0..i1 구간을 그린다
    _paint(g, cx, cy, R, P, i0, i1, alpha, withDots, dotsOnly) {
      const S = this.S;
      if (!S) return;
      g.lineCap = 'round';
      if (!dotsOnly) for (let i = Math.max(0, i0); i < Math.min(S.n - 1, i1); i++) {
        const base = P.pitchColors[S.pc[i]];
        const m = S.mix[i], col = [base[0] + (P.highlight[0] - base[0]) * (1 - m) * 0.6, base[1] + (P.highlight[1] - base[1]) * (1 - m) * 0.6, base[2] + (P.highlight[2] - base[2]) * (1 - m) * 0.6];
        g.strokeStyle = rgba(col, S.a[i] * alpha);
        g.lineWidth = Math.max(0.6, S.w[i] * R);
        g.beginPath();
        g.moveTo(cx + S.x[i] * R, cy + S.y[i] * R);
        g.lineTo(cx + S.x[i + 1] * R, cy + S.y[i + 1] * R);
        g.stroke();
      }
      if (!withDots) return;
      const t0 = i0 / SPS, t1 = i1 / SPS;
      for (const nt of this.notes) {
        if (nt.t < t0 || nt.t >= t1) continue;
        g.fillStyle = rgba(MV.color.mixRGB(P.pitchColors[nt.pc], [255, 255, 255], 0.35), 0.85 * alpha);
        g.beginPath();
        g.arc(cx + nt.x * R, cy + nt.y * R, Math.max(0.8, nt.s * S.gap * R), 0, TAU);
        g.fill();
      }
      g.strokeStyle = rgba(P.highlight, 0.7 * alpha);
      for (const k of this.ticks) {
        if (k.t < t0 || k.t >= t1) continue;
        const h = S.gap * (k.climax ? 0.75 : 0.5), c = Math.cos(k.th), s = Math.sin(k.th);
        g.lineWidth = Math.max(1, R * 0.004);
        g.beginPath();
        g.moveTo(cx + c * (k.r - h) * R, cy + s * (k.r - h) * R);
        g.lineTo(cx + c * (k.r + h) * R, cy + s * (k.r + h) * R);
        g.stroke();
      }
    }

    // 완성된 나이테 한 장 (포스터용)
    drawFull(g, cx, cy, R, P) {
      if (!this.S) return;
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, R * R0 * 1.6);
      glow.addColorStop(0, rgba(P.highlight, 0.5));
      glow.addColorStop(1, rgba(P.primary, 0));
      g.fillStyle = glow;
      g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
      this._paint(g, cx, cy, R, P, 0, this.S.n, 1, true);
    }

    // 화면에 그리기: 희미한 전체(앞으로 올 모양) + 지나간 부분(빛남) + 지금 위치의 빛
    draw(vis, t, geo, dyn) {
      if (!this.S) return;
      const ctx = vis.ctx, P = vis.P, mt = vis.mt, split = vis.motion.on;
      const R = Math.min(geo.W, geo.H) * 0.42 * (geo.ringScale || 1), dpr = vis.cv.width / vis.W;
      const half = R * 1.06, D = Math.ceil(half * 2 * dpr);
      const key = D + '|' + P.highlight.join() + P.pitchColors.map((c) => c.join()).join();
      let c = this.cache;
      if (!c || c.key !== key) {
        c = this.cache = { key, ghost: document.createElement('canvas'), lit: document.createElement('canvas'), upto: 0, dots: 0, split };
        c.ghost.width = c.ghost.height = c.lit.width = c.lit.height = D;
        this._paint(c.ghost.getContext('2d'), D / 2, D / 2, R * dpr, P, 0, this.S.n, 0.08, false);
      }
      // 박·마디 모드에서는 결이 박에 훅 자라고(mt), 음표 점은 제 시각(t)에 찍힌다
      const want = clamp(Math.floor(mt * SPS) + 1, 0, this.S.n), wantD = clamp(Math.floor(t * SPS) + 1, 0, this.S.n);
      const lg = c.lit.getContext('2d');
      if (want < c.upto || wantD < c.dots || split !== c.split) { lg.clearRect(0, 0, D, D); c.upto = c.dots = 0; c.split = split; }
      if (!split) { if (want > c.upto) { this._paint(lg, D / 2, D / 2, R * dpr, P, c.upto, want, 1, true); c.upto = c.dots = want; } }
      else {
        if (want > c.upto) { this._paint(lg, D / 2, D / 2, R * dpr, P, c.upto, want, 1, false); c.upto = want; }
        if (wantD > c.dots) { this._paint(lg, D / 2, D / 2, R * dpr, P, c.dots, wantD, 1, true, true); c.dots = wantD; }
      }
      const x0 = geo.cx - half, y0 = geo.cy - half;
      ctx.globalAlpha = 1;
      ctx.drawImage(c.ghost, x0, y0, half * 2, half * 2);
      ctx.globalAlpha = (0.42 + 0.3 * dyn) * (1 - 0.45 * vis.P.mood.lum); // 밝은 배경에서는 하얗게 타지 않게
      ctx.drawImage(c.lit, x0, y0, half * 2, half * 2);
      // 지금 그리고 있는 끝: 빛 구슬
      const [r, th] = this.pos(clamp(mt, 0, this.A.duration));
      const i = clamp(Math.floor(mt * SPS), 0, this.S.n - 1), sz = R * (0.05 + 0.1 * dyn);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(vis._sprite(P.pitchColors[this.S.pc[i]]), geo.cx + Math.cos(th) * r * R - sz / 2, geo.cy + Math.sin(th) * r * R - sz / 2, sz, sz);
      ctx.globalAlpha = 1;
    }
  }

  MV.SoundRing = SoundRing;
})();
