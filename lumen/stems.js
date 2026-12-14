/* Lumen Score — 악기마다 제 빛: 스템(악기별 파일) 듣기
 * 원곡은 그대로 들려주고, 스템은 듣는 데만 쓴다. 섞인 소리에서 짐작하던 것을 악기마다 따로 듣는다 —
 *  - 보컬 → 멜로디. 노래가 쉬는 동안은 그때 가장 앞에 나온 악기가 멜로디를 이어받는다(A.who에 누구인지 남긴다)
 *  - 드럼·퍼커션 → 실제로 친 자리(킥·스네어·하이햇), 베이스 → 음 높이와 세기, 건반·기타 → 음마다 빛방울, 신스·현 → 오로라
 * 스템마다 세기 lv는 '지금 원곡 안에서 들리는 만큼'이다. 다른 악기가 새어 든 소리나 거의 빈 스템은 0이 된다.
 * 박·마디는 원곡에서 들은 것을 그대로 쓴다(스템을 넣었다고 손으로 맞춘 박이 움직이지 않게).
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const { SR, makeFFT, hann, percentile, median, movingAvg, envelope, pickPeaks, toMidSide, yieldUI, clamp01 } = MV.analysisInternals;

  // kind = 듣고 그리는 방법. hue = 배경에서 뽑은 주된 색에서 돌린 각도(그래서 배경이 바뀌어도 악기끼리는 늘 다른 색)
  MV.STEMS = {
    vox: { ko: '보컬', en: 'Vocals', kind: 'voice', hue: 0 },
    choir: { ko: '코러스', en: 'Backing', kind: 'echo', hue: 35 },
    wind: { ko: '관악', en: 'Woodwinds', kind: 'echo', hue: 150 },
    brass: { ko: '금관', en: 'Brass', kind: 'echo', hue: 185 },
    strings: { ko: '현', en: 'Strings', kind: 'pad', hue: -100 },
    synth: { ko: '신스', en: 'Synth', kind: 'pad', hue: -65 },
    keys: { ko: '건반', en: 'Keys', kind: 'drop', hue: 70 },
    guitar: { ko: '기타', en: 'Guitar', kind: 'drop', hue: 110 },
    other: { ko: '그 밖의 악기', en: 'Other', kind: 'pad', hue: -145 },
    bass: { ko: '베이스', en: 'Bass', kind: 'bass', hue: -22 },
    drums: { ko: '드럼', en: 'Drums', kind: 'hit', hue: 0 },
    perc: { ko: '퍼커션', en: 'Percussion', kind: 'hit', hue: 0 },
    fx: { ko: '효과음', en: 'FX', kind: 'pad', hue: -145 },
  };
  const WORDS = [ // 앞에 있는 것부터 맞춰 본다 (Backing Vocals가 Vocals보다 먼저)
    ['choir', /^(backing|back(ing)?[ _-]?vocals?|bgv|choir|chorus|harmon(y|ies)|코러스|합창)$/], ['vox', /^(lead[ _-]?)?(vocals?|vox|voice|보컬|노래)$/],
    ['perc', /^(percussions?|perc|퍼커션|타악기?)$/], ['drums', /^(drums?|드럼)$/], ['bass', /^(bass|베이스)$/], ['guitar', /^((electric|acoustic|lead)[ _-]?)?(guitars?|기타)$/],
    ['keys', /^(keyboards?|keys?|piano|피아노|건반)$/], ['strings', /^(strings?|violins?|cello|현악?기?|스트링)$/], ['synth', /^(synth(esi[sz]ers?)?s?|pads?|신스|패드)$/],
    ['wind', /^(wood)?winds?$|^(flute|sax(ophone)?|관악기?|목관|플루트)$/], ['brass', /^(brass|trumpets?|금관|브라스)$/], ['fx', /^(fx|sfx|effects?|효과음?)$/], ['other', /^(others?|기타[ _-]?악기|그[ _-]?밖)$/],
  ];
  const roleOf = (w) => { const k = w.trim().toLowerCase(), hit = WORDS.find(([, re]) => re.test(k)); return hit ? hit[0] : null; };
  /* 파일 이름에서 악기 읽기: '곡 (Vocals).wav'(Suno) · 'song_drums.wav' · 'vocals.wav'. 스템이 아니면 null.
   * 곡 제목에 우연히 들어간 낱말은 잡지 않게, 괄호 안이나 _·- 뒤에 홀로 선 말만 본다 */
  MV.stemOf = function (fileName) {
    const n = fileName.normalize('NFC').replace(/\.[^.]+$/, '').replace(/\s*\((\d+)\)$/, '');
    const paren = [...n.matchAll(/[([]([^)\]]+)[)\]]/g)].map((m) => roleOf(m[1])).filter(Boolean);
    return paren.length ? paren[paren.length - 1] : roleOf(n) || roleOf(n.split(/[_-]/).pop());
  };
  // 노래만 뺀 반주 파일('(Instrumental)')은 스템도 원곡도 아니다
  MV.isBacking = (fileName) => /[([_-]\s*(instrumental|inst|mr|반주|no[ _-]?vocals?)\s*[)\]]?\s*\.[^.]+$/i.test(fileName.normalize('NFC'));

  /* 스템 하나 듣기 → { role, dB(강약 격자), … kind마다 다른 것 }. A = 원곡 분석(격자를 맞추려고) */
  MV.hearStem = async function (buffer, role, A, prog = () => {}) {
    const kind = MV.STEMS[role].kind, { mid: x } = await toMidSide(buffer), S = { role, kind, dB: levelOf(x, A) };
    if (percentile(S.dB, 0.97) < -60) return Object.assign(S, { silent: true });
    if (kind === 'voice' || kind === 'echo') S.V = await MV.analyze(buffer, prog, { voice: true });
    else if (kind === 'hit') Object.assign(S, await hits(x, prog));
    else if (kind === 'bass') Object.assign(S, await bassLine(x, prog));
    else Object.assign(S, await tones(x, prog));
    return S;
  };

  /* 연속한 두 프레임을 실수·허수 자리에 나눠 넣어 FFT 한 번으로 둘 다 얻는다 → each(프레임 번호, 크기 배열) */
  async function stft(x, N, H, top, each, prog) {
    const n = Math.max(6, Math.floor((x.length - N) / H) + 1), fft = makeFFT(N), w = hann(N), re = new Float64Array(N), im = new Float64Array(N), a = new Float32Array(top), b = new Float32Array(top);
    for (let i = 0; i < n; i += 2) {
      const p = i * H, q = p + H;
      for (let k = 0; k < N; k++) { re[k] = (x[p + k] || 0) * w[k]; im[k] = (x[q + k] || 0) * w[k]; }
      fft(re, im);
      for (let k = 1; k < top; k++) {
        const c = re[k], d = im[k], e = re[N - k], f = im[N - k], u = c + e, v = d - f, s = d + f, r = e - c;
        a[k] = Math.sqrt(u * u + v * v) / 2; b[k] = Math.sqrt(s * s + r * r) / 2;
      }
      each(i, a);
      if (i + 1 < n) each(i + 1, b);
      if ((i & 511) === 0) { prog(i / n); await yieldUI(); }
    }
    return n;
  }

  function levelOf(x, A) {
    const n = A.dyn.length, H = Math.round(SR / A.fpsO), N = 4 * H, out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let e = 0, c = 0;
      for (let k = i * H, b = Math.min(x.length, k + N); k < b; k += 2) { e += x[k] * x[k]; c++; }
      out[i] = 10 * Math.log10((c ? e / c : 0) + 1e-12);
    }
    return out;
  }

  // 드럼·퍼커션: 낮은 북(킥)·가운데(스네어)·높은 쇠(하이햇)
  async function hits(x, prog) {
    const N = 1024, H = 256, n = Math.max(6, Math.floor((x.length - N) / H) + 1), bw = SR / N, fps = SR / H, off = N / 2 / SR, TOP = Math.round(10500 / bw) + 1;
    const BAND = [[30, 160], [1200, 5000], [6500, 10500]].map(([a, b]) => [Math.round(a / bw), Math.round(b / bw)]), F = BAND.map(() => new Float32Array(n));
    let prev = new Float32Array(TOP), cur = new Float32Array(TOP);
    await stft(x, N, H, TOP, (i, m) => {
      for (let k = 1; k < TOP; k++) cur[k] = Math.log(1 + 100 * m[k]);
      if (i) for (let j = 0; j < 3; j++) { let s = 0; for (let k = BAND[j][0]; k <= BAND[j][1]; k++) if (cur[k] > prev[k]) s += cur[k] - prev[k]; F[j][i] = s; }
      const t = prev; prev = cur; cur = t;
    }, prog);
    const ev = (f, o, floor) => pickPeaks(f, fps, null, o).filter((p) => p.s >= floor).map((p) => ({ t: p.i / fps + off, s: p.s }));
    return {
      kick: ev(F[0], { win: 0.35, k: 1.6, minGap: 0.12 }, 0.3),
      snare: ev(F[1], { win: 0.35, k: 1.7, minGap: 0.15 }, 0.35),
      hat: ev(F[2], { win: 0.25, k: 1.5, minGap: 0.07 }, 0.15),
    };
  }

  // 베이스: 음 높이(배음 합산, 4분의 1로 줄인 소리에서) — 줄의 물결 길이가 된다
  async function bassLine(x, prog) {
    const D = 4, sr = SR / D, y = new Float32Array(Math.floor(x.length / D));
    for (let i = 0; i < y.length; i++) y[i] = (x[i * D] + x[i * D + 1] + x[i * D + 2] + x[i * D + 3]) / 4;
    const N = 2048, H = 256, n = Math.max(2, Math.floor((y.length - N) / H) + 1), bw = sr / N, fft = makeFFT(N), w = hann(N), re = new Float64Array(N), im = new Float64Array(N);
    const LO = 26, HI = 60, ST = 4, NC = (HI - LO) * ST + 1, m = new Float32Array(N / 2), pitch = new Float32Array(n).fill(NaN);
    const at = (f) => { const b = f / bw, i = Math.floor(b); return m[i] + (m[i + 1] - m[i]) * (b - i); };
    for (let i = 0; i < n; i++) {
      let e = 0;
      for (let k = 0; k < N; k++) { const v = y[i * H + k] || 0; e += v * v; re[k] = v * w[k]; im[k] = 0; }
      if (e / N < 1e-6) continue;
      fft(re, im);
      for (let k = 0; k < N / 2; k++) m[k] = Math.sqrt(Math.sqrt(re[k] * re[k] + im[k] * im[k]));
      let bv = 0, bc = 0;
      for (let c = 0; c < NC; c++) {
        const f = 440 * Math.pow(2, (LO + c / ST - 69) / 12);
        let s = 0;
        for (let h = 1; h <= 6; h++) s += Math.pow(0.8, h - 1) * at(f * h);
        s -= 0.5 * (at(f * 0.5) + at(f * 1.5)); // 한 옥타브 아래를 잘못 고르지 않게: 사이 배음이 비어 있어야 제 높이
        if (s > bv) { bv = s; bc = c; }
      }
      pitch[i] = LO + bc / ST;
      if ((i & 511) === 0) { prog(i / n); await yieldUI(); }
    }
    const out = new Float32Array(n).fill(NaN);
    for (let i = 0; i < n; i++) { const v = []; for (let k = i - 2; k <= i + 2; k++) if (pitch[k] > 0) v.push(pitch[k]); if (v.length) out[i] = median(v); }
    return { line: out, fpsL: sr / H, offL: N / 2 / sr };
  }

  // 건반·기타·신스·현·관악: 음이 시작하는 순간과 그때 새로 울린 높이(많아야 3개), 그리고 12음의 세기
  async function tones(x, prog) {
    const N = 2048, H = 512, n = Math.max(6, Math.floor((x.length - N) / H) + 1), bw = SR / N, fps = SR / H, off = N / 2 / SR, LO = 45, HI = 96, TOP = Math.round(3200 / bw);
    const flux = new Float32Array(n), spec = new Float32Array(n * TOP), chroma = new Float32Array(n * 12), pc = new Int8Array(TOP).fill(-1);
    for (let k = Math.round(100 / bw); k < TOP; k++) pc[k] = ((Math.round(69 + 12 * Math.log2((k * bw) / 440)) % 12) + 12) % 12;
    await stft(x, N, H, TOP, (i, m) => {
      for (let k = 1; k < TOP; k++) {
        const v = Math.log(1 + 100 * m[k]), o = i * TOP + k;
        spec[o] = v;
        if (i > 1 && v > spec[o - 2 * TOP]) flux[i] += v - spec[o - 2 * TOP];
        if (pc[k] >= 0) chroma[i * 12 + pc[k]] += m[k];
      }
    }, prog);
    for (let i = 0; i < n; i++) { let mx = 1e-9; for (let p = 0; p < 12; p++) mx = Math.max(mx, chroma[i * 12 + p]); for (let p = 0; p < 12; p++) chroma[i * 12 + p] /= mx; }
    const notes = [], rise = new Float32Array(TOP);
    for (const p of pickPeaks(flux, fps, null, { win: 0.3, k: 1.35, minGap: 0.09 })) {
      if (p.s < 0.15) continue;
      const a = Math.min(n - 1, p.i + 1) * TOP, b = Math.max(0, p.i - 3) * TOP;
      for (let k = 0; k < TOP; k++) rise[k] = Math.max(0, spec[a + k] - spec[b + k]) * Math.min(1, spec[a + k] / 2);
      const got = [];
      for (let q = 0; q < 3; q++) { // 새로 솟은 소리에서 배음이 가장 잘 맞는 높이를 하나 고르고, 그 배음을 지운 뒤 다음 높이
        let bv = 0, bm = 0;
        for (let m = LO; m <= HI; m++) {
          const f = 440 * Math.pow(2, (m - 69) / 12) / bw;
          let s = 0;
          for (let h = 1; h <= 5 && f * h < TOP - 2; h++) { const c = Math.round(f * h); s += Math.pow(0.7, h - 1) * Math.max(rise[c], h > 1 ? Math.max(rise[c - 1], rise[c + 1]) * 0.9 : 0); }
          if (s > bv) { bv = s; bm = m; }
        }
        if (!bm || (got.length && bv < 0.5 * got[0].v)) break;
        got.push({ v: bv, midi: bm });
        for (let h = 1; h <= 8; h++) { const c = Math.round((440 * Math.pow(2, (bm - 69) / 12) * h) / bw); for (let k = c - 2; k <= c + 2; k++) if (k < TOP) rise[k] = 0; }
      }
      if (got.length) notes.push({ t: p.i / fps + off, s: p.s, midi: got.map((g) => g.midi) });
    }
    return { notes, chroma, fpsC: fps, offC: off };
  }

  /* 원곡 안에서 들리는 만큼(0~1). 원곡보다 26dB 넘게 작으면 새어 든 소리로 보고 0, 12dB 안이면 다 들리는 것 */
  function heard(S, mixDb) {
    const n = S.dB.length, out = new Float32Array(n), lin = (d) => Math.pow(10, d / 10);
    const a = movingAvg(Float32Array.from(S.dB, lin), 26), b = movingAvg(Float32Array.from(mixDb, lin), 26); // 0.3초 평균으로 견준다
    const loud = Array.from(S.dB).filter((_, i) => a[i] > b[i] * lin(-20)), hi = loud.length ? percentile(loud, 0.95) : 0;
    if (loud.length < n * 0.01) return null; // 곡 내내 거의 들리지 않는다
    for (let i = 0; i < n; i++) {
      const gap = 10 * Math.log10((a[i] + 1e-12) / (b[i] + 1e-12)), g = clamp01((gap + 26) / 14);
      out[i] = g * g * (3 - 2 * g) * clamp01((S.dB[i] - hi + 30) / 30) * clamp01((mixDb[i] + 62) / 12);
    }
    return out;
  }

  /* 스템 여러 개 + 원곡 → 악기 묶음. song = 원곡의 강약(dB) */
  MV.makeBand = async function (stems, songBuffer, A) {
    const mixDb = levelOf((await toMidSide(songBuffer)).mid, A), parts = [];
    for (const S of stems) {
      const raw = S.silent ? null : heard(S, mixDb);
      if (!raw) { parts.push({ role: S.role, quiet: true }); continue; }
      const fps = A.fpsO, at = (arr) => (t) => arr[Math.max(0, Math.min(arr.length - 1, Math.round((t - A.offO) * fps)))];
      const P = { role: S.role, kind: S.kind, dB: S.dB, raw, lv: envelope(raw, fps, 0.02, S.kind === 'pad' ? 0.5 : 0.2) }, lv = at(P.lv);
      const near = (e) => Math.max(lv(e.t), lv(e.t + 0.06)) > 0.12;
      for (const k of ['kick', 'snare', 'hat', 'notes']) if (S[k]) P[k] = S[k].filter(near);
      for (const k of ['line', 'fpsL', 'offL', 'chroma', 'fpsC', 'offC', 'V']) if (S[k] !== undefined) P[k] = S[k];
      parts.push(P);
    }
    return { parts, get: (r) => parts.find((p) => p.role === r && !p.quiet) || null };
  };

  /* 원곡 분석(A)에 악기 묶음을 얹는다. 박·마디·화음·강약은 원곡에서 들은 그대로, 멜로디·타격·저음만 제 악기의 것으로.
   *  A.sung = 사람이 부른 음만(가사 맞춤·장면 고르기), A.notes = 이어받은 악기까지, A.who[프레임] = 이어받은 악기 번호 + 1 */
  MV.withBand = function (A, band, fix) {
    const B = Object.assign({}, A, { band }), vox = band.get('vox'), bass = band.get('bass');
    const beaters = ['drums', 'perc'].map(band.get).filter(Boolean);
    if (beaters.length) for (const k of ['kick', 'snare', 'hat']) {
      const all = beaters.flatMap((p) => p[k].map((e) => ({ t: e.t, s: e.s * (p.role === 'perc' ? 0.7 : 1), by: p.role }))).sort((a, b) => a.t - b.t), out = [];
      for (const e of all) { const l = out[out.length - 1]; if (l && e.t - l.t < 0.04) { if (e.s > l.s) out[out.length - 1] = e; } else out.push(e); }
      B[k] = out;
    }
    if (bass) B.bass = bass.lv;
    if (vox) Object.assign(B, leadLine(A, band, vox));
    return MV.retime(B, fix);
  };

  function leadLine(A, band, vox) {
    const n = A.pitch.length, fps = A.fpsP, T = (i) => i / fps + A.offP, io = (t) => Math.max(0, Math.min(A.dyn.length - 1, Math.round((t - A.offO) * A.fpsO)));
    const pitch = new Float32Array(n).fill(NaN), conf = new Float32Array(n), who = new Uint8Array(n), V = vox.V;
    const at = (p, i) => (i < p.V.pitch.length && p.raw[io(T(i))] > 0.06 ? p.V.pitch[i] : NaN);
    const others = band.parts.filter((p) => !p.quiet && p.V && p !== vox), win = Math.round(0.25 * fps);
    /* 같은 소리가 보컬과 악기 스템에 나뉘어 들어 있을 때가 있다(피리 독주가 보컬에도 담기는 식).
     * 두 스템이 0.5초 넘게 똑같은 음을 함께 내면 그 악기의 소리로 본다 — 코러스는 원래 함께 부르므로 빼고 */
    const taken = new Uint8Array(n);
    for (const p of others) {
      if (p.role === 'choir') continue;
      const same = new Float32Array(n);
      for (let i = 0; i < n; i++) same[i] = Math.abs(at(vox, i) - at(p, i)) < 0.6 && p.dB[io(T(i))] > vox.dB[io(T(i))] - 10 ? 1 : 0;
      const near = movingAvg(same, win);
      for (let i = 0; i < n; i++) if (near[i] > 0.6) taken[i] = 1;
    }
    for (let i = 0; i < n; i++) { const m = at(vox, i); if (m > 0 && !taken[i]) { pitch[i] = m; conf[i] = V.conf[i]; } }
    const heardNote = (p) => (x) => p.raw[io((x.t0 + x.t1) / 2)] > 0.06 && x.t1 <= A.duration;
    const mid = (x) => Math.max(0, Math.min(n - 1, Math.round(((x.t0 + x.t1) / 2 - A.offP) * fps)));
    const sung = V.notes.filter((x) => heardNote(vox)(x) && !taken[mid(x)]), notes = sung.slice();
    const phrases = V.phrases.filter((f) => sung.some((x) => x.t0 < f.t1 && x.t1 > f.t0)).map((f) => { // 악기에게 돌려준 앞뒤는 잘라 낸다
      const own = sung.filter((x) => x.t0 < f.t1 && x.t1 > f.t0);
      return { t0: Math.max(f.t0, own[0].t0), t1: Math.min(f.t1, own[own.length - 1].t1) };
    });
    // 노래가 1초 넘게 쉬는 동안: 그때 가장 앞에 나온 악기가 멜로디를 이어받는다. 4초쯤마다 다시 보되 조금 더 크다고 바로 바꾸지는 않는다
    const step = Math.round(4 * fps), off = (p) => band.parts.indexOf(p) + 1;
    for (let a = 0; a < n; a++) {
      if (pitch[a] > 0) continue;
      let b = a;
      while (b < n && !(pitch[b] > 0)) b++;
      if (b - a >= fps) for (let u = a, now = null; u < b; u += step) {
        const v = b - u < 1.5 * step ? b : u + step;
        let top = null, best = 0.35 * fps; // 그 안에서 적어도 0.35초는 또렷이 들려야 한다
        for (const p of others) {
          let s = 0;
          for (let i = u; i < v; i++) if (at(p, i) > 0) s += p.raw[io(T(i))];
          if (p === now) s *= 1.4;
          if (s > best) { best = s; top = p; }
        }
        if (top) {
          for (let i = u; i < v; i++) { const m = at(top, i); if (m > 0) { pitch[i] = m; conf[i] = top.V.conf[i]; who[i] = off(top); } }
          for (const x of top.V.notes) {
            if (!heardNote(top)(x) || mid(x) < u || mid(x) >= v) continue;
            notes.push({ ...x, t0: Math.max(x.t0, T(a) - 0.05), t1: Math.min(x.t1, T(b) + 0.05), who: top.role });
          }
        }
        now = top;
        if (v === b) break;
      }
      a = b;
    }
    notes.sort((x, y) => x.t0 - y.t0);
    const ms = notes.map((x) => x.midi);
    let lo = ms.length ? percentile(ms, 0.04) - 2 : 55, hi = ms.length ? percentile(ms, 0.96) + 2 : 79;
    if (hi - lo < 12) { const c = (lo + hi) / 2; lo = c - 6; hi = c + 6; }
    return { pitch, conf, who, notes, sung, phrases, pitchRange: [lo, hi] };
  }

  /* 빛을 꺼 둔 악기(off = 역할 Set)를 그림에서만 뺀다 — 구간·가사 맞춤은 그대로 두려고 맨 마지막에 */
  MV.dimBand = function (A, off) {
    if (!A.band || !off.size) return A;
    const B = Object.assign({}, A, { band: { ...A.band, parts: A.band.parts, off } }), dark = (who) => off.has(who || 'vox');
    for (const k of ['kick', 'snare', 'hat']) B[k] = A[k].filter((e) => !off.has(e.by));
    if (off.has('bass') && A.band.get('bass')) B.bass = new Float32Array(A.bass.length);
    if (A.who) {
      B.pitch = A.pitch.map((m, i) => (dark(A.who[i] && A.band.parts[A.who[i] - 1].role) ? NaN : m));
      B.notes = A.notes.filter((x) => !dark(x.who));
    }
    return B;
  };
})();
