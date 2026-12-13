/* Lumen Score — 곡의 구성: 되돌아오는 구간과 화음의 긴장
 * 소리 크기의 평균이 아니라 '박마다 무엇이 울렸나'(화음·베이스·부르는 음)를 앞부분과 견주어,
 * 지금이 앞의 어느 대목이 그대로 돌아온 것인지 찾는다.
 *  1. 박 격자마다 화음·베이스·멜로디·세기를 모아 모든 박끼리의 닮음 S를 만든다
 *  2. "새로운 것 / L박 앞이 돌아온 것"을 상태로 두고 가장 그럴듯한 길을 잇는다 (Viterbi)
 *  3. 소리 결이 바뀌는 곳과 되풀이의 가장자리에서 구간을 나눈다 — 짝이 되는 자리는 늘 함께 나눈다
 *  4. 그대로 겹치는 구간끼리 한 묶음(같은 글자), 두 번 이상 돌아오며 가장 두드러진 묶음이 후렴
 * 되풀이가 뚜렷하지 않으면 후렴을 지어내지 않는다 (chorus 없음).
 * 화음의 긴장과 풀림(findTension)도 여기서 읽는다.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});

  const W = {
    chord: 0.45, bass: 0.2, melody: 0.35, loud: 0.35, // 닮음에 드는 몫 (세기 차이는 뺀다)
    th: [0.62, 0.28, 0.54],                           // 되풀이 문턱 = 이 곡에서 가장 닮은 곳의 0.62배 (아래위 끝)
    same: [0.75, 0.46, 0.66],                         // 같은 구간으로 묶는 문턱 (0.75배)
    hop: 4, drift: 1.0,                               // 되풀이 사이를 옮겨 타는 값, 한 박 밀리는 값
    edge: 1.3, cut: 0.75,
  };

  MV.findForm = function (A, grid) {
    const g = makeGrid(A, grid), T = g.T, N = T.length, bar = g.bar;
    const end = (k) => (k < N ? T[k] : A.duration), beat = N > 1 ? (T[N - 1] - T[0]) / (N - 1) : 0.5;
    const f = beatFeatures(A, T, end), S = likeness(f, N);
    const at = (i, j) => S[i * N + j];
    const minLag = Math.max(bar * 4, Math.ceil(15 / beat));
    const top = clearest(S, N, minLag), lim = (k) => Math.min(W[k][2], Math.max(W[k][1], W[k][0] * top));
    const th = lim('th'), same = lim('same');
    const lag = follow(S, N, th, minLag);

    // 되풀이 조각 (3.5마디 미만은 우연으로 본다)
    let runs = [];
    for (let i = 0; i < N; i++) {
      const l = runs[runs.length - 1];
      if (l && l.on === lag[i] > 0 && Math.abs(l.L - lag[i]) <= 2) { l.b = i + 1; l.L = lag[i]; }
      else runs.push({ a: i, b: i + 1, L: lag[i], on: lag[i] > 0 });
    }
    runs = runs.filter((r) => r.on && r.b - r.a >= bar * 3.5);

    /* ---- 마디마다 소리 결 ---- */
    const down = barStarts(g, N), nb = down.length - 1;
    const Z = barTexture(A, down, end);
    const nov = novelty(Z, nb);

    // 짝이 되는 마디 경계끼리 묶는다 → 새로움도 함께 평균
    const near = (k) => { let m = 0; for (let b = 1; b <= nb; b++) if (Math.abs(down[b] - k) < Math.abs(down[m] - k)) m = b; return m; };
    const par = Array.from({ length: nb + 1 }, (_, i) => i);
    const root = (i) => (par[i] === i ? i : (par[i] = root(par[i])));
    const edge = new Float64Array(nb + 1);
    for (const r of runs) {
      for (let b = 0; b <= nb; b++) {
        if (down[b] < r.a - 1 || down[b] > r.b + 1) continue;
        const L = lag[Math.min(r.b - 1, Math.max(r.a, down[b]))] || r.L, j = near(down[b] - L);
        if (Math.abs(down[j] - (down[b] - L)) <= bar / 2) par[root(b)] = root(j);
      }
      for (const k of [r.a, r.b]) { edge[near(k)] = 1; edge[near(k - r.L)] = 1; }
    }
    const kin = {};
    for (let b = 0; b <= nb; b++) (kin[root(b)] = kin[root(b)] || []).push(b);
    const nv = new Float64Array(nb + 1), ref = MV.analysisInternals.percentile(nov, 0.6);
    for (const k in kin) {
      const B = kin[k];
      let m = 0, e = 0;
      for (const b of B) { m += nov[b] / B.length; e = Math.max(e, edge[b]); }
      for (const b of B) nv[b] = m + W.edge * e - ref - W.cut;
    }

    /* ---- 나누기: 4·8마디를 좋아하고, 한 곳을 나누면 짝이 되는 곳도 나눈다 ---- */
    const sec = beat * bar, minB = Math.max(4, Math.ceil(7 / sec)), maxB = Math.max(minB + 4, Math.ceil(34 / sec));
    const add = new Float64Array(nb + 1);
    let cuts = [0, nb];
    for (let pass = 0; pass < 4; pass++) {
      cuts = divide(nb, minB, maxB, (b) => nv[b] + add[b]);
      if (pass === 3) break;
      const on = new Uint8Array(nb + 1);
      for (const c of cuts) on[c] = 1;
      for (const k in kin) {
        const B = kin[k].filter((b) => b > 0 && b < nb);
        if (B.length < 2) continue;
        const v = B.reduce((s, b) => s + on[b], 0) / B.length + (on[B[0]] ? 0.1 : -0.1); // 반반이면 처음 나온 곳을 따른다
        for (const b of B) add[b] = v > 0.5 ? 1.6 : v > 0 ? -1.2 : 0;
      }
    }
    // 긴 구간의 앞이나 뒤가 다른 구간과 통째로 같으면 거기서 한 번 더 나눈다 (후렴 뒤에 붙은 후주 등)
    const alike = (a, b, n) => { // a박부터와 b박부터를 n박 견준다
      let best = -1;
      for (let o = -bar; o <= bar; o++) {
        let v = 0, c = 0;
        for (let w = 0; w < n; w++) { const x = a + w, y = b + w + o; if (x < N && y >= 0 && y < N && x !== y) { v += x > y ? at(x, y) : at(y, x); c++; } }
        if (c > 0.8 * n) best = Math.max(best, v / c - 0.012 * Math.abs(o));
      }
      return best;
    };
    for (let again = 0; again < 8; again++) {
      let hit = null;
      for (let i = 0; i + 1 < cuts.length; i++) {
        const len = cuts[i + 1] - cuts[i];
        for (let j = 0; j + 1 < cuts.length; j++) {
          const n = cuts[j + 1] - cuts[j];
          if (i === j || n < 6 || len - n < minB) continue;
          for (const c of [cuts[i] + n, cuts[i + 1] - n]) {
            const from = c === cuts[i] + n ? cuts[i] : c, v = alike(down[from], down[cuts[j]], down[cuts[j + 1]] - down[cuts[j]]);
            if (v >= same && (!hit || v > hit.v)) hit = { v, c };
          }
        }
      }
      if (!hit) break;
      cuts = cuts.concat(hit.c).sort((a, b) => a - b);
    }
    const secs = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const b0 = cuts[i], b1 = cuts[i + 1];
      secs.push({ t0: i ? end(down[b0]) : 0, t1: b1 === nb ? A.duration : end(down[b1]), a: down[b0], b: down[b1], bars: b1 - b0, b0, b1 });
    }

    /* ---- 묶기: 앞 구간 가운데 가장 그대로 겹치는 것 ---- */
    const slack = 2 * bar; // 시작이 조금 어긋나 잘렸어도 (못갖춘마디 등) 맞대 본다
    const closest = (i, like, only) => {
      const s = secs[i];
      let best = null;
      for (let j = 0; j < i; j++) {
        const r = secs[j], n = Math.min(s.b - s.a, r.b - r.a);
        const part = n / Math.max(s.b - s.a, r.b - r.a) < 0.6 ? 0.05 : 0; // 일부만 겹치면 더 또렷해야 한다
        if (n < 0.45 * Math.max(s.b - s.a, r.b - r.a) || (only && !only(j))) continue;
        for (let o = -slack; o <= (part ? Math.max(slack, r.b - r.a - (s.b - s.a)) : slack); o++) {
          let v = 0, c = 0;
          for (let k = s.a; k < s.b; k++) { const q = k - s.a + r.a + o; if (q < r.a || q >= r.b || q >= k) continue; v += like(k, q); c++; }
          if (c < 0.75 * n) continue;
          v = v / c - 0.012 * Math.abs(o) - part;
          if (!best || v > best.v) best = { v, j, o };
        }
      }
      return best;
    };
    const join = (i, b, up) => { const r = secs[b.j]; Object.assign(secs[i], { group: r.group, shift: b.o + r.shift, up: up + r.up, like: b.v }); };
    secs.forEach((s, i) => {
      Object.assign(s, { group: i, shift: 0, up: 0, like: 0 });
      const b = closest(i, at);
      if (b) s.like = b.v;
      if (b && b.v >= same) join(i, b, 0);
    });
    // 마지막 후렴이 반음·온음 올라가는 곡: 이미 두 번 이상 나온 묶음과만, 옮긴 음으로 견준다
    secs.forEach((s, i) => {
      if (s.group !== i || secs.some((r, j) => j > i && r.group === i)) return;
      let hit = null;
      for (const up of [1, 2, 3, -1, -2]) {
        const b = closest(i, (k, q) => f.like(k, q, up), (j) => secs.filter((r, x) => x < i && r.group === secs[j].group).length > 1);
        if (b && b.v >= same + 0.04 && (!hit || b.v > hit.b.v)) hit = { b, up };
      }
      if (hit) join(i, hit.b, hit.up);
    });

    // 늘 붙어 다니는 두 구간 사이에 바뀌는 것도 없으면 한 구간으로 (잘게 쪼개진 후렴 잇기)
    for (let i = 0; i + 1 < secs.length; i++) {
      const x = secs[i].group, y = secs[i + 1].group;
      if (x === y) continue;
      const X = [], Y = [];
      secs.forEach((s, k) => { if (s.group === x) X.push(k); if (s.group === y) Y.push(k); });
      if (X.length < 2 || X.length !== Y.length || X.some((k, q) => Y[q] !== k + 1)) continue;
      if (secs[i].bars + secs[i + 1].bars > 18 || X.reduce((m, k) => m + nov[secs[k].b1], 0) / X.length > ref) continue;
      for (let q = X.length - 1; q >= 0; q--) {
        const s = secs[X[q]], e = secs[X[q] + 1];
        Object.assign(s, { t1: e.t1, b: e.b, b1: e.b1, bars: s.bars + e.bars });
        secs.splice(X[q] + 1, 1);
      }
      i = -1;
    }

    // 혼자 남은 한두 마디는 앞 구간에 붙인다
    for (let i = secs.length - 1; i > 0; i--) {
      const s = secs[i], e = secs[i - 1];
      if (s.bars >= Math.min(3, minB) || secs.some((x, k) => k !== i && x.group === s.group)) continue;
      Object.assign(e, { t1: s.t1, b: s.b, b1: s.b1, bars: e.bars + s.bars });
      secs.splice(i, 1);
    }

    /* ---- 후렴: 떨어져서 두 번 이상 돌아오고, 크고 밝고 높은 묶음 ---- */
    const groups = {};
    secs.forEach((s, i) => (groups[s.group] = groups[s.group] || []).push(i));
    const shine = (s) => { let v = 0; for (let b = s.b0; b < s.b1; b++) v += Z.e[b] + 0.4 * Z.br[b] + 0.5 * Z.mp[b] + 0.4 * Z.sg[b] + 0.3 * Z.tr[b]; return v / (s.b1 - s.b0); };
    let chorus = -1, high = -Infinity;
    for (const k in groups) {
      const I = groups[k], apart = I.filter((x, q) => !q || x - I[q - 1] > 1).length;
      if (apart < 2) continue;
      const v = I.reduce((m, i) => m + shine(secs[i]), 0) / I.length + 0.25 * Math.min(4, I.length) + 0.4 * Math.min(1, secs[I[0]].bars / 8);
      if (v > high) { high = v; chorus = +k; }
    }

    // 글자는 나온 순서대로, 몇 번째로 돌아왔는지도 함께 (바로 이어지는 되풀이는 같은 번으로 센다)
    const name = {}, seen = {};
    let ln = 0;
    return secs.map((s, i) => {
      const k = s.group;
      if (!(k in name)) name[k] = ln++;
      const cont = i > 0 && secs[i - 1].group === k;
      if (!cont) seen[k] = (seen[k] || 0) + 1;
      return {
        t0: s.t0, t1: s.t1, bars: s.bars, group: name[k], label: String.fromCharCode(65 + (name[k] % 26)),
        times: groups[k].length, nth: seen[k], cont, chorus: k === chorus, like: s.like,
        up: s.up, // 처음보다 몇 반음 올라갔나
        shift: s.shift * beat, // 첫 번째 나온 구간의 시각으로 옮길 때 더하는 초
      };
    });
  };

  /* ---- 화음의 긴장과 풀림 ----
   * 박마다 화음(장·단·속7)을 알아내 이어 붙이고, 으뜸화음에서 얼마나 먼 자리인지로 긴장을 매긴다.
   * 돌려주는 값: tension = 강약 격자(fpsO) 위 0~1 (팽팽한 화음에 머물수록 조금씩 더), releases = [{ t, s }] 풀리는 순간 */
  //              도   도♯  레   레♯  미   파   파♯  솔   솔♯  라   라♯  시  (으뜸음에서의 거리, 장화음 / 단화음)
  const FAR = {
    major: [[0, 0.75, 0.7, 0.6, 0.75, 0.42, 0.85, 0.85, 0.6, 0.7, 0.55, 0.85], [0.45, 0.85, 0.5, 0.8, 0.3, 0.6, 0.85, 0.6, 0.8, 0.18, 0.7, 0.8]],
    minor: [[0.4, 0.7, 0.7, 0.18, 0.8, 0.5, 0.85, 0.9, 0.3, 0.75, 0.55, 0.85], [0, 0.85, 0.65, 0.75, 0.8, 0.42, 0.85, 0.62, 0.8, 0.8, 0.7, 0.85]],
  };
  MV.findTension = function (A, grid) {
    const g = makeGrid(A, grid), T = g.T, N = T.length, n = A.dyn.length, tonic = A.key.tonic;
    const end = (k) => (k < N ? T[k] : A.duration);
    const sum = (src, k) => {
      const a = Math.max(0, Math.round((T[k] - A.offP) * A.fpsP)), b = Math.max(a + 1, Math.round((end(k + 1) - A.offP) * A.fpsP)), v = new Float64Array(12);
      for (let i = a; i < b && i * 12 + 11 < src.length; i++) for (let p = 0; p < 12; p++) v[p] += src[i * 12 + p];
      let s = 1e-9;
      for (let p = 0; p < 12; p++) { v[p] = Math.sqrt(v[p]); s += v[p] * v[p]; }
      for (let p = 0; p < 12; p++) v[p] /= Math.sqrt(s);
      return v;
    };
    const TPL = [[0, 4, 7], [0, 3, 7], [0, 4, 7, 10]], M = 36, STAY = 0.28;
    let cur = new Float64Array(M);
    const back = [], fit = [];
    for (let k = 0; k < N; k++) {
      const c = sum(A.chroma, k), b = sum(A.core.lowC, k), e = new Float64Array(M);
      let mean = 0;
      for (let q = 0; q < M; q++) {
        const root = q % 12, t = TPL[(q / 12) | 0];
        for (const i of t) e[q] += c[(root + i) % 12] / Math.sqrt(t.length);
        e[q] = e[q] * 0.8 + 0.2 * b[root] - (t.length > 3 ? 0.04 : 0);
        mean += e[q] / M;
      }
      let bi = 0;
      for (let q = 1; q < M; q++) if (cur[q] > cur[bi]) bi = q;
      const nx = new Float64Array(M), bk = new Uint8Array(M), hop = g.down[k] ? STAY * 0.5 : STAY; // 화음은 마디 첫 박에서 잘 바뀐다
      for (let q = 0; q < M; q++) { const j = cur[bi] - hop; bk[q] = j > cur[q] ? bi : q; nx[q] = Math.max(j, cur[q]) + e[q]; }
      back.push(bk); fit.push({ e, mean });
      cur = nx;
    }
    let q = 0;
    for (let i = 1; i < M; i++) if (cur[i] > cur[q]) q = i;
    const chord = new Uint8Array(N);
    for (let k = N - 1; k >= 0; k--) { chord[k] = q; q = back[k][q]; }

    const tension = new Float32Array(n), releases = [], chords = [];
    for (let a = 0; a < N; ) {
      let b = a + 1, sure = 0;
      while (b < N && chord[b] === chord[a]) b++;
      for (let k = a; k < b; k++) sure += (fit[k].e[chord[k]] - fit[k].mean) / (b - a);
      const deg = (((chord[a] % 12) - tonic) % 12 + 12) % 12, kind = (chord[a] / 12) | 0;
      let far = kind === 2 ? Math.min(0.95, FAR[A.key.mode][0][deg] + (deg === 7 ? 0.1 : 0.15)) : FAR[A.key.mode][kind][deg];
      const w = Math.min(1, Math.max(0, (sure - 0.03) / 0.1)); // 화음이 흐릿하면(무반주·소리 풍경) 가운데 값으로
      far = far * w + 0.35 * (1 - w);
      const last = chords[chords.length - 1];
      if (last && last.far - far > 0.25) releases.push({ t: T[a], s: Math.min(1, (last.far - far) / 0.6) });
      chords.push({ t0: T[a], t1: end(b), far, id: chord[a] });
      a = b;
    }
    let y = 0.3, i = 0;
    for (const c of chords) {
      const to = Math.min(n, Math.round((c.t1 - A.offO) * A.fpsO)), len = Math.max(0.5, c.t1 - c.t0);
      for (; i < to; i++) {
        const x = Math.min(1, Math.max(0, (i / A.fpsO + A.offO - c.t0) / len)), want = c.far * (0.72 + 0.28 * x);
        y += (want - y) * (1 - Math.exp(-1 / ((want > y ? 0.55 : 0.3) * A.fpsO)));
        tension[i] = y;
      }
    }
    for (; i < n; i++) tension[i] = y *= 0.995;
    // 이 곡 안에서 가장 풀린 화음 ~ 가장 팽팽한 화음 = 0~1 (한 화음만 이어지는 곡은 억지로 벌리지 않는다)
    const lo = MV.analysisInternals.percentile(tension, 0.08), hi = Math.max(lo + 0.2, MV.analysisInternals.percentile(tension, 0.94));
    for (i = 0; i < n; i++) tension[i] = Math.min(1, Math.max(0, (tension[i] - lo) / (hi - lo)));
    return { tension, releases, chords };
  };

  /* 박 격자: 조용해서 숨긴 박·박이 없는 앞뒤까지 고르게 채운다. 박이 없는 소리는 0.5초 눈금 */
  function makeGrid(A, grid) {
    if (!grid || !grid.T || grid.T.length < 16) {
      const T = [];
      for (let t = 0; t < A.duration; t += 0.5) T.push(t);
      return { T, bar: 8, down: T.map((_, i) => i % 8 === 0) };
    }
    const P = 60 / grid.bpm, T = [], down = [];
    grid.T.forEach((t, k) => {
      if (k) { const a = grid.T[k - 1], n = Math.round((t - a) / P); for (let q = 1; q < n; q++) { T.push(a + (q * (t - a)) / n); down.push(false); } }
      T.push(t); down.push(!!grid.down[k]);
    });
    for (let t = T[0] - P; t > -P / 2; t -= P) { T.unshift(Math.max(0, t)); down.unshift(false); }
    for (let t = T[T.length - 1] + P; t < A.duration; t += P) { T.push(t); down.push(false); }
    return { T, bar: grid.meter || 4, down };
  }

  function beatFeatures(A, T, end) {
    const N = T.length;
    const gather = (src) => T.map((_, k) => {
      const a = Math.max(0, Math.round((T[k] - A.offP) * A.fpsP)), b = Math.max(a + 1, Math.round((end(k + 1) - A.offP) * A.fpsP));
      const v = new Float64Array(12);
      for (let i = a; i < b && i * 12 + 11 < src.length; i++) for (let p = 0; p < 12; p++) v[p] += src[i * 12 + p];
      return v;
    });
    const M = T.map(() => new Float64Array(12)), sung = new Float32Array(N);
    let q0 = 0;
    for (const n of A.notes) {
      while (q0 < N - 1 && end(q0 + 1) < n.t0) q0++;
      for (let q = q0; q < N && T[q] < n.t1; q++) {
        const o = Math.min(n.t1, end(q + 1)) - Math.max(n.t0, T[q]);
        if (o > 0) { M[q][((Math.round(n.midi) % 12) + 12) % 12] += o; sung[q] += o; }
      }
    }
    // 곡 전체에 늘 깔린 음은 빼고 방향만 남긴다 → 닮음 = 상관
    const center = (F, pow) => {
      const m = new Float64Array(12);
      const unit = (v) => { let s = 1e-9; for (const x of v) s += x * x; s = Math.sqrt(s); for (let p = 0; p < 12; p++) v[p] /= s; };
      for (const v of F) { for (let p = 0; p < 12; p++) v[p] = Math.pow(v[p], pow); unit(v); for (let p = 0; p < 12; p++) m[p] += v[p] / N; }
      for (const v of F) { for (let p = 0; p < 12; p++) v[p] -= m[p]; unit(v); }
      return F;
    };
    const e = T.map((_, k) => meanOf(A.dynRaw, A.fpsO, A.offO, T[k], end(k + 1))), loud = new Float32Array(N);
    for (let k = 0; k < N; k++) { let s = 0, n = 0; for (let w = -4; w <= 4; w++) if (e[k + w] !== undefined) { s += e[k + w]; n++; } loud[k] = s / n; }
    const C = center(gather(A.chroma), 0.5), B = center(gather(A.core.lowC), 0.5);
    center(M, 1);
    // k박이 q박과 얼마나 같은가 (up: k가 그만큼 높은 조로 옮겨졌다고 보고)
    const like = (k, q, up = 0) => {
      const dot = (a, b) => { let s = 0; for (let p = 0; p < 12; p++) s += a[(p + up + 12) % 12] * b[p]; return s; };
      const c = dot(C[k], C[q]), x = sung[k] > 0.12, y = sung[q] > 0.12;
      const m = x && y ? dot(M[k], M[q]) : x === y ? c : 0; // 둘 다 노래가 없으면 화음으로 대신
      return W.chord * c + W.bass * dot(B[k], B[q]) + W.melody * m - W.loud * Math.abs(loud[k] - loud[q]);
    };
    return { like };
  }
  function meanOf(arr, fps, off, t0, t1) {
    const a = Math.max(0, Math.round((t0 - off) * fps)), b = Math.max(a + 1, Math.round((t1 - off) * fps));
    let s = 0, n = 0;
    for (let i = a; i < b && i < arr.length; i++) { s += arr[i]; n++; }
    return n ? s / n : 0;
  }
  function likeness(f, N) {
    const S = new Float32Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) S[i * N + j] = f.like(i, j);
    return S;
  }
  // 이 곡에서 되풀이가 가장 또렷한 곳(16박 평균)의 닮음 — 문턱의 기준
  function clearest(S, N, minLag) {
    const K = 16, best = [];
    const top = new Float32Array(N).fill(-1);
    for (let L = minLag; L < N - K; L++) {
      let s = 0;
      for (let i = L; i < N; i++) {
        s += S[i * N + i - L];
        if (i - L >= K) s -= S[(i - K) * N + i - K - L];
        if (i - L >= K - 1 && s / K > top[i]) top[i] = s / K;
      }
    }
    for (const v of top) if (v > -1) best.push(v);
    return best.length ? MV.analysisInternals.percentile(best, 0.95) : 1;
  }
  // 박마다 '새로운 것(0)' 또는 'L박 앞이 돌아온 것(L)' 가운데 가장 그럴듯한 길
  function follow(S, N, th, minLag) {
    const back = [];
    let cur = new Float64Array(N + 2).fill(-1e9);
    cur[0] = 0;
    for (let i = 0; i < N; i++) {
      let bi = 0;
      for (let L = minLag; L <= N; L++) if (cur[L] > cur[bi]) bi = L;
      const nx = new Float64Array(N + 2).fill(-1e9), bk = new Int32Array(N + 2), jump = cur[bi] - W.hop;
      nx[0] = cur[0];
      if (jump > nx[0]) { nx[0] = jump; bk[0] = bi; }
      for (let L = minLag; L <= i; L++) {
        let v = cur[L], from = L;
        if (L > minLag && cur[L - 1] - W.drift > v) { v = cur[L - 1] - W.drift; from = L - 1; }
        if (cur[L + 1] - W.drift > v) { v = cur[L + 1] - W.drift; from = L + 1; }
        if (jump > v) { v = jump; from = bi; }
        nx[L] = v + S[i * N + i - L] - th;
        bk[L] = from;
      }
      back.push(bk);
      cur = nx;
    }
    let s = 0;
    for (let L = minLag; L <= N; L++) if (cur[L] > cur[s]) s = L;
    const lag = new Int32Array(N);
    for (let i = N - 1; i >= 0; i--) { lag[i] = s; s = back[i][s]; }
    return lag;
  }

  function barStarts(g, N) {
    const d = [], bar = g.bar;
    for (let k = 0; k < N; k++) if (g.down[k]) d.push(k);
    if (!d.length) d.push(0);
    while (d[0] >= bar) d.unshift(d[0] - bar);
    const out = [d[0]];
    const fill = (to) => { while (to - out[out.length - 1] >= 2 * bar) out.push(out[out.length - 1] + bar); };
    for (let i = 1; i < d.length; i++) { fill(d[i]); if (d[i] > out[out.length - 1]) out.push(d[i]); }
    fill(N);
    if (out[0] > 0) { if (out[0] <= bar / 2) out[0] = 0; else out.unshift(0); }
    out.push(N);
    return out;
  }
  // 마디마다 세기·밝기·저음·고음·타격·노래한 양·노래 높이 (곡 안에서 고르게 맞춘 값)
  function barTexture(A, down, end) {
    const nb = down.length - 1, Z = { e: [], br: [], ba: [], tr: [], fl: [], sg: [], mp: [] };
    let q = 0;
    for (let b = 0; b < nb; b++) {
      const t0 = end(down[b]), t1 = end(down[b + 1]), m = (x) => meanOf(x, A.fpsO, A.offO, t0, t1);
      Z.e.push(m(A.dynRaw)); Z.br.push(m(A.bright)); Z.ba.push(m(A.bass)); Z.tr.push(m(A.treble)); Z.fl.push(m(A.flux));
      let p = 0, w = 0;
      while (q < A.notes.length && A.notes[q].t1 < t0) q++;
      for (let i = q; i < A.notes.length && A.notes[i].t0 < t1; i++) {
        const o = Math.min(A.notes[i].t1, t1) - Math.max(A.notes[i].t0, t0);
        if (o > 0) { p += o * A.notes[i].midi; w += o; }
      }
      Z.sg.push(Math.min(1, w / Math.max(0.1, t1 - t0)));
      Z.mp.push(w > 0.2 ? p / w : NaN);
    }
    for (const k in Z) {
      const v = Z[k].filter((x) => !Number.isNaN(x)), m = v.reduce((s, x) => s + x, 0) / (v.length || 1);
      const sd = Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length || 1)) || 1;
      Z[k] = Z[k].map((x) => (Number.isNaN(x) ? 0 : (x - m) / sd));
    }
    return Z;
  }
  const TEX = { e: 1, br: 0.7, ba: 0.7, tr: 0.7, fl: 0.6, sg: 0.8, mp: 0.5 };
  function novelty(Z, nb) {
    const out = new Float64Array(nb + 1), K = 4;
    for (let b = 2; b < nb - 1; b++) {
      let d = 0;
      for (const k in TEX) {
        let l = 0, ln = 0, r = 0, rn = 0;
        for (let w = 1; w <= K; w++) {
          if (b - w >= 0) { l += Z[k][b - w]; ln++; }
          if (b + w - 1 < nb) { r += Z[k][b + w - 1]; rn++; }
        }
        d += TEX[k] * (l / ln - r / rn) ** 2;
      }
      out[b] = Math.sqrt(d);
    }
    return out;
  }
  function divide(nb, minB, maxB, gain) {
    const best = new Float64Array(nb + 1).fill(-1e9), prev = new Int32Array(nb + 1);
    best[0] = 0;
    for (let b = 1; b <= nb; b++) {
      for (let l = 1; l <= Math.min(b, maxB); l++) {
        const a = b - l;
        let c = l % 8 === 0 ? 0.35 : l % 4 === 0 ? 0.15 : l % 2 ? -0.35 : 0;
        if (l < minB) c -= a === 0 || b === nb ? 0.4 : 2.2; // 짧은 도입·끝은 봐준다
        if (l > 16) c -= 0.05 * (l - 16);
        const v = best[a] + c + (b < nb ? gain(b) : 0);
        if (v > best[b]) { best[b] = v; prev[b] = a; }
      }
    }
    const cuts = [nb];
    while (cuts[0] > 0) cuts.unshift(prev[cuts[0]]);
    return cuts;
  }
})();
