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

  async function toMono(buffer) {
    const len = Math.max(1, Math.ceil(buffer.duration * SR));
    const oc = new OfflineAudioContext(1, len, SR);
    const s = oc.createBufferSource();
    s.buffer = buffer;
    s.connect(oc.destination);
    s.start();
    const r = await oc.startRendering();
    return r.getChannelData(0);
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

  MV.analyze = async function (audioBuffer, onProgress) {
    const prog = (p, label) => onProgress && onProgress(p, label);
    prog(0.01, '소리를 고르는 중 · Preparing');
    const x = await toMono(audioBuffer);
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
    const chroma = new Float32Array(n2 * 12);
    const loc = [];
    for (let i = 0; i < n2; i++) {
      const off = i * H2;
      for (let k = 0; k < N2; k++) {
        const v = off + k < len ? x[off + k] : 0;
        re2[k] = v * w2[k];
        im2[k] = 0;
      }
      fft2(re2, im2);
      let e = 0;
      for (let k = 0; k < half2; k++) {
        const m = Math.sqrt(re2[k] * re2[k] + im2[k] * im2[k]);
        spec[k] = Math.sqrt(m);
        const p = pcOf[k];
        if (p >= 0) { chroma[i * 12 + p] += m; e += m * m; }
      }
      fE[i] = e;
      let bv = 0, sum = 0;
      for (let c = 0; c < NC; c++) {
        let s = 0;
        for (let h = 0; h < NH; h++) {
          const b = hb[c * NH + h];
          if (b < 0) break;
          const a0 = spec[b - 1], a1 = spec[b], a2 = spec[b + 1];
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
    const conf = new Float32Array(n2);
    let pitch = new Float32Array(n2).fill(NaN);
    for (let i = 0; i < n2; i++) {
      if (sel[i] < 0 || fE[i] < eGate) continue;
      const v = candV[i * KC + sel[i]];
      const ref = Math.max(0.5 * vRef, 1.25 * locRef[i]);
      const c = clamp01((peaky[i] - pLo) / (pHi - pLo)) * clamp01((v - 0.3 * vRef) / (0.45 * vRef)) * clamp01((v - 0.5 * ref) / (0.35 * ref));
      conf[i] = c;
      if (c > 0.3) pitch[i] = candM[i * KC + sel[i]];
    }
    // 짧은 섬 제거 + 5점 중앙값
    {
      let s = -1;
      for (let i = 0; i <= n2; i++) {
        const voiced = i < n2 && !Number.isNaN(pitch[i]);
        if (voiced && s < 0) s = i;
        if (!voiced && s >= 0) {
          if (i - s < 4) for (let k = s; k < i; k++) pitch[k] = NaN;
          s = -1;
        }
      }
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

    /* ---------- 4. 박자 ---------- */
    prog(0.76, '박자를 찾는 중 · Beats');
    await yieldUI();
    let env = new Float32Array(n1);
    {
      const m = movingAvg(flux, Math.round(0.2 * fpsO));
      let s2 = 0;
      for (let i = 0; i < n1; i++) { env[i] = Math.max(0, flux[i] - m[i]); s2 += env[i] * env[i]; }
      const sd = Math.sqrt(s2 / n1) || 1;
      for (let i = 0; i < n1; i++) env[i] /= sd;
      env = movingAvg(env, 1);
    }
    let bpm = 0, beats = [], downbeat = [];
    {
      const minL = Math.round((fpsO * 60) / 200), maxL = Math.round((fpsO * 60) / 50);
      const ac = new Float32Array(maxL + 2);
      for (let L = minL; L <= maxL + 1; L++) {
        let s = 0;
        for (let i = 0; i + L < n1; i++) s += env[i] * env[i + L];
        ac[L] = s / (n1 - L);
      }
      let bL = minL, bS = -1;
      for (let L = minL; L <= maxL; L++) {
        const b = (60 * fpsO) / L;
        const w = Math.exp(-0.5 * Math.pow(Math.log2(b / 115) / 0.9, 2));
        const s = ac[L] * w;
        if (s > bS) { bS = s; bL = L; }
      }
      let Lf = bL;
      if (bL > minL && bL < maxL) {
        const den = ac[bL - 1] - 2 * ac[bL] + ac[bL + 1];
        if (den !== 0) Lf = bL + Math.max(-0.5, Math.min(0.5, (0.5 * (ac[bL - 1] - ac[bL + 1])) / den));
      }
      bpm = (60 * fpsO) / Lf;
      while (bpm < 70) bpm *= 2;
      while (bpm >= 180) bpm /= 2;
      const P = (60 * fpsO) / bpm;
      // Ellis 동적계획법
      const C = new Float32Array(n1), back = new Int32Array(n1).fill(-1);
      const tight = 100;
      const lo2 = Math.round(2 * P), hi2 = Math.max(1, Math.round(P / 2));
      for (let t = 0; t < n1; t++) {
        let bv = -1e9, bi = -1;
        for (let tau = Math.max(0, t - lo2); tau <= t - hi2; tau++) {
          const lr = Math.log((t - tau) / P);
          const v = C[tau] - tight * lr * lr;
          if (v > bv) { bv = v; bi = tau; }
        }
        C[t] = env[t] + (bi >= 0 ? Math.max(0, bv) : 0);
        back[t] = bv > 0 ? bi : -1;
      }
      let te = n1 - 1, tv = -1e9;
      for (let t = Math.max(0, n1 - Math.round(P)); t < n1; t++) if (C[t] > tv) { tv = C[t]; te = t; }
      const bf = [];
      for (let t = te; t >= 0; t = back[t]) { bf.push(t); if (back[t] < 0) break; }
      bf.reverse();
      // 소리가 거의 없는 구간의 박은 버린다
      const eS = movingAvg(dynRaw, Math.round(0.5 * fpsO));
      const bt = bf.filter((i) => eS[i] > 0.12);
      beats = bt.map((i) => i / fpsO + offO);
      // 강박 위상: 저음 타격 + 화성 변화
      const chromaAt = (t) => Math.max(0, Math.min(n2 - 1, Math.round((t - offP) * fpsP)));
      const feat = beats.map((t, k) => {
        const i = bt[k];
        let lo = 0;
        for (let d = -3; d <= 3; d++) if (i + d >= 0 && i + d < n1) lo = Math.max(lo, fLow[i + d]);
        let ch = 0;
        if (k > 0 && k < beats.length - 1) {
          const a = meanChroma(chroma, chromaAt(beats[k - 1]), chromaAt(t));
          const b = meanChroma(chroma, chromaAt(t), chromaAt(beats[k + 1]));
          ch = 1 - cosSim(a, b);
        }
        return { lo, ch };
      });
      const loRef = percentile(feat.map((f) => f.lo), 0.9) || 1;
      const chRef = percentile(feat.map((f) => f.ch), 0.9) || 1;
      let bestPh = 0, bestSc = -1;
      for (let ph = 0; ph < 4; ph++) {
        let s = 0;
        for (let k = ph; k < feat.length; k += 4) s += feat[k].lo / loRef + 1.2 * (feat[k].ch / chRef);
        if (s > bestSc) { bestSc = s; bestPh = ph; }
      }
      downbeat = beats.map((_, k) => (k - bestPh) % 4 === 0);
    }

    /* ---------- 5. 타격 이벤트 ---------- */
    prog(0.84, '타격을 나누는 중 · Hits');
    await yieldUI();
    const toEv = (pk, floor = 0) => pk.filter((p) => p.s >= floor).map((p) => ({ t: p.i / fpsO + offO, s: p.s }));
    const kick = toEv(pickPeaks(fLow, fpsO, dynRaw, { win: 0.35, k: 1.6, minGap: 0.12, floorQ: 0.5 }), 0.35);
    const snare = toEv(pickPeaks(fSn, fpsO, dynRaw, { win: 0.35, k: 1.7, minGap: 0.18, floorQ: 0.55 }), 0.4);
    const hat = toEv(pickPeaks(fHi, fpsO, dynRaw, { win: 0.25, k: 1.5, minGap: 0.07, floorQ: 0.5 }));

    /* ---------- 6. 구성(구간) ---------- */
    prog(0.9, '곡의 구성을 읽는 중 · Sections');
    await yieldUI();
    const sections = findSections({ beats, downbeat, duration, chroma, n2, fpsP, offP, dynRaw, fpsO, offO, cent, conf });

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
    const { build, drops } = buildCurve(sections, duration, fpsO, offO, n1);

    prog(1, '완료 · Done');
    return {
      duration, fpsO, offO, fpsP, offP,
      dyn, dynRaw, energy, flux: env, cent, bass, treble, bright, build, drops,
      pitch, conf, chroma, notes, phrases, key,
      bpm, beats, downbeat, kick, snare, hat, sections, overview,
      pitchRange: [pLo2, pHi2],
    };
  };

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
