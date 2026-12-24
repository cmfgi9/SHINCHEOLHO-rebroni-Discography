// Rebroni Light DAW — 제작 기록 화면 (입력 칸 · 증빙 파일 · ZIP 내보내기)
import { AREAS, AI_USE, checkRecord, setLyrics, addLog, idTime, sourceOrigin, recordHtml, logCsv, lyricHistory } from "./record.js?v=1";
import { uid } from "./project.js?v=4";
import { Zip, zipName } from "./zip.js?v=1";
import { renderMix, guardPeak, encodeMp3, download } from "./export.js?v=3";

const $ = (s) => document.querySelector(s);
const mb = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(n < 1e8 ? 1 : 0) + " MB");
const FOLDER = { human: "원본-내 녹음", edit: "원본-AI+내 편집", ai: "원본-AI 생성", ref: "원본-비교용 완성곡", unused: "원본-쓰지 않은 음원" };

// 음원 목록의 이름에는 확장자가 없다 → 파일 앞부분을 보고 정한다
async function audioExt(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer()), s = String.fromCharCode(...b);
  if (s.startsWith("RIFF") || s.startsWith("RF64")) return ".wav";
  if (s.startsWith("fLaC")) return ".flac";
  if (s.startsWith("OggS")) return ".ogg";
  if (s.startsWith("FORM")) return ".aiff";
  if (s.slice(4, 8) === "ftyp") return ".m4a";
  if (s.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return (b[1] & 0x06) === 0 && !s.startsWith("ID3") ? ".aac" : ".mp3";
  return "";
}

export function initRecordPanel({ app, store, settings, saveSettings, setBusy, setBadge, safeName, save, rename, stop }) {
  const rec = () => app.project.record;
  const lyr = $("#rec-lyrics");

  // 영역 네 칸
  $("#rec-areas").innerHTML = Object.entries(AREAS).map(([k, a]) => `
    <details class="area" data-k="${k}">
      <summary><b>${a.name}</b><span class="state"></span></summary>
      <label class="field">AI 사용
        <select class="select" data-f="ai"><option value="">고르세요</option>${Object.entries(AI_USE).map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}</select></label>
      <label class="field">내가 한 일<textarea data-f="mine" rows="3" maxlength="2000" placeholder="${a.mine}"></textarea></label>
      <div class="ai-only">
        <label class="field">쓴 AI 도구<input type="text" data-f="tool" maxlength="120" placeholder="예) Suno v5"></label>
        <label class="field">AI를 쓴 방식<textarea data-f="how" rows="2" maxlength="2000" placeholder="예) 가사와 장르 설명을 넣어 여러 곡을 만들고 하나를 고름"></textarea></label>
      </div>
      <label class="field inline share">내 비중 <input type="number" class="num" data-f="share" min="0" max="100" step="1" placeholder="선택"> % <span class="muted small">유통사가 물을 때만</span></label>
    </details>`).join("");

  function paintArea(el) {
    const a = rec().areas[el.dataset.k];
    const st = el.querySelector(".state");
    st.textContent = a.ai ? AI_USE[a.ai] : "아직 안 고름";
    st.classList.toggle("no", !a.ai);
    el.querySelector(".ai-only").hidden = a.ai === "none" || a.ai === "na";
  }
  const areas = [...document.querySelectorAll("#rec-areas .area")];
  areas.forEach((el) => {
    el.querySelectorAll("[data-f]").forEach((i) => {
      const f = i.dataset.f;
      i.addEventListener("input", () => { rec().areas[el.dataset.k][f] = i.value; save(); if (f === "ai") { paintArea(el); } refresh(); });
      if (f === "share") i.addEventListener("change", () => {
        const v = i.value === "" ? "" : String(Math.max(0, Math.min(100, Math.round(+i.value) || 0)));
        i.value = rec().areas[el.dataset.k].share = v;
        save();
      });
    });
  });

  $("#rec-title").addEventListener("change", (e) => { const v = e.target.value.trim(); if (v) rename(v); else e.target.value = app.project.name; });
  $("#rec-artist").addEventListener("input", (e) => { rec().artist = settings.recordArtist = e.target.value; saveSettings(); save(); });
  $("#rec-memo").addEventListener("input", (e) => { rec().memo = e.target.value; save(); });
  // 가사는 칸을 벗어날 때마다 한 판으로 남긴다
  const keepLyrics = () => { if (setLyrics(rec(), lyr.value)) { addLog(rec(), "가사 고침"); save(); refresh(); } };
  lyr.addEventListener("change", keepLyrics);

  // 증빙 파일
  $("#rec-file").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    for (const f of files) {
      const it = { id: uid("f"), name: f.name, size: f.size, modified: f.lastModified || 0 };
      try { await store.saveFile(it.id, f); } catch (err) { setBadge("파일 저장 실패 — 저장 공간 부족?", "warn"); continue; }
      rec().files.push(it);
      addLog(rec(), `증빙 파일 넣음: ${f.name}`);
    }
    save(); paintFiles(); refresh();
  });
  function paintFiles() {
    const box = $("#rec-files");
    box.innerHTML = "";
    rec().files.forEach((f) => {
      const li = document.createElement("li");
      li.innerHTML = '<span class="nm"></span><span class="meta"></span><button class="btn small ghost" title="증빙 파일 빼기" aria-label="증빙 파일 빼기">✕</button>';
      li.querySelector(".nm").textContent = li.querySelector(".nm").title = f.name;
      li.querySelector(".meta").textContent = mb(f.size);
      li.querySelector("button").addEventListener("click", () => {
        if (!confirm(`"${f.name}"을(를) 제작 기록에서 뺄까요? (내 컴퓨터의 원래 파일은 그대로입니다)`)) return;
        rec().files.splice(rec().files.indexOf(f), 1);
        store.deleteFile(f.id).catch(() => {});
        addLog(rec(), `증빙 파일 뺌: ${f.name}`);
        save(); paintFiles(); refresh();
      });
      box.appendChild(li);
    });
  }

  const groups = () => {
    const g = { human: [], edit: [], ai: [], ref: [], unused: [] };
    app.sources.forEach((s) => g[sourceOrigin(app.project, s)].push(s));
    return g;
  };
  const sizeOf = (list) => list.reduce((n, s) => n + s.blob.size, 0);

  // 편집할 때마다 불린다 — 입력 중인 칸은 건드리지 않는다
  function refresh() {
    if (document.activeElement !== $("#rec-title")) $("#rec-title").value = app.project.name;
    const todo = checkRecord(app.project), box = $("#rec-todo");
    box.innerHTML = "";
    todo.forEach((t) => { const li = document.createElement("li"); li.textContent = t; box.appendChild(li); });
    $("#rec-todo-wrap").hidden = !todo.length;
    $("#rec-todo-n").textContent = `확인할 점 ${todo.length}가지`;
    const g = groups(), others = [...g.edit, ...g.ai, ...g.ref, ...g.unused];
    $("#rec-src-size").textContent = others.length ? `(${others.length}개, ${mb(sizeOf(others))})` : "(없음)";
    $("#rec-count").textContent = `작업 이력 ${rec().log.reduce((n, e) => n + (e.n || 1), 0)}번 · 내 녹음 ${g.human.length}개 · 가사 저장 ${rec().lyricLog.length}번`;
    $("#rec-mix").disabled = !app.project.tracks.some((t) => !t.ref && t.clips.length);
  }
  // 프로젝트를 새로 열었을 때 모든 칸을 채운다
  function load() {
    const r = rec();
    if (!r.artist && settings.recordArtist) r.artist = settings.recordArtist;
    $("#rec-artist").value = r.artist;
    $("#rec-memo").value = r.memo;
    lyr.value = r.lyrics;
    areas.forEach((el) => {
      el.querySelectorAll("[data-f]").forEach((i) => { i.value = r.areas[el.dataset.k][i.dataset.f]; });
      paintArea(el);
    });
    paintFiles();
    refresh();
  }

  async function build(onStep) {
    const p = app.project, r = p.record, zip = new Zip(), files = [], g = groups();
    const withAll = $("#rec-src").checked, mix = $("#rec-mix").checked && !$("#rec-mix").disabled;
    const order = ["human", "edit", "ai", "ref", "unused"];
    const pack = order.flatMap((k) => g[k].map((s) => ({ k, s, put: k === "human" || withAll })));
    const total = pack.length + r.files.length + 1;
    let i = 0;
    for (const { k, s, put } of pack) {
      onStep(`원본 담는 중… ${s.name}`, i++ / total * 0.6);
      let path = `${FOLDER[k]}/${zipName(s.name)}${await audioExt(s.blob)}`, sha = "";
      if (put) ({ path, sha } = await zip.add(path, s.blob, { hash: true, time: idTime(s.id) || Date.now() }));
      files.push({ path, group: k, name: s.name, made: idTime(s.id), modified: s.rec ? 0 : s.blob.lastModified || 0, size: s.blob.size, sha });
    }
    const lost = [];
    for (const f of r.files) {
      onStep(`증빙 파일 담는 중… ${f.name}`, i++ / total * 0.6);
      const blob = await store.loadFile(f.id).catch(() => null);
      if (!blob) { lost.push(f.name); continue; }
      const m = /^(.*?)(\.[^.]{1,8})?$/.exec(f.name);
      const o = await zip.add(`증빙 파일/${zipName(m[1])}${m[2] ? zipName(m[2]) : ""}`, blob, { hash: true, time: f.modified || idTime(f.id) || Date.now() });
      files.push({ path: o.path, group: "doc", name: f.name, made: idTime(f.id), modified: f.modified, size: f.size, sha: o.sha });
    }
    if (mix) {
      onStep("지금 편집본 만드는 중…", 0.6);
      const buf = await renderMix(p, app.sources, 48000, (x) => onStep("지금 편집본 만드는 중…", 0.6 + x * 0.15));
      guardPeak(buf, -1);
      const mp3 = await encodeMp3(buf, 320, (x) => onStep("지금 편집본 MP3로 바꾸는 중…", 0.75 + x * 0.2));
      const o = await zip.add(`편집본-${zipName(p.name)}.mp3`, mp3, { hash: true });
      files.push({ path: o.path, group: "mix", name: "편집본 (마스터링 전)", made: Date.now(), modified: 0, size: o.size, sha: o.sha });
    }
    onStep("문서 만드는 중…", 0.97);
    await zip.add("제작기록.html", recordHtml(p, files));
    if (r.log.length) await zip.add("편집-이력.csv", logCsv(r));
    if (r.lyricLog.length) await zip.add("가사-이력.txt", lyricHistory(r));
    // 숫자까지 그대로인 편집 상태 (클립 위치·음량 등). 음원은 들어 있지 않다
    await zip.add("프로젝트.json", JSON.stringify({ ...p, sources: files.map(({ path, name, sha }) => ({ path, name, sha })) }, null, 1));
    return { blob: zip.finish(), files, lost };
  }

  const btn = $("#rec-zip"), msg = $("#rec-msg");
  btn.addEventListener("click", async () => {
    if (app.rec.active) return;
    keepLyrics();
    stop();
    btn.disabled = true;
    msg.className = "muted small";
    try {
      const { blob, files, lost } = await build((t, p) => setBusy(t, p));
      const d = new Date(), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      const name = `제작기록-${safeName(app.project.name)}-${day}.zip`;
      download(blob, name);
      const left = files.filter((f) => !f.sha).length;
      msg.textContent = `완료 — ${name} · ${mb(blob.size)}` + (left ? ` · 원본 ${left}개는 이름만 적었습니다` : "") + (lost.length ? ` · 찾지 못한 증빙 파일: ${lost.join(", ")}` : "");
      msg.className = "small " + (lost.length ? "warn" : "ok");
    } catch (e) {
      msg.textContent = "제작 기록을 만들지 못했습니다: " + (e.message || e);
      msg.className = "small warn";
    } finally {
      setBusy(null);
      btn.disabled = false;
    }
  });
  $("#rec-view").addEventListener("click", () => {
    keepLyrics();
    const files = groups(), list = Object.keys(files).flatMap((k) => files[k].map((s) => ({ path: s.name, group: k, name: s.name, made: idTime(s.id), modified: s.rec ? 0 : s.blob.lastModified || 0, size: s.blob.size, sha: "" })));
    $("#rec-doc iframe").srcdoc = recordHtml(app.project, list, Date.now(), true); // sandbox — 스크립트가 돌지 않는 틀
    $("#rec-doc").showModal();
  });
  $("#rec-doc button").addEventListener("click", () => $("#rec-doc").close());

  return { load, refresh, build };
}
