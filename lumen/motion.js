/* Lumen Score — 움직임 (부드럽게 · 박 · 마디)
 * 장식(카메라·입자·성운의 숨·나이테·유체·우주)이 따르는 '움직임 시간'을 만든다.
 *  - 부드럽게: 움직임 시간 = 곡 시각 그대로 (예전 영상과 같다)
 *  - 박:   박에서 빠르게 나아가고 다음 박까지 천천히. 박 자리에서는 언제나 곡 시각과 정확히 같아 어긋나 쌓이지 않는다
 *  - 마디: 큰 움직임은 마디 첫 박에만. 다음 첫 박으로 숨을 들이쉬듯 차오르고, 절정의 첫 박에서 한 번 크게 터진다
 * 음표·가사·손짓은 이 시간을 쓰지 않는다 — 어느 모드에서나 제 시각 그대로.
 * 모든 값은 곡 시각 t만으로 정해진다(미리 보기 = 내보낸 영상).
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function lb(arr, t, key) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((key ? arr[m][key] : arr[m]) < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  // 한 칸(박 또는 마디) 안의 나아감: K = 첫머리에 몰리는 정도, S = 끝까지 남는 느린 흐름의 비율 (멈추지 않는다)
  const SHAPE = {
    strong: { K: 6, S: 0.25 },   // 박 모드의 마디 첫 박
    weak: { K: 4.5, S: 0.4 },    // 박 모드의 나머지 박
    bar: { K: 5.5, S: 0.22 },    // 마디 모드
  };
  const ease = (u, s) => s.S * u + ((1 - s.S) * (1 - Math.exp(-s.K * u))) / (1 - Math.exp(-s.K));
  const GAP = 1.6; // 다음 칸이 보통 간격의 이 배보다 멀면 쉬는 곳 — 한 칸만 움직이고 그 뒤는 고르게 흐른다

  class Motion {
    constructor() { this.mode = 'smooth'; this.A = null; this.grids = null; }

    setAnalysis(A) {
      this.A = A;
      this.grids = null;
      if (!A || !A.hasBeat || A.beats.length < 4) return;
      const bars = A.beats.filter((_, k) => A.downbeat[k]);
      this.grids = {
        beat: this._grid(A.beats, (k) => A.downbeat[k]),
        bar: bars.length >= 2 ? this._grid(bars, () => true) : null,
      };
      /* 터지는 순간은 마디 첫 박에 맞춘다. 구간 경계는 거의 언제나 이미 첫 박이지만, 박을 고친 곡에서는 조금 어긋날 수 있다.
       * 마디 모드는 이 곡의 절정(하나뿐) 첫 박에서만 크게, 나머지는 작게 */
      const snap = (t, T) => { const k = lb(T, t), a = T[k - 1], b = T[k]; const n = a === undefined ? b : b === undefined ? a : t - a <= b - t ? a : b; return Math.abs(n - t) < 1.2 ? n : t; };
      const top = A.sections.find((s) => s.climax), D = A.drops.slice();
      if (top && top.t0 > 1 && !D.some((d) => d.t === top.t0)) { D.push({ t: top.t0, s: 1 }); D.sort((a, b) => a.t - b.t); } // 앞 구간이 짧아 차오름이 없던 절정도 터지게
      const T = bars.length ? bars : A.beats, isTop = (d) => !!top && d.t === top.t0;
      this.dropsOf = {
        beat: A.drops.map((d) => ({ t: snap(d.t, T), s: d.s, t0: d.t })),
        bar: D.map((d) => ({ t: snap(d.t, T), s: isTop(d) ? 1.35 : d.s * 0.5, t0: d.t, big: isTop(d) })),
      };
    }
    _grid(T, strong) {
      const n = T.length, d = [];
      for (let k = 1; k < n; k++) d.push(T[k] - T[k - 1]);
      const med = d.slice().sort((a, b) => a - b)[d.length >> 1];
      return { T, med, len: T.map((_, k) => (k + 1 < n && d[k] < GAP * med ? d[k] : med)), strong: T.map((_, k) => !!strong(k)) };
    }

    // 지금 따르는 격자 (부드럽게이거나 박을 못 찾은 곡이면 null)
    get grid() { return this.mode === 'smooth' || !this.grids ? null : this.grids[this.mode]; }
    get on() { return !!this.grid; }
    can(mode) { return mode === 'smooth' || !!(this.grids && this.grids[mode]); } // 이 곡에서 쓸 수 있는 움직임인지
    get bar() { return this.mode === 'bar' && this.on; }

    // 시각 t가 든 칸: { u 0..1, len, strong } — 칸 밖(첫 박 앞·쉬는 곳)이면 null
    _cell(t) {
      const g = this.grid;
      if (!g) return null;
      const k = lb(g.T, t + 1e-6) - 1;
      if (k < 0) return null;
      const u = (t - g.T[k]) / g.len[k];
      return u < 1 ? { k, u, t0: g.T[k], len: g.len[k], strong: g.strong[k] } : null;
    }
    _shape(c) { return this.mode === 'bar' ? SHAPE.bar : c.strong ? SHAPE.strong : SHAPE.weak; }

    // 움직임 시간. cap을 주면 곡 시각보다 앞서는 폭을 그 초 안으로 줄인다(카메라가 '지금'을 지나치지 않게)
    at(t, cap) {
      const c = this._cell(t);
      if (!c) return t;
      const s = this._shape(c), lead = (ease(c.u, s) - c.u) * c.len;
      if (!cap) return t + lead;
      const um = Math.log(s.K / (1 - Math.exp(-s.K))) / s.K; // 가장 앞서는 자리
      const top = (ease(um, s) - um) * c.len;
      return t + lead * Math.min(1, cap / top);
    }
    // 칸 머리에서 1 → 금세 0 (센 박 1, 보통 박 0.55)
    kick(t) { const c = this._cell(t); return c ? (c.strong ? 1 : 0.55) * Math.exp(-c.u * c.len * 6) : 0; }
    // 다음 칸으로 차오르는 숨 0..1 (마디 모드는 깊게, 박 모드는 얕게)
    inhale(t) { const c = this._cell(t); return c ? (this.mode === 'bar' ? 1 : 0.4) * c.u * c.u * c.u : 0; }
    // 칸마다 카메라가 옮겨 가는 자리 (마디 모드): 이전 자리 → 새 자리로 첫 박에 훌쩍
    pan(t) {
      const g = this.grid, k = g ? lb(g.T, t + 1e-6) - 1 : -1;
      if (k < 0) return [0, 0]; // 첫 박 앞은 가운데. 쉬는 곳에서는 마지막 자리에 머문다
      const p = (i) => (i < 0 ? [0, 0] : [Math.cos(i * 2.4), Math.sin(i * 2.4)]), a = p(k - 1), b = p(k), e = 1 - Math.exp(-(t - g.T[k]) * 4.5);
      return [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e];
    }
    // 절정 직전 차오름과 터지는 순간 — 격자에 맞춘 것
    get drops() { return this.on ? this.dropsOf[this.mode] : this.A.drops; }
    build(t, io) {
      const A = this.A;
      if (!this.on) return A.build[io];
      const D = this.drops, k = lb(D, t + 1e-6, 't'), d = D[k];
      if (k > 0 && t < D[k - 1].t0) return 0; // 앞당겨 터졌으면 그 뒤로는 차오르지 않는다
      const sh = d && d.t - t < 9 ? d.t0 - d.t : 0; // 터지는 순간을 옮긴 만큼 차오름도 같이 옮긴다
      return A.build[clamp(Math.round((t + sh - A.offO) * A.fpsO), 0, A.build.length - 1)];
    }
  }

  MV.Motion = Motion;
  MV.MOTIONS = ['smooth', 'beat', 'bar'];
})();
