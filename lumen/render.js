/* Lumen Score — 그리기
 * 미리 분석한 곡 데이터를 시간 t에 맞춰 그린다. 막대 EQ 대신 '음악 그 자체'를 그린다:
 *  - 멜로디: 앞으로 올 음표가 희미하게 보이고(악보처럼), 지금 부르는 음은 빛나는 구슬, 지나간 노래는 떠오르는 빛의 리본
 *  - 화성: 5도권 별자리 — 지금 울리는 음들이 이어져 화음의 모양이 된다
 *  - 리듬: 박마다 퍼지는 고리, 킥은 지평선의 물결, 스네어는 불꽃, 하이햇은 반짝임
 *  - 강약: 배경 밝기·확대, 빛의 크기, 입자 수, 가사의 광채
 *  - 구성: 구간이 바뀌면 빛이 한 번 쓸고 지나가고, 절정 구간에는 빛줄기
 *  - 가사: 부르는 글자가 피어났다가, 줄이 끝나면 빛 가루로 흩어진다
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  const toWhite = (c, t) => [c[0] + (255 - c[0]) * t, c[1] + (255 - c[1]) * t, c[2] + (255 - c[2]) * t];
  function lb(arr, t, key) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if ((key ? arr[m][key] : arr[m]) < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  const WORD = (l) => (l < 0.34 ? '고요 · Calm' : l < 0.67 ? '흐름 · Flow' : '고조 · Rise');
  const FONT_KR = '"Gowun Batang","Noto Serif KR","Nanum Myeongjo","Batang",serif';
  const FONT_EN = '"Cormorant Garamond","Georgia",serif';

  // 두 팔레트 사이 색 (배경이 바뀔 때). 숫자 배열(색)만 섞고 나머지는 도착 팔레트 값.
  function mixPalette(a, b, k) {
    const mix = (x, y) => {
      if (Array.isArray(x) && Array.isArray(y)) {
        if (x.length && typeof x[0] === 'number') return x.map((v, i) => Math.round(v + ((y[i] ?? v) - v) * k));
        return y.map((v, i) => (x[i] !== undefined ? mix(x[i], v) : v));
      }
      if (x && y && typeof x === 'object' && typeof y === 'object') { const o = {}; for (const key in y) o[key] = mix(x[key], y[key]); return o; }
      if (typeof x === 'number' && typeof y === 'number') return x + (y - x) * k;
      return y;
    };
    return mix(a, b);
  }

  // 씨앗이 같으면 같은 수열 — 처음부터 같은 간격으로 그리면 미리 보기와 내보낸 영상이 같다
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // 색상(hue) 회전 — 공감각 색에 쓴다
  function hueRot(c, deg) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (d < 1e-6) return c;
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (((h * 60 + deg) % 360) + 360) % 360;
    const C = (1 - Math.abs(2 * l - 1)) * s, X = C * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - C / 2;
    const [a1, a2, a3] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
    return [(a1 + m) * 255, (a2 + m) * 255, (a3 + m) * 255];
  }
  const smooth01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const BG_FADE = 1.8; // 배경 크로스페이드 길이(초)

  class Visualizer {
    // opts.offline: 영상 내보내기용 — 화면 크기를 따르지 않고, 배경 영상 프레임은 밖에서 b.frame으로 넣어 준다
    constructor(canvas, opts = {}) {
      this.offline = !!opts.offline;
      this.lite = !!opts.lite; // 가벼운 모드(휴대폰 미리 보기): 해상도·빛 가루 수를 줄임
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.layers = { cosmos: true, ring: false, nebula: false, fluid: false, terrain: false, melody: true, harmony: true, rhythm: true, lyrics: true, particles: true, blur: false, syn: true, mask: true, score: false, motif: true, band: true };
      this.cosmos = new MV.PrimeCosmos();
      this.ring = new MV.SoundRing();
      this.score = new MV.Score();        // 악보 — 켜면 멜로디 리본 자리를 대신한다
      this.motif = new MV.Motif();        // 돌아오는 빛 — 다시 나오는 구간마다 같은 꽃
      this.band = new MV.BandLight();     // 악기마다 제 빛 — 스템을 넣은 곡에서만
      this.scoreDensity = 'phrases';      // 악보 밀도: lines(선만) · phrases(구절) · bars(마디)
      this.P = MV.defaultPalette();
      this.sprites = new Map();
      this._syn = new Map();              // 공감각 색 캐시 — 배경이 없으면 setPalette가 불리지 않으므로 여기서도 만든다
      this.motion = new MV.Motion();      // 움직임: smooth(부드럽게) · beat(박) · bar(마디) — 장식만 따르고 음표·가사·손짓은 그대로
      this.mt = 0;                        // 움직임 시간(부드럽게면 곡 시각)
      this.mdt = 0;                       // 이번 프레임에 장식이 나아가는 시간(부드럽게면 dt)
      this.bgLight = 'soft';              // 배경 밝기: soft(은은하게 — 빛이 주인공) · bright(밝게) · full(원본 그대로)
      this.A = null;
      this.lyrics = [];
      this.bgs = [];        // 배경 목록 [{ el, kind:'image'|'video', w, h, blur, small, P }]
      this.bgCur = -1;      // 지금 보이는 배경
      this.bgPrev = -1;     // 사라지는 배경 (크로스페이드)
      this.bgFade = 1;
      this._palKey = -1;
      this.bgSeg = [0];     // 배경이 바뀌는 시각들 (구간 시작 + 긴 구간은 마디에서 나눔)
      this.playing = false; // 배경 영상 재생 여부 (app이 알려 줌)
      this.onPalette = null;
      this.fixed = null;
      this.aspect = 0;      // 0 = 창 크기 그대로, 아니면 가로/세로 비율로 맞춰 그림(남는 곳은 검은 띠)
      this.clock = 0;
      this.chroma = new Float32Array(12);
      this.rot = 0;
      this.dynS = 0.15;
      this.parts = [];
      this.nebula = new MV.Nebula();
      this.fluid = null; // 빛의 유체(WebGL) — 처음 켤 때 만든다
      this.terrain = null; // 소리 지형(WebGL) — 처음 켤 때 만든다
      this.gestures = [];      // 기록한 손짓 [{t,u,v,k}] — 곡 시각 기준, 내보내기에서도 그대로 재생
      this.liveTouches = null; // 지금 누르고 있는 손짓(기록하지 않을 때, 미리 보기만)
      this.touchesPx = [];
      this.preset = 'cosmos'; // 장면(프리셋) — 층 구성 + 장면별 표현 조정(성운 밝기·나이테 위치)
      this.show = null;       // 빛의 연출가(MV.Show) — 있으면 구간마다 그림 층과 프리셋을 대신 고른다
      this.lift = this.liftTo = 0; // 돌아오는 꽃을 지평선 위로 올린 정도(소리 지형 = 1)와 옮겨 갈 자리
      this.reset();
      this.resize();
      if (!this.offline) addEventListener('resize', () => this.resize());
    }

    reset() {
      this.rand = mulberry32(0x5eed1);
      this.clock = 0;
      this.wall = 0;      // 움직임과 상관없이 고르게 가는 시계(설명 글이 나타났다 사라지는 시간)
      this.dynS = 0.15;
      this.parts.length = 0;
      this.nebula.reset(this.lite ? 600 : 1800);
      if (this.fluid) this.fluid.reset();
      if (this.terrain) this.terrain.reset();
      this.band.reset();
      this.rings = [];
      this.bumps = [];
      this.twinkles = [];
      this.ptr = null;
      this.lastT = -1;
      this.prevT = -1;
      this.flash = 0;
      this.beatPulse = 0;
      this.rayI = 0;
      this.sweep = null;
      this.secIdx = -1;
      this.dissolved = new Set();
      this.orb = { y: 0, a: 0, init: false };
      this.orbIn = null;  // 악보가 나타나거나 사라지는 동안, 들어오는 장면의 구슬(음의 자리가 달라 따로 움직인다)
      this.awake = {};    // 연출가: 지금 움직이고 있는 흐르는 그림(성운·유체)
      this.hueNow = 0;    // 공감각: 지금 부르는 음 높이 → 색상 회전(도)
      this.brightS = 0.5; // 음색 밝기(부드럽게)
    }

    resize() {
      const dpr = Math.min(devicePixelRatio || 1, this.lite ? 1 : 1.5);
      // 휴대폰에서 사진 고르는 창이 열리고 닫히는 사이 창 크기가 잠깐 0으로 보고될 때가 있다 —
      // 0 크기 캔버스는 drawImage에서 예외가 나므로 그때는 이전 크기를 그대로 둔다
      if (!this.fixed && (innerWidth < 2 || innerHeight < 2) && this.W > 0) return;
      if (this.fixed) {
        this.W = this.fixed.w; this.H = this.fixed.h;
        this.cv.width = this.W; this.cv.height = this.H;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else if (this.aspect) {
        // 녹화될 화면 비율 그대로 미리 보기 — 캔버스는 CSS object-fit: contain으로 가운데 맞춤
        this.W = Math.min(innerWidth, innerHeight * this.aspect);
        this.H = this.W / this.aspect;
        this.cv.width = Math.round(this.W * dpr); this.cv.height = Math.round(this.H * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else {
        this.W = innerWidth; this.H = innerHeight;
        this.cv.width = Math.round(this.W * dpr); this.cv.height = Math.round(this.H * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      for (const l of this.lyrics) l._fs = 0;
    }
    setFixedSize(s) { this.fixed = s; this.resize(); }
    get maxParts() { return this.lite ? 700 : 1500; }
    // 화면 구성(켜고 끈 층 등) — 내보내기용 시각화에 그대로 옮기고, 이후 프리셋의 바탕
    getScene() { return { layers: { ...this.layers }, preset: this.preset, scoreDensity: this.scoreDensity, motion: this.motion.mode, bgLight: this.bgLight, show: this.show }; }
    setScene(sc) { if (sc && 'show' in sc) this.setShow(sc.show); if (sc && sc.layers) Object.assign(this.layers, sc.layers); if (sc && sc.preset) this.preset = sc.preset; if (sc && sc.scoreDensity) this.scoreDensity = sc.scoreDensity; if (sc && sc.motion) this.motion.mode = sc.motion; if (sc && sc.bgLight) this.bgLight = sc.bgLight; }
    get bgK() { return this.bgs.length ? (this.bgLight === 'full' ? 1 : this.bgLight === 'bright' ? 0.6 : 0) : 0; } // 배경을 덮는 어둠을 걷어 내는 정도
    setShow(show) { if (!show) this.awake = {}; this.show = show || null; this.orbIn = null; } // 고치는 동안 지금 흐르는 그림은 끊기지 않게 둔다
    // 연출에 나올 WebGL 그림(유체·지형)을 미리 만들어 둔다 — 재생하다 처음 나오는 순간 멈칫하지 않게
    warmUp() {
      const A = this.A, has = (k) => A && this.show && this.show.cues.some((c) => c.look === k);
      if (has('fluid') && !(this.fluid && this.fluid.tried)) { if (!this.fluid) this.fluid = new MV.Fluid(this.lite); this.fluid.update(this, 0, 0, A, null, null, []); }
      if (has('terrain') && !(this.terrain && this.terrain.A === A)) { if (!this.terrain) this.terrain = new MV.Terrain(this.lite); this.terrain.draw(this, 0, 0, A, this._sheet('fadeCv', this.ctx)); this.terrain.reset(); }
    }
    setAspect(a) { this.aspect = a || 0; this.resize(); }
    dispose() { if (this.fluid) this.fluid.dispose(); if (this.terrain) this.terrain.dispose(); this.fluid = this.terrain = null; }

    setAnalysis(A) { this.A = A; this.reset(); this.cosmos.setAnalysis(A); this.ring.setAnalysis(A); this.score.setAnalysis(A); this.motif.setAnalysis(A); this.band.setAnalysis(A); this.motion.setAnalysis(A); this._planBgs(); }
    setPalette(P) { this.P = P; this.sprites.clear(); this._syn = new Map(); }
    /* ---- 공감각: 높은 음은 색상 +30°, 낮은 음은 −30° (5° 단위로 나눠 캐시 — 스프라이트 수가 늘지 않게) ---- */
    pitchHue(m) {
      if (!this.layers.syn || Number.isNaN(m)) return 0;
      const lo = this.A ? this.A.pitchRange[0] : 55, hi = this.A ? this.A.pitchRange[1] : 79;
      return clamp((m - (lo + hi) / 2) / Math.max(1, (hi - lo) / 2), -1, 1) * 30;
    }
    synRot(c, deg) {
      const q = Math.round(deg / 5) * 5;
      if (!q) return c;
      const key = q + ':' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0);
      let v = this._syn.get(key);
      if (!v) { v = hueRot(c, q).map((x) => Math.round(x)); this._syn.set(key, v); }
      return v;
    }
    // 음의 색. who = 멜로디를 이어받은 악기(없으면 노래 — 12음의 색)
    noteCol(m, who) {
      return who ? this.synRot(this.bandCol(who), this.pitchHue(m) * 0.5) : this.synRot(this.P.pitchColors[((Math.round(m) % 12) + 12) % 12], this.pitchHue(m));
    }
    whoAt(ip) { const k = this.A && this.A.who ? this.A.who[ip] : 0; return k ? this.A.band.parts[k - 1].role : undefined; }
    bandCol(role) { let c = this._syn.get('band:' + role); if (!c) this._syn.set('band:' + role, (c = MV.bandColor(this.P, role))); return c; }
    setLyrics(lines) { this.lyrics = lines || []; this.dissolved = new Set(); }
    /* ---- 배경 (이미지 여러 장 · 영상) ---- */
    // items: [{ el, kind, w, h, P }] — 이미지는 흐린 사본을 미리 만들고, 영상은 프레임마다 작게 줄여 흐리게 쓴다
    setBackgrounds(items) {
      for (const b of this.bgs) if (b.kind === 'video') { b.el.pause(); if (b.url) URL.revokeObjectURL(b.url); }
      this.bgs = items || [];
      for (const b of this.bgs) {
        if (b.kind === 'image') {
          const w = 480, h = Math.max(1, Math.round((480 * b.h) / b.w));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const g = c.getContext('2d');
          g.filter = 'blur(7px)';
          g.drawImage(b.el, -10, -10, w + 20, h + 20);
          b.blur = c;
        } else {
          const c = document.createElement('canvas');
          c.width = 96; c.height = Math.max(1, Math.round((96 * b.h) / b.w));
          b.small = c;
        }
      }
      this.bgCur = this.bgs.length ? 0 : -1;
      this.bgPrev = -1;
      this.bgFade = 1;
      this._planBgs();
      if (this.bgs.length) this._applyPalette(this.bgs[0].P);
    }
    setBackground(img) { // 예전 방식 호환: 이미지 한 장
      this.setBackgrounds(img ? [{ el: img, kind: 'image', w: img.naturalWidth || img.width, h: img.naturalHeight || img.height, P: MV.extractPalette(img) }] : []);
    }
    // 배경이 바뀌는 시각: 구간이 시작할 때. 배경이 구간보다 많으면 긴 구간을 마디 경계에서 반으로 나눠 자리를 만든다.
    _planBgs() {
      const A = this.A, n = this.bgs.length;
      this._palKey = -1;
      if (!A || n < 2) { this.bgSeg = [0]; return; }
      const seg = A.sections.map((x) => [x.t0, x.t1]);
      const bars = A.beats.filter((_, k) => A.downbeat[k]);
      while (seg.length < n) {
        let li = 0;
        for (let i = 1; i < seg.length; i++) if (seg[i][1] - seg[i][0] > seg[li][1] - seg[li][0]) li = i;
        const [a, b] = seg[li];
        if (b - a < 12) break;
        let m = (a + b) / 2, best = m, bd = Infinity;
        for (const x of bars) { const d = Math.abs(x - m); if (x > a + 4 && x < b - 4 && d < bd) { bd = d; best = x; } }
        seg.splice(li, 1, [a, best], [best, b]);
      }
      this.bgSeg = seg.map((x) => x[0]);
      this.bgSeg[0] = 0;
      this._palKey = -1;
    }
    // 시각 t의 배경 상태 — 시간만으로 정해진다(이동·내보내기 모두 같은 결과)
    //   { seg: 배경 구간 번호, cur, prev(-1=없음), fade 0..1, local(i) = 그 배경이 보인 지 몇 초 }
    bgStateAt(t) {
      const n = this.bgs.length;
      if (!n) return { seg: -1, cur: -1, prev: -1, fade: 1 };
      if (n < 2) return { seg: 0, cur: 0, prev: -1, fade: 1, t0: 0, p0: 0 };
      let j = 0;
      while (j + 1 < this.bgSeg.length && t >= this.bgSeg[j + 1]) j++;
      const t0 = this.bgSeg[j], fade = j > 0 ? clamp((t - t0) / BG_FADE, 0, 1) : 1;
      const cur = j % n, prev = fade < 1 ? (j - 1) % n : -1;
      return { seg: j, cur, prev: prev === cur ? -1 : prev, fade, t0, p0: j > 0 ? this.bgSeg[j - 1] : 0 };
    }
    // 지금 그려야 할 배경 영상과 그 영상 안의 시각 (내보내기에서 프레임을 미리 준비할 때)
    bgVideosAt(t) {
      const s = this.bgStateAt(t), out = [];
      for (const [i, t0] of [[s.cur, s.t0], [s.prev, s.p0]]) {
        const b = this.bgs[i];
        if (i >= 0 && b && b.kind === 'video') out.push({ i, local: Math.max(0, t - (t0 || 0)) });
      }
      return out;
    }
    // 배경이 바뀔 때 빛의 색도 함께 옮겨 간다 (몇 단계로 나눠 — 빛 스프라이트를 프레임마다 새로 만들지 않게)
    _applyPalette(P) {
      this.setPalette(P);
      if (this.onPalette) this.onPalette(P);
    }
    _updateBg(t) {
      const s = this.bgStateAt(t);
      this.bgCur = s.cur; this.bgPrev = s.prev; this.bgFade = s.fade;
      // 팔레트는 6단계로 나눠 옮긴다 (빛 스프라이트를 프레임마다 새로 만들지 않게)
      const step = s.prev >= 0 ? Math.round(s.fade * 6) : 6, key = s.seg * 8 + step;
      if (key !== this._palKey) {
        this._palKey = key;
        this._applyPalette(step >= 6 ? this.bgs[s.cur].P : mixPalette(this.bgs[s.prev].P, this.bgs[s.cur].P, step / 6));
      }
      if (this.offline) return;
      // 보이는 영상만 재생 (나머지는 멈춰 기기 부담을 줄임). 영상 안의 시각은 '그 배경이 보인 지 몇 초'(반복) — 내보낸 영상과 같게
      const need = new Map(this.bgVideosAt(t).map((v) => [v.i, v.local]));
      this.bgs.forEach((b, i) => {
        if (b.kind !== 'video') return;
        const on = need.has(i);
        if (on) {
          const d = b.el.duration || 0, want = d ? need.get(i) % d : 0;
          if (d && Math.abs(b.el.currentTime - want) > (this.playing ? 0.35 : 0.06) && Math.abs(b.el.currentTime - want) < d - 0.35) b.el.currentTime = want;
        }
        if (on && this.playing && b.el.paused) b.el.play().catch(() => {});
        else if ((!on || !this.playing) && !b.el.paused) b.el.pause();
      });
    }
    _drawBgItem(b, alpha, dyn) {
      const ctx = this.ctx, W = this.W, H = this.H;
      let src = b.kind === 'video' && this.offline ? b.frame : b.el;
      if (!src) return;
      if (this.layers.blur) {
        if (b.kind === 'image') src = b.blur;
        else { b.small.getContext('2d').drawImage(src, 0, 0, b.small.width, b.small.height); src = b.small; }
      }
      const [ox, oy, dw, dh] = this._bgRect(b, dyn);
      ctx.globalAlpha = alpha;
      ctx.drawImage(src, ox, oy, dw, dh);
      ctx.globalAlpha = 1;
    }
    _bgRect(b, dyn) {
      const W = this.W, H = this.H;
      const mo = this.motion, on = mo.on;
      const zoom = 1.05 + 0.03 * dyn + (on ? 0.028 * mo.kick(this.mt0) + (mo.bar ? 0.012 * mo.inhale(this.mt0) : 0) : 0.012 * this.beatPulse);
      const sc = Math.max(W / b.w, H / b.h) * zoom;
      const dw = b.w * sc, dh = b.h * sc;
      // 세로로 남는 그림은 위쪽(얼굴이 있는 곳)을 더 보이게 — 가로로 남으면 가운데
      const fy = dh > H * 1.02 ? 0.2 : 0.5;
      let ox = (W - dw) / 2 + Math.sin(this.clock * 0.05) * W * 0.012, oy = (H - dh) * fy + Math.cos(this.clock * 0.04) * H * 0.01;
      if (mo.bar) { // 마디마다 첫 박에 카메라가 새 자리로 옮겨 간다 (그림 끝이 보이지 않는 안에서)
        const [px, py] = mo.pan(this.mt0);
        ox = clamp(ox + px * W * 0.012, W - dw, 0); oy = clamp(oy + py * H * 0.009, H - dh, 0);
      }
      return [ox, oy, dw, dh];
    }
    /* ---- 밝은 곳 피하기: 배경의 밝기 지도(64px) — 밝은 곳(얼굴·하늘)일수록 진하게 ----
     * 이미지는 처음 쓸 때 한 번, 영상은 처음 그릴 수 있는 프레임으로 한 번 만든다(시간에 따라 바꾸지 않음). */
    _bgMask(b) {
      if (b.mask) return b.mask;
      const src = b.kind === 'video' ? (this.offline ? b.frame : b.el.readyState >= 2 ? b.el : null) : b.el;
      if (!src) return null;
      const w = 64, h = Math.max(1, Math.round((64 * b.h) / b.w));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(src, 0, 0, w, h);
      const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h;
      const Ls = new Float32Array(n);
      for (let i = 0; i < n; i++) Ls[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
      // 그림마다 상대적으로: 그 그림에서 밝은 쪽 상위 ~35%부터 덜어 내기 시작해 상위 3%에서 가장 진하게
      const so = Float32Array.from(Ls).sort(), lo = Math.max(0.22, so[Math.floor(n * 0.65)]), hi = Math.max(lo + 0.12, so[Math.floor(n * 0.97)]);
      for (let i = 0; i < n; i++) {
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 0;
        d[i * 4 + 3] = Math.round(255 * smooth01(lo, hi, Ls[i]));
      }
      g.putImageData(im, 0, 0);
      // 경계를 부드럽게
      const c2 = document.createElement('canvas');
      c2.width = w; c2.height = h;
      const g2 = c2.getContext('2d');
      g2.filter = 'blur(2px)';
      g2.drawImage(c, 0, 0);
      b.mask = c2;
      return c2;
    }
    _applyMask(g, dyn) {
      const S = 0.78; // 가장 밝은 곳에서 빛을 78%까지 덜어 낸다
      g.globalCompositeOperation = 'destination-out';
      const e = this.bgFade * this.bgFade * (3 - 2 * this.bgFade);
      const items = this.bgPrev >= 0 ? [[this.bgPrev, 1 - e], [this.bgCur, e]] : [[this.bgCur, 1]];
      for (const [i, w] of items) {
        const b = this.bgs[i], m = b && this._bgMask(b);
        if (!m || w < 0.01) continue;
        const [ox, oy, dw, dh] = this._bgRect(b, dyn);
        g.globalAlpha = S * w;
        g.drawImage(m, ox, oy, dw, dh);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    _sprite(c, kind) {
      const key = (kind || 'glow') + c.map((v) => v | 0).join(',');
      let s = this.sprites.get(key);
      if (s) return s;
      const N = 64;
      s = document.createElement('canvas');
      s.width = s.height = N;
      const g = s.getContext('2d');
      const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
      gr.addColorStop(0, rgba(toWhite(c, 0.65), 1));
      gr.addColorStop(0.14, rgba(c, 0.85));
      gr.addColorStop(0.42, rgba(c, 0.22));
      gr.addColorStop(1, rgba(c, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, N, N);
      if (kind === 'star') {
        g.globalCompositeOperation = 'lighter';
        for (const [w, h] of [[N, 2], [2, N]]) {
          const lg = w > h ? g.createLinearGradient(0, 0, N, 0) : g.createLinearGradient(0, 0, 0, N);
          lg.addColorStop(0, rgba(c, 0));
          lg.addColorStop(0.5, rgba(toWhite(c, 0.5), 0.9));
          lg.addColorStop(1, rgba(c, 0));
          g.fillStyle = lg;
          g.fillRect((N - w) / 2, (N - h) / 2, w, h);
        }
      }
      this.sprites.set(key, s);
      return s;
    }

    _spawn(x, y, n, o) {
      const cols = o.cols || [this.P.primary];
      const R = this.rand, cap = this.maxParts;
      for (let i = 0; i < n && this.parts.length < cap; i++) {
        const a = o.angle != null ? o.angle + (R() - 0.5) * (o.spread || TAU) : R() * TAU;
        const sp = lerp(o.vmin || 20, o.vmax || 120, R());
        this.parts.push({
          x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: 0,
          life: lerp(o.lmin || 0.8, o.lmax || 1.8, R()),
          size: lerp(o.smin || 6, o.smax || 16, R()),
          col: cols[(R() * cols.length) | 0],
          kind: o.kind || 'dot', seed: R() * 10, a: o.alpha || 0.8,
        });
      }
    }

    /* ---- 시간축 샘플 ---- */
    _sample(t) {
      const A = this.A;
      const io = clamp(Math.round((t - A.offO) * A.fpsO), 0, A.dyn.length - 1);
      const ip = clamp(Math.round((t - A.offP) * A.fpsP), 0, A.pitch.length - 1);
      return { io, ip, dyn: A.dyn[io], energy: A.energy[io], pitch: A.pitch[ip], conf: A.conf[ip] };
    }
    _section(t) {
      const S = this.A.sections;
      for (let i = 0; i < S.length; i++) if (t >= S[i].t0 && t < S[i].t1) return i;
      return S.length - 1;
    }

    /* ---- 이벤트 (박·타격·음표·구간) ---- */
    _resync(t) {
      const A = this.A;
      this.ptr = {
        beat: lb(A.beats, t), kick: lb(A.kick, t, 't'), snare: lb(A.snare, t, 't'),
        hat: lb(A.hat, t, 't'), note: lb(A.notes, t, 't0'),
      };
      this.secIdx = this._section(t);
      this.dissolved = new Set();
      for (let k = 0; k < this.lyrics.length; k++) {
        const L = this.lyrics[k];
        if (t > this._dissolveAt(k)) this.dissolved.add(k);
      }
      this.rings.length = 0;
      this.bumps.length = 0;
      this.cosmos.stage = -1; // 이동하면 지금 단계 설명을 다시 보여 준다
    }

    _events(t, geo) {
      const A = this.A;
      if (!this.ptr || this.lastT < 0 || t < this.lastT - 0.05 || t - this.lastT > 0.6) {
        this._resync(t);
        return;
      }
      if (t <= this.lastT) return;
      const p = this.ptr, P = this.P, lv = geo.secLevel, mo = this.motion;
      while (p.beat < A.beats.length && A.beats[p.beat] <= t) {
        const strong = A.downbeat[p.beat];
        if (mo.bar && !strong) { p.beat++; continue; } // 마디: 큰 움직임은 첫 박에만
        if (this.layers.rhythm) this.rings.push({ born: t, strong });
        this.beatPulse = strong ? 1 : 0.55;
        this.cosmos.onBeat(strong);
        if (mo.on) { // 떠 있던 빛 가루가 박에 밀려난다
          const k = (mo.bar ? 80 : strong ? 60 : 34) * geo.u;
          for (const q of this.parts) if (q.kind !== 'spark') { const dx = q.x - geo.cx, dy = q.y - geo.cy, d = Math.sqrt(dx * dx + dy * dy) + 30; q.vx += (dx / d) * k; q.vy += (dy / d) * k; }
        }
        if (strong && lv > 0.55) this.flash = Math.max(this.flash, 0.35 + 0.5 * lv);
        p.beat++;
      }
      while (p.kick < A.kick.length && A.kick[p.kick].t <= t) {
        const e = A.kick[p.kick++];
        if (this.layers.rhythm) this.bumps.push({ x: this.W * (0.5 + (this.rand() - 0.5) * 0.5), born: t, amp: (8 + 26 * e.s) * (0.6 + 0.6 * this.dynS) * (mo.bar ? 0.45 + 0.9 * mo.kick(t) : 1) });
      }
      while (p.snare < A.snare.length && A.snare[p.snare].t <= t) {
        const e = A.snare[p.snare++];
        if (this.layers.rhythm && this.layers.particles) {
          const a = this.rand() * TAU;
          const x = geo.cx + Math.cos(a) * geo.R, y = geo.cy + Math.sin(a) * geo.R;
          this._spawn(x, y, Math.round(6 + 12 * e.s * (0.5 + lv)), {
            angle: a, spread: 1.1, vmin: 160, vmax: 420, lmin: 0.25, lmax: 0.6, kind: 'spark', cols: [P.highlight, P.accent], alpha: 0.75,
          });
        }
      }
      while (p.hat < A.hat.length && A.hat[p.hat].t <= t) {
        const e = A.hat[p.hat++];
        if (this.layers.rhythm && this.twinkles.length < 60) {
          this.twinkles.push({ x: this.rand() * this.W, y: this.H * (0.06 + this.rand() * 0.6), born: t, s: e.s });
        }
      }
      while (p.note < A.notes.length && A.notes[p.note].t0 <= t) {
        const n = A.notes[p.note++];
        if (this.layers.melody && this.layers.particles) {
          const col = n.who ? this.bandCol(n.who) : P.pitchColors[((Math.round(n.midi) % 12) + 12) % 12];
          this._spawn(geo.playX, geo.Y(n.midi), Math.round(5 + 16 * n.vel * (0.6 + 0.6 * lv)), {
            vmin: 30, vmax: 140 + 120 * n.vel, lmin: 0.9, lmax: 2.2, smin: 5, smax: 15, cols: [col, P.highlight],
          });
        }
      }
      // 마디 모드: 절정의 첫 박에서 한 번 크게 터진다 (성운·유체·지형은 각자 터뜨린다)
      if (mo.bar) for (const d of mo.drops) if (d.big && d.t > this.lastT && d.t <= t) this._burst(geo, t);
      const si = this._section(t);
      if (si !== this.secIdx) {
        this.secIdx = si;
        const s = A.sections[si];
        if (!s.cont) this.sweep = { born: t, label: s.chorus ? 'Chorus' : s.label, note: [s.chorus ? '후렴' : '', s.nth > 1 ? `${s.nth}번째` : ''].filter(Boolean).join(' '), level: s.level, climax: !!s.climax };
      }
    }

    _burst(geo, t) {
      const P = this.P;
      this.flash = 1.6;
      this.beatPulse = 2.4;   // 가운데 빛이 한 번 크게 부푼다
      this.cosmos.rotV += 0.22;
      if (this.layers.rhythm) for (const big of [1, 1.6, 2.3]) this.rings.push({ born: t, strong: true, big });
      if (this.layers.particles) for (let i = 0; i < 2; i++) {
        this._spawn(geo.cx, geo.cy, this.lite ? 60 : 130, { vmin: 60 * geo.u, vmax: 620 * geo.u, lmin: 1, lmax: 3, smin: 10 * geo.u, smax: 34 * geo.u, kind: i ? 'spark' : 'dot', cols: [P.highlight, P.accent, P.primary], alpha: 0.9 });
      }
    }

    /* ---- 한 프레임 ---- */
    frame(t, dt) {
      const keep = this.layers, preset = this.preset;
      try { this._frame(t, dt, this.A && this.show ? this.show.at(t) : null); }
      finally { this.layers = keep; this.preset = preset; } // 연출가가 갈아입힌 층을 되돌린다 (메뉴에서 고른 것은 그대로)
    }

    /* 장면 하나가 이 프레임에 그릴 것. look이 없으면 메뉴에서 고른 층 그대로, 있으면 그림 층만 그 장면의 것으로
     * (가사·공감각 같은 스타일과 손으로 얹은 악보는 고른 대로 남는다) */
    _scene(look, geo, user, preset) {
      const A = this.A, layers = look ? { ...user, ...MV.LOOKS[look], score: look === 'score' || user.score } : user;
      const s = { layers, preset: look || preset, geo, sg: null };
      this._wear(s);
      // 악보: 음의 자리(지금 위치·높이·빠르기)를 악보에 맞춘다 — 별자리로 가는 실·음표의 빛 가루도 따라온다
      if (A && layers.score) { const g = (s.sg = this.score.geo(this)); s.geo = { ...geo, playX: g.playX, pps: g.pps, Y: g.Y }; }
      s.lift = s.preset === 'terrain' && layers.terrain ? 1 : 0;
      s.on = {
        terrain: !!A && layers.terrain, fluid: !!A && layers.fluid, nebula: !!A && layers.nebula, cosmos: !!A && layers.cosmos, ring: !!A && layers.ring,
        rays: !(s.sg && s.sg.big), // 악보 장면은 악보와 가사만
        band: !!A && !!A.band && layers.band && s.preset !== 'score' && s.preset !== 'archive',
        motif: !!A && layers.motif && s.preset !== 'score' && s.preset !== 'archive', // 악보·나이테는 그 그림만
        harmony: !!A && layers.harmony, rhythm: !!A && layers.rhythm, melody: !!A && layers.melody && !s.sg, particles: layers.particles, score: !!s.sg,
      };
      return s;
    }
    _wear(s) { this.layers = s.layers; this.preset = s.preset; }

    // st: 연출가가 정한 지금 장면 { look, was, e } — 없으면 메뉴에서 고른 장면 하나
    _frame(t, dt, st) {
      const ctx = this.ctx, W = this.W, H = this.H, P = this.P, A = this.A;
      dt = clamp(dt, 0, 0.1);
      // 움직임 시간: 장식은 mdt만큼, 소리를 따라가는 것(강약·색·가사·악보)은 dt만큼 나아간다
      const mo = this.motion, run = mo.on && this.lastT >= 0 && t > this.lastT && t - this.lastT < 0.6;
      const mdt = (this.mdt = run ? dt * clamp((mo.at(t) - mo.at(this.lastT)) / (t - this.lastT), 0, 8) : dt);
      this.mt0 = t;
      this.mt = mo.at(t);
      this.clock += mdt;
      this.wall += dt;
      let s = { dyn: 0.12, energy: 0.15, pitch: NaN, conf: 0, io: 0, ip: 0 };
      let secLevel = 0.3, climax = false;
      if (A) {
        s = this._sample(t);
        const sec = A.sections[this._section(t)];
        if (sec) { secLevel = sec.level; climax = !!sec.climax; }
      }
      this.dynS += (s.dyn - this.dynS) * Math.min(1, dt * 12);
      const dyn = this.dynS;
      if (A) {
        this.brightS += (A.bright[s.io] - this.brightS) * Math.min(1, dt * 3);
        const ht = Number.isNaN(s.pitch) ? this.hueNow * 0.5 : this.pitchHue(s.pitch);
        this.hueNow += (ht - this.hueNow) * Math.min(1, dt * 2);
      }

      const lo = A ? A.pitchRange[0] : 55, hi = A ? A.pitchRange[1] : 79;
      const geo0 = {
        W, H, secLevel,
        cx: W * 0.5, cy: H * 0.42, R: Math.min(W, H) * (0.27 + 0.025 * s.energy),
        playX: W * 0.4, pps: W / 9.5, u: clamp(Math.min(W, H) / 800, 0.6, 1.6),
        Y: (m) => H * 0.64 - ((m - lo) / (hi - lo)) * H * 0.46,
      };
      /* 장면: 보통은 하나(Y). 연출가가 장면을 넘기는 동안만 나가는 장면(X)이 함께 있다 —
       * 두 장면에 다 있는 층은 그대로 이어지고, 한쪽에만 있는 층은 나가는 만큼 흐려지고 들어오는 만큼 짙어진다 */
      const user = this.layers, preset = this.preset, e = st ? st.e : 1;
      const X = st && st.was ? this._scene(st.was, geo0, user, preset) : null, Y = this._scene(st && st.look, geo0, user, preset);
      const now = X && e < 0.5 ? X : Y, geo = now.geo; // 박·음표가 일으키는 빛은 더 많이 보이는 장면을 따른다
      const both = { ...Y.on }, outs = {}, ins = {};
      if (X) for (const k in both) {
        both[k] = X.on[k] && Y.on[k] && (k !== 'score' || X.sg.big === Y.sg.big);
        outs[k] = X.on[k] && !both[k];
        ins[k] = Y.on[k] && !both[k];
      }
      this._wear(now);
      // 음의 자리가 다른 두 장면(악보가 나타나거나 사라짐)은 구슬도 따로 움직인다
      if (X && (X.sg ? (Y.sg ? X.sg.big !== Y.sg.big : true) : !!Y.sg)) this.orbIn = this.orbIn || { y: 0, a: 0, init: false };
      else if (this.orbIn) { this.orb = this.orbIn; this.orbIn = null; }
      const orbX = this.orb, orbY = this.orbIn || this.orb;

      // 손짓: 기록된 것(곡 시각) + 지금 누르는 것
      const tu = (this.gestures.length ? MV.gestureAt(this.gestures, t) : []).concat(this.liveTouches || []);
      this.touchesPx = tu.map((g) => ({ x: g.u * W, y: g.v * H, kind: g.kind, s: g.s, age: g.age || 0 }));
      if (A) this._events(t, geo);

      // 1. 배경
      if (this.bgs.length) this._updateBg(t);
      this.beatPulse *= Math.pow(0.02, dt);
      this.flash *= Math.pow(0.015, dt);
      this._drawBg(dyn);
      // 소리 지형: 배경은 지평선 너머 하늘, 지형은 보통 합성으로 덮는다(WebGL을 못 쓰면 성운으로 대신)
      let terrOn = false;
      if (both.terrain || outs.terrain || ins.terrain) {
        if (!this.terrain) this.terrain = new MV.Terrain(this.lite);
        // 밝은 곳 피하기: 산도 얼굴처럼 밝은 곳에선 비쳐 보이게 따로 그려 덜어 낸 뒤 얹는다
        const tm = this.layers.mask && this.bgCur >= 0, w = outs.terrain ? 1 - e : ins.terrain ? e : 1;
        const g = tm ? this._sheet('terrCv', ctx) : ctx;
        if (!tm) ctx.globalAlpha = w;
        this.terrain.draw(this, t, dt, A, g);
        ctx.globalAlpha = 1;
        terrOn = this.terrain.ok;
        if (tm && terrOn) {
          this._applyMask(g, dyn);
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = w;
          ctx.drawImage(this.terrCv, 0, 0);
          ctx.restore();
        }
      }

      // 밝은 배경: 빛 아래에 옅은 그늘을 깔아야 빛이 보인다
      if (both.melody) this._shadeMelody(t, geo);
      else if (outs.melody) this._shadeMelody(t, X.geo, 1 - e);
      else if (ins.melody) { this.orb = orbY; this._shadeMelody(t, Y.geo, e); this.orb = orbX; }

      // 2. 빛 (더하기 합성) — 밝은 곳 피하기가 켜져 있으면 빛만 따로 그려 밝기 지도로 덜어 낸 뒤 얹는다
      const useMask = this.layers.mask && this.bgCur >= 0;
      const main = ctx;
      if (useMask) this.ctx = this._sheet('lightCv', main);
      this.ctx.globalCompositeOperation = 'lighter';
      const rayTarget = A && (climax || secLevel > 0.78) ? 1 : 0;
      this.rayI += (rayTarget - this.rayI) * Math.min(1, dt * 0.8);
      const c = { t, dt, mdt, s, dyn, terrOn, P };
      if (st) this._rouse(st, c, geo0);
      if (A && A.band) this.band.step(t, dt);
      this.liftTo = Y.lift;
      this.lift = X && both.motif ? X.lift + (Y.lift - X.lift) * e : Y.lift;
      this._light(c, both, geo, true);
      if (X) {
        const one = (S, on, w, orb) => {
          this._wear(S);
          this.orb = orb;
          this.lift = this.liftTo = S.lift;
          this._blend(w, 'lighter', () => this._light(c, on, S.geo, false));
        };
        one(X, outs, 1 - e, orbX);
        one(Y, ins, e, orbY);
        this._wear(now);
        this.orb = orbX;
      }
      if (useMask) {
        this._applyMask(this.ctx, dyn);
        this.ctx = main;
        main.save();
        main.setTransform(1, 0, 0, 1, 0, 0);
        main.globalCompositeOperation = 'lighter';
        main.drawImage(this.lightCv, 0, 0);
        main.restore();
      }

      // 악보: 읽는 그림이라 밝은 곳 피하기로 덜어 내지 않고, 옅은 그늘 위에 빛 다음으로 그린다
      ctx.globalCompositeOperation = 'source-over';
      if (both.score) this.score.draw(this, t, now.sg, s, dt, dyn);
      if (outs.score) this._blend(1 - e, 'source-over', () => this.score.draw(this, t, X.sg, s, dt, dyn));
      if (ins.score) { this.orb = orbY; this._blend(e, 'source-over', () => this.score.draw(this, t, Y.sg, s, dt, dyn)); this.orb = orbX; }

      // 3. 글자 (보통 합성)
      ctx.globalCompositeOperation = 'source-over';
      if (this.layers.lyrics) this._drawLyrics(t, dyn);
      if (this.sweep) this._drawSectionLabel(t);
      if (both.cosmos || outs.cosmos || ins.cosmos) this.cosmos.drawCaption(this, t, outs.cosmos ? 1 - e : ins.cosmos ? e : 1);

      this.prevT = t;
      this.lastT = t;
    }

    /* 빛 층. on에 든 것만 그린다. main = 프레임마다 한 번만 하는 것(빛 가루 움직이기·번쩍임·전환 빛)까지 */
    _light(c, on, geo, main) {
      const { t, dt, mdt, s, dyn, terrOn } = c, W = this.W, H = this.H, A = this.A;
      // 빛의 유체: 이 기기에서 WebGL을 못 쓰면 성운으로 대신
      let nebOn = on.nebula || (on.terrain && !terrOn);
      if (on.fluid) {
        this._flowFluid(c, geo);
        if (this.fluid.ok) this.fluid.draw(this, this.preset === 'fluid' ? 1.7 : 0.8);
        else nebOn = true;
      }
      if (nebOn) {
        this._flowNebula(c, geo);
        this.nebula.draw(this, geo);
      }
      if (on.terrain && terrOn) this.terrain.drawRibbon(this, t, dyn);
      if (on.band) this.band.draw(this, t, geo);
      if (on.cosmos) this.cosmos.draw(this, t, dt, geo, s, dyn);
      if (on.ring) {
        // 나이테 장면 + 세로 화면: 얼굴(위쪽)을 비켜 아래로 내리고 조금 작게
        const rg = this.preset === 'archive' && H > W * 1.2 ? { ...geo, cy: H * 0.58, ringScale: 0.9 } : geo;
        this.ring.draw(this, t, rg, dyn);
      }
      if (on.rays && this.rayI > 0.01) this._drawRays(geo, dyn);
      if (on.motif) this.motif.draw(this, t, geo, dyn);
      // 화음이 팽팽하면 별자리도 모이고, 풀리면 벌어진다
      if (on.harmony) this._drawHarmony(this.layers.motif && this.preset !== 'score' && this.preset !== 'archive' ? { ...geo, R: geo.R * (1.08 - 0.2 * this.motif.tension(t)) } : geo, s, dt, dyn);
      if (on.rhythm) this._drawRings(t, geo, dyn);
      if (on.melody) this._drawMelody(t, geo, s, dt, dyn);
      if (on.rhythm) { this._drawHorizon(t, dyn); this._drawTwinkles(t); }
      if (main) {
        this._ambient(mdt, dyn, A);
        this._updateParts(mdt);
      }
      if (on.particles) this._drawParts();
      if (!main) return;
      if (this.flash > 0.01) { this.ctx.fillStyle = rgba(c.P.primary, 0.07 * this.flash); this.ctx.fillRect(0, 0, W, H); }
      if (this.sweep) this._drawSweep(t);
    }
    _flowFluid(c, geo) {
      if (!this.fluid) this.fluid = new MV.Fluid(this.lite);
      this.fluid.update(this, c.t, c.mdt, this.A, c.s, geo, this.touchesPx);
    }
    _flowNebula(c, geo) {
      const NS = Math.min(this.W, this.H) * 0.62;
      this.nebula.update(c.t, c.mdt, this.A, c.s, this.touchesPx.map((g) => ({ x: (g.x - geo.cx) / NS, y: (g.y - geo.cy) / NS, kind: g.kind, s: g.s, age: g.age })), this.motion);
    }
    /* 연출가: 흐르는 그림은 쉬다가 나올 때마다 새로 시작하되, 보이기 조금 전부터 미리 움직여 둔다
     * (예전 모습이 그대로 남아 있거나 텅 빈 채로 나타나지 않게) */
    _rouse(st, c, geo) {
      const next = this.show.soon(c.t);
      for (const k of ['fluid', 'nebula']) {
        const seen = st.look === k || st.was === k, warm = !seen && next === k;
        if ((seen || warm) && !this.awake[k]) { if (k === 'nebula') this.nebula.reset(); else if (this.fluid) this.fluid.reset(); }
        this.awake[k] = seen || warm;
        if (warm) { if (k === 'fluid') this._flowFluid(c, geo); else this._flowNebula(c, geo); }
      }
    }

    // 화면과 같은 크기의 빈 그림판 (이름마다 하나씩 두고 다시 쓴다)
    _sheet(name, like) {
      const g0 = name + 'Ctx';
      if (!this[name] || this[name].width !== this.cv.width || this[name].height !== this.cv.height) {
        this[name] = document.createElement('canvas');
        this[name].width = this.cv.width; this[name].height = this.cv.height;
        this[g0] = this[name].getContext('2d');
      }
      const g = this[g0];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this[name].width, this[name].height);
      g.setTransform(like.getTransform());
      return g;
    }
    // 따로 그린 뒤(paint) w만큼만 얹는다
    _blend(w, op, paint) {
      const to = this.ctx, g = this._sheet('fadeCv', to);
      g.globalAlpha = 1;
      g.globalCompositeOperation = op;
      this.ctx = g;
      paint();
      this.ctx = to;
      if (w <= 0.002) return;
      to.save();
      to.setTransform(1, 0, 0, 1, 0, 0);
      to.globalCompositeOperation = op;
      to.globalAlpha = w;
      to.drawImage(this.fadeCv, 0, 0);
      to.restore();
    }

    _drawBg(dyn) {
      const ctx = this.ctx, W = this.W, H = this.H, P = this.P, bk = this.bgK;
      if (this.bgCur >= 0) {
        ctx.fillStyle = rgba(P.shadow, 1);
        ctx.fillRect(0, 0, W, H);
        const e = this.bgFade * this.bgFade * (3 - 2 * this.bgFade);
        if (this.bgPrev >= 0) this._drawBgItem(this.bgs[this.bgPrev], 1, dyn);
        this._drawBgItem(this.bgs[this.bgCur], this.bgPrev >= 0 ? e : 1, dyn);
        // 배경 밝기: 덮는 어둠을 걷어 낸다. 원본 그대로여도 조용할 때 아주 조금 어두워지는 숨은 남긴다
        ctx.fillStyle = rgba(P.shadow, (P.overlay + 0.08 - 0.14 * dyn) * (1 - bk) + 0.1 * (1 - dyn) * bk);
        ctx.fillRect(0, 0, W, H);
      } else {
        const g = ctx.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.42, Math.max(W, H) * 0.85);
        g.addColorStop(0, rgba(MV.color.mixRGB(P.shadow, P.primary, 0.16 + 0.1 * dyn), 1));
        g.addColorStop(1, rgba(P.shadow, 1));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      // 비네팅: 조용할수록 가장자리가 어둡고(가까이), 클수록 열린다
      const v = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.25, W / 2, H * 0.45, Math.max(W, H) * 0.75);
      v.addColorStop(0, rgba(P.shadow, 0));
      v.addColorStop(1, rgba(P.shadow, (0.75 - 0.4 * dyn) * (1 - 0.82 * bk)));
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, W, H);
      // 가사 읽기 좋게 아래쪽 띠
      const b = ctx.createLinearGradient(0, H * 0.62, 0, H);
      b.addColorStop(0, rgba(P.shadow, 0));
      b.addColorStop(1, rgba(P.shadow, (0.5 + 0.3 * P.mood.lum) * (1 - 0.85 * bk))); // 밝게 볼 때는 띠 대신 글자 뒤에만 그늘(_inkShade)
      ctx.fillStyle = b;
      ctx.fillRect(0, H * 0.62, W, H * 0.38);
    }

    _drawRays(geo, dyn) {
      const ctx = this.ctx, P = this.P, L = Math.max(this.W, this.H) * 1.1;
      const n = 12, a0 = this.clock * 0.04;
      for (let i = 0; i < n; i++) {
        const a = a0 + (i / n) * TAU, w = 0.05 + 0.03 * Math.sin(i * 2.3 + this.clock * 0.3);
        const g = ctx.createRadialGradient(geo.cx, geo.cy, 0, geo.cx, geo.cy, L);
        const al = 0.07 * this.rayI * (0.5 + 0.7 * dyn);
        g.addColorStop(0, rgba(P.highlight, al));
        g.addColorStop(1, rgba(P.primary, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(geo.cx, geo.cy);
        ctx.lineTo(geo.cx + Math.cos(a - w) * L, geo.cy + Math.sin(a - w) * L);
        ctx.lineTo(geo.cx + Math.cos(a + w) * L, geo.cy + Math.sin(a + w) * L);
        ctx.closePath();
        ctx.fill();
      }
    }

    _drawHarmony(geo, s, dt, dyn) {
      const ctx = this.ctx, A = this.A, P = this.P;
      const k = Math.min(1, dt * 7);
      for (let p = 0; p < 12; p++) {
        let v = 0;
        for (let d = -3; d <= 3; d++) {
          const i = clamp(s.ip + d, 0, A.pitch.length - 1);
          v += A.chroma[i * 12 + p];
        }
        v /= 7;
        this.chroma[p] += (v - this.chroma[p]) * k;
      }
      this.rot += this.mdt * (0.015 + 0.03 * dyn);
      const R = geo.R, pos = [];
      for (let p = 0; p < 12; p++) {
        const f = (p * 7) % 12;
        const a = (f / 12) * TAU - Math.PI / 2 + this.rot;
        pos[p] = [geo.cx + Math.cos(a) * R, geo.cy + Math.sin(a) * R];
      }
      ctx.strokeStyle = rgba(P.highlight, 0.05 + 0.05 * dyn);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(geo.cx, geo.cy, R, 0, TAU);
      ctx.stroke();
      // 화음 모양
      const act = [];
      for (let p = 0; p < 12; p++) if (this.chroma[p] > 0.5) act.push(p);
      act.sort((a, b) => this.chroma[b] - this.chroma[a]);
      const chord = act.slice(0, 4).sort((a, b) => ((a * 7) % 12) - ((b * 7) % 12));
      if (chord.length >= 2) {
        // 음색 → 곡률: 어두운 소리는 바깥으로 둥글게 부푼 모양, 밝은 소리는 안으로 파인 뾰족한 별
        const bow = this.layers.syn ? 0.32 - 0.62 * this.brightS : 0;
        ctx.beginPath();
        ctx.moveTo(...pos[chord[0]]);
        for (let i = 0; i < chord.length; i++) {
          const a = pos[chord[i]], b = pos[chord[(i + 1) % chord.length]];
          if (chord.length === 2 && i === 1) break;
          const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
          ctx.quadraticCurveTo(mx + (mx - geo.cx) * bow, my + (my - geo.cy) * bow, b[0], b[1]);
        }
        ctx.closePath();
        ctx.fillStyle = rgba(P.primary, 0.03 + 0.05 * dyn);
        ctx.fill();
        ctx.strokeStyle = rgba(P.highlight, 0.12 + 0.3 * dyn);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      for (let p = 0; p < 12; p++) {
        const c = this.chroma[p], e = c * c;
        const sz = 8 + 46 * e * (0.6 + 0.6 * dyn);
        ctx.globalAlpha = 0.12 + 0.8 * e;
        ctx.drawImage(this._sprite(this.synRot(P.pitchColors[p], this.hueNow), 'star'), pos[p][0] - sz / 2, pos[p][1] - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
      // 부르는 음 → 그 음의 별로 가는 가는 실
      if (!Number.isNaN(s.pitch) && this.layers.melody) {
        const pc = ((Math.round(s.pitch) % 12) + 12) % 12;
        ctx.strokeStyle = rgba(this.noteCol(s.pitch, this.whoAt(s.ip)), 0.1 + 0.25 * s.conf);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(geo.playX, this.orb.y);
        // 어두운 소리일수록 가운데로 크게 휘고, 밝은 소리일수록 곧게
        const kq = this.layers.syn ? 1 - 0.75 * this.brightS : 1;
        const qx = lerp((geo.playX + pos[pc][0]) / 2, geo.cx, kq), qy = lerp((this.orb.y + pos[pc][1]) / 2, geo.cy, kq);
        ctx.quadraticCurveTo(qx, qy, pos[pc][0], pos[pc][1]);
        ctx.stroke();
      }
    }

    _drawRings(t, geo, dyn) {
      const ctx = this.ctx, P = this.P;
      const life = 1.6;
      this.rings = this.rings.filter((r) => t - r.born < life && t >= r.born);
      for (const r of this.rings) {
        let age = (t - r.born) / life;
        if (this.motion.on) age = 1 - (1 - age) * (1 - age) * (r.big ? 1 - age : 1); // 박에서 훅 퍼지고 천천히 잦아든다
        const rad = geo.R * (0.25 + age * (r.strong ? 1.5 : 1.0) * (0.8 + 0.5 * dyn)) * (r.big || 1);
        const a = Math.pow(1 - age, this.motion.on ? 1 : 2) * (r.strong ? 0.45 : 0.2) * (0.5 + dyn);
        ctx.strokeStyle = rgba(r.strong ? P.highlight : P.primary, a);
        ctx.lineWidth = r.strong ? 2 : 1.2;
        ctx.beginPath();
        // 음색 → 모양: 밝은 소리일수록 결정처럼 각진 물결, 어두우면 매끈한 원
        const amp = this.layers.syn ? 0.07 * smooth01(0.35, 1, this.brightS) : 0;
        if (amp < 0.004) ctx.arc(geo.cx, geo.cy, rad, 0, TAU);
        else {
          const k = r.strong ? 6 : 9, ph = r.born * 1.7;
          for (let j = 0; j <= 72; j++) {
            const th = (j / 72) * TAU, rr = rad * (1 + amp * Math.abs(Math.cos(k * th * 0.5 + ph)) * 2 - amp);
            const x = geo.cx + Math.cos(th) * rr, y = geo.cy + Math.sin(th) * rr;
            j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
        }
        ctx.stroke();
      }
      if (this.beatPulse > 0.02) {
        const sz = geo.R * (0.5 + 0.6 * this.beatPulse);
        ctx.globalAlpha = 0.25 * this.beatPulse * (0.4 + dyn);
        ctx.drawImage(this._sprite(P.primary), geo.cx - sz / 2, geo.cy - sz / 2, sz, sz);
        ctx.globalAlpha = 1;
      }
    }

    _drawMelody(t, geo, s, dt, dyn) {
      const ctx = this.ctx, A = this.A, P = this.P;
      const past = 4.2, fut = 5.4, X = (tt) => geo.playX + (tt - t) * geo.pps;
      const FLOAT = 9; // 지나간 노래가 위로 떠오르는 속도(px/s)
      const pcCol = (m, who) => this.noteCol(m, who); // 공감각: 높을수록 색상이 돈다
      // 지나간 노래: 빛의 리본 (실제 음 높이 곡선 — 비브라토까지 보인다)
      const i0 = clamp(Math.floor((t - past - A.offP) * A.fpsP), 0, A.pitch.length - 1);
      const i1 = clamp(Math.floor((t - A.offP) * A.fpsP), 0, A.pitch.length - 1);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = i0; i < i1; i++) {
        const m0 = A.pitch[i], m1 = A.pitch[i + 1];
        if (Number.isNaN(m0) || Number.isNaN(m1)) continue;
        const t0 = i / A.fpsP + A.offP, t1 = (i + 1) / A.fpsP + A.offP;
        const age = (t - t1) / past;
        const io = clamp(Math.round((t0 - A.offO) * A.fpsO), 0, A.dyn.length - 1);
        const w = geo.u * (1.5 + 10 * A.dyn[io] * A.conf[i]);
        const a = Math.pow(1 - clamp(age, 0, 1), 1.6) * (0.25 + 0.6 * A.conf[i]);
        ctx.strokeStyle = rgba(pcCol(m0, this.whoAt(i)), a);
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(X(t0), geo.Y(m0) - (t - t0) * FLOAT);
        ctx.lineTo(X(t1), geo.Y(m1) - (t - t1) * FLOAT);
        ctx.stroke();
      }
      // 음표: 앞으로 올 것(희미한 악보) · 지금(빛남) · 지나간 것(떠오르며 사라짐)
      const n0 = Math.max(0, lb(A.notes, t - past - 8, 't0'));
      for (let k = n0; k < A.notes.length; k++) {
        const n = A.notes[k];
        if (n.t0 > t + fut) break;
        if (n.t1 < t - past) continue;
        const col = pcCol(n.midi, n.who), y = geo.Y(n.midi);
        const x0 = X(n.t0), x1 = X(n.t1);
        const h = geo.u * (5 + 9 * n.vel);
        if (n.t0 > t) {
          // 앞으로 부를 음: 악보처럼 미리 보이고, 다가올수록 또렷해진다
          const near = 1 - (n.t0 - t) / fut;
          const a = 0.18 + 0.4 * Math.pow(near, 1.4);
          ctx.fillStyle = rgba(col, a * 0.8);
          this._capsule(x0, y, x1 - x0, h * 0.55);
          ctx.globalAlpha = Math.min(1, a * 1.5);
          const sz = geo.u * (18 + 16 * n.vel) * (0.7 + 0.5 * near);
          ctx.drawImage(this._sprite(col), x0 - sz / 2, y - sz / 2, sz, sz);
          ctx.globalAlpha = 1;
        } else if (n.t1 >= t) {
          // 지금 부르는 음
          const hh = h * (1 + 0.8 * dyn);
          ctx.globalAlpha = 0.7;
          ctx.drawImage(this._sprite(col), x0 - hh, y - hh * 1.6, geo.playX - x0 + hh * 2, hh * 3.2);
          ctx.globalAlpha = 1;
          ctx.fillStyle = rgba(toWhite(col, 0.35), 0.95);
          this._capsule(x0, y, geo.playX - x0, hh);
          ctx.fillStyle = rgba(col, 0.4);
          this._capsule(geo.playX, y, x1 - geo.playX, h * 0.6);
        } else {
          // 지나간 음: 위로 떠오르며 사라진다
          const age = t - n.t1, a = 0.6 * Math.pow(1 - age / past, 1.5);
          ctx.fillStyle = rgba(col, a);
          this._capsule(x0, y - (t - (n.t0 + n.t1) / 2) * FLOAT, x1 - x0, h * 0.75);
        }
      }
      // 지금 부르는 음: 빛 구슬
      const voiced = !Number.isNaN(s.pitch);
      const ty = voiced ? geo.Y(s.pitch) : this.orb.y;
      if (!this.orb.init) { this.orb.y = ty; this.orb.init = true; }
      this.orb.y += (ty - this.orb.y) * Math.min(1, dt * 18);
      this.orb.a += ((voiced ? 0.35 + 0.65 * s.conf : 0) - this.orb.a) * Math.min(1, dt * 8);
      if (this.orb.a > 0.02) {
        const col = voiced ? pcCol(s.pitch, this.whoAt(s.ip)) : P.primary;
        const sz = geo.u * (80 + 170 * dyn) * (0.6 + 0.4 * this.orb.a);
        ctx.globalAlpha = this.orb.a;
        ctx.drawImage(this._sprite(col), geo.playX - sz / 2, this.orb.y - sz / 2, sz, sz);
        const c2 = sz * 0.3;
        ctx.drawImage(this._sprite(toWhite(col, 0.6)), geo.playX - c2 / 2, this.orb.y - c2 / 2, c2, c2);
        ctx.globalAlpha = 1;
      }
    }

    _shadeMelody(t, geo, w = 1) {
      const k = clamp((this.P.mood.lum - 0.2) / 0.35, 0, 1) * (1 - 0.8 * this.bgK) * w; // 배경을 밝게 볼 때는 얼굴·하늘에 얼룩이 지지 않게 걷는다
      if (k <= 0.02) return;
      const ctx = this.ctx, A = this.A, X = (tt) => geo.playX + (tt - t) * geo.pps;
      const sh = this._shadeSprite();
      const n0 = Math.max(0, lb(A.notes, t - 2.5, 't0'));
      ctx.globalAlpha = 0.5 * k;
      for (let i = n0; i < A.notes.length; i++) {
        const n = A.notes[i];
        if (n.t0 > t + 5.4) break;
        if (n.t1 < t - 1.5) continue;
        const x0 = X(n.t0), x1 = X(n.t1), y = geo.Y(n.midi), r = geo.u * 34;
        ctx.drawImage(sh, x0 - r, y - r, x1 - x0 + 2 * r, 2 * r);
      }
      if (this.orb.a > 0.05) {
        const r = geo.u * 120;
        ctx.globalAlpha = 0.55 * k * this.orb.a;
        ctx.drawImage(sh, geo.playX - r, this.orb.y - r, 2 * r, 2 * r);
      }
      ctx.globalAlpha = 1;
    }

    _shadeSprite() {
      const key = 'shade' + this.P.shadow.join(',');
      let s = this.sprites.get(key);
      if (s) return s;
      s = document.createElement('canvas');
      s.width = s.height = 64;
      const g = s.getContext('2d');
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, rgba(this.P.shadow, 0.9));
      gr.addColorStop(0.5, rgba(this.P.shadow, 0.45));
      gr.addColorStop(1, rgba(this.P.shadow, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
      this.sprites.set(key, s);
      return s;
    }

    _capsule(x, y, w, h) {
      if (w < h) w = h;
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.roundRect(x, y - h / 2, w, h, h / 2);
      ctx.fill();
    }

    _drawHorizon(t, dyn) {
      const ctx = this.ctx, W = this.W, H = this.H, P = this.P;
      const y0 = H * 0.93;
      this.bumps = this.bumps.filter((b) => t - b.born < 1.4 && t >= b.born);
      const v = W * 0.55, N = 110;
      ctx.beginPath();
      for (let k = 0; k <= N; k++) {
        const x = (k / N) * W;
        let d = 0;
        for (const b of this.bumps) {
          const age = t - b.born, w = W * 0.03 + age * W * 0.03;
          const dist = Math.abs(x - b.x) - v * age;
          d += b.amp * Math.exp(-(dist * dist) / (2 * w * w)) * Math.exp(-age * 2.6);
        }
        const y = y0 - d - Math.sin(x * 0.01 + this.clock * 0.6) * 1.5;
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = rgba(P.primary, 0.1 + 0.2 * dyn);
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = rgba(P.highlight, 0.25 + 0.4 * dyn);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    _drawTwinkles(t) {
      const ctx = this.ctx, P = this.P;
      this.twinkles = this.twinkles.filter((w) => t - w.born < 0.45 && t >= w.born);
      for (const w of this.twinkles) {
        const age = (t - w.born) / 0.45, sz = 6 + 14 * w.s;
        ctx.globalAlpha = (1 - age) * (0.4 + 0.5 * w.s);
        ctx.drawImage(this._sprite(P.highlight, 'star'), w.x - sz / 2, w.y - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
    }

    _ambient(dt, dyn, A) {
      // 늘 조금씩 떠다니는 빛 가루 (분위기)
      const rate = (A ? 2 + 10 * dyn : 3) * dt;
      if (this.rand() < rate) {
        const P = this.P;
        this._spawn(this.rand() * this.W, this.H * (0.3 + this.rand() * 0.75), 1, {
          vmin: 4, vmax: 18, lmin: 3, lmax: 7, smin: 4, smax: 11, cols: P.glows, alpha: 0.45,
        });
      }
    }

    _updateParts(dt) {
      const style = this.P.style, T = this.clock;
      let w = 0;
      for (const p of this.parts) {
        p.age += dt;
        if (p.age >= p.life) continue;
        const f = Math.pow(p.kind === 'spark' ? 0.05 : 0.35, dt);
        p.vx *= f;
        p.vy *= f;
        if (p.kind !== 'spark') {
          p.vx += Math.sin(p.y * 0.011 + T * 0.7 + p.seed) * 16 * dt;
          p.vy += Math.cos(p.x * 0.009 - T * 0.5) * 16 * dt;
          if (style === 'ember') p.vy -= 26 * dt;
          else if (style === 'dust') p.vy -= 9 * dt;
          else p.vy += 3 * dt;
        }
        for (const g of this.touchesPx) { // 손짓: 끌어당김 / 밀어냄
          const tx = g.x - p.x, ty = g.y - p.y, d = Math.sqrt(tx * tx + ty * ty) + 20;
          const f = (g.kind === 'pull' ? 1 : -1.6) * g.s * Math.min(1500, 4e6 / (d * d)); // px/s²
          p.vx += (tx / d) * f * dt; p.vy += (ty / d) * f * dt;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        this.parts[w++] = p;
      }
      this.parts.length = w;
    }

    _drawParts() {
      const ctx = this.ctx, style = this.P.style;
      const kind = style === 'crystal' ? 'star' : 'glow';
      for (const p of this.parts) {
        const k = 1 - p.age / p.life;
        let a = p.a * Math.pow(k, 1.3);
        if (p.kind === 'spark') {
          ctx.strokeStyle = rgba(p.col, a);
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05);
          ctx.stroke();
          continue;
        }
        if (style !== 'ember') a *= 0.6 + 0.4 * Math.sin(p.age * 9 + p.seed * 6);
        const sz = p.size * (0.6 + 0.4 * k);
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.drawImage(this._sprite(p.col, kind), p.x - sz / 2, p.y - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
    }

    _drawSweep(t) {
      const sw = this.sweep, age = t - sw.born;
      if (age < 0 || age > 3.2) { if (age > 3.2 || age < -0.1) this.sweep = null; return; }
      if (age > 1.6) return;
      const ctx = this.ctx, W = this.W, H = this.H, P = this.P;
      const p = age / 1.6, x = lerp(-W * 0.3, W * 1.3, p * p * (3 - 2 * p));
      const g = ctx.createLinearGradient(x - W * 0.2, 0, x + W * 0.2, 0);
      const a = (0.06 + 0.14 * sw.level) * Math.sin(Math.PI * p);
      g.addColorStop(0, rgba(P.highlight, 0));
      g.addColorStop(0.5, rgba(P.highlight, a));
      g.addColorStop(1, rgba(P.highlight, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    _drawSectionLabel(t) {
      const sw = this.sweep;
      if (!sw) return;
      const age = t - sw.born;
      if (age < 0 || age > 3.2) return;
      const ctx = this.ctx, P = this.P;
      const a = age < 0.6 ? age / 0.6 : age > 2.2 ? Math.max(0, 1 - (age - 2.2)) : 1;
      const fs = clamp(this.W * 0.014, 12, 22);
      if (this.bgK > 0) this._inkShade(this.W / 2, this.H * 0.075 + fs * 0.8, fs * 6, fs * 9, a);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `italic 500 ${fs * 1.6}px ${FONT_EN}`;
      ctx.fillStyle = rgba(P.highlight, 0.85 * a);
      ctx.fillText(sw.label + (sw.climax ? ' ✦' : ''), this.W / 2, this.H * 0.075);
      ctx.font = `400 ${fs}px ${FONT_KR}`;
      ctx.fillStyle = rgba(P.highlight, 0.6 * a);
      ctx.fillText((sw.note ? sw.note + ' · ' : '') + WORD(sw.level), this.W / 2, this.H * 0.075 + fs * 1.6);
    }

    /* ---- 가사 ---- */
    _dissolveAt(k) { return this._fade(k).at; }
    /* 줄이 사라지는 때와 빠르기 { at, dur, lift }.
     * 다음 줄과 사이가 뜨면 1.3초에 걸쳐 흩어진다. 쉼 없이 이어지면 두 줄이 같은 자리에서 겹치므로,
     * 마지막 글자를 부르고 나서 되도록 일찍, 짧게, 한 줄 위로 비켜나며(lift) 흩어진다 */
    _fade(k) {
      const L = this.lyrics, line = L[k], nx = L[k + 1];
      const at = Math.min(line.end + 0.8, nx ? nx.t : Infinity);
      if (!nx || at + 1.3 <= nx.t - 0.35) return { at, dur: 1.3, lift: 0 };
      const last = line.chars.length ? line.chars[line.chars.length - 1].t : line.t;
      const a = Math.min(at, Math.max(last + 0.2, nx.t - 0.55)), dur = clamp(nx.t + 0.15 - a, 0.45, 1.3);
      return { at: a, dur, lift: clamp((1.3 - dur) / 0.5, 0, 1) };
    }

    _layout(line, fs) {
      if (line._fs === fs && line._lay) return line._lay;
      const ctx = this.ctx;
      ctx.font = `500 ${fs}px ${FONT_KR}`;
      const ws = line.chars.map((c) => ctx.measureText(c.ch).width);
      const xs = [];
      let x = 0;
      for (const w of ws) { xs.push(x); x += w; }
      line._lay = { ws, xs, total: x };
      line._fs = fs;
      return line._lay;
    }

    _drawLyrics(t, dyn) {
      const L = this.lyrics;
      if (!L.length) return;
      const W = this.W, H = this.H, P = this.P, ctx = this.ctx;
      let fs = clamp(W * 0.03, 18, 54);
      const li = lb(L, t + 0.35, 't') - 1;
      const baseY = H * 0.81;
      // 숨 쉬는 자간: 박마다 글자 사이가 아주 조금 벌어졌다 돌아온다 (강박은 조금 더)
      let breath = 0;
      if (this.A) {
        const bi = lb(this.A.beats, t + 1e-6) - 1;
        if (bi >= 0) breath = Math.exp(-(t - this.A.beats[bi]) * 3.2) * (this.A.downbeat[bi] ? 1 : 0.55);
      }
      this._breath = breath * (0.5 + 0.5 * dyn);
      for (let k = Math.max(0, li - 1); k <= li; k++) {
        const line = L[k];
        const fd = this._fade(k), ds = fd.at;
        // 새 줄은 0.35초 앞서 떠오른다. 앞 줄이 아직 제자리에 있으면 비켜날 때까지 기다린다
        const late = k > 0 ? this._fade(k - 1).at + 0.08 - (line.t - 0.35) : 0, t0 = late > 0 ? Math.min(line.t - 0.05, line.t - 0.35 + late) : line.t - 0.35;
        if (t > ds + fd.dur || t < t0) continue;
        const d = t > ds ? (t - ds) / fd.dur : 0;
        const up = d > 0 ? fd.lift * (1 - Math.pow(1 - Math.min(1, (t - ds) / 0.28), 3)) : 0;
        const appear = clamp((t - t0) / (late > 0 ? Math.max(0.12, line.t - t0) : 0.35), 0, 1);
        let f = fs;
        const lay0 = this._layout(line, fs);
        if (lay0.total > W * 0.86) f = Math.floor((fs * W * 0.86) / lay0.total);
        if (this.bgK > 0) this._inkShade(W / 2, baseY + fs * (0.35 - up * 1.35), Math.min(lay0.total, W * 0.86), fs * 6.5, appear * (1 - d));
        this._drawLine(line, k, W / 2, baseY - up * f * 1.35, f, t, d, appear, dyn);
      }
      const nx = L[li + 1];
      if (nx && nx.t - t < 4 && nx.t - t > 0.35) {
        const a = 0.3 * clamp((4 - (nx.t - t)) / 1.5, 0, 1);
        ctx.font = `400 ${fs * 0.6}px ${FONT_KR}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = rgba(P.highlight, a);
        ctx.fillText(nx.text, W / 2, baseY + fs * 1.5);
      }
    }

    /* 배경을 밝게 볼 때: 화면 전체를 어둡게 하는 대신 글자 뒤에만 옅은 그늘.
     * 상자처럼 보이지 않게 글자보다 훨씬 넓고 천천히 옅어진다 (cx, cy 가운데 · w 글자 폭 · h 그늘 높이) */
    _inkShade(cx, cy, w, h, a) {
      if (a <= 0.02) return;
      const ctx = this.ctx, sh = this._shadeSprite(), e = Math.min(h * 0.75, w * 0.6 + h * 0.3);
      w = Math.max(2, w - e * 0.5);
      const x0 = cx - w / 2;
      ctx.globalAlpha = a * this.bgK * clamp(0.4 + 0.75 * this.P.mood.lum, 0, 0.85);
      // 가운데는 고르게, 양 끝만 둥글게 (둥근 그늘 그림의 왼쪽 반·가운데 줄·오른쪽 반)
      ctx.drawImage(sh, 0, 0, 32, 64, x0 - e, cy - h / 2, e, h);
      ctx.drawImage(sh, 31, 0, 2, 64, x0, cy - h / 2, w, h);
      ctx.drawImage(sh, 32, 0, 32, 64, x0 + w, cy - h / 2, e, h);
      ctx.globalAlpha = 1;
    }

    _drawLine(line, k, cx, cy, fs, t, d, appear, dyn) {
      const ctx = this.ctx, P = this.P;
      const lay = this._layout(line, fs);
      const sp = fs * 0.045 * (this._breath || 0), nCh = line.chars.length;
      const x0 = cx - (lay.total + sp * (nCh - 1)) / 2;
      ctx.font = `500 ${fs}px ${FONT_KR}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (d > 0 && !this.dissolved.has(k)) {
        this.dissolved.add(k);
        if (this.layers.particles) {
          line.chars.forEach((c, j) => {
            if (c.ch.trim() === '') return;
            this._spawn(x0 + lay.xs[j] + j * sp + lay.ws[j] / 2, cy, 5, {
              angle: -Math.PI / 2, spread: 2.2, vmin: 15, vmax: 90, lmin: 1, lmax: 2.4, smin: 5, smax: 13,
              cols: [P.highlight, P.primary, P.accent], alpha: 0.7,
            });
          });
        }
      }
      for (let j = 0; j < line.chars.length; j++) {
        const c = line.chars[j];
        if (c.ch.trim() === '') continue;
        const w = lay.ws[j], x = x0 + lay.xs[j] + j * sp;
        const since = t - c.t;
        let a, sc = 1, glow, dy = 0, col;
        if (since < 0) { a = 0.34 * appear; col = P.highlight; glow = 0; }
        else if (since < 0.7) {
          const p = since / 0.7;
          sc = 1 + 0.3 * (1 - p) * (1 - p);
          a = 1;
          glow = 26 * (1 - p) + 8;
          dy = -6 * (1 - p);
          col = toWhite(P.accent, 0.3 + 0.6 * p);
        } else { a = 0.95; glow = 8; col = P.highlight; }
        if (c.t > this.prevT && c.t <= t && d === 0 && this.layers.particles && t - this.prevT < 0.3) {
          this._spawn(x + w / 2, cy - fs * 0.45, 3, { angle: -Math.PI / 2, spread: 1.2, vmin: 20, vmax: 60, lmin: 0.6, lmax: 1.2, smin: 4, smax: 9, cols: [P.accent, P.highlight], alpha: 0.8 });
        }
        if (d > 0) {
          const dd = clamp(d * 1.15 - j * 0.012, 0, 1);
          a *= 1 - dd;
          dy -= dd * fs * 1.6 + Math.sin(j * 1.7) * dd * 12;
        }
        if (a <= 0.01) continue;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.shadowColor = rgba(P.accent, 0.9);
        ctx.shadowBlur = glow * (0.6 + 0.7 * dyn);
        ctx.fillStyle = rgba(col, 1);
        ctx.translate(x + w / 2, cy + dy);
        ctx.scale(sc, sc);
        ctx.fillText(c.ch, -w / 2, 0);
        ctx.restore();
      }
    }
  }

  MV.Visualizer = Visualizer;
})();
