/* Rebroni 음원 스캐너 — 음 목록을 악보로 (화면 없이 계산만)
 * 음 하나 = { t0, t1, m(미디 번호), v(0~1) }  — 시각은 음원의 초
 * layout(notes, o) : 박자 칸(16분음표)에 맞춰 줄(staff)·마디로 나눈다.  o = { bpm, meter, offset, grid(2=8분 | 4=16분), key, kind }
 * toAbc / toXml    : 악보(abcjs로 그림 / MuseScore 등에서 열기)
 * toMidi           : 칸에 맞추지 않은 연주 그대로. 0초가 음원의 0초와 같다
 */
(function (root) {
  "use strict";

  // ---------- 음이름 ----------
  // 5도 줄(…B♭ F C G D…)에서의 자리로 음이름을 정한다: 조 안의 음은 그대로, 조 밖의 음은 그 조에서 흔히 쓰는 쪽(단조의 이끎음은 ♯ 등)
  const OFF = { major: [0, 7, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5], minor: [0, 7, 2, 9, 4, -1, 6, 1, 8, 3, -2, 5] };
  const fifthsOf = (key) => { const maj = (key.tonic + (key.mode === "minor" ? 3 : 0)) % 12, f = (maj * 7) % 12; return f > 6 ? f - 12 : f; };
  function spell(m, key) {
    const F = fifthsOf(key), maj = (key.tonic + (key.mode === "minor" ? 3 : 0)) % 12;
    let p = F + OFF[key.mode === "minor" ? "minor" : "major"][(((m - maj) % 12) + 12) % 12];
    if (p > 12) p -= 12; else if (p < -8) p += 12; // 겹올림·겹내림은 피한다
    const i = p + 1, alter = Math.floor(i / 7), step = "FCGDAEB"[((i % 7) + 7) % 7];
    return { step, alter, oct: Math.floor((m - alter) / 12) - 1 };
  }
  const signAlter = (step, F) => { const i = "FCGDAEB".indexOf(step); return F > 0 ? (i < F ? 1 : 0) : 6 - i < -F ? -1 : 0; };
  function keyName(key) {
    const s = spell(60 + key.tonic, key);
    return s.step + (s.alter > 0 ? "#" : s.alter < 0 ? "b" : "") + (key.mode === "minor" ? "m" : "");
  }

  // ---------- 칸 맞추기 ----------
  const mono = (kind) => kind !== "chords";
  function layout(notes, o) {
    const beat = 60 / o.bpm, q = beat / o.grid, u = 4 / o.grid, bar = o.meter * 4, barSec = o.meter * beat; // u = 한 칸이 16분음표 몇 개
    const N = notes.filter((n) => n.t1 > n.t0).sort((a, b) => a.t0 - b.t0 || a.m - b.m);
    if (!N.length) return null;
    // 첫 음이 들어가는 마디를 1마디로
    const base = o.offset + Math.floor((N[0].t0 + q / 2 - o.offset) / barSec) * barSec;
    let E = N.map((n) => {
      const a = Math.max(0, Math.round((n.t0 - base) / q)), b = Math.round((n.t1 - base) / q);
      return { a: a * u, b: Math.max(a + 1, b) * u, m: Math.round(n.m), d: n.t1 - n.t0 };
    });
    let staves;
    if (mono(o.kind)) {
      const by = new Map();
      for (const e of E) { const w = by.get(e.a); if (!w || e.d > w.d) by.set(e.a, e); } // 같은 칸이면 더 긴 음
      staves = [chain([...by.values()].map((e) => ({ a: e.a, b: e.b, ms: [e.m] })), u)];
    } else staves = [E.filter((e) => e.m >= 60), E.filter((e) => e.m < 60)].map((list) => {
      const by = new Map();
      for (const e of list) { const w = by.get(e.a); if (!w) by.set(e.a, { a: e.a, b: e.b, ms: [e.m] }); else { if (!w.ms.includes(e.m)) w.ms.push(e.m); w.b = Math.max(w.b, e.b); } }
      return chain([...by.values()], u);
    });
    let end = Math.max(...staves.flat().map((e) => e.b));
    // 마지막 음의 울림이 다음 마디로 조금(반 박 이하) 넘친 것이면 마디를 하나 더 만들지 않는다
    const cut = Math.floor(end / bar) * bar;
    if (cut && end - cut <= 2 && staves.flat().every((e) => e.a < cut)) { staves.flat().forEach((e) => { e.b = Math.min(e.b, cut); }); end = cut; }
    const bars = Math.ceil(end / bar);
    return { base, bar, bars, unit: beat / 4, meter: o.meter, bpm: o.bpm, key: o.key, kind: o.kind, staves: staves.map((s) => split(s, bar, bars)), clefs: clefs(E, o.kind) };
  }
  // 겹치면 다음 음 앞에서 자르고, 한 칸짜리 틈은 앞 음을 늘여 메운다(숨구멍마다 쉼표가 생기면 읽기 어렵다)
  function chain(list, u) {
    list.sort((x, y) => x.a - y.a);
    list.forEach((e, i) => { const nx = list[i + 1]; e.ms.sort((x, y) => x - y); if (!nx) return; if (e.b > nx.a || nx.a - e.b <= Math.min(u, 1)) e.b = nx.a; });
    return list;
  }
  function clefs(E, kind) {
    if (kind === "chords") return ["treble", "bass"];
    if (kind === "bass") return ["bass-8"];
    const s = E.map((e) => e.m).sort((a, b) => a - b), mid = s[s.length >> 1];
    return [mid >= 60 ? "treble" : mid >= 50 ? "treble-8" : "bass"];
  }

  // ---------- 음표 길이로 나누기 ----------
  // 박이 어디인지 보이게 나눈다: 박 위에서는 길게, 박 사이에서 시작하면 다음 박(또는 반 박 엇갈림)까지만
  function fits(s, d, bar, rest) {
    if (s % 4 === 0) {
      if (d === 16) return s === 0;
      if (d === 12) return s === 0;
      if (d === 8) return bar === 12 ? s <= 4 && !rest : rest ? s % 8 === 0 : true;
      if (d === 6) return bar === 12 ? !rest : s % 8 === 0;
      if (d === 3) return !rest;
      return true;
    }
    if (s % 4 === 2) return d <= 2 || (!rest && (d === 4 || d === 6) && (bar === 12 || s % 8 === 2));
    if (s % 4 === 1) return rest ? d === 1 : d <= 3;
    return d === 1;
  }
  const LEN = [16, 12, 8, 6, 4, 3, 2, 1];
  function pieces(s, len, bar, rest) {
    const out = [];
    while (len > 0) { const d = LEN.find((x) => x <= len && s + x <= bar && fits(s, x, bar, rest)); out.push([s, d]); s += d; len -= d; }
    return out;
  }
  // → 마디마다 [{ s(마디 안 자리), d, ms|null(쉼표), tie(다음 조각과 이음), from(앞에서 이어짐), full }]
  function split(list, bar, bars) {
    const out = Array.from({ length: bars }, () => []);
    let at = 0;
    const put = (a, b, ms) => {
      for (let x = a; x < b;) {
        const k = Math.floor(x / bar), s = x - k * bar, stop = Math.min(b, (k + 1) * bar);
        if (!ms && s === 0 && stop - x === bar) out[k].push({ s: 0, d: bar, ms: null, full: true });
        else for (const [p, d] of pieces(s, stop - x, bar, !ms)) out[k].push({ s: p, d, ms, from: !!ms && k * bar + p > a, tie: !!ms && k * bar + p + d < b });
        x = stop;
      }
    };
    for (const e of list) { if (e.a > at) put(at, e.a, null); put(e.a, e.b, e.ms); at = e.b; }
    if (at < bars * bar) put(at, bars * bar, null);
    return out;
  }

  // 마디 안에서 임시표가 필요한지 (앞에 나온 임시표는 그 마디 끝까지 간다)
  function accidentals(F) {
    let seen = {};
    return { bar() { seen = {}; }, need(p, tied) { const k = p.step + p.oct, cur = k in seen ? seen[k] : signAlter(p.step, F); if (cur === p.alter) return false; if (tied) return false; seen[k] = p.alter; return true; } };
  }

  // ---------- ABC ----------
  /* → { abc, map: [{ i(글자 자리), j, t(음원의 초), t1 }] } — map은 누른 음표·재생 중인 음표를 찾는 데 쓴다 */
  function toAbc(L, o) {
    const F = fifthsOf(L.key), per = (o && o.perLine) || 4, map = [], V = L.staves.length > 1;
    let s = `X:1\nM:${L.meter}/4\nL:1/16\nQ:1/4=${Math.round(L.bpm * 10) / 10}\n`;
    if (V) s += "%%score {1 | 2}\n";
    L.staves.forEach((_, i) => { s += `V:${i + 1} clef=${L.clefs[i]}\n`; });
    s += `K:${keyName(L.key)}\n`;
    const acc = L.staves.map(() => accidentals(F)), shift = L.clefs.map((c) => (/-8$/.test(c) ? 12 : 0));
    const pitch = (m, v, tied) => {
      const p = spell(m, L.key), a = acc[v].need(p, tied) ? (p.alter > 0 ? "^" : p.alter < 0 ? "_" : "=") : "";
      const oct = p.oct + shift[v] / 12;
      return a + (oct >= 5 ? p.step.toLowerCase() + "'".repeat(oct - 5) : p.step + ",".repeat(4 - oct));
    };
    for (let b0 = 0; b0 < L.bars; b0 += per) L.staves.forEach((st, v) => {
      s += `[V:${v + 1}] `;
      for (let b = b0; b < Math.min(L.bars, b0 + per); b++) {
        acc[v].bar();
        let prev = null;
        for (const e of st[b]) {
          // 같은 박 안의 짧은 음표끼리는 붙여 써서 꼬리를 잇는다
          if (prev && (!e.ms || !prev.ms || Math.floor(e.s / 4) !== Math.floor(prev.s / 4))) s += " ";
          const i = s.length, d = e.d === 1 ? "" : e.d;
          s += e.ms ? (e.ms.length > 1 ? "[" + e.ms.map((m) => pitch(m, v, e.from)).join("") + "]" : pitch(e.ms[0], v, e.from)) + d + (e.tie ? "-" : "") : "z" + d;
          const t = L.base + (b * L.bar + e.s) * L.unit;
          if (e.ms) map.push({ i, j: s.length, t, t1: t + e.d * L.unit });
          prev = e;
        }
        s += b === L.bars - 1 ? " |]" : " | ";
      }
      s += "\n";
    });
    return { abc: s, map };
  }

  // ---------- MusicXML ----------
  const TYPE = { 16: ["whole"], 12: ["half", 1], 8: ["half"], 6: ["quarter", 1], 4: ["quarter"], 3: ["eighth", 1], 2: ["eighth"], 1: ["16th"] };
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function toXml(L, title) {
    const F = fifthsOf(L.key), two = L.staves.length > 1, acc = L.staves.map(() => accidentals(F));
    const CLEF = { treble: ["G", 2, 0], "treble-8": ["G", 2, -1], bass: ["F", 4, 0], "bass-8": ["F", 4, -1] };
    const note = (e, v) => {
      const [type, dot] = TYPE[e.d] || [], tail = `<voice>${v + 1}</voice>${e.full || !type ? "" : `<type>${type}</type>${dot ? "<dot/>" : ""}`}`, staff = two ? `<staff>${v + 1}</staff>` : "";
      if (!e.ms) return `<note><rest${e.full ? ' measure="yes"' : ""}/><duration>${e.d}</duration>${tail}${staff}</note>`;
      return e.ms.map((m, i) => {
        const p = spell(m, L.key), a = acc[v].need(p, e.from), ties = [e.from && "stop", e.tie && "start"].filter(Boolean);
        return `<note>${i ? "<chord/>" : ""}<pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ""}<octave>${p.oct}</octave></pitch><duration>${e.d}</duration>${ties.map((t) => `<tie type="${t}"/>`).join("")}${tail}${a ? `<accidental>${p.alter > 0 ? "sharp" : p.alter < 0 ? "flat" : "natural"}</accidental>` : ""}${staff}${ties.length ? `<notations>${ties.map((t) => `<tied type="${t}"/>`).join("")}</notations>` : ""}</note>`;
      }).join("");
    };
    let x = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work><identification><encoding><software>Rebroni Sound Scanner</software></encoding></identification><part-list><score-part id="P1"><part-name>${{ voice: "Voice", bass: "Bass", chords: "Keyboard" }[L.kind] || "Melody"}</part-name></score-part></part-list>\n<part id="P1">\n`;
    for (let b = 0; b < L.bars; b++) {
      x += `<measure number="${b + 1}">`;
      if (!b) x += `<attributes><divisions>4</divisions><key><fifths>${F}</fifths><mode>${L.key.mode}</mode></key><time><beats>${L.meter}</beats><beat-type>4</beat-type></time>${two ? "<staves>2</staves>" : ""}${L.clefs.map((c, i) => { const [g, l, o8] = CLEF[c]; return `<clef${two ? ` number="${i + 1}"` : ""}><sign>${g}</sign><line>${l}</line>${o8 ? `<clef-octave-change>${o8}</clef-octave-change>` : ""}</clef>`; }).join("")}</attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(L.bpm * 10) / 10}</per-minute></metronome></direction-type><sound tempo="${L.bpm.toFixed(2)}"/></direction>`;
      L.staves.forEach((st, v) => { acc[v].bar(); if (v) x += `<backup><duration>${L.bar}</duration></backup>`; for (const e of st[b]) x += note(e, v); });
      if (b === L.bars - 1) x += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
      x += "</measure>\n";
    }
    return x + "</part></score-partwise>\n";
  }

  // ---------- MIDI ----------
  function toMidi(notes, o) {
    const PPQ = 480, tick = (t) => Math.max(0, Math.round((t * o.bpm / 60) * PPQ)), us = Math.round(6e7 / o.bpm);
    const vl = (n) => { const b = [n & 127]; while ((n >>= 7)) b.unshift((n & 127) | 128); return b; };
    const F = fifthsOf(o.key), name = [...new TextEncoder().encode(o.name || "")].slice(0, 120);
    const head = [[0, 0, [255, 3, ...vl(name.length), ...name]], [0, 0, [255, 81, 3, us >> 16, (us >> 8) & 255, us & 255]], [0, 0, [255, 88, 4, o.meter, 2, 24, 8]], [0, 0, [255, 89, 2, F & 255, o.key.mode === "minor" ? 1 : 0]]];
    const prog = { bass: 33, chords: 0 }[o.kind], ev = [...head, [0, 0, [192, prog == null ? 73 : prog]]];
    for (const n of notes) {
      const a = tick(n.t0), b = Math.max(a + 1, tick(n.t1)), m = Math.max(0, Math.min(127, Math.round(n.m)));
      ev.push([a, 2, [144, m, Math.max(20, Math.min(127, Math.round(40 + 80 * (n.v == null ? 0.65 : n.v))))]], [b, 1, [128, m, 0]]);
    }
    ev.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const body = [];
    let at = 0;
    for (const [t, , d] of ev) { body.push(...vl(t - at)); for (const x of d) body.push(x); at = t; }
    body.push(0, 255, 47, 0);
    const n = body.length;
    return new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255, 77, 84, 114, 107, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255].concat(body));
  }

  root.SCANN = { layout, toAbc, toXml, toMidi, spell, keyName, fifthsOf, pieces };
})(typeof window !== "undefined" ? window : globalThis);
