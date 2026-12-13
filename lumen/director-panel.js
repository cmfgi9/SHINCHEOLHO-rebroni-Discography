/* Lumen Score — 연출가 편집판: 구간마다 장면을 고르고, 잘못 들은 구간의 이름·경계를 고친다
 * 대화 창이 아니라 그림 옆에 붙는 판이라 바꾸는 대로 그림이 보인다. 구간을 누르면 노래도 그 자리로 간다.
 * 고친 결과는 표시 목록(director.js의 marks)으로 app.js에 넘긴다: on.change(marks, 구간도 바뀌었는지)
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});

  // ink = 파형 위 띠와 목록의 점 색
  MV.LOOK_INFO = {
    cosmos: { ko: '소수 우주', en: 'Cosmos', ink: '#f0d58a' },
    nebula: { ko: '빛의 성운', en: 'Nebula', ink: '#bda2f5' },
    fluid: { ko: '빛의 유체', en: 'Fluid', ink: '#74c9ea' },
    terrain: { ko: '소리 지형', en: 'Terrain', ink: '#93d4a0' },
    archive: { ko: '나이테', en: 'Sound Ring', ink: '#eba27a' },
    score: { ko: '악보', en: 'Score', ink: '#eceefa' },
  };
  const MIN = 2; // 가장 짧은 구간(초)
  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const nameOf = (s) => (s.chorus ? '후렴' : s.label) + (s.cont ? ' 이어서' : s.nth > 1 ? ` ${s.nth}번째` : '');

  class DirectorPanel {
    // on: { seek(t), time(), change(marks, cut), reset(), close() }
    constructor(el, on) {
      this.el = el;
      this.on = on;
      this.sel = -1;        // 펼친 구간
      this.all = true;      // 같은 구간을 함께 바꿀지
      this.fixing = false;  // '구간 고치기'를 펼쳤는지
      this.list = el.querySelector('.secs');
      el.addEventListener('click', (e) => this._click(e));
      el.addEventListener('change', (e) => this._pick(e));
      this.list.addEventListener('toggle', (e) => { if (e.target.matches('details') && this.fixing !== e.target.open) { this.fixing = e.target.open; this._reveal(); } }, true);
    }
    get open() { return !this.el.hidden; }
    show() {
      this.el.hidden = false;
      const t = this.on.time();
      this.sel = this.A.sections.findIndex((s) => t < s.t1);
      this._draw();
      this._reveal();
      this.el.querySelector('[data-do="close"]').focus({ preventScroll: true });
    }
    hide() { this.el.hidden = true; }
    // 펼친 구간이 목록 안에 다 보이게
    _reveal() {
      const li = this.list.querySelector('.sec.sel'), L = this.list;
      if (!li) return;
      const top = li.offsetTop - L.offsetTop, end = top + li.offsetHeight;
      if (top < L.scrollTop || end > L.scrollTop + L.clientHeight) L.scrollTop = Math.min(top, end - L.clientHeight + 8);
    }

    // A = 지금 구간이 얹힌 분석, auto = 자동으로 들은 분석(박 눈금), looks = 구간마다의 장면
    update(A, auto, looks, edited, can) {
      Object.assign(this, { A, auto, looks, edited, can });
      if (this.sel >= A.sections.length) this.sel = A.sections.length - 1;
      if (this.open) this._draw();
    }

    _draw() {
      const { A, looks } = this, focus = this.el.contains(document.activeElement) ? document.activeElement.dataset.key : null, top = this.list.scrollTop;
      this.list.innerHTML = A.sections.map((s, i) => {
        const L = MV.LOOK_INFO[looks[i]], sel = i === this.sel;
        return `<li class="sec${sel ? ' sel' : ''}" data-i="${i}">
          <button type="button" class="row" data-do="row" data-key="row${i}" aria-expanded="${sel}">
            <i style="background:${L.ink}"></i><span class="t">${fmt(s.t0)}</span><b>${nameOf(s)}${s.climax ? ' <em title="절정 · Climax">✦</em>' : ''}</b><span class="lk">${L.ko}</span>
          </button>${sel ? this._body(s, i) : ''}</li>`;
      }).join('');
      this.list.scrollTop = top;
      this.el.querySelector('[data-do="reset"]').disabled = !this.edited;
      this.now = -1;
      this.tick(this.on.time());
      if (focus) { const f = this.el.querySelector(`[data-key="${focus}"]`); if (f) f.focus({ preventScroll: true }); }
    }
    _body(s, i) {
      const S = this.A.sections, kin = S.filter((x) => x.group === s.group).length, names = [];
      for (const x of S) if (!names.some((n) => n.group === x.group)) names.push(x);
      const chips = Object.entries(MV.LOOK_INFO).map(([k, L]) => {
        const on = this.looks[i] === k, no = this.can[k] === false;
        return `<button type="button" data-look="${k}" data-key="look-${k}" class="${on ? 'on' : ''}" aria-pressed="${on}"><i style="background:${L.ink}"></i>${L.ko}<span class="en">${no ? '이 기기는 성운으로' : L.en}</span></button>`;
      }).join('');
      const opts = names.map((x) => `<option value="${x.group}"${x.group === s.group ? ' selected' : ''}>${x.chorus ? '후렴 · Chorus' : x.label}</option>`).join('');
      return `<div class="body">
        <div class="chips" role="group" aria-label="장면 · Look">${chips}</div>
        ${kin > 1 ? `<label class="all"><input type="checkbox" data-key="all"${this.all ? ' checked' : ''} /> ${s.chorus ? '후렴' : `${s.label} 구간`} ${kin}곳 함께 바꾸기 <span class="en">All ${kin} of this part</span></label>` : ''}
        <details${this.fixing ? ' open' : ''}><summary data-key="fix">구간 고치기 <span class="en">Fix this part</span></summary>
          <div class="fix">
            <label>이름 <span class="en">Name</span><select data-key="name">${opts}${kin > 1 ? '<option value="new">새 이름 · New</option>' : ''}</select></label>
            ${s.chorus ? `<button type="button" data-do="plain" data-key="role">후렴이 아니에요 <span class="en">Not the chorus</span></button>`
              : `<button type="button" data-do="chorus" data-key="role">여기가 후렴이에요 <span class="en">This is the chorus</span></button>`}
            ${i ? `<div class="edge"><span>시작 <span class="en">Start</span></span><button type="button" data-do="back" data-key="back" aria-label="한 마디 앞에서 시작 · One bar earlier">◀ 한 마디</button><b>${fmt(s.t0)}</b><button type="button" data-do="fwd" data-key="fwd" aria-label="한 마디 뒤에서 시작 · One bar later">한 마디 ▶</button></div>` : ''}
            <button type="button" data-do="split" data-key="split"></button>
            ${i ? `<button type="button" data-do="merge" data-key="merge">앞 구간과 합치기 <span class="en">Merge with previous</span></button>` : ''}
          </div>
        </details></div>`;
    }

    // 지금 나오는 구간 표시 + 나눌 자리 안내 (그리기 반복에서 부른다)
    tick(t) {
      if (!this.open || !this.A) return;
      const S = this.A.sections, i = Math.max(0, S.findIndex((s) => t < s.t1));
      if (i !== this.now) {
        this.now = i;
        this.list.querySelectorAll('.sec').forEach((li, k) => li.classList.toggle('now', k === i));
      }
      const b = this.list.querySelector('[data-do="split"]');
      if (!b) return;
      const at = this._splitAt(t), text = at ? `${fmt(at)}에서 나누기` : '나눌 자리로 노래를 옮기면 여기서 나눠요';
      if (b.dataset.t !== text) { b.dataset.t = text; b.innerHTML = `${text} <span class="en">${at ? 'Split here' : 'Move the playhead into this part'}</span>`; b.disabled = !at; }
    }
    _splitAt(t) {
      const s = this.A.sections[this.sel];
      if (!s || t <= s.t0 || t >= s.t1) return 0;
      const at = MV.nearBar(this.auto, t);
      return at > s.t0 + MIN && at < s.t1 - MIN ? at : 0;
    }

    _pick(e) {
      const k = e.target.dataset.key;
      if (k === 'all') { this.all = e.target.checked; return; }
      if (k !== 'name') return;
      const M = this._marks(), m = M[this.sel];
      if (e.target.value === 'new') { m.group = 1 + Math.max(...M.map((x) => x.group)); m.chorus = false; } // 이 구간만 따로, 장면은 그대로
      else { const like = M.find((x) => x.group === +e.target.value); Object.assign(m, { group: like.group, chorus: like.chorus, look: like.look }); }
      this.on.change(M, true);
    }
    _marks() { return MV.marksOf(this.A, this.looks); }

    _click(e) {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const i = this.sel, act = b.dataset.do;
      if (act === 'close') return this.on.close();
      if (act === 'reset') return this.on.reset();
      if (act === 'row') {
        const k = +b.closest('.sec').dataset.i;
        this.sel = k === i ? -1 : k;
        if (k !== i) this.on.seek(this.A.sections[k].t0);
        this._draw();
        return this._reveal();
      }
      const M = this._marks(), m = M[i];
      if (b.dataset.look) {
        for (const x of M) if (x === m || (this.all && x.group === m.group)) x.look = b.dataset.look;
        return this.on.change(M, false);
      }
      if (act === 'chorus') { // 후렴은 한 묶음뿐 — 예전 후렴과 장면을 맞바꾼다. 후렴이 없던 곡이면 나머지 우주 장면은 새로 고른다
        const was = M.find((x) => x.chorus), theirs = was ? was.look : 'cosmos', mine = m.look;
        for (const x of M) {
          if (x.group === m.group) Object.assign(x, { chorus: true, look: theirs });
          else if (x.chorus) Object.assign(x, { chorus: false, look: mine });
          else if (!was && x.look === 'cosmos') x.look = null;
        }
      }
      if (act === 'plain') for (const x of M) if (x.group === m.group) Object.assign(x, { chorus: false, look: null });
      if (act === 'back' || act === 'fwd') {
        const t = MV.stepBar(this.auto, m.t0, act === 'fwd' ? 1 : -1), end = i + 1 < M.length ? M[i + 1].t0 : this.A.duration;
        if (t < M[i - 1].t0 + MIN || t > end - MIN) return;
        m.t0 = t;
      }
      if (act === 'split') {
        const t0 = this._splitAt(this.on.time());
        if (!t0) return;
        M.splice(i + 1, 0, { t0, group: 1 + Math.max(...M.map((x) => x.group)), chorus: false, look: null });
        this.sel = i + 1;
      }
      if (act === 'merge') { M.splice(i, 1); this.sel = i - 1; }
      this.on.change(M, true);
      if (act === 'back' || act === 'fwd') this.on.seek(this.A.sections[this.sel].t0);
    }
  }
  MV.DirectorPanel = DirectorPanel;
})();
