// Rebroni Light DAW — 타임라인 (눈금자·트랙 레인 캔버스, 클립 선택·이동·트림·페이드 핸들)
import { peakRange, clipEnvelope } from "./engine.js?v=2";
import { MIN_CLIP, clampFades, beatLen, barLen, nearestGrid, sortMarkers } from "./project.js?v=2";

export const TRACK_H = 104;
export const RULER_H = 40;
const MARK_H = 15;   // 눈금자 위쪽 구간 표시 줄 높이
const EDGE = 7;      // 클립 가장자리 트림 영역(px)
const HANDLE = 9;    // 페이드 핸들 크기(px)
const SNAP_PX = 8;   // 자석 거리(px)

export const fmtTime = (t, ms = true) => {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ":" + (ms ? s.toFixed(3).padStart(6, "0") : String(Math.floor(s)).padStart(2, "0"));
};

export class Timeline {
  // app: { project, sources, sel, engine, snap, rec, selMarker, commitStart(), commitEnd(), select(id, trackId), seek(t), changed(), selectMarker(id) }
  constructor(app, els) {
    this.app = app;
    this.els = els; // { ruler, lanes, wrap, rulerWrap, ph, phRuler, hscroll }
    this.pps = 40;     // 초당 픽셀
    this.scrollX = 0;  // 왼쪽 끝의 시간(초)
    this.drag = null;
    this.guide = null; // 자석 안내선 시각
    this.width = 0;
    this._bind();
    new ResizeObserver(() => this.draw()).observe(els.wrap);
  }

  t2x(t) { return (t - this.scrollX) * this.pps; }
  x2t(x) { return this.scrollX + x / this.pps; }

  contentLength() {
    let end = 0;
    for (const t of this.app.project.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.dur);
    return end;
  }

  setZoom(pps, anchorX) {
    const ax = anchorX == null ? this.width / 2 : anchorX;
    const t = this.x2t(ax);
    this.pps = Math.max(2, Math.min(2000, pps));
    this.scrollX = Math.max(0, t - ax / this.pps);
    this.draw();
  }

  fit() {
    const len = Math.max(10, this.contentLength());
    this.pps = Math.max(2, Math.min(2000, (this.width - 30) / len));
    this.scrollX = 0;
    this.draw();
  }

  // 재생 위치가 화면 밖으로 나가면 페이지를 넘긴다
  follow(t) {
    const x = this.t2x(t);
    if (x > this.width - 20 || x < 0) { this.scrollX = Math.max(0, t - 20 / this.pps); this.draw(); }
  }

  // ---------- 그리기 ----------
  _canvas(cv, w, h) {
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      cv.style.width = w + "px"; cv.style.height = h + "px";
    }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return g;
  }

  draw() {
    const { wrap } = this.els;
    this.width = wrap.clientWidth;
    this._drawRuler();
    this._drawLanes();
    this._syncScroll();
    this.drawPlayhead();
  }

  _syncScroll() {
    const hs = this.els.hscroll;
    const vis = this.width / this.pps;
    const max = Math.max(0, this.contentLength() + 10 - vis);
    hs.max = String(Math.max(max, this.scrollX));
    hs.step = String(Math.max(0.01, vis / 200));
    hs.value = String(this.scrollX);
    hs.disabled = max <= 0 && this.scrollX <= 0;
  }

  // 격자를 그릴 간격: 박이 촘촘하면 마디, 마디도 촘촘하면 여러 마디씩
  gridSteps() {
    const gr = this.app.project.grid;
    const beat = beatLen(gr), bar = barLen(gr);
    const beatPx = beat * this.pps, barPx = bar * this.pps;
    let stride = 1;
    while (stride * barPx < 44 && stride < 256) stride *= 2;
    return { gr, beat, bar, beatPx, barPx, stride, snapStep: beatPx >= 12 ? beat : bar };
  }

  _drawRuler() {
    const w = this.width, h = RULER_H;
    const g = this._canvas(this.els.ruler, w, h);
    const { project } = this.app;
    g.strokeStyle = "rgba(255,255,255,.18)";
    g.fillStyle = "#9a9ab0";
    g.font = "11px system-ui, sans-serif";
    g.textBaseline = "top";
    g.beginPath();
    if (project.grid.show) {
      // 마디 번호 (1마디 = grid.offset)
      const s = this.gridSteps();
      const k0 = Math.floor((this.scrollX - s.gr.offset) / s.beat) - 1;
      for (let k = k0; ; k++) {
        const t = s.gr.offset + k * s.beat, x = Math.round(this.t2x(t)) + 0.5;
        if (x > w) break;
        if (x < -1) continue;
        const barIdx = Math.floor(k / s.gr.sig), onBar = ((k % s.gr.sig) + s.gr.sig) % s.gr.sig === 0;
        if (onBar && ((barIdx % s.stride) + s.stride) % s.stride === 0) {
          g.moveTo(x, MARK_H + 9); g.lineTo(x, h);
          g.fillText(String(barIdx + 1), x + 4, MARK_H + 2);
        } else if (onBar && s.barPx >= 8) {
          g.moveTo(x, h - 9); g.lineTo(x, h);
        } else if (!onBar && s.beatPx >= 8) {
          g.moveTo(x, h - 5); g.lineTo(x, h);
        }
      }
    } else {
      const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
      const step = steps.find((v) => v * this.pps >= 70) || 600;
      const minor = step / 5;
      // 정수 칸 번호로 세어 부동소수 누적 오차를 막는다 (눈금 5칸 = 큰 눈금 1칸)
      for (let i = Math.floor(this.scrollX / minor); this.t2x(i * minor) < w; i++) {
        const t = Math.round(i * minor * 1000) / 1000;
        const x = Math.round(this.t2x(t)) + 0.5;
        const major = i % 5 === 0;
        g.moveTo(x, major ? MARK_H + 9 : h - 8); g.lineTo(x, h);
        if (major) g.fillText(step < 1 ? fmtTime(t).replace(/0+$/, "").replace(/\.$/, "") : fmtTime(t, false), x + 4, MARK_H + 2);
      }
    }
    g.stroke();
    // 구간 표시 (Intro·Verse·Chorus…)
    g.fillStyle = "rgba(255,255,255,.04)";
    g.fillRect(0, 0, w, MARK_H);
    this._markHits = [];
    const ms = sortMarkers(project);
    ms.forEach((m, i) => {
      const x = Math.round(this.t2x(m.t));
      const nx = i + 1 < ms.length ? this.t2x(ms[i + 1].t) : Infinity;
      if (nx < 0 || x > w) return;
      const sel = m.id === this.app.selMarker;
      const col = markColor(i);
      g.font = "600 10px system-ui, sans-serif";
      const label = m.name || "구간";
      const tw = Math.min(g.measureText(label).width + 10, Math.max(14, nx - x - 2));
      g.fillStyle = sel ? col : hexA(col, 0.35);
      g.fillRect(x, 1, tw, MARK_H - 2);
      g.fillStyle = sel ? "#000" : "#fff";
      g.save(); g.beginPath(); g.rect(x, 0, tw, MARK_H); g.clip();
      g.fillText(label, x + 5, 3);
      g.restore();
      g.fillStyle = col;
      g.fillRect(x, 0, 2, h);
      this._markHits.push({ id: m.id, x0: x - 2, x1: x + tw });
    });
  }

  _drawLanes() {
    const { project, sources, sel } = this.app;
    const n = project.tracks.length;
    const w = this.width, h = Math.max(n * TRACK_H, 1);
    const g = this._canvas(this.els.lanes, w, h);
    // 레인 배경
    project.tracks.forEach((t, i) => {
      g.fillStyle = i % 2 ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.045)";
      g.fillRect(0, i * TRACK_H, w, TRACK_H);
      g.fillStyle = "rgba(255,255,255,.08)";
      g.fillRect(0, (i + 1) * TRACK_H - 1, w, 1);
    });
    // 박자 격자
    if (project.grid.show) {
      const s = this.gridSteps();
      const k0 = Math.floor((this.scrollX - s.gr.offset) / s.beat) - 1;
      for (let k = k0; ; k++) {
        const x = Math.round(this.t2x(s.gr.offset + k * s.beat));
        if (x > w) break;
        if (x < 0) continue;
        const onBar = ((k % s.gr.sig) + s.gr.sig) % s.gr.sig === 0;
        if (onBar && s.barPx >= 6) { g.fillStyle = "rgba(255,255,255,.09)"; g.fillRect(x, 0, 1, h); }
        else if (!onBar && s.beatPx >= 14) { g.fillStyle = "rgba(255,255,255,.035)"; g.fillRect(x, 0, 1, h); }
      }
    }
    // 고른 구간 바탕 · 구간 경계선
    const ms = sortMarkers(project);
    ms.forEach((m, i) => {
      const x = Math.round(this.t2x(m.t));
      if (m.id === this.app.selMarker) {
        const end = i + 1 < ms.length ? this.t2x(ms[i + 1].t) : w;
        g.fillStyle = hexA(markColor(i), 0.07);
        g.fillRect(x, 0, end - x, h);
      }
      g.fillStyle = hexA(markColor(i), 0.45);
      g.fillRect(x, 0, 1, h);
    });
    const anySolo = project.tracks.some((t) => t.solo);
    project.tracks.forEach((t, i) => {
      const dim = t.mute || (anySolo && !t.solo);
      // 쉬는 테이크를 먼저(아래에) 그린다
      const order = t.clips.filter((c) => c.mute).concat(t.clips.filter((c) => !c.mute));
      for (const c of order) this._drawClip(g, t, c, i * TRACK_H, sources.get(c.src), c.id === sel.clip, dim);
    });
    // 녹음 중인 자리
    const rec = this.app.rec;
    if (rec && rec.active) {
      const ti = project.tracks.findIndex((t) => t.id === rec.trackId);
      const now = this.app.engine.position;
      if (ti >= 0 && now > rec.from) {
        const x0 = this.t2x(rec.from), x1 = this.t2x(now);
        g.fillStyle = "rgba(255,70,70,.28)";
        g.fillRect(x0, ti * TRACK_H + 3, x1 - x0, TRACK_H - 7);
        g.fillStyle = "#ff5a5a";
        g.fillRect(x0, ti * TRACK_H + 3, x1 - x0, 3);
      }
    }
    if (this.guide != null) {
      const x = Math.round(this.t2x(this.guide)) + 0.5;
      g.strokeStyle = "#ffcf6d"; g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      g.setLineDash([]);
    }
  }

  _drawClip(g, t, c, top, src, selected, dim) {
    const x0 = this.t2x(c.start), x1 = this.t2x(c.start + c.dur);
    if (x1 < 0 || x0 > this.width) return;
    const y = top + 3, h = TRACK_H - 7;
    const col = t.color;
    g.save();
    g.globalAlpha = dim || c.mute ? 0.3 : 1;
    // 몸통
    g.beginPath();
    g.roundRect ? g.roundRect(x0, y, Math.max(2, x1 - x0), h, 6) : g.rect(x0, y, Math.max(2, x1 - x0), h);
    g.fillStyle = hexA(col, 0.16);
    g.fill();
    g.save();
    g.clip();
    // 파형
    if (src && src.peaks) {
      const mid = y + 14 + (h - 14) / 2, amp = (h - 18) / 2;
      const spp = src.peaks.sampleRate / this.pps; // 픽셀당 샘플 수
      g.fillStyle = hexA(col, 0.85);
      const xs = Math.max(0, Math.floor(x0)), xe = Math.min(this.width, Math.ceil(x1));
      for (let x = xs; x < xe; x++) {
        const tx = this.x2t(x) - c.start; // 클립 안 시간
        const [lo, hi] = peakRange(src.peaks, c.offset + tx, c.offset + tx + 1 / this.pps, spp);
        const env = clipEnvelope(c, tx);
        const a = Math.max(-1, lo * env), b = Math.min(1, hi * env);
        g.fillRect(x, mid - b * amp, 1, Math.max(1, (b - a) * amp));
      }
    } else {
      g.fillStyle = "#9a9ab0"; g.font = "11px system-ui"; g.fillText("디코딩 중…", x0 + 8, y + 34);
    }
    // 페이드 영역
    const fi = c.fadeIn * this.pps, fo = c.fadeOut * this.pps;
    g.fillStyle = "rgba(0,0,0,.35)";
    if (fi > 0) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + fi, y); g.lineTo(x0, y + h); g.fill(); }
    if (fo > 0) { g.beginPath(); g.moveTo(x1, y); g.lineTo(x1 - fo, y); g.lineTo(x1, y + h); g.fill(); }
    g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 1;
    if (fi > 0) { g.beginPath(); g.moveTo(x0, y + h); g.lineTo(x0 + fi, y); g.stroke(); }
    if (fo > 0) { g.beginPath(); g.moveTo(x1 - fo, y); g.lineTo(x1, y + h); g.stroke(); }
    // 이름 · 게인
    g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(x0, y, x1 - x0, 15);
    g.fillStyle = "#f2f2f7"; g.font = "11px system-ui, sans-serif"; g.textBaseline = "top";
    const label = (c.mute ? "(쉬는 테이크) " : "") + c.name + (c.gain ? `  ${c.gain > 0 ? "+" : ""}${c.gain.toFixed(1)} dB` : "");
    g.fillText(label, Math.max(x0, 0) + 6, y + 2);
    g.restore();
    // 테두리 · 핸들
    g.beginPath();
    g.roundRect ? g.roundRect(x0 + 0.5, y + 0.5, Math.max(2, x1 - x0) - 1, h - 1, 6) : g.rect(x0, y, x1 - x0, h);
    g.strokeStyle = selected ? "#ffffff" : hexA(col, 0.7);
    g.lineWidth = selected ? 2 : 1;
    if (c.mute) g.setLineDash([4, 3]);
    g.stroke();
    g.setLineDash([]);
    if (selected && x1 - x0 > 30) {
      g.fillStyle = "#ffffff";
      g.fillRect(x0 + fi - HANDLE / 2, y, HANDLE, HANDLE);
      g.fillRect(x1 - fo - HANDLE / 2, y, HANDLE, HANDLE);
    }
    g.restore();
  }

  drawPlayhead() {
    const t = this.app.engine.position;
    const x = this.t2x(t);
    const show = x >= 0 && x <= this.width;
    for (const el of [this.els.ph, this.els.phRuler]) {
      el.style.display = show ? "block" : "none";
      el.style.transform = `translateX(${Math.round(x)}px)`;
    }
  }

  // ---------- 조작 ----------
  hit(x, y) {
    const { project, sel } = this.app;
    const ti = Math.floor(y / TRACK_H);
    const track = project.tracks[ti];
    if (!track) return { ti, track: null };
    const top = ti * TRACK_H + 3;
    // 위에 그려진(나중) 클립부터, 켜진 테이크를 쉬는 테이크보다 먼저
    const order = track.clips.filter((c) => c.mute).concat(track.clips.filter((c) => !c.mute));
    for (let i = order.length - 1; i >= 0; i--) {
      const c = order[i];
      const x0 = this.t2x(c.start), x1 = this.t2x(c.start + c.dur);
      if (x < x0 - 2 || x > x1 + 2) continue;
      let zone = "body";
      if (c.id === sel.clip && y - top <= HANDLE + 3 && x1 - x0 > 30) {
        const hi = x0 + c.fadeIn * this.pps, ho = x1 - c.fadeOut * this.pps;
        if (Math.abs(x - hi) <= HANDLE) zone = "fadeIn";
        else if (Math.abs(x - ho) <= HANDLE) zone = "fadeOut";
      }
      if (zone === "body") {
        if (x - x0 <= EDGE && x1 - x0 > EDGE * 3) zone = "left";
        else if (x1 - x <= EDGE && x1 - x0 > EDGE * 3) zone = "right";
      }
      return { ti, track, clip: c, zone };
    }
    return { ti, track };
  }

  // 자석: 후보 시각들 중 가장 가까운 것
  snapTargets(exceptId, withPlayhead = true) {
    const out = withPlayhead ? [0, this.app.engine.position] : [0];
    for (const t of this.app.project.tracks) for (const c of t.clips) {
      if (c.id === exceptId) continue;
      out.push(c.start, c.start + c.dur);
    }
    for (const m of this.app.project.markers) out.push(m.t);
    return out;
  }
  // 박자 격자가 켜져 있으면 가장 가까운 박(촘촘하면 마디)도 후보
  snap(times, targets) {
    if (!this.app.snap) return { d: 0, at: null };
    const lim = SNAP_PX / this.pps;
    let best = { d: 0, at: null, dist: lim };
    const grid = this.app.project.grid.show ? this.gridSteps() : null;
    for (const t of times) {
      const cands = grid ? targets.concat(nearestGrid(grid.gr, t, grid.snapStep)) : targets;
      for (const s of cands) {
        const dist = Math.abs(s - t);
        if (dist < best.dist) best = { d: s - t, at: s, dist };
      }
    }
    return best;
  }
  // 재생 위치를 자석에 붙인다 (구간 표시 추가 등 — 재생 위치 자신은 후보에서 뺀다)
  snapTime(t) {
    const s = this.snap([t], this.snapTargets(null, false));
    return t + s.d;
  }

  _bind() {
    const { lanes, ruler, hscroll, wrap } = this.els;
    const pos = (e, el) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

    lanes.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const p = pos(e, lanes);
      const h = this.hit(p.x, p.y);
      if (!h.clip) {
        this.app.select(null, h.track ? h.track.id : null);
        this.app.seek(Math.max(0, this.x2t(p.x)));
        return;
      }
      this.app.select(h.clip.id, h.track.id);
      const c = h.clip;
      this.drag = {
        zone: h.zone, clip: c, track: h.track, x: p.x, y: p.y, moved: false,
        orig: { start: c.start, offset: c.offset, dur: c.dur, fadeIn: c.fadeIn, fadeOut: c.fadeOut },
        srcDur: this.app.sources.get(c.src)?.buffer?.duration ?? c.offset + c.dur,
        targets: this.snapTargets(c.id),
      };
      lanes.setPointerCapture(e.pointerId);
      this.app.commitStart();
    });

    lanes.addEventListener("pointermove", (e) => {
      const p = pos(e, lanes);
      if (!this.drag) {
        const h = this.hit(p.x, p.y);
        lanes.style.cursor = !h.clip ? "default" : h.zone === "left" || h.zone === "right" ? "ew-resize" : h.zone === "body" ? "grab" : "col-resize";
        return;
      }
      const d = this.drag, c = d.clip, o = d.orig;
      const dt = (p.x - d.x) / this.pps;
      if (!d.moved && Math.abs(p.x - d.x) < 3 && Math.abs(p.y - d.y) < 3) return;
      d.moved = true;
      this.guide = null;
      if (d.zone === "body") {
        lanes.style.cursor = "grabbing";
        let start = Math.max(0, o.start + dt);
        const s = this.snap([start, start + o.dur], d.targets);
        start = Math.max(0, start + s.d); this.guide = s.at;
        c.start = start;
        // 다른 트랙으로 옮기기
        const ti = Math.max(0, Math.min(this.app.project.tracks.length - 1, Math.floor(p.y / TRACK_H)));
        const nt = this.app.project.tracks[ti];
        if (nt && nt !== d.track) {
          d.track.clips.splice(d.track.clips.indexOf(c), 1);
          nt.clips.push(c);
          d.track = nt;
          this.app.sel.track = nt.id;
        }
      } else if (d.zone === "left") {
        let ns = o.start + dt;
        const s = this.snap([ns], d.targets); ns += s.d; this.guide = s.at;
        // 원본 앞부분(offset ≥ 0)과 최소 길이 안에서
        ns = Math.max(o.start - o.offset, Math.min(o.start + o.dur - MIN_CLIP, ns));
        ns = Math.max(0, ns);
        const k = ns - o.start;
        c.start = ns; c.offset = o.offset + k; c.dur = o.dur - k;
        clampFades(c);
      } else if (d.zone === "right") {
        let ne = o.start + o.dur + dt;
        const s = this.snap([ne], d.targets); ne += s.d; this.guide = s.at;
        ne = Math.max(o.start + MIN_CLIP, Math.min(o.start + d.srcDur - o.offset, ne));
        c.dur = ne - o.start;
        clampFades(c);
      } else if (d.zone === "fadeIn") {
        c.fadeIn = Math.max(0, Math.min(c.dur - c.fadeOut, o.fadeIn + dt));
      } else if (d.zone === "fadeOut") {
        c.fadeOut = Math.max(0, Math.min(c.dur - c.fadeIn, o.fadeOut - dt));
      }
      this.draw();
      this.app.changed(true);
    });

    const end = () => {
      if (!this.drag) return;
      const moved = this.drag.moved;
      this.drag = null;
      this.guide = null;
      this.app.commitEnd(moved);
      this.draw();
    };
    lanes.addEventListener("pointerup", end);
    lanes.addEventListener("pointercancel", end);

    // 눈금자: 누르고 끌어서 재생 위치 이동
    let rulerDown = false;
    ruler.addEventListener("pointerdown", (e) => {
      const p = pos(e, ruler);
      // 위쪽 줄의 구간 이름을 누르면 그 구간을 고르고 시작으로 이동
      if (p.y < MARK_H && this._markHits) {
        const m = this._markHits.slice().reverse().find((h) => p.x >= h.x0 && p.x <= h.x1);
        if (m) {
          const mk = this.app.project.markers.find((x) => x.id === m.id);
          this.app.selectMarker(m.id);
          if (mk) this.app.seek(mk.t);
          return;
        }
      }
      rulerDown = true; ruler.setPointerCapture(e.pointerId);
      this.app.seek(Math.max(0, this.x2t(p.x)));
    });
    ruler.addEventListener("pointermove", (e) => { if (rulerDown) this.app.seek(Math.max(0, this.x2t(pos(e, ruler).x)), true); });
    ruler.addEventListener("pointerup", () => { rulerDown = false; });

    // 휠: Ctrl/⌘ = 확대·축소, Shift 또는 가로 휠 = 좌우 이동
    const wheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const x = pos(e, wrap).x;
        this.setZoom(this.pps * Math.pow(1.0015, -e.deltaY), x);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const dx = e.shiftKey ? e.deltaY || e.deltaX : e.deltaX;
        this.scrollX = Math.max(0, this.scrollX + dx / this.pps);
        this.draw();
      }
    };
    wrap.addEventListener("wheel", wheel, { passive: false });
    this.els.rulerWrap.addEventListener("wheel", wheel, { passive: false });
    hscroll.addEventListener("input", () => { this.scrollX = +hscroll.value; this.draw(); });
  }
}

export const MARK_COLORS = ["#ffcf6d", "#6dffb0", "#ff8a5c", "#5cc8ff", "#ff6d8a", "#a98bff"];
export const markColor = (i) => MARK_COLORS[i % MARK_COLORS.length];

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
