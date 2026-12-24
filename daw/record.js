// Rebroni Light DAW — 제작 기록 (사람이 만든 것과 AI가 만든 것을 나눠 남긴다)
//
// record = { v, artist, memo, areas: { lyric, compose, arrange, vocal }, lyrics, lyricLog: [{ t, text }], files: [파일 정보], log: [이력], since }
//   area = { ai: ""(아직 안 고름) | "none" | "part" | "full" | "na", tool, how(AI를 쓴 방식), mine(내가 한 일), share(내 비중 %, 유통사용·선택) }
//   log  = { t, what, n(이어서 한 횟수), last(마지막 시각) }  ← 편집할 때 자동으로 쌓인다
// 본인이 적은 것과 자동으로 남은 것을 문서에서 늘 나눠 적는다. 빈칸은 채워 주지 않고 '비어 있음'으로 둔다.
import { ORIGINS } from "./project.js?v=4";

export const AREAS = {
  lyric: { name: "작사", mine: "예) 가사를 모두 직접 쓰고, 2절을 두 번 고침" },
  compose: { name: "작곡", mine: "예) 후렴 멜로디를 허밍으로 만들어 Suno에 넣음" },
  arrange: { name: "편곡", mine: "예) 간주를 줄이고 마지막 후렴을 한 번 더 넣음, 악기별 음량을 조절함" },
  vocal: { name: "보컬", mine: "예) 도입부 내레이션을 직접 녹음함" },
};
export const AI_USE = { none: "AI를 쓰지 않음", part: "AI와 함께 만듦", full: "AI가 만듦", na: "해당 없음" };
const LOG_MAX = 3000, LYRIC_MAX = 60;

export function upgradeRecord(r) {
  r = Object.assign({ v: 1, artist: "", memo: "", lyrics: "", since: 0 }, r);
  const a = r.areas || {};
  r.areas = {};
  for (const k in AREAS) r.areas[k] = Object.assign({ ai: "", tool: "", how: "", mine: "", share: "" }, a[k]);
  for (const k of ["lyricLog", "files", "log"]) if (!Array.isArray(r[k])) r[k] = [];
  if (!r.since) r.since = Date.now();
  return r;
}

// uid()에는 만든 시각이 들어 있다 (앞 글자 + Date.now()의 36진수 8자리) → 예전에 넣은 음원도 언제 넣었는지 안다
export const idTime = (id) => { const t = parseInt(String(id).slice(1, 9), 36); return t > 1.6e12 && t < 4e12 ? t : 0; };

// ---------- 편집 이력 ----------
const list = (names) => {
  const u = [...new Set(names)];
  return u.slice(0, 4).join(", ") + (u.length > 4 ? ` 외 ${u.length - 4}개` : "");
};
// 편집 전후 스냅샷(JSON)을 비교해 무엇이 바뀌었는지 한 줄로. 듣기용 솔로처럼 결과에 남지 않는 것은 "" (기록하지 않음)
export function describeChange(before, after) {
  const A = JSON.parse(before), B = JSON.parse(after), out = [];
  const ta = new Map(A.tracks.map((t) => [t.id, t])), tb = new Map(B.tracks.map((t) => [t.id, t]));
  const added = B.tracks.filter((t) => !ta.has(t.id)), removed = A.tracks.filter((t) => !tb.has(t.id));
  if (added.length) out.push(`트랙 추가: ${list(added.map((t) => t.name))}`);
  if (removed.length) out.push(`트랙 삭제: ${list(removed.map((t) => t.name))}`);
  const ch = {};
  const note = (k, name) => (ch[k] = ch[k] || []).push(name);
  for (const t of B.tracks) {
    const o = ta.get(t.id);
    if (!o) continue;
    if (o.name !== t.name) out.push(`트랙 이름: ${o.name} → ${t.name}`);
    if (o.origin !== t.origin) out.push(`출처: ${t.name} ${ORIGINS[o.origin]} → ${ORIGINS[t.origin]}`);
    if (o.vol !== t.vol) out.push(`트랙 음량: ${t.name} ${o.vol} → ${t.vol} dB`);
    if (o.pan !== t.pan) note("좌우 위치", t.name);
    if (o.mute !== t.mute) note(t.mute ? "트랙 끄기" : "트랙 켜기", t.name);
    if (!!o.duck !== !!t.duck) note(t.duck ? "덕킹 기준으로 정함" : "덕킹 기준 해제", t.name);
    if (!!o.ref !== !!t.ref) note(t.ref ? "비교용으로 바꿈" : "보통 트랙으로 바꿈", t.name);
  }
  const clips = (p, other) => new Map(p.tracks.filter((t) => other.has(t.id)).flatMap((t) => t.clips.map((c) => [c.id, { c, t }])));
  const ca = clips(A, tb), cb = clips(B, ta);
  for (const [id, { c, t }] of cb) {
    const o = ca.get(id);
    if (!o) { note("클립 추가", t.name); continue; }
    const p = o.c;
    if (o.t.id !== t.id) note("클립을 다른 트랙으로", t.name);
    if (p.offset !== c.offset || p.dur !== c.dur) note("클립 길이", t.name);
    else if (p.start !== c.start) note("클립 위치", t.name);
    if (p.gain !== c.gain) note("클립 음량", t.name);
    if (p.fadeIn !== c.fadeIn || p.fadeOut !== c.fadeOut) note("페이드", t.name);
    if (!!p.mute !== !!c.mute) note(c.mute ? "클립 쉬게 함" : "클립 켬", t.name);
    if (p.name !== c.name) note("클립 이름", t.name);
  }
  for (const [id, { t }] of ca) if (!cb.has(id)) note("클립 삭제", t.name);
  for (const k in ch) out.push(`${k}: ${list(ch[k])}`);
  if (JSON.stringify(A.grid) !== JSON.stringify(B.grid)) out.push(`박자: ${B.grid.bpm} BPM, ${B.grid.sig}박`);
  if (JSON.stringify(A.markers) !== JSON.stringify(B.markers)) out.push(`구간 표시: ${B.markers.length ? list(B.markers.map((m) => m.name)) : "없음"}`);
  if (A.master.vol !== B.master.vol) out.push(`마스터 음량: ${B.master.vol} dB`);
  if (JSON.stringify(A.duck) !== JSON.stringify(B.duck)) out.push(`덕킹 양: ${B.duck.db} dB`);
  if (A.name !== B.name) out.push(`프로젝트 이름: ${B.name}`);
  return out.join(" · ");
}
export function addLog(record, what, now = Date.now()) {
  if (!what) return;
  const L = record.log, last = L[L.length - 1];
  if (last && last.what === what && now - (last.last || last.t) < 120000) { last.n = (last.n || 1) + 1; last.last = now; return; }
  L.push({ t: now, what });
  if (L.length > LOG_MAX) L.splice(0, L.length - LOG_MAX);
}
// 가사를 고칠 때마다 그때의 전문을 남긴다
export function setLyrics(record, text, now = Date.now()) {
  if (text === record.lyrics) return false;
  record.lyrics = text;
  record.lyricLog.push({ t: now, text });
  // 넘치면 맨 처음 것은 남기고 그다음부터 지운다 (처음 쓴 가사가 중요하다)
  if (record.lyricLog.length > LYRIC_MAX) record.lyricLog.splice(1, record.lyricLog.length - LYRIC_MAX);
  return true;
}

// ---------- 정리 ----------
// 트랙마다 완성본에서 들리는 길이(겹친 클립은 한 번만, 뮤트·쉬는 테이크·비교용은 뺌)
export function trackRows(project) {
  const solo = project.tracks.some((t) => t.solo && !t.ref);
  return project.tracks.map((t) => {
    const on = !t.ref && !t.mute && (!solo || t.solo);
    const spans = on ? t.clips.filter((c) => !c.mute).map((c) => [c.start, c.start + c.dur]).sort((a, b) => a[0] - b[0]) : [];
    let sec = 0, end = -1;
    for (const [a, b] of spans) { if (b > end) sec += b - Math.max(a, end); end = Math.max(end, b); }
    return { track: t, sec, clips: t.clips.length, note: t.ref ? "비교용 — 완성본에 들어가지 않음" : on ? "" : "꺼 둠 — 완성본에 들어가지 않음" };
  });
}
// 음원의 출처: 마이크 녹음은 내 녹음, 나머지는 쓰인 트랙의 출처. 여러 출처에 걸치면 사람 쪽으로 부풀리지 않는다
export function sourceOrigin(project, src) {
  if (src.rec) return "human";
  const ts = project.tracks.filter((t) => t.clips.some((c) => c.src === src.id));
  if (!ts.length) return / 테이크 \d+$/.test(src.name) ? "human" : "unused"; // rec 표시가 생기기 전의 녹음
  const main = ts.filter((t) => !t.ref);
  if (!main.length) return "ref";
  const set = new Set(main.map((t) => t.origin));
  return set.size === 1 ? [...set][0] : set.has("ai") && set.size === 2 && set.has("edit") ? "ai" : "edit";
}
// 비어 있거나 서로 맞지 않는 곳. 막지는 않고 알려만 준다
export function checkRecord(project) {
  const r = project.record, out = [];
  const live = project.tracks.filter((t) => !t.ref && t.clips.length);
  const isVocal = (t) => /보컬|코러스|vocal|voice/i.test(t.name);
  for (const k in AREAS) {
    const a = r.areas[k], n = AREAS[k].name;
    if (!a.ai) { out.push(`${n}: AI를 썼는지 아직 고르지 않았습니다.`); continue; }
    if ((a.ai === "none" || a.ai === "part") && !a.mine.trim()) out.push(`${n}: '내가 한 일'이 비어 있습니다.`);
    if ((a.ai === "part" || a.ai === "full") && !(a.tool.trim() && a.how.trim())) out.push(`${n}: 쓴 AI 도구나 쓴 방식이 비어 있습니다.`);
  }
  const ai = live.filter((t) => t.origin === "ai"), aiVocal = ai.filter(isVocal), aiInst = ai.filter((t) => !isVocal(t));
  if (/^(none|na)$/.test(r.areas.vocal.ai) && aiVocal.length) out.push(`보컬: '${AI_USE[r.areas.vocal.ai]}'으로 골랐는데 출처가 'AI 생성'인 트랙(${list(aiVocal.map((t) => t.name))})이 있습니다.`);
  if (r.areas.arrange.ai === "none" && aiInst.length) out.push(`편곡: 'AI를 쓰지 않음'으로 골랐는데 출처가 'AI 생성'인 트랙(${list(aiInst.map((t) => t.name))})이 있습니다.`);
  if (/^(none|part)$/.test(r.areas.lyric.ai) && !r.lyrics.trim()) out.push("작사: 가사가 비어 있습니다.");
  return out;
}

// ---------- 문서 ----------
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const p2 = (n) => String(n).padStart(2, "0");
export function when(t, sec) {
  if (!t) return "알 수 없음";
  const d = new Date(t);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}` + (sec ? ":" + p2(d.getSeconds()) : "");
}
const mmss = (s) => `${Math.floor(Math.round(s) / 60)}:${p2(Math.round(s) % 60)}`;
const csvCell = (v) => {
  let s = String(v == null ? "" : v);
  if (/^[=+\-@\t]/.test(s)) s = "'" + s; // 표 프로그램이 수식으로 읽지 않게
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (rows) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
export const logCsv = (record) => csv([["시작", "끝", "횟수", "한 일"], ...record.log.map((e) => [when(e.t, true), when(e.last || e.t, true), e.n || 1, e.what])]);
export const lyricHistory = (record) => "﻿" + record.lyricLog.map((v, i) => `===== ${i + 1}번째 · ${when(v.t, true)} =====\r\n${v.text.replace(/\r?\n/g, "\r\n")}\r\n`).join("\r\n");

// files = [{ path, group, name, made(넣거나 녹음한 시각), modified(원래 파일의 수정 시각), size, sha }]
export function recordHtml(project, files, now = Date.now(), preview = false) {
  const r = project.record, rows = trackRows(project), todo = checkRecord(project);
  const blank = '<i class="no">비어 있음</i>';
  const text = (s) => (String(s || "").trim() ? esc(s).replace(/\n/g, "<br>") : blank);
  const takes = files.filter((f) => f.group === "human");
  const table = (head, body) => `<div class="w"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body.map((b) => `<tr>${b.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const L = r.log;
  const edits = L.reduce((s, e) => s + (e.n || 1), 0);
  const shares = Object.values(r.areas).some((a) => a.share !== "");
  const TAG = { me: '<span class="tag me">본인이 적음</span>', auto: '<span class="tag">자동 기록</span>' };
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>제작 기록 — ${esc(project.name)}</title>
<style>
body{font:15px/1.65 "Pretendard","Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#1b1b22;background:#fff;max-width:900px;margin:0 auto;padding:32px 20px 60px;word-break:keep-all;overflow-wrap:anywhere}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:34px 0 8px;padding-bottom:6px;border-bottom:1px solid #d5d5de}
p{margin:6px 0}.sub{color:#5b5b68;font-size:13px}.no{color:#9a5b00}.tag{font-size:11px;font-weight:400;color:#5b5b68;border:1px solid #c9c9d4;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:2px}.tag.me{color:#0b5f73;border-color:#8cc3cf}
.w{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{border:1px solid #d5d5de;padding:7px 9px;text-align:left;vertical-align:top}th{background:#f3f3f7;white-space:nowrap}td:first-child{white-space:nowrap}
pre{font:inherit;white-space:pre-wrap;background:#f7f7fa;padding:14px 16px;border-radius:6px;margin:8px 0}code{font:11px/1.4 Consolas,monospace;word-break:break-all}ul{padding-left:20px;margin:6px 0}
@media print{body{padding:0;max-width:none;font-size:12px}tr,pre{break-inside:avoid}h2{break-after:avoid}}
</style></head><body>
<h1>${esc(project.name)}</h1>
<p>제작 기록 · 만든 사람: ${text(r.artist)}</p>
<p class="sub">${when(now)}에 만듦 · Rebroni Light DAW</p>
${r.memo.trim() ? `<p>${text(r.memo)}</p>` : ""}
${todo.length ? `<h2>아직 확인할 점</h2><ul>${todo.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
<h2>영역별 AI 사용과 내 기여${TAG.me}</h2>
${table(["영역", "AI 사용", "쓴 도구", "AI를 쓴 방식", "내가 한 일", ...(shares ? ["내 비중"] : [])], Object.keys(AREAS).map((k) => {
    const a = r.areas[k], off = a.ai === "none" || a.ai === "na";
    return [AREAS[k].name, a.ai ? AI_USE[a.ai] : blank, off && !a.tool.trim() ? "—" : text(a.tool), off && !a.how.trim() ? "—" : text(a.how), a.ai === "na" && !a.mine.trim() ? "—" : text(a.mine), ...(shares ? [a.share === "" ? "—" : esc(a.share) + "%"] : [])];
  }))}
${shares ? '<p class="sub">내 비중은 본인이 어림잡아 적은 값입니다.</p>' : ""}
<h2>가사${TAG.me}</h2>
${r.lyrics.trim() ? `<pre>${esc(r.lyrics)}</pre>` : `<p>${blank}</p>`}
${r.lyricLog.length ? `<p class="sub">이 도구에서 ${r.lyricLog.length}번 저장함 (${when(r.lyricLog[0].t)} ~ ${when(r.lyricLog[r.lyricLog.length - 1].t)}). 그때마다의 가사는 가사-이력.txt에 있습니다.</p>` : ""}
<h2>트랙과 출처${TAG.auto}</h2>
${rows.length ? table(["트랙", "출처", "들리는 길이", "클립", "비고"], rows.map((x) => [esc(x.track.name), ORIGINS[x.track.origin], x.note ? "—" : mmss(x.sec), x.clips, x.note || ""])) : `<p>${blank}</p>`}
<p class="sub">출처는 본인이 트랙마다 고른 값이고, 마이크로 녹음한 트랙은 처음부터 '내 녹음'입니다. 들리는 길이는 자동으로 잰 값입니다.</p>
<h2>내 녹음${TAG.auto}</h2>
${takes.length ? table(["이름", "녹음하거나 넣은 때", "파일"], takes.map((f) => [esc(f.name), when(f.made), esc(f.path)])) : "<p>녹음이 없습니다.</p>"}
<h2>편집 이력${TAG.auto}</h2>
<p>${L.length ? `${when(L[0].t)} ~ ${when(L[L.length - 1].last || L[L.length - 1].t)} 사이의 작업 ${edits}번(편집·녹음·가사 고침 등)을 기록했습니다. 전체는 편집-이력.csv에 있습니다.` : "아직 남은 이력이 없습니다."}</p>
<p class="sub">${when(r.since)}부터 기록했습니다. 그 전의 편집은 들어 있지 않습니다.</p>
<h2>함께 묶은 파일${TAG.auto}</h2>
${files.length ? table(["파일", "크기", "넣은 때", "원래 파일의 수정 시각", "SHA-256"], files.map((f) => [esc(f.path), (f.size / 1048576).toFixed(1) + " MB", when(f.made), f.modified ? when(f.modified) : "—", f.sha ? `<code>${f.sha}</code>` : preview ? "내보낼 때 계산" : "묶지 않음"])) : "<p>없습니다.</p>"}
<h2>이 기록을 읽을 때</h2>
<ul class="sub"><li>시각은 작업한 컴퓨터의 시계를 따릅니다. 제삼자가 확인한 시각이 아닙니다.</li>
<li>SHA-256은 이 기록을 만든 뒤 파일이 바뀌지 않았는지 견주어 볼 때 씁니다.</li>
<li>신고할 때 참고하는 자료이며, 등록이나 저작권 인정을 보장하지 않습니다. 실제 신고는 협회와 유통사의 안내를 따르세요.</li></ul>
</body></html>`;
}
