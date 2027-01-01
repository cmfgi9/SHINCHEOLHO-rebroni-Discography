// 관리자: 법구경 그림 카드('설연과 읽는 법구경') 올리기 — R2 sutra/dhp-<게송>-<언어>.webp
// admin.js와 따로 동작한다(같은 Firebase 앱을 공유). 카드(#view-sutra)는 앨범 목록(#view-list)이 보일 때만 보인다.
// 압축 파일(.zip)이나 이미지를 그대로 놓으면 파일 이름(verse<번호>-<순서>-<kr|en|zh|ja|source>.jpg)으로 게송과 언어를 알아낸다.
// 이미지는 브라우저에서 WebP로 줄이고, 한국어 카드로 작은 미리 보기(sm)도 만든다. 목록은 R2 파일 이름이 기준이다.
// 공개 날짜만 sutra/dhp-dates.json에 적는다: 새 게송은 [첫 게송 공개일]부터 하루에 하나씩(한국 시간 자정), 비우면 바로 공개.
import { firebaseConfig } from "./firebase-config.js";

const VER = "10.12.2";
const { initializeApp, getApps } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`);
const { getAuth, onAuthStateChanged } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-auth.js`);
const { getFirestore, doc, getDoc } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-firestore.js`);

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
let base = LOCAL ? "https://music.rebroni.com" : ""; // 로컬에서도 운영 R2에 올림 (관리자 인증 필요)
let getToken = () => auth.currentUser.getIdToken();

const $ = id => document.getElementById(id);
const LANGS = { kr: "한국어", en: "English", zh: "漢文", ja: "日本語", source: "출처" };
const NAME_RE = /(?:^|\/)verse0*(\d{1,3})-(?:\d+-)?(kr|en|zh|ja|source)\.(?:jpe?g|png|webp)$/i;
const MAX_ZIP = 300 * 1024 * 1024;

let isAdmin = false, loaded = false, busy = false;
let verses = {}, dates = {};

function setStatus(msg, cls = "") {
  const s = $("sutra-status");
  s.textContent = msg;
  s.className = "status " + cls;
}

async function api(method, path, body) {
  const res = await fetch(base + path, {
    method, body, cache: "no-store",
    headers: { Authorization: `Bearer ${await getToken()}`, ...(body ? { "Content-Type": body.type } : {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- 압축 파일 읽기 (외부 라이브러리 없이: 저장·deflate 방식만) ----------
async function unzip(file) {
  if (file.size > MAX_ZIP) throw new Error("압축 파일이 너무 큽니다 (최대 300MB). 나누어 올려 주세요.");
  const buf = await file.arrayBuffer(), v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("압축 파일을 읽지 못했습니다.");
  const out = [];
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("압축 파일이 손상되었습니다.");
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true);
    const at = v.getUint32(p + 42, true), name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (name.startsWith("__MACOSX/") || !NAME_RE.test(name)) {
      if (!name.endsWith("/") && !name.startsWith("__MACOSX/")) out.push({ name });
      continue;
    }
    if (method !== 0 && method !== 8) throw new Error(`지원하지 않는 압축 방식입니다: ${name}`);
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    const raw = new Blob([new Uint8Array(buf, from, size)]);
    out.push({ name, blob: method === 0 ? raw : await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() });
  }
  return out;
}

// 파일들 → { cards: [{ no, lang, blob }], skipped: [이름] }
async function collect(files) {
  const cards = new Map(), skipped = [];
  for (const f of files) {
    const list = /\.zip$/i.test(f.name) ? await unzip(f) : [{ name: f.name, blob: f }];
    for (const { name, blob } of list) {
      const m = name.match(NAME_RE), no = m && Number(m[1]);
      if (!m || !blob || no < 1 || no > 423) { skipped.push(name); continue; }
      const lang = m[2].toLowerCase();
      cards.set(`${no}-${lang}`, { no, lang, blob });
    }
  }
  return { cards: [...cards.values()].sort((a, b) => a.no - b.no), skipped };
}

async function shrink(blob, width, quality) {
  const bmp = await createImageBitmap(blob), w = Math.min(width, bmp.width), h = Math.round(bmp.height * w / bmp.width);
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const make = (type, q) => new Promise(r => c.toBlob(r, type, q));
  let out = await make("image/webp", quality);
  if (out?.type !== "image/webp") out = await make("image/jpeg", quality); // WebP를 못 만드는 브라우저
  if (!out) throw new Error("이미지 변환 실패");
  return out;
}

// ---------- 공개 날짜 ----------
const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const korDate = d => `${Number(d.slice(0, 4))}년 ${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
// 다음에 올릴 게송의 첫 공개일: 마지막 예약 다음 날, 지났거나 없으면 오늘
function nextDate() {
  const last = Object.values(dates).sort().at(-1), today = todayKst();
  return last && last >= today ? addDays(last, 1) : today;
}
async function saveDates(next) {
  await api("PUT", `/api/media?path=${encodeURIComponent("sutra/dhp-dates.json")}`, new Blob([JSON.stringify(next)], { type: "application/json" }));
  dates = next;
}
async function refresh() {
  const data = await api("GET", "/api/sutra-cards");
  verses = data.verses;
  dates = data.dates;
}

async function put(no, kind, blob) {
  const name = `dhp-${String(no).padStart(3, "0")}-${kind}.${blob.type === "image/webp" ? "webp" : "jpg"}`;
  const { url } = await api("PUT", `/api/media?path=${encodeURIComponent("sutra/" + name)}`, blob);
  (verses[no] ??= {})[kind] = url.split("/").pop();
}

async function upload(files) {
  if (busy || !files.length) return;
  busy = true;
  try {
    setStatus("파일을 읽는 중…");
    const { cards, skipped } = await collect(files);
    await refresh();   // 날짜 파일을 통째로 다시 쓰므로 지금 것을 먼저 읽는다
    if (!cards.length) throw new Error("알아볼 수 있는 카드가 없습니다. 파일 이름이 verse1-01-kr.jpg 같은 꼴인지 확인해 주세요.");
    const nos = [...new Set(cards.map(c => c.no))], again = nos.filter(n => verses[n]);
    const range = nos.length > 6 ? `${nos[0]}~${nos.at(-1)}번 가운데 ${nos.length}게송` : `${nos.join("·")}번 게송`;
    const fresh = nos.filter(n => !verses[n]), first = $("sutra-first").value, plan = { ...dates };
    fresh.forEach((n, i) => { if (first) plan[n] = addDays(first, i); else delete plan[n]; });
    const when = !fresh.length ? "" : !first ? "\n\n새 게송은 법구경 페이지에 바로 공개됩니다."
      : `\n\n공개: ${fresh[0]}번 ${korDate(first)}` + (fresh.length > 1 ? `부터 하루에 한 게송씩, 마지막 ${fresh.at(-1)}번은 ${korDate(plan[fresh.at(-1)])}` : "")
        + (first <= todayKst() ? " (오늘까지의 날짜는 바로 공개됩니다)" : "");
    if (!confirm(`${range}, 카드 ${cards.length}장을 올릴까요?` + when
      + (again.length ? `\n\n이미 카드가 있는 게송(${again.join("·")}번)은 새 그림으로 바뀌고, 공개 날짜는 그대로입니다.` : "")
      + (skipped.length ? `\n\n이름을 알아볼 수 없어 건너뛰는 파일: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? ` 등 ${skipped.length}개` : ""}` : ""))) {
      setStatus("올리지 않았습니다.");
      return;
    }
    if (fresh.length) await saveDates(plan);   // 그림보다 날짜를 먼저 적어야 예약한 게송이 먼저 보이지 않는다
    let done = 0;
    const failed = [], queue = [...cards];
    const work = async () => {
      for (let c; (c = queue.shift());) {
        try {
          if (c.lang === "kr") await put(c.no, "sm", await shrink(c.blob, 192, 0.8));
          await put(c.no, c.lang, await shrink(c.blob, 1080, 0.86));
        } catch (e) { failed.push(`${c.no}번 ${LANGS[c.lang]} (${e.message})`); }
        setStatus(`올리는 중… ${++done} / ${cards.length}`);
      }
    };
    await Promise.all([work(), work(), work()]);
    render();
    if (failed.length) setStatus(`${cards.length - failed.length}장을 올렸고, ${failed.length}장은 올리지 못했습니다: ${failed.join(", ")}. 같은 파일을 다시 올려 주세요.`, "err");
    else setStatus(`${cards.length}장을 올렸습니다. 공개 날짜가 된 게송은 몇 분 안에 법구경 페이지에 나타납니다.`, "ok");
  } catch (e) {
    setStatus(e.message, "err");
  } finally {
    busy = false;
    $("sutra-files").value = "";
  }
}

async function changeDate(no, value) {
  if (busy) return render();
  busy = true;
  try {
    await refresh();
    const next = { ...dates };
    if (value) next[no] = value; else delete next[no];
    await saveDates(next);
    setStatus(value > todayKst() ? `${no}번 게송은 ${korDate(value)}에 공개됩니다.` : `${no}번 게송은 몇 분 안에 공개됩니다.`, "ok");
  } catch (e) { setStatus(e.message, "err"); }
  busy = false;
  render();
}

async function remove(no) {
  if (busy || !confirm(`${no}번 게송의 카드를 모두 지울까요? 되돌릴 수 없습니다.`)) return;
  busy = true;
  try {
    await refresh();
    for (const [kind, file] of Object.entries(verses[no] || {})) {
      await api("DELETE", `/api/media?path=${encodeURIComponent("sutra/" + file.split("?")[0])}`);
      delete verses[no][kind];
    }
    delete verses[no];
    if (dates[no]) {
      const { [no]: _, ...rest } = dates;
      await saveDates(rest);
    }
    setStatus(`${no}번 게송의 카드를 지웠습니다. 법구경 페이지에서는 몇 분 안에 사라집니다.`, "ok");
  } catch (e) { setStatus(e.message, "err"); }
  busy = false;
  render();
}

function render() {
  const nos = Object.keys(verses).map(Number).sort((a, b) => b - a), today = todayKst();
  const waiting = nos.filter(n => dates[n] > today).length;
  $("sutra-count").textContent = `423게송 가운데 ${nos.length}게송` + (waiting ? ` (공개 ${nos.length - waiting}, 예약 ${waiting})` : "");
  $("sutra-first").value = nextDate();
  $("sutra-list").replaceChildren(...nos.map(no => {
    const row = document.createElement("div"), t = document.createElement("div"), b = document.createElement("button"), d = document.createElement("input");
    row.className = "sutra-row";
    if (verses[no].sm) row.append(Object.assign(new Image(40, 50), { loading: "lazy", alt: "", src: `${base}/media/sutra/${verses[no].sm}` }));
    const missing = Object.keys(LANGS).filter(l => !verses[no][l]);
    t.className = "t";
    t.textContent = `${no}번 게송 · ${dates[no] > today ? "예약" : "공개"}` + (missing.length ? ` — 빠진 카드: ${missing.map(l => LANGS[l]).join(", ")}` : "");
    Object.assign(b, { type: "button", className: "btn small danger", textContent: "지우기" });
    b.addEventListener("click", () => remove(no));
    Object.assign(d, { type: "date", value: dates[no] || "" });
    d.setAttribute("aria-label", `${no}번 게송 공개일`);
    d.addEventListener("change", () => changeDate(no, d.value));
    row.append(t, d, b);
    return row;
  }));
}

async function load() {
  loaded = true;
  try {
    await refresh();
    render();
  } catch (e) { loaded = false; setStatus(`목록을 읽지 못했습니다: ${e.message}`, "err"); }
}

function syncVisibility() {
  const show = isAdmin && !$("view-list").classList.contains("hidden");
  $("view-sutra").classList.toggle("hidden", !show);
  if (show && !loaded) load();
}
new MutationObserver(syncVisibility).observe($("view-list"), { attributes: true, attributeFilter: ["class"] });

onAuthStateChanged(auth, async user => {
  isAdmin = false;
  loaded = false;
  if (user) {
    try { isAdmin = (await getDoc(doc(db, "admins", user.uid))).exists(); } catch (e) { isAdmin = false; }
  }
  syncVisibility();
});

const drop = $("sutra-drop");
$("sutra-pick").addEventListener("click", () => $("sutra-files").click());
$("sutra-files").addEventListener("change", e => upload([...e.target.files]));
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, e => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); upload([...e.dataTransfer.files]); });

// 로컬 시험: 로그인 없이 로컬 서버로 올려 본다
if (LOCAL) window.__sutraCards = { upload, load, use(b, t) { base = b; getToken = async () => t; } };
