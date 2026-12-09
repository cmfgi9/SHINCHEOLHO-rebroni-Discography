// Rebroni Light DAW — 화면 연결 (트랙 헤더 · 툴바 · 클립 속성 · 음원 목록 · 내보내기 · 단축키)
import { Engine, computePeaks, projectLength, dbToGain } from "./engine.js?v=1";
import { newProject, newTrack, newClip, findClip, splitClip, clampFades, uid, History, store } from "./project.js?v=1";
import { Timeline, TRACK_H, fmtTime } from "./timeline.js?v=1";
import { renderMix, guardPeak, peakOf, encodeWav, encodeMp3, download, sendToMastering } from "./export.js?v=1";

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const baseName = (n) => String(n || "음원").replace(/\.[^.]+$/, "");
const fmtDb = (v) => (v <= -60 ? "−∞" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1)) + " dB";
const fmtPan = (p) => (Math.abs(p) < 0.01 ? "C" : (p < 0 ? "L" : "R") + Math.round(Math.abs(p) * 100));
const safeName = (s) => (String(s || "").trim().replace(/[\\/:*?"<>|]+/g, "_") || "rebroni-mix");

// ---------- 상태 ----------
const app = {
  project: newProject(),
  sources: new Map(),
  sel: { clip: null, track: null },
  history: new History(),
  engine: new Engine(),
  snap: true,
};
const engine = app.engine;
const snapshot = () => JSON.stringify({ name: app.project.name, master: app.project.master, tracks: app.project.tracks });
const restore = (json) => {
  const p = JSON.parse(json);
  app.project.name = p.name; app.project.master = p.master; app.project.tracks = p.tracks;
  if (app.sel.clip && !findClip(app.project, app.sel.clip)) app.sel.clip = null;
  if (app.sel.track && !app.project.tracks.some((t) => t.id === app.sel.track)) app.sel.track = null;
};

// 편집 한 번 = 되돌리기 한 단계
function edit(fn, restart = true) {
  const before = snapshot();
  fn();
  if (snapshot() === before) return;
  app.history.push(before);
  afterChange(restart);
}
// 슬라이더·드래그처럼 이어지는 편집: 시작할 때 한 번 기억하고 끝날 때 한 단계로 쌓는다
let liveBefore = null;
const beginLive = () => { if (liveBefore == null) liveBefore = snapshot(); };
const endLive = (restart = false) => {
  if (liveBefore == null) return;
  if (snapshot() !== liveBefore) { app.history.push(liveBefore); afterChange(restart); }
  liveBefore = null;
};
app.commitStart = beginLive;
app.commitEnd = (moved) => endLive(moved);
app.changed = () => renderInspector();

function afterChange(restart) {
  scheduleSave();
  renderHeads();
  tl.draw();
  renderInspector();
  renderSources();
  renderState();
  if (restart && engine.playing) engine.play(app.project, app.sources, engine.position);
}

app.select = (clipId, trackId) => {
  app.sel.clip = clipId;
  if (trackId !== undefined) app.sel.track = trackId;
  renderHeads();
  renderInspector();
  renderState();
  tl.draw();
};

app.seek = (t) => {
  t = Math.max(0, t);
  if (engine.playing) engine.play(app.project, app.sources, t);
  else engine.seek(t);
  updateClock();
  tl.drawPlayhead();
};

const tl = new Timeline(app, {
  ruler: $("#ruler"), lanes: $("#lanes"), wrap: $("#lanes-wrap"), rulerWrap: $("#ruler-wrap"),
  ph: $("#ph"), phRuler: $("#ph-ruler"), hscroll: $("#hscroll"),
});

// ---------- 저장 (이 기기 IndexedDB) ----------
let saveT = 0;
function scheduleSave() {
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 500);
}
async function saveNow() {
  clearTimeout(saveT);
  try {
    await store.saveProject(snapshot());
    const d = new Date();
    setBadge(`자동 저장됨 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, "ok");
  } catch (e) {
    setBadge("저장 실패 — 브라우저 저장 공간 확인", "warn");
  }
}
function setBadge(text, cls) {
  const b = $("#save-badge");
  b.textContent = text;
  b.className = "badge " + (cls || "");
}

// ---------- 음원 불러오기 ----------
function setBusy(msg, p) {
  const el = $("#busy");
  if (msg == null) { el.hidden = true; return; }
  el.hidden = false;
  $("#busy-msg").textContent = msg;
  $("#busy-bar").style.width = Math.round((p || 0) * 100) + "%";
}

async function decodeSource(id, name, blob) {
  const buffer = await engine.decode(await blob.arrayBuffer());
  const src = { id, name, blob, buffer, peaks: computePeaks(buffer) };
  app.sources.set(id, src);
  return src;
}

// blobs: [{ blob, name }] → 음원 목록에 넣고 트랙에 배치
// place: { trackIndex, time } (끌어다 놓은 위치) — 없으면 파일마다 새 트랙, 0초
async function importBlobs(items, place) {
  const added = [];
  for (let i = 0; i < items.length; i++) {
    const { blob, name } = items[i];
    setBusy(`음원 읽는 중… ${name}`, i / items.length);
    try {
      const src = await decodeSource(uid("s"), baseName(name), blob);
      added.push(src);
      store.saveSource(src).catch(() => setBadge("음원 저장 실패 — 저장 공간 부족?", "warn"));
    } catch (e) {
      alert(`"${name}" 파일을 읽지 못했습니다. 지원하는 형식(WAV·MP3·FLAC·M4A·OGG)인지 확인해 주세요.`);
    }
  }
  setBusy(null);
  if (!added.length) return;
  const first = !app.project.tracks.some((t) => t.clips.length);
  edit(() => {
    added.forEach((src, i) => {
      const target = place && i === 0 ? app.project.tracks[place.trackIndex] : null;
      if (target) {
        target.clips.push(newClip(src, place.time));
      } else {
        const t = newTrack(app.project, src.name);
        t.clips.push(newClip(src, place ? place.time : 0));
        app.project.tracks.push(t);
      }
    });
    if (app.project.name === "새 프로젝트") app.project.name = added[0].name;
  });
  syncExportName();
  if (first) tl.fit();
}

// 음원 목록의 원본을 선택한 트랙의 재생 위치에 (선택한 트랙이 없으면 새 트랙 0초에)
function placeSource(src) {
  edit(() => {
    let t = app.project.tracks.find((x) => x.id === app.sel.track);
    let at = engine.position;
    if (!t) { t = newTrack(app.project, src.name); app.project.tracks.push(t); at = 0; }
    const c = newClip(src, at);
    t.clips.push(c);
    app.sel.clip = c.id; app.sel.track = t.id;
  });
}

$("#file-input").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  importBlobs(files.map((f) => ({ blob: f, name: f.name })));
});

const lanesWrap = $("#lanes-wrap");
lanesWrap.addEventListener("dragover", (e) => { e.preventDefault(); lanesWrap.classList.add("dragover"); });
lanesWrap.addEventListener("dragleave", () => lanesWrap.classList.remove("dragover"));
lanesWrap.addEventListener("drop", (e) => {
  e.preventDefault();
  lanesWrap.classList.remove("dragover");
  const files = Array.from(e.dataTransfer.files || []).filter((f) => /^audio\/|\.(wav|flac|aiff?|mp3|m4a|aac|ogg|opus)$/i.test(f.type || f.name) || /\.(wav|flac|aiff?|mp3|m4a|aac|ogg|opus)$/i.test(f.name));
  if (!files.length) return;
  const r = $("#lanes").getBoundingClientRect();
  const ti = Math.floor((e.clientY - r.top) / TRACK_H);
  const place = { trackIndex: ti, time: Math.max(0, tl.x2t(e.clientX - r.left)) };
  if (!app.project.tracks[ti]) place.trackIndex = -1;
  importBlobs(files.map((f) => ({ blob: f, name: f.name })), app.project.tracks.length ? place : null);
});

// 사이트 앨범 음원 (Firestore → albums.json 폴백). 펼칠 때 한 번만 읽는다.
let siteLoaded = false;
$(".site-src").addEventListener("toggle", async (e) => {
  if (!e.target.open || siteLoaded) return;
  siteLoaded = true;
  const sel = $("#site-select");
  try {
    const { loadAlbums } = await import("../data-service.js");
    const albums = await loadAlbums();
    sel.innerHTML = '<option value="">곡을 고르세요</option>';
    albums.forEach((a) => {
      const tracks = (a.tracks || []).filter((t) => t.audioUrl);
      if (!tracks.length) return;
      const og = document.createElement("optgroup");
      og.label = a.title || a.id;
      tracks.forEach((t) => {
        const o = document.createElement("option");
        o.value = t.audioUrl;
        o.textContent = (t.no ? t.no + ". " : "") + t.title + (t.unlisted ? " (비공개)" : "");
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    if (sel.options.length <= 1) sel.innerHTML = '<option value="">음원이 등록된 곡이 없습니다</option>';
  } catch (err) {
    sel.innerHTML = '<option value="">목록을 불러오지 못했습니다</option>';
  }
});
$("#site-select").addEventListener("change", (e) => { $("#site-add").disabled = !e.target.value; });
$("#site-add").addEventListener("click", async () => {
  const sel = $("#site-select");
  const url = sel.value, name = sel.selectedOptions[0].textContent.replace(/^\d+\.\s*/, "").replace(/ \(비공개\)$/, "");
  if (!url) return;
  setBusy(`내려받는 중… ${name}`, 0.05);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const blob = await res.blob();
    await importBlobs([{ blob, name }]);
  } catch (err) {
    setBusy(null);
    alert("음원을 내려받지 못했습니다: " + (err.message || err));
  }
});

// ---------- 트랙 헤더 ----------
function renderHeads() {
  const box = $("#heads");
  const { tracks } = app.project;
  box.innerHTML = "";
  tracks.forEach((t) => {
    const el = document.createElement("div");
    el.className = "th" + (t.id === app.sel.track ? " sel" : "");
    el.style.setProperty("--c", t.color);
    el.innerHTML = `
      <div class="top">
        <input class="name" value="" aria-label="트랙 이름" maxlength="40">
        <button class="ms mute${t.mute ? " on" : ""}" title="뮤트" aria-pressed="${t.mute}">M</button>
        <button class="ms solo${t.solo ? " on" : ""}" title="솔로" aria-pressed="${t.solo}">S</button>
        <button class="x" title="트랙 삭제" aria-label="트랙 삭제">✕</button>
      </div>
      <label class="knob">음량<input type="range" class="vol" min="-60" max="6" step="0.5"><output></output></label>
      <label class="knob">팬<input type="range" class="pan" min="-1" max="1" step="0.02"><output></output></label>`;
    const name = el.querySelector(".name"), vol = el.querySelector(".vol"), pan = el.querySelector(".pan");
    const [vOut, pOut] = el.querySelectorAll("output");
    name.value = t.name;
    vol.value = t.vol; vOut.textContent = fmtDb(t.vol);
    pan.value = t.pan; pOut.textContent = fmtPan(t.pan);

    el.addEventListener("pointerdown", () => {
      if (app.sel.track !== t.id) { app.sel.track = t.id; $$(".th").forEach((x) => x.classList.toggle("sel", x === el)); renderState(); }
    });
    name.addEventListener("change", () => edit(() => { t.name = name.value.trim() || t.name; }, false));
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
    el.querySelector(".mute").addEventListener("click", () => { edit(() => { t.mute = !t.mute; }, false); engine.updateLive(app.project); });
    el.querySelector(".solo").addEventListener("click", () => { edit(() => { t.solo = !t.solo; }, false); engine.updateLive(app.project); });
    el.querySelector(".x").addEventListener("click", () => {
      if (t.clips.length && !confirm(`"${t.name}" 트랙과 클립 ${t.clips.length}개를 지울까요? (되돌리기 가능)`)) return;
      edit(() => { app.project.tracks.splice(app.project.tracks.indexOf(t), 1); });
    });
    const live = (input, out, key, fmt) => {
      input.addEventListener("pointerdown", beginLive);
      input.addEventListener("keydown", beginLive);
      input.addEventListener("input", () => {
        beginLive();
        t[key] = +input.value;
        out.textContent = fmt(t[key]);
        engine.updateLive(app.project);
      });
      input.addEventListener("change", () => endLive(false));
      input.addEventListener("dblclick", () => { beginLive(); t[key] = 0; input.value = 0; out.textContent = fmt(0); engine.updateLive(app.project); endLive(false); });
    };
    live(vol, vOut, "vol", fmtDb);
    live(pan, pOut, "pan", fmtPan);
    box.appendChild(el);
  });
  $("#track-count").textContent = `트랙 ${tracks.length}개`;
  $("#empty").hidden = tracks.length > 0;
}

$("#btn-add-track").addEventListener("click", () => edit(() => {
  const t = newTrack(app.project);
  app.project.tracks.push(t);
  app.sel.track = t.id;
}, false));

// ---------- 클립 편집 ----------
function splitAtPlayhead() {
  const at = engine.position;
  edit(() => {
    const f = app.sel.clip && findClip(app.project, app.sel.clip);
    const inside = (c) => at > c.start && at < c.start + c.dur;
    if (f && inside(f.clip)) {
      const r = splitClip(f.track, f.clip, at);
      if (r) app.sel.clip = r.id;
      return;
    }
    // 선택이 없거나 재생 위치 밖이면: 재생 위치에 걸친 모든 클립
    for (const t of app.project.tracks) for (const c of t.clips.slice()) if (inside(c)) splitClip(t, c, at);
  });
}
function duplicateClip() {
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  if (!f) return;
  edit(() => {
    const copy = { ...f.clip, id: uid("c"), start: f.clip.start + f.clip.dur };
    f.track.clips.push(copy);
    app.sel.clip = copy.id;
  });
}
function deleteClip() {
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  if (!f) return;
  edit(() => { f.track.clips.splice(f.track.clips.indexOf(f.clip), 1); app.sel.clip = null; });
}
function undo() {
  const s = app.history.undo(snapshot());
  if (s) { restore(s); afterChange(true); }
}
function redo() {
  const s = app.history.redo(snapshot());
  if (s) { restore(s); afterChange(true); }
}

$("#btn-split").addEventListener("click", splitAtPlayhead);
$("#btn-dup").addEventListener("click", duplicateClip);
$("#btn-del").addEventListener("click", deleteClip);
$("#ins-split").addEventListener("click", splitAtPlayhead);
$("#ins-dup").addEventListener("click", duplicateClip);
$("#ins-del").addEventListener("click", deleteClip);
$("#btn-undo").addEventListener("click", undo);
$("#btn-redo").addEventListener("click", redo);
$("#btn-snap").addEventListener("click", () => { app.snap = !app.snap; renderState(); });
$("#btn-zin").addEventListener("click", () => tl.setZoom(tl.pps * 1.5));
$("#btn-zout").addEventListener("click", () => tl.setZoom(tl.pps / 1.5));
$("#btn-fit").addEventListener("click", () => tl.fit());

// ---------- 선택한 클립 (속성) ----------
function renderInspector() {
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  $("#ins-empty").hidden = !!f;
  $("#ins-body").hidden = !f;
  $("#ins-track").textContent = f ? f.track.name : "";
  if (!f) return;
  const c = f.clip, src = app.sources.get(c.src);
  if (document.activeElement !== $("#ins-name")) $("#ins-name").value = c.name;
  $("#ins-info").textContent = `위치 ${fmtTime(c.start)} · 길이 ${fmtTime(c.dur)} · 원본 ${fmtTime(c.offset)}부터` +
    (src ? ` (원본 전체 ${fmtTime(src.buffer.duration, false)})` : " — 원본 음원 없음");
  const maxF = Math.max(0.05, Math.min(30, c.dur));
  [["#ins-fi", "fadeIn"], ["#ins-fo", "fadeOut"]].forEach(([id, k]) => { $(id).max = maxF; $(id).value = c[k]; });
  $("#ins-gain").value = c.gain;
  $("#ins-gain-out").textContent = fmtDb(c.gain);
  $("#ins-fi-out").textContent = c.fadeIn.toFixed(2) + " 초";
  $("#ins-fo-out").textContent = c.fadeOut.toFixed(2) + " 초";
}

function clipSlider(id, apply) {
  const el = $(id);
  el.addEventListener("pointerdown", beginLive);
  el.addEventListener("keydown", beginLive);
  el.addEventListener("input", () => {
    const f = app.sel.clip && findClip(app.project, app.sel.clip);
    if (!f) return;
    beginLive();
    apply(f.clip, +el.value);
    clampFades(f.clip);
    renderInspector();
    tl.draw();
  });
  el.addEventListener("change", () => endLive(true));
}
clipSlider("#ins-gain", (c, v) => { c.gain = v; });
clipSlider("#ins-fi", (c, v) => { c.fadeIn = Math.min(v, c.dur - c.fadeOut); });
clipSlider("#ins-fo", (c, v) => { c.fadeOut = Math.min(v, c.dur - c.fadeIn); });
$("#ins-gain").addEventListener("dblclick", () => { const f = findClip(app.project, app.sel.clip); if (f) edit(() => { f.clip.gain = 0; }); });
$("#ins-name").addEventListener("change", (e) => {
  const f = findClip(app.project, app.sel.clip);
  if (f) edit(() => { f.clip.name = e.target.value.trim() || f.clip.name; }, false);
});
$("#ins-reset").addEventListener("click", () => {
  const f = findClip(app.project, app.sel.clip);
  if (f) edit(() => { f.clip.gain = 0; f.clip.fadeIn = 0; f.clip.fadeOut = 0; });
});

// ---------- 음원 목록 ----------
function usedSources() {
  const s = new Set();
  app.project.tracks.forEach((t) => t.clips.forEach((c) => s.add(c.src)));
  return s;
}
function renderSources() {
  const list = $("#src-list");
  const used = usedSources();
  list.innerHTML = "";
  app.sources.forEach((src) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="nm"></span><span class="meta"></span>
      <button class="btn small" title="선택한 트랙의 재생 위치에 놓기 (선택한 트랙이 없으면 새 트랙)">＋ 배치</button>
      <button class="btn small ghost" title="목록에서 지우기 (타임라인에서 쓰지 않을 때만)">✕</button>`;
    li.querySelector(".nm").textContent = src.name;
    li.querySelector(".nm").title = src.name;
    li.querySelector(".meta").textContent = fmtTime(src.buffer.duration, false) + " · " + (src.buffer.sampleRate / 1000).toFixed(1) + "k";
    const [add, del] = li.querySelectorAll("button");
    add.addEventListener("click", () => placeSource(src));
    del.disabled = used.has(src.id);
    del.addEventListener("click", () => {
      if (!confirm(`"${src.name}"을(를) 음원 목록에서 지울까요?\n되돌리기 기록도 함께 지워집니다.`)) return;
      app.sources.delete(src.id);
      store.deleteSource(src.id).catch(() => {});
      app.history.clear();
      renderSources();
      renderState();
    });
    list.appendChild(li);
  });
  $("#src-empty").hidden = app.sources.size > 0;
}

// ---------- 재생 ----------
async function togglePlay() {
  if (engine.playing) { engine.stop(); renderState(); return; }
  const len = projectLength(app.project);
  if (!len) return;
  let from = engine.position;
  if (from >= len) from = 0;
  await engine.play(app.project, app.sources, from);
  renderState();
  loop();
}
$("#btn-play").addEventListener("click", togglePlay);
$("#btn-stop").addEventListener("click", () => { engine.stop(); engine.seek(0); tl.follow(0); updateClock(); tl.drawPlayhead(); renderState(); });
$("#btn-home").addEventListener("click", () => { app.seek(0); tl.follow(0); });

function updateClock() {
  $("#time-now").textContent = fmtTime(engine.position);
  $("#time-len").textContent = fmtTime(projectLength(app.project));
}

let rafOn = false, meterHold = [0, 0];
function loop() {
  if (rafOn) return;
  rafOn = true;
  const tick = () => {
    const len = projectLength(app.project);
    if (engine.playing && engine.position >= len + 0.05) { engine.stop(); engine.seek(len); renderState(); }
    if (engine.playing) tl.follow(engine.position);
    updateClock();
    tl.drawPlayhead();
    const m = engine.playing ? engine.readMeters() : [0, 0];
    ["#meter-l", "#meter-r"].forEach((id, i) => {
      meterHold[i] = Math.max(m[i], meterHold[i] * 0.88);
      const db = meterHold[i] > 0 ? 20 * Math.log10(meterHold[i]) : -60;
      $(id).style.setProperty("--w", Math.max(0, Math.min(100, ((db + 48) / 48) * 100)) + "%");
      if (m[i] >= 1) $("#clip-led").classList.add("on");
    });
    if (engine.playing || meterHold[0] > 0.001 || meterHold[1] > 0.001) requestAnimationFrame(tick);
    else rafOn = false;
  };
  requestAnimationFrame(tick);
}
$("#clip-led").addEventListener("click", (e) => e.currentTarget.classList.remove("on"));

// 마스터 볼륨
const mv = $("#master-vol");
mv.addEventListener("pointerdown", beginLive);
mv.addEventListener("keydown", beginLive);
mv.addEventListener("input", () => {
  beginLive();
  app.project.master.vol = +mv.value;
  $("#master-out").textContent = fmtDb(app.project.master.vol);
  engine.updateLive(app.project);
});
mv.addEventListener("change", () => endLive(false));
mv.addEventListener("dblclick", () => { beginLive(); app.project.master.vol = 0; endLive(false); renderState(); engine.updateLive(app.project); });

// ---------- 내보내기 ----------
let expFormat = "wav24";
$$("#exp-format button").forEach((b) => b.addEventListener("click", () => {
  expFormat = b.dataset.v;
  $$("#exp-format button").forEach((x) => x.classList.toggle("on", x === b));
  $("#exp-kbps-wrap").hidden = expFormat !== "mp3";
}));
function syncExportName() { $("#exp-name").value = app.project.name; }
$("#exp-name").addEventListener("change", (e) => { app.project.name = e.target.value.trim() || "rebroni-mix"; scheduleSave(); });

async function doExport(toMastering) {
  if (engine.playing) { engine.stop(); renderState(); }
  const msg = $("#exp-msg"), prog = $("#exp-prog"), bar = prog.querySelector("i");
  const btns = [$("#exp-btn"), $("#exp-master")];
  btns.forEach((b) => (b.disabled = true));
  msg.className = "muted small";
  prog.hidden = false;
  const step = (text, p) => { msg.textContent = text; bar.style.width = Math.round(p * 100) + "%"; };
  try {
    const sr = +$("#exp-sr").value;
    step("트랙 병합 중…", 0);
    const buf = await renderMix(app.project, app.sources, sr, (p) => step("트랙 병합 중…", p * 0.6));
    let note;
    if ($("#exp-guard").checked) {
      const g = guardPeak(buf, -1);
      note = `피크 ${fmtDb(20 * Math.log10(g.peak || 1e-9))}` + (g.scaled ? " → −1.0 dB로 낮춤" : "");
    } else {
      const pk = peakOf(buf);
      note = `피크 ${fmtDb(20 * Math.log10(pk || 1e-9))}` + (pk > 1 ? " — 클리핑 발생" : "");
    }
    const name = safeName(app.project.name);
    if (toMastering) {
      step("Mastering으로 넘기는 중…", 0.9);
      await saveNow();
      await sendToMastering(encodeWav(buf, 24), name + ".wav");
      return;
    }
    let blob, ext;
    if (expFormat === "mp3") {
      blob = await encodeMp3(buf, +$("#exp-kbps").value, (p) => step("MP3 인코딩 중…", 0.6 + p * 0.4));
      ext = ".mp3";
    } else {
      step("WAV 만드는 중…", 0.8);
      blob = encodeWav(buf, expFormat === "wav16" ? 16 : 24);
      ext = ".wav";
    }
    download(blob, name + ext);
    step(`완료 — ${name}${ext} · ${fmtTime(buf.duration, false)} · ${(blob.size / 1048576).toFixed(1)} MB · ${note}`, 1);
    msg.className = "muted small ok";
  } catch (e) {
    msg.textContent = "내보내기 실패: " + (e.message || e);
    msg.className = "muted small warn";
  } finally {
    btns.forEach((b) => (b.disabled = false));
    renderState();
    setTimeout(() => { prog.hidden = true; }, 1500);
  }
}
$("#exp-btn").addEventListener("click", () => doExport(false));
$("#exp-master").addEventListener("click", () => doExport(true));

// ---------- 버튼 상태 ----------
function renderState() {
  const hasClips = app.project.tracks.some((t) => t.clips.length);
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  const play = $("#btn-play");
  play.textContent = engine.playing ? "❚❚" : "▶";
  play.classList.toggle("on", engine.playing);
  play.setAttribute("aria-label", engine.playing ? "일시정지" : "재생");
  play.disabled = !hasClips;
  $("#btn-undo").disabled = !app.history.canUndo;
  $("#btn-redo").disabled = !app.history.canRedo;
  $("#btn-dup").disabled = $("#btn-del").disabled = !f;
  $("#btn-split").disabled = !hasClips;
  $("#btn-snap").classList.toggle("on", app.snap);
  $("#exp-btn").disabled = $("#exp-master").disabled = !hasClips;
  mv.value = app.project.master.vol;
  $("#master-out").textContent = fmtDb(app.project.master.vol);
  const len = projectLength(app.project);
  $("#exp-len").textContent = hasClips ? `전체 길이 ${fmtTime(len, false)}` : "";
  updateClock();
}

// ---------- 단축키 ----------
document.addEventListener("keydown", (e) => {
  const tg = e.target;
  if (tg.matches && tg.matches("input[type=text], input:not([type]), textarea, select")) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  if (k === " ") { e.preventDefault(); togglePlay(); }
  else if (mod && (k === "z" || k === "Z")) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && (k === "y" || k === "Y")) { e.preventDefault(); redo(); }
  else if (mod && (k === "d" || k === "D")) { e.preventDefault(); duplicateClip(); }
  else if (mod) return;
  else if (tg.matches && tg.matches("input[type=range]") && /^Arrow|^Home$|^End$/.test(k)) return;
  else if (k === "s" || k === "S") splitAtPlayhead();
  else if (k === "Delete" || k === "Backspace") { e.preventDefault(); deleteClip(); }
  else if (k === "n" || k === "N") { app.snap = !app.snap; renderState(); }
  else if (k === "+" || k === "=") tl.setZoom(tl.pps * 1.5);
  else if (k === "-" || k === "_") tl.setZoom(tl.pps / 1.5);
  else if (k === "f" || k === "F") tl.fit();
  else if (k === "Home") { app.seek(0); tl.follow(0); }
  else if (k === "Escape") app.select(null);
});

// ---------- 새 프로젝트 ----------
$("#btn-new").addEventListener("click", async () => {
  if (!confirm("지금 프로젝트와 불러온 음원을 이 기기에서 모두 지우고 새로 시작할까요?\n(내보낸 파일은 그대로 남습니다)")) return;
  engine.stop(false);
  engine.seek(0);
  await store.clear().catch(() => {});
  app.project = newProject();
  app.sources.clear();
  app.history.clear();
  app.sel = { clip: null, track: null };
  syncExportName();
  afterChange(false);
  tl.fit();
  setBadge("이 기기에 자동 저장");
});

// ---------- 시작: 이 기기에 저장된 작업 이어 하기 ----------
async function boot() {
  renderHeads(); renderSources(); renderInspector(); renderState(); syncExportName(); tl.draw();
  let json = null, saved = [];
  try { [json, saved] = await Promise.all([store.loadProject(), store.loadSources()]); } catch (e) { /* 저장소 사용 불가 */ }
  if (saved && saved.length) {
    for (let i = 0; i < saved.length; i++) {
      setBusy(`저장된 작업 불러오는 중… ${saved[i].name}`, i / saved.length);
      try { await decodeSource(saved[i].id, saved[i].name, saved[i].blob); } catch (e) { /* 손상된 음원은 건너뜀 */ }
    }
    setBusy(null);
  }
  if (json) {
    try { restore(json); } catch (e) { /* 손상된 프로젝트 */ }
  }
  syncExportName();
  renderHeads(); renderSources(); renderInspector(); renderState();
  tl.fit();
  if (json) setBadge("저장된 작업을 불러왔습니다", "ok");
}
boot();

// 디버그·자동 시험용 (localhost에서만)
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__daw = { app, tl, engine, importBlobs, splitAtPlayhead, undo, redo, dbToGain };
