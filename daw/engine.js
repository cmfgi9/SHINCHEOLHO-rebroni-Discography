// Rebroni Light DAW — 오디오 엔진
// - 실시간 재생과 내보내기(OfflineAudioContext)가 같은 buildGraph()를 써서 "들리는 소리 = 내보낸 소리"를 보장한다.
// - 클립은 비파괴 편집: 원본 AudioBuffer는 그대로 두고 { start, offset, dur, gain, fadeIn, fadeOut }만 바꾼다.

export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0 ? -Infinity : 20 * Math.log10(g));

// 트랙이 실제로 들리는지 (뮤트·솔로 반영)
export function audible(track, tracks) {
  // 비교용 트랙(완성곡)은 솔로일 때만, 그때는 그 트랙만 들린다 — 스템과 겹쳐 두 번 울리지 않게
  if (tracks.some((t) => t.ref && t.solo)) return !!track.ref && track.solo;
  if (track.ref) return false;
  const anySolo = tracks.some((t) => t.solo);
  return !track.mute && (!anySolo || track.solo);
}

export function projectLength(project) {
  let end = 0;
  for (const t of project.tracks) for (const c of t.clips) if (!c.mute) end = Math.max(end, c.start + c.dur);
  return end;
}

// ---------- 덕킹 (내레이션이 나올 때 다른 트랙 낮추기) ----------
// 기준 트랙(duck: true, 들리는 것)의 클립 구간으로 정한다 — 소리 크기를 실시간으로 재지 않으므로
// 재생과 내보내기가 언제나 같고, 화면에서 예측할 수 있다.
// 반환: 꺾이는 점 [[초, 배율], …] (없으면 null)
export function duckEnvelope(project) {
  const keys = project.tracks.filter((t) => t.duck && audible(t, project.tracks));
  if (!keys.length) return null;
  const d = project.duck || { db: -8, attack: 0.25, release: 0.6 };
  const low = dbToGain(d.db), atk = Math.max(0.01, d.attack), rel = Math.max(0.01, d.release);
  const iv = [];
  for (const t of keys) for (const c of t.clips) if (!c.mute) iv.push([c.start, c.start + c.dur]);
  if (!iv.length) return null;
  iv.sort((a, b) => a[0] - b[0]);
  // 낮아졌다가 다시 올라가기 전에 다음 구간이 오면 하나로 합친다
  const merged = [iv[0].slice()];
  for (const [a, b] of iv.slice(1)) {
    const m = merged[merged.length - 1];
    if (a - atk <= m[1] + rel) m[1] = Math.max(m[1], b);
    else merged.push([a, b]);
  }
  const pts = [];
  for (const [a, b] of merged) pts.push([a - atk, 1], [a, low], [b, low], [b + rel, 1]);
  return pts;
}
export function envAt(pts, t) {
  if (!pts || !pts.length || t <= pts[0][0]) return 1;
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
      return t1 > t0 ? v0 + ((v1 - v0) * (t - t0)) / (t1 - t0) : v1;
    }
  }
  return pts[pts.length - 1][1];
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
  const duck = duckEnvelope(project);
  for (const t of project.tracks) {
    const on = audible(t, project.tracks);
    if (!on && ctx instanceof OfflineAudioContext) continue;
    const tg = ctx.createGain();
    tg.gain.value = on ? dbToGain(t.vol) : 0;
    const pn = ctx.createStereoPanner();
    pn.pan.value = t.pan;
    if (duck && !t.duck && !t.ref) {
      // 트랙 음량 → 덕킹 → 팬
      const dg = ctx.createGain();
      dg.gain.setValueAtTime(envAt(duck, from), when);
      for (const [pt] of duck) if (pt > from) dg.gain.linearRampToValueAtTime(envAt(duck, pt), when + pt - from);
      tg.connect(dg).connect(pn).connect(dest);
    } else {
      tg.connect(pn).connect(dest);
    }
    out.tracks.set(t.id, { gain: tg, pan: pn });
    for (const c of t.clips) {
      if (c.mute || c.start + c.dur <= from) continue;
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
    this.metro = { on: false, vol: 0.6 }; // 메트로놈 (재생·녹음 중에만, 내보내기에는 들어가지 않음)
    this.grid = null;                     // 메트로놈이 따를 project.grid
    this._clickT = 0;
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

  // 카운트인 중에는 시작 위치보다 앞(작은 값)을 돌려준다
  get position() {
    if (!this.playing) return this.pos;
    return this.startPos + (this.ctx.currentTime - this.startAt);
  }
  get counting() { return this.playing && this.ctx.currentTime < this.startAt; }

  setMaster(db) {
    this.ensure();
    this.master.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.01);
  }

  // opts: { preRoll(초, 카운트인 — 이 동안 메트로놈만), lead(초, 시작까지 여유) }
  async play(project, sources, from, opts = {}) {
    const ctx = this.ensure();
    if (ctx.state !== "running") await ctx.resume();
    this._kill();
    const preRoll = opts.preRoll || 0;
    const when = ctx.currentTime + (opts.lead || 0.04) + preRoll;
    this.startAt = when;
    this.startPos = from;
    this.grid = project.grid;
    this.countFrom = from - preRoll; // 이 시각(타임라인)부터 메트로놈
    this.forceClick = preRoll > 0;   // 카운트인 동안은 메트로놈이 꺼져 있어도 울린다
    this.graph = buildGraph(ctx, this.master, project, sources, from, when);
    this.setMaster(project.master.vol);
    this.playing = true;
    this._clickNext = null;
    this._clickTimer = setInterval(() => this._scheduleClicks(), 25);
    this._scheduleClicks();
  }

  // 메트로놈: 0.15초 앞까지 박자 소리를 예약한다 (타이머가 늦어도 소리 시각은 정확)
  _scheduleClicks() {
    if (!this.playing || !this.grid) return;
    const g = this.grid, ctx = this.ctx, beat = 60 / g.bpm;
    const toCtx = (t) => this.startAt + (t - this.startPos);
    const horizon = this.position + 0.15;
    if (this._clickNext == null) {
      const from = this.countFrom;
      this._clickNext = Math.ceil((from - g.offset) / beat - 1e-6);
    }
    for (;;) {
      const k = this._clickNext, t = g.offset + k * beat;
      if (t > horizon) break;
      this._clickNext++;
      const inCount = t < this.startPos - 1e-6;
      if (!(this.metro.on || (this.forceClick && inCount))) continue;
      const at = toCtx(t);
      if (at < ctx.currentTime - 0.01) continue;
      this.click(at, ((k % g.sig) + g.sig) % g.sig === 0);
    }
  }

  click(at, accent) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(this.metro.vol * (accent ? 1 : 0.6), at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0005, at + 0.05);
    o.connect(g).connect(ctx.destination); // 마스터·미터를 거치지 않는다
    o.start(at); o.stop(at + 0.06);
    o.onended = () => g.disconnect();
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
    clearInterval(this._clickTimer);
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
