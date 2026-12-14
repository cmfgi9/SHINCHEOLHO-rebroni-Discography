/* Lumen Score — 가사
 * 소리만으로 가사 '글자'를 알아내는 건(노래+반주 섞인 음원) 브라우저 안에서는 믿을 만하지 않다.
 * 그래서 가사 글은 사용자가 주고, '언제'는 음원 분석으로 맞춘다:
 *  - LRC(줄마다 [mm:ss.xx]) → 그대로
 *  - 글만 있으면 → 분석한 노래 구절(phrase)에 줄을 자동 배치
 *  - 줄 안의 글자 → 그 구간의 음표 시작(한 음절 ≈ 한 음) 에 하나씩
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});

  // SRT·VTT 자막: "00:00:12,500 --> 00:00:15,000" 다음 줄들이 한 소절 (여러 줄이면 띄어 씀). 끝 시각은 다음 줄 전 여백으로 둔다.
  const CUE = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
  const secs = (h, m, s, ms) => (+h || 0) * 3600 + +m * 60 + +s + +(ms + '00').slice(0, 3) / 1000;
  MV.parseSRT = function (text) {
    const lines = [];
    const blocks = text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/);
    for (const b of blocks) {
      const rows = b.split(/\r?\n/);
      const k = rows.findIndex((r) => CUE.test(r));
      if (k < 0) continue;
      const m = rows[k].match(CUE);
      const body = rows.slice(k + 1).map((r) => r.replace(/<[^>]*>/g, '').replace(/\{[^}]*\}/g, '').trim()).filter(Boolean).join(' ');
      if (body) lines.push({ t: secs(m[1], m[2], m[3], m[4]), end: secs(m[5], m[6], m[7], m[8]), text: body });
    }
    return { timed: true, lines: lines.sort((a, b) => a.t - b.t) };
  };
  MV.isSRT = (text) => CUE.test(text);

  MV.parseLRC = function (text) {
    if (MV.isSRT(text)) return MV.parseSRT(text);
    const out = [];
    let timed = false;
    for (const raw of text.split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
      if (/^\s*\[[a-z]+:.*\]\s*$/i.test(raw) && !tags.length) continue; // [ar:..] 같은 정보 줄
      const body = raw.replace(/\[[^\]]*\]/g, '').replace(/<[^>]*>/g, '').trim();
      if (tags.length) {
        timed = true;
        for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text: body });
      } else if (body) {
        out.push({ t: NaN, text: body });
      }
    }
    if (timed) return { timed: true, lines: out.filter((l) => Number.isFinite(l.t) && l.text).sort((a, b) => a.t - b.t) };
    return { timed: false, lines: out.filter((l) => l.text) };
  };

  MV.toLRC = function (lines) {
    const f = (t) => {
      const m = Math.floor(t / 60), s = t - m * 60;
      return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
    };
    return lines.map((l) => `[${f(l.t)}]${l.text}`).join('\n') + '\n';
  };

  // 글만 있는 가사 → 노래 구절에 맞춰 줄 시작 시각 정하기
  MV.autoAlign = function (texts, A) {
    const n = texts.length;
    if (!n) return [];
    let g = A.phrases.map((p) => ({ t0: p.t0, t1: p.t1 }));
    if (!g.length) g = [{ t0: A.duration * 0.05, t1: A.duration * 0.95 }];
    while (g.length > n) {
      let bi = 0, bg = Infinity;
      for (let i = 0; i < g.length - 1; i++) {
        const gap = g[i + 1].t0 - g[i].t1;
        if (gap < bg) { bg = gap; bi = i; }
      }
      g[bi].t1 = g[bi + 1].t1;
      g.splice(bi + 1, 1);
    }
    while (g.length < n) {
      let bi = 0;
      for (let i = 1; i < g.length; i++) if (g[i].t1 - g[i].t0 > g[bi].t1 - g[bi].t0) bi = i;
      const m = (g[bi].t0 + g[bi].t1) / 2;
      g.splice(bi + 1, 0, { t0: m, t1: g[bi].t1 });
      g[bi].t1 = m;
    }
    return texts.map((text, i) => ({ t: Math.max(0, g[i].t0 - 0.05), text }));
  };

  // 줄 끝 시각 + 글자별 시각
  MV.buildLyrics = function (lines, A) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const next = i + 1 < lines.length ? lines[i + 1].t : A.duration;
      let end = L.t;
      for (const ph of A.phrases) {
        if (ph.t0 < next - 0.1 && ph.t1 > L.t) end = Math.max(end, Math.min(ph.t1, next - 0.05));
      }
      if (end - L.t < 1) end = Math.min(next - 0.05, L.t + Math.max(1.5, Math.min(6, (next - L.t) * 0.85)));
      if (L.end > L.t + 0.3) end = Math.min(L.end, next - 0.05); // SRT는 끝 시각이 적혀 있음
      const chars = [...L.text];
      const idx = [];
      chars.forEach((c, k) => { if (c.trim() !== '') idx.push(k); });
      let cand = [];
      for (const n of A.sung || A.notes) { // 스템이 있으면 사람이 부른 음만
        if (n.t0 < L.t - 0.15) continue;
        if (n.t0 >= end) break;
        const prevN = cand[cand.length - 1];
        if (!prevN || n.t0 - prevN.t > 0.09) cand.push({ t: n.t0, t1: n.t1, m: Math.round(n.midi), w: n.conf * Math.sqrt(n.t1 - n.t0) });
      }
      const nC = idx.length, times = new Array(chars.length).fill(L.t);
      // 음표가 글자보다 많으면: ① 같은 음이 거의 붙어 이어진 조각(드럼 등에 한 음이 잘린 것)부터 빼고
      // ② 그래도 많으면 흐리고 짧은 음표부터 뺀다 (한 음절 ≈ 한 음)
      while (cand.length > nC) {
        let drop = -1;
        for (let k = 1; k < cand.length; k++) {
          if (cand[k].m === cand[k - 1].m && cand[k].t - cand[k - 1].t1 < 0.15) {
            if (drop < 0 || cand[k].w < cand[drop].w) drop = k;
          }
        }
        if (drop < 0) { drop = 0; for (let k = 1; k < cand.length; k++) if (cand[k].w < cand[drop].w) drop = k; }
        if (drop > 0 && cand[drop - 1].m === cand[drop].m) cand[drop - 1].t1 = cand[drop].t1;
        cand.splice(drop, 1);
      }
      const ons = cand.map((c) => c.t);
      for (let k = 0; k < nC; k++) {
        let tt;
        if (ons.length >= nC) tt = ons[Math.min(ons.length - 1, Math.round((k * ons.length) / nC))];
        else if (ons.length >= Math.max(2, nC * 0.6)) {
          const pos = nC > 1 ? (k * (ons.length - 1)) / (nC - 1) : 0, a = Math.floor(pos), b = Math.min(ons.length - 1, a + 1);
          tt = ons[a] + (ons[b] - ons[a]) * (pos - a);
        } else tt = L.t + ((end - L.t) * 0.92 * k) / Math.max(1, nC);
        times[idx[k]] = tt;
      }
      // 빈칸은 앞 글자 시각, 순서가 거꾸로 가지 않게
      let last = L.t;
      for (let k = 0; k < chars.length; k++) {
        if (chars[k].trim() === '') times[k] = last;
        times[k] = Math.max(last, times[k]);
        last = times[k];
      }
      out.push({ t: L.t, end, text: L.text, chars: chars.map((ch, k) => ({ ch, t: times[k] })) });
    }
    return out;
  };
})();
