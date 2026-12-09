// Rebroni Light DAW — 타임라인 (눈금자·트랙 레인 캔버스, 클립 선택·이동·트림·페이드 핸들)
import { peakRange, clipEnvelope } from "./engine.js?v=1";
import { MIN_CLIP, clampFades } from "./project.js?v=1";

export const TRACK_H = 88;
const EDGE = 7;      // 클립 가장자리 트림 영역(px)
const HANDLE = 9;    // 페이드 핸들 크기(px)
const SNAP_PX = 8;   // 자석 거리(px)

export const fmtTime = (t, ms = true) => {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ":" + (ms ? s.toFixed(3).padStart(6, "0") : String(Math.floor(s)).padStart(2, "0"));
};

export class Timeline {
  // app: { project, sources, sel, engine, snap, commitStart(), commitEnd(), select(id, trackId), seek(t), changed() }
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

  _drawRuler() {
    const w = this.width, h = 28;
    const g = this._canvas(this.els.ruler, w, h);
    const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((s) => s * this.pps >= 70) || 600;
    const minor = step / 5;
    g.strokeStyle = "rgba(255,255,255,.18)";
    g.fillStyle = "#9a9ab0";
    g.font = "11px system-ui, sans-serif";
    g.textBaseline = "top";
    g.beginPath();
    // 정수 칸 번호로 세어 부동소수 누적 오차를 막는다 (눈금 5칸 = 큰 눈금 1칸)
    for (let i = Math.floor(this.scrollX / minor); this.t2x(i * minor) < w; i++) {
      const t = Math.round(i * minor * 1000) / 1000;
      const x = Math.round(this.t2x(t)) + 0.5;
      const major = i % 5 === 0;
      g.moveTo(x, major ? 12 : 20); g.lineTo(x, h);
      if (major) g.fillText(step < 1 ? fmtTime(t).replace(/0+$/, "").replace(/\.$/, "") : fmtTime(t, false), x + 4, 3);
    }
    g.stroke();
  }

  _drawLanes() {
    const { project, sources, sel } = this.app;
    const n = project.tracks.length;
    const w = this.width, h = Math.max(n * TRACK_H, 1);
    const g = this._canvas(this.els.lanes, w, h);
    // 레인 배경 · 초 격자
    project.tracks.forEach((t, i) => {
      g.fillStyle = i % 2 ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.045)";
      g.fillRect(0, i * TRACK_H, w, TRACK_H);
      g.fillStyle = "rgba(255,255,255,.08)";
      g.fillRect(0, (i + 1) * TRACK_H - 1, w, 1);
    });
    const anySolo = project.tracks.some((t) => t.solo);
    project.tracks.forEach((t, i) => {
      const dim = t.mute || (anySolo && !t.solo);
      for (const c of t.clips) this._drawClip(g, t, c, i * TRACK_H, sources.get(c.src), c.id === sel.clip, dim);
    });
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
    g.globalAlpha = dim ? 0.35 : 1;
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
    const label = c.name + (c.gain ? `  ${c.gain > 0 ? "+" : ""}${c.gain.toFixed(1)} dB` : "");
    g.fillText(label, Math.max(x0, 0) + 6, y + 2);
    g.restore();
    // 테두리 · 핸들
    g.beginPath();
    g.roundRect ? g.roundRect(x0 + 0.5, y + 0.5, Math.max(2, x1 - x0) - 1, h - 1, 6) : g.rect(x0, y, x1 - x0, h);
    g.strokeStyle = selected ? "#ffffff" : hexA(col, 0.7);
    g.lineWidth = selected ? 2 : 1;
    g.stroke();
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
    // 위에 그려진(나중) 클립부터
    for (let i = track.clips.length - 1; i >= 0; i--) {
      const c = track.clips[i];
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
  snapTargets(exceptId) {
    const out = [0, this.app.engine.position];
    for (const t of this.app.project.tracks) for (const c of t.clips) {
      if (c.id === exceptId) continue;
      out.push(c.start, c.start + c.dur);
    }
    return out;
  }
  snap(times, targets) {
    if (!this.app.snap) return { d: 0, at: null };
    const lim = SNAP_PX / this.pps;
    let best = { d: 0, at: null, dist: lim };
    for (const t of times) for (const s of targets) {
      const dist = Math.abs(s - t);
      if (dist < best.dist) best = { d: s - t, at: s, dist };
    }
    return best;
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
      rulerDown = true; ruler.setPointerCapture(e.pointerId);
      this.app.seek(Math.max(0, this.x2t(pos(e, ruler).x)));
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

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
