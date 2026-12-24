// Rebroni Light DAW — 화면 연결 (트랙 헤더 · 툴바 · 클립 속성 · 음원 목록 · 내보내기 · 단축키)
import { Engine, computePeaks, projectLength, dbToGain } from "./engine.js?v=3";
import { newProject, newTrack, newClip, findClip, splitClip, clampFades, uid, History, store, upgrade, ORIGINS,
  barLen, barBeat, sortMarkers, sectionOf, duplicateRange, deleteRange, overlapping } from "./project.js?v=4";
import { Timeline, TRACK_H, fmtTime, markColor } from "./timeline.js?v=5";
import { renderMix, guardPeak, peakOf, encodeWav, encodeMp3, download, sendToMastering } from "./export.js?v=3";
import { Recorder, toBuffer } from "./recorder.js?v=1";
import { planStems } from "./stems.js?v=1";
import { upgradeRecord, describeChange, addLog } from "./record.js?v=1";
import { initRecordPanel } from "./record-panel.js?v=1";

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const baseName = (n) => String(n || "음원").replace(/\.[^.]+$/, "");
const fmtDb = (v) => (v <= -60 ? "−∞" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1)) + " dB";
const fmtPan = (p) => (Math.abs(p) < 0.01 ? "C" : (p < 0 ? "L" : "R") + Math.round(Math.abs(p) * 100));
const safeName = (s) => (String(s || "").trim().replace(/[\\/:*?"<>|]+/g, "_") || "rebroni-mix");

// ---------- 상태 ----------
// 제작 기록(project.record)은 되돌리기 스냅샷에 넣지 않는다 — 편집을 되돌려도 적어 둔 글과 이력은 남아야 한다
function withRecord(p) { p.record = upgradeRecord(p.record); return p; }
const app = {
  project: withRecord(newProject()),
  sources: new Map(),
  sel: { clip: null, track: null },
  history: new History(),
  engine: new Engine(),
  snap: true,
  selMarker: null,     // 고른 구간(표시 id)
  loop: null,          // 구간 반복 { id }
  armTrack: null,      // 녹음할 트랙
  rec: { active: false },
};
const engine = app.engine;
const recorder = new Recorder(engine);

// 이 기기 설정 (프로젝트와 따로 — 마이크·지연은 기기마다 다르다)
const SETTINGS_KEY = "rebroni-daw-settings";
const settings = Object.assign({ countIn: 1, metro: false, metroVol: 0.6, latencyMs: null, latencyMeasured: false, deviceId: "", monitor: false },
  (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch (e) { return {}; } })());
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* 저장 불가 */ } };
engine.metro.on = settings.metro;
engine.metro.vol = settings.metroVol;

const snapshot = () => {
  const p = app.project;
  return JSON.stringify({ name: p.name, master: p.master, tracks: p.tracks, grid: p.grid, markers: p.markers, duck: p.duck });
};
const restore = (json) => {
  const p = upgrade(JSON.parse(json));
  Object.assign(app.project, { name: p.name, master: p.master, tracks: p.tracks, grid: p.grid, markers: p.markers, duck: p.duck });
  if (app.sel.clip && !findClip(app.project, app.sel.clip)) app.sel.clip = null;
  if (app.sel.track && !app.project.tracks.some((t) => t.id === app.sel.track)) app.sel.track = null;
  if (app.selMarker && !app.project.markers.some((m) => m.id === app.selMarker)) { app.selMarker = null; app.loop = null; }
  if (app.armTrack && !app.project.tracks.some((t) => t.id === app.armTrack)) app.armTrack = null;
  engine.grid = app.project.grid;
};
const anyDuck = () => app.project.tracks.some((t) => t.duck);
// 녹음 중에는 녹음 트랙(예전 테이크)을 끈 채로 둔다
const playView = () => (app.rec.active
  ? { ...app.project, tracks: app.project.tracks.map((x) => (x.id === app.rec.trackId ? { ...x, mute: true, solo: false } : x)) }
  : app.project);
const updateLive = () => engine.updateLive(playView());

// 편집 한 번 = 되돌리기 한 단계
// label = 제작 기록에 남길 동작 이름 (없으면 전후를 비교한 내용만)
function edit(fn, restart = true, label) {
  const before = snapshot();
  fn();
  const after = snapshot();
  if (after === before) return;
  app.history.push(before);
  logChange(before, after, label);
  afterChange(restart);
}
function logChange(before, after, label) {
  const what = describeChange(before, after);
  if (what) addLog(app.project.record, label ? `${label} — ${what}` : what);
}
// 슬라이더·드래그처럼 이어지는 편집: 시작할 때 한 번 기억하고 끝날 때 한 단계로 쌓는다
let liveBefore = null;
const beginLive = () => { if (liveBefore == null) liveBefore = snapshot(); };
const endLive = (restart = false) => {
  if (liveBefore == null) return;
  const after = snapshot();
  if (after !== liveBefore) { app.history.push(liveBefore); logChange(liveBefore, after); afterChange(restart); }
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
  renderMarkers();
  renderGrid();
  renderRecPanel();
  renderState();
  recordPanel.refresh();
  // 녹음 중에는 재생을 다시 시작하지 않는다 (박자가 어긋남)
  if (restart && engine.playing && !app.rec.active) engine.play(app.project, app.sources, Math.max(0, engine.position));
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
  if (app.rec.active) return;
  t = Math.max(0, t);
  if (engine.playing) engine.play(app.project, app.sources, t);
  else engine.seek(t);
  updateClock();
  tl.drawPlayhead();
};

app.selectMarker = (id) => {
  app.selMarker = id;
  if (app.loop && app.loop.id !== id) app.loop = null;
  renderMarkers();
  tl.draw();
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
    await store.saveProject(JSON.stringify({ ...JSON.parse(snapshot()), record: app.project.record }));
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

async function decodeSource(id, name, blob, rec) {
  const buffer = await engine.decode(await blob.arrayBuffer());
  const src = { id, name, blob, rec: !!rec, buffer, peaks: computePeaks(buffer) };
  app.sources.set(id, src);
  return src;
}

// blobs: [{ blob, name, track?(새 트랙 이름), ref?(비교용) }] → 음원 목록에 넣고 트랙에 배치. title = 새 프로젝트의 이름(곡 제목)
// place: { trackIndex, time } (끌어다 놓은 위치) — 없으면 파일마다 새 트랙, 0초
async function importBlobs(items, place, title) {
  const added = [];
  for (let i = 0; i < items.length; i++) {
    const { blob, name } = items[i];
    setBusy(`음원 읽는 중… ${name}`, i / items.length);
    try {
      const src = await decodeSource(uid("s"), baseName(name), blob);
      src.trackName = items[i].track;
      src.ref = !!items[i].ref;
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
        const t = newTrack(app.project, src.trackName || src.name);
        t.ref = !!src.ref;
        t.clips.push(newClip(src, place ? place.time : 0));
        app.project.tracks.push(t);
      }
    });
    if (app.project.name === "새 프로젝트") app.project.name = title || added[0].name;
  }, true, "음원 불러오기");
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

// 고르거나 끌어다 놓은 파일. 한 곡의 스템 묶음이면 악기 이름·순서대로 모두 0초에, 완성곡은 비교용 트랙으로 (stems.js)
// stems = [Suno 스템] 버튼으로 골랐으면 true — 이름이 덜 분명해도 스템으로 다룬다
const isAudio = (f) => /^audio\//i.test(f.type) || /\.(wav|flac|aiff?|mp3|m4a|aac|ogg|opus)$/i.test(f.name);
function importFiles(files, place, stems) {
  files = files.filter((f) => isAudio(f) && !/\.midi?$/i.test(f.name)); // Suno 스템 폴더에는 .mid·.lrc도 함께 있다
  if (!files.length) return;
  const plan = planStems(files.map((f) => f.name));
  if (!plan || !(stems || plan.sure)) return importBlobs(files.map((f) => ({ blob: f, name: f.name })), place);
  return importBlobs(plan.items.map((x) => ({ blob: files[x.index], name: files[x.index].name, track: x.track, ref: x.ref })), null, plan.title);
}
$("#stem-input").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  importFiles(files, null, true);
});
$("#file-input").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  importFiles(files, null);
});

const lanesWrap = $("#lanes-wrap");
lanesWrap.addEventListener("dragover", (e) => { e.preventDefault(); lanesWrap.classList.add("dragover"); });
lanesWrap.addEventListener("dragleave", () => lanesWrap.classList.remove("dragover"));
lanesWrap.addEventListener("drop", (e) => {
  e.preventDefault();
  lanesWrap.classList.remove("dragover");
  const files = Array.from(e.dataTransfer.files || []);
  if (!files.length) return;
  const r = $("#lanes").getBoundingClientRect();
  const ti = Math.floor((e.clientY - r.top) / TRACK_H);
  const place = { trackIndex: ti, time: Math.max(0, tl.x2t(e.clientX - r.left)) };
  if (!app.project.tracks[ti]) place.trackIndex = -1;
  importFiles(files, app.project.tracks.length ? place : null);
});

// 사이트 앨범 음원 — 관리자만. 발매곡이 이 페이지에서 WAV·MP3로 저장되지 않게, 펼칠 때 관리자 로그인을 확인하고서야 목록을 읽는다
// (admin.html에서 로그인해 두었으면 그대로 이어진다). 화면에서의 안내일 뿐 음원 보호 장치는 아니다 — /media/는 공개 주소다.
let siteAdmin = false;
const gate = (msg, login) => {
  $("#site-row").hidden = true;
  $("#site-gate").hidden = false;
  $("#site-gate-msg").textContent = msg;
  $("#site-login").hidden = !login;
};
let siteAuth = null;
function openSiteAuth() {
  return (siteAuth = siteAuth || (async () => {
    const V = "https://www.gstatic.com/firebasejs/10.12.2/";
    const [{ firebaseConfig }, A, U, F] = await Promise.all([
      import("../firebase-config.js"), import(V + "firebase-app.js"), import(V + "firebase-auth.js"), import(V + "firebase-firestore.js"),
    ]);
    const fb = A.getApps().length ? A.getApps()[0] : A.initializeApp(firebaseConfig);
    const auth = U.getAuth(fb), db = F.getFirestore(fb);
    U.onAuthStateChanged(auth, async (user) => {
      siteAdmin = false;
      $("#site-select").innerHTML = "";
      $("#site-add").disabled = true;
      if (!user || user.isAnonymous) return gate("발매곡 음원은 관리자만 불러올 수 있습니다. 내 파일은 로그인 없이 쓸 수 있습니다.", true);
      gate("관리자인지 확인하는 중…", false);
      let ok = false;
      try { ok = (await F.getDoc(F.doc(db, "admins", user.uid))).exists(); }
      catch (e) { return auth.currentUser === user && gate("관리자 확인에 실패했습니다. 연결을 확인하고 페이지를 새로 고쳐 주세요.", false); }
      if (auth.currentUser !== user) return;
      if (!ok) return gate("이 계정은 관리자가 아닙니다. 다른 계정으로 로그인해 주세요.", true);
      siteAdmin = true;
      $("#site-gate").hidden = true;
      $("#site-row").hidden = false;
      loadSiteSongs();
    });
    return () => {
      const p = new U.GoogleAuthProvider();
      p.setCustomParameters({ prompt: "select_account" });
      return U.signInWithPopup(auth, p);
    };
  })().catch((e) => { siteAuth = null; throw e; }));
}
$(".site-src").addEventListener("toggle", (e) => {
  if (e.target.open) openSiteAuth().catch(() => gate("로그인 기능을 불러오지 못했습니다. 연결을 확인하고 다시 펼쳐 주세요.", false));
});
$("#site-login").addEventListener("click", async () => {
  try { await (await openSiteAuth())(); }
  catch (e) { if (!/popup-closed|cancelled-popup/.test(e.code || "")) $("#site-gate-msg").textContent = "로그인하지 못했습니다: " + (e.message || e); }
});
async function loadSiteSongs() {
  const sel = $("#site-select");
  sel.innerHTML = '<option value="">목록을 불러오는 중…</option>';
  try {
    const { loadAlbums } = await import("../data-service.js");
    const albums = await loadAlbums();
    if (!siteAdmin) return;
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
}
$("#site-select").addEventListener("change", (e) => { $("#site-add").disabled = !e.target.value; });
$("#site-add").addEventListener("click", async () => {
  const sel = $("#site-select");
  const url = sel.value, name = sel.selectedOptions[0].textContent.replace(/^\d+\.\s*/, "").replace(/ \(비공개\)$/, "");
  if (!url || !siteAdmin) return;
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
    el.className = "th" + (t.id === app.sel.track ? " sel" : "") + (t.ref ? " ref" : "");
    el.style.setProperty("--c", t.color);
    el.innerHTML = `
      <div class="top">
        <input class="name" value="" aria-label="트랙 이름" maxlength="40">
        <button class="x" title="트랙 삭제" aria-label="트랙 삭제">✕</button>
      </div>
      <div class="top">
        <button class="ms mute${t.mute ? " on" : ""}" title="뮤트" aria-pressed="${t.mute}">M</button>
        <button class="ms solo${t.solo ? " on" : ""}" title="${t.ref ? "이 트랙만 듣기 — 다시 누르면 스템으로 돌아갑니다" : "솔로"}" aria-pressed="${t.solo}">${t.ref ? "비교 듣기" : "S"}</button>
        <button class="ms unref" title="비교용 트랙은 [비교 듣기]를 누를 때만 들리고 내보내기에 들어가지 않습니다. 누르면 보통 트랙으로 바꿉니다">보통 트랙으로</button>
        <button class="ms arm${app.armTrack === t.id ? " on" : ""}" title="녹음할 트랙으로 고르기" aria-pressed="${app.armTrack === t.id}">●</button>
        <button class="ms duck${t.duck ? " on" : ""}" title="덕킹 기준: 이 트랙(내레이션 등)이 나오는 동안 다른 트랙을 낮춤" aria-pressed="${t.duck}">⇩</button>
        <select class="origin o-${t.origin}" aria-label="이 트랙의 출처 (제작 기록용)" title="출처 — 제작 기록에서 사람 기여를 나눌 때 씁니다">
          ${Object.entries(ORIGINS).map(([k, v]) => `<option value="${k}"${k === t.origin ? " selected" : ""}>${v}</option>`).join("")}
        </select>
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
    // 덕킹 기준 트랙이 있으면 뮤트·솔로가 덕킹 구간을 바꾸므로 다시 시작한다
    el.querySelector(".mute").addEventListener("click", () => { const r = anyDuck(); edit(() => { t.mute = !t.mute; }, r); updateLive(); });
    el.querySelector(".solo").addEventListener("click", () => { const r = anyDuck(); edit(() => { t.solo = !t.solo; }, r); updateLive(); });
    el.querySelector(".unref").addEventListener("click", () => edit(() => { t.ref = false; t.solo = false; }, true));
    el.querySelector(".arm").addEventListener("click", () => {
      if (app.rec.active) return;
      app.armTrack = app.armTrack === t.id ? null : t.id;
      renderHeads(); renderState();
    });
    el.querySelector(".duck").addEventListener("click", () => edit(() => { t.duck = !t.duck; }, true));
    const og = el.querySelector(".origin");
    og.addEventListener("change", () => edit(() => { t.origin = og.value; }, false));
    el.querySelector(".x").addEventListener("click", () => {
      if (app.rec.active && app.rec.trackId === t.id) return;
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
        updateLive();
      });
      input.addEventListener("change", () => endLive(false));
      input.addEventListener("dblclick", () => { beginLive(); t[key] = 0; input.value = 0; out.textContent = fmt(0); updateLive(); endLive(false); });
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
  }, true, "자르기");
}
function duplicateClip() {
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  if (!f) return;
  edit(() => {
    const copy = { ...f.clip, id: uid("c"), start: f.clip.start + f.clip.dur };
    f.track.clips.push(copy);
    app.sel.clip = copy.id;
  }, true, "복제");
}
function deleteClip() {
  const f = app.sel.clip && findClip(app.project, app.sel.clip);
  if (!f) return;
  edit(() => { f.track.clips.splice(f.track.clips.indexOf(f.clip), 1); app.sel.clip = null; });
}
function undo() {
  const now = snapshot(), s = app.history.undo(now);
  if (s) { restore(s); logChange(now, s, "되돌리기"); afterChange(true); }
}
function redo() {
  const now = snapshot(), s = app.history.redo(now);
  if (s) { restore(s); logChange(now, s, "다시 하기"); afterChange(true); }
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
  $("#ins-mute").textContent = c.mute ? "다시 켜기" : "쉬게 하기";
  // 테이크: 같은 트랙에서 이 클립과 겹치는 클립들 중 하나만 켠다
  const box = $("#ins-takes");
  const others = overlapping(f.track, c);
  box.hidden = !others.length;
  if (others.length) {
    const all = [c, ...others].sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
    box.innerHTML = '<span class="muted small">같은 자리 테이크 — 켠 것만 들립니다</span>';
    all.forEach((x) => {
      const b = document.createElement("button");
      b.className = "btn small take" + (x.mute ? "" : " on") + (x === c ? " cur" : "");
      b.textContent = (x.mute ? "" : "✓ ") + x.name;
      b.title = x.mute ? "이 테이크를 켜고 겹치는 다른 테이크는 쉬게 합니다" : "지금 들리는 테이크";
      b.addEventListener("click", () => edit(() => {
        x.mute = false;
        overlapping(f.track, x).forEach((o) => { o.mute = true; });
        app.sel.clip = x.id;
      }));
      box.appendChild(b);
    });
  }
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
$("#ins-mute").addEventListener("click", () => {
  const f = findClip(app.project, app.sel.clip);
  if (f) edit(() => { f.clip.mute = !f.clip.mute; });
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
      addLog(app.project.record, `음원 목록에서 지움: ${src.name}`);
      scheduleSave();
      recordPanel.refresh();
      app.history.clear();
      renderSources();
      renderState();
    });
    list.appendChild(li);
  });
  $("#src-empty").hidden = app.sources.size > 0;
}

// ---------- 재생 ----------
function loopRange() {
  return app.loop ? sectionOf(app.project, app.loop.id, projectLength(app.project)) : null;
}
async function togglePlay() {
  if (app.rec.active) return stopRecording();
  if (engine.playing) { engine.stop(); renderState(); return; }
  const len = projectLength(app.project);
  if (!len) return;
  let from = engine.position;
  if (from >= len) from = 0;
  const lr = loopRange();
  if (lr && (from < lr.a || from >= lr.b)) from = lr.a;
  await engine.play(app.project, app.sources, from);
  renderState();
  loop();
}
$("#btn-play").addEventListener("click", togglePlay);
$("#btn-stop").addEventListener("click", async () => {
  if (app.rec.active) await stopRecording();
  engine.stop(); engine.seek(0); tl.follow(0); updateClock(); tl.drawPlayhead(); renderState();
});
$("#btn-home").addEventListener("click", () => { app.seek(0); tl.follow(0); });

function updateClock() {
  const pos = engine.position;
  $("#time-now").textContent = engine.counting ? "카운트인" : fmtTime(pos);
  $("#time-len").textContent = fmtTime(projectLength(app.project));
  const g = app.project.grid;
  if (g.show) { const bb = barBeat(g, pos); $("#time-bar").textContent = `${bb.bar}.${bb.beat}`; }
  else $("#time-bar").textContent = "";
}

let rafOn = false, meterHold = [0, 0];
function loop() {
  if (rafOn) return;
  rafOn = true;
  let lastDraw = 0;
  const tick = (now) => {
    const len = projectLength(app.project);
    const lr = !app.rec.active && loopRange();
    if (engine.playing && lr && engine.position >= lr.b) engine.play(app.project, app.sources, lr.a);
    else if (engine.playing && !app.rec.active && engine.position >= len + 0.05) { engine.stop(); engine.seek(len); renderState(); }
    if (engine.playing) tl.follow(Math.max(0, engine.position));
    if (app.rec.active && now - lastDraw > 120) { lastDraw = now; tl.draw(); }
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
  updateLive();
});
mv.addEventListener("change", () => endLive(false));
mv.addEventListener("dblclick", () => { beginLive(); app.project.master.vol = 0; endLive(false); renderState(); updateLive(); });

// ---------- 내보내기 ----------
let expFormat = "wav24";
$$("#exp-format button").forEach((b) => b.addEventListener("click", () => {
  expFormat = b.dataset.v;
  $$("#exp-format button").forEach((x) => x.classList.toggle("on", x === b));
  $("#exp-kbps-wrap").hidden = expFormat !== "mp3";
}));
function syncExportName() { $("#exp-name").value = app.project.name; }
$("#exp-name").addEventListener("change", (e) => { app.project.name = e.target.value.trim() || "rebroni-mix"; scheduleSave(); recordPanel.load(); });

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

// ---------- 제작 기록 ----------
const recordPanel = initRecordPanel({
  app, store, settings, saveSettings, setBusy, setBadge, safeName, save: scheduleSave,
  rename: (name) => { edit(() => { app.project.name = name; }, false); syncExportName(); },
  stop: () => { if (engine.playing) { engine.stop(); renderState(); } },
});

// ---------- 박자 격자 ----------
function renderGrid() {
  const g = app.project.grid;
  if (document.activeElement !== $("#g-bpm")) $("#g-bpm").value = g.bpm;
  $("#g-sig").value = String(g.sig);
  $("#g-show").checked = g.show;
}
function setGrid(fn) {
  edit(() => { fn(app.project.grid); }, false);
  engine.grid = app.project.grid;
  engine._clickNext = null;
  renderGrid();
  renderMarkers();
  updateClock();
}
$("#g-bpm").addEventListener("change", (e) => {
  const v = Math.max(30, Math.min(300, Math.round((+e.target.value || 120) * 10) / 10));
  setGrid((g) => { g.bpm = v; });
});
$("#g-sig").addEventListener("change", (e) => setGrid((g) => { g.sig = +e.target.value; }));
$("#g-show").addEventListener("change", (e) => setGrid((g) => { g.show = e.target.checked; }));
$("#g-here").addEventListener("click", () => setGrid((g) => { g.offset = Math.max(0, engine.position); g.show = true; }));
// 탭 템포: 2초 안에 이어 누른 간격의 평균
let taps = [];
$("#g-tap").addEventListener("click", () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length > 8) taps.shift();
  if (taps.length >= 3) {
    const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
    const bpm = Math.max(30, Math.min(300, Math.round(600000 / avg) / 10));
    $("#g-bpm").value = bpm;
    setGrid((g) => { g.bpm = bpm; });
  }
});

function toggleMetro() {
  engine.metro.on = settings.metro = !engine.metro.on;
  saveSettings();
  renderState();
}
$("#btn-metro").addEventListener("click", toggleMetro);

// ---------- 구간 표시 ----------
function addMarker() {
  if (app.rec.active) return;
  const t = Math.max(0, app.snap ? tl.snapTime(engine.position) : engine.position);
  const ex = app.project.markers.find((m) => Math.abs(m.t - t) < 0.01);
  if (ex) { app.selectMarker(ex.id); return; }
  const m = { id: uid("m"), t, name: $("#mk-name").value };
  edit(() => { app.project.markers.push(m); sortMarkers(app.project); }, false);
  app.selectMarker(m.id);
  // 다음 이름을 미리 골라 둔다
  const sel = $("#mk-name");
  if (sel.selectedIndex < sel.options.length - 1) sel.selectedIndex++;
}
$("#mk-add").addEventListener("click", addMarker);

function renderMarkers() {
  const list = $("#mk-list");
  const ms = sortMarkers(app.project);
  const g = app.project.grid;
  const sec = app.selMarker && sectionOf(app.project, app.selMarker, projectLength(app.project));
  $("#mk-empty").hidden = ms.length > 0;
  $("#mk-actions").hidden = !sec;
  const looping = !!(app.loop && app.loop.id === app.selMarker);
  $("#mk-loop").classList.toggle("on", looping);
  $("#mk-loop").textContent = looping ? "반복 끄기" : "구간 반복";
  // 이름을 고치는 중에는 목록을 다시 그리지 않는다
  if (list.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  list.innerHTML = "";
  ms.forEach((m, i) => {
    const li = document.createElement("li");
    li.className = m.id === app.selMarker ? "sel" : "";
    li.style.setProperty("--c", markColor(i));
    const bb = barBeat(g, m.t);
    li.innerHTML = `<i class="dot"></i><input class="nm" maxlength="24" aria-label="구간 이름"><span class="at"></span>
      <button class="btn small ghost go" title="이 구간 시작으로" aria-label="이 구간 시작으로">▶</button>
      <button class="btn small ghost here" title="표시를 재생 위치로 옮기기" aria-label="표시를 재생 위치로 옮기기">⇤</button>
      <button class="btn small ghost del" title="표시 지우기 (클립은 그대로)" aria-label="표시 지우기">✕</button>`;
    const nm = li.querySelector(".nm");
    nm.value = m.name;
    li.querySelector(".at").textContent = g.show ? `${bb.bar}마디` + (bb.beat > 1 ? `.${bb.beat}` : "") : fmtTime(m.t, false);
    li.addEventListener("click", (e) => { if (!e.target.closest("button,input")) { app.selectMarker(m.id); app.seek(m.t); } });
    nm.addEventListener("focus", () => { if (app.selMarker !== m.id) { app.selMarker = m.id; tl.draw(); } });
    nm.addEventListener("change", () => edit(() => { m.name = nm.value.trim() || m.name; }, false));
    nm.addEventListener("keydown", (e) => { if (e.key === "Enter") nm.blur(); });
    li.querySelector(".go").addEventListener("click", () => { app.selectMarker(m.id); app.seek(m.t); tl.follow(m.t); });
    li.querySelector(".here").addEventListener("click", () => {
      const t = Math.max(0, app.snap ? tl.snapTime(engine.position) : engine.position);
      edit(() => { m.t = t; sortMarkers(app.project); }, false);
    });
    li.querySelector(".del").addEventListener("click", () => {
      edit(() => { app.project.markers.splice(app.project.markers.indexOf(m), 1); }, false);
      if (app.selMarker === m.id) app.selectMarker(null);
    });
    list.appendChild(li);
  });
}
$("#mk-loop").addEventListener("click", () => {
  if (!app.selMarker) return;
  app.loop = app.loop && app.loop.id === app.selMarker ? null : { id: app.selMarker };
  renderMarkers();
  const lr = loopRange();
  if (lr && engine.playing && (engine.position < lr.a || engine.position >= lr.b)) engine.play(app.project, app.sources, lr.a);
});
$("#mk-dup").addEventListener("click", () => {
  const sec = app.selMarker && sectionOf(app.project, app.selMarker, projectLength(app.project));
  if (!sec) return;
  let copy = null;
  edit(() => { copy = duplicateRange(app.project, sec.a, sec.b); }, true, `구간 복제 "${sec.marker.name}"`);
  if (copy) app.selectMarker(copy.id);
});
$("#mk-cut").addEventListener("click", () => {
  const sec = app.selMarker && sectionOf(app.project, app.selMarker, projectLength(app.project));
  if (!sec) return;
  if (!confirm(`"${sec.marker.name}" 구간(${fmtTime(sec.b - sec.a, false)})을 모든 트랙에서 지우고 뒤쪽을 당길까요? (되돌리기 가능)`)) return;
  edit(() => { deleteRange(app.project, sec.a, sec.b); }, true, `구간 지우기 "${sec.marker.name}"`);
  app.selectMarker(null);
});

// ---------- 녹음 ----------
const manualLatency = () => settings.latencyMs != null && settings.latencyMs !== "";
function latencySec() {
  if (manualLatency()) return Math.max(0, +settings.latencyMs) / 1000;
  return recorder.ready ? recorder.estimateLatency() : 0;
}
function renderRecPanel() {
  $("#r-count").value = String(settings.countIn);
  $("#r-mvol").value = settings.metroVol;
  $("#r-mon").checked = settings.monitor;
  if (document.activeElement !== $("#r-lat-ms")) $("#r-lat-ms").value = manualLatency() ? settings.latencyMs : "";
  const est = recorder.ready ? Math.round(recorder.estimateLatency() * 1000) : null;
  $("#r-lat-out").textContent = manualLatency() ? `${Math.round(+settings.latencyMs)} ms` + (settings.latencyMeasured ? " (측정)" : " (직접)")
    : est != null ? `${est} ms (추정)` : "마이크를 켜면 추정";
  const outLat = engine.ctx ? engine.ctx.outputLatency || 0 : 0;
  $("#r-bt").hidden = !(outLat > 0.08 || (manualLatency() && +settings.latencyMs > 120));
  $("#r-open").textContent = recorder.ready ? "마이크 끄기" : "마이크 켜기";
  $("#r-open").classList.toggle("on", recorder.ready);
  if (document.activeElement !== $("#d-db")) $("#d-db").value = app.project.duck.db;
  $("#d-out").textContent = fmtDb(app.project.duck.db);
}

let levelHold = 0;
recorder.onLevel = (pk) => {
  levelHold = Math.max(pk, levelHold * 0.8);
  const db = levelHold > 0 ? 20 * Math.log10(levelHold) : -60;
  $("#r-meter").style.setProperty("--w", Math.max(0, Math.min(100, ((db + 48) / 48) * 100)) + "%");
  if (pk >= 0.99) $("#r-clip").classList.add("on");
};
$("#r-clip").addEventListener("click", (e) => e.currentTarget.classList.remove("on"));

async function listDevices() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    const sel = $("#r-dev");
    sel.innerHTML = '<option value="">기본 마이크</option>';
    devs.forEach((d, i) => {
      if (!d.deviceId || d.deviceId === "default") return;
      const o = document.createElement("option");
      o.value = d.deviceId;
      o.textContent = d.label || `마이크 ${i + 1}`;
      sel.appendChild(o);
    });
    sel.value = settings.deviceId && devs.some((d) => d.deviceId === settings.deviceId) ? settings.deviceId : "";
  } catch (e) { /* 목록 불가 */ }
}

async function ensureMic() {
  if (recorder.ready) return true;
  try {
    setBusy("마이크 연결 중… (브라우저가 마이크 사용을 물으면 허용해 주세요)", 0.3);
    await recorder.open(settings.deviceId);
    recorder.setMonitor(settings.monitor);
    await listDevices();
    return true;
  } catch (e) {
    alert("마이크를 쓸 수 없습니다: " + (e && e.name === "NotAllowedError" ? "브라우저에서 마이크 권한을 허용해 주세요." : (e && e.message) || e));
    return false;
  } finally {
    setBusy(null);
    renderRecPanel();
  }
}
$("#r-open").addEventListener("click", async () => {
  if (app.rec.active) return;
  if (recorder.ready) { recorder.close(); levelHold = 0; $("#r-meter").style.setProperty("--w", "0%"); renderRecPanel(); return; }
  await ensureMic();
});
$("#r-dev").addEventListener("change", async (e) => {
  settings.deviceId = e.target.value;
  // 장치가 바뀌면 지연도 달라지므로 측정값은 지운다
  if (settings.latencyMeasured) { settings.latencyMs = null; settings.latencyMeasured = false; }
  saveSettings();
  if (recorder.ready && !app.rec.active) { recorder.close(); await ensureMic(); }
  renderRecPanel();
});
$("#r-count").addEventListener("change", (e) => { settings.countIn = +e.target.value; saveSettings(); });
$("#r-mvol").addEventListener("input", (e) => { settings.metroVol = engine.metro.vol = +e.target.value; saveSettings(); });
$("#r-mon").addEventListener("change", (e) => { settings.monitor = e.target.checked; recorder.setMonitor(settings.monitor); saveSettings(); });
$("#r-lat-ms").addEventListener("change", (e) => {
  const v = e.target.value.trim();
  settings.latencyMs = v === "" ? null : Math.max(0, Math.min(1000, Math.round(+v) || 0));
  settings.latencyMeasured = false;
  saveSettings();
  renderRecPanel();
});
$("#r-lat-measure").addEventListener("click", async () => {
  if (app.rec.active) return;
  if (engine.playing) { engine.stop(); renderState(); }
  if (!(await ensureMic())) return;
  if (!confirm("지연 측정\n\n헤드폰 한쪽을 마이크 바로 앞에 대거나(또는 스피커 소리가 마이크에 들어가게) 한 뒤 [확인]을 누르세요.\n딸깍 소리가 8번 납니다. 그동안 조용히 해 주세요.")) return;
  recorder.setMonitor(false);
  setBusy("지연 측정 중… 딸깍 소리 8번", 0.5);
  try {
    const r = await recorder.measureLatency();
    if (r.sec == null) {
      alert(`딸깍 소리를 충분히 잡지 못했습니다 (${r.hits}/8). 헤드폰을 마이크에 더 가까이 대거나 헤드폰 음량을 올리고 다시 해 주세요.`);
    } else {
      settings.latencyMs = Math.round(r.sec * 1000);
      settings.latencyMeasured = true;
      saveSettings();
      alert(`지연 ${settings.latencyMs} ms로 맞췄습니다. (흔들림 ${(r.spread * 1000).toFixed(1)} ms)\n장치나 연결 방식(블루투스·유선)을 바꾸면 다시 재 주세요.`);
    }
  } finally {
    setBusy(null);
    recorder.setMonitor(settings.monitor);
    renderRecPanel();
  }
});

// 덕킹 양
const dd = $("#d-db");
dd.addEventListener("pointerdown", beginLive);
dd.addEventListener("keydown", beginLive);
dd.addEventListener("input", () => { beginLive(); app.project.duck.db = +dd.value; $("#d-out").textContent = fmtDb(app.project.duck.db); });
dd.addEventListener("change", () => endLive(true));

async function startRecording() {
  if (app.rec.active) return stopRecording();
  if (app.rec.busy) return;
  if (!(await ensureMic())) return;
  if (engine.playing) engine.stop();
  let t = app.project.tracks.find((x) => x.id === app.armTrack);
  if (!t) {
    const n = app.project.tracks.filter((x) => x.origin === "human").length + 1;
    edit(() => {
      t = newTrack(app.project, `내 녹음 ${n}`, "human");
      app.project.tracks.push(t);
    }, false);
    app.armTrack = t.id;
  }
  const from = Math.max(0, engine.position);
  const preRoll = settings.countIn * barLen(app.project.grid);
  app.loop = null;
  // 녹음하는 트랙의 예전 테이크는 들리지 않게 (새로 부를 때 헷갈리지 않도록)
  app.rec = { active: true, trackId: t.id, from };
  await engine.play(playView(), app.sources, from, { preRoll, lead: 0.15 });
  recorder.begin(engine.startAt);
  app.sel.track = t.id;
  renderHeads(); renderMarkers(); renderState();
  loop();
}

async function stopRecording() {
  const r = app.rec;
  if (!r.active) return;
  app.rec = { active: false, busy: true };
  const data = await recorder.end();
  engine.stop();
  const t = app.project.tracks.find((x) => x.id === r.trackId);
  const sr = engine.ctx.sampleRate, lat = latencySec();
  engine.seek(r.from);
  app.rec = { active: false };
  if (!t || data.length / sr - lat < 0.1) {
    renderState(); tl.draw();
    if (t) alert("녹음이 너무 짧아 버렸습니다. (카운트인 동안 멈췄다면 카운트인이 끝난 뒤 불러 주세요)");
    return;
  }
  const buffer = toBuffer(engine.ctx, data);
  const n = t.clips.filter((c) => / 테이크 \d+$/.test(c.name)).length + 1;
  const name = `${t.name} 테이크 ${n}`;
  // 원본은 지연 부분까지 그대로 보관하고, 클립이 지연만큼 건너뛴다(비파괴)
  const src = { id: uid("s"), name, blob: encodeWav(buffer, 24), rec: true, buffer, peaks: computePeaks(buffer) };
  app.sources.set(src.id, src);
  store.saveSource(src).catch(() => setBadge("녹음 저장 실패 — 저장 공간 부족?", "warn"));
  edit(() => {
    const c = newClip(src, r.from);
    c.offset = lat;
    c.dur = buffer.duration - lat;
    overlapping(t, c).forEach((x) => { x.mute = true; });
    t.clips.push(c);
    app.sel.clip = c.id;
    app.sel.track = t.id;
  }, false, `녹음 "${name}" ${fmtTime(buffer.duration, false)}`);
  tl.follow(r.from);
  updateClock(); tl.drawPlayhead();
}
$("#btn-rec").addEventListener("click", () => (app.rec.active ? stopRecording() : startRecording()));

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
  $("#btn-metro").classList.toggle("on", engine.metro.on);
  const rb = $("#btn-rec");
  rb.classList.toggle("on", app.rec.active);
  rb.textContent = app.rec.active ? "■ 녹음 멈춤" : "● 녹음";
  document.body.classList.toggle("recording", app.rec.active);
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
  if (document.querySelector("dialog[open]")) return; // 문서 미리 보기 중에는 편집 단축키를 막는다
  if (tg.matches && tg.matches("input[type=text], input[type=number], input:not([type]), textarea, select")) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  if (app.rec.active) {
    // 녹음 중에는 멈추는 키만
    if (k === " " || k === "r" || k === "R" || k === "Escape") { e.preventDefault(); stopRecording(); }
    return;
  }
  if (k === " ") { e.preventDefault(); togglePlay(); }
  else if (mod && (k === "z" || k === "Z")) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && (k === "y" || k === "Y")) { e.preventDefault(); redo(); }
  else if (mod && (k === "d" || k === "D")) { e.preventDefault(); duplicateClip(); }
  else if (mod) return;
  else if (tg.matches && tg.matches("input[type=range]") && /^Arrow|^Home$|^End$/.test(k)) return;
  else if (k === "s" || k === "S") splitAtPlayhead();
  else if (k === "r" || k === "R") startRecording();
  else if (k === "k" || k === "K") toggleMetro();
  else if (k === "m" || k === "M") addMarker();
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
  if (!confirm("지금 프로젝트와 불러온 음원, 제작 기록을 이 기기에서 모두 지우고 새로 시작할까요?\n(내보낸 파일은 그대로 남습니다)")) return;
  engine.stop(false);
  engine.seek(0);
  await store.clear().catch(() => {});
  app.project = withRecord(newProject());
  app.sources.clear();
  app.history.clear();
  app.sel = { clip: null, track: null };
  app.selMarker = null; app.loop = null; app.armTrack = null;
  engine.grid = app.project.grid;
  syncExportName();
  recordPanel.load();
  afterChange(false);
  tl.fit();
  setBadge("이 기기에 자동 저장");
});

// ---------- 시작: 이 기기에 저장된 작업 이어 하기 ----------
async function boot() {
  renderHeads(); renderSources(); renderInspector(); renderMarkers(); renderGrid(); renderRecPanel(); renderState(); syncExportName(); tl.draw();
  let json = null, saved = [];
  try { [json, saved] = await Promise.all([store.loadProject(), store.loadSources()]); } catch (e) { /* 저장소 사용 불가 */ }
  if (saved && saved.length) {
    for (let i = 0; i < saved.length; i++) {
      setBusy(`저장된 작업 불러오는 중… ${saved[i].name}`, i / saved.length);
      try { await decodeSource(saved[i].id, saved[i].name, saved[i].blob, saved[i].rec); } catch (e) { /* 손상된 음원은 건너뜀 */ }
    }
    setBusy(null);
  }
  if (json) {
    try { restore(json); app.project.record = upgradeRecord(JSON.parse(json).record); } catch (e) { /* 손상된 프로젝트 */ }
  }
  syncExportName();
  recordPanel.load();
  renderHeads(); renderSources(); renderInspector(); renderMarkers(); renderGrid(); renderRecPanel(); renderState();
  tl.fit();
  if (json) setBadge("저장된 작업을 불러왔습니다", "ok");
  if (/[?&]from=scan\b/.test(location.search)) await importFromScan();
}
boot();

/* 음원 스캐너(/scan/)에서 넘어온 음원 (IndexedDB "rebroni-handoff" 경유, 서버 업로드 없음)
 * item = { name, blob, scan: { grid: { bpm, sig, offset } | null, markers: [{ t, name }] } | null }
 * 박자·구간은 빈 프로젝트일 때만 채운다 — 하던 작업의 격자·표시는 건드리지 않고 트랙만 더한다 */
async function importFromScan() {
  history.replaceState(null, "", location.pathname);
  let item = null;
  try {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("rebroni-handoff", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("files");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    item = await new Promise((res, rej) => {
      const files = db.transaction("files", "readwrite").objectStore("files"), get = files.get("pending");
      get.onsuccess = () => { files.delete("pending"); res(get.result || null); };
      get.onerror = () => rej(get.error);
    });
  } catch (e) { /* 넘겨받은 음원 없음 */ }
  if (!item || !item.blob) return;
  const empty = !app.project.tracks.some((t) => t.clips.length) && !app.project.markers.length;
  const before = app.sources.size;
  await importBlobs([{ blob: item.blob, name: item.name }]);
  if (app.sources.size === before || !empty || !item.scan) return;
  edit(() => {
    if (item.scan.grid) Object.assign(app.project.grid, item.scan.grid, { show: true });
    for (const m of item.scan.markers || []) app.project.markers.push({ id: uid("m"), t: m.t, name: m.name });
  });
  setBadge("스캔한 박자와 구간을 함께 불러왔습니다", "ok");
}

// 디버그·자동 시험용 (localhost에서만)
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  window.__daw = { app, tl, engine, recorder, settings, importBlobs, splitAtPlayhead, undo, redo, dbToGain, edit, addMarker, startRecording, stopRecording, importFiles, recordPanel };
}
