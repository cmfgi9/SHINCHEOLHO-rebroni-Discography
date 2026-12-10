/* Lumen Score — 화면·재생·파일·녹화 */
(function () {
  'use strict';
  const MV = window.MV;
  const $ = (s) => document.querySelector(s);
  const fmt = (t) => { t = Math.max(0, t || 0); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; };
  const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /* ---------- 재생 ---------- */
  class Player {
    constructor() {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.connect(this.ctx.destination);
      this.recDest = this.ctx.createMediaStreamDestination();
      this.gain.connect(this.recDest);
      this.buffer = null; this.src = null; this.offset = 0; this.playing = false; this.onended = null;
    }
    get duration() { return this.buffer ? this.buffer.duration : 0; }
    load(buf) { this.pause(); this.buffer = buf; this.offset = 0; }
    play() {
      if (!this.buffer || this.playing) return;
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
    }
    pause() {
      if (!this.playing) return;
      this.offset = this.time(true);
      const s = this.src;
      this.src = null; this.playing = false;
      try { s.stop(); } catch (e) { /* 이미 멈춤 */ }
    }
    seek(t) {
      const was = this.playing;
      this.pause();
      this.offset = Math.max(0, Math.min(this.duration, t));
      if (was) this.play();
    }
    time(raw) {
      if (!this.playing) return this.offset;
      let t = this.ctx.currentTime - this.startAt;
      if (!raw) t -= this.ctx.outputLatency || this.ctx.baseLatency || 0;
      return Math.max(0, Math.min(this.duration, t));
    }
  }

  const player = new Player();
  const vis = new MV.Visualizer($('#stage'));
  const st = { A: null, name: '', key: '', lines: [], timed: false, pending: null, recorder: null, tap: null };
  const DEV = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (DEV) window.__lumen = { player, vis, st }; // 개발 확인용 (localhost에서만)

  /* 곡별 가사 저장 (이 기기에만) — 키: 파일 이름|길이(초), 최대 200곡 */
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
  const isAudio = (f) => /^audio\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/i.test(f.name);
  const isImage = (f) => /^image\//.test(f.type);
  const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v)$/i.test(f.name);
  const isText = (f) => /\.(lrc|txt)$/i.test(f.name) || f.type === 'text/plain';

  function routeFiles(files) {
    const list = [...files];
    const bgs = list.filter((f) => isImage(f) || isVideo(f)), txt = list.find(isText), aud = list.find((f) => isAudio(f) && !isVideo(f));
    if (bgs.length) loadBackgrounds(bgs);
    if (txt) txt.text().then((t) => setLyricsText(t, true));
    if (aud) loadAudio(aud);
  }

  for (const [id, fn] of [['#slotAudio', loadAudio], ['#slotLyrics', (f) => f.text().then((t) => setLyricsText(t, true))]]) {
    const inp = $(id + ' input');
    inp.addEventListener('change', () => { if (inp.files[0]) fn(inp.files[0]); inp.value = ''; });
  }
  { const inp = $('#slotImage input'); inp.addEventListener('change', () => { if (inp.files.length) loadBackgrounds([...inp.files]); inp.value = ''; }); }
  const markSlot = (id, text) => { const s = $(id); s.classList.add('done'); s.querySelector('[data-name]').textContent = text; };

  async function loadAudio(file, nameOverride) {
    const name = nameOverride || file.name;
    markSlot('#slotAudio', name);
    $('#intro').classList.remove('gone');
    $('#hud').hidden = true;
    player.pause();
    const pr = $('#progress');
    pr.hidden = false;
    const setP = (p, label) => { pr.querySelector('i').style.width = (p * 100).toFixed(1) + '%'; if (label) pr.querySelector('.label').textContent = label; };
    try {
      setP(0, '음원을 여는 중 · Decoding');
      const buf = await player.ctx.decodeAudioData(await file.arrayBuffer());
      const t0 = performance.now();
      const A = await MV.analyze(buf, setP);
      console.info('[lumen] 분석', Math.round(performance.now() - t0), 'ms', { bpm: A.bpm, key: A.key.name, notes: A.notes.length, sections: A.sections.length });
      player.load(buf);
      st.A = A;
      st.name = name.replace(/\.[^.]+$/, '');
      st.key = name + '|' + Math.round(buf.duration);
      vis.setAnalysis(A);
      const saved = lyrStore.get(st.key);
      if (st.pending != null) setLyricsText(st.pending, true);
      else if (saved) setLyricsText(saved, false);
      else applyLyrics([], false);
      showHud();
    } catch (e) {
      console.error(e);
      setP(0, '이 파일을 읽지 못했습니다 · Could not decode this file');
    }
  }

  /* 배경: 이미지 최대 10장 · 그중 영상은 3개까지. 여러 개면 곡의 구간이 바뀔 때마다 다음 배경으로 넘어간다 (파일 이름 순서) */
  const MAX_BG = 10, MAX_VIDEO = 3;
  function loadImageEl(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res({ el: img, kind: 'image', w: img.naturalWidth, h: img.naturalHeight, P: MV.extractPalette(img) });
      img.onerror = rej;
      img.src = src;
    });
  }
  function loadVideoEl(src) {
    return new Promise((res, rej) => {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
      v.setAttribute('playsinline', '');
      v.onerror = () => rej(new Error('video'));
      v.onloadeddata = () => {
        // 팔레트는 앞부분 장면 하나에서 뽑는다
        v.onseeked = () => {
          v.onseeked = null;
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          v.currentTime = 0;
          res({ el: v, kind: 'video', url: src, w: v.videoWidth, h: v.videoHeight, P: MV.extractPalette(c) });
        };
        v.currentTime = Math.min(1, (v.duration || 2) * 0.2);
      };
      v.src = src;
    });
  }
  async function loadBackgrounds(files) {
    let list = [...files].filter((f) => typeof f === 'string' || isImage(f) || isVideo(f));
    if (list.some((f) => typeof f !== 'string')) list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko', { numeric: true }));
    let nv = 0;
    list = list.filter((f) => !(typeof f !== 'string' && isVideo(f)) || ++nv <= MAX_VIDEO).slice(0, MAX_BG);
    const items = [];
    for (const f of list) {
      const isStr = typeof f === 'string';
      const src = isStr ? f : URL.createObjectURL(f);
      const video = isStr ? /\.(mp4|webm|mov|m4v)$/i.test(f) : isVideo(f);
      try { items.push(await (video ? loadVideoEl(src) : loadImageEl(src))); }
      catch (e) { console.warn('배경을 읽지 못했습니다', f.name || f, e); if (!isStr) URL.revokeObjectURL(src); }
    }
    if (!items.length) { alert('배경 파일을 읽지 못했습니다 (이미지 또는 MP4·WebM 영상).'); return; }
    vis.setBackgrounds(items);
    const nImg = items.filter((b) => b.kind === 'image').length, nVid = items.length - nImg;
    const label = items.length === 1 ? (list[0].name || '배경') : [nImg && `이미지 ${nImg}장`, nVid && `영상 ${nVid}개`].filter(Boolean).join(' · ') + ' — 구간마다 바뀜';
    markSlot('#slotImage', label);
    applyFormat();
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
    vis.setAspect(w / h);
    const o = $('#fmtSel option[value="auto"]');
    if (o) o.textContent = `자동 (${f}) · Auto`;
    const rb = $('.tools [data-act="record"] .en');
    if (rb) rb.textContent = 'Record ' + f;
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
    document.documentElement.style.setProperty('--accent', rgb(P.accent));
    document.documentElement.style.setProperty('--hi', rgb(P.highlight));
  }

  /* ---------- 가사 ---------- */
  function setLyricsText(text, store) {
    $('#lyricsText').value = text;
    if (!st.A) { st.pending = text; markSlot('#slotLyrics', '가사 준비됨 · ready'); return; }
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
      ? `${lines.length}줄 · ${timed ? '시각 있음 (LRC)' : '노래 구절에 자동 배치 — 어긋나면 탭으로 맞추기'}`
      : '가사 없음 · No lyrics';
  }

  const dlg = $('#lyricsDlg');
  const lyrFile = document.createElement('input');
  lyrFile.type = 'file'; lyrFile.accept = '.lrc,.txt,text/plain';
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

  /* ---------- 조작판 ---------- */
  function showHud() {
    $('#intro').classList.add('gone');
    $('#hud').hidden = false;
    $('#songName').textContent = st.name;
    const A = st.A;
    $('#songInfo').textContent = `${A.key.name} · ${Math.round(A.bpm)} BPM · ${A.sections.map((s) => s.label).join(' ')}`;
    $('#tDur').textContent = fmt(A.duration);
    drawTimeline();
    poke();
  }
  function syncPlayBtn() { $('#btnPlay').classList.toggle('on', player.playing); }
  function toggle() {
    if (!st.A) return;
    player.playing ? player.pause() : player.play();
    syncPlayBtn();
  }
  player.onended = () => {
    syncPlayBtn();
    if (st.tap) finishTap();
    if (st.recorder) stopRecord();
  };
  $('#btnPlay').addEventListener('click', toggle);

  $('.tools').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'lyrics') { if (!$('#lyricsText').value && st.lines.length) $('#lyricsText').value = MV.toLRC(st.lines); dlg.showModal(); }
    if (act === 'image') $('#slotImage input').click();
    if (act === 'layers') { const p = $('#layersPop'); p.hidden = !p.hidden; b.classList.toggle('on', !p.hidden); }
    if (act === 'record') startRecord();
    if (act === 'full') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    if (act === 'new') { player.pause(); syncPlayBtn(); $('#hud').hidden = true; $('#intro').classList.remove('gone'); }
  });
  $('#layersPop').addEventListener('change', (e) => {
    const k = e.target.dataset.layer;
    if (k) vis.layers[k] = e.target.checked;
  });

  // 타임라인: 구간 색 띠 + 강약 곡선 + 가사 줄 표시
  const tl = $('#timeline'), tg = tl.getContext('2d');
  function drawTimeline() {
    const A = st.A;
    if (!A) return;
    const dpr = devicePixelRatio || 1, w = tl.clientWidth, h = tl.clientHeight;
    if (tl.width !== Math.round(w * dpr)) { tl.width = Math.round(w * dpr); tl.height = Math.round(h * dpr); }
    tg.setTransform(dpr, 0, 0, dpr, 0, 0);
    tg.clearRect(0, 0, w, h);
    const P = vis.P, X = (t) => (t / A.duration) * w;
    for (const s of A.sections) {
      tg.fillStyle = rgb(P.primary, 0.08 + 0.22 * s.level);
      tg.fillRect(X(s.t0) + 1, 6, X(s.t1) - X(s.t0) - 2, h - 12);
      tg.fillStyle = rgb(P.highlight, 0.7);
      tg.font = 'italic 11px "Cormorant Garamond", Georgia, serif';
      tg.fillText(s.label, X(s.t0) + 4, 17);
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
    tg.fillStyle = rgb(P.accent, 0.9);
    for (const l of st.lines) tg.fillRect(X(l.t), h - 5, 1.5, 5);
    const x = X(player.time());
    tg.fillStyle = rgb(P.highlight, 0.95);
    tg.fillRect(x - 1, 2, 2, h - 4);
  }
  let dragging = false;
  const seekAt = (e) => { const r = tl.getBoundingClientRect(); player.seek(((e.clientX - r.left) / r.width) * player.duration); };
  tl.addEventListener('pointerdown', (e) => { if (st.recorder) return; dragging = true; tl.setPointerCapture(e.pointerId); seekAt(e); });
  tl.addEventListener('pointermove', (e) => { if (dragging) seekAt(e); });
  tl.addEventListener('pointerup', () => { dragging = false; });

  // 가만히 있으면 조작판 숨기기
  let idleTimer = 0;
  function poke() {
    $('#hud').classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (player.playing && $('#layersPop').hidden) $('#hud').classList.add('idle'); }, 2600);
  }
  addEventListener('pointermove', poke);

  addEventListener('keydown', (e) => {
    if (dlg.open || e.target.matches('textarea, input')) return;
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
    else if (e.code === 'ArrowRight') player.seek(player.time() + 5);
    else if (e.code === 'ArrowLeft') player.seek(player.time() - 5);
    else if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    else if (e.key === 'h' || e.key === 'H') $('#hud').classList.toggle('idle');
    poke();
  });
  $('#stage').addEventListener('pointerdown', () => { if (st.tap) tapMark(); });

  // 끌어다 놓기
  let dragDepth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#dropHint').hidden = false; });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#dropHint').hidden = true; routeFiles(e.dataTransfer.files); });

  /* ---------- 녹화 (캔버스 + 소리 → 영상 파일) ---------- */
  function pickMime() {
    const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  function startRecord() {
    if (!st.A || st.recorder || st.tap) return;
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

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- 그리기 반복 ---------- */
  let lastFrame = performance.now(), tlTick = 0;
  function loop(now) {
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    const t = player.time();
    vis.playing = player.playing;
    vis.frame(t, dt);
    if (st.A && (tlTick++ & 3) === 0) {
      drawTimeline();
      $('#tNow').textContent = fmt(t);
      if (st.recorder) $('#recTime').textContent = fmt(t);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  addEventListener('resize', drawTimeline);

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
