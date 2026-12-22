/* Rebroni 음원 스캐너 — 악보 초안 화면
 * [악보 만들기] → notes.js로 음을 읽고 → score.js로 칸에 맞춰 → abcjs로 그린다. 박자·조를 고치면 음은 그대로 두고 악보만 다시 그린다.
 * 발매곡은 악보를 보여 주기만 하고 파일로 저장하지 않는다(scan.js의 st.released와 같은 규칙).
 */
(() => {
  "use strict";

  const S = window.SCANN, T = window.SCANT, F = window.SCANF, app = window.SCANAPP;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const HINT = {
    voice: "노래나 플루트처럼 한 번에 한 음만 내는 파일에 맞습니다.",
    bass: "베이스만 든 파일에 맞습니다. 악보는 관례대로 실제보다 한 옥타브 높게 적습니다. PC에서도 곡 길이의 절반에서 그만큼까지 걸립니다.",
    chords: "건반·기타처럼 여러 음을 함께 내는 파일에 맞습니다. 가온다(C4)를 기준으로 높은음자리와 낮은음자리로 나눕니다. PC에서도 곡 길이의 절반에서 그만큼까지 걸립니다.",
    mix: "여러 악기가 섞인 곡에서 멜로디만 어림해 적습니다. 빠지거나 틀린 음이 많으니, 보컬이나 악기 스템이 있으면 그 파일로 만드세요.",
  };
  let st = null, notes = null, L = null, map = [], els = [], lit = -1, job = null, opt = null;

  // ---------- 고르는 칸 ----------
  const keySel = $("#sh-key");
  for (const mode of ["major", "minor"]) {
    const g = el("optgroup"); g.label = mode === "major" ? "장조" : "단조";
    for (let i = 0; i < 12; i++) { const k = { tonic: i, mode }, o = el("option", "", `${S.keyName(k).replace("#", "♯").replace(/b/, "♭")} · ${F.keyKo(k)}`); o.value = i + mode; g.append(o); }
    keySel.append(g);
  }
  const fail = (m) => { $("#sh-error").textContent = m || ""; $("#sh-error").hidden = !m; };
  function busy(label, p) {
    $("#sh-busy").hidden = label == null;
    $("#sh-make").disabled = $("#sh-ref").disabled = label != null;
    if (label != null) { $("#sh-busy-label").textContent = label; $("#sh-busy-bar").style.width = Math.round((p || 0) * 100) + "%"; }
  }
  const showOpt = () => {
    $("#sh-bpm").value = Math.round(opt.bpm * 100) / 100; $("#sh-meter").value = opt.meter; $("#sh-grid").value = opt.grid;
    $("#sh-off").value = Math.round(opt.offset * 100) / 100; keySel.value = opt.key.tonic + opt.key.mode;
  };
  function takeMusic(u) {
    const t = u && u.tempo;
    if (t) Object.assign(opt, { bpm: t.bpm, meter: t.meter, offset: t.offset, known: true });
    if (u) opt.key = { tonic: u.key.tonic, mode: u.key.mode };
  }

  // ---------- 새 곡 ----------
  function reset() {
    if (job) job.abort();
    job = null; st = null; notes = null; L = null; map = []; els = []; lit = -1;
    busy(null); fail("");
    $("#sheet").hidden = true; $("#sh-out").hidden = true; $("#sh-paper").replaceChildren();
    app.setNotes(null);
  }
  function open(state) {
    st = state;
    opt = { bpm: 120, meter: 4, offset: 0, grid: 4, key: { tonic: 0, mode: "major" }, known: false };
    takeMusic(st.mus);
    const kind = st.released ? "mix" : T.guess(st.name);
    $("#sh-kind").value = kind; $("#sh-hint").textContent = HINT[kind];
    $("#sheet").hidden = false;
  }
  $("#sh-kind").addEventListener("change", (e) => { $("#sh-hint").textContent = HINT[e.target.value]; });

  // ---------- 만들기 ----------
  let lib = null;
  const loadLib = () => (lib = lib || new Promise((res, rej) => {
    const s = el("script"); s.src = "vendor/abcjs-basic-min.js?v=1"; s.onload = res;
    s.onerror = () => { lib = null; s.remove(); rej(new Error("악보 그리는 도구를 내려받지 못했습니다. 연결을 확인하고 다시 눌러 주세요.")); };
    document.head.append(s);
  }));
  $("#sh-make").addEventListener("click", async () => {
    const kind = $("#sh-kind").value, my = (job = new AbortController()), on = () => job === my && !my.signal.aborted;
    fail(""); busy("음을 읽는 중 · Transcribing", 0.02);
    try {
      const [ns] = await Promise.all([T.hear(kind, st.buf, st.notes, (p) => { if (on()) busy("음을 읽는 중 · Transcribing", 0.02 + 0.93 * p); }, my.signal), loadLib()]);
      if (!on()) return;
      if (ns.length < 3) throw new Error("읽어 낼 만한 음을 찾지 못했습니다. 다른 방식을 골라 보세요.");
      notes = ns; opt.kind = kind;
      app.setNotes(notes);
      $("#sh-out").hidden = false;
      $("#sh-save").hidden = st.released; $("#sh-rel").hidden = !st.released;
      $("#sh-warn").textContent = opt.known ? (kind === "mix" ? "" : "마디가 밀려 보이면 첫 박 자리를 고치거나, 같은 곡의 완성 음원에서 박자를 가져오세요. 스템만으로는 첫 박을 잘못 읽기 쉽습니다.") : "이 파일에서는 박을 찾지 못해 빠르기 120으로 두었습니다. 빠르기를 고치거나 원곡 파일에서 가져와 주세요.";
      showOpt(); draw();
    } catch (e) {
      if (!on()) return;
      fail(`악보를 만들지 못했습니다. ${e.message || e}`);
    }
    if (on()) busy(null);
  });

  // ---------- 그리기 ----------
  function draw() {
    if (!notes || $("#sh-out").hidden) return;
    L = S.layout(notes, opt);
    const paper = $("#sh-paper"), w = paper.clientWidth - 30, narrow = w < 560;
    const r = S.toAbc(L, { perLine: narrow ? 2 : w < 860 ? 3 : 4 });
    map = r.map; lit = -1;
    const page = el("div"); // abcjs가 그리는 칸의 크기·overflow를 직접 정하므로 스크롤하는 칸과 나눈다
    paper.replaceChildren(page); paper.scrollTop = 0;
    const tune = window.ABCJS.renderAbc(page, r.abc, {
      add_classes: true, staffwidth: w, scale: narrow ? 0.8 : 1, paddingleft: 12, paddingright: 12, paddingtop: 8, paddingbottom: 16,
      foregroundColor: getComputedStyle(paper).color, selectionColor: getComputedStyle(paper).color,
      clickListener: (e) => { const k = find(e.startChar, e.endChar); if (k >= 0) app.seek(map[k].t); },
    })[0];
    // 글자 자리 → 그려진 음표
    els = map.map(() => null);
    for (const line of tune.lines) for (const staff of line.staff || []) for (const v of staff.voices) for (const e of v) {
      if (e.el_type !== "note" || !e.pitches || !e.abselem) continue;
      const k = find(e.startChar, e.endChar);
      if (k >= 0) els[k] = e.abselem.elemset;
    }
    $("#sh-count").textContent = `음 ${notes.length.toLocaleString()}개, ${L.bars}마디 · ${notes.length.toLocaleString()} notes, ${L.bars} bars`;
  }
  // 그려진 음표의 글자 범위 [a, b) 안에서 시작하는 음 (abcjs는 앞뒤 공백까지 범위에 넣기도 한다). map은 글자 순서
  function find(a, b) {
    let lo = 0, hi = map.length;
    while (lo < hi) { const k = (lo + hi) >> 1; if (map[k].i < a) lo = k + 1; else hi = k; }
    return lo < map.length && map[lo].i < b ? lo : -1;
  }
  // 재생 중인 음표에 색을 입힌다
  let on = [];
  function at(t, playing) {
    if (!L || !els.length) return;
    const key = playing ? Math.floor((t - L.base) / L.unit) : -1;
    if (key === lit) return;
    lit = key;
    on.forEach((n) => n.classList.remove("is-now")); on = [];
    if (!playing) return;
    map.forEach((m, k) => { if (t >= m.t && t < m.t1 && els[k]) for (const n of els[k]) if (n) { n.classList.add("is-now"); on.push(n); } });
    if (!on.length) return;
    const p = $("#sh-paper"), r = on[0].getBoundingClientRect(), q = p.getBoundingClientRect();
    if (r.top < q.top + 20 || r.bottom > q.bottom - 60) p.scrollTop += r.top - q.top - 60; // 재생 중인 줄을 따라간다(페이지는 움직이지 않음)
  }

  // ---------- 박자·조 고치기 ----------
  const num = (id, lo, hi, set) => $(id).addEventListener("change", (e) => { const v = parseFloat(e.target.value); if (v >= lo && v <= hi) { set(v); draw(); } showOpt(); });
  num("#sh-bpm", 30, 300, (v) => { opt.bpm = v; });
  num("#sh-off", 0, 60, (v) => { opt.offset = v; });
  $("#sh-half").addEventListener("click", () => { if (opt.bpm / 2 >= 30) opt.bpm /= 2; showOpt(); draw(); });
  $("#sh-twice").addEventListener("click", () => { if (opt.bpm * 2 <= 300) opt.bpm *= 2; showOpt(); draw(); });
  $("#sh-here").addEventListener("click", () => { opt.offset = Math.min(60, app.now()); showOpt(); draw(); });
  $("#sh-meter").addEventListener("change", (e) => { opt.meter = +e.target.value; draw(); });
  $("#sh-grid").addEventListener("change", (e) => { opt.grid = +e.target.value; draw(); });
  keySel.addEventListener("change", (e) => { opt.key = { tonic: parseInt(e.target.value, 10), mode: e.target.value.replace(/^\d+/, "") }; draw(); });

  // 스템에는 드럼이 없어 박을 잘못 읽기 쉽다 → 같은 곡의 완성 음원에서 빠르기·첫 박·조를 읽어 온다
  $("#sh-ref").addEventListener("click", () => $("#sh-ref-file").click());
  $("#sh-ref-file").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f || !st) return;
    const my = (job = new AbortController()), alive = () => job === my && !my.signal.aborted;
    fail(""); busy("원곡에서 박자를 읽는 중 · Reading the beat", 0.02);
    try {
      const buf = await app.decode(await f.arrayBuffer());
      if (!alive()) return;
      const A = await window.MV.analyze(buf, (p) => { if (!alive()) throw new Error("stale"); busy("원곡에서 박자를 읽는 중 · Reading the beat", p); });
      if (!alive()) return;
      const u = F.music(A);
      takeMusic(u);
      const diff = Math.abs(buf.duration - st.buf.duration);
      $("#sh-warn").textContent = !u.tempo ? "그 파일에서도 또렷한 박을 찾지 못했습니다. 조만 가져왔습니다."
        : diff > 2 ? `두 파일의 길이가 ${diff.toFixed(0)}초 다릅니다. 같은 자리에서 시작하는 파일인지 확인해 주세요.` : `“${f.name}”에서 빠르기와 첫 박, 조를 가져왔습니다.`;
      showOpt(); draw();
    } catch (err) { if (alive()) fail("그 파일에서 박자를 읽지 못했습니다. WAV나 MP3 파일인지 확인해 주세요."); }
    if (alive()) busy(null);
  });

  // ---------- 듣기·저장 ----------
  document.querySelectorAll('input[name="sh-mix"]').forEach((r) => r.addEventListener("change", () => { app.setMix(r.value); }));
  function save(data, type, tail) {
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([data], { type }));
    a.download = st.name.replace(/[\\/:*?"<>|]/g, "_") + tail;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  $("#sh-midi").addEventListener("click", () => { if (notes && !st.released) save(S.toMidi(notes, { ...opt, name: st.name }), "audio/midi", ".mid"); });
  $("#sh-xml").addEventListener("click", () => { if (L && !st.released) save(S.toXml(L, st.name), "application/vnd.recordare.musicxml+xml", ".musicxml"); });

  window.SCANSHEET = { reset, open, at, redraw: draw, get state() { return { notes, L, opt, map, els }; } };
})();
