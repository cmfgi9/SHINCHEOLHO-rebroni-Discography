/* Lumen Score — 음악 분석 (브라우저 안에서만, 서버 전송 없음)
 * 음원 한 곡을 미리 끝까지 분석해 시간축 데이터로 만든다.
 *  - 강약: RMS → 0..1 다이내믹스, 큰 흐름(에너지)
 *  - 타격: 대역별 spectral flux → 킥 / 스네어 / 하이햇 이벤트
 *  - 박자: onset envelope 자기상관(템포) + 동적계획법(비트 위치) + 강박(마디 첫 박)
 *  - 멜로디: 배음 합산(salience) → 후보 추적(Viterbi) → 음 높이 곡선 → 음표
 *  - 화성: 크로마(12음) → 조성
 *  - 구성: 마디 단위 자기유사 행렬 → 경계(노벨티) → 구간(A/B/…)과 세기
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const SR = 22050;
  // 화면에 잠깐 숨을 돌려 주기. setTimeout은 탭이 가려지면 1초로 늘어나므로 MessageChannel을 쓴다
  const chan = new MessageChannel(), waiting = [];
  chan.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };
  const yieldUI = () => new Promise((r) => { waiting.push(r); chan.port2.postMessage(0); });
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  function makeFFT(n) {
    const bits = Math.round(Math.log2(n));
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      cos[i] = Math.cos((2 * Math.PI * i) / n);
      sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    return function fft(re, im) {
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) {
          let t = re[i]; re[i] = re[j]; re[j] = t;
          t = im[i]; im[i] = im[j]; im[j] = t;
        }
      }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = i, k = 0; j < i + half; j++, k += step) {
            const l = j + half;
            const tre = re[l] * cos[k] + im[l] * sin[k];
            const tim = im[l] * cos[k] - re[l] * sin[k];
            re[l] = re[j] - tre; im[l] = im[j] - tim;
            re[j] += tre; im[j] += tim;
          }
        }
      }
    };
  }

  function hann(n) {
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    return w;
  }

  function percentile(arr, p) {
    const a = Float32Array.from(arr).filter((v) => Number.isFinite(v)).sort();
    if (!a.length) return 0;
    return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
  }

  function movingAvg(arr, r) {
    const n = arr.length, out = new Float32Array(n), pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + arr[i];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - r), b = Math.min(n, i + r + 1);
      out[i] = (pre[b] - pre[a]) / (b - a);
    }
    return out;
  }

  function median(list) {
    const a = list.slice().sort((x, y) => x - y);
    return a[a.length >> 1];
  }

  // 가운데(L+R)와 옆(L−R) 소리로 나눠 받는다 — 노래·베이스·킥은 가운데, 패드·기타·건반은 옆으로 퍼져 있는 경우가 많다
  async function toMidSide(buffer) {
    const len = Math.max(1, Math.ceil(buffer.duration * SR));
    const oc = new OfflineAudioContext(2, len, SR);
    const s = oc.createBufferSource();
    s.buffer = buffer;
    s.connect(oc.destination);
    s.start();
    const r = await oc.startRendering();
    const mid = r.getChannelData(0), side = r.getChannelData(1);
    for (let i = 0; i < mid.length; i++) { const L = mid[i], R = side[i]; mid[i] = (L + R) / 2; side[i] = (L - R) / 2; }
    return { mid, side };
  }

  // 적응형 문턱 + 국소 최대 + 최소 간격으로 봉우리 찾기
  function pickPeaks(sig, fps, gate, opt) {
    const win = Math.max(1, Math.round((opt.win || 0.4) * fps));
    const m = movingAvg(sig, win);
    const g = percentile(sig, opt.floorQ || 0.5);
    const minGap = Math.round((opt.minGap || 0.1) * fps);
    const k = opt.k || 1.5;
    const out = [];
    let last = -1e9;
    for (let i = 2; i < sig.length - 2; i++) {
      const v = sig[i];
      if (v <= m[i] * k + g * 0.3) continue;
      if (v < sig[i - 1] || v < sig[i - 2] || v <= sig[i + 1] || v < sig[i + 2]) continue;
      if (gate && gate[i] < 0.06) continue;
      if (i - last < minGap) {
        if (out.length && v > out[out.length - 1].v) { out[out.length - 1] = { i, v }; last = i; }
        continue;
      }
      out.push({ i, v });
      last = i;
    }
    const ref = percentile(out.map((p) => p.v), 0.92) || 1;
    return out.map((p) => ({ i: p.i, s: clamp01(p.v / ref) }));
  }

  // 멜로디를 찾을 때 덜어 낼 것: 옆으로 퍼진 소리(side)와 오래 깔리는 반주(bg). 보컬만 있는 파일은 덜어 낼 것이 없다
  const FROM_MIX = { side: 1, bg: 0.5 }, FROM_VOICE = { side: 0, bg: 0 }, BG_SEC = 1.2;
  /* opts.voice = true: 보컬만 있는 파일 — 멜로디·구절만 읽는다(박·구간은 원곡에서) */
  MV.analyze = async function (audioBuffer, onProgress, opts) {
    const voiceOnly = !!(opts && opts.voice), MEL = voiceOnly ? FROM_VOICE : FROM_MIX;
    const prog = (p, label) => onProgress && onProgress(p, label);
    prog(0.01, '소리를 고르는 중 · Preparing');
    const { mid: x, side } = await toMidSide(audioBuffer);
    const len = x.length;
    const duration = audioBuffer.duration;

    /* ---------- 1. 짧은 창: 강약·타격·밝기 ---------- */
    prog(0.04, '강약과 타격을 읽는 중 · Dynamics & hits');
    const N1 = 1024, H1 = 256, half1 = N1 / 2, bw1 = SR / N1;
    const fft1 = makeFFT(N1), w1 = hann(N1);
    const n1 = Math.max(4, Math.floor((len - N1) / H1) + 1);
    const rms = new Float32Array(n1), flux = new Float32Array(n1);
    const fLow = new Float32Array(n1), fSn = new Float32Array(n1), fHi = new Float32Array(n1);
    const cent = new Float32Array(n1);
    const eLo = new Float32Array(n1), eHi = new Float32Array(n1); // 저음(30~160Hz)·고음(4~12kHz) 세기
    const re1 = new Float64Array(N1), im1 = new Float64Array(N1);
    let prev = new Float32Array(half1), cur = new Float32Array(half1);
    const b1 = (hz) => Math.max(1, Math.round(hz / bw1));
    const H0 = b1(4000), H1b = Math.min(half1 - 1, b1(12000));
    const L0 = b1(30), L1 = b1(160), S0 = b1(1200), S1 = b1(5000), Q0 = b1(6500), Q1 = b1(10500), TOP = b1(10000);
    for (let i = 0; i < n1; i++) {
      const off = i * H1;
      let e = 0;
      for (let k = 0; k < N1; k++) {
        const v = off + k < len ? x[off + k] : 0;
        e += v * v;
        re1[k] = v * w1[k];
        im1[k] = 0;
      }
      rms[i] = Math.sqrt(e / N1);
      fft1(re1, im1);
      let fl = 0, lo = 0, sn = 0, hi = 0, cs = 0, ms = 0;
      for (let k = 1; k < half1; k++) {
        const m = Math.sqrt(re1[k] * re1[k] + im1[k] * im1[k]);
        const lm = Math.log(1 + 100 * m);
        cur[k] = lm;
        const d = lm - prev[k];
        if (d > 0) {
          if (k <= TOP) fl += d;
          if (k >= L0 && k <= L1) lo += d;
          if (k >= S0 && k <= S1) sn += d;
          if (k >= Q0 && k <= Q1) hi += d;
        }
        cs += k * m;
        ms += m;
        if (k >= L0 && k <= L1) eLo[i] += m;
        else if (k >= H0 && k <= H1b) eHi[i] += m;
      }
      if (i > 0) { flux[i] = fl; fLow[i] = lo; fSn[i] = sn; fHi[i] = hi; }
      cent[i] = ms > 0 ? (cs / ms) * bw1 : 0;
      const t = prev; prev = cur; cur = t;
      if ((i & 1023) === 0) { prog(0.04 + 0.22 * (i / n1)); await yieldUI(); }
    }
    const fpsO = SR / H1, offO = N1 / 2 / SR;

    /* ---------- 2. 긴 창: 멜로디 후보·크로마 ---------- */
    prog(0.26, '멜로디를 따라가는 중 · Tracing melody');
    const N2 = 4096, H2 = 512, half2 = N2 / 2, bw2 = SR / N2;
    const fft2 = makeFFT(N2), w2 = hann(N2);
    const n2 = Math.max(2, Math.floor((len - N2) / H2) + 1);
    const MLO = 47, MHI = 86, STEP = 1 / 3;
    const NC = Math.round((MHI - MLO) / STEP) + 1, NH = 8, MAXB = Math.round(5000 / bw2);
    const hb = new Int32Array(NC * NH).fill(-1), hw = new Float32Array(NC * NH);
    for (let c = 0; c < NC; c++) {
      const f = 440 * Math.pow(2, (MLO + c * STEP - 69) / 12);
      for (let h = 0; h < NH; h++) {
        const b = Math.round((f * (h + 1)) / bw2);
        if (b >= MAXB) break;
        hb[c * NH + h] = b;
        hw[c * NH + h] = Math.pow(0.84, h);
      }
    }
    const cb0 = Math.round(55 / bw2), cb1 = Math.round(2000 / bw2);
    const pcOf = new Int8Array(half2).fill(-1);
    for (let k = cb0; k <= cb1; k++) {
      const midi = 69 + 12 * Math.log2((k * bw2) / 440);
      pcOf[k] = ((Math.round(midi) % 12) + 12) % 12;
    }
    const re2 = new Float64Array(N2), im2 = new Float64Array(N2);
    const spec = new Float32Array(half2), sal = new Float32Array(NC);
    const KC = 4;
    const candM = new Float32Array(n2 * KC), candV = new Float32Array(n2 * KC), candN = new Uint8Array(n2);
    const best = new Float32Array(n2), peaky = new Float32Array(n2), fE = new Float32Array(n2);
    const chroma = new Float32Array(n2 * 12), lowC = new Float32Array(n2 * 12); // lowC: 베이스(60~250Hz)의 12음
    const lb0 = Math.round(60 / bw2), lb1 = Math.round(250 / bw2);
    const loc = [];
    // 오래 깔리는 반주(패드·지속음)를 빼기 위해 앞뒤 BGR 프레임 평균을 이동하며 구한다 → 배음 합산은 BGR 프레임 늦게
    const BGR = Math.round((BG_SEC * SR) / H2), RN = 2 * BGR + 1, MB = MAXB + 2;
    const ring = new Float32Array(RN * MB), bg = new Float64Array(MB), raw = spec;
    const work = new Float32Array(half2);
    const salience = (i) => {
      const cntB = Math.min(n2 - 1, i + BGR) - Math.max(0, i - BGR) + 1, off = (i % RN) * MB;
      for (let k = 0; k < MB; k++) { const v = ring[off + k] - (MEL.bg * bg[k]) / cntB; work[k] = v > 0 ? v : 0; }
      let bv = 0, sum = 0;
      for (let c = 0; c < NC; c++) {
        let s = 0;
        for (let h = 0; h < NH; h++) {
          const b = hb[c * NH + h];
          if (b < 0) break;
          const a0 = work[b - 1], a1 = work[b], a2 = work[b + 1];
          s += hw[c * NH + h] * (a1 > a0 ? (a1 > a2 ? a1 : a2) : a0 > a2 ? a0 : a2);
        }
        s *= 0.85 + (0.3 * c) / NC; // 같은 조건이면 위쪽 선율(노래)을 조금 더 믿는다 — 베이스·패드 억제
        sal[c] = s;
        sum += s;
        if (s > bv) bv = s;
      }
      best[i] = bv;
      peaky[i] = bv / (sum / NC + 1e-9);
      loc.length = 0;
      for (let c = 1; c < NC - 1; c++) {
        const s = sal[c];
        if (s >= sal[c - 1] && s > sal[c + 1] && s > 0.45 * bv) loc.push(c);
      }
      loc.sort((a, b) => sal[b] - sal[a]);
      const cnt = Math.min(KC, loc.length);
      for (let j = 0; j < cnt; j++) {
        const c = loc[j];
        const den = sal[c - 1] - 2 * sal[c] + sal[c + 1];
        const d = den !== 0 ? (0.5 * (sal[c - 1] - sal[c + 1])) / den : 0;
        candM[i * KC + j] = MLO + (c + Math.max(-0.5, Math.min(0.5, d))) * STEP;
        candV[i * KC + j] = sal[c];
      }
      candN[i] = cnt;
    };
    const pushFrame = (i) => {
      const off = (i % RN) * MB;
      if (i - RN >= 0) for (let k = 0; k < MB; k++) bg[k] -= ring[off + k];
      for (let k = 0; k < MB; k++) { ring[off + k] = raw[k]; bg[k] += raw[k]; }
      if (i - BGR >= 0) salience(i - BGR);
      if (i === n2 - 1) for (let j = Math.max(0, n2 - BGR); j < n2; j++) {
        const o = j - BGR - 1;
        if (o >= 0) { const q = (o % RN) * MB; for (let k = 0; k < MB; k++) bg[k] -= ring[q + k]; }
        salience(j);
      }
    };
    for (let i = 0; i < n2; i++) {
      const off = i * H2;
      for (let k = 0; k < N2; k++) {
        const j = off + k;
        re2[k] = j < len ? x[j] * w2[k] : 0;
        im2[k] = j < len ? side[j] * w2[k] : 0; // 옆소리는 허수 자리에 — FFT 한 번으로 둘 다 얻는다
      }
      fft2(re2, im2);
      let e = 0;
      for (let k = 0; k < half2; k++) {
        const q = k ? N2 - k : 0;
        const mr = (re2[k] + re2[q]) / 2, mi = (im2[k] - im2[q]) / 2, sr = (im2[k] + im2[q]) / 2, si = (re2[q] - re2[k]) / 2;
        const m = Math.sqrt(mr * mr + mi * mi), sd = Math.sqrt(sr * sr + si * si);
        spec[k] = Math.sqrt(Math.max(0, m - MEL.side * sd));
        const p = pcOf[k];
        if (p >= 0) { chroma[i * 12 + p] += m; e += m * m; if (k >= lb0 && k <= lb1) lowC[i * 12 + p] += m; }
      }
      fE[i] = e;
      pushFrame(i);
      if ((i & 255) === 0) { prog(0.26 + 0.42 * (i / n2)); await yieldUI(); }
    }
    const fpsP = SR / H2, offP = N2 / 2 / SR;

    /* 후보 사이를 매끄럽게 잇는 경로 (Viterbi) */
    prog(0.69, '음표를 정리하는 중 · Notes');
    const vRef = percentile(best, 0.9) || 1;
    const D = new Float32Array(n2 * KC), B = new Int8Array(n2 * KC).fill(-1);
    for (let i = 0; i < n2; i++) {
      const cn = candN[i];
      for (let j = 0; j < cn; j++) {
        const em = Math.min(1.5, candV[i * KC + j] / vRef);
        const mj = candM[i * KC + j];
        let bestS = -1e9, bk = -1;
        if (i > 0) {
          for (let k = 0; k < candN[i - 1]; k++) {
            const s = D[(i - 1) * KC + k] - Math.min(1.2, 0.07 * Math.abs(candM[(i - 1) * KC + k] - mj));
            if (s > bestS) { bestS = s; bk = k; }
          }
        }
        D[i * KC + j] = em + (bk >= 0 ? bestS : 0);
        B[i * KC + j] = bk;
      }
    }
    const sel = new Int8Array(n2).fill(-1);
    for (let i = n2 - 1; i >= 0; i--) {
      if (!candN[i]) continue;
      if (i < n2 - 1 && sel[i + 1] >= 0 && B[(i + 1) * KC + sel[i + 1]] >= 0) {
        sel[i] = B[(i + 1) * KC + sel[i + 1]];
      } else {
        let bj = 0;
        for (let j = 1; j < candN[i]; j++) if (D[i * KC + j] > D[i * KC + bj]) bj = j;
        sel[i] = bj;
      }
    }

    /* ---------- 3. 강약 ---------- */
    const db = new Float32Array(n1);
    for (let i = 0; i < n1; i++) db[i] = 20 * Math.log10(rms[i] + 1e-6);
    const dLo = percentile(db, 0.1), dHi = percentile(db, 0.985);
    const dynRaw = new Float32Array(n1);
    for (let i = 0; i < n1; i++) dynRaw[i] = clamp01((db[i] - dLo) / (dHi - dLo + 1e-6));
    const dyn = new Float32Array(n1);
    {
      const a = Math.exp(-1 / (0.02 * fpsO)), r = Math.exp(-1 / (0.25 * fpsO));
      let y = 0;
      for (let i = 0; i < n1; i++) {
        const v = dynRaw[i];
        y = v > y ? a * y + (1 - a) * v : r * y + (1 - r) * v;
        dyn[i] = y;
      }
    }
    const energy = movingAvg(dynRaw, Math.round(1.5 * fpsO));
    const dynAt = (t) => dynRaw[Math.max(0, Math.min(n1 - 1, Math.round((t - offO) * fpsO)))];

    /* 유성(노래하는 부분) 판정 + 음 높이 */
    const eGate = percentile(fE, 0.2) * 1.5 + 1e-9;
    const pLo = Math.min(2.2, percentile(peaky, 0.3)), pHi = Math.max(pLo + 0.5, percentile(peaky, 0.93));
    // 주변 몇 초 안의 '가장 또렷한 소리'를 기준으로: 노래가 쉬는 틈의 반주(패드)는 멜로디로 치지 않는다
    const locRef = movingAvg(best, Math.round(2.5 * fpsP));
    const conf = new Float32Array(n2), path = new Float32Array(n2).fill(NaN);
    let pitch = new Float32Array(n2).fill(NaN);
    for (let i = 0; i < n2; i++) {
      if (sel[i] < 0) continue;
      path[i] = candM[i * KC + sel[i]];
      if (fE[i] < eGate) continue;
      const v = candV[i * KC + sel[i]];
      const ref = Math.max(0.5 * vRef, 1.25 * locRef[i]);
      conf[i] = Math.pow(clamp01((peaky[i] - pLo) / (pHi - pLo)), 0.35) * clamp01((v - 0.3 * vRef) / (0.45 * vRef)) * clamp01((v - 0.5 * ref) / (0.35 * ref));
    }
    /* 프레임마다 따로 판정하면 노래 한 음이 여러 조각으로 끊긴다.
     * 높이가 매끄럽게 이어지는 선을 통째로 보고, 평균이 또렷하면 그 음 전체를 살린다(자음·숨으로 빈 곳에서만 나눈다) */
    {
      const LO = 0.06, HI = 0.48, MIN = 4, GAP = 0.06 * fpsP, LEN = 0.15 * fpsP;
      const keep = (u, v) => {
        if (v - u < MIN) return;
        let m = 0;
        for (let i = u; i < v; i++) m += conf[i];
        if ((m / (v - u)) * Math.sqrt(Math.min(1, (v - u) / LEN)) < HI) return;
        for (let i = u; i < v; i++) pitch[i] = path[i];
      };
      const segment = (u, v) => {
        while (u < v && conf[u] < LO) u++;
        while (v > u && conf[v - 1] < LO) v--;
        let from = u, gap = 0;
        for (let i = u; i < v; i++) {
          if (conf[i] < LO) { gap++; continue; }
          if (gap > GAP) { keep(from, i - gap); from = i; }
          gap = 0;
        }
        keep(from, v);
      };
      let from = 0, ref = path[0];
      for (let i = 1; i <= n2; i++) {
        if (i < n2 && Math.abs(path[i] - ref) < 0.8) { ref = ref * 0.7 + path[i] * 0.3; continue; }
        segment(from, i);
        from = i;
        ref = path[i];
      }
    }
    // 5점 중앙값
    {
      const out = new Float32Array(n2).fill(NaN);
      const w = [];
      for (let i = 0; i < n2; i++) {
        if (Number.isNaN(pitch[i])) continue;
        w.length = 0;
        for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < n2 && !Number.isNaN(pitch[k])) w.push(pitch[k]);
        out[i] = median(w);
      }
      pitch = out;
    }

    /* 음표 나누기 */
    const tP = (i) => i / fpsP + offP;
    const notes = [];
    {
      let curN = null;
      const close = () => {
        if (curN && curN.i1 - curN.i0 + 1 >= 3) {
          const t0 = tP(curN.i0) - 0.5 / fpsP, t1 = tP(curN.i1) + 0.5 / fpsP;
          let cs = 0;
          for (let k = curN.i0; k <= curN.i1; k++) cs += conf[k];
          notes.push({ t0, t1, midi: median(curN.ms), conf: cs / (curN.i1 - curN.i0 + 1), vel: 0 });
        }
        curN = null;
      };
      for (let i = 0; i < n2; i++) {
        const m = pitch[i];
        if (Number.isNaN(m)) { close(); continue; }
        const rise = i > 1 && fE[i] > fE[i - 2] * 2.2 && fE[i] > eGate * 4;
        if (curN && Math.abs(m - curN.ref) < 0.75 && !(rise && i - curN.i0 > 5)) {
          curN.ms.push(m);
          curN.i1 = i;
          curN.ref = curN.ref * 0.8 + m * 0.2;
        } else {
          close();
          curN = { i0: i, i1: i, ms: [m], ref: m };
        }
      }
      close();
      for (const n of notes) {
        let s = 0, c = 0;
        for (let t = n.t0; t < n.t1; t += 0.03) { s += dynAt(t); c++; }
        n.vel = c ? s / c : 0.5;
      }
    }

    /* 노래 구절 (가사 자동 맞춤에 사용) */
    const phrases = [];
    {
      let s = -1;
      for (let i = 0; i <= n2; i++) {
        const v = i < n2 && !Number.isNaN(pitch[i]);
        if (v && s < 0) s = i;
        if (!v && s >= 0) { phrases.push({ t0: tP(s), t1: tP(i - 1) }); s = -1; }
      }
      for (let k = phrases.length - 2; k >= 0; k--) {
        if (phrases[k + 1].t0 - phrases[k].t1 < 0.4) {
          phrases[k].t1 = phrases[k + 1].t1;
          phrases.splice(k + 1, 1);
        }
      }
      for (let k = phrases.length - 1; k >= 0; k--) if (phrases[k].t1 - phrases[k].t0 < 0.45) phrases.splice(k, 1);
    }

    /* 크로마 정규화 + 조성 */
    const keyAcc = new Float32Array(12);
    for (let i = 0; i < n2; i++) {
      let mx = 0;
      for (let p = 0; p < 12; p++) mx = Math.max(mx, chroma[i * 12 + p]);
      const wgt = Math.sqrt(fE[i]);
      for (let p = 0; p < 12; p++) {
        const v = mx > 0 ? chroma[i * 12 + p] / mx : 0;
        chroma[i * 12 + p] = v;
        keyAcc[p] += v * wgt;
      }
    }
    const key = detectKey(keyAcc);

    /* ---------- 4. 타격 세기 곡선 (박자의 재료) ---------- */
    prog(0.76, '박자를 찾는 중 · Beats');
    await yieldUI();
    const env = onsetOf(flux, fpsO);

    /* ---------- 5. 타격 이벤트 ---------- */
    prog(0.84, '타격을 나누는 중 · Hits');
    await yieldUI();
    const toEv = (pk, floor = 0) => pk.filter((p) => p.s >= floor).map((p) => ({ t: p.i / fpsO + offO, s: p.s }));
    const kick = toEv(pickPeaks(fLow, fpsO, dynRaw, { win: 0.35, k: 1.6, minGap: 0.12, floorQ: 0.5 }), 0.35);
    const snare = toEv(pickPeaks(fSn, fpsO, dynRaw, { win: 0.35, k: 1.7, minGap: 0.18, floorQ: 0.55 }), 0.4);
    const hat = toEv(pickPeaks(fHi, fpsO, dynRaw, { win: 0.25, k: 1.5, minGap: 0.07, floorQ: 0.5 }));

    /* 전체 파형 요약 (타임라인용) */
    const OV = 1200, overview = new Float32Array(OV);
    for (let k = 0; k < OV; k++) {
      const a = Math.floor((k / OV) * len), b = Math.floor(((k + 1) / OV) * len);
      let m = 0;
      for (let i = a; i < b; i += 4) m = Math.max(m, Math.abs(x[i]));
      overview[k] = m;
    }

    // 음역 (화면 높이에 맞추기)
    const ms = notes.map((n) => n.midi);
    let pLo2 = ms.length ? percentile(ms, 0.04) - 2 : 55, pHi2 = ms.length ? percentile(ms, 0.96) + 2 : 79;
    if (pHi2 - pLo2 < 12) { const c = (pHi2 + pLo2) / 2; pLo2 = c - 6; pHi2 = c + 6; }

    /* 결 (Step 0): 저음·고음 세기, 소리의 밝기(음색), 절정 직전 차오름 — 모두 강약 격자(fpsO) 위 0~1 */
    const bass = envelope(norm(eLo, 0.97), fpsO, 0.015, 0.18);
    const treble = envelope(norm(eHi, 0.97), fpsO, 0.01, 0.12);
    const bright = timbre(cent, dynRaw, fpsO);

    /* ---------- 6. 박·마디·구성 ---------- */
    prog(0.92, '박과 마디, 구성을 읽는 중 · Beats, bars & sections');
    await yieldUI();
    const A = {
      duration, fpsO, offO, fpsP, offP,
      dyn, dynRaw, energy, flux: env, cent, bass, treble, bright,
      pitch, conf, chroma, notes, phrases, key,
      kick, snare, hat, overview,
      pitchRange: [pLo2, pHi2],
      core: { fLow, fSn, lowC }, // 박을 손으로 고칠 때 다시 쓰는 중간 결과
    };
    if (!voiceOnly) Object.assign(A, rhythm(A));
    prog(1, '완료 · Done');
    return A;
  };

  /* 박을 손으로 고치기: 무거운 분석은 그대로 두고 박·마디·구간만 다시 정한다.
   *  fix = { bpm, taps: [초, …] (사용자가 누른 마디 첫 박), meter: 3|4 } — 있는 것만. bpm이 있으면 누른 자리는 첫 박의 위치로만 쓴다 */
  MV.retime = function (A, fix) { return Object.assign({}, A, rhythm(A, fix)); };

  /* 보컬만 있는 파일에서 읽은 멜로디(V)를 원곡 분석(A)에 얹는다 — 박·화성·강약은 원곡 그대로 */
  MV.withVoice = function (A, V, fix) {
    const n = A.pitch.length, pitch = new Float32Array(n).fill(NaN), conf = new Float32Array(n);
    pitch.set(V.pitch.subarray(0, n));
    conf.set(V.conf.subarray(0, n));
    const inSong = (x) => x.t1 <= A.duration;
    const B = Object.assign({}, A, { pitch, conf, notes: V.notes.filter(inSong), phrases: V.phrases.filter(inSong), pitchRange: V.pitchRange });
    return Object.assign(B, rhythm(B, fix));
  };

  /* ---------- 박·마디·구간 ----------
   * ① 빠르기: 한 박뿐 아니라 반 박·2박·마디·2마디 주기가 함께 살아 있는 후보를 고른다.
   *    (점 리듬 때문에 생기는 2:3·3:4 가짜 주기는 '반 박' 자리에 타격이 없다)
   * ② 박 위치: Ellis 동적계획법. 조용해서 버리는 박도 '몇 번째 박인지'는 계속 센다 → 쉬고 나와도 마디가 밀리지 않는다
   * ③ 마디 첫 박: 저음 타격·화음 바뀜·스네어(2·4박)를 근거로 박마다 위상을 추적(Viterbi).
   *    두 박짜리 마디가 끼어드는 곡도 따라가되, 여러 마디에 걸친 근거가 있을 때만 바꾼다 */
  const BAR_W = { lo: 0.6, ch: 1, lch: 0.8, rise: 0.5, sn: 0.45, jump: 9, back: 1, low: 0.8, per: 2.4 };
  const toConf = (support) => clamp01((support - 0.3) / 0.9), NO_BEAT = 0.15;
  function rhythm(A, fix) {
    const { flux: env, fpsO, offO, fpsP, offP, duration, dynRaw, chroma, cent, conf } = A, { fLow, fSn, lowC } = A.core;
    const n1 = env.length, n2 = chroma.length / 12;
    const setBpm = (fix && fix.bpm) || 0;
    const taps = ((fix && fix.taps) || []).slice().sort((a, b) => a - b);
    const tapGap = taps.length >= 3 ? median(taps.slice(1).map((t, k) => t - taps[k])) : 0;
    const perBeat = tapGap > 0 && tapGap < 0.95; // 마디가 아니라 박마다 누른 경우

    /* ① 빠르기 */
    const MAXL = Math.min(n1 - 2, Math.ceil((8.3 * 60 * fpsO) / 50));
    const autocorr = (x, maxL) => {
      const out = new Float32Array(maxL + 2), z = new Float32Array(n1);
      let mean = 0, v0 = 0;
      for (let i = 0; i < n1; i++) mean += x[i];
      mean /= n1;
      for (let i = 0; i < n1; i++) { z[i] = x[i] - mean; v0 += z[i] * z[i]; }
      for (let L = Math.round((fpsO * 60) / 420); L <= maxL; L++) {
        let s = 0;
        for (let i = 0; i + L < n1; i++) s += z[i] * z[i + L];
        out[L] = v0 ? s / v0 : 0;
      }
      return out;
    };
    const ac = autocorr(env, MAXL), acS = autocorr(onsetOf(fSn, fpsO), Math.min(MAXL, Math.ceil((2.1 * 60 * fpsO) / 50)));
    // 주기 L 근처(±2%)에서 가장 센 값
    const peakAt = (L, arr) => {
      const a = arr || ac;
      let m = -1;
      for (let i = Math.max(1, Math.floor(L * 0.98)); i <= Math.min(a.length - 2, Math.ceil(L * 1.02)); i++) if (a[i] > m) m = a[i];
      return m;
    };
    const support = (b) => {
      const L = (60 * fpsO) / b;
      const bar = Math.max(0.7 * peakAt(4 * L) + 0.5 * peakAt(8 * L), 0.7 * peakAt(3 * L) + 0.5 * peakAt(6 * L));
      // 스네어는 보통 한 박 걸러(2·4박) 나온다 — 매 박마다 나오면 절반 빠르기로 읽은 것
      const back = Math.max(0, peakAt(2 * L, acS) - Math.max(0, peakAt(L, acS)));
      return peakAt(L) + 0.5 * peakAt(2 * L) + bar + 0.8 * peakAt(L / 2) + BAR_W.back * back;
    };
    const prior = (b) => Math.exp(-0.5 * Math.pow(Math.log2(b / 110) / 0.7, 2));
    const scan = [];
    for (let b = 60; b <= 190; b *= 1.005) scan.push({ b, s: support(b) * prior(b) });
    scan.sort((a, b) => b.s - a.s);
    let cands = [];
    for (const c of scan) if (cands.length < 5 && c.s > 0.6 * scan[0].s && cands.every((d) => Math.abs(Math.log2(d.b / c.b)) > 0.06)) cands.push(c);
    let meterFix = (fix && fix.meter) || 0, freeGrid = null;
    if (setBpm) cands = [{ b: setBpm, s: 1 }];
    else if (tapGap) {
      let bpm;
      if (perBeat) bpm = 60 / tapGap;
      else {
        const b4 = 240 / tapGap, b3 = 180 / tapGap;
        if (!meterFix) meterFix = support(b3) * prior(b3) > 1.25 * support(b4) * prior(b4) ? 3 : 4;
        bpm = meterFix === 3 ? b3 : b4;
      }
      // 손으로 누른 오차(±3%)는 소리의 주기에 맞춘다
      let best = bpm, s0 = -1e9;
      for (let b = bpm * 0.97; b <= bpm * 1.03; b *= 1.002) { const s = support(b) - 4 * Math.abs(Math.log2(b / bpm)); if (s > s0) { s0 = s; best = b; } }
      cands = [{ b: best, s: 1 }];
      // 소리에 박이 없으면(파도·종·자유로운 노래) 잡음에 끌려가지 않게 누른 간격 그대로 격자를 깐다
      if (toConf(support(best)) < NO_BEAT) freeGrid = tapLine(taps, tapGap, perBeat ? 1 : meterFix || 4);
    }
    const top = cands[0] ? cands[0].s : 1;

    // 1 → 2 → 4 → 8박 주기로 좁혀 가며 정밀하게
    const refine = (b) => {
      let P = (60 * fpsO) / b;
      for (const [m, r] of [[1, 0.025], [2, 0.02], [4, 0.012], [8, 0.008]]) {
        const c = m * P;
        let bi = Math.round(c);
        for (let i = Math.floor(c * (1 - r)); i <= Math.min(MAXL - 1, Math.ceil(c * (1 + r))); i++) if (ac[i] > ac[bi]) bi = i;
        if (bi >= MAXL || ac[bi] < 0.08 || ac[bi] < ac[bi - 1] || ac[bi] < ac[bi + 1]) continue;
        const den = ac[bi - 1] - 2 * ac[bi] + ac[bi + 1];
        P = (bi + (den < 0 ? clampTo((0.5 * (ac[bi - 1] - ac[bi + 1])) / den, 0.5) : 0)) / m;
      }
      return (60 * fpsO) / P;
    };

    /* ② 박 위치 (Ellis 동적계획법) */
    const layBeats = (bpm, drive) => {
      const P = (60 * fpsO) / bpm;
      const C = new Float32Array(n1), back = new Int32Array(n1).fill(-1), tight = 100;
      const lo2 = Math.round(2 * P), hi2 = Math.max(1, Math.round(P / 2));
      const pen = new Float32Array(lo2 + 1);
      for (let d = hi2; d <= lo2; d++) { const lr = Math.log(d / P); pen[d] = tight * lr * lr; }
      for (let t = 0; t < n1; t++) {
        let bv = -1e9, bi = -1;
        for (let tau = Math.max(0, t - lo2); tau <= t - hi2; tau++) {
          const v = C[tau] - pen[t - tau];
          if (v > bv) { bv = v; bi = tau; }
        }
        C[t] = drive[t] + (bi >= 0 ? Math.max(0, bv) : 0);
        back[t] = bv > 0 ? bi : -1;
      }
      let te = n1 - 1, tv = -1e9;
      for (let t = Math.max(0, n1 - Math.round(P)); t < n1; t++) if (C[t] > tv) { tv = C[t]; te = t; }
      const all = [];
      for (let t = te; t >= 0; t = back[t]) { all.push(t); if (back[t] < 0) break; }
      return all.reverse();
    };

    /* ③ 마디 첫 박 */
    const iP = (t) => Math.max(0, Math.min(n2 - 1, Math.round((t - offP) * fpsP)));
    const around = (arr, i) => { let m = 0; for (let d = -3; d <= 3; d++) if (arr[i + d] > m) m = arr[i + d]; return m; };
    const change = (c, t, w) => 1 - cosSim(meanChroma(c, iP(t - w), iP(t - 0.03)), meanChroma(c, iP(t + 0.03), iP(t + w)));
    const layBars = (bpm, all) => {
      const N = all.length, T = all.map((i) => i / fpsO + offO), spb = 60 / bpm;
      const ft = { lo: [], sn: [], ch: [], lch: [], rise: [] };
      for (let k = 0; k < N; k++) {
        const t = T[k];
        ft.lo.push(around(fLow, all[k]));
        ft.sn.push(around(fSn, all[k]));
        ft.ch.push(0.5 * (change(chroma, t, spb) + change(chroma, t, 2 * spb)));
        ft.lch.push(0.5 * (change(lowC, t, spb) + change(lowC, t, 2 * spb)));
        let a = 0, b = 0;
        const w = Math.round(2 * spb * fpsO);
        for (let d = 1; d <= w; d += 3) { a += dynRaw[Math.max(0, all[k] - d)]; b += dynRaw[Math.min(n1 - 1, all[k] + d)]; }
        ft.rise.push(Math.max(0, ((b - a) * 3) / w));
      }
      const D = new Float32Array(N), Sn = new Float32Array(N);
      for (const key in ft) {
        const ref = percentile(ft[key], 0.9) || 1;
        let mean = 0;
        const v = ft[key].map((x) => Math.min(1.5, x / ref));
        for (const x of v) mean += x;
        mean /= N || 1;
        for (let k = 0; k < N; k++) (key === 'sn' ? Sn : D)[k] += BAR_W[key] * (v[k] - mean);
      }
      const track = (m) => {
        const obs = (k, pos) => (pos === 0 ? D[k] : pos === 2 && m === 4 ? -0.1 * D[k] : -0.4 * D[k]) + (m === 4 ? (pos & 1 ? Sn[k] : -Sn[k]) : 0);
        const J = BAR_W.jump;
        let S = new Float64Array(m);
        const bk = new Int8Array(N * m);
        for (let k = 0; k < N; k++) {
          let bi = 0;
          for (let c = 1; c < m; c++) if (S[c] > S[bi]) bi = c;
          const nx = new Float64Array(m);
          for (let c = 0; c < m; c++) {
            const sw = S[bi] - J > S[c];
            bk[k * m + c] = sw ? bi : c;
            nx[c] = (sw ? S[bi] - J : S[c]) + obs(k, (((k - c) % m) + m) % m);
          }
          S = nx;
        }
        let c = 0;
        for (let i = 1; i < m; i++) if (S[i] > S[c]) c = i;
        const total = S[c], pos = new Int8Array(N);
        for (let k = N - 1; k >= 0; k--) { pos[k] = (((k - c) % m) + m) % m; c = bk[k * m + c]; }
        // 고른 위상이 다른 위상보다 얼마나 뚜렷한가
        let own = 0, alt = -1e9, norm = 0;
        for (let k = 0; k < N; k++) { own += obs(k, pos[k]); norm += Math.abs(D[k]) + Math.abs(Sn[k]); }
        for (let sft = 1; sft < m; sft++) { let s = 0; for (let k = 0; k < N; k++) s += obs(k, (pos[k] + sft) % m); alt = Math.max(alt, s); }
        return { m, pos, per: N ? total / N : 0, margin: norm ? (own - alt) / norm : 0 };
      };
      const t4 = track(4), t3 = track(3);
      const bar = meterFix === 3 || (!meterFix && t3.per > 1.25 * t4.per && t3.margin > 0.1) ? t3 : t4;
      return { bpm, all, T, N, bar, t3, t4 };
    };

    /* 후보마다 박을 놓아 보고 마디 구조가 가장 또렷한 것을 고른다.
     * 박은 두 가지로 놓아 본다: 전체 타격 기준 / 저음(킥·베이스)을 더한 기준 — 엇박 하이햇이나 엇박 베이스에 붙지 않게 */
    const low = onsetOf(fLow, fpsO), drive2 = new Float32Array(n1);
    for (let i = 0; i < n1; i++) drive2[i] = 0.7 * env[i] + BAR_W.low * low[i];
    const tryAt = (b, s) => [env, drive2].map((d) => { const bpm = refine(b), r = layBars(bpm, layBeats(bpm, d)); r.score = s / top + BAR_W.per * r.bar.per; return r; });
    const onGrid = ({ t0, beat }) => {
      const all = [], k0 = Math.ceil((offO - t0) / beat);
      for (let t = t0 + k0 * beat; t < duration && (t - offO) * fpsO < n1 - 1; t += beat) all.push(Math.round((t - offO) * fpsO));
      const r = layBars(60 / beat, all), m = r.bar.m;
      for (let k = 0; k < r.N; k++) r.bar.pos[k] = (((k + k0) % m) + m) % m;
      return r;
    };
    const runs = freeGrid ? [onGrid(freeGrid)] : cands.flatMap((c) => tryAt(c.b, c.s)).sort((a, b) => b.score - a.score);
    const { bpm, all, T, N, bar } = runs[0];
    if (taps.length && N && !freeGrid) alignToTaps(bar, T, perBeat || setBpm ? [taps[0]] : taps, tapGap);
    /* 확신도 0~1 — 정답을 아는 곡·발매곡·박이 없는 소리(종·파도·무반주)로 재서 정한 눈금.
     * 박이 없는 소리는 0, 발매곡은 0.5 이상. 사람이 고친 값은 그대로 믿는다 */
    const byHand = !!(taps.length || setBpm || (fix && fix.meter));
    const beatConf = byHand ? 1 : toConf(support(bpm));
    const barConf = byHand ? 1 : beatConf && clamp01((bar.margin - 0.08) / 0.22);

    /* 소리가 거의 없는 곳의 박은 보이지 않게 (세기는 ②에서 이미 이어서 했다) */
    const eS = movingAvg(dynRaw, Math.round(0.5 * fpsO));
    const beats = [], downbeat = [];
    for (let k = 0; k < N; k++) if (eS[all[k]] > 0.12) { beats.push(T[k]); downbeat.push(bar.pos[k] === 0); }
    const hasBeat = beatConf >= NO_BEAT;

    const sections = findSections({ beats, downbeat, duration, chroma, n2, fpsP, offP, dynRaw, fpsO, offO, cent, conf });
    const { build, drops } = buildCurve(sections, duration, fpsO, offO, n1);
    // 박이 없는 소리(종·파도·자유로운 노래)에 거짓 박으로 빛을 깜빡이지 않는다 — 구간을 나누는 눈금으로만 썼다
    if (!hasBeat) beats.length = downbeat.length = 0;
    return { bpm, beats, downbeat, meter: bar.m, hasBeat, beatConf, barConf, byHand, sections, build, drops };
  }
  // 누른 자리들을 지나는 일정한 간격(최소제곱 직선). per = 누른 간격 하나에 든 박 수
  function tapLine(taps, gap, per) {
    const k = taps.map((t) => Math.round((t - taps[0]) / gap)), n = taps.length;
    const mk = k.reduce((s, v) => s + v, 0) / n, mt = taps.reduce((s, v) => s + v, 0) / n;
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) { a += (k[i] - mk) * (taps[i] - mt); b += (k[i] - mk) ** 2; }
    const step = b ? a / b : gap;
    return { t0: mt - mk * step, beat: step / per };
  }
  /* 사람이 누른 자리가 항상 이긴다: 누른 박이 마디 첫 박이 되도록 전체를 민다(찾아 둔 2박짜리 마디는 그대로 둔다).
   * 곡의 다른 곳에서 또 누르면 거기서부터 새로 맞춘다 */
  function alignToTaps(bar, T, taps, gap) {
    const near = (t) => { let bi = 0; for (let k = 1; k < T.length; k++) if (Math.abs(T[k] - t) < Math.abs(T[bi] - t)) bi = k; return bi; };
    const groups = [];
    for (const t of taps) {
      const g = groups[groups.length - 1];
      if (g && t - g.last < 2.5 * gap) { g.ks.push(near(t)); g.last = t; } else groups.push({ ks: [near(t)], last: t });
    }
    const was = Int8Array.from(bar.pos);
    groups.forEach((g, i) => {
      const votes = new Array(bar.m).fill(0);
      for (const k of g.ks) votes[was[k]]++;
      const off = votes.indexOf(Math.max(...votes));
      const to = i + 1 < groups.length ? groups[i + 1].ks[0] : T.length;
      // 누른 간격이 마디와 딱 맞으면 누른 동안은 그대로, 그 앞뒤는 이어서 (누르는 도중에 자동 판단이 흔들린 곳도 바로잡힌다)
      const a = g.ks[0], b = g.ks[g.ks.length - 1], exact = g.ks.every((k) => (k - a) % bar.m === 0);
      for (let k = i ? a : 0; k < to; k++) {
        const o = !exact ? off : k < a ? was[a] : k > b ? was[b] : -1;
        bar.pos[k] = o < 0 ? (k - a) % bar.m : (was[k] - o + bar.m) % bar.m;
      }
    });
  }
  // 타격 세기: 주변 평균보다 솟은 만큼, 표준편차로 나눠 곡마다 같은 눈금으로
  function onsetOf(x, fps) {
    const n = x.length, m = movingAvg(x, Math.round(0.2 * fps)), out = new Float32Array(n);
    let s2 = 0;
    for (let i = 0; i < n; i++) { out[i] = Math.max(0, x[i] - m[i]); s2 += out[i] * out[i]; }
    const sd = Math.sqrt(s2 / n) || 1;
    for (let i = 0; i < n; i++) out[i] /= sd;
    return movingAvg(out, 1);
  }
  const clampTo = (v, m) => (v < -m ? -m : v > m ? m : v);

  // 곡 전체 기준으로 0~1 (상위 q 백분위 = 1)
  function norm(arr, q) {
    const ref = percentile(arr, q) || 1, out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = Math.min(1, arr[i] / ref);
    return out;
  }
  // 빠르게 오르고 천천히 내려오는 포락선 (초 단위)
  function envelope(arr, fps, att, rel) {
    const a = Math.exp(-1 / (att * fps)), r = Math.exp(-1 / (rel * fps)), out = new Float32Array(arr.length);
    let y = 0;
    for (let i = 0; i < arr.length; i++) { const v = arr[i]; y = v > y ? a * y + (1 - a) * v : r * y + (1 - r) * v; out[i] = y; }
    return out;
  }
  // 소리의 밝기: 스펙트럼 무게중심을 로그 눈금으로, 곡 안에서 5~95% → 0~1. 조용한 틈은 앞의 값을 유지, 0.35초로 부드럽게
  function timbre(cent, dynRaw, fps) {
    const n = cent.length, lg = new Float32Array(n);
    for (let i = 0; i < n; i++) lg[i] = Math.log2(Math.max(60, cent[i]));
    const voiced = lg.filter((_, i) => dynRaw[i] > 0.15);
    const lo = percentile(voiced.length ? voiced : lg, 0.05), hi = percentile(voiced.length ? voiced : lg, 0.95);
    const out = new Float32Array(n), k = 1 - Math.exp(-1 / (0.35 * fps));
    let y = 0.5;
    for (let i = 0; i < n; i++) {
      if (dynRaw[i] > 0.15) y += (clamp01((lg[i] - lo) / (hi - lo + 1e-6)) - y) * k;
      out[i] = y;
    }
    return out;
  }
  // 절정 직전 차오름: 절정 구간이거나 앞 구간보다 크게 세지는 구간이 시작하기 전 최대 8초 동안 0→1 (시작하는 순간 = drop)
  function buildCurve(sections, duration, fps, off, n) {
    const build = new Float32Array(n), drops = [];
    for (let i = 1; i < sections.length; i++) {
      const s = sections[i], p = sections[i - 1];
      if (!(s.climax || s.level - p.level > 0.25)) continue;
      const lead = Math.min(8, (s.t0 - p.t0) * 0.6);
      if (lead < 1.5) continue;
      drops.push({ t: s.t0, s: s.climax ? 1 : clamp01(0.5 + s.level - p.level) });
      const a = Math.max(0, Math.round((s.t0 - lead - off) * fps)), b = Math.min(n, Math.round((s.t0 - off) * fps));
      for (let k = a; k < b; k++) { const x = (k - a) / Math.max(1, b - a); build[k] = Math.max(build[k], x * x); }
    }
    return { build, drops };
  }

  function meanChroma(chroma, a, b) {
    const out = new Float32Array(12);
    if (b <= a) b = a + 1;
    for (let i = a; i < b; i++) for (let p = 0; p < 12; p++) out[p] += chroma[i * 12 + p] || 0;
    return out;
  }
  function cosSim(a, b) {
    let s = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na && nb ? s / Math.sqrt(na * nb) : 0;
  }

  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  function detectKey(acc) {
    const maj = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const min = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    const corr = (prof, r) => {
      const a = [], b = [];
      for (let i = 0; i < 12; i++) { a.push(acc[(i + r) % 12]); b.push(prof[i]); }
      const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
      let s = 0, sa = 0, sb = 0;
      for (let i = 0; i < 12; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
      return s / Math.sqrt(sa * sb + 1e-12);
    };
    let best = { name: '', score: -2, tonic: 0, mode: 'major' };
    for (let r = 0; r < 12; r++) {
      const a = corr(maj, r), b = corr(min, r);
      if (a > best.score) best = { name: NAMES[r] + ' major', score: a, tonic: r, mode: 'major' };
      if (b > best.score) best = { name: NAMES[r] + ' minor', score: b, tonic: r, mode: 'minor' };
    }
    return best;
  }

  function findSections(o) {
    const { beats, downbeat, duration, chroma, n2, fpsP, offP, dynRaw, fpsO, offO, cent, conf } = o;
    // 마디 경계
    let bounds = beats.filter((_, k) => downbeat[k]);
    if (bounds.length < 8) {
      bounds = [];
      for (let t = 0; t < duration; t += 4) bounds.push(t);
    }
    if (bounds[0] > 0.5) bounds.unshift(0);
    else bounds[0] = 0;
    bounds.push(duration);
    const nb = bounds.length - 1;
    const iO = (t) => Math.max(0, Math.min(dynRaw.length - 1, Math.round((t - offO) * fpsO)));
    const iP = (t) => Math.max(0, Math.min(n2 - 1, Math.round((t - offP) * fpsP)));
    const centRef = percentile(cent, 0.95) || 1;
    const feats = [], eBar = [];
    for (let b = 0; b < nb; b++) {
      const a0 = iO(bounds[b]), a1 = Math.max(a0 + 1, iO(bounds[b + 1]));
      let e = 0, c = 0;
      for (let i = a0; i < a1; i++) { e += dynRaw[i]; c += cent[i]; }
      e /= a1 - a0; c /= a1 - a0;
      const p0 = iP(bounds[b]), p1 = Math.max(p0 + 1, iP(bounds[b + 1]));
      const ch = meanChroma(chroma, p0, p1);
      let mx = 0;
      for (const v of ch) mx = Math.max(mx, v);
      let vc = 0;
      for (let i = p0; i < p1; i++) vc += conf[i];
      vc /= p1 - p0;
      const f = [];
      for (let p = 0; p < 12; p++) f.push(mx ? ch[p] / mx : 0);
      f.push(e * 3.2, (c / centRef) * 1.6, vc * 1.5);
      feats.push(f);
      eBar.push(e);
    }
    // 노벨티 (체커보드 커널)
    const S = (i, j) => {
      let d = 0;
      const a = feats[i], b = feats[j];
      for (let k = 0; k < a.length; k++) d += (a[k] - b[k]) ** 2;
      return Math.exp(-d / 2.5);
    };
    const K = 4, nov = new Float32Array(nb);
    for (let i = 0; i < nb; i++) {
      // 같은 쪽(앞-앞, 뒤-뒤) 평균 유사도 − 건너편(앞-뒤) 평균 유사도. 가장자리에서도 치우치지 않게 가중치로 나눈다
      let sw = 0, ww = 0, sc = 0, wc = 0;
      for (let a = -K; a < K; a++) {
        for (let b = -K; b < K; b++) {
          const ia = i + a, ib = i + b;
          if (ia < 0 || ib < 0 || ia >= nb || ib >= nb) continue;
          const g = Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * (K * 0.7) ** 2));
          if (a < 0 === b < 0) { sw += g * S(ia, ib); ww += g; }
          else { sc += g * S(ia, ib); wc += g; }
        }
      }
      nov[i] = ww && wc ? sw / ww - sc / wc : 0;
    }
    let mean = 0, sd = 0;
    for (const v of nov) mean += v;
    mean /= nb || 1;
    for (const v of nov) sd += (v - mean) ** 2;
    sd = Math.sqrt(sd / (nb || 1));
    const MIN_SEC = 7; // 초
    const cuts = [0];
    for (let i = 1; i < nb; i++) {
      if (!(nov[i] > nov[i - 1] && (i + 1 >= nb || nov[i] >= nov[i + 1]))) continue;
      // 주변(±3마디)보다 뚜렷하게 솟은 봉우리만
      let mn = Infinity;
      for (let j = Math.max(0, i - 3); j <= Math.min(nb - 1, i + 3); j++) mn = Math.min(mn, nov[j]);
      if (nov[i] > Math.max(0.06, mean - 0.5 * sd) && nov[i] - mn > 0.05) {
        const last = cuts[cuts.length - 1];
        if (bounds[i] - bounds[last] >= MIN_SEC) cuts.push(i);
        else if (cuts.length > 1 && nov[i] > nov[last]) cuts[cuts.length - 1] = i;
      }
    }
    while (cuts.length > 1 && bounds[nb] - bounds[cuts[cuts.length - 1]] < MIN_SEC * 0.6) cuts.pop();
    cuts.push(nb);
    const secs = [];
    for (let s = 0; s < cuts.length - 1; s++) {
      const b0 = cuts[s], b1 = cuts[s + 1];
      const f = new Array(feats[0].length).fill(0);
      let e = 0;
      for (let b = b0; b < b1; b++) { e += eBar[b]; feats[b].forEach((v, k) => (f[k] += v)); }
      secs.push({ t0: bounds[b0], t1: bounds[b1], energy: e / (b1 - b0), feat: f.map((v) => v / (b1 - b0)), bars: b1 - b0 });
    }
    // 세기 순위 → level, 비슷한 구간은 같은 글자
    const sorted = secs.map((s) => s.energy).sort((a, b) => a - b);
    const eMin = sorted[0], eMax = sorted[sorted.length - 1];
    const reps = [];
    for (const s of secs) {
      const rank = sorted.indexOf(s.energy) / Math.max(1, sorted.length - 1);
      const abs = eMax > eMin ? (s.energy - eMin) / (eMax - eMin) : 0.5;
      s.level = clamp01(0.5 * rank + 0.5 * abs);
      let label = -1;
      for (let r = 0; r < reps.length; r++) {
        let d = 0;
        for (let k = 0; k < s.feat.length; k++) d += (reps[r][k] - s.feat[k]) ** 2;
        if (Math.sqrt(d) < 0.5) { label = r; break; }
      }
      if (label < 0) { reps.push(s.feat); label = reps.length - 1; }
      s.label = String.fromCharCode(65 + (label % 26));
      delete s.feat;
    }
    const top = secs.reduce((m, s) => (s.energy > m.energy ? s : m), secs[0]);
    if (top) top.climax = true;
    return secs;
  }

  MV.analysisInternals = { makeFFT, percentile };
})();
