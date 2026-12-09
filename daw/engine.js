// Rebroni Light DAW — 오디오 엔진
// - 실시간 재생과 내보내기(OfflineAudioContext)가 같은 buildGraph()를 써서 "들리는 소리 = 내보낸 소리"를 보장한다.
// - 클립은 비파괴 편집: 원본 AudioBuffer는 그대로 두고 { start, offset, dur, gain, fadeIn, fadeOut }만 바꾼다.

export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0 ? -Infinity : 20 * Math.log10(g));

// 트랙이 실제로 들리는지 (뮤트·솔로 반영)
export function audible(track, tracks) {
  const anySolo = tracks.some((t) => t.solo);
  return !track.mute && (!anySolo || track.solo);
}

export function projectLength(project) {
  let end = 0;
  for (const t of project.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.dur);
  return end;
}

// 클립 안의 위치 x(초)에서의 음량 배율 — 화면의 페이드 그림과 같은 식
export function clipEnvelope(c, x) {
  let v = dbToGain(c.gain);
  if (c.fadeIn > 0 && x < c.fadeIn) v *= Math.max(0, x / c.fadeIn);
  if (c.fadeOut > 0 && x > c.dur - c.fadeOut) v *= Math.max(0, (c.dur - x) / c.fadeOut);
  return v;
}

function scheduleClipGain(param, c, at, startIn) {
  const t0 = at - startIn; // 클립의 0초 지점이 놓이는 컨텍스트 시각
  param.setValueAtTime(clipEnvelope(c, startIn), at);
  const pts = [];
  if (c.fadeIn > 0 && c.fadeIn > startIn) pts.push(c.fadeIn);
  if (c.fadeOut > 0 && c.dur - c.fadeOut > startIn) pts.push(c.dur - c.fadeOut);
  pts.push(c.dur);
  pts.sort((a, b) => a - b).forEach((x) => param.linearRampToValueAtTime(clipEnvelope(c, x), t0 + x));
}

// project를 ctx 위에 오디오 그래프로 만든다. from = 재생 시작 위치(초), when = 컨텍스트 시각
// 반환: { sources: AudioBufferSourceNode[], tracks: Map(trackId → { gain, pan }) }
export function buildGraph(ctx, dest, project, sources, from, when) {
  const out = { sources: [], tracks: new Map() };
  for (const t of project.tracks) {
    const on = audible(t, project.tracks);
    if (!on && ctx instanceof OfflineAudioContext) continue;
    const tg = ctx.createGain();
    tg.gain.value = on ? dbToGain(t.vol) : 0;
    const pn = ctx.createStereoPanner();
    pn.pan.value = t.pan;
    tg.connect(pn).connect(dest);
    out.tracks.set(t.id, { gain: tg, pan: pn });
    for (const c of t.clips) {
      if (c.start + c.dur <= from) continue;
      const s = sources.get(c.src);
      if (!s || !s.buffer) continue;
      const startIn = Math.max(0, from - c.start);
      const at = when + Math.max(0, c.start - from);
      const node = ctx.createBufferSource();
      node.buffer = s.buffer;
      const g = ctx.createGain();
      node.connect(g).connect(tg);
      scheduleClipGain(g.gain, c, at, startIn);
      node.start(at, c.offset + startIn, c.dur - startIn);
      out.sources.push(node);
    }
  }
  return out;
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.playing = false;
    this.pos = 0; // 정지 상태의 재생 위치(초)
    this.graph = null;
    this.onEnded = null;
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" }));
    this.master = ctx.createGain();
    const split = ctx.createChannelSplitter(2);
    this.meters = [ctx.createAnalyser(), ctx.createAnalyser()];
    this.meters.forEach((a, i) => { a.fftSize = 2048; split.connect(a, i); });
    this.master.connect(ctx.destination);
    this.master.connect(split);
    this.meterBuf = new Float32Array(2048);
    return ctx;
  }

  async decode(arrayBuffer) {
    const ctx = this.ensure();
    return await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(arrayBuffer, res, rej);
      if (p && p.catch) p.catch(rej);
    });
  }

  get position() {
    if (!this.playing) return this.pos;
    return this.startPos + (this.ctx.currentTime - this.startAt);
  }

  setMaster(db) {
    this.ensure();
    this.master.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.01);
  }

  async play(project, sources, from) {
    const ctx = this.ensure();
    if (ctx.state !== "running") await ctx.resume();
    this._kill();
    const when = ctx.currentTime + 0.04;
    this.startAt = when;
    this.startPos = from;
    this.graph = buildGraph(ctx, this.master, project, sources, from, when);
    this.setMaster(project.master.vol);
    this.playing = true;
  }

  // 재생 중에 트랙 볼륨·팬·뮤트·솔로를 바꾸면 다시 시작하지 않고 값만 바꾼다
  updateLive(project) {
    if (!this.playing || !this.graph) return;
    const now = this.ctx.currentTime;
    for (const t of project.tracks) {
      const n = this.graph.tracks.get(t.id);
      if (!n) continue;
      n.gain.gain.setTargetAtTime(audible(t, project.tracks) ? dbToGain(t.vol) : 0, now, 0.01);
      n.pan.pan.setTargetAtTime(t.pan, now, 0.01);
    }
    this.setMaster(project.master.vol);
  }

  stop(keepPos = true) {
    if (this.playing) this.pos = keepPos ? this.position : 0;
    this._kill();
    this.playing = false;
  }

  seek(t) {
    this.pos = Math.max(0, t);
  }

  _kill() {
    if (!this.graph) return;
    this.graph.sources.forEach((s) => { try { s.stop(); } catch (e) { /* 이미 멈춤 */ } s.disconnect(); });
    this.graph.tracks.forEach((n) => n.pan.disconnect());
    this.graph = null;
  }

  // 채널별 최대 피크(선형)
  readMeters() {
    if (!this.ctx) return [0, 0];
    return this.meters.map((a) => {
      a.getFloatTimeDomainData(this.meterBuf);
      let m = 0;
      for (let i = 0; i < this.meterBuf.length; i++) { const v = Math.abs(this.meterBuf[i]); if (v > m) m = v; }
      return m;
    });
  }
}

// ---------- 파형 피크 (여러 해상도) ----------
// 가장 촘촘한 단계는 256샘플당 최소/최대, 그 위로 4배씩 묶는다.
export function computePeaks(buffer) {
  const n = buffer.length, chs = buffer.numberOfChannels;
  const data = Array.from({ length: chs }, (_, i) => buffer.getChannelData(i));
  const base = 256;
  const len = Math.ceil(n / base);
  const min = new Float32Array(len), max = new Float32Array(len);
  for (let b = 0; b < len; b++) {
    let lo = 0, hi = 0;
    const s = b * base, e = Math.min(n, s + base);
    for (let c = 0; c < chs; c++) {
      const d = data[c];
      for (let i = s; i < e; i++) { const v = d[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
    }
    min[b] = lo; max[b] = hi;
  }
  const levels = [{ size: base, min, max }];
  while (levels[levels.length - 1].min.length > 64) {
    const p = levels[levels.length - 1];
    const l = Math.ceil(p.min.length / 4);
    const mn = new Float32Array(l), mx = new Float32Array(l);
    for (let b = 0; b < l; b++) {
      let lo = 0, hi = 0;
      for (let k = b * 4; k < Math.min(p.min.length, b * 4 + 4); k++) { if (p.min[k] < lo) lo = p.min[k]; if (p.max[k] > hi) hi = p.max[k]; }
      mn[b] = lo; mx[b] = hi;
    }
    levels.push({ size: p.size * 4, min: mn, max: mx });
  }
  return { sampleRate: buffer.sampleRate, levels };
}

// 원본 구간 [t0, t1)초의 최소/최대
export function peakRange(peaks, t0, t1, samplesPerPx) {
  const lv = peaks.levels;
  let L = lv[0];
  for (const l of lv) { if (l.size <= samplesPerPx) L = l; else break; }
  const a = Math.max(0, Math.floor((t0 * peaks.sampleRate) / L.size));
  const b = Math.min(L.min.length, Math.max(a + 1, Math.ceil((t1 * peaks.sampleRate) / L.size)));
  let lo = 0, hi = 0;
  for (let i = a; i < b; i++) { if (L.min[i] < lo) lo = L.min[i]; if (L.max[i] > hi) hi = L.max[i]; }
  return [lo, hi];
}
