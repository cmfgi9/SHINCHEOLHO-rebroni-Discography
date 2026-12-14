/* Lumen Score — 악기마다 제 빛: 스템에서 들은 악기들을 그린다 (층 band, 스템을 넣은 곡에서만)
 * 악기마다 소리의 성질을 닮은 자리와 움직임이 있다 —
 *  - 베이스: 화면 맨 아래의 굵은 줄이 떨린다. 낮은 음은 길고 느긋한 물결, 높은 음은 짧은 물결
 *  - 건반·기타: 음 하나가 빛방울 하나. 낮은 음은 왼쪽, 높은 음은 오른쪽에서 떠오른다(건반을 앞에 둔 것처럼)
 *  - 신스·현: 하늘의 오로라. 지금 울리는 화음의 자리만 밝아져, 화음이 바뀌면 커튼이 옮겨 간다
 *  - 코러스·관악·금관: 멜로디와 같은 높이 눈금 위의 가는 메아리 줄. 노래가 쉴 때 멜로디를 이어받으면 큰 리본으로(render.js)
 *  - 드럼·퍼커션: 실제로 친 자리가 박의 물결·불꽃·반짝임이 된다(render.js의 _events)
 * 빛방울과 메아리 줄은 시간만으로 정해진다. 오로라·베이스의 부드러운 옮겨 감만 프레임마다 쌓인다(난수 없음)
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  const hash = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  const DROP = 2.4; // 빛방울이 떠 있는 시간(초)

  // 악기의 색: 배경에서 뽑은 주된 색에서 악기마다 정해진 각도만큼 돌린 색. 흐린 배경에서도 서로 구별되게 채도를 조금 지킨다
  MV.bandColor = function (P, role) {
    const S = MV.STEMS[role];
    if (S.kind === 'hit') return P.highlight;
    if (role === 'vox') return P.accent;
    const [h, s] = MV.color.rgb2hsl(...P.primary);
    return MV.color.hsl2rgb((((h + S.hue) % 360) + 360) % 360, clamp(s, 0.5, 0.82), 0.68).map(Math.round);
  };

  MV.BandLight = class {
    constructor() { this.A = null; this.reset(); }
    setAnalysis(A) {
      this.A = A;
      this.span = new Map(); // 빛방울의 가로 자리: 그 악기가 쓰는 음역
      if (A && A.band) for (const p of A.band.parts) if (p.notes && p.notes.length) {
        const m = p.notes.flatMap((n) => n.midi).sort((a, b) => a - b), q = (k) => m[Math.floor(k * (m.length - 1))];
        this.span.set(p, [q(0.03) - 2, Math.max(q(0.97) + 2, q(0.03) + 14)]);
      }
      this.reset();
    }
    reset() { this.halves = 0; this.curtain = new Map(); this.lastT = -1; }
    // 지금 그 악기가 얼마나 들리나 (0~1)
    level(p, t) { const A = this.A; return p.lv ? p.lv[clamp(Math.round((t - A.offO) * A.fpsO), 0, p.lv.length - 1)] : 0; }
    shown(p) { return !p.quiet && !(this.A.band.off && this.A.band.off.has(p.role)); }

    // 프레임마다 한 번: 천천히 옮겨 가는 것들
    step(t, dt) {
      if (t < this.lastT || t - this.lastT > 0.6) this.reset();
      const snap = this.lastT < 0;
      this.lastT = t;
      for (const p of this.A.band.parts) {
        if (!this.shown(p)) continue;
        if (p.kind === 'bass') {
          const m = p.line[clamp(Math.round((t - p.offL) * p.fpsL), 0, p.line.length - 1)];
          if (m > 0) { const h = 2.5 + clamp(m - 26, 0, 34) * 0.16; this.halves = this.halves ? this.halves + (h - this.halves) * Math.min(1, dt * 9) : h; }
        } else if (p.kind === 'pad' && p.chroma) {
          let c = this.curtain.get(p);
          if (!c) this.curtain.set(p, (c = new Float32Array(12)));
          const i = clamp(Math.round((t - p.offC) * p.fpsC), 0, p.chroma.length / 12 - 1), k = snap ? 1 : Math.min(1, dt * 2.2);
          for (let q = 0; q < 12; q++) { const v = p.chroma[i * 12 + q]; c[q] += (v * v - c[q]) * k; }
        }
      }
    }

    draw(vis, t, geo) {
      const ctx = vis.ctx;
      ctx.lineCap = ctx.lineJoin = 'round';
      this._sky(vis, t);
      for (const p of this.A.band.parts) {
        if (!this.shown(p)) continue;
        const col = vis.bandCol(p.role);
        if (p.kind === 'bass') this._string(vis, p, col, t, geo);
        else if (p.kind === 'drop') this._drops(vis, p, col, t, geo);
        else if (p.kind === 'echo' && (vis.layers.melody || vis.layers.score)) this._echo(vis, p, col, t, geo);
      }
      ctx.globalAlpha = 1;
    }

    _streak(vis, col) { // 오로라 한 가닥: 아래쪽이 가장 밝고 위로 길게 풀리는 빛. 네 가장자리는 모두 0으로
      const key = 'aurora' + col.join(',');
      let s = vis.sprites.get(key);
      if (s) return s;
      s = document.createElement('canvas');
      s.width = 48; s.height = 160;
      const g = s.getContext('2d'), d = g.createImageData(48, 160);
      for (let y = 0; y < 160; y++) for (let x = 0; x < 48; x++) {
        const u = (x - 23.5) / 24, v = y / 159, e = v < 0.7 ? v / 0.7 : (1 - v) / 0.3, a = Math.exp(-u * u * 3) * (1 - u * u) * e * e * (3 - 2 * e), i = (y * 48 + x) * 4;
        for (let k = 0; k < 3; k++) d.data[i + k] = col[k];
        d.data[i + 3] = 255 * a;
      }
      g.putImageData(d, 0, 0);
      vis.sprites.set(key, s);
      return s;
    }
    // 오로라는 넓고 부드러워서 4분의 1 크기로 그린 뒤 한 번에 키워 얹는다 (화면 전체를 여러 번 덧칠하지 않게)
    _sky(vis, t) {
      const pads = this.A.band.parts.filter((p) => p.kind === 'pad' && this.shown(p) && this.level(p, t) > 0.015);
      if (!pads.length) return;
      const W = vis.W, H = vis.H, w = Math.ceil(W / 4), h = Math.ceil(H * 0.155), cv = this.skyCv || (this.skyCv = document.createElement('canvas')); // 하늘 = 화면 위쪽 62%
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const g = cv.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      g.setTransform(w / W, 0, 0, w / W, 0, 0);
      pads.forEach((p, i) => this._aurora(g, vis, p, vis.bandCol(p.role), t, i));
      vis.ctx.globalAlpha = 1;
      vis.ctx.drawImage(cv, 0, 0, W, (h * W) / w);
    }
    _aurora(ctx, vis, p, col, t, row) {
      const c = this.curtain.get(p), lv = Math.pow(this.level(p, t), 0.6); // 뒤에 잔잔히 깔리는 소리라 작은 소리도 보이게
      if (lv < 0.08 || !c) return;
      const W = vis.W, H = vis.H, s = this._streak(vis, col), n = 48, w = (W / n) * 5, m = vis.mt, ph = row * 2.1;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, f = Math.floor(u * 12), pc = (f * 7) % 12, nx = ((f + 1) * 7) % 12, q = u * 12 - f; // 가로 = 5도권 순서의 12음
        const on = c[pc] * (1 - q) + c[nx] * q;
        const a = lv * (0.3 + 0.7 * on) * (0.62 + 0.38 * Math.sin(i * 0.8 + m * 0.5 + ph));
        const h = H * (0.24 + 0.2 * lv) * (0.8 + 0.2 * Math.sin(i * 0.6 - m * 0.35 + ph)), y = H * (0.34 + 0.04 * row) + H * 0.045 * Math.sin(u * 7 + m * 0.28 + ph);
        ctx.globalAlpha = Math.min(0.5, 0.26 * a);
        ctx.drawImage(s, u * W - w / 2 + W * 0.012 * Math.sin(m * 0.4 + i), y - h * 0.8, w, h);
      }
    }

    _string(vis, p, col, t, geo) {
      const lv = this.level(p, t);
      if (lv < 0.02) return;
      const ctx = vis.ctx, W = vis.W, H = vis.H, y0 = H * 0.955, amp = H * 0.034 * Math.pow(lv, 0.8), k = (this.halves || 4) * Math.PI, n = 96;
      const g = ctx.createLinearGradient(0, H, 0, H * 0.86);
      g.addColorStop(0, rgba(col, 0.2 * lv)); g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.86, W, H * 0.14);
      // 튕긴 줄: 양 끝을 잡고 떨리는 물결. 눈에 남는 잔상(떨리는 폭)을 옅게 채우고, 그 안에서 지금의 줄이 오르내린다
      const wave = (u) => Math.sin(u * k) * Math.pow(Math.sin(u * Math.PI), 0.6);
      ctx.beginPath();
      for (let i = 0; i <= n; i++) ctx.lineTo((i / n) * W, y0 - amp * Math.abs(wave(i / n)));
      for (let i = n; i >= 0; i--) ctx.lineTo((i / n) * W, y0 + amp * Math.abs(wave(i / n)));
      ctx.fillStyle = rgba(col, 0.1 + 0.16 * lv);
      ctx.fill();
      const now = Math.cos(t * TAU * 2.4) * 0.8 + Math.cos(t * TAU * 3.7) * 0.2;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) ctx.lineTo((i / n) * W, y0 + amp * wave(i / n) * now);
      for (const [w, a] of [[12, 0.1], [5, 0.26], [1.6, 0.8]]) { ctx.strokeStyle = rgba(w < 2 ? MV.color.mixRGB(col, [255, 255, 255], 0.45) : col, a * (0.2 + 0.8 * lv)); ctx.lineWidth = geo.u * w * (0.5 + 0.8 * lv); ctx.stroke(); }
    }

    _drops(vis, p, col, t, geo) {
      const N = p.notes, [lo, hi] = this.span.get(p) || [48, 84], ctx = vis.ctx, W = vis.W, H = vis.H, sp = vis._sprite(col, 'star'), glow = vis._sprite(col);
      let i = 0, z = N.length;
      while (i < z) { const m = (i + z) >> 1; if (N[m].t < t - DROP) i = m + 1; else z = m; }
      for (; i < N.length && N[i].t <= t; i++) {
        const n = N[i], age = (t - n.t) / DROP, lv = clamp(this.level(p, n.t + 0.05) * 1.3, 0, 1) * (0.45 + 0.55 * n.s);
        n.midi.forEach((m, j) => {
          const r = hash(i * 3 + j), x = W * (0.06 + 0.88 * clamp((m - lo) / (hi - lo), 0, 1)) + Math.sin(age * 3 + r * 6) * 6 * geo.u;
          const y = H * (0.9 - 0.02 * r) - H * (0.16 + 0.1 * r) * (1 - Math.pow(1 - age, 2)), a = lv * Math.pow(1 - age, 1.6) * (j ? 0.6 : 1);
          const sz = geo.u * (20 + 40 * lv) * (1 - 0.45 * age);
          ctx.globalAlpha = a;
          ctx.drawImage(sp, x - sz / 2, y - sz / 2, sz, sz);
          if (age < 0.16) { const q = age / 0.16, g = sz * (1.6 + 1.6 * q); ctx.globalAlpha = 0.7 * lv * (1 - q); ctx.drawImage(glow, x - g / 2, y - g / 2, g, g); } // 누르는 순간
        });
      }
    }

    _echo(vis, p, col, t, geo) {
      const A = this.A, V = p.V, past = 3.4, X = (u) => geo.playX + (u - t) * geo.pps, me = A.band.parts.indexOf(p) + 1, ctx = vis.ctx;
      const i0 = Math.max(0, Math.floor((t - past - V.offP) * V.fpsP)), i1 = Math.min(V.pitch.length - 1, Math.floor((t - V.offP) * V.fpsP));
      const y = (m) => clamp(geo.Y(m), vis.H * 0.06, vis.H * 0.76), step = 2;
      for (let i = i0; i + step <= i1; i += step) {
        const a = V.pitch[i], b = V.pitch[i + step], u = i / V.fpsP + V.offP;
        if (!(a > 0) || !(b > 0) || Math.abs(a - b) > 3 || (A.who && A.who[i] === me)) continue; // 멜로디를 이어받은 동안은 큰 리본이 대신한다
        const lv = this.level(p, u);
        if (lv < 0.05) continue;
        ctx.strokeStyle = rgba(col, Math.pow(1 - (t - u) / past, 1.4) * (0.15 + 0.6 * lv));
        ctx.lineWidth = geo.u * (1 + 4.5 * lv);
        ctx.beginPath();
        ctx.moveTo(X(u), y(a) - (t - u) * 9);
        ctx.lineTo(X((i + step) / V.fpsP + V.offP), y(b) - (t - u - step / V.fpsP) * 9);
        ctx.stroke();
      }
      const m = V.pitch[i1], lv = this.level(p, t);
      if (m > 0 && lv > 0.05 && !(A.who && A.who[i1] === me)) {
        const sz = geo.u * (26 + 50 * lv);
        ctx.globalAlpha = 0.25 + 0.65 * lv;
        ctx.drawImage(vis._sprite(col), geo.playX - sz / 2, y(m) - sz / 2, sz, sz);
        ctx.globalAlpha = 1;
      }
    }
  };
})();
