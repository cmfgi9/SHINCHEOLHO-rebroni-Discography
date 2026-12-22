/* Rebroni 음원 스캐너 — 소리에서 음 읽기
 * voice  노래·한 음씩 내는 악기 : 빛의 악보 엔진(../lumen/analysis.js, voice 방식). 시험에서 노래는 이쪽이 더 정확했다
 * bass   베이스                : Basic Pitch 출력 위에서 '한 번에 한 음' 최적 경로
 * chords 건반·기타             : Basic Pitch 기본 해석(여러 음)
 * mix    완성곡의 멜로디        : 스캔할 때 이미 들은 멜로디를 그대로 쓴다
 * 결과 = [{ t0, t1, m, v }]
 */
(function (root) {
  "use strict";

  const SR = 22050, N = 43844, HOP = N - 30 * 256, PAD = 15 * 256, KEEP = 142, KEYS = 88, LOW = 21;
  const timeOf = (i) => { const w = Math.floor(i / KEEP); return (w * HOP + (i - w * KEEP) * 256) / SR; };

  // ---------- Basic Pitch 돌리기 ----------
  async function toMono(buf) {
    const len = Math.max(1, Math.ceil(buf.duration * SR)), oc = new OfflineAudioContext(1, len, SR), s = oc.createBufferSource();
    s.buffer = buf; s.connect(oc.destination); s.start();
    return (await oc.startRendering()).getChannelData(0);
  }
  /* 창을 Worker 여러 개에 나눠 맡긴다. 소리가 없는 창은 건너뛴다(스템은 쉬는 곳이 많다) */
  function run(x, onProgress, signal) {
    const W = Math.max(1, Math.ceil((x.length + PAD) / HOP)), n = W * KEEP, f = new Float32Array(n * KEYS), o = new Float32Array(n * KEYS), jobs = [];
    for (let i = 0; i < W; i++) {
      const p = i * HOP - PAD;
      let e = 0;
      for (let k = Math.max(0, p); k < Math.min(x.length, p + N); k++) e = Math.max(e, Math.abs(x[k]));
      if (e > 0.002) jobs.push(i);
    }
    const total = jobs.length, cores = navigator.hardwareConcurrency || 2;
    if (!total) return Promise.resolve({ f, o, n });
    return new Promise((resolve, reject) => {
      const pool = [], end = (fn, v) => { pool.forEach((w) => w.terminate()); pool.length = 0; signal.removeEventListener("abort", stop); fn(v); };
      const stop = () => end(reject, new Error("stale"));
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop);
      let done = 0;
      const next = (w) => {
        const i = jobs.shift();
        if (i == null) return;
        const p = i * HOP - PAD, win = new Float32Array(N);
        win.set(x.subarray(Math.max(0, p), Math.min(x.length, p + N)), Math.max(0, -p));
        w.postMessage({ i, w: win }, [win.buffer]);
      };
      for (let k = 0; k < Math.min(total, cores >= 8 ? 3 : cores >= 4 ? 2 : 1); k++) {
        const w = new Worker("bp-worker.js?v=1");
        pool.push(w);
        w.onerror = (e) => end(reject, new Error(e.message || "채보 모델을 실행하지 못했습니다."));
        w.onmessage = ({ data: d }) => {
          if (!pool.length) return;
          if (d.error) return end(reject, new Error(d.error));
          if (d.ready) return next(w);
          f.set(d.f, d.i * KEEP * KEYS); o.set(d.o, d.i * KEEP * KEYS);
          onProgress(++done / total);
          if (done === total) end(resolve, { f, o, n }); else next(w);
        };
      }
    });
  }

  // ---------- 해석 ----------
  // Basic Pitch의 outputToNotesPoly와 같은 규칙 (기본값: 시작 0.5, 울림 0.3, 가장 짧은 음 11프레임)
  function poly({ f: F, o: O0, n }, { on = 0.5, fr = 0.3, min = 11, tol = 11 } = {}) {
    const D = new Float32Array(n * KEYS), out = [];
    let mD = 0, mO = 0;
    for (let i = 0; i < n; i++) for (let p = 0; p < KEYS; p++) {
      const q = i * KEYS + p;
      if (O0[q] > mO) mO = O0[q];
      if (i < 2) continue;
      D[q] = Math.max(0, Math.min(F[q] - F[q - KEYS], F[q] - F[q - 2 * KEYS]));
      if (D[q] > mD) mD = D[q];
    }
    const O = new Float32Array(n * KEYS), E = Float32Array.from(F);
    for (let q = 0; q < O.length; q++) O[q] = Math.max(O0[q], mD ? (D[q] * mO) / mD : 0);
    const wipe = (i, p) => { const q = i * KEYS + p; E[q] = 0; if (p < KEYS - 1) E[q + 1] = 0; if (p) E[q - 1] = 0; };
    const add = (a, b, p) => { let s = 0; for (let j = a; j < b; j++) s += F[j * KEYS + p]; out.push({ t0: timeOf(a), t1: timeOf(b), m: p + LOW, v: s / (b - a) }); };
    for (let i = n - 2; i > 0; i--) for (let p = KEYS - 1; p >= 0; p--) {
      const v = O[i * KEYS + p];
      if (v < on || v <= O[(i - 1) * KEYS + p] || v <= O[(i + 1) * KEYS + p]) continue;
      let e = i + 1, k = 0;
      while (e < n - 1 && k < tol) { if (E[e * KEYS + p] < fr) k++; else k = 0; e++; }
      e -= k;
      if (e - i <= min) continue;
      for (let j = i; j < e; j++) wipe(j, p);
      add(i, e, p);
    }
    // 치는 순간은 흐릿해도 또렷이 울린 음을 마저 줍는다
    const left = [];
    for (let q = 0; q < E.length; q++) if (E[q] > fr) left.push(q);
    left.sort((a, b) => E[b] - E[a]);
    for (const q of left) {
      if (!(E[q] > fr)) continue;
      const p = q % KEYS, mid = (q - p) / KEYS;
      E[q] = 0;
      let i = mid + 1, k = 0;
      while (i < n - 1 && k < tol) { if (E[i * KEYS + p] < fr) k++; else k = 0; wipe(i, p); i++; }
      const e = i - 1 - k;
      i = mid - 1; k = 0;
      while (i > 0 && k < tol) { if (E[i * KEYS + p] < fr) k++; else k = 0; wipe(i, p); i--; }
      const s = i + 1 + k;
      if (e - s > min) add(s, e, p);
    }
    return out.sort((a, b) => a.t0 - b.t0 || a.m - b.m);
  }

  // 한 번에 한 음: 프레임마다 '쉼' 또는 한 높이 — 자주 바꿀수록 벌점을 주고 가장 그럴듯한 길을 찾는다(비터비)
  // 값은 정답을 아는 시험곡과 실제 베이스 스템으로 골랐다
  function single({ f: F, o: O, n }, { lo = 3, hi = 40, jump = 8, rest = 0.9, on = 0.6, min = 6, thr = 0.3 } = {}) {
    const S = hi - lo + 2, back = new Uint8Array(n * S);
    let C = new Float64Array(S), X = new Float64Array(S);
    for (let i = 0; i < n; i++) {
      let b = 0;
      for (let s = 1; s < S; s++) if (C[s] > C[b]) b = s;
      for (let s = 0; s < S; s++) {
        const q = i * KEYS + lo + s - 1, pen = (s === 0 || b === 0 ? rest : jump) * (1 - 0.7 * (s ? O[q] : 0));
        const stay = C[s] >= C[b] - pen;
        back[i * S + s] = stay ? s : b;
        X[s] = (stay ? C[s] : C[b] - pen) + Math.log(s ? Math.max(1e-4, F[q]) : thr);
      }
      [C, X] = [X, C];
    }
    const P = new Int16Array(n), out = [];
    let s = 0;
    for (let k = 1; k < S; k++) if (C[k] > C[s]) s = k;
    for (let i = n - 1; i >= 0; i--) { P[i] = s ? lo + s - 1 : -1; s = back[i * S + s]; }
    for (let a = 0, i = 1; i <= n; i++) {
      const p = P[a];
      let cut = i === n || P[i] !== p;
      if (!cut && p >= 0 && i - a > min) { const q = i * KEYS + p, v = O[q]; cut = v > on && v >= O[q - KEYS] && v > (i + 1 < n ? O[q + KEYS] : 0); } // 같은 음을 다시 침
      if (!cut) continue;
      if (p >= 0 && i - a >= min) { let v = 0; for (let j = a; j < i; j++) v += F[j * KEYS + p]; out.push({ t0: timeOf(a), t1: timeOf(i), m: p + LOW, v: v / (i - a) }); }
      a = i;
    }
    return out;
  }

  // ---------- 바깥에서 쓰는 것 ----------
  const line = (ns) => ns.map((n) => ({ t0: n.t0, t1: n.t1, m: Math.round(n.midi), v: 0.65 }));
  /* kind: voice | bass | chords | mix. heard = 스캔에서 이미 들은 멜로디(A.notes) */
  async function hear(kind, buf, heard, onProgress, signal) {
    const stop = () => { if (signal.aborted) throw new Error("stale"); };
    if (kind === "mix") return line(heard);
    if (kind === "voice") return line((await root.MV.analyze(buf, (p) => { stop(); onProgress(p); }, { voice: true })).notes);
    const x = await toMono(buf);
    stop();
    const R = await run(x, onProgress, signal);
    return (kind === "bass" ? single(R) : poly(R)).filter((n) => n.t0 < buf.duration);
  }

  // 파일 이름에서 악기를 읽어 처음 고를 방식을 정한다
  function guess(name) {
    const r = root.MV.stemOf(name + ".wav");
    return { vox: "voice", choir: "voice", wind: "voice", brass: "voice", bass: "bass", keys: "chords", guitar: "chords", strings: "chords", synth: "chords", other: "chords" }[r] || "mix";
  }

  root.SCANT = { hear, guess, poly, single };
})(typeof window !== "undefined" ? window : globalThis);
