// Rebroni Light DAW — 프로젝트 데이터 · 되돌리기 · 기기 저장(IndexedDB)
//
// project = { v, name, master: { vol(dB) }, tracks: [track], grid, markers: [marker], duck }
//   grid   = { bpm, sig(한 마디 박 수), offset(1마디 1박이 시작하는 초), show(격자·마디 자석 켜기) }
//   marker = { id, t(초), name }  — 구간 = 이 표시부터 다음 표시(없으면 끝)까지
//   duck   = { db(낮출 양, 음수), attack, release(초) }
// track   = { id, name, color, vol(dB), pan(-1..1), mute, solo, origin, duck, ref, clips: [clip] }
//   ref    = true면 비교용(스템과 함께 넣은 완성곡) — 솔로일 때만 들리고 내보내기에는 들어가지 않는다
//   origin = "ai"(AI 생성) | "edit"(AI + 내 편집) | "human"(내 녹음·연주)  ← 제작 기록의 기여 구분
//   duck   = true면 이 트랙의 클립이 나오는 동안 다른 트랙을 duck.db만큼 낮춘다(내레이션용)
// clip    = { id, src, name, start(타임라인 초), offset(원본 안 시작 초), dur(초), gain(dB), fadeIn, fadeOut, mute }
//   mute   = 쉬는 테이크(같은 자리에 녹음한 다른 테이크를 고르면 켜짐)
// source  = { id, name, blob, rec(마이크 녹음), buffer(AudioBuffer), peaks }  ← 원본 음원. 프로젝트 JSON에는 id만 들어간다.

export const COLORS = ["#00e5ff", "#ff2bd6", "#6dffb0", "#ffcf6d", "#a98bff", "#ff8a5c", "#5cc8ff", "#ff6d8a"];
export const HUMAN_COLOR = "#ff5a5a";
export const MIN_CLIP = 0.02; // 클립 최소 길이(초)
export const EDGE_FADE = 0.01; // 구간 편집으로 이어 붙인 곳의 짧은 페이드(초) — 딸깍 소리 방지
export const ORIGINS = { ai: "AI 생성", edit: "AI+내 편집", human: "내 녹음" };

let seq = 0;
export const uid = (p) => p + Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 5);

export function newProject() {
  return upgrade({ name: "새 프로젝트", master: { vol: 0 }, tracks: [] });
}

// 저장된 예전 프로젝트(v1)에 새 항목의 기본값을 채운다
export function upgrade(p) {
  p.v = 2;
  p.master = p.master || { vol: 0 };
  p.tracks = p.tracks || [];
  p.grid = Object.assign({ bpm: 120, sig: 4, offset: 0, show: false }, p.grid);
  p.markers = Array.isArray(p.markers) ? p.markers : [];
  p.duck = Object.assign({ db: -8, attack: 0.25, release: 0.6 }, p.duck);
  for (const t of p.tracks) {
    if (!t.origin) t.origin = "ai";
    t.duck = !!t.duck;
    t.ref = !!t.ref;
    for (const c of t.clips) c.mute = !!c.mute;
  }
  return p;
}

export function newTrack(project, name, origin = "ai") {
  const color = origin === "human" ? HUMAN_COLOR : COLORS[project.tracks.length % COLORS.length];
  return { id: uid("t"), name: name || `트랙 ${project.tracks.length + 1}`, color, vol: 0, pan: 0, mute: false, solo: false, origin, duck: false, ref: false, clips: [] };
}

export function newClip(src, start) {
  return { id: uid("c"), src: src.id, name: src.name, start: Math.max(0, start), offset: 0, dur: src.buffer.duration, gain: 0, fadeIn: 0, fadeOut: 0, mute: false };
}

export function findClip(project, id) {
  for (const t of project.tracks) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return { track: t, clip: c };
  }
  return null;
}

// 페이드 길이를 클립 길이 안으로 맞춘다
export function clampFades(c) {
  c.fadeIn = Math.max(0, Math.min(c.fadeIn, c.dur));
  c.fadeOut = Math.max(0, Math.min(c.fadeOut, c.dur - c.fadeIn));
}

// 클립을 t(타임라인 초)에서 둘로 나눈다. 나뉘면 오른쪽 클립을 돌려준다.
export function splitClip(track, c, t) {
  const cut = t - c.start;
  if (cut < MIN_CLIP || c.dur - cut < MIN_CLIP) return null;
  const right = { ...c, id: uid("c"), start: t, offset: c.offset + cut, dur: c.dur - cut, fadeIn: 0 };
  c.dur = cut;
  c.fadeOut = 0;
  clampFades(c);
  clampFades(right);
  track.clips.splice(track.clips.indexOf(c) + 1, 0, right);
  return right;
}

// ---------- 박자 격자 ----------
export const beatLen = (g) => 60 / g.bpm;
export const barLen = (g) => (60 / g.bpm) * g.sig;
// t초 → { bar(1부터), beat(1부터) } — 1마디 앞(음수 쪽)은 0마디, −1마디…
export function barBeat(g, t) {
  const b = Math.floor((t - g.offset) / beatLen(g) + 1e-6);
  return { bar: Math.floor(b / g.sig) + 1, beat: ((b % g.sig) + g.sig) % g.sig + 1 };
}
// 가장 가까운 격자선 (step = 박 또는 마디 길이)
export const nearestGrid = (g, t, step) => g.offset + Math.round((t - g.offset) / step) * step;

// ---------- 구간(표시) ----------
export const sortMarkers = (p) => p.markers.sort((a, b) => a.t - b.t);
// 표시 id의 구간 [a, b)
export function sectionOf(p, id, end) {
  const ms = sortMarkers(p);
  const i = ms.findIndex((m) => m.id === id);
  if (i < 0) return null;
  const a = ms[i].t, b = i + 1 < ms.length ? ms[i + 1].t : end;
  return b - a >= MIN_CLIP ? { a, b, marker: ms[i] } : null;
}

// 모든 트랙에서 t에 걸친 클립을 자른다
function cutAll(p, t) {
  for (const tr of p.tracks) for (const c of tr.clips.slice()) {
    if (t > c.start + MIN_CLIP && t < c.start + c.dur - MIN_CLIP) {
      const r = splitClip(tr, c, t);
      if (r) { c.fadeOut = Math.max(c.fadeOut, EDGE_FADE); r.fadeIn = Math.max(r.fadeIn, EDGE_FADE); clampFades(c); clampFades(r); }
    }
  }
}
const EPS = 1e-4;
const inside = (c, a, b) => c.start >= a - EPS && c.start + c.dur <= b + EPS;

// 구간 [a, b)를 바로 뒤에 한 번 더 넣는다 (뒤쪽 클립·표시는 구간 길이만큼 밀림)
export function duplicateRange(p, a, b) {
  const len = b - a;
  cutAll(p, a); cutAll(p, b);
  for (const tr of p.tracks) {
    const copies = tr.clips.filter((c) => inside(c, a, b)).map((c) => ({ ...c, id: uid("c"), start: c.start + len }));
    for (const c of tr.clips) if (c.start >= b - EPS) c.start += len;
    tr.clips.push(...copies);
  }
  const mcopies = p.markers.filter((m) => m.t >= a - EPS && m.t < b - EPS).map((m) => ({ ...m, id: uid("m"), t: m.t + len }));
  for (const m of p.markers) if (m.t >= b - EPS) m.t += len;
  p.markers.push(...mcopies);
  sortMarkers(p);
  return mcopies[0] || null;
}

// 구간 [a, b)를 지우고 뒤쪽을 당긴다
export function deleteRange(p, a, b) {
  const len = b - a;
  cutAll(p, a); cutAll(p, b);
  for (const tr of p.tracks) {
    tr.clips = tr.clips.filter((c) => !inside(c, a, b));
    for (const c of tr.clips) if (c.start >= b - EPS) c.start = Math.max(0, c.start - len);
  }
  p.markers = p.markers.filter((m) => !(m.t >= a - EPS && m.t < b - EPS));
  for (const m of p.markers) if (m.t >= b - EPS) m.t -= len;
  sortMarkers(p);
}

// 같은 트랙에서 c와 겹치는 다른 클립 (테이크 후보)
export function overlapping(track, c) {
  return track.clips.filter((x) => x !== c && x.start < c.start + c.dur - EPS && x.start + x.dur > c.start + EPS);
}

// ---------- 되돌리기 (프로젝트 JSON 스냅샷) ----------
export class History {
  constructor(limit = 100) { this.undoStack = []; this.redoStack = []; this.limit = limit; }
  push(snap) {
    this.undoStack.push(snap);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  undo(current) {
    if (!this.undoStack.length) return null;
    this.redoStack.push(current);
    return this.undoStack.pop();
  }
  redo(current) {
    if (!this.redoStack.length) return null;
    this.undoStack.push(current);
    return this.redoStack.pop();
  }
  clear() { this.undoStack.length = 0; this.redoStack.length = 0; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}

// ---------- 기기 저장 (IndexedDB "rebroni-daw") ----------
// sources: 원본 음원 파일(Blob) / meta: "project" → 프로젝트 JSON 문자열(제작 기록 포함), "file:<id>" → 제작 기록에 붙인 증빙 파일(Blob)
// 서버로 보내지 않는다. 새로고침·다른 페이지(마스터링) 다녀오기 후에도 작업을 이어 하기 위함.
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open("rebroni-daw", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("sources");
        r.result.createObjectStore("meta");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

function tx(store, mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

export const store = {
  saveSource: (s) => tx("sources", "readwrite", (o) => o.put({ id: s.id, name: s.name, blob: s.blob, rec: !!s.rec }, s.id)),
  deleteSource: (id) => tx("sources", "readwrite", (o) => o.delete(id)),
  loadSources: () => tx("sources", "readonly", (o) => o.getAll()),
  saveProject: (json) => tx("meta", "readwrite", (o) => o.put(json, "project")),
  saveFile: (id, blob) => tx("meta", "readwrite", (o) => o.put(blob, "file:" + id)),
  loadFile: (id) => tx("meta", "readonly", (o) => o.get("file:" + id)),
  deleteFile: (id) => tx("meta", "readwrite", (o) => o.delete("file:" + id)),
  loadProject: () => tx("meta", "readonly", (o) => o.get("project")),
  clear: () => Promise.all([tx("sources", "readwrite", (o) => o.clear()), tx("meta", "readwrite", (o) => o.clear())]),
};
