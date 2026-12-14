/* Lumen Score — 빛의 연출가: 구간마다 장면을 바꾼다
 * 곡의 구성을 미리 알기에 할 수 있는 일 —
 *  - 돌아온 구간에는 같은 장면이 돌아온다(후렴은 늘 소수 우주). 그래서 장면만 보아도 '아까 그 대목'을 안다
 *  - 조용한 절은 성운, 흐르는 절은 유체, 노래 없는 도입은 소리 지형, 한 번뿐인 끝은 다 자란 나이테
 *  - 장면은 구간이 시작하기 조금 전부터 겹쳐 넘어가, 후렴이나 크게 세지는 곳에서는 첫 박에 딱 도착한다
 * planShow = 구간마다 고른 장면, showCues = 장면이 바뀌는 시각, Show = 시각 t에 보일 장면 (시간만으로 정해진다 — 이동·내보내기 모두 같은 그림)
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});

  // 장면마다 켜는 그림 층. 가사·공감각·밝은 곳 피하기 같은 스타일과, 손으로 얹은 악보는 장면이 바꾸지 않는다
  const NONE = { cosmos: false, ring: false, nebula: false, fluid: false, terrain: false, melody: false, harmony: false, rhythm: false, particles: false };
  MV.LOOKS = {
    cosmos: { ...NONE, cosmos: true, melody: true, harmony: true, rhythm: true, particles: true },
    nebula: { ...NONE, nebula: true, melody: true, rhythm: true, particles: true },
    fluid: { ...NONE, fluid: true, melody: true },
    terrain: { ...NONE, terrain: true, particles: true },
    archive: { ...NONE, ring: true },
    score: { ...NONE, score: true },
  };

  const SHORT = 7;   // 이보다 짧은 장면은 만들지 않는다(초) — 앞 장면을 이어 간다
  const LEAD = 0.9;  // 구간이 시작하기 전에 겹치기 시작하는 시간
  const SOFT = 1.1;  // 잔잔하게 넘어갈 때 구간이 시작한 뒤까지 이어지는 시간
  const HIT = 0.15;  // 첫 박에 도착할 때
  const WARM = 2;    // 흐르는 그림(성운·유체)을 보이기 전에 미리 움직여 두는 시간

  MV.looksHere = () => ({ fluid: MV.Fluid.supported(), terrain: MV.Terrain.supported() });

  /* 구간마다 장면 고르기. 같은 묶음(group) = 같은 장면.
   * 묶음마다 어울리는 정도를 값으로 매기고, 이웃한 다른 구간이 같은 장면이 되지 않게 조금씩 고쳐 가장 싼 배정을 찾는다.
   * keep = 이미 정해진 장면들(구간 순서, 빈 곳만 새로 고른다), can = 이 기기가 그릴 수 있는 장면 */
  MV.planShow = function (A, keep = [], can = MV.looksHere()) {
    const S = A.sections, n = S.length;
    if (!n) return [];
    const G = new Map();
    S.forEach((s, i) => { if (!G.has(s.group)) G.set(s.group, []); G.get(s.group).push(i); });
    const len = (s) => s.t1 - s.t0, sung = (s) => (A.sung || A.notes).reduce((v, x) => v + Math.max(0, Math.min(x.t1, s.t1) - Math.max(x.t0, s.t0)), 0) / Math.max(0.1, len(s));
    const hasChorus = S.some((s) => s.chorus), looks = ['cosmos', 'nebula', 'fluid', 'terrain', 'archive'].filter((k) => can[k] !== false);
    const groups = [...G.values()].map((I) => {
      const dur = I.reduce((v, i) => v + len(S[i]), 0), mean = (f) => I.reduce((v, i) => v + f(S[i]) * len(S[i]), 0) / dur;
      const lv = mean((s) => s.level), sing = mean(sung), lead = hasChorus ? S[I[0]].chorus : I.some((i) => S[i].climax);
      const first = I[0] === 0, last = I.length === 1 && I[0] === n - 1 && n > 2;
      // 값이 작을수록 어울린다
      const cost = {
        cosmos: lead ? -2 : 1.6,                                                    // 후렴(없으면 절정)의 자리
        nebula: 0.15 + 0.8 * lv,                                                    // 조용할수록
        fluid: 0.3 + 0.9 * Math.abs(lv - 0.6) + (sing < 0.2 ? 0.9 : 0),             // 물감은 부르는 음에서 나온다
        terrain: 0.6 + 0.4 * Math.abs(lv - 0.5) - (first ? 0.45 : 0) - (sing < 0.2 ? 0.35 : 0), // 여는 장면, 노래 없는 대목
        archive: last && !lead ? -0.2 + 0.5 * lv + Math.max(0, dur - 20) / 20 : 4,   // 곡이 다 자란 끝에서만. 크고 긴 끝은 움직이는 장면으로
      };
      return { I, cost, w: 0.5 + Math.min(1, dur / 30), look: null };
    });
    for (const g of groups) g.look = looks.reduce((a, b) => (g.cost[b] < g.cost[a] ? b : a));
    const of = new Map(groups.flatMap((g) => g.I.map((i) => [i, g])));
    const look = (i) => keep[i] || of.get(i).look;
    const total = () => {
      let v = 0;
      for (const g of groups) v += g.cost[g.look] * g.w;
      for (let i = 1; i < n; i++) if (of.get(i) !== of.get(i - 1) && look(i) === look(i - 1)) v += 1;
      return v;
    };
    for (let again = true, k = 0; again && k < 12; k++) {
      again = false;
      for (const g of groups) {
        let best = g.look, bv = total() - 1e-6;
        for (const l of looks) { g.look = l; const v = total(); if (v < bv) { bv = v; best = l; again = true; } }
        g.look = best;
      }
    }
    const out = S.map((_, i) => look(i));
    // 잠깐 스치는 장면은 앞 장면을 이어 간다 (첫 구간이 짧으면 다음 장면으로 시작)
    for (let i = 0; i < n; ) {
      let j = i + 1;
      while (j < n && out[j] === out[i]) j++;
      const t1 = j < n ? S[j].t0 : A.duration;
      if (t1 - S[i].t0 < SHORT && n > j - i && !keep.slice(i, j).some(Boolean)) out.fill(i ? out[i - 1] : out[j], i, j);
      i = j;
    }
    return out;
  };

  /* ---- 구간을 손으로 고치기 ----
   * 고친 것은 표시 목록 marks = [{ t0, group, chorus, look }] 하나로 다룬다(시작 시각 순서, 구간의 끝 = 다음 구간의 시작).
   * makeSections = 표시 목록 → form.js와 같은 모양의 구간 목록. 세기·절정은 MV.withSections가 다시 잰다 */
  const letter = (k) => String.fromCharCode(65 + (k % 26));
  MV.marksOf = (A, looks) => A.sections.map((s, i) => ({ t0: i ? s.t0 : 0, group: s.group, chorus: !!s.chorus, look: looks[i] }));
  MV.makeSections = function (A, marks) { // A = 자동으로 들은 분석 (박과 원래 구간을 빌린다)
    const base = A.sections, bars = A.beats.filter((_, k) => A.downbeat[k]), n = marks.length;
    const from = (a, b) => { // 두 시각 사이와 가장 많이 겹치는 원래 구간
      let best = base[0], v = -1;
      for (const s of base) { const o = Math.min(b, s.t1) - Math.max(a, s.t0); if (o > v) { v = o; best = s; } }
      return best;
    };
    // 원래 구간의 시각 → 그 묶음이 처음 나온 자리의 시각으로 옮기는 초
    const home = (s) => base.find((x) => x.group === s.group).t0 + (s.shift || 0) - s.t0;
    const first = {}, name = {}, seen = {}, times = {};
    for (const m of marks) times[m.group] = (times[m.group] || 0) + 1;
    let ln = 0;
    return marks.map((m, i) => {
      const t0 = m.t0, t1 = i + 1 < n ? marks[i + 1].t0 : A.duration, k = m.group, o = from(t0, t1), cont = i > 0 && marks[i - 1].group === k;
      if (!(k in name)) { name[k] = ln++; first[k] = { t0, o, len: t1 - t0 }; }
      if (!cont) seen[k] = (seen[k] || 0) + 1;
      const f = first[k], kin = o.group === f.o.group;
      let shift = kin ? t0 + home(o) - home(f.o) - f.t0 : 0; // 처음 나온 자리와 노래가 맞게 (form.js의 shift와 같은 뜻)
      if (Math.abs(shift) > Math.min(f.len, t1 - t0) / 2) shift = 0;
      const same = Math.abs(o.t0 - t0) < 0.02 && Math.abs(o.t1 - t1) < 0.02;
      return {
        t0, t1, group: name[k], label: letter(name[k]), times: times[k], nth: seen[k], cont, chorus: !!m.chorus, like: same ? o.like : 1, shift,
        up: kin ? (o.up || 0) - (f.o.up || 0) : 0,
        bars: same ? o.bars : Math.max(1, bars.length ? bars.filter((b) => b > t0 - 0.1 && b < t1 - 0.1).length : Math.round((t1 - t0) / 2)),
      };
    });
  };
  // 구간이 시작할 만한 가장 가까운 자리: 마디 첫 박(너무 멀면 그대로). 박이 없는 곡은 0.5초 눈금
  MV.nearBar = function (A, t) {
    const bars = A.beats.filter((_, k) => A.downbeat[k]);
    if (!bars.length) return Math.round(t * 2) / 2;
    let b = bars[0];
    for (const x of bars) if (Math.abs(x - t) < Math.abs(b - t)) b = x;
    return Math.abs(b - t) < 3 ? b : t;
  };
  // 한 마디 앞(−1)이나 뒤(+1)의 첫 박
  MV.stepBar = function (A, t, dir) {
    const bars = A.beats.filter((_, k) => A.downbeat[k]), step = bars.length ? (60 / A.bpm) * (A.meter || 4) : 1;
    const near = dir > 0 ? bars.find((b) => b > t + 0.1) : bars.filter((b) => b < t - 0.1).pop();
    return near !== undefined && Math.abs(near - t) < step * 2.5 ? near : t + dir * step;
  };

  // 장면이 바뀌는 시각들. hit = 첫 박에 딱 도착해야 하는 곳(후렴·절정·크게 세지는 곳)
  MV.showCues = function (A, looks, can = MV.looksHere()) {
    return A.sections.map((s, i) => {
      const p = A.sections[i - 1], look = MV.LOOKS[looks[i]] ? looks[i] : 'cosmos';
      return { t: i ? s.t0 : 0, look: can[look] === false ? 'nebula' : look, hit: !!(p && (s.climax || (s.chorus && !p.chorus) || s.level - p.level > 0.25)) };
    });
  };

  class Show {
    constructor(cues) {
      const C = (this.cues = []);
      for (const c of cues) if (!C.length || C[C.length - 1].look !== c.look) C.push({ ...c });
      for (let i = 1; i < C.length; i++) { // 앞뒤 장면이 짧으면 겹치는 시간도 짧게 — 두 번의 바뀜이 서로 만나지 않는다
        const before = C[i].t - C[i - 1].t, after = (i + 1 < C.length ? C[i + 1].t : Infinity) - C[i].t;
        C[i].from = C[i].t - Math.min(LEAD, before * 0.45);
        C[i].to = C[i].t + Math.min(C[i].hit ? HIT : SOFT, after * 0.45);
      }
    }
    _i(t) { const C = this.cues; let i = 0; while (i + 1 < C.length && t >= C[i + 1].from) i++; return i; }
    // { look: 지금(들어오는) 장면, was: 나가는 장면(바뀌는 동안만), e: 넘어간 정도 0~1 }
    at(t) {
      const i = this._i(t), c = this.cues[i];
      if (!i || t >= c.to) return { look: c.look, was: null, e: 1 };
      const x = (t - c.from) / (c.to - c.from);
      return { look: c.look, was: this.cues[i - 1].look, e: x * x * (3 - 2 * x) };
    }
    soon(t) { const c = this.cues[this._i(t) + 1]; return c && t >= c.from - WARM ? c.look : null; } // 곧 시작할 장면
    settled(t) { const c = this.cues[this._i(t)]; return c.to && t < c.to ? c.to : t; }              // 바뀌는 중이면 다 넘어간 시각
    lead(t) { const c = this.cues.find((x) => x.from && Math.abs(x.t - t) < 0.05); return c ? c.from : t; } // t에 바뀌는 장면이 겹치기 시작하는 시각
  }
  MV.Show = Show;
})();
