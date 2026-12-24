/* Rebroni Mastering — '울림' 탭: 줄일 자리를 고르고, 그 구간만 되풀이해 비교해 듣는다 (window.RINGPANEL)
 * 처리는 ring.js(RRING). 켠 항목(on)만 마스터에 들어가며, 스캐너가 넘긴 후보도 꺼진 채로 시작한다.
 */
window.RINGPANEL = (host) => {
  "use strict";
  // host: { buffer(), ctx(), position(), stopMain(), changed() }
  const R = window.RRING, $ = (s) => document.querySelector(s);
  const LOOP_MAX = 10, PAD = 1; // 비교해 듣는 길이(초)와 앞뒤 여유
  let items = [], sel = null, view = null, uid = 0;

  const clock = (s) => { const d = Math.round(s * 10); return Math.floor(d / 600) + ":" + String(Math.floor(d / 10) % 60).padStart(2, "0") + "." + (d % 10); };
  const hz = (f) => (f / 1000).toFixed(2) + " kHz";
  const label = (o) => `${clock(o.t0)}–${clock(o.t1)} · ${hz(o.f)}`;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const chans = () => { const b = host.buffer(); return [b.getChannelData(0), b.getChannelData(1)]; };
  const fMax = () => Math.min(R.F_MAX, host.buffer().sampleRate / 2 - 500);

  // ---------- 비교 재생: 원본·줄임·깎인 소리를 함께 틀고 하나만 들리게 한다 ----------
  let nodes = null, which = "tamed", timer = 0;
  function build(o) {
    const buf = host.buffer(), fs = buf.sampleRate, end = Math.min(o.t1, o.t0 + LOOP_MAX);
    const a = Math.max(0, Math.floor((o.t0 - PAD) * fs)), b = Math.min(buf.length, Math.ceil((end + PAD) * fs));
    const src = chans().map((c) => c.slice(a, b)), rm = R.removed(src, fs, { t0: o.t0 - a / fs, t1: end - a / fs, f: o.f, cut: o.cut });
    const cut = src.map((c) => new Float32Array(c.length)), out = src.map((c) => c.slice());
    let e = 0, q = 0, pk = 0;
    rm.d.forEach((d, c) => { for (let i = 0; i < d.length; i++) { const j = rm.a + i; cut[c][j] = d[i]; out[c][j] -= d[i]; e += d[i] * d[i]; q += src[c][j] ** 2; pk = Math.max(pk, Math.abs(d[i])); } });
    const g = e > 0 ? Math.min(16, 0.5 / pk, 0.5 * Math.sqrt(q / e)) : 0; // 깎인 소리는 작아서 키워 들려준다(최대 24dB)
    cut.forEach((c) => { for (let i = 0; i < c.length; i++) c[i] *= Math.max(1, g); });
    return { fs, set: { src, tamed: out, cut } };
  }
  function play(at = 0) {
    halt();
    if (!sel) return;
    host.stopMain();
    const ctx = host.ctx(), { fs, set } = build(sel), t = ctx.currentTime + 0.05, len = set.src[0].length / fs;
    if (ctx.state === "suspended") ctx.resume();
    nodes = { t: t - (at % len), len, list: Object.entries(set).map(([k, chs]) => {
      const b = ctx.createBuffer(2, chs[0].length, fs), s = ctx.createBufferSource(), g = ctx.createGain();
      chs.forEach((c, i) => b.copyToChannel(c, i));
      s.buffer = b; s.loop = true; g.gain.value = k === which ? 1 : 0;
      s.connect(g).connect(ctx.destination); s.start(t, at % len);
      return { k, s, g };
    }) };
    sync();
  }
  function halt() {
    clearTimeout(timer);
    if (nodes) nodes.list.forEach((n) => { try { n.s.stop(); } catch (e) { /* 이미 정지 */ } n.s.disconnect(); n.g.disconnect(); });
    nodes = null;
    sync();
  }
  const phase = () => (nodes ? Math.max(0, host.ctx().currentTime - nodes.t) : 0);
  function choose(k) {
    which = k;
    if (nodes) { const t = host.ctx().currentTime; nodes.list.forEach((n) => { n.g.gain.cancelScheduledValues(t); n.g.gain.setTargetAtTime(n.k === k ? 1 : 0, t, 0.008); }); }
    sync();
  }

  // ---------- 항목 ----------
  function edited(respan) {
    if (respan) measure();
    render();
    if (nodes) { clearTimeout(timer); timer = setTimeout(() => play(phase()), 200); } // 듣는 중이면 바뀐 값으로 이어 듣는다
    if (sel && sel.on) host.changed();
  }
  function measure() {
    view = sel ? R.look(chans(), host.buffer().sampleRate, sel.t0, Math.min(sel.t1, sel.t0 + LOOP_MAX)) : null;
  }
  function select(o) { if (o !== sel) halt(); sel = o; measure(); render(); }
  function add() {
    const dur = host.buffer().duration, t0 = clamp(host.position(), 0, Math.max(0, dur - 0.5)), o = { id: ++uid, t0, t1: Math.min(dur, t0 + 3), f: 8000, cut: 12, on: false };
    items.push(o);
    select(o);
    if (view.peaks[0]) { o.f = Math.min(fMax(), view.peaks[0].f); render(); }
  }
  function remove(o) {
    items = items.filter((x) => x !== o);
    if (sel === o) select(items[0] || null); else render();
    if (o.on) host.changed();
  }

  // ---------- 그림: 고른 구간의 고음. 눌러서 주파수를 고른다 ----------
  const LOW = 2000;
  const xOf = (f, w) => ((f - LOW) / (fMax() - LOW)) * w;
  function draw() {
    const cv = $("#ring-canvas"), w = cv.clientWidth, h = 150;
    if (!view || !w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), c = cv.getContext("2d");
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = "11px 'Noto Sans KR', sans-serif";
    const col = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const px = new Float32Array(Math.ceil(w)).fill(-Infinity);
    for (let k = Math.ceil(LOW / view.bin); k < view.db.length; k++) { const x = Math.floor(xOf(k * view.bin, w)); if (x >= 0 && x < px.length && view.db[k] > px[x]) px[x] = view.db[k]; }
    const seen = px.filter(isFinite), top = Math.max(...seen) + 4, bot = Math.max(Math.min(...seen), top - 70), y = (v) => 6 + ((top - v) / (top - bot)) * (h - 26);
    c.strokeStyle = "rgba(255,255,255,.08)"; c.fillStyle = "rgba(255,255,255,.6)";
    for (let f = 4000; f < fMax(); f += 2000) { const x = Math.round(xOf(f, w)) + 0.5; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h - 16); c.stroke(); c.fillText(f / 1000 + "k", x - 7, h - 4); }
    c.strokeStyle = col("--src"); c.lineWidth = 1.2; c.beginPath();
    let on = false;
    px.forEach((v, x) => { if (!isFinite(v)) return; if (on) c.lineTo(x, y(Math.max(bot, v))); else { c.moveTo(x, y(Math.max(bot, v))); on = true; } });
    c.stroke();
    const x = xOf(sel.f, w);
    c.strokeStyle = col("--accent"); c.lineWidth = 2; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h - 16); c.stroke();
  }

  // ---------- 화면 ----------
  function sync() {
    const p = $("#ring-play");
    p.textContent = nodes ? "❚❚ 멈춤" : "▶ 되풀이해 듣기";
    document.querySelectorAll("#ring-which button").forEach((b) => { b.classList.toggle("on", b.dataset.v === which); b.setAttribute("aria-pressed", b.dataset.v === which); });
  }
  function render() {
    const has = !!host.buffer(), list = $("#ring-list");
    $("#ring-add").disabled = !has;
    $("#ring-empty").hidden = items.length > 0;
    $("#ring-empty").textContent = has ? "줄일 곳이 아직 없습니다. 거슬리는 곳에 재생 위치를 두고 추가하세요." : "먼저 음원을 추가하세요.";
    $("#ring-hint").hidden = !items.some((o) => o.scan);
    list.replaceChildren(...items.map((o) => {
      const li = document.createElement("li"), chk = document.createElement("input"), name = document.createElement("button"), del = document.createElement("button");
      li.className = o === sel ? "on" : "";
      chk.type = "checkbox"; chk.checked = o.on; chk.title = "마스터에 적용"; chk.setAttribute("aria-label", `${label(o)} 마스터에 적용`);
      chk.addEventListener("change", () => { o.on = chk.checked; render(); host.changed(); });
      name.type = del.type = "button"; name.className = "ring-name"; name.textContent = label(o);
      name.setAttribute("aria-pressed", o === sel);
      name.addEventListener("click", () => select(o));
      del.className = "ring-del"; del.textContent = "✕"; del.setAttribute("aria-label", `${label(o)} 지우기`);
      del.addEventListener("click", () => remove(o));
      li.append(chk, name, del);
      return li;
    }));
    $("#ring-edit").hidden = !sel;
    if (!sel) return;
    const set = (id, v) => { const e = $(id); if (document.activeElement !== e) e.value = v; };
    set("#ring-t0", sel.t0.toFixed(1)); set("#ring-t1", sel.t1.toFixed(1)); set("#ring-f", Math.round(sel.f));
    $("#ring-cut").value = sel.cut; $("#ring-cut-out").textContent = `최대 ${sel.cut} dB`;
    $("#ring-on").checked = sel.on;
    $("#ring-peaks").replaceChildren(...view.peaks.map((p) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = hz(p.f);
      b.className = Math.abs(p.f - sel.f) < 30 ? "on" : "";
      b.setAttribute("aria-pressed", b.className === "on");
      b.addEventListener("click", () => { sel.f = Math.min(fMax(), p.f); edited(); });
      return b;
    }));
    sync();
    draw();
  }

  $("#ring-add").addEventListener("click", add);
  $("#ring-play").addEventListener("click", () => (nodes ? halt() : play()));
  document.querySelectorAll("#ring-which button").forEach((b) => b.addEventListener("click", () => choose(b.dataset.v)));
  $("#ring-on").addEventListener("change", (e) => { sel.on = e.target.checked; render(); host.changed(); });
  $("#ring-cut").addEventListener("input", (e) => { sel.cut = +e.target.value; edited(); });
  const field = (id, put, respan) => $(id).addEventListener("change", (e) => { const v = parseFloat(e.target.value); if (isFinite(v)) put(v); e.target.blur(); edited(respan); });
  field("#ring-t0", (v) => { const len = sel.t1 - sel.t0, dur = host.buffer().duration; sel.t0 = clamp(v, 0, dur - 0.2); if (sel.t1 < sel.t0 + 0.2) sel.t1 = Math.min(dur, sel.t0 + len); }, true);
  field("#ring-t1", (v) => { sel.t1 = clamp(v, sel.t0 + 0.2, host.buffer().duration); }, true);
  field("#ring-f", (v) => { sel.f = clamp(v, R.F_MIN, fMax()); });
  $("#ring-canvas").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect(), f = LOW + ((e.clientX - r.left) / r.width) * (fMax() - LOW), near = Math.max(60, ((fMax() - LOW) / r.width) * 6);
    // 누른 자리 가까이에서 가장 높은 봉우리에 맞춘다
    let k = Math.round(f / view.bin);
    for (let i = Math.floor((f - near) / view.bin); i <= (f + near) / view.bin; i++) if (view.db[i] > view.db[k]) k = i;
    sel.f = clamp(k * view.bin, LOW, fMax());
    edited();
  });
  window.addEventListener("resize", () => { if (sel) draw(); });

  render();
  return {
    // 새 음원: 스캐너가 찾은 후보가 있으면 꺼진 채로 넣는다
    open(found) {
      halt();
      const buf = host.buffer(), dur = buf ? buf.duration : 0;
      items = (Array.isArray(found) && buf ? found : []).filter((r) => r.t0 >= 0 && r.t0 < dur - 0.2 && r.f >= R.F_MIN && r.f <= fMax()).slice(0, 8)
        .map((r) => ({ id: ++uid, t0: r.t0, t1: Math.min(dur, Math.max(r.t0 + 0.2, +r.t1 || r.t0 + 3)), f: r.f, cut: 12, on: false, scan: true }))
        .sort((a, b) => a.t0 - b.t0);
      sel = null;
      select(items[0] || null);
      return items.length;
    },
    active: () => items.filter((o) => o.on).map(({ t0, t1, f, cut }) => ({ t0, t1, f, cut })),
    label, stop: halt, draw: () => { if (sel) draw(); },
  };
};
