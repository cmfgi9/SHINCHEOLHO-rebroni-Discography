// Rebroni Light DAW — 프로젝트 데이터 · 되돌리기 · 기기 저장(IndexedDB)
//
// project = { v, name, master: { vol(dB) }, tracks: [track] }
// track   = { id, name, color, vol(dB), pan(-1..1), mute, solo, clips: [clip] }
// clip    = { id, src, name, start(타임라인 초), offset(원본 안 시작 초), dur(초), gain(dB), fadeIn, fadeOut }
// source  = { id, name, blob, buffer(AudioBuffer), peaks }  ← 원본 음원. 프로젝트 JSON에는 id만 들어간다.

export const COLORS = ["#00e5ff", "#ff2bd6", "#6dffb0", "#ffcf6d", "#a98bff", "#ff8a5c", "#5cc8ff", "#ff6d8a"];
export const MIN_CLIP = 0.02; // 클립 최소 길이(초)

let seq = 0;
export const uid = (p) => p + Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 5);

export function newProject() {
  return { v: 1, name: "새 프로젝트", master: { vol: 0 }, tracks: [] };
}

export function newTrack(project, name) {
  const color = COLORS[project.tracks.length % COLORS.length];
  return { id: uid("t"), name: name || `트랙 ${project.tracks.length + 1}`, color, vol: 0, pan: 0, mute: false, solo: false, clips: [] };
}

export function newClip(src, start) {
  return { id: uid("c"), src: src.id, name: src.name, start: Math.max(0, start), offset: 0, dur: src.buffer.duration, gain: 0, fadeIn: 0, fadeOut: 0 };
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
// sources: 원본 음원 파일(Blob) / meta: "project" → 프로젝트 JSON 문자열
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
  saveSource: (s) => tx("sources", "readwrite", (o) => o.put({ id: s.id, name: s.name, blob: s.blob }, s.id)),
  deleteSource: (id) => tx("sources", "readwrite", (o) => o.delete(id)),
  loadSources: () => tx("sources", "readonly", (o) => o.getAll()),
  saveProject: (json) => tx("meta", "readwrite", (o) => o.put(json, "project")),
  loadProject: () => tx("meta", "readonly", (o) => o.get("project")),
  clear: () => Promise.all([tx("sources", "readwrite", (o) => o.clear()), tx("meta", "readwrite", (o) => o.clear())]),
};
