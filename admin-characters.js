// 관리자: 캐릭터(Characters) 관리 — 캐릭터 정보 + 이미지 모음(여러 장 업로드·대표 지정·순서·설명·삭제)
// admin.js와 따로 동작한다(같은 Firebase 앱을 공유). 목록 카드(#view-chars)는 앨범 목록(#view-list)이 보일 때만 보인다.
//
// 데이터: Firestore characters/{id}  — 형식은 characters-data.js 머리 주석 참고 (images[0] = 대표 이미지)
// 파일:   Storage characters/{id}/{이미지ID}-{sm|md|lg}.{webp|jpg}
//         업로드는 즉시, 문서 반영은 [저장] 때. 저장하지 않고 닫으면 이번에 올린 파일을 지운다.
//         편집 중 삭제한 이미지의 파일은 [저장]이 끝난 뒤에 지운다.
import { firebaseConfig } from "./firebase-config.js";
import { loadStaticCharacters, normalize, imgUrl, siteUrl, GUIDES, esc } from "./characters-data.js";

const VER = "10.12.2";
const { initializeApp, getApps } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`);
const { getAuth, onAuthStateChanged } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-auth.js`);
const { getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, serverTimestamp } =
  await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-firestore.js`);
const { getStorage, ref, uploadBytes, getDownloadURL, deleteObject } =
  await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-storage.js`);

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const $ = id => document.getElementById(id);
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
// 변환 크기: 폭·높이 상한 (원본보다 키우지 않음)
const SIZES = { sm: [480, 1200], md: [800, 1600], lg: [1800, 1800] };

let isAdmin = false;
let chars = [];        // Firestore의 모든 캐릭터(비공개 포함)
let albums = [];       // 연결 앨범 선택지
let edit = null;       // { isNew, createdAt, data }
let uploadedPaths = [];  // 이번 편집에서 올렸지만 아직 저장 안 된 파일
let removedPaths = [];   // 이번 편집에서 뺀 이미지의 파일 (저장 후 삭제)
let uploading = false;

function setStatus(id, msg, cls = "") {
  const el = $(id);
  el.textContent = msg;
  el.className = "status " + cls;
}

/* ---------- 목록 카드 보이기: 앨범 목록과 함께 ---------- */
function syncVisibility() {
  $("view-chars").classList.toggle("hidden", !isAdmin || $("view-list").classList.contains("hidden"));
}
new MutationObserver(syncVisibility).observe($("view-list"), { attributes: true, attributeFilter: ["class"] });

onAuthStateChanged(auth, async user => {
  isAdmin = false;
  if (user) {
    try { isAdmin = (await getDoc(doc(db, "admins", user.uid))).exists(); } catch (e) { isAdmin = false; }
  }
  syncVisibility();
  if (isAdmin) await refresh();
});

/* ---------- 목록 ---------- */
async function refresh() {
  setStatus("char-list-status", "불러오는 중…");
  try {
    const snap = await getDocs(collection(db, "characters"));
    chars = snap.docs.map(d => ({ ...normalize({ ...d.data(), id: d.id }), createdAt: d.data().createdAt || null }))
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    setStatus("char-list-status", "");
  } catch (e) {
    chars = [];
    setStatus("char-list-status", "캐릭터를 불러오지 못했습니다: " + e.message + rulesHint(e), "err");
  }
  try {
    const snap = await getDocs(collection(db, "albums"));
    albums = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.release || "").localeCompare(String(a.release || "")));
  } catch (e) { albums = []; }
  renderList();
}

function rulesHint(e) {
  return /permission|insufficient/i.test(e?.message || "")
    ? " — Firebase Console에 새 보안 규칙(firestore.rules · storage.rules의 characters 항목)을 게시했는지 확인하세요."
    : "";
}

function renderList() {
  const el = $("char-list");
  if (!chars.length) {
    el.innerHTML = `<p class="muted">아직 Firestore에 캐릭터가 없습니다. 지금 사이트는 <code>characters.json</code>을 보여 주고 있어요.
      [characters.json 가져오기]로 옮겨 오거나 [+ 새 캐릭터]로 시작하세요.</p>`;
    return;
  }
  el.innerHTML = chars.map(c => `
    <div class="char-row">
      ${c.images[0] ? `<img src="${esc(imgUrl(c.images[0], "sm"))}" alt="" style="object-position:${esc(c.focal)}">` : `<img alt="">`}
      <div class="t">
        <strong>${esc(c.name)}</strong> ${c.nameEn ? `<span class="muted">${esc(c.nameEn)}</span>` : ""}
        <span class="badge${c.published ? " pub" : ""}">${c.published ? "공개" : "비공개"}</span>
        ${c.featured ? `<span class="badge">메인 순환</span>` : ""}
        <small>${esc(c.id)} · 이미지 ${c.images.length}장${GUIDES[c.guide] ? ` · ${esc(GUIDES[c.guide].label)} 안내` : ""}${c.albumIds.length ? ` · 앨범 ${c.albumIds.length}개` : ""} · 순서 ${c.order}</small>
      </div>
      <a class="btn small" href="characters/?id=${encodeURIComponent(c.id)}" target="_blank" style="text-decoration:none;">보기</a>
      <button class="btn small" data-edit="${esc(c.id)}">편집</button>
    </div>`).join("");
}

$("char-list").addEventListener("click", e => {
  const b = e.target.closest("[data-edit]");
  if (b) openEditor(chars.find(c => c.id === b.dataset.edit));
});
$("btn-new-char").addEventListener("click", () => openEditor(null));

/* ---------- characters.json 가져오기 (이미지는 사이트 정적 파일을 그대로 가리킴) ---------- */
$("btn-import-chars").addEventListener("click", async () => {
  let list;
  try { list = await loadStaticCharacters(); } catch (e) {
    setStatus("char-list-status", "characters.json을 읽지 못했습니다: " + e.message, "err");
    return;
  }
  const existing = new Set(chars.map(c => c.id));
  const todo = list.filter(c => !existing.has(c.id));
  if (!todo.length) { setStatus("char-list-status", "가져올 새 캐릭터가 없습니다 (같은 ID는 건너뜀).", "ok"); return; }
  if (!confirm(`characters.json의 캐릭터 ${todo.length}명을 Firestore로 가져옵니다.\n(이미 있는 ID는 건너뜁니다)\n\n가져온 뒤에는 사이트가 Firestore의 캐릭터를 보여 줍니다.`)) return;
  try {
    for (const c of todo) {
      await setDoc(doc(db, "characters", c.id), toDoc(c, null));
    }
    setStatus("char-list-status", `${todo.length}명을 가져왔습니다.`, "ok");
    await refresh();
  } catch (e) {
    setStatus("char-list-status", "가져오기 실패: " + e.message + rulesHint(e), "err");
  }
});

function toDoc(c, createdAt) {
  return {
    name: c.name.trim(),
    nameEn: (c.nameEn || "").trim(),
    guide: c.guide || "",
    featured: !!c.featured,
    published: !!c.published,
    order: Number.isFinite(+c.order) ? +c.order : 999,
    focal: c.focal || "50% 22%",
    description: c.description || "",
    descriptionEn: c.descriptionEn || "",
    albumIds: c.albumIds || [],
    images: c.images.map(i => ({
      id: i.id, sm: i.sm, md: i.md, lg: i.lg,
      w: i.w || 0, h: i.h || 0,
      caption: (i.caption || "").slice(0, 200),
      paths: i.paths || [],
    })),
    createdAt: createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

/* ---------- 편집 창 ---------- */
function openEditor(c) {
  const isNew = !c;
  const data = isNew
    ? normalize({ id: "", name: "", published: true, order: chars.length, images: [] })
    : structuredClone({ ...c, createdAt: undefined });
  edit = { isNew, createdAt: c?.createdAt || null, data };
  uploadedPaths = [];
  removedPaths = [];

  $("c-title").textContent = isNew ? "새 캐릭터" : `캐릭터 편집 — ${c.name}`;
  $("c-id").value = data.id;
  $("c-id").disabled = !isNew;
  $("c-order").value = data.order;
  $("c-name").value = data.name;
  $("c-nameEn").value = data.nameEn;
  $("c-guide").value = data.guide;
  $("c-published").checked = data.published;
  $("c-featured").checked = data.featured;
  $("c-focal").value = data.focal;
  $("c-desc").value = data.description;
  $("c-descEn").value = data.descriptionEn;
  $("c-albums").innerHTML = albums.length
    ? albums.map(a => `<label><input type="checkbox" value="${esc(a.id)}"${data.albumIds.includes(a.id) ? " checked" : ""}>
        ${esc(a.ordinal || a.id)} · ${esc(a.title || "")}</label>`).join("")
    : `<span class="muted">앨범 목록을 불러오지 못했습니다.</span>`;
  $("c-delete").classList.toggle("hidden", isNew);
  $("c-view").classList.toggle("hidden", isNew);
  $("c-view").href = `characters/?id=${encodeURIComponent(data.id)}`;
  setStatus("c-status", "");
  setStatus("c-up-status", "");
  renderImages();
  $("char-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  (isNew ? $("c-id") : $("c-name")).focus();
}

function closeEditor() {
  $("char-modal").classList.add("hidden");
  document.body.style.overflow = "";
  edit = null;
}

async function cancelEditor() {
  if (uploading) { setStatus("c-status", "업로드가 끝난 뒤에 닫아 주세요.", "err"); return; }
  if (uploadedPaths.length) {
    if (!confirm(`저장하지 않은 새 이미지 ${uploadedPaths.length / 3}장이 있습니다. 닫으면 올린 파일을 지웁니다. 닫을까요?`)) return;
    await deletePaths(uploadedPaths);
  }
  closeEditor();
}
$("c-close").addEventListener("click", cancelEditor);
$("c-cancel").addEventListener("click", cancelEditor);
$("char-modal").addEventListener("keydown", e => { if (e.key === "Escape") cancelEditor(); });

/* 대표 이미지 기준점 */
function updateFocal() {
  const cover = edit?.data.images[0];
  const img = $("c-focal-img");
  if (cover) { img.src = imgUrl(cover, "sm"); img.style.visibility = ""; } else { img.removeAttribute("src"); img.style.visibility = "hidden"; }
  const m = /^(\d{1,3})% (\d{1,3})%$/.exec($("c-focal").value.trim()) || [0, 50, 22];
  // 박스는 contain으로 그려지므로 실제 이미지 영역 안의 위치로 환산
  const box = $("c-focal-box").getBoundingClientRect();
  const r = cover?.w && cover?.h ? cover.w / cover.h : 2 / 3;
  const bw = box.width || 120, bh = box.height || 180;
  const iw = Math.min(bw, bh * r), ih = iw / r;
  const dot = $("c-focal-dot");
  dot.style.left = (bw - iw) / 2 + iw * m[1] / 100 + "px";
  dot.style.top = (bh - ih) / 2 + ih * m[2] / 100 + "px";
}
$("c-focal-box").addEventListener("click", e => {
  const cover = edit?.data.images[0];
  if (!cover) return;
  const box = $("c-focal-box").getBoundingClientRect();
  const r = cover.w && cover.h ? cover.w / cover.h : 2 / 3;
  const iw = Math.min(box.width, box.height * r), ih = iw / r;
  const x = Math.round(Math.min(100, Math.max(0, (e.clientX - box.left - (box.width - iw) / 2) / iw * 100)));
  const y = Math.round(Math.min(100, Math.max(0, (e.clientY - box.top - (box.height - ih) / 2) / ih * 100)));
  $("c-focal").value = `${x}% ${y}%`;
  updateFocal();
});
$("c-focal").addEventListener("input", updateFocal);

/* 이미지 목록 */
function renderImages() {
  const imgs = edit.data.images;
  $("c-img-count").textContent = `(${imgs.length}장)`;
  $("c-images").innerHTML = imgs.map((im, i) => `
    <div class="cm-img${i === 0 ? " is-cover" : ""}" data-i="${i}">
      ${i === 0 ? `<span class="tag">대표</span>` : ""}
      <img src="${esc(imgUrl(im, "sm"))}" alt="" loading="lazy">
      <input type="text" data-cap="${i}" maxlength="200" placeholder="설명 (선택)" value="${esc(im.caption || "")}">
      <div class="row">
        ${i > 0 ? `<button class="btn" type="button" data-act="cover" title="대표 이미지로">★ 대표</button>` : ""}
        <button class="btn" type="button" data-act="left" title="앞으로"${i === 0 ? " disabled" : ""}>←</button>
        <button class="btn" type="button" data-act="right" title="뒤로"${i === imgs.length - 1 ? " disabled" : ""}>→</button>
        <button class="btn danger" type="button" data-act="del" title="이 이미지 빼기">삭제</button>
      </div>
    </div>`).join("") || `<p class="muted">아직 이미지가 없습니다. 첫 번째로 올린 이미지가 대표 이미지가 됩니다.</p>`;
  updateFocal();
}

$("c-images").addEventListener("input", e => {
  const i = e.target.dataset.cap;
  if (i !== undefined) edit.data.images[+i].caption = e.target.value;
});
$("c-images").addEventListener("click", e => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const imgs = edit.data.images;
  const i = +b.closest("[data-i]").dataset.i;
  const move = (from, to) => imgs.splice(to, 0, imgs.splice(from, 1)[0]);
  if (b.dataset.act === "cover") move(i, 0);
  else if (b.dataset.act === "left" && i > 0) move(i, i - 1);
  else if (b.dataset.act === "right" && i < imgs.length - 1) move(i, i + 1);
  else if (b.dataset.act === "del") {
    if (!confirm("이 이미지를 뺄까요? [저장]하면 파일도 삭제됩니다.")) return;
    const [gone] = imgs.splice(i, 1);
    const fresh = gone.paths.filter(p => uploadedPaths.includes(p));
    if (fresh.length) { // 이번에 올린 파일이면 바로 지운다
      uploadedPaths = uploadedPaths.filter(p => !fresh.includes(p));
      deletePaths(fresh);
    } else {
      removedPaths.push(...gone.paths);
    }
  }
  renderImages();
});

/* ---------- 업로드: 브라우저에서 세 크기로 변환 → Storage ---------- */
$("c-pick").addEventListener("click", () => $("c-files").click());
$("c-files").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
const drop = $("c-drop");
drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", e => {
  e.preventDefault();
  drop.classList.remove("over");
  addFiles([...e.dataTransfer.files].filter(f => /^image\/(jpeg|png|webp)$/.test(f.type)));
});

async function encode(bitmap, maxW, maxH) {
  const scale = Math.min(1, maxW / bitmap.width, maxH / bitmap.height);
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, w, h);
  const toBlob = (type, q) => new Promise(res => canvas.toBlob(res, type, q));
  let blob = await toBlob("image/webp", 0.84);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.86); // WebP를 못 만드는 브라우저
  if (!blob) throw new Error("이미지 변환 실패");
  return { blob, w, h };
}

async function addFiles(files) {
  if (!files.length || !edit) return;
  const charId = edit.isNew ? $("c-id").value.trim() : edit.data.id;
  if (!ID_RE.test(charId)) {
    setStatus("c-up-status", "먼저 ID를 입력하세요 (영문 소문자·숫자·하이픈, 예: seolyeon).", "err");
    $("c-id").focus();
    return;
  }
  if (edit.isNew && chars.some(c => c.id === charId)) {
    setStatus("c-up-status", `ID "${charId}"는 이미 있습니다. 다른 ID를 쓰세요.`, "err");
    return;
  }
  if (edit.isNew) { edit.data.id = charId; $("c-id").disabled = true; } // 파일 경로가 ID에 묶이므로 고정

  uploading = true;
  $("c-save").disabled = true;
  let done = 0, failed = 0;
  for (const file of files) {
    setStatus("c-up-status", `${done + failed + 1} / ${files.length} 변환·업로드 중… (${file.name})`);
    try {
      if (file.size > 40 * 1024 * 1024) throw new Error("40MB를 넘는 파일");
      const bitmap = await createImageBitmap(file);
      const imgId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const image = { id: imgId, caption: "", paths: [], w: 0, h: 0 };
      for (const [size, [mw, mh]] of Object.entries(SIZES)) {
        const { blob, w, h } = await encode(bitmap, mw, mh);
        const ext = blob.type === "image/webp" ? "webp" : "jpg";
        const path = `characters/${charId}/${imgId}-${size}.${ext}`;
        const r = ref(storage, path);
        await uploadBytes(r, blob, { contentType: blob.type, cacheControl: "public, max-age=31536000" });
        uploadedPaths.push(path);
        image.paths.push(path);
        image[size] = await getDownloadURL(r);
        if (size === "lg") { image.w = w; image.h = h; }
      }
      bitmap.close();
      edit.data.images.push(image);
      done++;
      renderImages();
    } catch (e) {
      failed++;
      console.warn("[characters] 업로드 실패:", file.name, e);
      setStatus("c-up-status", `${file.name} 실패: ${e.message}${rulesHint(e)}`, "err");
    }
  }
  uploading = false;
  $("c-save").disabled = false;
  if (!failed) setStatus("c-up-status", `${done}장 올렸습니다. [저장]을 눌러야 캐릭터에 반영됩니다.`, "ok");
  else setStatus("c-up-status", `${done}장 성공, ${failed}장 실패. 실패한 파일은 다시 올려 주세요.`, "err");
}

async function deletePaths(paths) {
  for (const p of paths) {
    try { await deleteObject(ref(storage, p)); } catch (e) { console.warn("[characters] 파일 삭제 실패(무시):", p, e.message); }
  }
}

/* ---------- 저장 · 삭제 ---------- */
$("c-save").addEventListener("click", async () => {
  if (!edit || uploading) return;
  const d = edit.data;
  if (edit.isNew) d.id = $("c-id").value.trim();
  d.name = $("c-name").value.trim();
  d.nameEn = $("c-nameEn").value.trim();
  d.guide = $("c-guide").value;
  d.order = Number.parseInt($("c-order").value, 10);
  if (!Number.isFinite(d.order)) d.order = 999;
  d.published = $("c-published").checked;
  d.featured = $("c-featured").checked;
  d.focal = /^\d{1,3}% \d{1,3}%$/.test($("c-focal").value.trim()) ? $("c-focal").value.trim() : "50% 22%";
  d.description = $("c-desc").value.trim();
  d.descriptionEn = $("c-descEn").value.trim();
  d.albumIds = [...$("c-albums").querySelectorAll("input:checked")].map(i => i.value);

  if (!ID_RE.test(d.id)) return setStatus("c-status", "ID는 영문 소문자·숫자·하이픈만 쓸 수 있습니다 (예: seolyeon).", "err");
  if (!d.name) return setStatus("c-status", "이름을 입력하세요.", "err");
  if (edit.isNew && chars.some(c => c.id === d.id)) return setStatus("c-status", `ID "${d.id}"는 이미 있습니다.`, "err");
  if (d.published && !d.images.length) return setStatus("c-status", "공개하려면 이미지가 한 장 이상 있어야 합니다.", "err");

  $("c-save").disabled = true;
  setStatus("c-status", "저장 중…");
  try {
    await setDoc(doc(db, "characters", d.id), toDoc(d, edit.createdAt));
    const toRemove = removedPaths;
    uploadedPaths = [];
    removedPaths = [];
    await deletePaths(toRemove);
    closeEditor();
    setStatus("char-list-status", `"${d.name}" 저장했습니다.`, "ok");
    await refresh();
  } catch (e) {
    setStatus("c-status", "저장 실패: " + e.message + rulesHint(e), "err");
  } finally {
    $("c-save").disabled = false;
  }
});

$("c-delete").addEventListener("click", async () => {
  if (!edit || edit.isNew || uploading) return;
  const d = edit.data;
  if (!confirm(`"${d.name}" 캐릭터와 이미지 ${d.images.length}장을 모두 삭제합니다.\n되돌릴 수 없습니다. 삭제할까요?`)) return;
  setStatus("c-status", "삭제 중…");
  try {
    await deleteDoc(doc(db, "characters", d.id));
    const paths = [...d.images.flatMap(i => i.paths || []), ...removedPaths, ...uploadedPaths];
    uploadedPaths = [];
    await deletePaths([...new Set(paths)]);
    closeEditor();
    setStatus("char-list-status", `"${d.name}"을(를) 삭제했습니다.`, "ok");
    await refresh();
  } catch (e) {
    setStatus("c-status", "삭제 실패: " + e.message + rulesHint(e), "err");
  }
});

// 브라우저 창을 닫을 때 저장 안 한 업로드가 있으면 경고
window.addEventListener("beforeunload", e => {
  if (uploadedPaths.length) { e.preventDefault(); e.returnValue = ""; }
});

// 확인용 링크 (공개 페이지는 사이트 루트 기준)
$("c-view").addEventListener("click", e => { if (!edit?.data.id) e.preventDefault(); else $("c-view").href = siteUrl(`characters/?id=${encodeURIComponent(edit.data.id)}`); });
