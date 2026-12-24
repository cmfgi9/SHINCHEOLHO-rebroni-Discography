/* Rebroni Mastering — 수동 울림 줄이기 (순수 자바스크립트, window.RRING)
 * 사용자가 고른 구간(t0~t1)과 주파수(f)에서, 주변보다 솟은 만큼만 최대 cut dB까지 줄인다.
 * 깎을 소리만 따로 만들어 원본에서 빼므로, 고른 구간·주파수 밖의 소리는 한 샘플도 바뀌지 않는다.
 * 울림과 높은 음의 배음은 기계가 다 가르지 못한다(음원 스캐너 시험) — 그래서 자동으로 켜지 않고 사람이 듣고 정한다.
 */
(function (root) {
  "use strict";
  const HALF = 60;   // 고른 주파수에서 좌우로 다루는 폭(Hz)
  const KEEP = 4;    // 주변보다 이만큼(dB) 솟은 것까지는 남긴다
  const FADE = 0.05; // 구간 양 끝을 부드럽게 잇는 시간(초)
  const F_MIN = 1000, F_MAX = 16000;

  const size = (fs) => (fs > 64000 ? 8192 : 4096);
  const hann = (N) => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); return w; };
  let tab = null; // 회전 인자 표(크기마다 한 번)
  function fft(re, im) {
    const n = re.length;
    if (!tab || tab.n !== n) {
      tab = { n, c: new Float64Array(n / 2), s: new Float64Array(n / 2) };
      for (let i = 0; i < n / 2; i++) { tab.c[i] = Math.cos((2 * Math.PI * i) / n); tab.s[i] = -Math.sin((2 * Math.PI * i) / n); }
    }
    const { c, s } = tab;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, st = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0, w = 0; k < half; k++, w += st) {
        const a = i + k, b = a + half, tr = re[b] * c[w] - im[b] * s[w], ti = re[b] * s[w] + im[b] * c[w];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  const median = (a) => { a.sort(); return a[a.length >> 1]; };

  /* 깎아 낼 소리 → { a, d:[L,R] } (a = 시작 샘플). 원본에서 d를 빼면 줄인 소리가 된다 */
  function removed(chs, fs, o) {
    const [L, R] = chs, n = L.length, N = size(fs), hop = N >> 2, bin = fs / N, win = hann(N);
    const a = Math.max(0, Math.round(o.t0 * fs)), b = Math.min(n, Math.round(o.t1 * fs)), len = b - a;
    const k0 = Math.max(2, Math.ceil((o.f - HALF) / bin)), k1 = Math.min(N / 2 - 2, Math.floor((o.f + HALF) / bin)), nb = k1 - k0 + 1;
    const d = [new Float32Array(Math.max(0, len)), new Float32Array(Math.max(0, len))];
    if (len < fs * 0.05 || nb < 3 || !(o.cut > 0)) return { a, d };
    const m = Math.ceil((len + N) / hop) + 1, st = (t) => a - N + (t + 1) * hop; // 구간을 네 겹으로 덮는 창들
    const side = Math.round(250 / bin), K0 = Math.max(1, k0 - side), K1 = Math.min(N / 2 - 1, k1 + side);
    const re = new Float64Array(N), im = new Float64Array(N), spec = [], P = new Float32Array(m * nb), floor = new Float32Array(m);
    const load = (t) => { for (let i = 0, j = st(t); i < N; i++, j++) { const ok = j >= 0 && j < n; re[i] = ok ? L[j] * win[i] : 0; im[i] = ok ? R[j] * win[i] : 0; } fft(re, im); };
    const pow = (k) => (re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2) / 2; // 왼쪽+오른쪽 세기
    for (let t = 0; t < m; t++) {
      load(t);
      const around = [];
      for (let k = K0; k <= K1; k++) if (k < k0 || k > k1) around.push(10 * Math.log10(pow(k) + 1e-9));
      floor[t] = median(Float32Array.from(around));
      const z = new Float64Array(nb * 4);
      for (let k = k0, i = 0; k <= k1; k++, i++) { P[t * nb + i] = pow(k); z.set([re[k], im[k], re[N - k], im[N - k]], i * 4); }
      spec.push(z);
    }
    // 창 다섯 개 평균으로 솟은 높이를 재고, 빠르게 줄이고 천천히 되돌린다
    const G = new Float32Array(nb), sum = [new Float64Array(len), new Float64Array(len)], norm = 1 / (1.5 * N);
    for (let t = 0; t < m; t++) {
      re.fill(0); im.fill(0);
      const u0 = Math.max(0, t - 2), u1 = Math.min(m - 1, t + 2);
      let fl = 0, any = false;
      for (let u = u0; u <= u1; u++) fl += floor[u] / (u1 - u0 + 1);
      for (let i = 0; i < nb; i++) {
        let p = 0;
        for (let u = u0; u <= u1; u++) p += P[u * nb + i] / (u1 - u0 + 1);
        const edge = Math.min(1, (Math.min(i, nb - 1 - i) + 1) / 3); // 폭의 가장자리는 덜 깎는다
        const want = -Math.min(o.cut, Math.max(0, 10 * Math.log10(p + 1e-9) - fl - KEEP)) * edge;
        G[i] = t ? G[i] + (want - G[i]) * (want < G[i] ? 0.6 : 0.25) : want;
        const g = 1 - Math.pow(10, G[i] / 20), k = k0 + i, z = spec[t];
        if (g < 1e-4) continue;
        any = true;
        // 역변환은 켤레를 넣고 다시 켤레를 취해 같은 FFT로 한다
        re[k] = g * z[i * 4]; im[k] = -g * z[i * 4 + 1]; re[N - k] = g * z[i * 4 + 2]; im[N - k] = -g * z[i * 4 + 3];
      }
      if (!any) continue;
      fft(re, im);
      for (let i = 0, j = st(t) - a; i < N; i++, j++) if (j >= 0 && j < len) { sum[0][j] += re[i] * win[i] * norm; sum[1][j] -= im[i] * win[i] * norm; }
    }
    const fade = Math.min(Math.round(FADE * fs), len >> 1);
    for (let i = 0; i < len; i++) {
      const e = Math.min(a === 0 ? fade : i, b === n ? fade : len - 1 - i), w = e < fade ? 0.5 - 0.5 * Math.cos((Math.PI * e) / fade) : 1; // 곡의 맨 앞뒤에 닿은 쪽은 그대로
      d[0][i] = sum[0][i] * w; d[1][i] = sum[1][i] * w;
    }
    return { a, d };
  }

  // 켠 항목을 차례로 적용한 새 배열. 원본은 건드리지 않는다
  function apply(chs, fs, list) {
    if (!list || !list.length) return chs;
    const out = chs.map((c) => c.slice());
    for (const o of list) { const { a, d } = removed(out, fs, o); d.forEach((x, c) => { for (let i = 0; i < x.length; i++) out[c][a + i] -= x[i]; }); }
    return out;
  }

  /* 구간의 평균 스펙트럼(dB)과 가장 솟은 자리 → { bin, db, peaks:[{ f, up }] } */
  function look(chs, fs, t0, t1) {
    const [L, R] = chs, N = size(fs), hop = N >> 1, bin = fs / N, win = hann(N), n = L.length, half = N / 2;
    const a = Math.max(0, Math.round(t0 * fs)), b = Math.min(n, Math.round(t1 * fs)), db = new Float32Array(half);
    const re = new Float64Array(N), im = new Float64Array(N);
    let m = 0;
    for (let s = a; m === 0 || s + N <= b; s += hop, m++) {
      for (let i = 0; i < N; i++) { const j = s + i, ok = j < n; re[i] = ok ? L[j] * win[i] : 0; im[i] = ok ? R[j] * win[i] : 0; }
      fft(re, im);
      for (let k = 1; k < half; k++) db[k] += 10 * Math.log10((re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2) * (2 / (N * N)) + 1e-12);
    }
    for (let k = 0; k < half; k++) db[k] /= m; // dB 평균: 잠깐 친 소리보다 계속 울리는 소리가 솟는다
    db[0] = db[1];
    const w = Math.round(240 / bin), up = new Float32Array(half), lo = Math.ceil(4500 / bin), hi = Math.min(half - w - 1, Math.floor(14000 / bin));
    for (let k = lo; k < hi; k++) up[k] = db[k] - median(db.slice(k - w, k + w + 1));
    const peaks = [];
    while (peaks.length < 5) {
      let k = lo;
      for (let i = lo; i < hi; i++) if (up[i] > up[k]) k = i;
      if (!(up[k] > 3)) break;
      const [y0, y1, y2] = [db[k - 1], db[k], db[k + 1]];
      peaks.push({ f: (k + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 || 1)) * bin, up: up[k] });
      up.fill(0, Math.max(0, k - 6), k + 7);
    }
    return { bin, db, peaks };
  }

  root.RRING = { removed, apply, look, F_MIN, F_MAX };
})(typeof self !== "undefined" ? self : this);
