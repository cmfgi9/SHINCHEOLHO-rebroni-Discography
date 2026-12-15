// 관리자 페이지: Google 로그인 + 앨범/트랙/링크 CRUD + albums.json 마이그레이션 + 창작 노트 + 영상
import { firebaseConfig } from "./firebase-config.js";
import { sanitizeHtml, plainToHtml, htmlToText, storagePathsIn } from "./journal-format.js?v=3";
import { parseYouTube, thumbUrl, fetchYouTubeTitle } from "./youtube.js?v=2";

const VER = "10.12.2";
const { initializeApp, getApps } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`);
const { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } =
  await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-auth.js`);
const { getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, writeBatch, query, orderBy, limit } =
  await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-firestore.js`);
const { getStorage, ref, uploadBytes, getDownloadURL, deleteObject } =
  await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-storage.js`);

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const $ = id => document.getElementById(id);
const views = ["view-signin", "view-noauth", "view-list", "view-notes", "view-note", "view-videos", "view-video", "view-meditate", "view-med", "view-edit"];
function show(...ids) {
  views.forEach(v => $(v).classList.toggle("hidden", !ids.includes(v)));
}
// 관리자 첫 화면: 앨범 목록 + 창작 노트 목록 + 영상 목록 + 명상 콘텐츠
function showHome() {
  show("view-list", "view-notes", "view-videos", "view-meditate");
}
function setStatus(id, msg, cls = "") {
  const el = $(id);
  el.textContent = msg;
  el.className = "status " + cls;
}

let currentUser = null;
let editingId = null; // null = 새 앨범

// 국내 스트리밍 서비스 앨범 링크 — albums 문서 links.{키}_album (예: links.melon_album)
const KR_STREAMING = ["melon", "genie", "bugs", "flo"];

// 업로드 가능한 음원 포맷 → Storage contentType
const AUDIO_TYPES = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  opus: "audio/ogg", // Ogg Opus
  ogg: "audio/ogg",
  m4a: "audio/mp4",  // AAC (MP4 컨테이너)
  aac: "audio/aac"   // AAC (ADTS)
};
// 다른 포맷으로 다시 올려 경로가 바뀐 기존 음원 — [저장]이 끝난 뒤에 Storage에서 삭제
const replacedAudioPaths = new Set();

// ---------- 음원 저장소: Cloudflare R2(연결되어 있으면) / Firebase Storage ----------
// R2 업로드·삭제는 Pages Function /api/media 가 처리하고, 파일은 /media/… 주소로 제공된다.
// 저장 경로(audioPath)가 "r2:"로 시작하면 R2, 아니면 Firebase Storage 경로.
const MEDIA_API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? "https://music.rebroni.com/api/media" // 로컬에서도 운영 R2에 올림 (관리자 인증 필요)
  : "/api/media";
const R2_URL_RE = /^https:\/\/music\.rebroni\.com\/media\/((?:tracks|meditate)\/[A-Za-z0-9][A-Za-z0-9._-]*)/;
let r2Ready = null;

async function r2Enabled() {
  if (r2Ready === null) {
    try {
      const res = await fetch(MEDIA_API, { cache: "no-store" });
      r2Ready = res.ok && (await res.json()).r2 === true;
    } catch (e) {
      r2Ready = false;
    }
  }
  return r2Ready;
}

async function r2Request(method, path, body, contentType) {
  const token = await currentUser.getIdToken();
  const res = await fetch(`${MEDIA_API}?path=${encodeURIComponent(path)}`, {
    method,
    body,
    headers: { Authorization: `Bearer ${token}`, ...(contentType ? { "Content-Type": contentType } : {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// → { url, path }
async function uploadAudioFile(path, file, contentType) {
  if (await r2Enabled()) return r2Request("PUT", path, file, contentType);
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file, { contentType });
  return { url: await getDownloadURL(storageRef), path };
}

// 파일이 이미 없으면 조용히 넘어감
async function deleteAudioFile(path) {
  if (!path) return;
  if (path.startsWith("r2:")) {
    await r2Request("DELETE", path.slice(3));
    return;
  }
  try {
    await deleteObject(ref(storage, path));
  } catch (err) {
    if (err.code !== "storage/object-not-found") throw err;
  }
}

// 붙여넣은 주소가 R2 음원이면 저장 경로를 알아낸다
function audioPathFromUrl(url) {
  const m = String(url).match(R2_URL_RE);
  return m ? "r2:" + m[1] : "";
}

// 교체된 기존 음원을 [저장] 후 삭제 대상으로. 단, Firebase 음원을 R2로 바꾸는 경우(이전)는
// Firebase 파일을 남긴다 — interstellar.rebroni.com 등 다른 서비스가 Firebase 주소를 직접 쓸 수 있음
function retireAudioPath(oldPath, newPath) {
  if (!oldPath || oldPath === newPath) return false;
  if (!oldPath.startsWith("r2:") && String(newPath).startsWith("r2:")) return false;
  replacedAudioPaths.add(oldPath);
  return true;
}

async function storageLabel() {
  return (await r2Enabled()) ? "Cloudflare R2" : "Firebase Storage";
}

// ---------- 빛으로 보기 배경 (빛의 악보 /lumen/?song=앨범-번호) ----------
// 앨범 기본(albums.lumenBg) + 곡별(tracks[].lumenBg). 빛의 악보는 곡 것 → 앨범 것 → 앨범 커버 순서로 쓴다.
// 항목 { url, path, kind: "image" | "video" }. 이미지는 브라우저에서 1920px WebP로 줄이고, 영상(MP4·WebM)은 그대로.
// 저장 경로 lumen/{앨범ID}-{무작위}.{확장자} (R2, 없으면 Firebase Storage). 개수 제한은 빛의 악보와 같다(최대 10개, 영상 3개).
// 목록에서 뺀 파일은 [저장]한 뒤에 지우고, 저장하지 않고 [취소]하면 이번에 올린 파일을 지운다.
const BG_MAX = 10, BG_MAX_VIDEO = 3, BG_VIDEO_MB = 20, BG_IMAGE_PX = 1920;
const BG_VIDEO_TYPES = { mp4: "video/mp4", webm: "video/webm" };
// 아래 두 목록은 빛 파일(lumen/…-light-….lum)도 함께 쓴다
const removedLumenPaths = new Set();  // 목록에서 뺀 파일·쓰지 않게 된 빛 파일 → [저장] 후 삭제
const uploadedLumenPaths = new Set(); // 이번 편집에서 올리고 아직 저장하지 않은 파일
let mediaUpload = uploadAudioFile;    // 음원·배경·빛 파일 올리기 — 로컬 시험(window.__admin)에서만 바꿔 끼운다
const bgPathsOf = list => (list || []).map(b => b.path).filter(Boolean);

async function shrinkImage(file, max) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const toBlob = (type, q) => new Promise(res => canvas.toBlob(res, type, q));
  let blob = await toBlob("image/webp", 0.86);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.88); // WebP를 못 만드는 브라우저
  if (!blob) throw new Error("이미지 변환 실패");
  return blob;
}

// box 안에 목록·올리기 버튼을 그리고 { set, get, paths, addFiles }를 돌려준다. onChange(개수)
function makeBgEditor(box, onChange) {
  let list = [];
  box.innerHTML = `
    <div class="bg-list"></div>
    <div class="bg-tools">
      <input type="file" class="hidden" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,.mp4,.webm">
      <button class="btn small bg-add">이미지·영상 올리기</button>
      <span class="muted bg-status"></span>
    </div>`;
  const listEl = box.querySelector(".bg-list"), input = box.querySelector("input");
  const addBtn = box.querySelector(".bg-add"), status = box.querySelector(".bg-status");
  const say = text => { status.textContent = text; };

  function render() {
    listEl.replaceChildren(...list.map((b, i) => {
      const card = document.createElement("div");
      card.className = "bg-item";
      const media = document.createElement(b.kind === "video" ? "video" : "img");
      if (b.kind === "video") {
        media.muted = true;
        media.playsInline = true;
        media.preload = "metadata";
        media.src = b.url + "#t=0.5"; // 첫 장면 대신 0.5초 장면을 미리 보기로
      } else {
        media.alt = "";
        media.loading = "lazy";
        media.src = b.url;
      }
      const bar = document.createElement("div");
      bar.className = "bg-bar";
      bar.innerHTML = `<span>${i + 1} · ${b.kind === "video" ? "영상" : "이미지"}</span>
        <button class="btn small" data-a="up" title="앞으로" ${i ? "" : "disabled"}>←</button>
        <button class="btn small" data-a="down" title="뒤로" ${i < list.length - 1 ? "" : "disabled"}>→</button>
        <button class="btn small danger" data-a="del" title="빼기">✕</button>`;
      bar.addEventListener("click", e => {
        const a = e.target.closest("button")?.dataset.a;
        if (!a) return;
        e.preventDefault();
        if (a === "del") {
          if (b.path) removedLumenPaths.add(b.path);
          list.splice(i, 1);
          say("뺐습니다 — [저장]하면 파일도 지웁니다.");
        } else {
          const j = a === "up" ? i - 1 : i + 1;
          [list[i], list[j]] = [list[j], list[i]];
        }
        changed();
      });
      card.append(media, bar);
      return card;
    }));
    addBtn.disabled = list.length >= BG_MAX;
  }
  function changed() {
    render();
    onChange?.(list.length);
  }

  async function addFiles(files) {
    const albumId = $("f-id").value.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(albumId)) {
      say("먼저 앨범 ID(영문·숫자로 시작)를 입력하세요.");
      return;
    }
    const errs = [];
    let done = 0;
    for (const [k, file] of files.entries()) {
      const n = `${k + 1}/${files.length}`;
      try {
        if (list.length >= BG_MAX) throw new Error(`배경은 최대 ${BG_MAX}개입니다`);
        const ext = (file.name.split(".").pop() || "").toLowerCase();
        const video = /^video\//.test(file.type) || !!BG_VIDEO_TYPES[ext];
        let blob = file, type;
        if (video) {
          type = BG_VIDEO_TYPES[ext] || Object.values(BG_VIDEO_TYPES).find(v => v === file.type);
          if (!type) throw new Error("영상은 MP4·WebM만 올릴 수 있습니다");
          if (list.filter(b => b.kind === "video").length >= BG_MAX_VIDEO) throw new Error(`영상은 ${BG_MAX_VIDEO}개까지입니다`);
          if (file.size > BG_VIDEO_MB * 1024 * 1024) throw new Error(`영상이 ${BG_VIDEO_MB}MB를 넘습니다 (${Math.round(file.size / 1024 / 1024)}MB)`);
        } else {
          if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("이미지는 JPG·PNG·WebP만 올릴 수 있습니다");
          say(`${n} 줄이는 중… (${file.name})`);
          blob = await shrinkImage(file, BG_IMAGE_PX);
          type = blob.type;
        }
        const fext = { "video/mp4": "mp4", "video/webm": "webm", "image/webp": "webp" }[type] || "jpg";
        say(`${n} 올리는 중… (${await storageLabel()})`);
        const rand = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const { url, path } = await mediaUpload(`lumen/${albumId}-${rand}.${fext}`, blob, type);
        uploadedLumenPaths.add(path);
        list.push({ url, path, kind: video ? "video" : "image" });
        done++;
        changed();
      } catch (err) {
        errs.push(`${file.name}: ${err.message}`);
      }
    }
    say([done && `${done}개 올림 — [저장]을 눌러야 반영됩니다.`, ...errs].filter(Boolean).join(" · "));
    if (done) setStatus("edit-status", "배경을 올렸습니다. [저장]을 눌러야 앨범에 반영됩니다.", "ok");
  }

  addBtn.addEventListener("click", e => {
    e.preventDefault();
    input.click();
  });
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = "";
    if (files.length) addFiles(files);
  });
  box.addEventListener("dragover", e => {
    e.preventDefault();
    box.classList.add("bg-drop");
  });
  box.addEventListener("dragleave", () => box.classList.remove("bg-drop"));
  box.addEventListener("drop", e => {
    e.preventDefault();
    box.classList.remove("bg-drop");
    const files = [...e.dataTransfer.files];
    if (files.length) addFiles(files);
  });

  const editor = {
    set(items) {
      list = (Array.isArray(items) ? items : []).filter(b => b && b.url)
        .map(b => ({ url: b.url, path: b.path || "", kind: b.kind === "video" ? "video" : "image" }));
      say("");
      changed();
    },
    get: () => list.map(b => (b.path ? { url: b.url, path: b.path, kind: b.kind } : { url: b.url, kind: b.kind })),
    paths: () => bgPathsOf(list),
    addFiles
  };
  box._bg = editor;
  return editor;
}

const albumBg = makeBgEditor($("album-bg"));

// ---------- 빛 파일 (빛의 악보가 발매곡을 바로 여는, 미리 들어 둔 분석) ----------
// 음원을 올리면(주소를 바꾸면) 이 브라우저에서 듣는 사람과 같은 길(lumen/light.js MV.buildLight: 48kHz 풀기 → 분석)로 만들어
// R2 lumen/{앨범ID}-light-{무작위}.lum에 올리고 트랙에 light = { url, path, src(만든 음원 주소), d(길이 초) }로 적는다.
// 빛의 악보는 src가 지금 audioUrl과 같을 때만 쓴다. 음원이 바뀌어 쓰지 않게 된 빛 파일은 [저장] 때 지운다.
// 예전에 등록된 곡은 저장소 lumen/light/(make.html)에 있을 수 있다 — '저장소에 있음'으로 보여 주고 새로 만들지 않는다.
const LIGHT_SCRIPTS = ["lumen/analysis.js?v=6", "lumen/form.js?v=1", "lumen/light.js?v=2"];
let lightTools = null;
function loadLightTools() {
  if (!lightTools) {
    lightTools = (async () => {
      for (const src of LIGHT_SCRIPTS) {
        await new Promise((res, rej) => {
          const el = document.createElement("script");
          el.src = src;
          el.onload = res;
          el.onerror = () => rej(new Error("빛 파일 도구를 불러오지 못했습니다"));
          document.head.append(el);
        });
      }
      if (!window.MV?.buildLight || typeof CompressionStream !== "function") throw new Error("이 브라우저에서는 만들 수 없습니다 (PC Chrome·Edge에서 해 주세요)");
      return window.MV;
    })();
    lightTools.catch(() => { lightTools = null; });
  }
  return lightTools;
}
let repoLightIdx = null;
const repoLightIndex = () => repoLightIdx ||
  (repoLightIdx = fetch("lumen/light/index.json", { cache: "no-cache" }).then(r => (r.ok ? r.json() : {})).catch(() => ({})));
let lightQueue = Promise.resolve(); // 한 번에 한 곡씩 (분석이 무겁다)
const lightJobs = new Set();        // 만드는 중·기다리는 중 — [저장]은 끝나기를 기다린다
let editSession = 0;                // 다른 앨범을 열거나 [취소]하면 바뀐다 — 늦게 끝난 빛 파일을 버리게
const audioOf = div => div.querySelector(".t-audio-url").value.trim();
const lightOk = div => !!(div._light && div._light.url && audioOf(div) && div._light.src === audioOf(div));
const trackId = div => `${$("f-id").value.trim()}-${[...$("tracks").children].indexOf(div) + 1}`;

// 곡 줄의 빛 파일 상태. msg를 주면 그 글을 (만드는 중)
async function showLight(div, msg) {
  const box = div.querySelector(".t-light"), say = div.querySelector(".t-light-status"), btn = div.querySelector(".t-light-make");
  const src = audioOf(div);
  box.classList.toggle("hidden", !src);
  if (!src) return;
  if (msg != null) {
    say.textContent = msg;
    btn.classList.add("hidden");
    return;
  }
  if (div._lightJob) return;
  btn.classList.remove("hidden");
  if (div._lightErr) {
    say.textContent = `빛 파일을 만들지 못했습니다: ${div._lightErr}`;
    btn.textContent = "다시 해 보기";
  } else if (lightOk(div)) {
    say.textContent = `✦ 빛 파일 있음 (${fmtSec(div._light.d)}${div._lightNote ? " · " + div._lightNote : ""}) — 빛의 악보가 이 곡을 바로 엽니다`;
    btn.textContent = "다시 만들기";
  } else {
    const e = (await repoLightIndex())[trackId(div)];
    if (audioOf(div) !== src || div._lightJob) return; // 그사이 바뀜
    if (e && e.src === src) {
      say.textContent = `✦ 빛 파일 있음 (저장소 lumen/light · ${fmtSec(e.d)})`;
      btn.textContent = "R2에 새로 만들기";
    } else {
      say.textContent = "빛 파일 없음 — 빛의 악보에서 열 때 듣는 사람의 기기가 곡을 직접 들어 조금 기다립니다";
      btn.textContent = "빛 파일 만들기";
    }
  }
}

// 곡 하나의 빛 파일을 만든다. bytes = 방금 올린 음원 파일(ArrayBuffer), 없으면 주소에서 받는다
function makeLight(div, bytes) {
  if (div._lightJob) return div._lightJob;
  const src = audioOf(div), albumId = $("f-id").value.trim(), session = editSession;
  if (!src) return Promise.resolve();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(albumId)) {
    showLight(div, "빛 파일: 앨범 ID(영문·숫자로 시작)를 먼저 입력하세요.");
    return Promise.resolve();
  }
  const gone = () => session !== editSession || !div.isConnected || audioOf(div) !== src; // 앨범을 닫았거나 곡을 지웠거나 음원이 또 바뀜
  div._lightErr = "";
  showLight(div, "빛 파일: 차례를 기다리는 중…");
  const job = (lightQueue = lightQueue.then(async () => {
    try {
      if (gone()) return;
      showLight(div, "빛 파일: 분석 도구를 여는 중…");
      const MV = await loadLightTools();
      if (!bytes) {
        showLight(div, "빛 파일: 음원을 받는 중…");
        const r = await fetch(src);
        if (!r.ok) throw new Error(`음원을 받지 못했습니다 (HTTP ${r.status})`);
        bytes = await r.arrayBuffer();
      }
      if (gone()) return;
      const meta = { id: trackId(div), src, title: div.querySelector(".t-title").value.trim() };
      const t0 = performance.now();
      const { gz, A, d } = await MV.buildLight(bytes, meta, p => showLight(div, `빛 파일: 곡을 듣는 중… ${Math.round(p * 100)}%`));
      bytes = null;
      if (gone()) return;
      showLight(div, `빛 파일: 올리는 중… (${await storageLabel()})`);
      const rand = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const { url, path } = await mediaUpload(`lumen/${albumId}-light-${rand}.lum`, new Blob([gz], { type: "application/octet-stream" }), "application/octet-stream");
      if (gone()) { // 올리는 사이에 앨범을 닫았거나 음원이 바뀌었다 — 쓰지 않을 파일
        if (session === editSession) uploadedLumenPaths.add(path);
        else deleteAudioFile(path).catch(err => console.warn("빛 파일 삭제 실패:", path, err));
        return;
      }
      uploadedLumenPaths.add(path);
      if (div._light?.path) removedLumenPaths.add(div._light.path);
      div._light = { url, path, src, d };
      div._lightNote = `${Math.round(gz.length / 1024)}KB · ${Math.round(A.bpm)} BPM · 구간 ${A.sections.length} · ${((performance.now() - t0) / 1000).toFixed(0)}초 걸림`;
      setStatus("edit-status", "빛 파일을 만들었습니다. [저장]을 눌러야 반영됩니다.", "ok");
    } catch (err) {
      console.warn("빛 파일 만들기 실패:", src, err);
      if (!gone()) div._lightErr = err.message;
    }
  }));
  div._lightJob = job;
  lightJobs.add(job);
  job.then(() => {
    div._lightJob = null;
    lightJobs.delete(job);
    // 만드는 사이에 음원이 또 바뀌었으면 새 음원으로 다시 (그사이 [저장]을 눌렀어도 이것까지 기다린다)
    if (session === editSession && div.isConnected && audioOf(div) && audioOf(div) !== src && !lightOk(div)) makeLight(div);
    else showLight(div);
  });
  return job;
}

// [빠진 빛 파일 만들기]: 음원이 있고 공개인 곡 중 빛 파일이 없는 곡(R2·저장소 모두)만, 차례로
async function makeMissingLights(all) {
  const idx = await repoLightIndex();
  const rows = [...$("tracks").children].filter(div => audioOf(div) && !div.querySelector(".t-unlisted").checked
    && (all || (!lightOk(div) && idx[trackId(div)]?.src !== audioOf(div))));
  if (!rows.length) {
    setStatus("edit-status", "음원이 있는 곡마다 빛 파일이 이미 있습니다.", "ok");
    return;
  }
  setStatus("edit-status", `빛 파일 ${rows.length}곡을 차례로 만듭니다 — 곡당 수십 초, 끝나면 [저장]하세요.`);
  await Promise.all(rows.map(div => makeLight(div)));
  const failed = rows.filter(div => div._lightErr).length;
  setStatus("edit-status", `빛 파일 ${rows.length - failed}곡 만듦${failed ? ` · ${failed}곡 실패` : ""}. [저장]을 눌러야 반영됩니다.`, failed ? "err" : "ok");
}

// [취소]·앨범 삭제 때: 이번 편집에서 올리고 저장하지 않은 배경·빛 파일을 지운다
async function discardBgUploads() {
  for (const path of uploadedLumenPaths) {
    try {
      await deleteAudioFile(path);
    } catch (err) {
      console.warn("올린 배경 삭제 실패:", path, err);
    }
  }
  uploadedLumenPaths.clear();
}

// ---------- 인증 ----------
$("btn-signin").addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    setStatus("signin-status", "로그인 실패: " + e.message, "err");
  }
});
$("btn-signout").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) {
    $("who").textContent = "";
    $("btn-signout").classList.add("hidden");
    show("view-signin");
    return;
  }
  $("who").textContent = user.displayName || user.email;
  $("btn-signout").classList.remove("hidden");

  const isAdmin = await checkAdmin(user.uid);
  if (!isAdmin) {
    $("my-uid").textContent = user.uid;
    show("view-noauth");
    return;
  }
  showHome();
  await refreshList();
  await refreshNotes();
  await refreshVideos();
  await refreshMeditate();
});

async function checkAdmin(uid) {
  try {
    const snap = await getDoc(doc(db, "admins", uid));
    return snap.exists();
  } catch (e) {
    console.warn("admin check failed:", e);
    return false;
  }
}

// ---------- 앨범 목록 ----------
let albumCache = []; // 창작 노트의 '관련 앨범' 선택지로도 사용

async function fetchAlbums() {
  const snap = await getDocs(collection(db, "albums"));
  const albums = snap.docs.map(d => ({ ...d.data(), id: d.id }));
  albums.sort((a, b) => String(b.release || "").localeCompare(String(a.release || "")));
  albumCache = albums;
  return albums;
}

async function refreshList() {
  const listEl = $("album-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  try {
    const albums = await fetchAlbums();
    if (!albums.length) {
      listEl.innerHTML = '<p class="muted">Firestore에 앨범이 없습니다. "albums.json 가져오기"로 시작하세요.</p>';
      return;
    }
    listEl.innerHTML = "";
    albums.forEach(a => {
      const row = document.createElement("div");
      row.className = "album-row";
      row.innerHTML = `
        <div class="t">
          <strong>${esc(a.ordinal || "")} · ${esc(a.title || "")}</strong>
          <small>id: ${esc(a.id)} · 발매 ${esc(a.release || "-")} · 트랙 ${(a.tracks || []).length}곡</small>
        </div>
        <button class="btn small" data-edit="${esc(a.id)}">편집</button>
      `;
      listEl.appendChild(row);
    });
    listEl.querySelectorAll("[data-edit]").forEach(btn => {
      btn.addEventListener("click", () => openEdit(btn.getAttribute("data-edit")));
    });
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("list-status", "목록 로드 실패: " + e.message, "err");
  }
}

// ---------- albums.json 마이그레이션 ----------
$("btn-import").addEventListener("click", async () => {
  if (!confirm("albums.json의 모든 앨범을 Firestore로 가져옵니다.\n같은 ID의 문서는 덮어씁니다. 진행할까요?")) return;
  const btn = $("btn-import");
  btn.disabled = true;
  setStatus("list-status", "가져오는 중…");
  try {
    const res = await fetch("albums.json", { cache: "no-store" });
    if (!res.ok) throw new Error("albums.json 로드 실패");
    const albums = await res.json();
    const batch = writeBatch(db);
    albums.forEach(a => {
      const { id, ...data } = a;
      batch.set(doc(db, "albums", id), data);
    });
    await batch.commit();
    setStatus("list-status", `완료: 앨범 ${albums.length}장을 가져왔습니다.`, "ok");
    await refreshList();
  } catch (e) {
    setStatus("list-status", "가져오기 실패: " + e.message, "err");
  } finally {
    btn.disabled = false;
  }
});

// ---------- 편집 폼 ----------
$("btn-new").addEventListener("click", () => openEdit(null));
$("btn-cancel").addEventListener("click", async () => {
  editSession++;
  showHome();
  await discardBgUploads();
  await refreshList();
});
$("btn-make-lights").addEventListener("click", e => {
  e.preventDefault();
  makeMissingLights(false);
});
$("btn-add-track").addEventListener("click", e => {
  e.preventDefault();
  addTrackRow();
  renumberTracks();
});

function openEdit(albumId) {
  editingId = albumId;
  replacedAudioPaths.clear();
  removedLumenPaths.clear();
  uploadedLumenPaths.clear();
  editSession++;
  $("edit-title").textContent = albumId ? `앨범 편집 — ${albumId}` : "새 앨범 추가";
  $("btn-delete").classList.toggle("hidden", !albumId);
  $("f-id").disabled = !!albumId;
  setStatus("edit-status", "");
  clearForm();
  show("view-edit");

  if (albumId) {
    getDoc(doc(db, "albums", albumId)).then(snap => {
      if (snap.exists()) { fillForm({ ...snap.data(), id: snap.id }); updateMigrateBtn(); }
      else setStatus("edit-status", "문서를 찾을 수 없습니다.", "err");
    });
  } else {
    addTrackRow(); // 새 앨범은 빈 트랙 1개로 시작
    renumberTracks();
  }
}

// ----- Firebase Storage 음원 → Cloudflare R2 이전 -----
function firebaseAudioRows() {
  return [...document.querySelectorAll("#tracks .track-item")].filter(row => {
    const p = row.querySelector(".t-audio-path").value.trim();
    return p && !p.startsWith("r2:");
  });
}

async function updateMigrateBtn() {
  const visible = firebaseAudioRows().length > 0 && await r2Enabled();
  $("btn-migrate-r2").classList.toggle("hidden", !visible);
}

$("btn-migrate-r2").addEventListener("click", async e => {
  e.preventDefault();
  const rows = firebaseAudioRows();
  if (!rows.length) return;
  if (!confirm(`${rows.length}곡의 음원을 Cloudflare R2로 복사하고 사이트의 음원 주소를 R2로 바꿉니다.\nFirebase Storage의 기존 파일은 삭제하지 않고 그대로 둡니다. 진행할까요?`)) return;
  const btn = $("btn-migrate-r2");
  btn.disabled = true;
  let done = 0, failed = 0;
  for (const row of rows) {
    const urlEl = row.querySelector(".t-audio-url");
    const pathEl = row.querySelector(".t-audio-path");
    const st = row.querySelector(".t-audio-status");
    const oldPath = pathEl.value.trim();
    try {
      st.textContent = "R2로 옮기는 중…";
      const res = await fetch(urlEl.value.trim());
      if (!res.ok) throw new Error(`기존 파일 다운로드 실패 (HTTP ${res.status})`);
      const blob = await res.blob();
      const name = oldPath.split("/").pop();
      const ext = (name.split(".").pop() || "").toLowerCase();
      const { url, path } = await r2Request("PUT", `tracks/${name}`, blob, AUDIO_TYPES[ext] || blob.type);
      urlEl.value = url;
      pathEl.value = path;
      st.textContent = "R2로 이전 완료";
      done++;
      makeLight(row, await blob.arrayBuffer()); // 주소가 바뀌었으니 빛 파일도 새로
    } catch (err) {
      st.textContent = "이전 실패: " + err.message;
      failed++;
    }
  }
  setStatus("edit-status",
    `${done}곡 R2 복사 완료${failed ? ` · 실패 ${failed}곡` : ""}. [저장]을 눌러야 사이트 주소가 R2로 바뀝니다 (Firebase 파일은 그대로 유지).`,
    failed ? "err" : "ok");
  btn.disabled = false;
  updateMigrateBtn();
});

function clearForm() {
  ["f-id", "f-ordinal", "f-upc", "f-title", "f-upload", "f-release", "f-cover",
    "f-spotify-album", "f-apple-album", "f-youtube-album", ...KR_STREAMING.map(k => `f-${k}-album`),
    "f-concept-ko", "f-concept-en",
    "f-story-ko", "f-story-en"]
    .forEach(id => $(id).value = "");
  $("f-artist").value = "SHINCHEOLHO-rebroni";
  $("f-label").value = "Rebroni Music";
  $("tracks").innerHTML = "";
  $("cover-upload-status").textContent = "";
  albumBg.set([]);
  updateCoverPreview();
}

function fillForm(a) {
  $("f-id").value = a.id || "";
  $("f-ordinal").value = a.ordinal || "";
  $("f-upc").value = a.upc || "";
  $("f-title").value = a.title || "";
  $("f-artist").value = a.artist || "";
  $("f-label").value = a.label || "";
  $("f-upload").value = a.upload || "";
  $("f-release").value = a.release || "";
  $("f-cover").value = a.cover || "";
  $("f-spotify-album").value = a.links?.spotify_album || "";
  $("f-apple-album").value = a.links?.apple_album || "";
  $("f-youtube-album").value = a.links?.youtube_album || "";
  KR_STREAMING.forEach(k => { $(`f-${k}-album`).value = a.links?.[`${k}_album`] || ""; });
  $("f-concept-ko").value = a.concept?.ko || "";
  $("f-concept-en").value = a.concept?.en || "";
  $("f-story-ko").value = a.story?.ko || "";
  $("f-story-en").value = a.story?.en || "";
  albumBg.set(a.lumenBg);
  $("tracks").innerHTML = "";
  (a.tracks || []).forEach(t => addTrackRow(t));
  renumberTracks();
  updateCoverPreview();
}

function addTrackRow(t = {}) {
  const div = document.createElement("div");
  div.className = "track-item";
  div.innerHTML = `
    <div class="track-head">
      <span class="no"></span>
      <span class="spacer"></span>
      <button class="btn small t-up" title="위로">↑</button>
      <button class="btn small t-down" title="아래로">↓</button>
      <button class="btn small danger t-del">삭제</button>
    </div>
    <label>곡 제목 *</label>
    <input type="text" class="t-title" value="${escAttr(t.title || "")}">
    <div class="grid2">
      <div>
        <label>ISRC</label>
        <input type="text" class="t-isrc" value="${escAttr(t.isrc || "")}">
      </div>
      <div></div>
    </div>
    <label>Spotify</label>
    <input type="url" class="t-spotify" value="${escAttr(t.links?.spotify || "")}">
    <label>Apple Music</label>
    <input type="url" class="t-apple" value="${escAttr(t.links?.apple || "")}">
    <label>YouTube</label>
    <input type="url" class="t-youtube" value="${escAttr(t.links?.youtube || "")}">
    <label>가사 — 한국어 (선택 · LRC를 붙여 넣으면 빛의 악보에서 노래와 시간이 맞고, 사이트 가사 창에는 글만 보입니다)</label>
    <textarea class="t-lyrics-ko" placeholder="가사를 입력하면 사이트에 [Lyrics] 버튼이 생깁니다">${esc(t.lyrics?.ko || "")}</textarea>
    <label>가사 — English (선택)</label>
    <textarea class="t-lyrics-en">${esc(t.lyrics?.en || "")}</textarea>
    <label>음원 파일 (mp3/wav/opus/m4a·aac, 곡당 최대 20MB)</label>
    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
      <input type="file" class="t-audio-file hidden" accept="${Object.keys(AUDIO_TYPES).map(e => "." + e).join(",")},audio/*">
      <button class="btn small t-audio-upload">음원 파일 업로드</button>
      <button class="btn small t-audio-copy ${t.audioUrl ? "" : "hidden"}">URL 복사</button>
      <button class="btn small danger t-audio-del ${t.audioUrl ? "" : "hidden"}">음원 삭제</button>
      <span class="muted t-audio-status"></span>
    </div>
    <input type="url" class="t-audio-url" placeholder="업로드하면 자동 입력 · R2에 직접 올린 파일은 주소(https://music.rebroni.com/media/…)를 붙여넣기" value="${escAttr(t.audioUrl || "")}">
    <input type="hidden" class="t-audio-path" value="${escAttr(t.audioPath || "")}">
    <div class="t-light hidden">
      <span class="muted t-light-status"></span>
      <button class="btn small t-light-make hidden">빛 파일 만들기</button>
    </div>
    <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
      <input type="checkbox" class="t-unlisted" style="width:auto;" ${t.unlisted ? "checked" : ""}>
      비발매 (게임/비공개용) — 사이트 공개 목록에 노출하지 않음
    </label>
    <details class="t-bg">
      <summary>빛으로 보기 배경 (선택 · 비워 두면 앨범 배경) <span class="t-bg-count"></span></summary>
      <div class="t-bg-box"></div>
    </details>
  `;
  const bgCount = div.querySelector(".t-bg-count");
  div._bg = makeBgEditor(div.querySelector(".t-bg-box"), n => { bgCount.textContent = n ? `— ${n}개` : ""; });
  div._bg.set(t.lumenBg);
  div._light = t.light && t.light.url ? { url: t.light.url, path: t.light.path || "", src: t.light.src || "", d: t.light.d || 0 } : null;
  div.querySelector(".t-light-make").addEventListener("click", e => {
    e.preventDefault();
    makeLight(div);
  });
  div.querySelector(".t-del").addEventListener("click", async e => {
    e.preventDefault();
    const audioPath = div.querySelector(".t-audio-path").value.trim();
    if (audioPath) {
      if (!confirm("이 곡의 음원 파일도 저장소에서 함께 삭제됩니다. 진행할까요?")) return;
      try {
        await deleteAudioFile(audioPath);
      } catch (err) {
        setStatus("edit-status", "음원 파일 삭제 실패: " + err.message, "err");
        return;
      }
    }
    div._bg.paths().forEach(path => removedLumenPaths.add(path)); // 곡과 함께 뺀 배경·빛 파일은 [저장] 후 삭제
    if (div._light?.path) removedLumenPaths.add(div._light.path);
    div.remove();
    renumberTracks();
  });

  // ----- 음원 업로드 / URL 복사 / 음원 삭제 -----
  const audioFile = div.querySelector(".t-audio-file");
  const audioUrlEl = div.querySelector(".t-audio-url");
  const audioPathEl = div.querySelector(".t-audio-path");
  const audioStatus = div.querySelector(".t-audio-status");
  const btnCopy = div.querySelector(".t-audio-copy");
  const btnAudioDel = div.querySelector(".t-audio-del");

  function syncAudioButtons() {
    const has = !!audioUrlEl.value.trim();
    btnCopy.classList.toggle("hidden", !has);
    btnAudioDel.classList.toggle("hidden", !has);
  }

  div.querySelector(".t-audio-upload").addEventListener("click", e => {
    e.preventDefault();
    audioFile.click();
  });

  audioFile.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!AUDIO_TYPES[ext]) {
      audioStatus.textContent = "mp3 · wav · opus · ogg · m4a · aac 파일만 업로드할 수 있습니다.";
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      audioStatus.textContent = `파일이 20MB를 초과합니다 (${Math.round(file.size / 1024 / 1024)}MB).`;
      return;
    }
    const slug = slugify(file.name.replace(/\.[^.]+$/, ""))
      || slugify(div.querySelector(".t-title").value);
    if (!slug) {
      audioStatus.textContent = "영문 슬러그를 만들 수 없습니다. 파일명 또는 곡 제목에 영문을 포함하세요.";
      return;
    }

    try {
      audioStatus.textContent = `업로드 중… (${await storageLabel()})`;
      const { url, path } = await mediaUpload(`tracks/${slug}.${ext}`, file, AUDIO_TYPES[ext]);
      const oldPath = audioPathEl.value.trim();
      retireAudioPath(oldPath, path);
      audioUrlEl.value = url;
      audioPathEl.value = path;
      syncAudioButtons();
      audioStatus.textContent = `업로드 완료 (${Math.round(file.size / 1024)}KB · ${await storageLabel()})`;
      setStatus("edit-status", "음원 업로드 완료. 빛 파일을 만드는 중입니다 — 끝나면 [저장]하세요.", "ok");
      makeLight(div, await file.arrayBuffer()); // 새 음원의 빛 파일 (올린 파일을 그대로 듣는다)
    } catch (err) {
      audioStatus.textContent = "";
      setStatus("edit-status", "음원 업로드 실패: " + err.message, "err");
    }
  });

  // 주소를 직접 붙여넣은 경우 (R2 대시보드에서 올린 파일 등)
  audioUrlEl.addEventListener("change", () => {
    const url = audioUrlEl.value.trim();
    const newPath = audioPathFromUrl(url);
    const oldPath = audioPathEl.value.trim();
    const retired = retireAudioPath(oldPath, newPath);
    audioPathEl.value = newPath;
    syncAudioButtons();
    audioStatus.textContent = retired
      ? "주소 변경됨 — [저장]하면 기존 음원 파일은 삭제됩니다."
      : "주소 변경됨 — [저장]을 눌러야 반영됩니다.";
    if (url) makeLight(div); // 새 음원의 빛 파일 (주소에서 받아 듣는다)
    else showLight(div);
  });

  btnCopy.addEventListener("click", async e => {
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(audioUrlEl.value.trim());
      audioStatus.textContent = "URL 복사 완료.";
    } catch {
      audioStatus.textContent = "복사 실패 — URL을 직접 선택해 복사하세요.";
    }
  });

  btnAudioDel.addEventListener("click", async e => {
    e.preventDefault();
    if (!confirm("이 곡의 음원 파일을 저장소에서 삭제할까요?")) return;
    const path = audioPathEl.value.trim();
    try {
      await deleteAudioFile(path);
      audioUrlEl.value = "";
      audioPathEl.value = "";
      syncAudioButtons();
      audioStatus.textContent = path ? "음원 삭제 완료." : "URL을 제거했습니다.";
      showLight(div);
      setStatus("edit-status", "음원 삭제 완료. [저장]을 눌러야 앨범에 반영됩니다.", "ok");
    } catch (err) {
      setStatus("edit-status", "음원 삭제 실패: " + err.message, "err");
    }
  });
  div.querySelector(".t-up").addEventListener("click", e => {
    e.preventDefault();
    const prev = div.previousElementSibling;
    if (prev) div.parentNode.insertBefore(div, prev);
    renumberTracks();
  });
  div.querySelector(".t-down").addEventListener("click", e => {
    e.preventDefault();
    const next = div.nextElementSibling;
    if (next) div.parentNode.insertBefore(next, div);
    renumberTracks();
  });
  $("tracks").appendChild(div);
  showLight(div);
}

function renumberTracks() {
  document.querySelectorAll("#tracks .track-item").forEach((el, i) => {
    el.querySelector(".no").textContent = `Track ${i + 1}`;
  });
}

function collectForm() {
  const id = $("f-id").value.trim();
  const title = $("f-title").value.trim();
  const ordinal = $("f-ordinal").value.trim();
  const release = $("f-release").value.trim();
  if (!id) throw new Error("앨범 ID는 필수입니다.");
  if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error("앨범 ID는 영문/숫자/-/_ 만 사용하세요.");
  if (!title) throw new Error("앨범 타이틀은 필수입니다.");
  if (!ordinal) throw new Error("구분(ordinal)은 필수입니다.");
  if (!release) throw new Error("발매일은 필수입니다.");

  const tracks = [...document.querySelectorAll("#tracks .track-item")].map((el, i) => {
    const t = {
      no: i + 1,
      title: el.querySelector(".t-title").value.trim(),
      isrc: el.querySelector(".t-isrc").value.trim(),
      links: {}
    };
    const s = el.querySelector(".t-spotify").value.trim();
    const a = el.querySelector(".t-apple").value.trim();
    const y = el.querySelector(".t-youtube").value.trim();
    if (s) t.links.spotify = s;
    if (a) t.links.apple = a;
    if (y) t.links.youtube = y;
    const lko = el.querySelector(".t-lyrics-ko").value.trim();
    const len = el.querySelector(".t-lyrics-en").value.trim();
    if (lko || len) t.lyrics = { ko: lko, en: len };
    const audioUrl = el.querySelector(".t-audio-url").value.trim();
    const audioPath = el.querySelector(".t-audio-path").value.trim();
    if (audioUrl) t.audioUrl = audioUrl;
    if (audioPath) t.audioPath = audioPath;
    if (el.querySelector(".t-unlisted").checked) t.unlisted = true;
    const bg = el._bg.get();
    if (bg.length) t.lumenBg = bg;
    if (lightOk(el)) t.light = { ...el._light };
    return t;
  }).filter(t => t.title);

  const links = {};
  const sa = $("f-spotify-album").value.trim();
  const aa = $("f-apple-album").value.trim();
  const ya = $("f-youtube-album").value.trim();
  if (sa) links.spotify_album = sa;
  if (aa) links.apple_album = aa;
  if (ya) links.youtube_album = ya;
  KR_STREAMING.forEach(k => {
    const v = $(`f-${k}-album`).value.trim();
    if (v) links[`${k}_album`] = v;
  });
  for (const v of Object.values(links)) {
    if (!/^https?:\/\//i.test(v)) throw new Error(`스트리밍 링크는 https:// 로 시작해야 합니다: ${v}`);
  }

  const data = {
    ordinal,
    title,
    artist: $("f-artist").value.trim(),
    label: $("f-label").value.trim(),
    upload: $("f-upload").value.trim(),
    release,
    upc: $("f-upc").value.trim(),
    cover: $("f-cover").value.trim(),
    links,
    concept: {
      ko: $("f-concept-ko").value.trim(),
      en: $("f-concept-en").value.trim()
    },
    story: {
      ko: $("f-story-ko").value.trim(),
      en: $("f-story-en").value.trim()
    },
    tracks
    // 향후 커머스 연동 시: productId: "prod_xxx" 필드를 여기에 추가
  };
  const bg = albumBg.get();
  if (bg.length) data.lumenBg = bg;
  return { id, data };
}

$("btn-save").addEventListener("click", async () => {
  const btn = $("btn-save");
  try {
    if (lightJobs.size) {
      btn.disabled = true;
      setStatus("edit-status", "빛 파일을 만드는 중이라 끝나면 저장합니다…");
      while (lightJobs.size) await Promise.allSettled([...lightJobs]);
    }
    // 음원이 바뀌었거나 빠져 쓰지 않게 된 빛 파일 → 저장 후 삭제 (같은 파일을 아직 쓰면 남는다)
    for (const div of $("tracks").children) if (div._light?.path && !lightOk(div)) removedLumenPaths.add(div._light.path);
    const { id, data } = collectForm();
    if (!editingId) {
      const dup = await getDoc(doc(db, "albums", id));
      if (dup.exists()) throw new Error(`ID "${id}"가 이미 존재합니다.`);
    }
    btn.disabled = true;
    setStatus("edit-status", "저장 중…");
    await setDoc(doc(db, "albums", id), data);
    // 새 포맷으로 교체된 기존 음원 정리 (이 앨범에서 아직 쓰는 경로는 남김)
    const inUse = new Set(data.tracks.map(t => t.audioPath).filter(Boolean));
    for (const path of replacedAudioPaths) {
      if (inUse.has(path)) continue;
      try {
        await deleteAudioFile(path);
      } catch (err) {
        console.warn("기존 음원 삭제 실패:", path, err);
      }
    }
    replacedAudioPaths.clear();
    // 빛으로 보기 배경·빛 파일: 목록에서 뺀 파일과 저장에 들지 않은 업로드(제목 없는 곡 등)를 정리
    const bgInUse = new Set([...bgPathsOf(data.lumenBg), ...data.tracks.flatMap(t => [...bgPathsOf(t.lumenBg), t.light?.path].filter(Boolean))]);
    for (const path of new Set([...removedLumenPaths, ...uploadedLumenPaths])) {
      if (bgInUse.has(path)) continue;
      try {
        await deleteAudioFile(path);
      } catch (err) {
        console.warn("배경 파일 삭제 실패:", path, err);
      }
    }
    removedLumenPaths.clear();
    uploadedLumenPaths.clear();
    setStatus("edit-status", "저장 완료. 사이트에 바로 반영됩니다.", "ok");
    editingId = id;
    $("f-id").disabled = true;
    $("btn-delete").classList.remove("hidden");
    $("edit-title").textContent = `앨범 편집 — ${id}`;
  } catch (e) {
    setStatus("edit-status", "저장 실패: " + e.message, "err");
  } finally {
    btn.disabled = false;
  }
});

$("btn-delete").addEventListener("click", async () => {
  if (!editingId) return;
  if (!confirm(`앨범 "${editingId}"을(를) 삭제합니다. 등록된 음원·빛으로 보기 배경 파일도 저장소에서 함께 삭제되며, 되돌릴 수 없습니다. 진행할까요?`)) return;
  try {
    // 앨범에 등록된 음원 파일 Storage 정리
    const snap = await getDoc(doc(db, "albums", editingId));
    if (snap.exists()) {
      const tracks = snap.data().tracks || [];
      for (const t of tracks) {
        if (!t.audioPath) continue;
        try {
          await deleteAudioFile(t.audioPath);
        } catch (err) {
          console.warn("음원 삭제 실패:", t.audioPath, err);
        }
      }
      for (const path of [...bgPathsOf(snap.data().lumenBg), ...tracks.flatMap(t => [...bgPathsOf(t.lumenBg), t.light?.path].filter(Boolean))]) {
        try {
          await deleteAudioFile(path);
        } catch (err) {
          console.warn("배경 파일 삭제 실패:", path, err);
        }
      }
    }
    await discardBgUploads();
    await deleteDoc(doc(db, "albums", editingId));
    showHome();
    await refreshList();
    setStatus("list-status", `앨범 "${editingId}" 삭제 완료.`, "ok");
    editingId = null;
  } catch (e) {
    setStatus("edit-status", "삭제 실패: " + e.message, "err");
  }
});

// ---------- 방명록 관리 ----------
$("btn-load-gb").addEventListener("click", loadGuestbookAdmin);

async function loadGuestbookAdmin() {
  const listEl = $("admin-gb-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  try {
    const q = query(collection(db, "guestbook"), orderBy("createdAt", "desc"), limit(200));
    const snap = await getDocs(q);
    if (snap.empty) {
      listEl.innerHTML = '<p class="muted">방명록이 비어 있습니다.</p>';
      return;
    }
    listEl.innerHTML = "";
    snap.docs.forEach(d => {
      const x = d.data();
      const row = document.createElement("div");
      row.className = "album-row";
      row.innerHTML = `
        <div class="t">
          <strong>${esc(x.name || "")}</strong>
          ${x.deleted ? '<span style="color:var(--danger); font-size:12px;"> (작성자 삭제됨)</span>' : ""}
          <small>${esc((x.createdAt || "").slice(0, 16).replace("T", " "))} — ${esc(x.message || "")}</small>
        </div>
        <button class="btn small danger" data-gbdel="${esc(d.id)}">삭제</button>
      `;
      listEl.appendChild(row);
    });
    listEl.querySelectorAll("[data-gbdel]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!confirm("이 메시지를 영구 삭제할까요?")) return;
        try {
          await deleteDoc(doc(db, "guestbook", btn.getAttribute("data-gbdel")));
          setStatus("gb-admin-status", "삭제 완료.", "ok");
          await loadGuestbookAdmin();
        } catch (e) {
          setStatus("gb-admin-status", "삭제 실패: " + e.message, "err");
        }
      });
    });
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("gb-admin-status", "로드 실패: " + e.message, "err");
  }
}

// ---------- 구독자 관리 ----------
let subscriberEmails = [];

$("btn-load-subs").addEventListener("click", async () => {
  const listEl = $("admin-subs-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  try {
    const snap = await getDocs(query(collection(db, "subscribers"), orderBy("createdAt", "desc")));
    subscriberEmails = snap.docs.map(d => d.data().email).filter(Boolean);
    if (!subscriberEmails.length) {
      listEl.innerHTML = '<p class="muted">아직 구독자가 없습니다.</p>';
      $("btn-copy-subs").disabled = true;
      return;
    }
    listEl.innerHTML = `
      <p class="muted" style="margin-top:10px;">총 ${subscriberEmails.length}명</p>
      <textarea readonly style="min-height:120px; font-family:monospace; font-size:12px;">${esc(subscriberEmails.join("\n"))}</textarea>
    `;
    $("btn-copy-subs").disabled = false;
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("subs-admin-status", "로드 실패: " + e.message, "err");
  }
});

$("btn-copy-subs").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(subscriberEmails.join("\n"));
    setStatus("subs-admin-status", `이메일 ${subscriberEmails.length}건 복사 완료. STIBEE/Mailchimp 등에 붙여넣으세요.`, "ok");
  } catch (e) {
    setStatus("subs-admin-status", "복사 실패 — 목록을 직접 선택해 복사하세요.", "err");
  }
});

// ---------- 창작 노트 (Creator's Journal) ----------
// notes/{autoId}: { title, body(일반 텍스트 사본), html(서식 본문), media[](첨부 Storage 경로),
//                   date(YYYY-MM-DD), tags[], albumId, published, createdAt, updatedAt }
let notesCache = [];
let editingNoteId = null; // null = 새 노트
let noteSnapshot = "";    // 저장하지 않은 변경 감지용

function todayLocal() {
  return new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD (로컬 시간대)
}

// 기록일 내림차순(최신이 위), 같은 날은 작성 시각 내림차순
function sortNotes(notes) {
  return notes.sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
    || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

async function refreshNotes() {
  const listEl = $("note-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  setStatus("note-list-status", "");
  try {
    const snap = await getDocs(collection(db, "notes"));
    notesCache = sortNotes(snap.docs.map(d => ({ ...d.data(), id: d.id })));
    renderNotes();
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("note-list-status", "노트 로드 실패: " + e.message +
      " (firestore.rules에 notes 규칙을 게시했는지 확인하세요)", "err");
  }
}

function renderNotes() {
  const listEl = $("note-list");
  const q = $("note-filter").value.trim().toLowerCase();
  const items = q
    ? notesCache.filter(n => [n.title, n.body, (n.tags || []).join(" ")].join(" ").toLowerCase().includes(q))
    : notesCache;
  if (!notesCache.length) {
    listEl.innerHTML = '<p class="muted">아직 노트가 없습니다. [+ 새 노트]로 첫 아이디어를 기록하세요.</p>';
    return;
  }
  if (!items.length) {
    listEl.innerHTML = '<p class="muted">검색 결과가 없습니다.</p>';
    return;
  }
  listEl.innerHTML = "";
  items.forEach(n => {
    const album = albumCache.find(a => a.id === n.albumId);
    const meta = [
      n.date || "-",
      album ? album.title : (n.albumId || ""),
      (n.tags || []).map(t => "#" + t).join(" ")
    ].filter(Boolean).join(" · ");
    const preview = String(n.body || "").replace(/\s+/g, " ").slice(0, 80);
    const row = document.createElement("div");
    row.className = "album-row";
    row.innerHTML = `
      <div class="t">
        <strong>${esc(n.title || "(제목 없음)")}</strong>
        <span class="badge ${n.published ? "pub" : ""}">${n.published ? "공개" : "비공개"}</span>
        <small>${esc(meta)}</small>
        <small>${esc(preview)}${String(n.body || "").length > 80 ? "…" : ""}</small>
      </div>
      <button class="btn small" data-note="${esc(n.id)}">편집</button>
    `;
    listEl.appendChild(row);
  });
  listEl.querySelectorAll("[data-note]").forEach(btn => {
    btn.addEventListener("click", () => openNote(btn.getAttribute("data-note")));
  });
}

$("note-filter").addEventListener("input", renderNotes);
$("btn-new-note").addEventListener("click", () => openNote(null));

function fillAlbumOptions(selected, selectId = "n-album") {
  const sel = $(selectId);
  sel.innerHTML = '<option value="">— 없음 —</option>' + albumCache
    .map(a => `<option value="${esc(a.id)}">${esc(a.ordinal || a.id)} · ${esc(a.title || "")}</option>`)
    .join("");
  // 삭제된 앨범을 가리키는 노트·영상도 값이 사라지지 않도록 유지
  if (selected && !albumCache.some(a => a.id === selected)) {
    sel.insertAdjacentHTML("beforeend", `<option value="${esc(selected)}">${esc(selected)} (삭제된 앨범)</option>`);
  }
  sel.value = selected || "";
}

// ----- 서식 편집기 (본문) -----
const editor = $("n-body");
let savedRange = null;          // 툴바·색상 선택 창을 누르는 동안 잃어버리는 선택 영역 보관
const sessionUploads = new Set(); // 이 편집 중에 올린 파일 — 저장하지 않고 나가면 Storage에서 정리

document.execCommand("defaultParagraphSeparator", false, "p"); // Enter → <p> 문단

document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  if (sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    savedRange = sel.getRangeAt(0).cloneRange();
  }
});

function restoreSelection() {
  editor.focus();
  const sel = getSelection();
  sel.removeAllRanges();
  if (savedRange && editor.contains(savedRange.commonAncestorContainer)) {
    sel.addRange(savedRange);
  } else { // 커서 위치가 없으면 본문 끝에
    const r = document.createRange();
    r.selectNodeContents(editor);
    r.collapse(false);
    sel.addRange(r);
  }
}

function exec(cmd, value = null) {
  restoreSelection();
  document.execCommand(cmd, false, value);
}

function applyColor(color) {
  restoreSelection();
  document.execCommand("styleWithCSS", false, true); // <font> 대신 <span style="color">로 저장
  document.execCommand("foreColor", false, color);
  document.execCommand("styleWithCSS", false, false);
}

// 편집 화면에서만 쓰는 장치: 사진/음원 블록은 통째로 다루고, 설명만 편집 + 삭제 버튼
function decorateEditor() {
  editor.querySelectorAll("figure").forEach(fig => {
    fig.contentEditable = "false";
    if (!fig.querySelector("figcaption")) fig.appendChild(document.createElement("figcaption"));
    fig.querySelector("figcaption").contentEditable = "true";
    fig.querySelector("audio")?.setAttribute("controls", "");
    // 유튜브 블록은 편집 중에는 썸네일만 보여줌 (공개 페이지에서 플레이어로 표시)
    if (fig.dataset.kind === "youtube" && !fig.querySelector("img") && fig.dataset.id) {
      fig.insertAdjacentHTML("afterbegin", `<img src="${escAttr(thumbUrl(fig.dataset.id))}" alt="">`);
    }
    if (!fig.querySelector(".fig-del")) {
      fig.insertAdjacentHTML("afterbegin", '<button type="button" class="btn small danger fig-del" style="float:right;">✕ 빼기</button>');
    }
  });
}

editor.addEventListener("click", e => {
  const del = e.target.closest(".fig-del");
  if (!del) return;
  e.preventDefault();
  del.closest("figure").remove();
});

// 툴바 버튼을 눌러도 본문의 선택 영역이 풀리지 않도록
$("rte-toolbar").addEventListener("mousedown", e => {
  if (e.target.closest("button")) e.preventDefault();
});
$("rte-toolbar").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.cmd) exec(b.dataset.cmd);
  else if (b.dataset.color) applyColor(b.dataset.color);
  else if (b.dataset.block) {
    restoreSelection();
    const cur = String(document.queryCommandValue("formatBlock") || "").toUpperCase();
    document.execCommand("formatBlock", false, cur === b.dataset.block ? "P" : b.dataset.block);
  }
});
$("rte-color").addEventListener("input", e => applyColor(e.target.value));

$("rte-link").addEventListener("click", () => {
  const url = prompt("링크 주소를 입력하세요 (https://…)");
  if (!url) return;
  if (!/^https?:\/\//i.test(url.trim())) return alert("https:// 로 시작하는 주소를 입력하세요.");
  restoreSelection();
  if (getSelection().isCollapsed) {
    document.execCommand("insertHTML", false, `<a href="${escAttr(url.trim())}">${esc(url.trim())}</a>`);
  } else {
    document.execCommand("createLink", false, url.trim());
  }
});

// 권한 오류일 때: 규칙 재게시 안내
function rulesHint(err) {
  return /permission|unauthorized/i.test(String(err.code || err.message))
    ? " (Firebase Console에서 firestore.rules · storage.rules 최신본을 게시했는지 확인하세요)"
    : "";
}

// ----- 사진 / 음원 스케치 첨부 -----
function journalPathPrefix() {
  return `journal/${editingNoteId || "draft"}-${Date.now()}`;
}

async function uploadJournalImage(file) {
  if (!file.type.startsWith("image/")) throw new Error("이미지 파일이 아닙니다.");
  let blob = file;
  let ext = "jpg";
  let contentType = "image/jpeg";
  if (file.type === "image/gif") { // 움직이는 GIF는 변환하지 않고 그대로
    if (file.size > 10 * 1024 * 1024) throw new Error("GIF는 10MB 이하만 올릴 수 있습니다.");
    ext = "gif";
    contentType = "image/gif";
  } else {
    blob = await resizeImage(file, 1600, 0.85);
  }
  const path = `${journalPathPrefix()}.${ext}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, blob, { contentType });
  sessionUploads.add(path);
  return getDownloadURL(storageRef);
}

async function uploadJournalAudio(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!AUDIO_TYPES[ext]) throw new Error("mp3 · wav · opus · ogg · m4a · aac 파일만 올릴 수 있습니다.");
  if (file.size > 20 * 1024 * 1024) throw new Error(`파일이 20MB를 초과합니다 (${Math.round(file.size / 1024 / 1024)}MB).`);
  const slug = slugify(file.name.replace(/\.[^.]+$/, ""));
  const path = `${journalPathPrefix()}${slug ? "-" + slug : ""}.${ext}`;
  const storageRef = ref(storage, path);
  await uploadBytes(storageRef, file, { contentType: AUDIO_TYPES[ext] });
  sessionUploads.add(path);
  return getDownloadURL(storageRef);
}

function insertFigure(html) {
  restoreSelection();
  document.execCommand("insertHTML", false, html + "<p><br></p>");
  decorateEditor();
}

async function attachFiles(files) {
  for (const file of files) {
    const isAudio = file.type.startsWith("audio/") || AUDIO_TYPES[(file.name.split(".").pop() || "").toLowerCase()];
    $("rte-status").textContent = `${file.name} 올리는 중…`;
    try {
      if (isAudio) {
        const url = await uploadJournalAudio(file);
        insertFigure(`<figure data-kind="audio"><audio controls preload="none" src="${escAttr(url)}"></audio>` +
          `<figcaption>${esc(file.name.replace(/\.[^.]+$/, ""))}</figcaption></figure>`);
      } else {
        const url = await uploadJournalImage(file);
        insertFigure(`<figure data-kind="image"><img src="${escAttr(url)}" alt=""><figcaption></figcaption></figure>`);
      }
      $("rte-status").textContent = `${file.name} 첨부 완료. [저장]을 눌러야 노트에 반영됩니다.`;
    } catch (err) {
      $("rte-status").textContent = `${file.name}: ${err.message}${rulesHint(err)}`;
    }
  }
}

$("rte-image").addEventListener("click", () => $("rte-image-file").click());
$("rte-youtube").addEventListener("click", () => {
  const url = prompt("유튜브 영상 주소를 붙여넣으세요 (일반 영상·Shorts 모두 가능)");
  if (!url) return;
  const yt = parseYouTube(url);
  if (!yt) return alert("유튜브 영상 주소를 알아볼 수 없습니다. 영상 페이지의 주소나 [공유] 링크를 붙여넣으세요.");
  insertFigure(`<figure data-kind="youtube" data-id="${yt.id}"${yt.isShort ? ' data-short="1"' : ""}>` +
    `<img src="${escAttr(thumbUrl(yt.id))}" alt=""><figcaption></figcaption></figure>`);
  $("rte-status").textContent = "유튜브 영상을 넣었습니다. 공개 페이지에서는 눌러서 재생됩니다.";
});
$("rte-audio").addEventListener("click", () => $("rte-audio-file").click());
$("rte-audio-file").accept = Object.keys(AUDIO_TYPES).map(e => "." + e).join(",") + ",audio/*";
["rte-image-file", "rte-audio-file"].forEach(id => $(id).addEventListener("change", e => {
  const files = [...(e.target.files || [])];
  e.target.value = "";
  attachFiles(files);
}));

// 붙여넣기: 이미지 파일은 업로드, 서식 있는 글은 허용된 서식만 남김
editor.addEventListener("paste", e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    attachFiles(files);
    return;
  }
  const html = e.clipboardData?.getData("text/html");
  if (html) {
    e.preventDefault();
    document.execCommand("insertHTML", false, sanitizeHtml(html));
    decorateEditor();
  }
});

// 끌어다 놓기: 놓은 위치에 사진/음원 첨부
editor.addEventListener("drop", e => {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  if (r) savedRange = r;
  attachFiles(files);
});

function readNoteForm() {
  const html = sanitizeHtml(editor.innerHTML);
  return {
    title: $("n-title").value.trim(),
    date: $("n-date").value.trim(),
    albumId: $("n-album").value,
    tags: $("n-tags").value.split(",").map(t => t.trim().replace(/^#/, "")).filter(Boolean),
    // 일반 텍스트 사본: 관리자 검색·미리보기용
    body: htmlToText(html),
    html,
    media: storagePathsIn(html),
    published: $("n-published").checked
  };
}

// Storage 파일 삭제 (이미 없는 파일은 무시)
async function deleteStoragePaths(paths) {
  for (const path of paths) {
    try {
      await deleteObject(ref(storage, path));
    } catch (err) {
      if (err.code !== "storage/object-not-found") console.warn("첨부 파일 삭제 실패:", path, err);
    }
  }
}

function openNote(noteId) {
  const n = noteId ? notesCache.find(x => x.id === noteId) : null;
  if (noteId && !n) {
    setStatus("note-list-status", "노트를 찾을 수 없습니다. 목록을 새로고침합니다.", "err");
    refreshNotes();
    return;
  }
  editingNoteId = noteId;
  sessionUploads.clear();
  savedRange = null;
  $("note-edit-title").textContent = n ? "노트 편집" : "새 노트";
  $("btn-note-delete").classList.toggle("hidden", !n);
  $("n-title").value = n?.title || "";
  $("n-date").value = n?.date || todayLocal();
  $("n-tags").value = (n?.tags || []).join(", ");
  // 서식 기능 이전에 쓴 노트는 일반 텍스트를 문단으로 변환해 불러옴
  editor.innerHTML = n?.html ? sanitizeHtml(n.html) : plainToHtml(n?.body || "");
  decorateEditor();
  $("n-published").checked = !!n?.published;
  $("rte-status").textContent = "";
  fillAlbumOptions(n?.albumId || "");
  noteSnapshot = JSON.stringify(readNoteForm());
  setStatus("note-edit-status", "");
  show("view-note");
  window.scrollTo(0, 0);
  $("n-title").focus();
}

function noteDirty() {
  return !$("view-note").classList.contains("hidden") && JSON.stringify(readNoteForm()) !== noteSnapshot;
}
window.addEventListener("beforeunload", e => {
  if (noteDirty()) e.preventDefault();
});

$("btn-note-cancel").addEventListener("click", async () => {
  if (noteDirty() && !confirm("저장하지 않은 변경 사항이 있습니다. 목록으로 돌아갈까요?")) return;
  // 저장하지 않은 첨부 파일 정리 (저장된 노트가 쓰는 파일은 남김)
  const saved = new Set(notesCache.find(x => x.id === editingNoteId)?.media || []);
  await deleteStoragePaths([...sessionUploads].filter(p => !saved.has(p)));
  sessionUploads.clear();
  showHome();
  renderNotes();
});

$("btn-note-save").addEventListener("click", async () => {
  const btn = $("btn-note-save");
  const data = readNoteForm();
  if (!data.title) return setStatus("note-edit-status", "제목은 필수입니다.", "err");
  if (!data.date) return setStatus("note-edit-status", "기록일은 필수입니다.", "err");
  if (!data.body && !data.media.length) return setStatus("note-edit-status", "본문을 입력하거나 사진·음원을 첨부하세요.", "err");

  btn.disabled = true;
  setStatus("note-edit-status", "저장 중…");
  try {
    const now = new Date().toISOString();
    const prev = editingNoteId ? notesCache.find(x => x.id === editingNoteId) : null;
    if (editingNoteId) {
      await setDoc(doc(db, "notes", editingNoteId), {
        ...data,
        createdAt: prev?.createdAt || now,
        updatedAt: now
      });
    } else {
      const created = await addDoc(collection(db, "notes"), { ...data, createdAt: now, updatedAt: now });
      editingNoteId = created.id;
      $("note-edit-title").textContent = "노트 편집";
      $("btn-note-delete").classList.remove("hidden");
    }
    // 본문에서 빠진 사진/음원 파일 정리
    const keep = new Set(data.media);
    await deleteStoragePaths([...new Set([...(prev?.media || []), ...sessionUploads])].filter(p => !keep.has(p)));
    sessionUploads.clear();
    noteSnapshot = JSON.stringify(data);
    await refreshNotes();
    setStatus("note-edit-status",
      data.published ? "저장 완료. Journal 페이지에 공개되었습니다." : "저장 완료 (비공개).", "ok");
  } catch (e) {
    setStatus("note-edit-status", "저장 실패: " + e.message + rulesHint(e), "err");
  } finally {
    btn.disabled = false;
  }
});

$("btn-note-delete").addEventListener("click", async () => {
  if (!editingNoteId) return;
  if (!confirm("이 노트를 삭제합니다. 첨부한 사진·음원도 함께 삭제되며 되돌릴 수 없습니다. 진행할까요?")) return;
  try {
    const prev = notesCache.find(x => x.id === editingNoteId);
    await deleteDoc(doc(db, "notes", editingNoteId));
    await deleteStoragePaths([...new Set([...(prev?.media || []), ...sessionUploads])]);
    sessionUploads.clear();
    editingNoteId = null;
    showHome();
    await refreshNotes();
    setStatus("note-list-status", "노트 삭제 완료.", "ok");
  } catch (e) {
    setStatus("note-edit-status", "삭제 실패: " + e.message, "err");
  }
});

// ---------- 영상 (YouTube Videos) ----------
// videos/{youtubeId}: { youtubeId, title, kind(album|unreleased|etc), albumId, track, date(YYYY-MM-DD),
//                       description, isShort, published, createdAt, updatedAt }
const KIND_LABEL = { album: "앨범곡", unreleased: "미발매곡", etc: "기타 영상" };
let videosCache = [];
let editingVideoId = null; // null = 새 영상
let videoSnapshot = "";

function sortVideos(list) {
  return list.sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
    || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

async function refreshVideos() {
  const listEl = $("video-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  setStatus("video-list-status", "");
  fillAlbumOptions($("bulk-album").value, "bulk-album");
  try {
    const snap = await getDocs(collection(db, "videos"));
    videosCache = sortVideos(snap.docs.map(d => ({ ...d.data(), id: d.id })));
    renderVideos();
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("video-list-status", "영상 로드 실패: " + e.message + rulesHint(e), "err");
  }
}

function renderVideos() {
  const listEl = $("video-list");
  const q = $("video-filter").value.trim().toLowerCase();
  const items = q
    ? videosCache.filter(v => [v.title, v.track, v.description].join(" ").toLowerCase().includes(q))
    : videosCache;
  if (!videosCache.length) {
    listEl.innerHTML = '<p class="muted">아직 등록된 영상이 없습니다. 위에 유튜브 주소를 붙여넣고 [가져오기]를 누르세요.</p>';
    return;
  }
  if (!items.length) {
    listEl.innerHTML = '<p class="muted">검색 결과가 없습니다.</p>';
    return;
  }
  listEl.innerHTML = "";
  items.forEach(v => {
    const album = albumCache.find(a => a.id === v.albumId);
    const meta = [v.date, KIND_LABEL[v.kind] || v.kind, v.isShort ? "Shorts" : "", album?.title || "", v.track]
      .filter(Boolean).join(" · ");
    const row = document.createElement("div");
    row.className = "vid-row";
    row.innerHTML = `
      <img src="${escAttr(thumbUrl(v.id, "mqdefault"))}" alt="" loading="lazy">
      <div class="t">
        <strong>${esc(v.title || "(제목 없음)")}</strong>
        <small>${esc(meta)} <span class="badge ${v.published ? "pub" : ""}">${v.published ? "공개" : "비공개"}</span></small>
      </div>
      <button class="btn small" data-video="${esc(v.id)}">편집</button>
    `;
    listEl.appendChild(row);
  });
  listEl.querySelectorAll("[data-video]").forEach(btn => {
    btn.addEventListener("click", () => openVideo(btn.getAttribute("data-video")));
  });
}

$("video-filter").addEventListener("input", renderVideos);
$("btn-new-video").addEventListener("click", () => openVideo(null));

// ----- 여러 개 한 번에 추가 -----
$("btn-bulk-add").addEventListener("click", async () => {
  const btn = $("btn-bulk-add");
  const lines = $("bulk-urls").value.split(/\s+/).map(x => x.trim()).filter(Boolean);
  if (!lines.length) return setStatus("bulk-status", "유튜브 주소를 한 줄에 하나씩 붙여넣으세요.", "err");

  const kind = $("bulk-kind").value;
  const albumId = $("bulk-album").value;
  const published = $("bulk-published").checked;
  const seen = new Set(videosCache.map(v => v.id));
  const added = [], skipped = [], invalid = [], failed = [];
  let untitled = 0; // 제목을 못 가져와 임시 제목이 들어간 영상 수

  btn.disabled = true;
  try {
    for (const line of lines) {
      const yt = parseYouTube(line);
      if (!yt) { invalid.push(line); continue; }
      if (seen.has(yt.id)) { skipped.push(yt.id); continue; }
      seen.add(yt.id);
      setStatus("bulk-status", `가져오는 중… (${added.length + 1}) ${yt.id}`);
      let title = await fetchYouTubeTitle(yt.id);
      if (!title) {
        title = `YouTube ${yt.id}`;
        untitled++;
      }
      const now = new Date().toISOString();
      try {
        await setDoc(doc(db, "videos", yt.id), {
          youtubeId: yt.id, title, kind, albumId, track: "", date: todayLocal(),
          description: "", isShort: yt.isShort, published, createdAt: now, updatedAt: now
        });
        added.push(title);
      } catch (e) {
        failed.push(`${yt.id} (${e.message}${rulesHint(e)})`);
      }
    }
    const msg = [
      added.length ? `${added.length}개 추가` : "",
      skipped.length ? `이미 있는 영상 ${skipped.length}개 건너뜀` : "",
      invalid.length ? `알아볼 수 없는 주소 ${invalid.length}개: ${invalid.join(", ")}` : "",
      failed.length ? `실패 ${failed.length}개: ${failed.join(", ")}` : ""
    ].filter(Boolean).join(" · ");
    setStatus("bulk-status", msg + (untitled ? ` — 제목을 못 가져온 ${untitled}개는 'YouTube …'로 들어갔으니 [편집]에서 고쳐주세요.` : ""),
      invalid.length || failed.length ? "err" : "ok");
    if (added.length) $("bulk-urls").value = invalid.join("\n");
    await refreshVideos();
  } finally {
    btn.disabled = false;
  }
});

// ----- 영상 1개 추가/편집 -----
function readVideoForm() {
  return {
    title: $("v-title").value.trim(),
    kind: $("v-kind").value,
    albumId: $("v-album").value,
    track: $("v-track").value.trim(),
    date: $("v-date").value.trim(),
    description: $("v-desc").value.trim(),
    isShort: $("v-short").checked,
    published: $("v-published").checked
  };
}

function updateVideoPreview() {
  const yt = parseYouTube($("v-url").value);
  const img = $("v-preview");
  img.classList.toggle("hidden", !yt);
  if (yt) img.src = thumbUrl(yt.id);
  return yt;
}

function fillTrackSuggestions() {
  const album = albumCache.find(a => a.id === $("v-album").value);
  $("v-track-list").innerHTML = (album?.tracks || [])
    .map(t => `<option value="${escAttr(t.title || "")}"></option>`).join("");
}

$("v-url").addEventListener("input", () => {
  const yt = updateVideoPreview();
  if (yt?.isShort) $("v-short").checked = true;
});
$("v-album").addEventListener("change", fillTrackSuggestions);

$("btn-video-fetch").addEventListener("click", async () => {
  const yt = updateVideoPreview();
  if (!yt) return setStatus("video-edit-status", "유튜브 주소를 알아볼 수 없습니다.", "err");
  setStatus("video-edit-status", "제목 가져오는 중…");
  const title = await fetchYouTubeTitle(yt.id);
  if (title) {
    $("v-title").value = title;
    setStatus("video-edit-status", "제목을 가져왔습니다.", "ok");
  } else {
    setStatus("video-edit-status", "제목을 가져오지 못했습니다. 직접 입력하세요.", "err");
  }
});

function openVideo(videoId) {
  const v = videoId ? videosCache.find(x => x.id === videoId) : null;
  if (videoId && !v) {
    setStatus("video-list-status", "영상을 찾을 수 없습니다. 목록을 새로고침합니다.", "err");
    refreshVideos();
    return;
  }
  editingVideoId = videoId;
  $("video-edit-title").textContent = v ? "영상 편집" : "영상 추가";
  $("btn-video-delete").classList.toggle("hidden", !v);
  $("v-url").value = v ? `https://youtu.be/${v.id}` : "";
  $("v-url").disabled = !!v;
  $("btn-video-fetch").classList.toggle("hidden", !!v);
  $("v-title").value = v?.title || "";
  $("v-kind").value = v?.kind || "album";
  fillAlbumOptions(v?.albumId || "", "v-album");
  fillTrackSuggestions();
  $("v-track").value = v?.track || "";
  $("v-date").value = v?.date || todayLocal();
  $("v-desc").value = v?.description || "";
  $("v-short").checked = !!v?.isShort;
  $("v-published").checked = v ? !!v.published : true;
  updateVideoPreview();
  videoSnapshot = JSON.stringify(readVideoForm()) + $("v-url").value;
  setStatus("video-edit-status", "");
  show("view-video");
  window.scrollTo(0, 0);
  (v ? $("v-title") : $("v-url")).focus();
}

$("btn-video-cancel").addEventListener("click", () => {
  if (JSON.stringify(readVideoForm()) + $("v-url").value !== videoSnapshot
    && !confirm("저장하지 않은 변경 사항이 있습니다. 목록으로 돌아갈까요?")) return;
  showHome();
  renderVideos();
});

$("btn-video-save").addEventListener("click", async () => {
  const btn = $("btn-video-save");
  const yt = editingVideoId ? { id: editingVideoId } : parseYouTube($("v-url").value);
  const data = readVideoForm();
  if (!yt) return setStatus("video-edit-status", "유튜브 주소를 알아볼 수 없습니다.", "err");
  if (!data.title) return setStatus("video-edit-status", "제목은 필수입니다.", "err");
  if (!data.date) return setStatus("video-edit-status", "게시일은 필수입니다.", "err");

  btn.disabled = true;
  setStatus("video-edit-status", "저장 중…");
  try {
    const prev = videosCache.find(x => x.id === yt.id);
    if (!editingVideoId && prev) throw new Error("이미 등록된 영상입니다. 목록에서 [편집]하세요.");
    const now = new Date().toISOString();
    await setDoc(doc(db, "videos", yt.id), {
      youtubeId: yt.id,
      ...data,
      createdAt: prev?.createdAt || now,
      updatedAt: now
    });
    editingVideoId = yt.id;
    $("video-edit-title").textContent = "영상 편집";
    $("btn-video-delete").classList.remove("hidden");
    $("v-url").disabled = true;
    $("btn-video-fetch").classList.add("hidden");
    videoSnapshot = JSON.stringify(data) + $("v-url").value;
    await refreshVideos();
    setStatus("video-edit-status",
      data.published ? "저장 완료. Videos 페이지에 공개되었습니다." : "저장 완료 (비공개).", "ok");
  } catch (e) {
    setStatus("video-edit-status", "저장 실패: " + e.message + rulesHint(e), "err");
  } finally {
    btn.disabled = false;
  }
});

$("btn-video-delete").addEventListener("click", async () => {
  if (!editingVideoId) return;
  if (!confirm("이 영상을 사이트 목록에서 삭제할까요? (유튜브의 영상은 그대로 남습니다)")) return;
  try {
    await deleteDoc(doc(db, "videos", editingVideoId));
    editingVideoId = null;
    showHome();
    await refreshVideos();
    setStatus("video-list-status", "영상 삭제 완료.", "ok");
  } catch (e) {
    setStatus("video-edit-status", "삭제 실패: " + e.message, "err");
  }
});

// ---------- 명상 콘텐츠 (가이드 명상 · 스템) ----------
const MED_KIND = { guided: "가이드 명상", stem: "스템" };
const MED_ROLE = { drone: "바탕", pad: "패드", melody: "멜로디", texture: "질감" };
let medCache = [];
let editingMedId = null;       // null = 새 콘텐츠
let medSavedPath = "";         // 저장된 문서의 파일 경로
let medSessionUploads = [];    // 이번 편집에서 올린 파일 (저장하지 않고 나가면 정리)

async function refreshMeditate() {
  const listEl = $("med-list");
  listEl.innerHTML = '<p class="muted">불러오는 중…</p>';
  setStatus("med-list-status", "");
  storageLabel().then(l => { $("med-store").textContent = `현재 업로드 저장소: ${l}`; });
  try {
    const snap = await getDocs(collection(db, "meditate"));
    medCache = snap.docs.map(d => ({ ...d.data(), id: d.id }))
      .sort((a, b) => String(a.kind).localeCompare(String(b.kind)) || (a.order ?? 999) - (b.order ?? 999) || String(a.title).localeCompare(String(b.title)));
    renderMeditate();
  } catch (e) {
    listEl.innerHTML = "";
    setStatus("med-list-status", "명상 콘텐츠 로드 실패: " + e.message + rulesHint(e), "err");
  }
}

function fmtSec(sec) {
  sec = Math.round(Number(sec) || 0);
  return sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "";
}

function renderMeditate() {
  const listEl = $("med-list");
  if (!medCache.length) {
    listEl.innerHTML = '<p class="muted">아직 등록된 콘텐츠가 없습니다. [+ 콘텐츠 추가]로 가이드 명상 음성이나 스템을 올려 보세요.</p>';
    return;
  }
  listEl.innerHTML = medCache.map(m => {
    const meta = [MED_KIND[m.kind] || m.kind, m.kind === "stem" ? `${MED_ROLE[m.role] || m.role} · ${m.set || "default"}` : "",
      fmtSec(m.duration), m.path?.startsWith("r2:") ? "R2" : m.path ? "Firebase" : "외부 주소"].filter(Boolean).join(" · ");
    return `<div class="vid-row">
      <div class="t" style="flex:1;">
        <strong>${esc(m.title || "(제목 없음)")}</strong>
        <small>${esc(meta)} <span class="badge ${m.published ? "pub" : ""}">${m.published ? "공개" : "비공개"}</span></small>
      </div>
      <button class="btn small" data-med="${esc(m.id)}">편집</button>
    </div>`;
  }).join("");
  listEl.querySelectorAll("[data-med]").forEach(btn => btn.addEventListener("click", () => openMed(btn.getAttribute("data-med"))));
}

function syncMedKind() {
  const stem = $("m-kind").value === "stem";
  document.querySelectorAll(".m-stem-only").forEach(el => el.classList.toggle("hidden", !stem));
  document.querySelectorAll(".m-guided-only").forEach(el => el.classList.toggle("hidden", stem));
}

function readMedForm() {
  const kind = $("m-kind").value;
  const data = {
    kind,
    title: $("m-title").value.trim(),
    titleEn: $("m-title-en").value.trim(),
    description: kind === "guided" ? $("m-desc").value.trim() : "",
    url: $("m-url").value.trim(),
    path: $("m-path").value.trim(),
    role: kind === "stem" ? $("m-role").value : "",
    set: kind === "stem" ? ($("m-set").value.trim() || "default") : "",
    duration: Math.max(0, Math.round(Number($("m-duration").value) || 0)),
    published: $("m-published").checked
  };
  const order = $("m-order").value.trim();
  if (order !== "") data.order = Number(order);
  return data;
}

function openMed(id) {
  const m = id ? medCache.find(x => x.id === id) : null;
  editingMedId = id;
  medSavedPath = m?.path || "";
  medSessionUploads = [];
  $("med-edit-title").textContent = m ? "명상 콘텐츠 편집" : "명상 콘텐츠 추가";
  $("btn-med-delete").classList.toggle("hidden", !m);
  $("m-kind").value = m?.kind || "guided";
  $("m-role").value = m?.role || "pad";
  $("m-set").value = m?.set || "";
  $("m-title").value = m?.title || "";
  $("m-title-en").value = m?.titleEn || "";
  $("m-desc").value = m?.description || "";
  $("m-url").value = m?.url || "";
  $("m-path").value = m?.path || "";
  $("m-duration").value = m?.duration || "";
  $("m-order").value = m?.order ?? "";
  $("m-published").checked = m ? !!m.published : false;
  $("m-preview").src = m?.url || "";
  $("m-upload-status").textContent = "";
  syncMedKind();
  setStatus("med-edit-status", "");
  show("view-med");
  window.scrollTo(0, 0);
}

function detectDuration(src) {
  const a = new Audio();
  a.preload = "metadata";
  a.addEventListener("loadedmetadata", () => {
    if (isFinite(a.duration)) $("m-duration").value = Math.round(a.duration);
  }, { once: true });
  a.src = src;
}

$("btn-new-med").addEventListener("click", () => openMed(null));
$("m-kind").addEventListener("change", syncMedKind);
$("btn-med-upload").addEventListener("click", () => $("m-file").click());

$("m-file").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const st = $("m-upload-status");
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!AUDIO_TYPES[ext]) { st.textContent = "mp3 · wav · opus · ogg · m4a · aac 파일만 올릴 수 있습니다."; return; }
  if (file.size > 50 * 1024 * 1024) { st.textContent = `파일이 50MB를 초과합니다 (${Math.round(file.size / 1024 / 1024)}MB).`; return; }
  const slug = slugify(file.name.replace(/\.[^.]+$/, "")) || slugify($("m-title-en").value) || "audio";
  try {
    st.textContent = `업로드 중… (${await storageLabel()})`;
    const { url, path } = await uploadAudioFile(`meditate/${slug}-${Date.now().toString(36)}.${ext}`, file, AUDIO_TYPES[ext]);
    medSessionUploads.push(path);
    $("m-url").value = url;
    $("m-path").value = path;
    $("m-preview").src = url;
    if (!$("m-title").value.trim()) $("m-title").value = file.name.replace(/\.[^.]+$/, "");
    const local = URL.createObjectURL(file);
    detectDuration(local);
    st.textContent = `업로드 완료 (${Math.round(file.size / 1024)}KB · ${await storageLabel()}) — [저장]을 눌러야 반영됩니다.`;
  } catch (err) {
    st.textContent = "";
    setStatus("med-edit-status", "업로드 실패: " + err.message + rulesHint(err), "err");
  }
});

$("m-url").addEventListener("change", () => {
  const url = $("m-url").value.trim();
  $("m-path").value = audioPathFromUrl(url);
  $("m-preview").src = url;
  if (url) detectDuration(url);
});

async function cleanupMedUploads(keep) {
  for (const p of medSessionUploads) {
    if (p === keep) continue;
    try { await deleteAudioFile(p); } catch (err) { console.warn("업로드 정리 실패:", p, err); }
  }
  medSessionUploads = [];
}

$("btn-med-cancel").addEventListener("click", async () => {
  if (medSessionUploads.length && !confirm("저장하지 않은 업로드 파일은 삭제됩니다. 목록으로 돌아갈까요?")) return;
  await cleanupMedUploads(medSavedPath);
  $("m-preview").pause();
  showHome();
});

$("btn-med-save").addEventListener("click", async () => {
  const btn = $("btn-med-save");
  const data = readMedForm();
  if (!data.title) return setStatus("med-edit-status", "제목(한국어)은 필수입니다.", "err");
  if (!/^https:\/\//.test(data.url)) return setStatus("med-edit-status", "음원 파일을 업로드하거나 https:// 주소를 입력하세요.", "err");
  btn.disabled = true;
  setStatus("med-edit-status", "저장 중…");
  try {
    const now = new Date().toISOString();
    const prev = editingMedId ? medCache.find(x => x.id === editingMedId) : null;
    const payload = { ...data, createdAt: prev?.createdAt || now, updatedAt: now };
    if (editingMedId) await setDoc(doc(db, "meditate", editingMedId), payload);
    else editingMedId = (await addDoc(collection(db, "meditate"), payload)).id;
    // 파일을 바꿨으면 이전 파일과 이번에 올렸다가 안 쓰게 된 파일 정리
    if (medSavedPath && medSavedPath !== data.path) {
      try { await deleteAudioFile(medSavedPath); } catch (err) { console.warn("이전 파일 삭제 실패:", err); }
    }
    await cleanupMedUploads(data.path);
    medSavedPath = data.path;
    $("med-edit-title").textContent = "명상 콘텐츠 편집";
    $("btn-med-delete").classList.remove("hidden");
    await refreshMeditate();
    setStatus("med-edit-status", data.published ? "저장 완료. 명상 페이지에 공개되었습니다." : "저장 완료 (비공개).", "ok");
  } catch (e) {
    setStatus("med-edit-status", "저장 실패: " + e.message + rulesHint(e), "err");
  } finally {
    btn.disabled = false;
  }
});

$("btn-med-delete").addEventListener("click", async () => {
  if (!editingMedId) return;
  if (!confirm("이 콘텐츠와 음원 파일을 삭제할까요? 되돌릴 수 없습니다.")) return;
  try {
    await deleteDoc(doc(db, "meditate", editingMedId));
    await cleanupMedUploads(null);
    if (medSavedPath) await deleteAudioFile(medSavedPath).catch(err => console.warn(err));
    editingMedId = null;
    $("m-preview").pause();
    showHome();
    await refreshMeditate();
    setStatus("med-list-status", "삭제 완료.", "ok");
  } catch (e) {
    setStatus("med-edit-status", "삭제 실패: " + e.message, "err");
  }
});

// ---------- 커버 이미지 업로드 ----------
$("btn-upload-cover").addEventListener("click", e => {
  e.preventDefault();
  $("f-cover-file").click();
});

$("f-cover-file").addEventListener("change", async e => {
  const file = e.target.files?.[0];
  e.target.value = ""; // 같은 파일 재선택 가능하도록 리셋
  if (!file) return;

  const albumId = $("f-id").value.trim();
  if (!albumId) {
    setStatus("edit-status", "먼저 앨범 ID를 입력한 뒤 업로드하세요.", "err");
    return;
  }

  const statusEl = $("cover-upload-status");
  try {
    statusEl.textContent = "이미지 최적화 중…";
    const blob = await resizeImage(file, 1600, 0.85);

    statusEl.textContent = "업로드 중…";
    const path = `covers/${albumId}-${Date.now()}.jpg`;
    const storageRef = ref(storage, path);
    await uploadBytes(storageRef, blob, { contentType: "image/jpeg" });
    const url = await getDownloadURL(storageRef);

    $("f-cover").value = url;
    updateCoverPreview();
    statusEl.textContent = `업로드 완료 (${Math.round(blob.size / 1024)}KB)`;
    setStatus("edit-status", "커버 업로드 완료. [저장]을 눌러야 앨범에 반영됩니다.", "ok");
  } catch (err) {
    statusEl.textContent = "";
    setStatus("edit-status", "업로드 실패: " + err.message, "err");
  }
});

// 큰 이미지는 최대 변 기준으로 축소 후 JPEG 재인코딩 (트래픽/로딩 최적화)
async function resizeImage(file, maxSize, quality) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      b => b ? resolve(b) : reject(new Error("이미지 변환 실패")),
      "image/jpeg",
      quality
    );
  });
}

function updateCoverPreview() {
  const v = $("f-cover").value.trim();
  const img = $("cover-preview");
  if (!v) {
    img.classList.add("hidden");
    img.removeAttribute("src");
    return;
  }
  img.src = v; // 상대 파일명(같은 저장소)과 전체 URL 모두 동작
  img.classList.remove("hidden");
  img.onerror = () => img.classList.add("hidden");
}

$("f-cover").addEventListener("input", updateCoverPreview);

// ---------- 유틸 ----------
// 영문 슬러그화: 소문자-하이픈 (예: "City Vibe (Remix)" → "city-vibe-remix")
function slugify(s) {
  return String(s || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80) // R2 경로 길이 제한 안쪽으로
    .replace(/^-+|-+$/g, "");
}

function esc(s) {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function escAttr(s) { return esc(s); }

// 로컬 시험용(localhost에서만): 저장하지 않고 폼 채우기·읽기, 배경 업로드를 가짜로 바꿔 끼우기
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  window.__admin = { fillForm, collectForm, addTrackRow, shrinkImage, makeLight, makeMissingLights, lightJobs, setUpload: fn => { mediaUpload = fn; } };
}
