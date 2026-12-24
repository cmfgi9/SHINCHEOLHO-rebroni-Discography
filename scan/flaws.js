/* Rebroni 음원 스캐너 — 들어 볼 만한 고음 결함 찾기 (순수 자바스크립트, Worker에서 실행)
 *  - holes : 센 압축 등으로 고음이 잘게 빠진 곳. 주변보다 10dB 넘게 꺼진 칸의 비율(%)을 1초마다 잰다
 *  - rings : 고음 한 자리가 3초쯤 꺼지지 않고 솟아 있는 곳. 높은 음의 배음이면 harmonic으로 표시한다
 * 문턱값은 실제 발매곡, 울림을 일부러 넣은 곡, 여러 비트레이트로 압축한 곡으로 맞췄다.
 * 좌우로 번갈아 치는 편곡·치찰음은 믿을 만하게 가르지 못해 다루지 않는다. 누가 만든 소리인지도 판단하지 않는다.
 */
(function (root) {
  "use strict";
  const LO = 4500, HI = 13500;
  const HOLE = 5, HOLE_WIDE = 0.08; // 한 곳의 문턱(%), 곡 전체 문제로 보는 비율
  const RING = 8.5;                 // 3초 동안 주변보다 솟은 높이(dB)

  let line = new Float32Array(4096);
  // 폭 w(홀수)의 이동 중앙값. a[off + i*st], 양 끝은 끝값으로 채운다
  function median(a, off, st, n, w, out, oo, os, buf) {
    const h = w >> 1, src = n > line.length ? (line = new Float32Array(n)) : line;
    for (let i = 0, p = off; i < n; i++, p += st) src[i] = a[p];
    const at = (i) => src[i < 0 ? 0 : i >= n ? n - 1 : i];
    for (let i = 0; i < w; i++) { // 삽입 정렬로 첫 창
      const v = at(i - h); let j = i;
      while (j > 0 && buf[j - 1] > v) { buf[j] = buf[j - 1]; j--; }
      buf[j] = v;
    }
    for (let i = 0; i < n; i++) {
      out[oo + i * os] = buf[h];
      const del = at(i - h), add = at(i + h + 1);
      if (del === add) continue;
      let j = 0;
      while (buf[j] !== del) j++;
      while (j < w - 1 && buf[j + 1] < add) { buf[j] = buf[j + 1]; j++; }
      while (j > 0 && buf[j - 1] > add) { buf[j] = buf[j - 1]; j--; }
      buf[j] = add;
    }
  }

  function frames(x, y, hop, N, k0, k1, fft) { // → 시간 × 주파수칸 dB (Float32Array)
    const m = Math.max(0, Math.floor((x.length - N) / hop) + 1), nb = k1 - k0, P = new Float32Array(m * nb);
    const win = new Float32Array(N), re = new Float64Array(N), im = new Float64Array(N), sc = 4 / (N * N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    // y가 있으면 좌우 세기의 평균, 없으면 x만. 앞뒤 두 프레임을 FFT 한 번으로 얻는다
    const put = (t, k, p) => { P[t * nb + k - k0] = 4.342944819 * Math.log(p * sc + 1e-12); };
    for (let t = 0; t < m; t += y ? 1 : 2) {
      const a = t * hop, b = a + hop, two = y || t + 1 < m, z = y || x, o = y ? a : b;
      for (let i = 0; i < N; i++) { re[i] = x[a + i] * win[i]; im[i] = two ? z[o + i] * win[i] : 0; }
      fft(re, im);
      for (let k = k0; k < k1; k++) {
        const c = re[k], d = im[k], g = re[N - k], h = im[N - k];
        const p = ((c + g) ** 2 + (d - h) ** 2) / 4, q = ((d + h) ** 2 + (g - c) ** 2) / 4;
        if (y) put(t, k, (p + q) / 2); else { put(t, k, p); if (two) put(t + 1, k, q); }
      }
    }
    return { P, m, nb };
  }

  /* 1초마다 고음이 빠진 칸의 비율(%) */
  function holes(x, fs, top) {
    const N = fs > 64000 ? 4096 : 2048, bin = fs / N, k0 = Math.ceil(LO / bin), k1 = Math.floor(top / bin), hop = N >> 2;
    if (k1 - k0 < 60) return new Float32Array(0);
    const { P, m, nb } = frames(x, null, hop, N, k0, k1, root.SCANM.makeFFT(N));
    const G = [0.022, 0.0915, 0.2347, 0.3036, 0.2347, 0.0915, 0.022].map((v, i, a) => v / a.reduce((p, q) => p + q)); // 가우스 σ≈1.3
    const T = new Float32Array(m * nb), F = new Float32Array(nb), S = new Float32Array(nb), buf = new Float32Array(41);
    for (let t = 0; t < m; t++) for (let k = 0; k < nb; k++) {
      let s = 0;
      for (let g = -3; g <= 3; g++) s += G[g + 3] * P[t * nb + Math.min(nb - 1, Math.max(0, k + g))];
      T[t * nb + k] = s;
    }
    P.set(T);
    for (let k = 0; k < nb; k++) median(P, k, nb, m, 9, T, k, nb, buf);
    const sec = Math.floor(x.length / fs), cnt = new Float32Array(sec), all = new Float32Array(sec);
    for (let t = 0; t < m; t++) {
      const s = Math.floor((t * hop + N / 2) / fs);
      if (s >= sec) break;
      median(T, t * nb, 1, nb, 25, F, 0, 1, buf);
      let c = 0;
      for (let k = 0; k < nb; k++) if (P[t * nb + k] - F[k] < -10 && F[k] > -105) c++;
      cnt[s] += c; all[s] += nb;
    }
    return cnt.map((c, i) => (all[i] ? (c / all[i]) * 100 : 0));
  }

  /* 0.5초마다 3초 창 → [{ t, f, db, harmonic }] */
  function rings(L, R, fs, top) {
    const N = fs > 64000 ? 8192 : 4096, bin = fs / N, k0 = Math.floor(200 / bin), k1 = Math.ceil((top + 700) / bin), hop = N >> 1;
    const { P, m, nb } = frames(L, R, hop, N, k0, k1, root.SCANM.makeFFT(N));
    const fps = fs / hop, W = Math.round(3 * fps), step = Math.round(0.5 * fps), out = [];
    if (m < W) return out;
    const E = new Float32Array(m * nb), F = new Float32Array(nb), buf = new Float32Array(41), col = new Float32Array(W), M = new Float32Array(nb);
    for (let t = 0; t < m; t++) {
      median(P, t * nb, 1, nb, 41, F, 0, 1, buf);
      for (let k = 0; k < nb; k++) E[t * nb + k] = P[t * nb + k] - F[k];
    }
    const a = Math.ceil(LO / bin) - k0, b = Math.floor(top / bin) - k0, qi = Math.floor(0.3 * (W - 1));
    const quant = (s, k) => { for (let i = 0; i < W; i++) col[i] = E[(s + i) * nb + k]; col.sort(); return col[qi]; };
    // 아래쪽 30% 값이 문턱을 넘으려면 창의 70%가 문턱 위여야 한다 → 개수만 밀어 가며 세고, 넘은 칸만 자세히 잰다
    const cnt = new Int32Array(nb), need = W - qi;
    const slide = (t, d) => { for (let k = a, o = t * nb + a; k < b; k++, o++) if (E[o] >= RING) cnt[k] += d; };
    for (let t = 0; t < W; t++) slide(t, 1);
    for (let s = 0; ; s += step) {
      let best = 0, top1 = 0;
      for (let k = a; k < b; k++) if (cnt[k] >= need) { const q = quant(s, k); if (q > top1) { top1 = q; best = k; } }
      if (best) take(s, best, top1);
      if (s + step + W > m) return out;
      for (let i = 0; i < step; i++) { slide(s + i, -1); slide(s + W + i, 1); }
    }
    function take(s, best, db) {
      M.fill(0);
      for (let k = 0; k < nb; k++) { let v = 0; for (let i = 0; i < W; i++) v += E[(s + i) * nb + k]; M[k] = v / W; }
      let lev = 0;
      for (let i = 0; i < W; i++) lev += P[(s + i) * nb + best];
      if (lev / W < -95) return; // 너무 작아 들리지 않는 소리
      const [y0, y1, y2] = [M[best - 1], M[best], M[best + 1]], f = (best + k0 + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 || 1)) * bin;
      out.push({ t: (s * hop) / fs, f, db, harmonic: harmonic(M, f, bin, k0, nb) });
    }
  }
  /* f가 어떤 음의 k번째 배음인가: 이웃 배음 여섯 자리(k±1..3) 가운데 다섯 넘게 봉우리가 있으면 음악으로 본다 */
  function harmonic(M, f, bin, k0, nb) {
    for (let k = 3; k <= 24; k++) {
      const f0 = f / k;
      if (f0 < 200 || f0 > 1800) continue;
      let hit = 0, all = 0;
      for (const d of [-3, -2, -1, 1, 2, 3]) {
        if (k + d < 1) continue;
        const c = (f0 * (k + d)) / bin - k0, j = Math.round(c);
        if (j < 2 || j >= nb - 2) continue;
        all++;
        const p = Math.max(M[j - 1], M[j], M[j + 1]), side = Math.max(M[Math.max(0, j - 5)], M[Math.min(nb - 1, j + 5)]);
        if (p > 4 && p > side + 2) hit++;
      }
      if (all >= 3 && hit >= all - 1) return true;
    }
    return false;
  }

  // 붙어 있는 창을 한 곳으로 묶어 가장 센 자리만
  function merge(list, gap, val) {
    const out = [];
    for (const r of list) { const p = out[out.length - 1]; if (p && r.t - p.end <= gap) { p.end = r.t; if (val(r) > val(p.r)) p.r = r; } else out.push({ t0: r.t, end: r.t, r }); }
    return out.map((o) => Object.assign(o.r, { t0: o.t0, t1: o.end })).sort((x, y) => val(y) - val(x));
  }

  function find(chs, fs, cutoff) {
    const top = Math.min(HI, cutoff ? cutoff - 400 : HI, fs / 2 - 1200), res = { holes: { share: 0, wide: false, spots: [] }, rings: [] };
    if (top < 8000) return res;
    const h = holes(chs[0], fs, top), hit = [];
    h.forEach((v, t) => { if (v >= HOLE) hit.push({ t, v }); });
    const share = h.length ? hit.length / h.length : 0;
    res.holes = { share, wide: share >= HOLE_WIDE, spots: merge(hit, 3, (r) => r.v) };
    res.rings = merge(rings(chs[0], chs[1], fs, top), 2, (r) => r.db - (r.harmonic ? 100 : 0)).map((r) => Object.assign(r, { t1: r.t1 + 3 })); // t0~t1 = 울림이 이어진 구간
    return res;
  }
  root.SCANX = { find };
})(typeof self !== "undefined" ? self : this);
