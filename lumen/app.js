/* Lumen Score — 화면·재생·파일·녹화 */
(function () {
  'use strict';
  const MV = window.MV;
  const $ = (s) => document.querySelector(s);
  const fmt = (t) => { t = Math.max(0, t || 0); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; };
  const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /* ---------- 재생 ----------
   * 두 가지: 풀어 둔 소리(AudioBuffer — 내 파일, 빛 파일이 없는 발매곡)와 받으면서 듣기(<audio> — 빛 파일이 있는 발매곡).
   * 받으면서 들으면 곡을 통째로 받아 풀 때까지 기다리지 않는다. 시각은 <audio>의 currentTime을 화면 시계로 매끄럽게 이어 쓴다 */
  class Player {
    constructor() {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.connect(this.ctx.destination);
      this.recDest = this.ctx.createMediaStreamDestination();
      this.gain.connect(this.recDest);
      this.buffer = null; this.src = null; this.offset = 0; this.playing = false; this.onended = null;
      this.el = null; this.dur = 0; this.onstate = null;
    }
    get duration() { return this.el ? this.dur : this.buffer ? this.buffer.duration : 0; }
    get streaming() { return !!this.el; }
    load(buf) { this.pause(); this._unstream(); this.buffer = buf; this.offset = 0; }
    stream(url, dur) {
      this.pause();
      this.buffer = null; this.offset = 0; this.dur = dur; this._t = null;
      if (!this.el) { // 한 번 만든 것을 계속 쓴다 — 휴대폰은 한 번 허락받은 <audio>로 다음 곡도 이어 틀 수 있다
        const el = (this.audio = this.audio || new Audio());
        el.preload = 'auto';
        el.addEventListener('ended', () => {
          if (this.el !== el || !this.playing) return;
          this.playing = false; this.offset = this.dur;
          this.onended && this.onended();
        });
        el.addEventListener('pause', () => { // 전화·이어폰 빼기 등으로 기기가 멈췄을 때
          if (this.el !== el || !this.playing || el.ended) return;
          this.offset = el.currentTime; this.playing = false;
          this.onstate && this.onstate();
        });
        for (const ev of ['waiting', 'playing', 'seeked']) el.addEventListener(ev, () => { this._t = null; this.onstate && this.onstate(); });
      }
      this.el = this.audio;
      this.el.src = url;
      this.el.load();
    }
    _unstream() {
      if (!this.el) return;
      const el = this.el;
      this.el = null;
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    // 받는 중이라 소리가 멎었는지
    get stalled() { const el = this.el; return !!el && this.playing && (el.readyState < 3 || el.seeking); }
    // 틀었으면 true. 받으면서 들을 때 브라우저가 저절로 트는 것을 막으면 false — 한 번 눌러야 한다
    play() {
      if (this.el) {
        if (this.playing) return Promise.resolve(true);
        this.ctx.resume(); // 딸깍 소리 등 효과음용
        if (this.offset >= this.dur - 0.05) this.offset = 0;
        if (Math.abs(this.el.currentTime - this.offset) > 0.02) this.el.currentTime = this.offset;
        this.playing = true; this._t = null;
        const el = this.el;
        return Promise.resolve(el.play()).then(() => true, (e) => {
          if (this.el === el && this.playing) { this.playing = false; this.onstate && this.onstate(); }
          if (e && e.name !== 'AbortError') console.warn('[lumen] 재생', e.name);
          return false;
        });
      }
      if (!this.buffer || this.playing) return Promise.resolve(!!this.playing);
      this.ctx.resume();
      if (this.offset >= this.duration - 0.05) this.offset = 0;
      const s = this.ctx.createBufferSource();
      s.buffer = this.buffer;
      s.connect(this.gain);
      s.start(0, this.offset);
      this.startAt = this.ctx.currentTime - this.offset;
      this.src = s;
      this.playing = true;
      s.onended = () => {
        if (this.src === s && this.playing) {
          this.playing = false; this.src = null; this.offset = this.duration;
          this.onended && this.onended();
        }
      };
      return Promise.resolve(true);
    }
    pause() {
      if (!this.playing) return;
      if (this.el) { this.offset = this.time(); this.playing = false; this.el.pause(); return; }
      this.offset = this.time(true);
      const s = this.src;
      this.src = null; this.playing = false;
      try { s.stop(); } catch (e) { /* 이미 멈춤 */ }
    }
    seek(t) {
      if (this.el) {
        this.offset = Math.max(0, Math.min(this.dur, t));
        this.el.currentTime = this.offset;
        this._t = null;
        return;
      }
      const was = this.playing;
      this.pause();
      this.offset = Math.max(0, Math.min(this.duration, t));
      if (was) this.play();
    }
    time(raw) {
      if (!this.playing) return this.offset;
      if (this.el) { // currentTime은 브라우저마다 띄엄띄엄 바뀐다 — 화면 시계로 이어 가며 조금씩 당겨 맞춘다
        const el = this.el, ct = el.currentTime, now = performance.now() / 1000;
        if (!this._t || this.stalled || el.paused) { this._t = { at: now, t: ct }; return Math.min(this.dur, ct); }
        let t = this._t.t + Math.min(0.25, now - this._t.at) * (el.playbackRate || 1);
        const err = ct - t;
        t = Math.abs(err) > 0.15 ? ct : t + err * 0.08;
        this._t = { at: now, t };
        return Math.max(0, Math.min(this.dur, t));
      }
      let t = this.ctx.currentTime - this.startAt;
      if (!raw) t -= this.ctx.outputLatency || this.ctx.baseLatency || 0;
      return Math.max(0, Math.min(this.duration, t));
    }
  }

  const player = new Player();
  // 터치 화면(휴대폰·태블릿)은 미리 보기를 가볍게 — 내보낸 영상은 기기와 상관없이 같은 품질
  const LITE = matchMedia('(pointer: coarse)').matches;
  // 영상 만들기: WebCodecs가 있으면 오프라인 렌더링, 없으면 예전 실시간 녹화
  const CAN_EXPORT = typeof window.VideoEncoder === 'function' && typeof window.AudioEncoder === 'function';
  const vis = new MV.Visualizer($('#stage'), { lite: LITE });
  // fresh = 새 곡을 고르는 중(넣은 가사는 다음 곡 것), released = 지금 곡이 발매곡이면 그 곡, bgFrom = 배경이 온 곳('user' 직접 고름 | 'cover' 발매곡 배경(등록된 배경·앨범 커버) | null)
  const st = { A: null, base: null, fix: null, voice: null, name: '', key: '', lines: [], timed: false, pending: null, recorder: null, tap: null, fresh: false, released: null, bgFrom: null, bgKey: '', stems: new Map(), band: null, pendStems: null, full: null };
  const DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  /* 듣는 사람에게: 앨범의 [빛으로 보기](?song=앨범-번호)로 들어오면 곡을 바로 열어 빛으로 들려준다.
   * 만드는 도구(파일·영상 만들기·손짓 기록·듣기 고치기·스템)는 숨기고, 다음 곡·공유를 둔다 */
  const SONG_ID = (new URLSearchParams(location.search).get('song') || '').match(/^[a-z0-9]{1,12}-\d{1,3}$/i);
  const LISTEN = !!SONG_ID;
  if (LISTEN) document.body.classList.add('listen');
  if (DEV) window.__lumen = { player, vis, st, loadVoice: (f, n) => loadVoice(f, n), loadAudio: (f, n) => loadAudio(f, n), routeFiles: (f) => routeFiles(f) }; // 개발 확인용 (localhost에서만)

  /* 곡별 가사 저장 (이 기기에만) — 키: 파일 이름(발매곡은 앨범-번호)|길이(초), 최대 200곡 */
  const LYR_KEY = 'rebroni-lumen-lyrics';
  const lyrStore = {
    all() { try { return JSON.parse(localStorage.getItem(LYR_KEY)) || {}; } catch (e) { return {}; } },
    get(k) { const v = this.all()[k]; return v ? v.lrc : null; },
    set(k, lrc) {
      const all = this.all();
      all[k] = { lrc, t: Date.now() };
      const keys = Object.keys(all).sort((a, b) => all[b].t - all[a].t);
      for (const old of keys.slice(200)) delete all[old];
      try { localStorage.setItem(LYR_KEY, JSON.stringify(all)); } catch (e) { /* 저장 공간 부족 */ }
    },
    remove(k) { const all = this.all(); delete all[k]; localStorage.setItem(LYR_KEY, JSON.stringify(all)); },
  };

  // 캔버스 글자는 글꼴을 스스로 내려받지 않으므로, 쓸 글자를 미리 불러 둔다 (자체 호스팅 Gowun Batang)
  function loadFontFor(text) {
    if (!document.fonts || !text) return;
    document.fonts.load('700 32px "Gowun Batang"', text).then(() => vis.resize()).catch(() => {});
  }
  loadFontFor('고요 흐름 고조 두 갈래 나선 소수 6의 배수 바로 곁에 음과 양 팔로 맞물린다 물러서면 마흔네 소용돌이 열린다 더 멀리서 보면 곧게 뻗은 빛줄기가 된다 개');

  /* ---------- 파일 ---------- */
  const isAudio = (f) => (/^audio\//.test(f.type) && !/\.midi?$/i.test(f.name)) || /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/i.test(f.name);
  const isImage = (f) => /^image\//.test(f.type);
  const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v)$/i.test(f.name);
  const isText = (f) => /\.(lrc|txt|srt|vtt)$/i.test(f.name) || f.type === 'text/plain';

  function routeFiles(files) {
    const list = [...files];
    const bgs = list.filter((f) => isImage(f) || isVideo(f)), txt = list.find(isText), auds = list.filter((f) => isAudio(f) && !isVideo(f));
    // 이름에 악기가 적힌 파일 = 스템, 나머지 첫 음원 = 원곡. 처음 화면에 하나만 놓았으면 이름이 무엇이든 그 곡을 연다
    let stems = auds.filter((f) => MV.stemOf(f.name)), song = auds.find((f) => !MV.stemOf(f.name) && !MV.isBacking(f.name));
    if (!song && !stems.length) song = auds[0]; // 반주(Inst)만 놓았으면 그것이 곡
    if (!song && auds.length === 1 && (!st.A || st.fresh)) { song = auds[0]; stems = []; }
    if (song) { st.fresh = true; if (stems.length) st.pendStems = stems; } // 함께 놓은 가사·스템은 이 곡의 것
    if (bgs.length) loadBackgrounds(bgs);
    if (txt) txt.text().then((t) => setLyricsText(t, true));
    if (song) loadAudio(song);
    else if (stems.length) loadStems(stems);
  }

  for (const [id, fn] of [['#slotAudio', loadAudio], ['#slotLyrics', (f) => f.text().then((t) => setLyricsText(t, true))]]) {
    const inp = $(id + ' input');
    inp.addEventListener('change', () => { if (inp.files[0]) fn(inp.files[0]); inp.value = ''; });
  }
  { const inp = $('#slotStems input'); inp.addEventListener('change', () => { if (inp.files.length) loadStems([...inp.files]); inp.value = ''; }); }
  { const inp = $('#slotImage input'); inp.addEventListener('change', () => { if (inp.files.length) loadBackgrounds([...inp.files]); inp.value = ''; }); }
  const markSlot = (id, text) => { // text가 null이면 처음 안내로 되돌린다
    const s = $(id), em = s.querySelector('[data-name]');
    if (em.dataset.def == null) em.dataset.def = em.textContent;
    s.classList.toggle('done', text != null);
    em.textContent = text == null ? em.dataset.def : text;
  };

  // 내 파일
  function loadAudio(file, nameOverride) {
    const name = nameOverride || file.name;
    if (st.bgFrom === 'cover') clearBackgrounds(); // 앞서 들은 발매곡의 배경(등록된 배경·커버)을 내 곡에 남기지 않는다
    return openSong({ label: name, name: name.replace(/\.[^.]+$/, ''), key: name, read: () => file.arrayBuffer(), fail: '이 파일을 읽지 못했습니다 · Could not decode this file' });
  }

  /* 발매곡: 음원·가사·커버를 사이트에서 받아 온다. 배경을 직접 골랐으면 그대로 두고, 감상과 지문 카드만 연다(영상 만들기는 내 파일로만 — exportLocked) */
  const picker = new MV.SongPicker($('#songDlg'), (song) => loadReleased(song, LISTEN));
  function openPicker() {
    $('#songDlg .cov').hidden = st.bgFrom !== 'user';
    picker.open(st.released && st.released.id); // 방금 들은 곡을 표시해 준다
  }
  $('#slotSong').addEventListener('click', openPicker);
  function loadReleased(song, autoplay) {
    hideNext();
    if (st.bgFrom !== 'user' || $('#useCover').checked) loadReleaseBg(song);
    $('#useCover').checked = false;
    if (LISTEN) { // 주소도 지금 곡으로 — 그대로 복사해 나눌 수 있게. 여는 동안은 카드에 이 곡을
      fillCard(song, '');
      history.replaceState(null, '', '?song=' + song.id);
      document.title = `${song.title} · 빛의 악보 Lumen Score`;
      $('#introBack').href = `../music/#${song.id}`;
    }
    return openSong({ label: song.title, name: song.title, key: song.id, released: song, lyrics: song.lyrics, autoplay, read: (setP) => fetchSong(song.url, setP), fail: '음원을 받지 못했어요. 연결을 확인하고 다시 골라 주세요 · Could not load this song' });
  }
  /* 빛 파일: 발매곡을 미리 들어 둔 분석. 있으면 음원을 통째로 받아 풀지 않고 받으면서 바로 듣는다.
   * ① admin이 음원을 올릴 때 만든 것(song.light, R2) → ② 저장소 light/{앨범-번호}.lum(index.json).
   * 둘 다 지금 등록된 음원 주소로 만든 것일 때만 쓴다(음원을 새로 올리면 주소의 ?v=가 바뀐다). 못 받거나 안 맞으면 다음 것 → 없으면 기기에서 듣는다 */
  let lightIdx = null;
  const lightIndex = () => lightIdx || (lightIdx = fetch('light/index.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  async function readLight(song, url, d) {
    try {
      const r = await fetch(url);
      if (!r.ok) return null;
      const raw = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      const A = MV.unpackLight(raw);
      return A.src === song.src && Math.abs(A.duration - d) < 0.01 ? A : null;
    } catch (err) { console.warn('[lumen] 빛 파일', song.id, url, err); return null; }
  }
  async function fetchLight(song) {
    if (typeof DecompressionStream !== 'function' || !song.src) return null;
    if (song.light) {
      const A = await readLight(song, song.light.url, song.light.d);
      if (A) return A;
    }
    const e = (await lightIndex())[song.id];
    return e && e.src === song.src ? readLight(song, `light/${song.id}.lum?v=${e.v}`, e.d) : null;
  }
  if (LISTEN) lightIndex(); // 곡 목록을 읽는 동안 미리
  // 받으면서 들어도 옮긴 자리가 정확한 형식만 (mp3는 브라우저가 자리를 어림해 그림과 어긋난다)
  const streamable = (url) => !/\.mp3(\?|#|$)/i.test(url);
  async function fetchSong(url, setP) {
    setP(0, '음원을 받는 중 · Downloading');
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || 0;
    if (!total || !r.body) return r.arrayBuffer();
    const rd = r.body.getReader(), parts = [];
    let n = 0;
    try {
      for (let c = await rd.read(); !c.done; c = await rd.read()) { parts.push(c.value); n += c.value.length; setP(Math.min(1, n / total)); }
    } catch (e) { rd.cancel().catch(() => {}); throw e; }
    return new Blob(parts).arrayBuffer();
  }

  let songJob = 0;
  const STALE = new Error('다른 곡을 골랐음');
  // src = { label, name, key, read(setP) → ArrayBuffer, fail, released, lyrics, autoplay }
  async function openSong(src) {
    const job = ++songJob;
    st.fresh = true;
    markSlot('#slotAudio', src.released ? null : src.label);
    markSlot('#slotSong', src.released ? src.label : null);
    $('#intro').classList.remove('gone');
    $('#hud').hidden = true;
    player.pause(); syncPlayBtn();
    const pr = $('#progress');
    pr.hidden = false;
    let p0 = 0, p1 = src.released ? 0.15 : 0; // 발매곡은 막대의 앞 15%가 내려받기
    const setP = (p, label) => {
      if (job !== songJob) throw STALE; // 그사이 다른 곡을 골랐으면 내려받기·분석을 여기서 그만둔다
      pr.querySelector('i').style.width = ((p0 + (p1 - p0) * p) * 100).toFixed(1) + '%';
      if (label) pr.querySelector('.label').textContent = label;
    };
    try {
      // 발매곡에 빛 파일이 있으면 그것으로 바로. 박을 손으로 고쳐 둔 곡·함께 넣은 스템이 있으면 원곡을 통째로 듣는다
      let A = null;
      if (src.released && !st.pendStems) {
        setP(0, '빛을 받는 중 · Loading light');
        A = await fetchLight(src.released);
        setP(0);
        if (A && fixStore.get(src.key + '|' + Math.round(A.duration))) A = null;
      }
      if (A && streamable(src.released.url)) {
        player.stream(src.released.url, A.duration);
        console.info('[lumen] 빛 파일', src.key, { bpm: A.bpm, key: A.key.name, notes: A.notes.length, sections: A.sections.length });
      } else if (A) { // mp3: <audio>로는 옮긴 자리가 수백 ms 어긋난다 — 통째로 받아 풀되, 듣는 시간(분석)은 건너뛴다
        p1 = 0.95;
        const bytes = await src.read(setP);
        setP(1, '음원을 여는 중 · Decoding');
        const buf = await player.ctx.decodeAudioData(bytes);
        setP(1); // 그사이 다른 곡을 골랐으면 여기서 그만
        player.load(buf);
        console.info('[lumen] 빛 파일(풀어 둔 소리)', src.key);
      } else {
        const bytes = await src.read(setP);
        p0 = p1; p1 = 1;
        setP(0, '음원을 여는 중 · Decoding');
        const buf = await player.ctx.decodeAudioData(bytes);
        const t0 = performance.now();
        A = await MV.analyze(buf, setP);
        console.info('[lumen] 분석', Math.round(performance.now() - t0), 'ms', { bpm: A.bpm, key: A.key.name, notes: A.notes.length, sections: A.sections.length });
        player.load(buf);
      }
      st.base = A;
      st.voice = null;
      dropBand();
      st.name = src.name;
      st.key = src.key + '|' + Math.round(A.duration);
      st.released = src.released || null;
      st.fresh = false;
      st.fix = fixStore.get(st.key);
      dir.saved = showStore.get(st.key);
      st.A = composeAnalysis();
      vis.setAnalysis(st.A);
      updShow();
      vis.gestures = []; updGest();
      const saved = lyrStore.get(st.key); // 직접 넣은 가사 → 전에 맞춰 둔 가사 → 앨범에 등록된 가사
      if (st.pending != null) setLyricsText(st.pending, true);
      else if (saved || src.lyrics) setLyricsText(saved || src.lyrics, false);
      else { $('#lyricsText').value = ''; applyLyrics([], false); }
      markSlot('#slotLyrics', null);
      updExportLock();
      setMedia(src.released);
      if (st.pendStems) loadStems(st.pendStems);
      else if (!LISTEN) restoreStems();
      if (src.autoplay) startPlay(); else showHud();
    } catch (e) {
      if (job !== songJob) return;
      console.error(e);
      p0 = 0;
      setP(0, src.fail);
    }
  }

  /* 배경: 이미지 최대 10장 · 그중 영상은 3개까지. 여러 개면 곡의 구간이 바뀔 때마다 다음 배경으로 넘어간다 (파일 이름 순서) */
  const MAX_BG = 10, MAX_VIDEO = 3;
  const remote = (src) => !/^blob:/.test(src); // 주소로 받는 배경은 CORS로 — 색을 읽고(팔레트) 녹화해도 캔버스가 더럽혀지지 않게
  function loadImageEl(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      if (remote(src)) img.crossOrigin = 'anonymous';
      img.onload = () => res({ el: img, kind: 'image', w: img.naturalWidth, h: img.naturalHeight, P: MV.extractPalette(img) });
      img.onerror = rej;
      img.src = src;
    });
  }
  function loadVideoEl(src, file) {
    return new Promise((res, rej) => {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
      if (remote(src)) v.crossOrigin = 'anonymous';
      v.setAttribute('playsinline', '');
      v.onerror = () => rej(new Error('video'));
      // 원본 파일(내보내기에서 프레임을 정확히 읽을 때) — 개발용 주소는 그때 내려받는다
      v.onloadeddata = () => {
        // 팔레트는 앞부분 장면 하나에서 뽑는다
        v.onseeked = () => {
          v.onseeked = null;
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          v.currentTime = 0;
          res({ el: v, kind: 'video', url: src, file, w: v.videoWidth, h: v.videoHeight, P: MV.extractPalette(c) });
        };
        v.currentTime = Math.min(1, (v.duration || 2) * 0.2);
      };
      v.src = src;
    });
  }
  let bgJob = 0; // 늦게 읽힌 배경이 나중에 고른 배경을 덮지 않게
  /* files: 내 파일(File) · 주소(개발용 ?bg=) · 발매곡에 등록된 배경 { url, kind }. 순서대로(내 파일은 이름 순서) 한꺼번에 읽는다.
   * from: 없으면 직접 고른 배경, 'cover'(앨범 커버)·'release'(admin에 등록한 배경)면 발매곡 배경(st.bgFrom = 'cover', 못 읽어도 알림 없음).
   * 돌려주는 값: true 바꿈 · false 하나도 못 읽음 · null 그사이 다른 배경을 골랐다 */
  async function loadBackgrounds(files, from) {
    const job = ++bgJob;
    const isFile = (f) => f instanceof Blob, srcOf = (f) => (typeof f === 'string' ? f : f.url);
    const video = (f) => (isFile(f) ? isVideo(f) : typeof f === 'string' ? /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(f) : f.kind === 'video');
    let list = [...files].filter((f) => (isFile(f) ? isImage(f) || isVideo(f) : !!srcOf(f)));
    if (list.some(isFile)) list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko', { numeric: true }));
    let nv = 0;
    list = list.filter((f) => !video(f) || ++nv <= MAX_VIDEO).slice(0, MAX_BG);
    const got = await Promise.all(list.map(async (f) => {
      const src = isFile(f) ? URL.createObjectURL(f) : srcOf(f);
      try { return await (video(f) ? loadVideoEl(src, isFile(f) ? f : null) : loadImageEl(src)); }
      catch (e) { console.warn('배경을 읽지 못했습니다', f.name || src, e); if (isFile(f)) URL.revokeObjectURL(src); return null; }
    }));
    const items = got.filter(Boolean);
    if (job !== bgJob) return null;
    if (!items.length) { if (!from) alert('배경 파일을 읽지 못했습니다 (이미지 또는 MP4·WebM 영상).'); return false; }
    st.bgFrom = from ? 'cover' : 'user';
    vis.setBackgrounds(items);
    updMotionUI(); // 배경이 있어야 배경 밝기를 고를 수 있다
    const nImg = items.filter((b) => b.kind === 'image').length, nVid = items.length - nImg;
    const kinds = [nImg && `이미지 ${nImg}장`, nVid && `영상 ${nVid}개`].filter(Boolean).join(' · ');
    const label = from === 'cover' ? '앨범 커버 · Album cover'
      : from === 'release' ? (items.length === 1 ? '이 곡의 배경 · Song backdrop' : `이 곡의 배경 ${kinds} — 구간마다 바뀜`)
      : items.length === 1 ? (list[0].name || '배경') : kinds + ' — 구간마다 바뀜';
    markSlot('#slotImage', label);
    applyFormat();
    return true;
  }
  function clearBackgrounds() {
    bgJob++;
    st.bgFrom = null;
    vis.setBackgrounds([]);
    vis.setPalette(MV.defaultPalette());
    $('#palette').hidden = true;
    $('#hudPalette').innerHTML = '';
    for (const v of ['--accent', '--hi']) document.documentElement.style.removeProperty(v);
    markSlot('#slotImage', null);
    updMotionUI();
    applyFormat();
  }
  // 앨범 커버를 배경으로. 다른 주소의 그림도 색을 읽을 수 있게 파일로 받아서 연다. 못 받으면 배경 없이
  async function loadCover(url) {
    const job = ++bgJob;
    try {
      if (!url) throw new Error('커버 없음');
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.blob();
      if (job !== bgJob) return null; // 그사이 배경을 직접 골랐거나 다른 곡으로 넘어갔다
      return await loadBackgrounds([new File([b], 'cover', { type: isImage(b) ? b.type : 'image/jpeg' })], 'cover');
    } catch (e) {
      console.warn('[lumen] 앨범 커버', e);
      if (job === bgJob && st.bgFrom === 'cover') clearBackgrounds();
      return false;
    }
  }
  // 발매곡 배경: admin에 등록한 배경(곡 것 → 앨범 것, songs.js의 song.bg)이 있으면 그것, 없거나 하나도 못 읽으면 앨범 커버.
  // 지금 보이는 것과 같은 배경(같은 앨범의 다음 곡 등)이면 다시 받지 않는다 — 영상이 처음부터 다시 받히지 않게
  async function loadReleaseBg(song) {
    const bg = song.bg || [], key = (bg.length ? bg.map((b) => b.url).join(' ') : song.cover) || '';
    if (st.bgFrom === 'cover' && st.bgKey === key) return;
    st.bgKey = '';
    let r = bg.length ? await loadBackgrounds(bg, 'release') : false;
    if (r === false) r = await loadCover(song.cover);
    if (r) st.bgKey = key;
  }
  const loadImage = (f) => loadBackgrounds([f]);
  vis.onPalette = (P) => showPalette(P);

  /* 화면 비율: 자동(첫 배경 모양 · 없으면 화면 방향) · 16:9 · 9:16 · 1:1 — 미리 보기도 녹화와 같은 비율로 */
  const FORMATS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080] };
  let format = 'auto';
  function resolvedFormat() {
    if (format !== 'auto') return format;
    const b = vis.bgs[0];
    const r = b ? b.w / b.h : innerWidth / innerHeight;
    return r < 0.85 ? '9:16' : r > 1.18 ? '16:9' : '1:1';
  }
  function applyFormat() {
    const f = resolvedFormat(), [w, h] = FORMATS[f];
    vis.setAspect(LISTEN && format === 'auto' ? 0 : w / h); // 듣기만 할 때는 영상 비율에 맞출 필요 없이 창 가득
    const o = $('#fmtSel option[value="auto"]');
    if (o) o.textContent = `자동 (${f}) · Auto`;
    const rb = $('.tools [data-act="record"] .en');
    if (rb) rb.textContent = (CAN_EXPORT ? 'Export ' : 'Record ') + f;
  }
  $('#fmtSel').addEventListener('change', (e) => { format = e.target.value; applyFormat(); });
  addEventListener('resize', () => { if (format === 'auto' && !vis.bgs.length) applyFormat(); });
  applyFormat();

  function showPalette(P) {
    const sw = P.glows.map((c) => `<i style="background:${rgb(c)}"></i>`).join('');
    const word = { ember: '따뜻한 빛 · Warm', crystal: '차가운 빛 · Cool', dust: '고요한 빛 · Neutral' }[P.style];
    const pal = $('#palette');
    pal.hidden = false;
    pal.innerHTML = sw + `<span class="lbl">${word}</span>`;
    $('#hudPalette').innerHTML = sw;
    if (st.band) updBandUI(); // 악기 색도 배경을 따라간다
    document.documentElement.style.setProperty('--accent', rgb(P.accent));
    document.documentElement.style.setProperty('--hi', rgb(P.highlight));
  }

  /* ---------- 가사 ---------- */
  function setLyricsText(text, store) {
    $('#lyricsText').value = text;
    if (!st.A || st.fresh) { st.pending = text; markSlot('#slotLyrics', '가사 준비됨 · ready'); return; } // 다음에 열 곡의 가사
    st.pending = null;
    const r = MV.parseLRC(text);
    let lines = r.lines;
    if (!r.timed) lines = MV.autoAlign(lines.map((l) => l.text), st.A);
    applyLyrics(lines, r.timed);
    if (store && lines.length) lyrStore.set(st.key, r.timed ? text : MV.toLRC(lines));
  }
  function applyLyrics(lines, timed) {
    st.lines = lines;
    st.timed = timed;
    vis.setLyrics(st.A ? MV.buildLyrics(lines, st.A) : []);
    loadFontFor(lines.map((l) => l.text).join(''));
    $('#lyricsStatus').textContent = lines.length
      ? `${lines.length}줄 · ${timed ? '시각 있음 (LRC·SRT)' : '노래 구절에 자동 배치 — 어긋나면 탭으로 맞추기'}`
      : '가사 없음 · No lyrics';
  }

  const dlg = $('#lyricsDlg');
  const lyrFile = document.createElement('input');
  lyrFile.type = 'file'; lyrFile.accept = '.lrc,.srt,.vtt,.txt,text/plain';
  lyrFile.addEventListener('change', () => { if (lyrFile.files[0]) lyrFile.files[0].text().then((t) => { $('#lyricsText').value = t; }); lyrFile.value = ''; });
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-l]');
    if (!b) return;
    const act = b.dataset.l, text = $('#lyricsText').value;
    if (act === 'file') lyrFile.click();
    if (act === 'apply') { setLyricsText(text, true); }
    if (act === 'clear') { $('#lyricsText').value = ''; applyLyrics([], false); lyrStore.remove(st.key); }
    if (act === 'save') {
      if (!st.lines.length) setLyricsText(text, true);
      download(new Blob([MV.toLRC(st.lines)], { type: 'text/plain' }), st.name + '.lrc');
    }
    if (act === 'tap') {
      const plain = MV.parseLRC(text).lines.map((l) => l.text);
      if (!plain.length) { $('#lyricsStatus').textContent = '먼저 가사를 붙여 넣으세요 · Paste lyrics first'; return; }
      dlg.close();
      startTap(plain);
    }
  });

  /* 탭으로 맞추기 */
  function startTap(texts) {
    st.tap = { texts, times: [], i: 0 };
    applyLyrics([], false);
    $('#tapBar').hidden = false;
    updTap();
    player.seek(0);
    player.play();
    syncPlayBtn();
  }
  function updTap() {
    const T = st.tap;
    $('#tapLine').textContent = T.i < T.texts.length ? T.texts[T.i] : '끝 · Done';
  }
  function tapMark() {
    const T = st.tap;
    T.times[T.i] = player.time();
    T.i++;
    applyLyrics(T.texts.slice(0, T.i).map((text, k) => ({ t: T.times[k], text })), true);
    if (T.i >= T.texts.length) finishTap(); else updTap();
  }
  function finishTap(cancel) {
    const T = st.tap;
    st.tap = null;
    $('#tapBar').hidden = true;
    if (cancel || !T.i) { setLyricsText($('#lyricsText').value, false); return; }
    const lines = T.texts.map((text, k) => ({ t: T.times[k] != null ? T.times[k] : T.times[T.i - 1] + 3 * (k - T.i + 1), text }));
    const lrc = MV.toLRC(lines);
    setLyricsText(lrc, true);
  }

  /* ---------- 듣기 고치기 ----------
   * 자동으로 읽은 박·마디가 어긋난 곡을 사람이 바로잡는다: 빠르기 ÷2·×2, 박자표, 마디 첫 박 누르기, 보컬만 있는 파일.
   * 무거운 분석은 그대로 두고 MV.retime()으로 박·마디·구간만 다시 정한다. 곡별로 이 기기에 기억(rebroni-lumen-beats, 보컬 파일은 기억하지 않음) */
  const songStore = (KEY, field) => ({ // 곡별로 이 기기에 기억 (최대 200곡, null이면 지움)
    all() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } },
    get(k) { const v = this.all()[k]; return v ? v[field] : null; },
    set(k, v) {
      const all = this.all();
      if (v) all[k] = { [field]: v, t: Date.now() }; else delete all[k];
      for (const old of Object.keys(all).sort((a, b) => all[b].t - all[a].t).slice(200)) delete all[old];
      try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* 저장 공간 부족 */ }
    },
  });
  const fixStore = songStore('rebroni-lumen-beats', 'fix');
  const lisDlg = $('#listenDlg');
  const beatWord = (A) => (A.byHand ? '손으로 맞춤 · Set by hand'
    : !A.hasBeat ? '박을 찾지 못했어요 · No clear beat'
      : Math.min(A.beatConf, A.barConf) >= 0.6 ? '또렷함 · Clear'
        : A.barConf < 0.35 ? '첫 박이 흐릿함 · Bar start unsure' : '대체로 맞음 · Fair');
  function composeAnalysis() { // 원곡 분석 + (보컬 파일) + (악기별 파일) + (손으로 고친 박) + (손으로 고친 구간)
    const f = st.fix, A0 = st.voice ? MV.withVoice(st.base, st.voice.V, f) : st.base;
    const A = (st.auto = st.band ? MV.withBand(A0, st.band, f) : f && !st.voice ? MV.retime(A0, f) : A0);
    const M = savedMarks(A), B = M ? MV.withSections(A, MV.makeSections(A, M)) : A;
    dir.looks = MV.planShow(B, M ? M.map((m) => m.look) : []);
    st.full = B;
    return MV.dimBand(B, bandOff);
  }
  function refreshAnalysis() {
    const A = (st.A = composeAnalysis());
    vis.setAnalysis(A);
    updShow();
    // 글만 넣은 가사는 노래 구절에 맞춘 것이라, 멜로디가 바뀌면 다시 놓는다
    if (st.lines.length) applyLyrics(st.timed ? st.lines : MV.autoAlign(st.lines.map((l) => l.text), A), st.timed);
    updSongInfo();
    updScoreUI();
    updMotionUI();
    drawTimeline();
    updListen();
    updBandUI();
  }

  /* ---------- 악기마다 제 빛: 스템(악기별 파일) ----------
   * 소리는 원곡 그대로 틀고, 스템은 하나씩 열어 듣고 바로 버린다(메모리). 들은 결과(st.stems)만 남겨 나중에 더 넣어도 합쳐진다.
   * 듣는 동안에도 곡은 계속 들을 수 있고, 다 들으면 한 번에 얹는다. 이 기기에도 저장하지 않는다 */
  const bandOff = new Set(); // 빛을 꺼 둔 악기
  let bandJob = 0;
  const stat = (text, p = 0) => { const el = $('#bandStat'); el.hidden = !text; if (text) { el.querySelector('span').textContent = text; el.querySelector('i').style.width = (p * 100).toFixed(1) + '%'; } };
  function dropBand() { bandJob++; st.stems = new Map(); st.band = null; bandOff.clear(); stat(''); updBandUI(); }
  /* 빛 파일로 연 발매곡은 그림에 쓸 것만 들어 있다 — 박 고치기·보컬 파일·스템에는 원곡을 통째로 들은 분석이 있어야 해서 그때 듣는다.
   * 듣는 동안에도 곡은 그대로 이어지고, 다 들으면 같은 자리에서 풀어 둔 소리로 바꿔 탄다 */
  let fullJob = null;
  function ensureFull() {
    if (!st.base || !st.base.light) return Promise.resolve(true);
    if (fullJob) return fullJob;
    const song = st.released, key = st.key;
    const say = (p) => { if (st.key !== key) throw STALE; stat('원곡을 자세히 듣는 중 · Listening closely', p); };
    fullJob = (async () => {
      try {
        const had = player.buffer; // 빛 파일 + 풀어 둔 소리(mp3)면 받을 것 없이 듣기만
        const buf = had || (await player.ctx.decodeAudioData(await fetchSong(song.url, (p) => say(0.25 * p))));
        say(0.25);
        const A = await MV.analyze(buf, (p) => say(0.25 + 0.75 * p));
        if (st.key !== key) return false;
        if (!had) {
          const t = player.time(), was = player.playing;
          player.load(buf);
          player.seek(t);
          if (was) player.play();
        }
        st.base = A;
        refreshAnalysis();
        return true;
      } catch (e) {
        if (st.key === key) { console.error('[lumen] 원곡 듣기', e); toast('원곡을 받지 못했어요. 연결을 확인해 주세요 · Could not load the song'); }
        return false;
      } finally { if (st.key === key) stat(''); fullJob = null; }
    })();
    return fullJob;
  }
  async function loadStems(files) {
    const pick = new Map();
    for (const f of files) { const r = isAudio(f) && MV.stemOf(f.name); if (r) pick.set(r, f); }
    if (!pick.size) { toast('파일 이름에서 악기를 읽지 못했어요. “곡 이름 (Vocals).wav”처럼 악기가 적힌 파일을 골라 주세요 · No instrument in the file names'); return; }
    if (!st.A || st.fresh) { // 원곡을 열면 그때 듣는다
      st.pendStems = [...pick.values()];
      markSlot('#slotStems', `악기 ${pick.size}개 준비됨 — 이제 원곡을 열어 주세요 · Now open the song`);
      return;
    }
    st.pendStems = null;
    markSlot('#slotStems', null);
    if (!(await ensureFull())) return;
    const job = ++bandJob, n = pick.size, fail = [], long = [];
    updBandUI();
    let i = 0;
    for (const [role, f] of pick) {
      const name = MV.STEMS[role].ko, say = (p) => { if (job !== bandJob) throw STALE; stat(`악기를 듣는 중 ${i + 1}/${n} · ${name}`, (i + p) / n); };
      try {
        say(0);
        // 분석에 쓰는 22kHz로 바로 풀어 메모리를 절반 아래로
        const buf = await new OfflineAudioContext(2, 1, MV.analysisInternals.SR).decodeAudioData(await f.arrayBuffer());
        say(0.1);
        if (Math.abs(buf.duration - st.base.duration) > 2) long.push(name);
        else st.stems.set(role, await MV.hearStem(buf, role, st.base, (p) => say(0.1 + 0.9 * p)));
      } catch (e) {
        if (job !== bandJob) return; // 다른 곡을 열었거나 스템을 뺐다
        console.error('[lumen] 스템', f.name, e);
        fail.push(name);
      }
      i++;
    }
    await finishBand(job, [long.length && `길이가 원곡과 달라 뺐어요: ${long.join(', ')}`, fail.length && `읽지 못했어요: ${fail.join(', ')}`]);
  }
  // 들은 스템(st.stems)으로 악기마다의 빛을 얹는다. kept = 이 기기에 기억해 둔 것을 다시 켠 것
  async function finishBand(job, notes, kept) {
    const band = st.stems.size ? await MV.makeBand([...st.stems.values()], player.buffer, st.base) : null;
    if (job !== bandJob) return;
    bandJob++; // 다 들었다
    stat('');
    st.band = band && band.parts.some((p) => !p.quiet) ? band : null;
    if (st.band && st.band.get('vox')) st.voice = null; // 스템의 보컬이 대신한다
    refreshAnalysis();
    const n = st.band ? st.band.parts.filter((p) => !p.quiet).length : 0;
    const msg = [!st.band ? '스템에서 들리는 악기를 찾지 못했어요 · Nothing audible in the stems'
      : kept ? `지난번에 넣은 스템으로 악기 ${n}가지가 제 빛을 냅니다 · Stems restored` : `악기 ${n}가지가 제 빛을 냅니다 · Each instrument has its light`, ...notes].filter(Boolean);
    toast(msg.join(' / '));
    if (st.band && !kept) stemShelf.put(st.key, [...st.stems.values()]);
  }
  /* 스템 기억: 들은 결과(악기마다 읽어 낸 음·세기·타격 — 소리 파일은 아님)를 이 기기의 IndexedDB(rebroni-lumen)에 곡 키로 남겨,
   * 같은 곡을 다시 열면 듣지 않고 바로 켠다. 최근 6곡까지, [스템 빼기]로 지운다 */
  const stemShelf = {
    MAX: 6,
    db: null,
    open() {
      if (!window.indexedDB) return Promise.reject(new Error('IndexedDB 없음'));
      return this.db || (this.db = new Promise((ok, no) => {
        const r = indexedDB.open('rebroni-lumen', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('stems', { keyPath: 'k' }).createIndex('t', 't');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      }).catch((e) => { this.db = null; throw e; }));
    },
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((ok, no) => {
        const tx = db.transaction('stems', mode), q = fn(tx.objectStore('stems'));
        tx.oncomplete = () => ok(q && q.result);
        tx.onerror = tx.onabort = () => no(tx.error);
      });
    },
    get(k) { return this.run('readonly', (s) => s.get(k)).catch(() => null); },
    del(k) { return this.run('readwrite', (s) => s.delete(k)).catch(() => {}); },
    put(k, stems) {
      // 보컬 방식으로 들은 것(V)은 멜로디에 쓰는 것만 — 강약 격자 등은 다시 쓰지 않는다
      const slim = (S) => (!S.V ? S : Object.assign({}, S, { V: (({ pitch, conf, notes, phrases, pitchRange, fpsP, offP, duration }) => ({ pitch, conf, notes, phrases, pitchRange, fpsP, offP, duration }))(S.V) }));
      return this.run('readwrite', (s) => {
        s.put({ k, t: Date.now(), stems: stems.map(slim) });
        const cnt = s.count();
        cnt.onsuccess = () => { // 오래된 곡부터 지워 MAX곡만
          let extra = cnt.result - this.MAX;
          if (extra <= 0) return;
          s.index('t').openKeyCursor().onsuccess = (e) => { const c = e.target.result; if (c && extra-- > 0) { s.delete(c.primaryKey); c.continue(); } };
        };
      }).catch((e) => console.warn('[lumen] 스템 기억', e));
    },
  };
  async function restoreStems() {
    const key = st.key, kept = await stemShelf.get(key);
    if (!kept || !kept.stems || !kept.stems.length || st.key !== key || st.stems.size || st.pendStems || !$('#bandStat').hidden) return;
    if (!(await ensureFull()) || st.key !== key) return; // 빛 파일로 연 발매곡이면 원곡을 먼저
    const job = ++bandJob;
    stat('지난번에 넣은 스템을 켜는 중 · Restoring stems', 0.5);
    st.stems = new Map(kept.stems.map((S) => [S.role, S]));
    await finishBand(job, [], true);
  }
  function updBandUI() {
    const box = $('#bandChips'), B = st.band, busy = !$('#bandStat').hidden, on = B ? B.parts.filter((p) => !p.quiet) : [], rest = !dir.on && (vis.preset === 'score' || vis.preset === 'archive');
    box.hidden = !on.length;
    const order = Object.keys(MV.STEMS);
    box.innerHTML = on.slice().sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).map((p) => `<button type="button" data-role="${p.role}" aria-pressed="${!bandOff.has(p.role)}" title="${MV.STEMS[p.role].en}" style="--c:${rgb(MV.bandColor(vis.P, p.role))}"><i></i>${MV.STEMS[p.role].ko}</button>`).join('');
    const quiet = B ? B.parts.filter((p) => p.quiet).map((p) => MV.STEMS[p.role].ko) : [];
    $('#bandNote').textContent = !B ? 'Suno 스템처럼 악기별로 나뉜 파일을 넣으면 켜져요. 소리는 원곡 그대로예요 · Add stems to use this'
      : (rest ? '이 장면에서는 새 빛이 쉬고 멜로디만 따라가요 · Resting in this look. ' : '악기를 누르면 그 빛을 끄고 켭니다 · Tap to toggle. ') + (quiet.length ? ` 거의 들리지 않아 뺀 것: ${quiet.join(', ')}` : '');
    document.querySelector('#bandBox [data-layer]').disabled = !B;
    $('#bandAdd').disabled = busy;
    $('#bandAdd').textContent = B ? '스템 더 넣기 · Add more' : '스템 넣기 · Add stems';
    $('#bandOff').hidden = !B;
  }
  $('#bandChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-role]');
    if (!b || st.export || st.recorder) return;
    const r = b.dataset.role;
    bandOff.has(r) ? bandOff.delete(r) : bandOff.add(r);
    b.setAttribute('aria-pressed', !bandOff.has(r));
    st.A = MV.dimBand(st.full, bandOff); // 구간·가사 맞춤은 그대로, 그림에서만
    vis.setAnalysis(st.A);
    updShow();
  });
  $('#bandAdd').addEventListener('click', () => $('#slotStems input').click());
  $('#bandOff').addEventListener('click', () => { if (st.export || st.recorder) return; dropBand(); refreshAnalysis(); stemShelf.del(st.key); });
  let bandTick = 0;
  function tickBand(t) { // 메뉴가 열려 있을 때만: 지금 들리는 악기의 점이 밝아진다
    if (!st.band || $('#layersPop').hidden || bandTick++ & 1) return;
    for (const b of $('#bandChips').children) b.style.setProperty('--lv', vis.band.level(st.band.get(b.dataset.role), t).toFixed(2));
  }

  /* ---------- 빛의 연출가 ----------
   * 구간마다 장면을 바꾼다. 처음에는 MV.planShow가 저절로 고르고, 하나라도 손대면 그 곡의 구간·장면 목록을 통째로 기억한다
   * (rebroni-lumen-show: { g: 박 눈금, m: [[시작 초, 묶음, 후렴 1|0, 장면], …] }) — 나중에 자동 판단이 달라져도 고른 것이 남는다 */
  const dir = { on: false, looks: [], saved: null };
  const showStore = songStore('rebroni-lumen-show', 'show');
  const gridSig = (A) => (A.hasBeat ? [A.bpm.toFixed(1), A.meter, (A.beats.find((_, k) => A.downbeat[k]) || 0).toFixed(2)].join('|') : '-');
  function savedMarks(A) {
    const v = dir.saved;
    if (!v || !Array.isArray(v.m) || !v.m.length) return null;
    const moved = v.g !== gridSig(A), out = []; // 그 뒤에 박을 고쳤으면 구간의 시작도 새 첫 박으로 옮긴다
    for (const [t, group, c, look] of v.m) {
      const t0 = !out.length ? 0 : moved ? MV.nearBar(A, t) : t;
      if (out.length && (t0 < out[out.length - 1].t0 + 1 || t0 > A.duration - 1)) continue;
      out.push({ t0, group, chorus: !!c, look: MV.LOOKS[look] ? look : null });
    }
    return out;
  }
  const packMarks = (M) => ({ g: gridSig(st.A), m: M.map((m) => [Math.round(m.t0 * 1000) / 1000, m.group, m.chorus ? 1 : 0, m.look]) });
  // 판에서 고친 목록을 받아 그리고 기억한다. cut = 구간의 이름·경계도 바뀌었는지(그때만 구간을 다시 잰다)
  function editShow(M, cut) {
    dir.saved = packMarks(M);
    if (cut) { refreshAnalysis(); dir.saved = packMarks(MV.marksOf(st.A, dir.looks)); } // 비워 둔 장면이 채워진 뒤
    else { dir.looks = M.map((m) => m.look); updShow(); }
    showStore.set(st.key, dir.saved);
    // 멈춘 채 바꿨는데 하필 넘어가는 중간이면, 고른 장면이 다 보이는 자리로 (같은 구간 안에서만)
    const t = player.time(), to = !player.playing && vis.show ? vis.show.settled(t) : t, end = st.A.sections.find((s) => t < s.t1);
    if (to > t && end && to < end.t1 && !st.recorder && !st.export) player.seek(to);
  }
  function setDirector(on) {
    if (dir.on === on) return;
    dir.on = on;
    if (vis.preset === 'score') { // 악보 장면에서 왔으면 그 악보를 모든 구간에 얹지 않고, 돌아가면 다시 켠다
      vis.layers.score = !on || scoreOpt.manual;
      vis.scoreDensity = on ? defaultDens() : 'phrases';
    }
    if (!on) panel.hide();
    updShow();
    syncLayerUI();
  }
  function updShow() {
    vis.setShow(dir.on && st.A ? new MV.Show(MV.showCues(st.A, dir.looks)) : null);
    vis.warmUp();
    updDirUI();
    drawTimeline();
  }
  const PICTURE = Object.keys(MV.LOOKS.cosmos); // 장면이 켜고 끄는 그림 층
  function updDirUI() {
    const b = $('#dirCard'), n = vis.show ? vis.show.cues.length : 0, kinds = n && new Set(vis.show.cues.map((c) => c.look)).size;
    b.classList.toggle('on', dir.on);
    b.setAttribute('aria-pressed', dir.on);
    $('#dirRow').hidden = !dir.on || !st.A;
    $('#dirInfo').textContent = n > 1 ? `장면 ${kinds}가지 · ${n - 1}번 바뀜${dir.saved ? ' · 고침' : ''}` : '한 장면으로 이어지는 곡이에요 · One look';
    $('#dirNote').hidden = !dir.on;
    for (const i of document.querySelectorAll('#layersPop [data-layer]')) if (PICTURE.includes(i.dataset.layer)) i.disabled = dir.on;
    if (st.A) panel.update(st.A, st.auto, dir.looks, !!dir.saved, MV.looksHere());
  }
  const closePanel = () => { panel.hide(); $('.tools [data-act="layers"]').focus({ preventScroll: true }); poke(); };
  const panel = new MV.DirectorPanel($('#dirPanel'), {
    time: () => player.time(),
    // 듣는 중이면 장면이 바뀌기 시작하는 곳부터, 멈춰 있으면 다 바뀐 뒤를 보여 준다
    seek: (t) => { if (!st.recorder && !st.export) player.seek(!vis.show ? t : player.playing ? vis.show.lead(t) : vis.show.settled(t + 0.001)); },
    change: editShow,
    reset: () => { dir.saved = null; showStore.set(st.key, null); refreshAnalysis(); },
    close: closePanel,
  });
  $('#dirCard').addEventListener('click', () => setDirector(!dir.on));
  $('#dirOpen').addEventListener('click', () => {
    $('#layersPop').hidden = true;
    $('.tools [data-act="layers"]').classList.remove('on');
    panel.show();
  });
  function setFix(fix) {
    st.fix = fix && Object.keys(fix).length ? fix : null;
    fixStore.set(st.key, st.fix);
    refreshAnalysis();
  }
  function updSongInfo() {
    const A = st.A;
    $('#songInfo').textContent = `${A.key.name} · ${A.hasBeat ? Math.round(A.bpm) + ' BPM' : '자유로운 박 Free time'} · ${A.sections.filter((s) => !s.cont).map((s) => (s.chorus ? '후렴' : s.label)).join(' ')}`;
    $('#listenInfo').textContent = (A.hasBeat ? `${Math.round(A.bpm)} BPM · ${A.meter}/4 · ` : '') + beatWord(A) + (st.band ? ' · 스템' : st.voice ? ' · 보컬 파일' : '');
  }
  function updListen(msg) {
    const A = st.A;
    $('#lisBpm').textContent = A.hasBeat ? A.bpm.toFixed(1) + ' BPM' : '—';
    $('#lisDots').innerHTML = '<i></i>'.repeat(A.hasBeat ? A.meter : 4);
    $('#lisDots').classList.toggle('none', !A.hasBeat);
    lisDot = -1;
    for (const [k, on, off] of [['half', false, !A.hasBeat || A.bpm < 60], ['double', false, !A.hasBeat || A.bpm > 120], ['m4', A.hasBeat && A.meter === 4, !A.hasBeat], ['m3', A.hasBeat && A.meter === 3, !A.hasBeat], ['reset', false, !st.fix && !st.voice]]) {
      const b = lisDlg.querySelector(`[data-k="${k}"]`);
      b.classList.toggle('on', on);
      b.disabled = off;
    }
    lisDlg.querySelector('[data-k="voxoff"]').hidden = !st.voice;
    const vs = !!(st.band && st.band.get('vox')); // 스템의 보컬로 이미 듣고 있으면 따로 고를 것이 없다
    lisDlg.querySelector('[data-k="vox"]').hidden = vs;
    $('#lisVoxName').textContent = vs ? '넣어 둔 스템의 보컬에서 멜로디를 듣고 있어요 · Using the vocal stem' : st.voice ? st.voice.name + ' — 음표 ' + A.notes.length + '개' : 'Suno 스템의 Vocals를 넣으면 멜로디가 훨씬 정확해집니다. 소리는 원곡 그대로예요.';
    $('#lisStatus').textContent = msg || (A.hasBeat ? beatWord(A) : '박을 찾지 못했어요. 박이 있는 곡이면 위를 눌러 알려 주세요 · No clear beat');
  }
  async function openListen() {
    if (!st.A || st.export || st.recorder) return;
    if (st.base.light) { $('#layersPop').hidden = true; if (!(await ensureFull())) return; }
    lisTaps = [];
    updListen();
    syncPlayBtn();
    lisDlg.showModal();
  }

  /* 마디 첫 박 누르기: 4번부터 맞추고, 더 누를수록 정확해진다. 곡의 뒤쪽에서 다시 누르면 거기서부터 새로 맞춘다 */
  const TAPS_MIN = 4;
  let lisTaps = [], lisDot = -1;
  function lisTap() {
    const el = $('#lisTap');
    el.classList.add('hit');
    setTimeout(() => el.classList.remove('hit'), 90);
    if (!player.playing) { player.play(); syncPlayBtn(); updListen('노래가 나오면 마디의 첫 박(하나·둘·셋·넷의 “하나”)마다 누르세요 · Tap on “one”'); return; }
    const t = Math.round(player.time() * 1000) / 1000, n = lisTaps.length;
    const gap = n > 1 ? (lisTaps[n - 1] - lisTaps[0]) / (n - 1) : 6;
    if (n && (t <= lisTaps[n - 1] + 0.12 || t - lisTaps[n - 1] > 2.5 * gap)) {
      if (Math.abs(t - lisTaps[n - 1]) <= 0.12) return; // 두 번 튄 입력
      lisTaps = [];
    }
    lisTaps.push(t);
    if (lisTaps.length < TAPS_MIN) { $('#lisStatus').textContent = `${lisTaps.length}번 — ${TAPS_MIN}번 누르면 맞춥니다 · ${TAPS_MIN - lisTaps.length} more`; return; }
    const before = ((st.fix && !st.fix.bpm && st.fix.taps) || []).filter((x) => x < lisTaps[0] - 15); // 앞쪽에서 맞춘 것은 그대로
    const fix = { taps: before.concat(lisTaps) };
    if (st.fix && st.fix.meter) fix.meter = st.fix.meter;
    setFix(fix);
    updListen(`${lisTaps.length}번 · ${st.A.bpm.toFixed(1)} BPM, ${st.A.meter}/4로 맞췄어요. 점과 노래가 맞으면 끝 · Matched`);
  }
  $('#lisTap').addEventListener('pointerdown', (e) => { e.preventDefault(); lisTap(); });
  lisDlg.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    e.preventDefault();
    if (!e.repeat) lisTap();
  });
  lisDlg.addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault(); }); // 버튼에 초점이 있어도 Space는 누르기로만
  $('#lisPlay').addEventListener('click', toggle);
  $('#listenOpen').addEventListener('click', openListen);

  const voxFile = document.createElement('input');
  voxFile.type = 'file';
  voxFile.accept = 'audio/*,.mp3,.wav,.m4a,.ogg,.opus,.flac';
  voxFile.addEventListener('change', () => { if (voxFile.files[0]) loadVoice(voxFile.files[0]); voxFile.value = ''; });
  async function loadVoice(file, nameOverride) {
    const key = st.key, say = (m) => { $('#lisStatus').textContent = m; };
    const btn = lisDlg.querySelector('[data-k="vox"]');
    btn.disabled = true;
    try {
      say('보컬 파일을 여는 중 · Decoding');
      const buf = await player.ctx.decodeAudioData(await file.arrayBuffer());
      const V = await MV.analyze(buf, (p) => say(`노래를 듣는 중 · Listening ${Math.round(p * 100)}%`), { voice: true });
      if (st.key !== key) return; // 그사이 다른 곡을 열었다
      if (!V.notes.length) { say('이 파일에서 노래를 찾지 못했어요 · No melody found'); return; }
      st.voice = { name: nameOverride || file.name, V };
      refreshAnalysis();
      const d = Math.abs(buf.duration - st.A.duration);
      updListen(d > 2 ? `길이가 원곡과 ${d.toFixed(0)}초 달라요. 같은 곡의 보컬 파일인지 확인해 주세요 · Length differs` : '보컬 파일에서 멜로디를 읽었어요. 다음에 이 곡을 열면 다시 넣어 주세요 · Melody updated');
    } catch (e) {
      console.error(e);
      say('이 파일을 읽지 못했습니다 · Could not decode this file');
    } finally { btn.disabled = false; }
  }
  lisDlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b || !st.A) return;
    const k = b.dataset.k, fix = Object.assign({}, st.fix);
    if (k === 'half' || k === 'double') { lisTaps = []; setFix(Object.assign(fix, { bpm: st.A.bpm * (k === 'half' ? 0.5 : 2) })); }
    if (k === 'm4' || k === 'm3') { lisTaps = []; setFix(Object.assign(fix, { meter: k === 'm4' ? 4 : 3 })); }
    if (k === 'vox') voxFile.click();
    if (k === 'voxoff') { st.voice = null; refreshAnalysis(); }
    if (k === 'reset') { lisTaps = []; st.voice = null; setFix(null); }
  });

  /* 지금 박을 점으로 보여 주고, 켜 두면 딸깍 소리로도 들려준다(녹화·내보내기에는 들어가지 않음) */
  let clickTo = 0;
  function tickListen(t) {
    const A = st.A;
    if (!A || !A.hasBeat) return;
    let lo = 0, hi = A.beats.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (A.beats[m] <= t + 0.01) lo = m + 1; else hi = m; }
    let d = -1;
    if (lo && t - A.beats[lo - 1] < 120 / A.bpm) { d = 0; for (let k = lo - 1; k > 0 && !A.downbeat[k] && d < A.meter; k--) d++; }
    if (d !== lisDot) { lisDot = d; $('#lisDots').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i === d)); }
    if (!player.playing || !$('#lisClick').checked) { clickTo = 0; return; }
    const ctx = player.ctx, now = ctx.currentTime - player.startAt, from = Math.max(now, clickTo > now + 1 ? 0 : clickTo), to = now + 0.15;
    for (let k = Math.max(0, lo - 1); k < A.beats.length && A.beats[k] < to; k++) {
      if (A.beats[k] < from) continue;
      const at = player.startAt + A.beats[k], o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = A.downbeat[k] ? 1760 : 1100;
      g.gain.setValueAtTime(A.downbeat[k] ? 0.35 : 0.2, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
      o.connect(g).connect(ctx.destination);
      o.start(at); o.stop(at + 0.06);
    }
    clickTo = to;
  }

  /* ---------- 조작판 ---------- */
  function showHud() {
    $('#intro').classList.add('gone');
    $('#hud').hidden = false;
    updListenTools();
    $('#songName').textContent = st.name;
    const A = st.A;
    updSongInfo();
    $('#tDur').textContent = fmt(A.duration);
    updScoreUI();
    updMotionUI();
    drawTimeline();
    poke();
  }
  function syncPlayBtn() {
    for (const b of ['#btnPlay', '#lisPlay']) $(b).classList.toggle('on', player.playing);
    if (LISTEN) keepAwake(player.playing);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = player.playing ? 'playing' : 'paused';
  }
  player.onstate = () => syncPlayBtn(); // 기기가 멈췄거나(전화 등) 받는 중
  function toggle() {
    if (!st.A) return;
    hideNext();
    player.playing ? player.pause() : player.play();
    if (!player.playing && gRec) setGestRec(false);
    syncPlayBtn();
  }
  player.onended = () => {
    syncPlayBtn();
    if (gRec) setGestRec(false);
    if (st.tap) finishTap();
    if (st.recorder) stopRecord();
    else if (!st.tap && !lisDlg.open) (nextSong() ? offerNext() : offerPoster()); // 곡이 끝나면 다음 곡(듣는 사람)이나 지문 카드를 권한다
  };
  $('#btnPlay').addEventListener('click', toggle);

  $('.tools').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'lyrics') { if (!$('#lyricsText').value && st.lines.length) $('#lyricsText').value = MV.toLRC(st.lines); dlg.showModal(); }
    if (act === 'image') $('#slotImage input').click();
    if (act === 'layers') { const p = $('#layersPop'); panel.hide(); p.hidden = !p.hidden; b.classList.toggle('on', !p.hidden); if (p.hidden && legend.wait) showLegend(); }
    if (act === 'record') (CAN_EXPORT ? startExport() : startRecord());
    if (act === 'poster') openPoster();
    if (act === 'songs') openPicker();
    if (act === 'next') playNext();
    if (act === 'share') shareSong();
    if (act === 'gesture') setGestRec(!gRec);
    if (act === 'full') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    if (act === 'new') {
      player.pause(); syncPlayBtn();
      st.fresh = true;
      for (const s of ['#slotSong', '#slotAudio']) markSlot(s, null);
      $('#progress').hidden = true;
      $('#hud').hidden = true;
      $('#intro').classList.remove('gone');
    }
  });
  /* 발매곡은 감상·지문 카드만: 단추를 흐리게 하고, 누르면 까닭을 알려 준다 */
  function updExportLock() {
    const b = $('.tools [data-act="record"]');
    b.classList.toggle('locked', !!st.released);
    b.setAttribute('aria-disabled', !!st.released);
  }
  function exportLocked() {
    if (!st.released) return false;
    toast('발매곡은 감상과 지문 카드로 즐겨 주세요. 영상은 내 파일로 만들 수 있어요 · Video export works with your own files');
    return true;
  }
  let msgTimer = 0;
  function toast(msg) {
    const t = $('#msgToast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { t.hidden = true; }, 5000);
  }
  /* ---------- 프리셋: 한 번에 고르는 화면 구성 ----------
   * 그림 층만 바꾸고, 공감각·밝은 곳 피하기·배경 흐리게(스타일)는 그대로 둔다. 고른 구성은 이 기기에 기억(rebroni-lumen-scene). */
  const SCENE_KEY = LISTEN ? 'rebroni-lumen-listen' : 'rebroni-lumen-scene'; // 듣는 사람은 만드는 도구의 구성과 따로 기억
  const PRESETS = {
    cosmos: { cosmos: true, ring: false, nebula: false, fluid: false, terrain: false, melody: true, harmony: true, rhythm: true, lyrics: true, particles: true },
    nebula: { cosmos: false, ring: false, nebula: true, fluid: false, terrain: false, melody: true, harmony: false, rhythm: true, lyrics: true, particles: true },
    fluid: { cosmos: false, ring: false, nebula: false, fluid: true, terrain: false, melody: true, harmony: false, rhythm: false, lyrics: true, particles: false },
    terrain: { cosmos: false, ring: false, nebula: false, fluid: false, terrain: true, melody: false, harmony: false, rhythm: false, lyrics: true, particles: true },
    archive: { cosmos: false, ring: true, nebula: false, fluid: false, terrain: false, melody: false, harmony: false, rhythm: false, lyrics: true, particles: false },
    score: { cosmos: false, ring: false, nebula: false, fluid: false, terrain: false, melody: false, harmony: false, rhythm: false, lyrics: true, particles: false, score: true },
  };
  /* 악보: 다른 장면 위에도 얹을 수 있어 나머지 장면의 구성에는 넣지 않는다(장면을 바꿔도 손으로 켠 악보는 남는다).
   *  scoreOpt.manual = 악보를 체크로 직접 켰는지, pick = 직접 고른 밀도(없으면 넓은 화면 구절·좁은 화면 선만) */
  const scoreOpt = { manual: false, pick: null };
  const DENS = ['lines', 'phrases', 'bars'];
  const defaultDens = () => scoreOpt.pick || (matchMedia('(max-width: 720px)').matches ? 'lines' : 'phrases');
  function matchPreset() {
    for (const [name, p] of Object.entries(PRESETS)) if (Object.keys(p).every((k) => vis.layers[k] === p[k])) return name;
    return 'custom';
  }
  function syncLayerUI() {
    for (const i of document.querySelectorAll('#layersPop [data-layer]')) i.checked = !!vis.layers[i.dataset.layer];
    const cur = dir.on ? vis.preset : matchPreset();
    if (cur !== 'custom') vis.preset = cur; // 직접 고르면 마지막 장면의 표현 조정은 그대로
    for (const b of document.querySelectorAll('#presetRow [data-preset]')) b.classList.toggle('on', !dir.on && b.dataset.preset === cur);
    $('#presetCustom').hidden = cur !== 'custom';
    updScoreUI();
    updMotionUI();
    updDirUI();
    updBandUI();
    try { localStorage.setItem(SCENE_KEY, JSON.stringify({ preset: cur, look: vis.preset, layers: vis.layers, scoreDensity: vis.scoreDensity, scoreManual: scoreOpt.manual, scorePick: scoreOpt.pick, motion: vis.motion.mode, bgLight: vis.bgLight, director: dir.on })); } catch (e) { /* 저장 공간 부족 */ }
  }
  function applyPreset(name) {
    if (!PRESETS[name]) return;
    const was = vis.layers.score;
    Object.assign(vis.layers, PRESETS[name]);
    if (name === 'score') { // 악보 장면: 구절로 열고, 음 높이 색(공감각)을 켠다
      vis.layers.syn = true;
      vis.scoreDensity = 'phrases';
    } else {
      vis.layers.score = scoreOpt.manual;
      if (vis.preset === 'score') vis.scoreDensity = defaultDens();
    }
    syncLayerUI();
    if (vis.layers.score && !was) showLegend();
  }
  // 이 곡에서 악보로 보여 줄 수 없는 것이 있으면 알려 준다
  const scoreNote = () => (!st.A ? '' : vis.score.mostly ? '음높이가 거의 없어요 · Mostly rhythm'
    : vis.scoreDensity === 'bars' && !st.A.hasBeat ? '박을 찾지 못해 마디 선은 없어요 · No beat, no bar lines' : '');
  function updScoreUI() {
    $('#densRow').hidden = !vis.layers.score;
    for (const b of document.querySelectorAll('#densRow [data-dens]')) {
      const on = b.dataset.dens === vis.scoreDensity;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    }
    const n = $('#densNote');
    n.textContent = scoreNote();
    n.hidden = !n.textContent;
    if (!vis.layers.score) hideLegend();
  }
  /* 움직임·배경 밝기: 스타일이라 장면(프리셋)을 바꿔도 그대로.
   * 박을 못 찾은 곡에서는 박·마디를 흐리게 하고 부드럽게로 그린다 — 고른 값은 남겨 두어 다음 곡에서 다시 쓴다 */
  const LIGHTS = ['soft', 'bright', 'full'];
  const pressSeg = (sel, key, now) => { for (const b of document.querySelectorAll(`${sel} [data-${key}]`)) { const on = b.dataset[key] === now; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); } };
  function updMotionUI() {
    const mo = vis.motion, none = !!st.A && !mo.can('beat');
    pressSeg('#motionRow', 'motion', mo.can(mo.mode) || !st.A ? mo.mode : 'smooth');
    for (const b of document.querySelectorAll('#motionRow [data-motion]')) b.disabled = !!st.A && !mo.can(b.dataset.motion);
    const n = $('#motionNote');
    n.textContent = none ? '박을 찾지 못했어요 · No beat' : '';
    n.hidden = !none;
    $('#motionHint').hidden = !mo.on;
    const rest = !dir.on && (vis.preset === 'score' || vis.preset === 'archive'); // 이 두 장면에서는 그 그림만
    $('#motifNote').textContent = !vis.layers.motif ? '' : rest ? '이 장면에서는 쉬어요 · Resting in this look' : st.A && !vis.motif.visits.length ? '되풀이되는 구간이 없어요 · No returning part' : '';
    $('#motifNote').hidden = !$('#motifNote').textContent;
    pressSeg('#lightRow', 'light', vis.bgLight);
    for (const b of document.querySelectorAll('#lightRow [data-light]')) b.disabled = !vis.bgs.length;
    $('#lightNote').hidden = !!vis.bgs.length;
  }
  /* 악보를 처음 켤 때 읽는 법을 4초 동안 (그림 왼쪽, 영상에는 들어가지 않음). 표현 메뉴가 그림을 덮는 좁은 화면에선 메뉴를 닫을 때 */
  const legend = { el: $('#scoreLegend'), done: false, wait: false, timer: 0 };
  function hideLegend() { legend.el.hidden = true; legend.wait = false; clearTimeout(legend.timer); }
  function showLegend() {
    if (legend.done || !st.A) return;
    if (!$('#layersPop').hidden && matchMedia('(max-width: 720px)').matches) { legend.wait = true; return; }
    legend.done = true; legend.wait = false;
    legend.el.innerHTML = vis.score.mostly ? '음높이가 거의 없어요<span class="en">Mostly rhythm</span>'
      : '높이 = 음높이 · 길이 = 숨 · 밝기 = 세기<span class="en">Height = pitch · Length = breath · Brightness = strength</span>';
    // 그림의 왼쪽 가장자리, 악보 바로 위
    const r = $('#stage').getBoundingClientRect(), sc = Math.min(r.width / vis.W, r.height / vis.H);
    const x = r.left + (r.width - vis.W * sc) / 2, y = r.top + (r.height - vis.H * sc) / 2;
    legend.el.style.left = Math.max(12, x + 14) + 'px';
    legend.el.style.maxWidth = Math.max(180, Math.min(innerWidth - 24, vis.W * sc - 28)) + 'px';
    legend.el.style.top = y + vis.score.geo(vis).top * sc + 'px';
    legend.el.hidden = false;
    clearTimeout(legend.timer);
    legend.timer = setTimeout(hideLegend, 4000);
  }
  legend.el.addEventListener('click', hideLegend);
  try {
    const saved = JSON.parse(localStorage.getItem(SCENE_KEY));
    if (saved && saved.layers) for (const k in vis.layers) if (typeof saved.layers[k] === 'boolean') vis.layers[k] = saved.layers[k];
    if (saved && saved.look === 'score') vis.preset = 'score'; // 악보 장면에서 다른 층을 더 켠 채였으면 큰 악보 그대로
    scoreOpt.manual = !!(saved && saved.scoreManual);
    if (saved && DENS.includes(saved.scorePick)) scoreOpt.pick = saved.scorePick;
    if (saved && MV.MOTIONS.includes(saved.motion)) vis.motion.mode = saved.motion;
    if (saved && LIGHTS.includes(saved.bgLight)) vis.bgLight = saved.bgLight;
    dir.on = saved ? !!saved.director : LISTEN; // 처음 듣는 사람에게는 빛의 연출가가 구간마다 장면을 바꿔 준다
    vis.scoreDensity = vis.preset === 'score' && DENS.includes(saved.scoreDensity) ? saved.scoreDensity : defaultDens();
  } catch (e) { /* 처음 */ dir.on = LISTEN; }
  if (!MV.Fluid.supported()) { // WebGL2를 못 쓰는 기기: 유체 자리에 성운
    for (const el of document.querySelectorAll('[data-fluid-note]')) el.textContent = '이 기기는 성운으로 대신 · Nebula fallback';
  }
  if (!MV.Terrain.supported()) {
    for (const el of document.querySelectorAll('[data-terrain-note]')) el.textContent = '이 기기는 성운으로 대신 · Nebula fallback';
  }
  syncLayerUI();
  $('#presetRow').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) { setDirector(false); applyPreset(b.dataset.preset); } }); // 장면 하나를 고르면 곡 전체가 그 장면
  $('#layersPop').addEventListener('change', (e) => {
    const k = e.target.dataset.layer;
    if (!k) return;
    vis.layers[k] = e.target.checked;
    if (k === 'score') scoreOpt.manual = e.target.checked;
    syncLayerUI();
    if (k === 'score' && e.target.checked) showLegend();
  });
  $('#densRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dens]');
    if (!b) return;
    vis.scoreDensity = scoreOpt.pick = b.dataset.dens;
    syncLayerUI();
  });

  $('#motionRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-motion]');
    if (!b || b.disabled) return;
    vis.motion.mode = b.dataset.motion;
    syncLayerUI();
    drawTimeline();
  });
  $('#lightRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-light]');
    if (!b) return;
    vis.bgLight = b.dataset.light;
    syncLayerUI();
  });

  // 타임라인: 구간 색 띠 + 강약 곡선 + 가사 줄 표시 (움직임이 박·마디면 강박 눈금도)
  const tl = $('#timeline'), tg = tl.getContext('2d');
  function drawTimeline() {
    const A = st.A;
    if (!A) return;
    const dpr = devicePixelRatio || 1, w = tl.clientWidth, h = tl.clientHeight;
    if (tl.width !== Math.round(w * dpr)) { tl.width = Math.round(w * dpr); tl.height = Math.round(h * dpr); }
    tg.setTransform(dpr, 0, 0, dpr, 0, 0);
    tg.clearRect(0, 0, w, h);
    const P = vis.P, X = (t) => (t / A.duration) * w;
    if (vis.show) vis.show.cues.forEach((c, i, C) => { // 연출가: 구간마다의 장면을 맨 위 색 띠로
      tg.fillStyle = MV.LOOK_INFO[c.look].ink;
      tg.fillRect(X(c.t) + 1, 1, X(i + 1 < C.length ? C[i + 1].t : A.duration) - X(c.t) - 2, 3);
    });
    for (const s of A.sections) {
      tg.fillStyle = s.chorus ? rgb(P.accent, 0.3 + 0.2 * s.level) : rgb(P.primary, 0.08 + 0.22 * s.level); // 후렴은 어디서든 같은 색
      tg.fillRect(X(s.t0) + 1, 6, X(s.t1) - X(s.t0) - 2, h - 12);
      tg.fillStyle = rgb(P.highlight, 0.7);
      tg.font = 'italic 11px "Cormorant Garamond", Georgia, serif';
      const room = X(s.t1) - X(s.t0);
      if (room > 13 && !s.cont) tg.fillText(s.chorus && room > 30 ? '후렴' : s.label, X(s.t0) + 4, 17); // 좁은 화면에서 글자가 겹치지 않게
    }
    tg.beginPath();
    const N = A.overview.length;
    for (let k = 0; k < N; k++) {
      const x = (k / N) * w, y = h - 6 - A.overview[k] * (h - 18);
      k ? tg.lineTo(x, y) : tg.moveTo(x, y);
    }
    tg.strokeStyle = rgb(P.highlight, 0.45);
    tg.lineWidth = 1;
    tg.stroke();
    if (vis.motion.on) { // 강박 눈금. 좁아서 빽빽하면 2·4·8마디마다 (구간이 시작하는 마디부터 세어 구간과 어긋나지 않게)
      const bars = A.beats.filter((_, k) => A.downbeat[k]), gap = (w / A.duration) * (bars.length > 1 ? (bars[bars.length - 1] - bars[0]) / (bars.length - 1) : 1);
      const step = [1, 2, 4, 8, 16].find((n) => n * gap >= 5) || 32;
      tg.fillStyle = rgb(P.highlight, 0.5);
      let si = 0, k = 0;
      for (const b of bars) {
        while (si + 1 < A.sections.length && A.sections[si + 1].t0 <= b + 0.05) { si++; k = 0; }
        if (k++ % step === 0) tg.fillRect(X(b) - 0.5, 6, 1, k === 1 ? 9 : 5);
      }
    }
    tg.fillStyle = rgb(P.accent, 0.9);
    for (const l of st.lines) tg.fillRect(X(l.t), h - 5, 1.5, 5);
    tg.fillStyle = rgb(P.highlight, 0.8); // 기록한 손짓
    for (const g of vis.gestures) if (g.k === 'd') { tg.beginPath(); tg.arc(X(g.t), 8, 2, 0, Math.PI * 2); tg.fill(); }
    const x = X(player.time());
    tg.fillStyle = rgb(P.highlight, 0.95);
    tg.fillRect(x - 1, 2, 2, h - 4);
  }
  let dragging = false;
  const seekAt = (e) => { const r = tl.getBoundingClientRect(); player.seek(((e.clientX - r.left) / r.width) * player.duration); };
  tl.addEventListener('pointerdown', (e) => { if (st.recorder || st.export) return; dragging = true; tl.setPointerCapture(e.pointerId); seekAt(e); });
  tl.addEventListener('pointermove', (e) => { if (dragging) seekAt(e); });
  tl.addEventListener('pointerup', () => { dragging = false; });

  // 가만히 있으면 조작판 숨기기
  let idleTimer = 0;
  function poke() {
    $('#hud').classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (player.playing && $('#layersPop').hidden && !panel.open) $('#hud').classList.add('idle'); }, 2600);
  }
  addEventListener('pointermove', poke);

  addEventListener('keydown', (e) => {
    if (dlg.open || posterDlg.open || lisDlg.open || $('#songDlg').open || e.target.matches('textarea, input, select')) return;
    if (!$('#intro').classList.contains('gone')) return; // 첫 화면에서는 단추가 Space·Enter를 받는다
    if (st.tap) {
      if (e.code === 'Space') { e.preventDefault(); tapMark(); }
      else if (e.code === 'Backspace') {
        e.preventDefault();
        const T = st.tap;
        if (T.i > 0) { T.i--; player.seek(Math.max(0, T.times[T.i] - 3)); T.times.length = T.i; applyLyrics(T.texts.slice(0, T.i).map((text, k) => ({ t: T.times[k], text })), true); updTap(); }
      } else if (e.code === 'Escape') finishTap(true);
      return;
    }
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    else if (e.code === 'Escape' && panel.open) closePanel();
    else if (e.code === 'ArrowRight') player.seek(player.time() + 5);
    else if (e.code === 'ArrowLeft') player.seek(player.time() - 5);
    else if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    else if (e.key === 'h' || e.key === 'H') $('#hud').classList.toggle('idle');
    poke();
  });
  $('#stage').addEventListener('pointerdown', () => { if (st.tap) tapMark(); });

  /* ---------- 손짓 (터치 중력) ----------
   * 누르고 있으면 빛이 손끝으로 끌려오고, 톡 치면 밀려나는 물결. [손짓 기록]을 켜고 재생하며 누르면
   * 곡 시각과 함께 저장되어 영상 만들기에서 그대로 재생된다(기록은 이 탭에서만, 새 곡을 열면 지워짐). */
  const liveEv = []; // 기록하지 않는 손짓 (화면 시계 기준, 미리 보기만)
  let gDown = false, gRec = false, lastMove = 0;
  function stageUV(e) {
    const r = $('#stage').getBoundingClientRect(), sc = Math.min(r.width / vis.W, r.height / vis.H);
    const w = vis.W * sc, h = vis.H * sc;
    return [Math.min(1, Math.max(0, (e.clientX - r.left - (r.width - w) / 2) / w)), Math.min(1, Math.max(0, (e.clientY - r.top - (r.height - h) / 2) / h))];
  }
  function pushGesture(k, e) {
    const [u, v] = stageUV(e);
    if (gRec && player.playing) vis.gestures.push({ t: player.time(), u, v, k });
    else { liveEv.push({ t: performance.now() / 1000, u, v, k }); if (liveEv.length > 60) liveEv.splice(0, liveEv.length - 60); }
    updGest();
  }
  function closeStroke() { // 기록 중 손을 뗀 기록이 없으면 지금 시각에 뗀 것으로
    const g = vis.gestures, last = g[g.length - 1];
    if (last && last.k !== 'u') g.push({ t: Math.max(last.t, player.time()), u: last.u, v: last.v, k: 'u' });
  }
  function setGestRec(on) {
    if (on === gRec) return;
    if (on) {
      if (!st.A) return;
      const t0 = player.time();
      vis.gestures = vis.gestures.filter((g) => g.t < t0); // 여기서부터 다시 기록
      closeStroke();
      gRec = true;
      if (!player.playing) { player.play(); syncPlayBtn(); }
    } else { closeStroke(); gRec = false; }
    updGest();
  }
  function updGest() {
    const n = vis.gestures.filter((g) => g.k === 'd').length;
    $('#gestBadge').hidden = !gRec;
    $('#gestN').textContent = n;
    document.querySelector('.tools [data-act="gesture"]').classList.toggle('on', gRec);
    const c = $('#gestClear');
    c.disabled = !n;
    c.textContent = `손짓 지우기 · Clear (${n})`;
  }
  $('#stage').addEventListener('pointerdown', (e) => {
    if (st.tap || st.export) return;
    gDown = true;
    try { $('#stage').setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pushGesture('d', e);
  });
  $('#stage').addEventListener('pointermove', (e) => {
    if (!gDown) return;
    const now = performance.now();
    if (now - lastMove < 33) return; // 초당 30번까지만 기록
    lastMove = now;
    pushGesture('m', e);
  });
  for (const ev of ['pointerup', 'pointercancel']) $('#stage').addEventListener(ev, (e) => { if (!gDown) return; gDown = false; pushGesture('u', e); });
  $('#gestClear').addEventListener('click', () => { vis.gestures = []; updGest(); });
  $('#gestStop').addEventListener('click', () => setGestRec(false));



  // 끌어다 놓기
  let dragDepth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); if (LISTEN) return; dragDepth++; $('#dropHint').hidden = false; });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#dropHint').hidden = true; if (!LISTEN) dropped(e.dataTransfer).then(routeFiles); });
  // 폴더째 놓아도 그 안의 파일을 꺼낸다 (한 겹 안쪽 폴더까지)
  async function dropped(dt) {
    const flat = [...dt.files], ents = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!ents.some((x) => x.isDirectory)) return flat;
    const out = [];
    const walk = async (x, deep) => {
      if (x.isFile) return void out.push(await new Promise((ok, no) => x.file(ok, no)));
      if (deep > 2) return;
      const rd = x.createReader();
      for (let got = await new Promise((ok, no) => rd.readEntries(ok, no)); got.length; got = await new Promise((ok, no) => rd.readEntries(ok, no))) for (const y of got) await walk(y, deep + 1);
    };
    for (const x of ents) await walk(x, 0).catch((e) => console.warn('[lumen] 폴더', e));
    return out;
  }

  /* ---------- 녹화 (캔버스 + 소리 → 영상 파일) ---------- */
  function pickMime() {
    const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  function startRecord() {
    if (!st.A || st.recorder || st.tap || exportLocked()) return;
    const mime = pickMime();
    if (!mime) { alert('이 브라우저는 영상 녹화를 지원하지 않습니다 (Chrome·Edge 권장).'); return; }
    player.pause();
    const [fw, fh] = FORMATS[resolvedFormat()];
    vis.setFixedSize({ w: fw, h: fh });
    vis.reset();
    const stream = new MediaStream([...$('#stage').captureStream(30).getVideoTracks(), ...player.recDest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6, audioBitsPerSecond: 256e3 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      const raw = new Blob(chunks, { type: mime.split(';')[0] });
      download(await finalizeVideo(raw), `${st.name}-lumen.${ext}`);
    };
    st.recorder = rec;
    $('#recBadge').hidden = false;
    $('#hud').hidden = true;
    rec.start(1000);
    player.seek(0);
    player.play();
    syncPlayBtn();
  }
  function stopRecord() {
    const rec = st.recorder;
    if (!rec) return;
    st.recorder = null;
    player.pause();
    rec.stop();
    $('#recBadge').hidden = true;
    $('#hud').hidden = false;
    vis.setFixedSize(null);
    syncPlayBtn();
  }
  $('#recStop').addEventListener('click', stopRecord);

  // MediaRecorder 결과는 헤더에 영상 길이가 0으로 기록되어 일부 편집·업로드 앱이 앞부분만 읽습니다.
  // 재인코딩 없이 일반 MP4(faststart)/WebM으로 다시 포장해 길이 정보를 채웁니다 (실패하면 원본 그대로).
  async function finalizeVideo(raw) {
    const badge = $('#recBadge'), label = badge.querySelector('span');
    const prev = label ? label.textContent : '';
    badge.hidden = false;
    if (label) label.textContent = '영상 정리 중… Finalizing';
    try {
      const mb = await import('../visualizer/vendor/mediabunny.min.mjs');
      const isMp4 = raw.type.includes('mp4');
      const input = new mb.Input({ source: new mb.BlobSource(raw), formats: mb.ALL_FORMATS });
      const output = new mb.Output({
        format: isMp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(),
        target: new mb.BufferTarget(),
      });
      const conv = await mb.Conversion.init({ input, output, showWarnings: false });
      if (!conv.isValid) throw new Error('conversion invalid');
      await conv.execute();
      return new Blob([output.target.buffer], { type: raw.type });
    } catch (e) {
      console.warn('재포장 실패, 원본 녹화 파일을 저장합니다', e);
      return raw;
    } finally {
      if (label) label.textContent = prev;
      badge.hidden = true;
    }
  }

  /* ---------- 영상 만들기 (오프라인 렌더링) ----------
   * 실시간 녹화 대신 프레임을 한 장씩 그려 WebCodecs로 인코딩한다 (Lofi와 같은 방식).
   * 기기 성능과 상관없이 끊김 없는 30fps, 화면이 꺼지거나 탭을 바꿔도 결과가 같다.
   * 내보내기용 시각화를 따로 만들어 처음부터 1/30초씩 진행 — 효과는 씨앗 고정 난수라 미리 보기와 같은 모습.
   * 배경 영상은 원본 파일을 Mediabunny로 순서대로 디코딩해 프레임을 넣는다. */
  const MB_URL = '../visualizer/vendor/mediabunny.min.mjs';
  const EXPORT_FPS = 30, ASR = 48000;
  const yieldNow = (() => {
    const ch = new MessageChannel(), q = [];
    ch.port1.onmessage = () => { const r = q.shift(); r && r(); };
    return () => new Promise((r) => { q.push(r); ch.port2.postMessage(0); });
  })();

  // 배경 영상 하나를 처음부터 순서대로 읽는 기구 (시각이 거꾸로 가면 처음부터 다시 — 반복 재생)
  async function openVideoReader(mb, b, maxW) {
    try {
      const blob = b.file || (await (await fetch(b.url)).blob());
      const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
      const vt = await input.getPrimaryVideoTrack();
      if (!vt || !(await vt.canDecode())) throw new Error('decode');
      const vdur = Math.max(0.1, await vt.computeDuration());
      const sc = Math.min(1, maxW / b.w), w = Math.round(b.w * sc), h = Math.round(b.h * sc);
      const sink = new mb.CanvasSink(vt, { width: w, height: h, fit: 'fill', poolSize: 4 });
      let it = sink.canvases(), cur = null, nxt = await it.next(), last = -1;
      return {
        async at(local) {
          const tb = local % vdur;
          if (tb < last) { while (!nxt.done) nxt = await it.next(); it = sink.canvases(); cur = null; nxt = await it.next(); }
          last = tb;
          while (!nxt.done && nxt.value.timestamp <= tb + 1e-3) { cur = nxt.value; nxt = await it.next(); }
          if (!cur && !nxt.done) cur = nxt.value;
          return cur ? cur.canvas : null;
        },
        async close() { try { await it.return?.(); } catch (e) { /* ignore */ } },
      };
    } catch (e) {
      // 이 브라우저가 디코딩하지 못하는 영상: 지금 보이는 장면을 정지 배경으로
      console.warn('[lumen] 배경 영상 디코딩 불가 — 정지 장면 사용', e);
      const c = document.createElement('canvas');
      c.width = b.w; c.height = b.h;
      try { c.getContext('2d').drawImage(b.el, 0, 0); } catch (err) { /* ignore */ }
      st.exportNote = '디코딩할 수 없는 배경 영상은 정지 장면으로 넣었어요 (MP4·H.264 권장).';
      return { at: async () => c, close: async () => {} };
    }
  }

  async function toAudio48k(buf) {
    if (buf.sampleRate === ASR && buf.numberOfChannels === 2) return buf;
    const oac = new OfflineAudioContext(2, Math.ceil(buf.duration * ASR), ASR);
    const s = oac.createBufferSource();
    s.buffer = buf; s.connect(oac.destination); s.start();
    return oac.startRendering();
  }

  async function startExport() {
    if (!st.A || st.export || st.tap || exportLocked()) return;
    const f = resolvedFormat(), [W, H] = FORMATS[f];
    const base = `${st.name}-lumen-${f.replace(':', 'x')}`;
    // PC Chrome·Edge: 저장 위치를 먼저 고르면 디스크에 바로 써서 메모리를 거의 쓰지 않는다 (클릭 직후에 열어야 허용됨)
    let fileHandle = null;
    if (typeof window.showSaveFilePicker === 'function') {
      try { fileHandle = await window.showSaveFilePicker({ suggestedName: base.replace(/[\\/:*?"<>|]/g, '_') + '.mp4', types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { return; } // 취소
    }
    player.pause(); syncPlayBtn();
    const job = (st.export = { cancelled: false, failed: false });
    st.exportNote = '';
    const box = $('#exportBox'), bar = box.querySelector('.bar i'), txt = box.querySelector('.txt'), eta = box.querySelector('.eta');
    const pv = box.querySelector('canvas'), pg = pv.getContext('2d');
    pv.width = W > H ? 320 : Math.round((320 * W) / H); pv.height = W > H ? Math.round((320 * H) / W) : 320;
    box.hidden = false; box.classList.remove('done');
    $('#hud').hidden = true;
    txt.textContent = '준비 중 · Preparing'; eta.textContent = ''; bar.style.width = '0%';
    let wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) { /* ignore */ }

    let output = null, readers = new Map(), expVis = null;
    try {
      const mb = await import(MB_URL);
      const A = st.A, fps = EXPORT_FPS, dur = A.duration;
      const vb = Math.round((W * H >= 1920 * 1080 ? 10e6 : 8e6) * (LITE ? 0.8 : 1));
      const vCodec = (await mb.canEncodeVideo('avc', { width: W, height: H, bitrate: vb })) ? 'avc'
        : (await mb.canEncodeVideo('vp9', { width: W, height: H, bitrate: vb })) ? 'vp9' : null;
      const aCodec = (await mb.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: ASR, bitrate: 256e3 })) ? 'aac'
        : (await mb.canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: ASR, bitrate: 192e3 })) ? 'opus' : null;
      if (!vCodec || !aCodec) throw new Error('이 브라우저는 영상 인코딩을 지원하지 않습니다 (Chrome·Edge 권장).');

      // 내보내기용 시각화 (화면의 미리 보기와 같은 설정·배경·가사)
      const cv = document.createElement('canvas');
      const ov = (expVis = new MV.Visualizer(cv, { offline: true }));
      ov.setFixedSize({ w: W, h: H });
      ov.setScene(vis.getScene());
      ov.setAnalysis(A);
      ov.setBackgrounds(vis.bgs);
      if (!vis.bgs.length) ov.setPalette(vis.P);
      ov.setLyrics(MV.buildLyrics(st.lines, A));
      ov.gestures = vis.gestures.slice(); // 기록한 손짓도 그대로

      let target, writable = null;
      if (fileHandle) {
        const fileStream = await fileHandle.createWritable();
        // 취소·실패하면 만들다 만 파일을 확정하지 않고 버린다
        writable = new WritableStream({
          write: (chunk) => fileStream.write(chunk),
          close: () => (job.cancelled || job.failed ? fileStream.abort() : fileStream.close()),
          abort: (r) => fileStream.abort(r),
        });
        target = new mb.StreamTarget(writable, { chunked: true, chunkSize: 16 * 1024 * 1024 });
      } else target = new mb.BufferTarget();
      output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: fileHandle ? false : 'in-memory' }), target });
      const vSource = new mb.CanvasSource(cv, { codec: vCodec, bitrate: vb, keyFrameInterval: 2 });
      const aSource = new mb.AudioBufferSource({ codec: aCodec, bitrate: aCodec === 'aac' ? 256e3 : 192e3 });
      output.addVideoTrack(vSource, { frameRate: fps });
      output.addAudioTrack(aSource);
      await output.start();

      txt.textContent = '소리 준비 중 · Audio';
      const ab = await toAudio48k(player.buffer);
      const L = ab.getChannelData(0), R = ab.getChannelData(1);
      let audioPos = 0;
      const pushAudio = async (until) => { // 영상보다 조금 앞서 소리를 넣어 둔다 (5초 단위)
        const end = Math.min(L.length, Math.ceil(until * ASR));
        while (audioPos < end) {
          const n = Math.min(ASR * 5, end - audioPos);
          const chunk = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: ASR });
          chunk.copyToChannel(L.subarray(audioPos, audioPos + n), 0);
          chunk.copyToChannel(R.subarray(audioPos, audioPos + n), 1);
          await aSource.add(chunk);
          audioPos += n;
        }
      };

      const total = Math.ceil(dur * fps), started = performance.now();
      let lastUi = 0;
      for (let fr = 0; fr < total && !job.cancelled; fr++) {
        const t = fr / fps;
        if (fr % (fps * 5) === 0) await pushAudio(t + 6);
        // 이번 프레임에 보일 배경 영상의 프레임 준비
        for (const v of ov.bgVideosAt(t)) {
          const b = ov.bgs[v.i];
          let r = readers.get(v.i);
          if (!r) { r = await openVideoReader(mb, b, Math.max(W, H)); readers.set(v.i, r); }
          b.frame = (await r.at(v.local)) || b.frame;
        }
        ov.frame(t, 1 / fps);
        await vSource.add(t, 1 / fps);
        const now = performance.now();
        if (now - lastUi > 400) {
          lastUi = now;
          const el = (now - started) / 1000, speed = t / Math.max(0.001, el);
          bar.style.width = ((fr / total) * 100).toFixed(1) + '%';
          txt.textContent = `영상 만드는 중 · Rendering ${((fr / total) * 100).toFixed(0)}% · ${fmt(t)} / ${fmt(dur)}`;
          eta.textContent = `속도 ×${speed.toFixed(1)} · 남은 시간 약 ${fmt((dur - t) / Math.max(0.05, speed))}`;
          pg.drawImage(cv, 0, 0, pv.width, pv.height);
          await yieldNow();
        }
      }
      for (const r of readers.values()) await r.close();
      if (expVis) expVis.dispose(); // 유체 WebGL 컨텍스트 정리
      readers.clear();
      if (job.cancelled) {
        await output.cancel();
        txt.textContent = '취소했어요 · Cancelled';
      } else {
        await pushAudio(dur + 1);
        txt.textContent = '마무리 중 · Finalizing';
        await output.finalize();
        const took = (performance.now() - started) / 1000;
        if (fileHandle) txt.textContent = `완료! "${fileHandle.name}"로 저장했어요 · Saved`;
        else {
          const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
          download(blob, base + '.mp4');
          txt.textContent = `완료! 내려받기를 시작했어요 · ${(blob.size / 1048576).toFixed(0)} MB`;
        }
        eta.textContent = `${W}×${H} ${fps}fps · ${vCodec === 'avc' ? 'H.264' : 'VP9'} · 걸린 시간 ${fmt(took)}` + (st.exportNote ? ' · ⚠ ' + st.exportNote : '');
        bar.style.width = '100%';
        pg.drawImage(cv, 0, 0, pv.width, pv.height);
      }
    } catch (e) {
      console.error(e);
      job.failed = true;
      try { await output?.cancel(); } catch (err) { /* ignore */ }
      txt.textContent = '영상을 만들지 못했어요 · ' + (e.message || e);
    } finally {
      for (const r of readers.values()) await r.close();
      try { await wakeLock?.release(); } catch (e) { /* ignore */ }
      st.export = null;
      box.classList.add('done');
    }
  }
  $('#exportBox').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.x === 'cancel' && st.export) st.export.cancelled = true;
    if (b.dataset.x === 'close') { $('#exportBox').hidden = true; $('#hud').hidden = false; poke(); }
  });

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- 사운드 지문 카드 (포스터 PNG) ----------
   * 나이테 또는 '소수가 열린 순간의 음색'으로 물든 소수 우주 + 곡 제목 + 가사 한 줄 + 날짜.
   * 9:16(스토리)·1:1(피드) 두 장. 서버로 보내지 않고 이 기기에서 그려 내려받거나 공유한다. */
  const POSTER = { '9:16': [1080, 1920], '1:1': [1080, 1080] };
  const FONT_T = '"Gowun Batang","Noto Serif KR","Batang",serif';
  const FONT_L = '"Cormorant Garamond",Georgia,serif';
  const posterDlg = $('#posterDlg');

  // 가사 한 줄 자동: 절정 구간에서 처음 시작하는 줄 → 없으면 가장 자주 나오는 줄(후렴) → 첫 줄
  function pickLyric() {
    const L = st.lines, A = st.A;
    if (!L.length || !A) return '';
    const top = A.sections.find((s) => s.climax);
    if (top) { const l = L.find((x) => x.t >= top.t0 - 0.5 && x.t < top.t1); if (l) return l.text; }
    const cnt = new Map();
    for (const l of L) cnt.set(l.text, (cnt.get(l.text) || 0) + 1);
    const rep = [...cnt].sort((a, b) => b[1] - a[1])[0];
    return rep && rep[1] > 1 ? rep[0] : L[0].text;
  }
  function fitFont(g, text, weight, size, family, maxW) {
    let fs = size;
    do { g.font = `${weight} ${fs}px ${family}`; if (g.measureText(text).width <= maxW) break; fs -= 2; } while (fs > 14);
    return fs;
  }
  function wrapText(g, text, maxW, maxLines) {
    const words = text.split(/\s+/), out = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (line && g.measureText(test).width > maxW) { out.push(line); line = w; } else line = test;
    }
    if (line) out.push(line);
    if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] += '…'; }
    return out;
  }
  function spaced(g, text, x, y, sp) { // 자간 넓힌 영문 (가운데 맞춤)
    const w = [...text].reduce((s, ch) => s + g.measureText(ch).width + sp, -sp);
    let cx = x - w / 2;
    g.textAlign = 'left';
    for (const ch of text) { g.fillText(ch, cx, y); cx += g.measureText(ch).width + sp; }
    g.textAlign = 'center';
  }

  function renderPoster(fmtKey, kind, title, lyric) {
    const [W, H] = POSTER[fmtKey], tall = H > W, A = st.A, P = vis.P;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    // 배경: 첫 배경 그림을 흐리고 어둡게, 없으면 팔레트 그라데이션
    g.fillStyle = rgb(P.shadow);
    g.fillRect(0, 0, W, H);
    const b = vis.bgs[0];
    if (b) {
      const src = b.kind === 'image' ? b.blur : b.el;
      const sc = Math.max(W / b.w, H / b.h) * 1.08, dw = b.w * sc, dh = b.h * sc;
      g.save();
      if (b.kind !== 'image') g.filter = 'blur(18px)';
      g.globalAlpha = 0.55;
      g.drawImage(src, (W - dw) / 2, (H - dh) * (dh > H * 1.02 ? 0.2 : 0.5), dw, dh);
      g.restore();
    }
    const cy = tall ? H * 0.385 : H * 0.4, R = tall ? W * 0.41 : W * 0.31;
    const v = g.createRadialGradient(W / 2, cy, R * 0.2, W / 2, cy, Math.max(W, H) * 0.8);
    v.addColorStop(0, rgb(MV.color.mixRGB(P.shadow, P.primary, 0.12), 0.35));
    v.addColorStop(1, rgb(P.shadow, 0.92));
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
    // 가운데 그림
    if (kind === 'cosmos') vis.cosmos.poster(g, W / 2, cy, R, P, A);
    else vis.ring.drawFull(g, W / 2, cy, R, P);
    // 글자
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const u = W / 1080;
    g.fillStyle = rgb(P.highlight, 0.6);
    g.font = `italic 500 ${26 * u}px ${FONT_L}`;
    spaced(g, kind === 'cosmos' ? 'PRIME COSMOS · SOUND FINGERPRINT' : 'SOUND RING · SOUND FINGERPRINT', W / 2, tall ? 120 * u : 56 * u, 5 * u);
    let y = tall ? H * 0.71 : H * 0.79;
    const tfs = fitFont(g, title, 700, (tall ? 66 : 52) * u, FONT_T, W * 0.84);
    g.fillStyle = rgb(toWhiteRGB(P.highlight, 0.4), 0.98);
    g.fillText(title, W / 2, y);
    y += tfs * 0.6;
    if (lyric) {
      const lfs = (tall ? 40 : 30) * u;
      g.font = `700 ${lfs}px ${FONT_T}`;
      g.fillStyle = rgb(toWhiteRGB(P.accent, 0.35), 0.92);
      for (const ln of wrapText(g, `“${lyric}”`, W * 0.8, tall ? 2 : 1)) { y += lfs * 1.45; g.fillText(ln, W / 2, y); }
    }
    const d = new Date(), date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    g.fillStyle = rgb(P.highlight, 0.7);
    g.font = `italic 500 ${(tall ? 30 : 24) * u}px ${FONT_L}`;
    y += (tall ? 90 : 52) * u;
    g.fillText(`${A.key.name} · ${Math.round(A.bpm)} BPM · ${fmt(A.duration)} · ${date}`, W / 2, y);
    g.fillStyle = rgb(P.highlight, 0.5);
    g.font = `500 ${(tall ? 24 : 20) * u}px ${FONT_L}`;
    spaced(g, 'REBRONI MUSIC · LUMEN SCORE · MUSIC.REBRONI.COM', W / 2, H - (tall ? 70 : 34) * u, 3 * u);
    return cv;
  }
  if (DEV) Object.assign(window.__lumen, { renderPoster: (...a) => renderPoster(...a), picker, loadReleased: (s, auto) => loadReleased(s, auto) });
  const toWhiteRGB = (c, t) => [Math.round(c[0] + (255 - c[0]) * t), Math.round(c[1] + (255 - c[1]) * t), Math.round(c[2] + (255 - c[2]) * t)];

  const posterKind = () => posterDlg.querySelector('input[name=pk]:checked').value;
  let pvTimer = 0;
  function refreshPosterPreview() {
    clearTimeout(pvTimer);
    pvTimer = setTimeout(() => {
      for (const [id, f] of [['#pv916', '9:16'], ['#pv11', '1:1']]) {
        const big = renderPoster(f, posterKind(), $('#pTitle').value.trim() || st.name, $('#pLyric').value.trim());
        const c = $(id), r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
        c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
        c.getContext('2d').drawImage(big, 0, 0, c.width, c.height);
      }
    }, 120);
  }
  function openPoster() {
    if (!st.A) return;
    $('#posterToast').hidden = true;
    $('#pTitle').value = st.name;
    $('#pLyric').value = pickLyric();
    loadFontFor($('#pTitle').value + $('#pLyric').value);
    posterDlg.showModal();
    refreshPosterPreview();
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(refreshPosterPreview);
  }
  const posterBlob = (f) => new Promise((res) => renderPoster(f, posterKind(), $('#pTitle').value.trim() || st.name, $('#pLyric').value.trim()).toBlob(res, 'image/png'));
  const posterName = (f) => `${($('#pTitle').value.trim() || st.name)}-fingerprint-${f.replace(':', 'x')}.png`.replace(/[\\/:*?"<>|]/g, '_');
  posterDlg.addEventListener('input', refreshPosterPreview);
  posterDlg.addEventListener('change', refreshPosterPreview);
  posterDlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    if (b.dataset.p === '916' || b.dataset.p === '11') {
      const f = b.dataset.p === '916' ? '9:16' : '1:1';
      download(await posterBlob(f), posterName(f));
    }
    if (b.dataset.p === 'share') {
      const files = [];
      for (const f of ['9:16', '1:1']) files.push(new File([await posterBlob(f)], posterName(f), { type: 'image/png' }));
      try { await navigator.share({ files, title: $('#pTitle').value.trim() || st.name }); } catch (err) { /* 취소 */ }
    }
  });
  // 휴대폰처럼 파일 공유가 되는 곳에서만 [공유] 버튼
  try {
    if (navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })) posterDlg.querySelector('[data-p=share]').hidden = false;
  } catch (e) { /* ignore */ }
  $('#posterToast button').addEventListener('click', openPoster);
  let toastTimer = 0;
  function offerPoster() {
    const t = $('#posterToast');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 9000);
  }

  /* ---------- 듣는 사람에게 ----------
   * ?song=앨범-번호로 들어오면 곡을 찾아 카드(커버·제목)를 보이며 빛 파일을 받고, 곧바로 튼다.
   * 브라우저가 저절로 트는 것을 막으면 카드의 [빛으로 듣기]를 한 번 누르면 된다. 곡이 끝나면 같은 앨범의 다음 곡으로 */
  const card = $('#lcard');
  function fillCard(song, msg) {
    card.hidden = false;
    const img = card.querySelector('img');
    img.hidden = !song || !song.cover;
    if (song && song.cover && img.src !== song.cover) img.src = song.cover;
    card.querySelector('[data-c="album"]').textContent = song ? song.album : '';
    card.querySelector('[data-c="title"]').textContent = song ? song.title : '';
    card.querySelector('.lmsg').textContent = msg || '';
    $('#lplay').hidden = true;
    $('#lpick').hidden = !!song;
  }
  async function startPlay() {
    const key = st.key, ok = await player.play();
    if (st.key !== key) return; // 그사이 다른 곡을 열었다
    syncPlayBtn();
    if (ok) { showHud(); return; }
    // 저절로 틀지 못했다: 카드에 [빛으로 듣기]
    $('#intro').classList.remove('gone');
    $('#hud').hidden = true;
    $('#progress').hidden = true;
    fillCard(st.released, '');
    $('#lplay').hidden = false;
    $('#lplay').focus({ preventScroll: true });
  }
  $('#lplay').addEventListener('click', () => { $('#lplay').hidden = true; startPlay(); });
  $('#lpick').addEventListener('click', openPicker);
  const nextSong = () => (LISTEN && st.released ? picker.after(st.released.id) : null);
  function playNext() { const n = nextSong(); if (n) { hideNext(); loadReleased(n, true); } }
  // 다음 곡 알림: 8초 뒤 저절로 넘어간다. 다시 듣기·지문 카드·✕를 누르면 머문다
  const nx = { el: $('#nextToast'), timer: 0, left: 0 };
  function offerNext() {
    const n = nextSong();
    nx.el.querySelector('b').textContent = n.title;
    nx.el.hidden = false;
    nx.left = 8;
    const tick = () => {
      nx.el.querySelector('[data-n="go"] i').textContent = nx.left;
      if (nx.left-- <= 0) playNext(); else nx.timer = setTimeout(tick, 1000);
    };
    clearTimeout(nx.timer);
    tick();
  }
  function hideNext() { clearTimeout(nx.timer); nx.el.hidden = true; }
  nx.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    hideNext();
    if (b.dataset.n === 'go') playNext();
    if (b.dataset.n === 'poster') openPoster();
  });
  async function shareSong() {
    const s = st.released;
    if (!s) return;
    const url = `${location.origin}${location.pathname}?song=${s.id}`, title = `${s.title} · 빛의 악보 Lumen Score`;
    if (navigator.share) {
      try { await navigator.share({ title, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('주소를 복사했어요 · Link copied'); } catch (e) { toast('이 주소로 나눠 주세요 · Share this link: ' + url); }
  }
  function updListenTools() {
    const b = document.querySelector('.tools [data-act="next"]');
    if (b) b.disabled = !nextSong();
  }
  // 잠금 화면·이어폰 단추 (안드로이드 등). 받으면서 듣는 발매곡에서 잘 보인다
  function setMedia(song) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = song && window.MediaMetadata
        ? new MediaMetadata({ title: song.title, artist: song.artist || 'SHINCHEOLHO-rebroni', album: song.album, artwork: song.cover ? [{ src: song.cover, sizes: '512x512' }] : [] })
        : null;
    } catch (e) { /* 지원 안 함 */ }
  }
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { /* 지원 안 함 */ } };
    h('play', () => { if (st.A && !player.playing) toggle(); });
    h('pause', () => { if (player.playing) toggle(); });
    h('seekto', (d) => { if (st.A && d.seekTime != null) player.seek(d.seekTime); });
    h('previoustrack', () => { if (st.A) player.seek(0); });
    h('nexttrack', LISTEN ? () => playNext() : null);
  }
  // 보는 동안 화면이 꺼지지 않게 (듣는 사람 모드에서 재생 중일 때만)
  let wake = null, wakeWant = false;
  async function keepAwake(on) {
    wakeWant = on;
    if (!navigator.wakeLock) return;
    if (on && !wake && document.visibilityState === 'visible') {
      try { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); if (!wakeWant) keepAwake(false); } catch (e) { /* 거절 */ }
    } else if (!on && wake) { wake.release().catch(() => {}); wake = null; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && wakeWant) keepAwake(true); });

  /* ---------- 그리기 반복 ---------- */
  let lastFrame = performance.now(), tlTick = 0, frameErrs = 0;
  const mainCtx = vis.ctx;
  function loop(now) {
    // 한 프레임에서 예외가 나도 반복은 멈추지 않게 먼저 다음 프레임을 예약한다(멈추면 화면이 검게 굳는다)
    requestAnimationFrame(loop);
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    const t = player.time();
    vis.playing = player.playing;
    vis.liveTouches = MV.gestureAt(liveEv, now / 1000);
    if (!st.export) { // 영상을 만드는 동안은 미리 보기를 멈춰 속도를 낸다
      try { vis.frame(t, dt); }
      catch (e) {
        if (frameErrs++ < 3) console.error('[lumen] frame', e);
        // 빛 층을 따로 그리던 중이었으면 화면 캔버스로 되돌린다
        vis.ctx = mainCtx;
        mainCtx.globalCompositeOperation = 'source-over';
        mainCtx.globalAlpha = 1;
        vis.resize();
      }
    }
    if (lisDlg.open) tickListen(t);
    if (st.A && (tlTick++ & 3) === 0) {
      bufTick(now);
      drawTimeline();
      panel.tick(t);
      tickBand(t);
      $('#tNow').textContent = fmt(t);
      if (st.recorder) $('#recTime').textContent = fmt(t);
    }
  }
  requestAnimationFrame(loop);
  // 받으면서 듣다가 소리가 멎으면(연결이 느림) 0.6초 뒤 위에 '받는 중'
  let stallAt = 0;
  function bufTick(now) {
    const on = player.stalled;
    stallAt = on ? stallAt || now : 0;
    $('#bufStat').hidden = !(on && now - stallAt > 600);
  }
  addEventListener('resize', drawTimeline);
  // 사진 고르는 창 등에서 돌아오면 크기를 다시 맞춘다 (가려진 사이 크기 변화를 놓쳤을 수 있음)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { vis.resize(); drawTimeline(); } });

  if (LISTEN) (async () => {
    fillCard(null, '곡을 찾는 중 · Finding the song');
    $('#lpick').hidden = true;
    $('#introBack').href = '../music/'; // [앨범으로] — 곡을 찾으면 그 곡 자리로
    let song = null;
    try { song = await picker.find(SONG_ID[0]); } catch (e) { console.error('[lumen] 곡 찾기', e); }
    if (!song) { fillCard(null, '이 곡을 찾지 못했어요. 앨범에서 골라 주세요 · Song not found'); return; }
    fillCard(song, '');
    loadReleased(song, true);
  })();

  /* 개발 확인용 (localhost에서만): ?audio=…&bg=…&lrc=… (같은 서버의 파일) */
  const q = DEV ? new URLSearchParams(location.search) : new URLSearchParams();
  (async () => {
    if (q.get('bg')) loadBackgrounds(q.get('bg').split(','));
    if (q.get('lrc')) st.pending = await (await fetch(q.get('lrc'))).text();
    if (q.get('audio')) {
      const u = q.get('audio');
      const blob = await (await fetch(u)).blob();
      loadAudio(blob, decodeURIComponent(u.split('/').pop()));
    }
  })();
})();
