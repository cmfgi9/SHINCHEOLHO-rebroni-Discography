/* Rebroni 음원 스캐너 — 소리 측정 (순수 자바스크립트, 서버·외부 라이브러리 없음)
 * 라우드니스·트루 피크·1/3옥타브 밸런스는 ../mastering/dsp.js(RDSP)가 재고, 여기서는 그 밖의 것을 잰다:
 *  - 파형 요약, 스펙트로그램(멜 눈금), 대역별 스테레오 상관, 모노로 합쳤을 때 줄어드는 양
 *  - 고음이 끊기는 자리, 클리핑, 직류 성분, 좌우 치우침, 앞뒤·중간 무음, 갑자기 끊기는 끝
 *  - sniff(): 파일 머리글에서 형식·표본화율·비트 수 읽기
 * 화면(scan.js)과 Worker(worker.js)가 같은 파일을 쓴다. 모든 판정은 '재어 본 값'이고, 무엇이 만든 소리인지는 판단하지 않는다.
 */
(function (root) {
  "use strict";

  const db10 = (p) => 10 * Math.log10(p + 1e-20);
  const mel = (f) => 2595 * Math.log10(1 + f / 700);
  const unmel = (m) => 700 * (Math.pow(10, m / 2595) - 1);

  // ---------- 파일 머리글 ----------
  const MP3_KBPS = {
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG1 Layer III
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],     // MPEG2/2.5 Layer III
  };
  /* → { format, rate, bits, lossy }. 모르는 값은 0/""(화면에서 빼고 보여 준다) */
  function sniff(ab) {
    const v = new DataView(ab), u8 = new Uint8Array(ab), n = u8.length;
    const tag = (o) => (o + 4 <= n ? String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]) : "");
    const out = { format: "", rate: 0, bits: 0, lossy: null };
    try {
      if (tag(0) === "RIFF" && tag(8) === "WAVE") {
        out.format = "WAV"; out.lossy = false;
        for (let o = 12; o + 8 <= n;) {
          const size = v.getUint32(o + 4, true);
          if (tag(o) === "fmt ") { out.rate = v.getUint32(o + 12, true); out.bits = v.getUint16(o + 22, true); break; }
          o += 8 + size + (size & 1);
        }
      } else if (tag(0) === "fLaC") {
        out.format = "FLAC"; out.lossy = false;
        out.rate = (u8[18] << 12) | (u8[19] << 4) | (u8[20] >> 4);
        out.bits = (((u8[20] & 1) << 4) | (u8[21] >> 4)) + 1;
      } else if (tag(0) === "FORM" && (tag(8) === "AIFF" || tag(8) === "AIFC")) {
        out.format = "AIFF"; out.lossy = false;
        for (let o = 12; o + 8 <= n;) {
          const size = v.getUint32(o + 4, false);
          if (tag(o) === "COMM") { // 표본화율은 80비트 확장 정밀도 실수
            const p = o + 16, exp = v.getUint16(p, false) & 0x7fff, mant = v.getUint32(p + 2, false);
            out.bits = v.getUint16(o + 14, false);
            out.rate = Math.round(mant * Math.pow(2, exp - 16383 - 31));
            break;
          }
          o += 8 + size + (size & 1);
        }
      } else if (tag(0) === "OggS") {
        if (tag(28) === "Opus") { out.format = "Opus"; out.rate = 48000; out.lossy = true; }
        else if (u8[28] === 1 && tag(29) === "vorb") { out.format = "Ogg Vorbis"; out.rate = v.getUint32(40, true); out.lossy = true; }
        else if (tag(29) === "FLAC") { out.format = "Ogg FLAC"; out.lossy = false; }
      } else if (tag(4) === "ftyp") {
        out.format = "M4A";
        for (let i = 8; i + 32 < n; i++) {
          if (u8[i] !== 0x6d && u8[i] !== 0x61) continue;
          const t = tag(i);
          if (t !== "mp4a" && t !== "alac") continue;
          const rate = v.getUint16(i + 28, false);
          if (rate < 8000) continue; // 상표 목록 등에 우연히 나온 글자
          out.format = t === "alac" ? "ALAC" : "AAC (M4A)"; out.lossy = t === "mp4a"; out.rate = rate;
          break;
        }
      } else {
        let o = 0;
        if (tag(0).slice(0, 3) === "ID3") o = 10 + ((u8[6] << 21) | (u8[7] << 14) | (u8[8] << 7) | u8[9]);
        const end = Math.min(n - 4, o + 65536);
        for (; o < end; o++) {
          if (u8[o] !== 0xff || (u8[o + 1] & 0xe0) !== 0xe0) continue;
          const ver = (u8[o + 1] >> 3) & 3, layer = (u8[o + 1] >> 1) & 3, br = u8[o + 2] >> 4, sr = (u8[o + 2] >> 2) & 3;
          if (layer === 0 && (u8[o + 1] & 0xf0) === 0xf0) { // ADTS AAC
            const rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(u8[o + 2] >> 2) & 15];
            if (rate) { out.format = "AAC"; out.rate = rate; out.lossy = true; break; }
          }
          if (ver === 1 || layer !== 1 || br === 0 || br === 15 || sr === 3) continue;
          const rate = [44100, 48000, 32000][sr] / (ver === 3 ? 1 : ver === 2 ? 2 : 4);
          const kbps = MP3_KBPS[ver === 3 ? 1 : 2][br];
          const len = Math.floor(((ver === 3 ? 144000 : 72000) * kbps) / rate) + ((u8[o + 2] >> 1) & 1);
          if (o + len + 2 < n && !(u8[o + len] === 0xff && (u8[o + len + 1] & 0xe0) === 0xe0)) continue; // 다음 프레임이 없으면 우연
          out.format = "MP3"; out.rate = rate; out.lossy = true;
          break;
        }
      }
    } catch (e) { /* 잘린 파일 등 — 아는 데까지만 */ }
    if (!(out.rate >= 8000 && out.rate <= 384000)) out.rate = 0;
    return out;
  }

  // ---------- FFT (표를 미리 만들어 두는 기수 2) ----------
  function makeFFT(N) {
    const bits = Math.log2(N), rev = new Uint32Array(N), c = new Float64Array(N / 2), s = new Float64Array(N / 2);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
    for (let i = 0; i < N / 2; i++) { c[i] = Math.cos((2 * Math.PI * i) / N); s[i] = -Math.sin((2 * Math.PI * i) / N); }
    return (re, im) => {
      for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let len = 2; len <= N; len <<= 1) {
        const half = len >> 1, st = N / len;
        for (let i = 0; i < N; i += len) for (let k = 0, w = 0; k < half; k++, w += st) {
          const a = i + k, b = a + half, tr = re[b] * c[w] - im[b] * s[w], ti = re[b] * s[w] + im[b] * c[w];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    };
  }

  /* 고음이 끊기는 자리: 1kHz도 안 되는 사이에 14dB 넘게 떨어지고, 그 위로 다시 올라오지 않는 '절벽'만 센다.
   * 악기 구성 때문에 고음이 서서히 줄어드는 것은 절벽이 아니다 → 0 */
  function findCutoff(ltas, binHz, fs) {
    const d = Array.from(ltas, db10), at = (f) => Math.min(d.length - 1, Math.max(0, Math.round(f / binHz)));
    const sum = new Float64Array(d.length + 1);
    for (let i = 0; i < d.length; i++) sum[i + 1] = sum[i] + d[i];
    const mean = (a, b) => { const i = at(a), j = Math.max(i + 1, at(b)); return (sum[j] - sum[i]) / (j - i); };
    const top = fs / 2 - 500;
    let best = 0, bf = 0;
    for (let f = 7000; f <= top; f += 50) {
      const lo = mean(f - 900, f - 150), drop = lo - mean(f + 150, Math.min(f + 900, fs / 2));
      if (drop < 14 || drop <= best) continue;
      let back = false;
      for (let g = f + 500; g + 400 < fs / 2; g += 200) if (mean(g, g + 400) > lo - 10) { back = true; break; }
      if (!back) { best = drop; bf = f; }
    }
    return bf;
  }

  const BANDS = [[20, 120], [120, 500], [500, 2000], [2000, 6000], [6000, 16000]];

  function spectral(L, R, fs, cols, rows) {
    const N = 4096, half = N / 2, n = L.length, binHz = fs / N, fft = makeFFT(N);
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    const fMax = Math.min(24000, fs / 2), mMax = mel(fMax);
    // 행마다 맡는 주파수 칸 (0행 = 맨 위 = 가장 높은 소리)
    const r0 = new Int32Array(rows), r1 = new Int32Array(rows);
    for (let r = 0; r < rows; r++) {
      const hi = unmel((mMax * (rows - r)) / rows), lo = unmel((mMax * (rows - r - 1)) / rows);
      r0[r] = Math.min(half - 1, Math.max(1, Math.floor(lo / binHz)));
      r1[r] = Math.min(half, Math.max(r0[r] + 1, Math.ceil(hi / binHz)));
    }
    const raw = new Float32Array(cols * rows), ltas = new Float64Array(half);
    const xl = new Float64Array(half), xr = new Float64Array(half), xx = new Float64Array(half);
    const re = new Float64Array(N), im = new Float64Array(N), p = new Float64Array(half);
    const PER = n / cols > N ? 2 : 1;
    let max = -200;
    for (let c = 0; c < cols; c++) {
      p.fill(0);
      for (let q = 0; q < PER; q++) {
        const st = Math.round(((c + (q + 0.5) / PER) * n) / cols - half);
        // 왼쪽을 실수부, 오른쪽을 허수부에 넣어 FFT 한 번으로 둘 다 얻는다
        for (let i = 0; i < N; i++) { const j = st + i, ok = j >= 0 && j < n; re[i] = ok ? L[j] * win[i] : 0; im[i] = ok ? R[j] * win[i] : 0; }
        fft(re, im);
        for (let k = 1; k < half; k++) {
          const a = re[k], b = im[k], g = re[N - k], h = im[N - k];
          const lr = (a + g) / 2, li = (b - h) / 2, rr = (b + h) / 2, ri = (g - a) / 2;
          const pl = lr * lr + li * li, pr = rr * rr + ri * ri;
          p[k] += (pl + pr) / PER;
          xl[k] += pl; xr[k] += pr; xx[k] += lr * rr + li * ri;
        }
      }
      for (let k = 1; k < half; k++) ltas[k] += p[k] / cols;
      for (let r = 0; r < rows; r++) {
        let s = 0;
        for (let k = r0[r]; k < r1[r]; k++) if (p[k] > s) s = p[k];
        const v = db10(s);
        raw[c * rows + r] = v;
        if (v > max) max = v;
      }
    }
    // 가장 센 곳에서 -90dB까지를 0~255로
    const img = new Uint8Array(cols * rows);
    for (let i = 0; i < img.length; i++) img[i] = Math.max(0, Math.min(255, Math.round(((raw[i] - max + 90) / 90) * 255)));
    const bandCorr = BANDS.map(([a, b]) => {
      let l = 0, r = 0, x = 0;
      for (let k = Math.max(1, Math.ceil(a / binHz)); k * binHz < b && k < half; k++) { l += xl[k]; r += xr[k]; x += xx[k]; }
      return l > 0 && r > 0 ? x / Math.sqrt(l * r) : 1;
    });
    return { img, cols, rows, fMax, bandCorr, cutoff: findCutoff(ltas, binHz, fs) };
  }

  // ---------- 시간축 ----------
  function clipping(chs, fs) {
    // 상한에 눌려 납작해진 곳: 최대값 가까이에서 같은 값이 3개 넘게 이어짐. 손실 압축을 풀면 0dBFS를 넘기도 하므로 따로 센다
    const gap = Math.round(0.05 * fs), times = [];
    let over = 0;
    for (const x of chs) {
      let run = 1;
      for (let i = 1; i < x.length; i++) {
        const a = x[i] < 0 ? -x[i] : x[i];
        if (a > 1.0001) over++;
        if (a > 0.98 && Math.abs(x[i] - x[i - 1]) < 2e-5) { if (++run === 4) times.push(i); } else run = 1;
      }
    }
    times.sort((a, b) => a - b);
    const ev = [];
    for (const i of times) if (!ev.length || i - ev[ev.length - 1] > gap) ev.push(i); // 50ms 안의 것은 한 곳으로
    return { count: ev.length, times: ev.slice(0, 400).map((i) => i / fs), over };
  }

  function timeStats(L, R, fs) {
    const n = L.length, hop = Math.round(0.01 * fs), m = Math.max(1, Math.floor(n / hop));
    const e = new Float32Array(m); // 10ms마다의 세기(dBFS)
    let sl = 0, sr = 0, el = 0, er = 0, em = 0;
    for (let j = 0; j < m; j++) {
      let s = 0;
      for (let i = j * hop, end = i + hop; i < end; i++) {
        const l = L[i], r = R[i], mid = (l + r) / 2;
        sl += l; sr += r; el += l * l; er += r * r; em += mid * mid; s += l * l + r * r;
      }
      e[j] = db10(s / (2 * hop));
    }
    const SIL = -60;
    let a = 0, b = m - 1;
    while (a < m && e[a] < SIL) a++;
    while (b > a && e[b] < SIL) b--;
    const gaps = [];
    for (let j = a, s = -1; j <= b; j++) {
      if (e[j] < SIL) { if (s < 0) s = j; } else { if (s >= 0 && j - s >= 100) gaps.push({ t0: s * 0.01, t1: j * 0.01 }); s = -1; }
    }
    // 끝맺음: 파일의 마지막 30ms가 아직 크게 울리고 있으면 잔향이 잘린 것
    let tail = 0;
    const tn = Math.min(n, Math.round(0.03 * fs));
    for (let i = n - tn; i < n; i++) tail += L[i] * L[i] + R[i] * R[i];
    // 1초마다의 좌우 상관 중 가장 낮은 곳
    let worst = { corr: 1, t: 0 };
    for (let st = 0; st + fs <= n; st += fs) {
      let ll = 0, rr = 0, lr = 0;
      for (let i = st; i < st + fs; i++) { ll += L[i] * L[i]; rr += R[i] * R[i]; lr += L[i] * R[i]; }
      if ((ll + rr) / (2 * fs) < 1e-5) continue; // -50dBFS보다 조용한 곳은 재지 않는다
      const c = lr / Math.sqrt(ll * rr + 1e-20);
      if (c < worst.corr) worst = { corr: c, t: st / fs };
    }
    return {
      dc: Math.max(Math.abs(sl), Math.abs(sr)) / n, balance: db10(el / n) - db10(er / n),
      monoLoss: db10(em / n) - db10((el + er) / (2 * n)),
      head: a >= m ? n / fs : a * 0.01, tail: a >= m ? 0 : Math.max(0, n / fs - (b + 1) * 0.01),
      gaps, endDb: db10(tail / (2 * tn)), worst,
    };
  }

  function waveform(L, R, cols) {
    const n = L.length, peak = new Float32Array(cols), rms = new Float32Array(cols);
    for (let c = 0; c < cols; c++) {
      const a = Math.floor((c * n) / cols), b = Math.max(a + 1, Math.floor(((c + 1) * n) / cols));
      let p = 0, s = 0;
      for (let i = a; i < b && i < n; i++) {
        const l = Math.abs(L[i]), r = Math.abs(R[i]);
        if (l > p) p = l; if (r > p) p = r;
        s += l * l + r * r;
      }
      peak[c] = p; rms[c] = Math.sqrt(s / (2 * (b - a)));
    }
    return { peak, rms };
  }

  function measure(chs, fs, onProgress) {
    const [L, R] = chs, prog = onProgress || (() => {});
    let same = true;
    for (let i = 0; i < L.length; i += 7) if (L[i] !== R[i]) { same = false; break; }
    prog(0.05);
    const loud = root.RDSP.analyze(chs, fs);
    prog(0.55);
    const wave = waveform(L, R, 1600), time = timeStats(L, R, fs), clip = clipping(chs, fs);
    prog(0.7);
    const spec = spectral(L, R, fs, 1000, 180);
    prog(1);
    return { an: loud, wave, time, clip, spec, dualMono: same };
  }

  root.SCANM = { sniff, measure, makeFFT, mel, unmel, BANDS };
})(typeof self !== "undefined" ? self : this);
