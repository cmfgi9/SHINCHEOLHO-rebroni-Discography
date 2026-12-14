/* Lumen Score — 악보: 소리를 꺼도 멜로디를 눈으로 따라갈 수 있게 그린다
 * 왼쪽 → 오른쪽으로 시간이 흐르고, '지금'은 늘 왼쪽에서 38% 자리. 높이 = 음높이 · 길이 = 숨 · 밝기 = 세기.
 *  - 선만(lines): 부르는 높이를 한 줄의 선으로
 *  - 구절(phrases): 한 숨에 부르는 구절을 옅은 테두리로 묶고, 그 안에 음표 막대
 *  - 마디(bars): 박·마디 격자 위에 음표. 색은 조성 안의 자리(조 안 = 바탕색, 조 밖 = 대비색, 으뜸음 = 흰 심)
 * 모양은 곡의 시각 t만으로 정해진다(난수 없음) — 미리 보기와 내보낸 영상이 같다.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  const toWhite = (c, t) => [c[0] + (255 - c[0]) * t, c[1] + (255 - c[1]) * t, c[2] + (255 - c[2]) * t];
  const mod12 = (m) => ((Math.round(m) % 12) + 12) % 12;
  const pct = (arr, q) => { const s = Float64Array.from(arr).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
  // 정렬된 목록에서 t 이상인 첫 자리
  function lb(arr, t, key) {
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if ((key ? arr[m][key] : arr[m]) < t) lo = m + 1; else hi = m; }
    return lo;
  }
  const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const PLAY = 0.38;        // '지금' 자리 (화면 폭 비율)
  const JOIN = 0.4;         // 이보다 짧게 쉬면 같은 숨 (analysis.js의 구절 기준과 같음)
  const FEW_PITCH = 0.05;   // 구절이 곡의 이 비율보다 짧으면 '음높이가 거의 없는 곡' → 박 격자만

  class Score {
    constructor() { this.A = null; this.mostly = false; }

    setAnalysis(A) {
      this.A = A;
      const N = A.notes, n = N.length;
      let sung = 0;
      for (const x of A.phrases) sung += x.t1 - x.t0; // 북소리도 짧은 음으로 잡힐 수 있어, 이어진 구절만 센다
      this.mostly = n < 8 || sung / A.duration < FEW_PITCH;
      // 세로 범위: 이 곡의 음역에 맞춤 (드물게 튀는 음은 가장자리에 붙인다)
      const ms = N.map((x) => x.midi);
      let lo = n ? pct(ms, 0.02) : 55, hi = n ? pct(ms, 0.98) : 79;
      if (hi - lo < 10) { const c = (hi + lo) / 2; lo = c - 5; hi = c + 5; }
      this.lo = lo - 1; this.hi = hi + 1;
      // 밝기 = 세기: 이 곡 안에서 여린 쪽 5% → 0, 센 쪽 5% → 1
      const vs = N.map((x) => x.vel);
      this.vLo = n ? pct(vs, 0.05) : 0; this.vHi = n ? Math.max(this.vLo + 0.05, pct(vs, 0.95)) : 1;
      // 선만: 큰 떨림은 남기고 잔떨림만 고른 높이 (앞뒤 3칸 가중 평균, 쉬는 곳과 큰 도약은 건너지 않음)
      const p = A.pitch, L = p.length, sm = (this.sm = new Float32Array(L));
      for (let i = 0; i < L; i++) {
        if (Number.isNaN(p[i])) { sm[i] = NaN; continue; }
        let s = p[i], c = 1;
        for (const d of [-1, 1]) for (let k = 1; k <= 3; k++) {
          const v = p[i + d * k], w = 1 - k * 0.2;
          if (v === undefined || Number.isNaN(v) || Math.abs(v - p[i]) > 2.5) break;
          s += v * w; c += w;
        }
        sm[i] = s / c;
      }
      // 구절마다: 들어 있는 음표와 높낮이
      this.phr = A.phrases.map((f) => {
        const a = lb(N, f.t0 - 0.06, 't0');
        let b = a, pl = Infinity, ph = -Infinity;
        while (b < n && N[b].t0 < f.t1) { pl = Math.min(pl, N[b].midi); ph = Math.max(ph, N[b].midi); b++; }
        return b > a ? { t0: Math.min(f.t0, N[a].t0), t1: Math.max(f.t1, N[b - 1].t1), lo: pl, hi: ph } : null;
      }).filter(Boolean);
      const sc = SCALE[A.key.mode] || SCALE.major;
      this.inKey = Array.from({ length: 12 }, (_, pc) => sc.includes((pc - A.key.tonic + 12) % 12));
    }

    /* 자리: 악보 장면은 화면 높이의 64%, 다른 장면 위에 얹으면 29%(41~70%) — 조작판이 보이든 숨든 같은 자리 */
    geo(vis) {
      const W = vis.W, H = vis.H, big = vis.preset === 'score';
      const top = H * (big ? 0.12 : 0.41), bot = H * (big ? 0.76 : 0.7), pad = (bot - top) * 0.08;
      const span = clamp(4.4 + 3.3 * (W / H), 5.5, 11); // 한 화면에 보이는 시간(초): 세로 6.3 · 정사각 7.7 · 가로 10.3
      const lo = this.lo, hi = this.hi, y0 = bot - pad, h = bot - top - 2 * pad;
      return {
        big, top, bot, playX: W * PLAY, pps: W / span, row: h / (hi - lo), k: Math.min(W, H) / 800,
        Y: (m) => y0 - clamp((m - lo) / (hi - lo), 0, 1) * h,
      };
    }

    _level(v) { return clamp((v - this.vLo) / (this.vHi - this.vLo), 0, 1); }
    // 조 밖의 음: 바탕색의 반대쪽 색 (배경이 바뀌면 함께 바뀜)
    _contrast(P) {
      const key = P.primary.join();
      if (this._ck !== key) {
        this._ck = key;
        const [h, s] = MV.color.rgb2hsl(...P.primary);
        this._cc = MV.color.hsl2rgb(h + 165, Math.max(0.6, s), 0.66);
      }
      return this._cc;
    }

    draw(vis, t, g, s, dt, dyn) {
      const ctx = vis.ctx, mode = vis.scoreDensity;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      this._shade(vis, g);
      if (this.mostly) this._grid(vis, t, g, true);
      else {
        if (mode === 'bars') this._grid(vis, t, g, true);
        else if (mode === 'phrases' && g.big) this._grid(vis, t, g, false);
        if (mode === 'lines') this._lines(vis, t, g);
        else this._notes(vis, t, g, mode === 'bars');
      }
      this._playhead(vis, g);
      if (!this.mostly) this._orb(vis, t, g, s, dt, dyn);
      ctx.restore();
    }

    // 악보 뒤의 옅은 그늘 — 얼굴·하늘처럼 밝은 배경에서도 음이 읽히게 (악보는 '밝은 곳 피하기'로 덜어 내지 않는다)
    _shade(vis, g) {
      const ctx = vis.ctx, P = vis.P, e = vis.H * 0.07, y0 = g.top - e, h = g.bot - g.top + 2 * e;
      const a = ((g.big ? 0.12 : 0.34) + 0.38 * clamp((P.mood.lum - 0.15) / 0.5, 0, 1)) * (1 - 0.35 * vis.bgK); // 배경을 밝게 볼 때는 그늘도 조금 걷는다
      const gr = ctx.createLinearGradient(0, y0, 0, y0 + h);
      for (const [q, v] of [[0, 0], [0.08, 0.3], [0.2, 0.9], [0.5, 1], [0.8, 0.9], [0.92, 0.3], [1, 0]]) gr.addColorStop(q, rgba(P.shadow, a * v));
      ctx.fillStyle = gr;
      ctx.fillRect(0, y0, vis.W, h);
    }

    /* 박·마디 격자. full = 마디 첫 박은 긴 선, 나머지 박은 짧은 눈금. 아니면(악보 장면의 구절) 아래 가장자리 눈금만 */
    _grid(vis, t, g, full) {
      const ctx = vis.ctx, A = this.A, P = vis.P, B = A.beats, X = (u) => g.playX + (u - t) * g.pps;
      const tA = t - g.playX / g.pps, tB = t + (vis.W - g.playX) / g.pps, H = g.bot - g.top, lw = Math.max(1, 1.4 * g.k);
      if (full && !this.mostly) { // 으뜸음 자리: 노래가 돌아오는 집
        ctx.strokeStyle = rgba(P.highlight, 0.13);
        ctx.lineWidth = Math.max(1, g.k);
        ctx.setLineDash([2 * lw, 7 * lw]);
        ctx.beginPath();
        for (let m = Math.ceil(this.lo); m <= this.hi; m++) if (mod12(m) === A.key.tonic) { ctx.moveTo(0, g.Y(m)); ctx.lineTo(vis.W, g.Y(m)); }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (full) { // 지금 마디
        let i = lb(B, t + 1e-6) - 1;
        while (i >= 0 && !A.downbeat[i]) i--;
        let j = i + 1;
        while (j < B.length && !A.downbeat[j]) j++;
        if (i >= 0 && j < B.length) {
          const gr = ctx.createLinearGradient(0, g.top, 0, g.bot);
          gr.addColorStop(0, rgba(P.highlight, 0));
          gr.addColorStop(0.5, rgba(P.highlight, 0.06));
          gr.addColorStop(1, rgba(P.highlight, 0));
          ctx.fillStyle = gr;
          ctx.fillRect(X(B[i]), g.top, (B[j] - B[i]) * g.pps, H);
        }
      }
      for (let i = lb(B, tA); i < B.length && B[i] <= tB; i++) {
        const x = X(B[i]), first = A.downbeat[i], hit = B[i] <= t ? Math.exp(-(t - B[i]) * 5) : 0; // 지나는 순간 잠깐 밝아짐
        ctx.fillStyle = rgba(P.highlight, (full ? (first ? 0.3 : 0.34) : first ? 0.34 : 0.18) + 0.5 * hit);
        if (full && first) ctx.fillRect(x - lw / 2, g.top, lw, H);
        else {
          let h = H * (full ? 0.07 : first ? 0.035 : 0.018);
          if (this.mostly) h = H * (0.1 + 0.5 * A.energy[clamp(Math.round((B[i] - A.offO) * A.fpsO), 0, A.energy.length - 1)]); // 노래가 없으면 눈금 길이 = 그 박의 세기
          ctx.fillRect(x - lw / 2, g.bot - h, lw, h);
        }
      }
    }

    /* 선만: 부르는 높이 그대로 한 줄. 같은 숨 안에서 쉬는 자리는 가는 선으로 잇는다 */
    _lines(vis, t, g) {
      const ctx = vis.ctx, A = this.A, P = vis.P, sm = this.sm, f = A.fpsP, off = A.offP;
      const X = (u) => g.playX + (u - t) * g.pps;
      const i0 = clamp(Math.floor((t - g.playX / g.pps - off) * f) - 1, 0, sm.length - 1), i1 = clamp(Math.ceil((t + (vis.W - g.playX) / g.pps - off) * f) + 1, 0, sm.length - 1);
      const w = Math.max(1.8, (g.big ? 6.4 : 4.4) * g.k);
      const paths = new Map(), link = new Path2D();
      const glow = []; // 번지는 빛 자리
      let li = -1; // 마지막으로 소리가 있던 칸
      for (let i = i0; i <= i1; i++) {
        if (Number.isNaN(sm[i])) continue;
        const u = i / f + off, x = X(u), y = g.Y(sm[i]);
        if (li >= 0) {
          const pu = li / f + off, px = X(pu), py = g.Y(sm[li]);
          if (li === i - 1 && Math.abs(sm[i] - sm[li]) < 4) {
            const io = clamp(Math.round((u - A.offO) * A.fpsO), 0, A.dyn.length - 1), lv = Math.round(this._level(A.dyn[io]) * 4);
            const who = vis.whoAt(i), key = Math.round(sm[i]) * 100 + lv * 10 + (u <= t ? 1 : 0) + (who ? A.who[i] * 1e5 : 0);
            let pt = paths.get(key);
            if (!pt) paths.set(key, (pt = { path: new Path2D(), m: Math.round(sm[i]), who, lv: lv / 4, past: u <= t, last: -1 }));
            if (pt.last !== li) pt.path.moveTo(px, py);
            pt.path.lineTo(x, y);
            pt.last = i;
            if (i & 1) glow.push([x, y, pt.m, lv / 4, u <= t, who]);
          } else if (u - pu < JOIN) { link.moveTo(px, py); link.bezierCurveTo((px + x) / 2, py, (px + x) / 2, y, x, y); }
        }
        li = i;
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      ctx.strokeStyle = rgba(P.highlight, 0.28);
      ctx.lineWidth = Math.max(1, w * 0.3);
      ctx.stroke(link);
      ctx.globalCompositeOperation = 'lighter';
      const gs = w * 6;
      for (const [x, y, m, lv, old, who] of glow) {
        ctx.globalAlpha = (old ? 0.13 : 0.05) * (0.4 + 0.6 * lv);
        ctx.drawImage(vis._sprite(this._hue(vis, m, who)), x - gs / 2, y - gs / 2, gs, gs);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      for (const o of paths.values()) {
        const col = this._hue(vis, o.m, o.who), a = (o.past ? 1 : 0.72) * (0.55 + 0.45 * o.lv);
        ctx.strokeStyle = rgba(o.past ? toWhite(col, 0.25) : col, a);
        ctx.lineWidth = w;
        ctx.stroke(o.path);
      }
    }

    // 공감각 색 (공감각을 끄면 음이름 색 그대로)
    _hue(vis, m, who) { return vis.noteCol(m, who); }

    /* 구절·마디: 음표 막대 */
    _notes(vis, t, g, bars) {
      const ctx = vis.ctx, A = this.A, P = vis.P, N = A.notes, X = (u) => g.playX + (u - t) * g.pps;
      const past = g.playX / g.pps, fut = (vis.W - g.playX) / g.pps, tA = t - past, tB = t + fut;
      const h = clamp(g.row * 0.74, 5.5 * g.k, (g.big ? 24 : 17) * g.k), r = h / 2;
      if (!bars) { // 숨: 옅은 테두리, 지금 부르는 구절은 숨이 차오르듯 채워진다
        const px = Math.min(0.14 * g.pps, h * 1.1), py = h * 1.5;
        for (const f of this.phr) {
          if (f.t1 < tA - 0.5) continue;
          if (f.t0 > tB + 0.5) break;
          const x = X(f.t0) - px, w = (f.t1 - f.t0) * g.pps + 2 * px, y = g.Y(f.hi) - py, hh = g.Y(f.lo) + py - y;
          const now = t >= f.t0 && t <= f.t1, q = now ? 1 : f.t1 < t ? 0.45 : 0.6;
          ctx.beginPath();
          ctx.roundRect(x, y, w, hh, Math.min(hh / 2, w / 2, 20 * g.k));
          if (now && g.playX > x + 1) {
            const gr = ctx.createLinearGradient(x, 0, g.playX, 0);
            gr.addColorStop(0, rgba(P.highlight, 0));
            gr.addColorStop(1, rgba(P.highlight, 0.11));
            ctx.save();
            ctx.clip();
            ctx.fillStyle = gr;
            ctx.fillRect(x, y, g.playX - x, hh);
            ctx.restore();
          }
          ctx.strokeStyle = rgba(P.highlight, 0.36 * q);
          ctx.lineWidth = Math.max(1, 1.2 * g.k);
          ctx.stroke();
        }
      }
      const a0 = Math.max(0, lb(N, tA - 12, 't0')), list = [];
      for (let i = a0; i < N.length && N[i].t0 <= tB; i++) if (N[i].t1 >= tA - 0.5) list.push(i);
      // 음에서 음으로 넘어가는 길
      ctx.strokeStyle = rgba(P.highlight, 0.3);
      ctx.lineWidth = Math.max(1, 1.3 * g.k);
      ctx.beginPath();
      for (const i of list) {
        const a = N[i], b = N[i + 1];
        if (!b || b.t0 - a.t1 > JOIN) continue;
        const x0 = X(a.t1) - r * 0.6, x1 = X(b.t0) + r * 0.6, y0 = g.Y(a.midi), y1 = g.Y(b.midi), c = Math.max(r, (x1 - x0) / 2);
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x0 + c, y0, x1 - c, y1, x1, y1);
      }
      ctx.stroke();
      const cap = (x, y, w, hh) => { ctx.beginPath(); ctx.roundRect(x, y - hh / 2, Math.max(w, hh), hh, hh / 2); ctx.fill(); };
      // 막대는 시작이 또렷하고 끝으로 갈수록 옅다 — 같은 높이를 거듭 불러도 음이 나뉘어 보인다
      const fade = (x, w, c, a) => {
        const gr = ctx.createLinearGradient(x, 0, x + Math.max(w, h), 0);
        gr.addColorStop(0, rgba(c, a));
        gr.addColorStop(1, rgba(c, a * 0.58));
        return gr;
      };
      for (const i of list) {
        const n = N[i], pc = mod12(n.midi), lv = this._level(n.vel), y = g.Y(n.midi), x0 = X(n.t0), x1 = X(n.t1);
        const col = bars ? (this.inKey[pc] ? P.primary : this._contrast(P)) : this._hue(vis, n.midi, n.who);
        const b = 0.55 + 0.45 * lv; // 밝기 = 세기
        let a;
        if (n.t0 > t || n.t1 < t) { // 막대 둘레에 번지는 빛
          const gl = h * (1.5 + 0.9 * lv);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = (n.t0 > t ? 0.16 : 0.3 * (1 - clamp((t - n.t1) / past, 0, 1))) * b;
          ctx.drawImage(vis._sprite(col), x0 - gl * 0.7, y - gl, Math.max(h, x1 - x0) + gl * 1.4, gl * 2);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
        if (n.t0 > t) { // 다가오는 음
          a = (0.68 + 0.2 * Math.pow(1 - clamp((n.t0 - t) / fut, 0, 1), 1.5)) * b;
          ctx.fillStyle = fade(x0, x1 - x0, col, a);
          cap(x0, y, x1 - x0, h);
        } else if (n.t1 >= t) { // 지금 부르는 음: 부른 만큼 빛난다
          a = 1;
          ctx.fillStyle = rgba(col, 0.5 * b + 0.1);
          cap(x0, y, x1 - x0, h);
          const w = Math.max(h, g.playX - x0), gl = h * (2.6 + 1.6 * lv);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.35 + 0.4 * lv;
          ctx.drawImage(vis._sprite(col), x0 - gl * 0.6, y - gl, w + gl * 1.2, gl * 2);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = rgba(toWhite(col, 0.3), 1);
          cap(x0, y, w, h * 1.12);
        } else { // 지나간 음: 자리에 남아 천천히 옅어진다
          a = (1 - 0.5 * clamp((t - n.t1) / past, 0, 1)) * b;
          ctx.fillStyle = fade(x0, x1 - x0, toWhite(col, 0.12), a);
          cap(x0, y, x1 - x0, h);
        }
        if (bars && pc === A.key.tonic) { // 으뜸음: 흰 심
          const ih = h * 0.42;
          ctx.fillStyle = rgba([255, 255, 255], Math.min(1, a * 1.15));
          cap(x0 + (h - ih) / 2, y, Math.max(h, x1 - x0) - (h - ih), ih);
        }
        const since = t - n.t0; // 음이 시작되는 순간의 빛
        if (since >= 0 && since < 0.9) {
          const sz = h * (4 + 5 * lv);
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.75 * Math.exp(-since * 5.5) * b;
          ctx.drawImage(vis._sprite(col), g.playX - sz / 2, y - sz / 2, sz, sz);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
      }
    }

    _playhead(vis, g) {
      const ctx = vis.ctx, P = vis.P, w = Math.max(1, 1.5 * g.k);
      const gr = ctx.createLinearGradient(0, g.top, 0, g.bot);
      gr.addColorStop(0, rgba(P.highlight, 0));
      gr.addColorStop(0.2, rgba(P.highlight, 0.5));
      gr.addColorStop(0.8, rgba(P.highlight, 0.5));
      gr.addColorStop(1, rgba(P.highlight, 0));
      ctx.fillStyle = gr;
      ctx.fillRect(g.playX - w / 2, g.top, w, g.bot - g.top);
    }

    // 지금 부르는 높이: 빛 구슬 (별자리로 가는 실도 이 자리에서 나간다 → vis.orb를 함께 쓴다)
    _orb(vis, t, g, s, dt, dyn) {
      const ctx = vis.ctx, o = vis.orb, m = this.sm[s.ip], on = !Number.isNaN(m), ty = on ? g.Y(m) : o.y;
      if (!o.init) { o.y = ty; o.init = true; }
      o.y += (ty - o.y) * Math.min(1, dt * 18);
      o.a += ((on ? 0.4 + 0.6 * s.conf : 0) - o.a) * Math.min(1, dt * 8);
      if (o.a < 0.02) return;
      const col = on && vis.scoreDensity !== 'bars' ? this._hue(vis, m, vis.whoAt(s.ip)) : vis.P.primary;
      const sz = g.k * (g.big ? 62 + 70 * dyn : 44 + 50 * dyn) * (0.6 + 0.4 * o.a), c = sz * 0.36;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = o.a;
      ctx.drawImage(vis._sprite(col), g.playX - sz / 2, o.y - sz / 2, sz, sz);
      ctx.drawImage(vis._sprite(toWhite(col, 0.7)), g.playX - c / 2, o.y - c / 2, c, c);
      ctx.globalAlpha = 1;
    }
  }

  MV.Score = Score;
})();
