/* Rebroni 음원 스캐너 — 화면
 * 파일(또는 발매곡) → 원래 표본화율로 디코딩 → ① Worker에서 소리 측정(measure.js + ../mastering/dsp.js)
 * → ② 메인 스레드에서 음악 분석(../lumen/analysis.js·form.js, 쉬어 가며 진행) → 스캔 그림·살펴볼 점·속성 표
 * 고치는 일은 하지 않는다: Mastering·Light DAW로 IndexedDB "rebroni-handoff"를 거쳐 넘긴다(서버 전송 없음).
 */
(() => {
  "use strict";

  const D = window.RDSP, M = window.SCANM, F = window.SCANF, MV = window.MV;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const { num, time, khz } = F;
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const st = { name: "", ext: "", released: false, blob: null, buf: null, file: null, m: null, mus: null, notes: [], finds: [], groups: [] };

  // ---------- 진행·오류 ----------
  function busy(label, p) {
    $("#busy").hidden = label == null;
    if (label == null) return;
    $("#busy-label").textContent = label;
    $("#busy-bar").style.width = Math.round((p || 0) * 100) + "%";
  }
  function fail(msg) { $("#error").textContent = msg || ""; $("#error").hidden = !msg; }

  // ---------- Worker ----------
  let worker = null, wid = 0, wait = null, late = null; // late = 뒤이어 올 고음 결함 결과
  function measure(chs, fs, onProgress, onFlaws) {
    if (wait || late) { worker.terminate(); worker = null; if (wait) wait.reject(new Error("stale")); wait = late = null; } // 앞의 곡은 그만 잰다
    if (!worker) {
      worker = new Worker("worker.js?v=3");
      worker.onmessage = (e) => {
        const r = e.data;
        if (r.type === "flaws") { if (late && late.id === r.id) { const l = late; late = null; l.onFlaws(r.x); } return; }
        if (!wait || r.id !== wait.id) return;
        if (r.type === "progress") { wait.onProgress(r.p); return; }
        const w = wait; wait = null;
        if (r.type === "done") { late = w; w.resolve(r.m); } else w.reject(new Error(r.message));
      };
      worker.onerror = (e) => { const w = wait, l = late; wait = late = null; worker = null; if (l) l.onFlaws(null); if (w) w.reject(new Error(e.message || "측정 중 오류가 났습니다(메모리 부족일 수 있습니다).")); };
    }
    return new Promise((resolve, reject) => {
      wait = { id: ++wid, resolve, reject, onProgress, onFlaws };
      worker.postMessage({ id: wid, chs, fs }, chs.map((c) => c.buffer));
    });
  }

  // decodeAudioData는 컨텍스트의 표본화율로 바꿔 버리므로, 파일의 표본화율을 읽어 그 값으로 푼다 (고음이 끊기는 자리를 재려면 꼭 필요)
  async function decode(ab, rate) {
    const go = (r) => new OfflineAudioContext(2, 1, r).decodeAudioData(ab.slice(0));
    try { return await go(rate || 44100); } catch (e) { if (!rate || rate === 44100) throw e; return go(44100); }
  }

  // ---------- 스캔 ----------
  let gen = 0;
  // 새 곡을 고를 때마다 gen이 올라가고, 앞의 곡은 다음 단계에서 멈춘다
  async function scan(name, ext, getBlob, released = false) {
    const my = ++gen, stale = () => my !== gen;
    stop(true); fail(""); window.SCANSHEET.reset();
    $("#result").hidden = true;
    $("#sc").classList.remove("has-result");
    Object.assign(st, { name, ext, released, flaws: undefined, blob: null, buf: null, file: null, m: null, mus: null, notes: [], finds: [], groups: [] });
    try {
      busy("음원을 여는 중 · Opening", 0.03);
      const blob = await getBlob();
      if (stale()) return;
      const ab = await blob.arrayBuffer(), file = M.sniff(ab);
      let buf;
      try { buf = await decode(ab, file.rate); } catch (e) { throw new Error("이 파일은 브라우저가 열 수 없는 형식입니다. WAV나 MP3로 바꿔 다시 넣어 주세요."); }
      if (stale()) return;
      if (buf.duration < 1) throw new Error("너무 짧은 음원입니다. 1초보다 긴 파일을 넣어 주세요.");
      Object.assign(file, { size: blob.size, channels: buf.numberOfChannels, rate: file.rate || 0 });
      busy("소리를 재는 중 · Measuring", 0.1);
      const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      const m = await measure([L.slice(), R.slice()], buf.sampleRate, (p) => { if (!stale()) busy("소리를 재는 중 · Measuring", 0.1 + 0.25 * p); },
        (x) => { if (stale() || !st.m) return; st.flaws = x; renderFinds(); });
      if (stale()) return;
      if (!isFinite(m.an.loud.integrated)) throw new Error("소리가 거의 없는 음원입니다.");
      Object.assign(st, { blob, buf, file, m });
      showSound();
      busy("음악을 듣는 중 · Listening", 0.35);
      try {
        const A = await MV.analyze(buf, (p, label) => { if (stale()) throw new Error("stale"); busy(label || $("#busy-label").textContent, 0.35 + 0.65 * p); });
        if (stale()) return;
        st.mus = F.music(A);
        st.notes = A.notes;
      } catch (e) {
        if (stale()) return;
        console.error("[scan] 음악 분석", e);
        fail("음량·주파수는 다 쟀지만, 빠르기·조성 같은 음악 분석은 하지 못했습니다.");
      }
      busy(null);
      showMusic();
      window.SCANSHEET.open(st);
    } catch (e) {
      if (stale()) return;
      busy(null);
      fail(`“${name}”을(를) 스캔하지 못했습니다. ${e.message || e}`);
    }
  }

  // ---------- 결과 ----------
  function showSound() {
    $("#result").hidden = false;
    $("#sc").classList.add("has-result");
    $("#name").textContent = st.name;
    $("#p-form").replaceChildren(el("span", "sc-wait", "듣고 있어요"));
    $("#seek").value = 0;
    // 발매곡은 분석만 — 파일로 저장할 수 있는 페이지(Mastering·Light DAW)로는 내 파일만 넘긴다
    $("#to-master").hidden = st.released;
    $("#rel-note").hidden = !st.released;
    $("#to-daw").hidden = true;
    if (!st.released) dawUsed().then((yes) => { $("#to-daw").hidden = !yes || st.released; });
    summary(); renderFinds(); renderGroups(); drawAll(); place();
  }

  function showMusic() {
    const wrap = $("#p-form");
    wrap.replaceChildren();
    if (st.mus) {
      const dur = st.buf.duration;
      for (const s of st.mus.sections) {
        const b = el("button", s.chorus ? "is-chorus" : "", F.sectionName(s));
        b.type = "button";
        b.style.left = `calc(${(s.t0 / dur) * 100}% + 1px)`;
        b.style.width = `calc(${((Math.min(dur, s.t1) - s.t0) / dur) * 100}% - 2px)`;
        b.title = `${F.sectionName(s)} · ${time(s.t0)}–${time(s.t1)}`;
        b.setAttribute("aria-label", `${b.title}부터 듣기`);
        b.addEventListener("click", (e) => { e.stopPropagation(); start(s.t0); });
        wrap.append(b);
      }
    } else wrap.append(el("span", "sc-wait", "알 수 없음"));
    summary(); renderGroups(); drawMelody(); place();
  }

  function summary() {
    const a = st.m.an, u = st.mus, bits = [[time(a.duration)]];
    if (u) {
      bits.unshift([u.tempo ? `${num(u.tempo.bpm, 1).replace(/\.0$/, "")} BPM` : "뚜렷한 박 없음"], ...(u.tempo ? [[`${u.tempo.meter}/4박자`]] : []), [`${u.key.name} · ${u.keyKo}`]);
    } else if (!$("#busy").hidden) bits.unshift(["빠르기와 조성을 듣고 있어요", "is-wait"]);
    bits.push([`${num(a.loud.integrated)} LUFS`]);
    $("#summary").replaceChildren(...bits.map(([t, c]) => el("span", c || "", t)));
  }

  function renderFinds() {
    st.finds = F.findings(st.file, st.m, st.flaws);
    const more = st.flaws === undefined ? [el("li", "is-info sc-more", "고음이 상한 곳과 울리는 곳을 더 찾고 있어요")] : []; // null = 찾지 못함(오류)
    $("#finds").replaceChildren(...st.finds.map((f) => {
      const li = el("li", "is-" + f.lv), body = el("div");
      body.append(el("strong", "", f.title), el("p", "", f.text));
      li.append(body);
      const jumps = el("div", "sc-jumps");
      for (const t of f.ts || (f.t != null ? [f.t] : [])) {
        const b = el("button", "sc-jump", `${time(t)} 듣기`);
        b.type = "button";
        b.addEventListener("click", () => { start(Math.max(0, t - (t > 1 ? 0.5 : 0))); $(".sc-scan").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); });
        jumps.append(b);
      }
      if (jumps.childElementCount) li.append(jumps);
      return li;
    }), ...more);
  }

  // 속성 표: [이름, 값, 설명] — 리포트도 이것을 그대로 쓴다
  function buildGroups() {
    const { an: a, time: T, clip, spec } = st.m, f = st.file, u = st.mus, g = [];
    if (u) {
      const t = u.tempo, rows = [];
      if (t) {
        rows.push(["빠르기", `${num(t.bpm, 1)} BPM`, (t.conf < 0.5 ? "박이 또렷하지 않아 절반이나 두 배일 수 있습니다. " : "") + (t.steady ? "처음부터 끝까지 일정합니다." : "사람의 연주처럼 조금씩 흔들립니다.")]);
        rows.push(["박자", `${t.meter}/4`, ""]);
      } else rows.push(["빠르기", "뚜렷한 박 없음", "박이 자유롭거나 타격이 거의 없는 곡입니다."]);
      rows.push(["조성", `${u.key.name} (${u.keyKo})`, u.key.score < 0.6 ? "여러 조로 들릴 수 있는 곡이라 확실하지 않습니다." : ""]);
      rows.push(["카멜롯", u.camelot, "숫자가 같거나 하나 차이 나는 곡과 이어 틀면 자연스럽습니다."]);
      rows.push(["많이 쓰인 화음", u.top.map((c) => c.name).join(", "), `1분에 ${Math.round(u.changes)}번쯤 바뀝니다. 장·단·7화음으로만 구분합니다.`]);
      if (u.mel) {
        rows.push(["멜로디 음역", `${F.noteName(u.mel.lo)}–${F.noteName(u.mel.hi)}`, `${u.mel.span}반음 폭, 가장 오래 머문 음은 ${F.noteName(u.mel.most)}. 노래나 앞에 나선 악기를 따라간 것입니다.`]);
        rows.push(["멜로디가 있는 시간", `${Math.round(u.mel.share * 100)}%`, ""]);
      }
      const n = u.sections.length, ch = u.sections.filter((s) => s.chorus && !s.cont).length;
      rows.push(["구성", `${n}개 구간`, ch ? `후렴으로 들리는 곳이 ${ch}번 나옵니다.` : "또렷하게 되돌아오는 후렴은 찾지 못했습니다."]);
      g.push({ title: "음악", en: "Music · 추정", rows });
    }
    g.push({ title: "음량", en: "Loudness", rows: [
      ["평균 음량", `${num(a.loud.integrated)} LUFS`, "스트리밍 서비스가 음량을 맞출 때 쓰는 값입니다."],
      ["가장 큰 3초", `${num(a.loud.shortTermMax)} LUFS`, ""],
      ["다이내믹 범위", `${num(a.loud.lra)} LU`, "조용한 곳과 큰 곳의 차이입니다."],
      ["트루 피크", `${num(a.tp)} dBTP`, "실제로 재생될 때의 가장 높은 꼭대기입니다."],
      ["피크 여유(PLR)", `${num(a.plr)} dB`, "작을수록 많이 눌린 소리입니다."],
      ["플랫폼 재생", D.PLATFORMS.slice(0, 3).map((p) => { const v = D.platformGain(p, a.loud.integrated, a.tp); return `${p.name} ${v > 0.05 ? "+" : ""}${num(v)} dB`; }).join(", "), "공개된 기본 기준으로 어림한 값입니다."],
    ] });
    const bc = spec.bandCorr;
    g.push({ title: "스테레오", en: "Stereo", rows: st.m.dualMono ? [["좌우", "모노", "두 채널의 소리가 같습니다."]] : [
      ["좌우 상관", num(a.corr, 2), "1은 모노, 0에 가까울수록 넓고, 음수면 모노에서 서로 지웁니다."],
      ["저음의 상관", num(bc[0], 2), "120Hz 아래. 1에 가까울수록 단단합니다."],
      ["고음의 상관", num(bc[4], 2), "6kHz 위. 낮을수록 공간이 넓게 들립니다."],
      ["가장 넓은 순간", `${num(T.worst.corr, 2)} (${time(T.worst.t)})`, ""],
      ["모노로 합치면", T.monoLoss < -30 ? "소리가 거의 사라짐" : `${num(T.monoLoss)} dB`, "−3dB 안쪽이면 스마트 스피커에서도 무난합니다."],
      ["좌우 치우침", Math.abs(T.balance) < 0.1 ? "없음" : `${T.balance > 0 ? "왼쪽" : "오른쪽"} +${num(Math.abs(T.balance))} dB`, ""],
    ] });
    const rows = [["형식", [f.format || "알 수 없음", f.bits ? f.bits + "비트" : "", f.lossy ? `평균 ${Math.round((f.size * 8) / a.duration / 1000)} kbps` : ""].filter(Boolean).join(", "), ""]];
    if (f.rate) rows.push(["표본화율", khz(f.rate), ""]);
    rows.push(["채널", f.channels === 1 ? "모노" : f.channels === 2 ? "스테레오" : `${f.channels}채널 (앞의 두 채널만 읽음)`, ""]);
    rows.push(["크기", `${(f.size / 1048576).toFixed(1)} MB`, ""]);
    rows.push(["고음의 끝", spec.cutoff ? khz(spec.cutoff) : "끊김 없음", spec.cutoff ? (spec.cutoff < 18500 ? "이 위로는 소리가 뚝 끊깁니다." : "그 위는 대부분의 사람이 듣지 못하는 높이라 괜찮습니다.") : "고음이 잘린 흔적이 없습니다."]);
    rows.push(["클리핑", clip.count >= 400 ? "400곳 이상" : clip.count ? `${clip.count}곳` : "없음", ""]);
    rows.push(["앞뒤 무음", `${T.head.toFixed(1)}초, ${T.tail.toFixed(1)}초`, ""]);
    g.push({ title: "파일", en: "File", rows });
    return g;
  }
  function renderGroups() {
    st.groups = buildGroups();
    $("#groups").replaceChildren(...st.groups.map((g) => {
      const sec = el("section"), h = el("h3", "", g.title), dl = el("dl");
      h.append(el("span", "", g.en));
      for (const [k, v, note] of g.rows) {
        const row = el("div"), dd = el("dd", "", v);
        if (note) dd.append(el("small", "", note));
        row.append(el("dt", "", k), dd);
        dl.append(row);
      }
      sec.append(h, dl);
      return sec;
    }));
  }

  // ---------- 그림 ----------
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const FONT = '11px -apple-system, "Segoe UI", "Malgun Gothic", sans-serif';
  function prep(id) {
    const c = $(id), dpr = Math.min(window.devicePixelRatio || 1, 2), w = c.parentElement.clientWidth, h = c.parentElement.clientHeight;
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = FONT; g.textBaseline = "middle";
    return { g, w, h };
  }
  // 눈금 글자: 그림 위에서도 읽히게 바탕색 테두리를 두른다
  function tag(g, text, x, y, align) {
    g.textAlign = align || "left";
    g.lineWidth = 3; g.lineJoin = "round"; g.strokeStyle = css("--sc-plot"); g.strokeText(text, x, y);
    g.fillStyle = css("--rb-muted"); g.fillText(text, x, y);
  }
  function hline(g, w, y, color, dash) {
    g.strokeStyle = color; g.lineWidth = 1; g.setLineDash(dash || []);
    g.beginPath(); g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); g.stroke(); g.setLineDash([]);
  }

  function drawWave() {
    const { g, w, h } = prep("#c-wave"), { peak, rms } = st.m.wave, n = peak.length, mid = h / 2;
    const draw = (arr, alpha) => {
      g.globalAlpha = alpha; g.fillStyle = css("--sc-ink");
      g.beginPath();
      for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = mid - Math.min(1, arr[i]) * (mid - 3); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      for (let i = n - 1; i >= 0; i--) g.lineTo((i / (n - 1)) * w, mid + Math.min(1, arr[i]) * (mid - 3));
      g.fill();
    };
    draw(peak, 0.4); draw(rms, 1);
    g.globalAlpha = 1; g.fillStyle = css("--sc-bad");
    for (const t of st.m.clip.times) g.fillRect((t / st.buf.duration) * w - 0.75, 0, 1.5, 5); // 깎인 곳
  }

  function drawLoud() {
    const { g, w, h } = prep("#c-loud"), s = st.m.an.loud.shortTerm, dur = st.buf.duration, I = st.m.an.loud.integrated;
    const hi = Math.max(-6, Math.ceil(st.m.an.loud.shortTermMax / 2) * 2 + 2), lo = Math.min(-32, Math.floor(I) - 12);
    const y = (v) => 4 + ((hi - Math.max(lo, v)) / (hi - lo)) * (h - 8);
    for (let v = -10; v > lo; v -= 10) { hline(g, w, y(v), css("--sc-grid")); tag(g, num(v, 0), 4, y(v)); }
    g.strokeStyle = css("--sc-ink"); g.lineWidth = 2; g.lineJoin = "round"; g.beginPath();
    const step = Math.max(1, Math.floor(s.length / (w * 1.5)));
    for (let j = 0; j < s.length; j += step) { const x = ((j * 0.1 + 1.5) / dur) * w; if (j) g.lineTo(x, y(s[j])); else g.moveTo(x, y(s[j])); }
    g.stroke();
    hline(g, w, y(I), css("--rb-gold"), [5, 4]);
    tag(g, `평균 ${num(I)}`, w - 5, y(I) > 16 ? y(I) - 9 : y(I) + 9, "right");
  }

  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  function drawSpec() {
    const { g, w, h } = prep("#c-spec"), S = st.m.spec;
    const stops = css("--rb-bg") === "#f3ecdd" // 어두울수록(밤 테마는 밝을수록) 센 소리 — 한 가지 색의 진하기
      ? [[251, 247, 236], [226, 208, 166], [150, 112, 44], [58, 40, 12]] : [[16, 23, 42], [74, 62, 52], [201, 164, 92], [255, 244, 214]];
    const lut = Array.from({ length: 256 }, (_, i) => { const x = Math.pow(i / 255, 2.2) * (stops.length - 1), k = Math.min(stops.length - 2, x | 0); return mix(stops[k], stops[k + 1], x - k); });
    const off = document.createElement("canvas");
    off.width = S.cols; off.height = S.rows;
    const og = off.getContext("2d"), im = og.createImageData(S.cols, S.rows);
    for (let c = 0; c < S.cols; c++) for (let r = 0; r < S.rows; r++) {
      const o = (r * S.cols + c) * 4, p = lut[S.img[c * S.rows + r]];
      im.data[o] = p[0]; im.data[o + 1] = p[1]; im.data[o + 2] = p[2]; im.data[o + 3] = 255;
    }
    og.putImageData(im, 0, 0);
    g.imageSmoothingQuality = "high";
    g.drawImage(off, 0, 0, w, h);
    const y = (f) => h * (1 - M.mel(f) / M.mel(S.fMax));
    for (const [f, t] of [[200, "200Hz"], [1000, "1k"], [3000, "3k"], [8000, "8k"], [16000, "16k"]]) if (f < S.fMax * 0.95) tag(g, t, 4, y(f));
    if (S.cutoff) { hline(g, w, y(S.cutoff), css(S.cutoff < 18500 ? "--sc-warn" : "--rb-muted"), [5, 4]); tag(g, S.cutoff < 18500 ? `${khz(S.cutoff)}에서 끊김` : `${khz(S.cutoff)}까지`, w - 5, y(S.cutoff) > 18 ? y(S.cutoff) - 9 : y(S.cutoff) + 10, "right"); }
  }

  function drawMelody() {
    const { g, w, h } = prep("#c-mel");
    const wrap = $("#c-mel").parentElement;
    wrap.querySelectorAll(".sc-wait").forEach((e) => e.remove());
    const u = st.mus;
    if (!u) { wrap.append(el("span", "sc-wait", $("#busy").hidden ? "알 수 없음" : "듣고 있어요")); return; }
    if (!u.mel) { wrap.append(el("span", "sc-wait", "또렷한 멜로디를 찾지 못했어요")); return; }
    const lo = u.mel.lo - 2, hi = u.mel.hi + 2, row = (h - 6) / (hi - lo + 1), y = (m) => 3 + (hi - m + 0.5) * row, dur = st.buf.duration;
    for (let m = Math.ceil(lo); m <= hi; m++) if (m % 12 === u.key.tonic) hline(g, w, y(m), css("--sc-grid"));
    g.strokeStyle = css("--sc-ink"); g.lineWidth = Math.max(2.5, Math.min(5, row * 0.8)); g.lineCap = "round"; g.beginPath();
    for (const n of st.notes) {
      if (n.midi < lo || n.midi > hi) continue;
      const x0 = (n.t0 / dur) * w, x1 = Math.max(x0 + 0.5, (n.t1 / dur) * w), yy = y(Math.round(n.midi));
      g.moveTo(x0, yy); g.lineTo(x1, yy);
    }
    g.stroke();
    for (let m = Math.ceil(lo); m <= hi; m++) if (m % 12 === u.key.tonic) tag(g, F.noteName(m), 4, y(m)); // 으뜸음 자리
  }

  // 주파수 균형: 100Hz~8kHz 평균을 0dB로 맞춰 '모양'만 견준다
  const centered = (v) => { const x = v.filter((d, i) => D.THIRD[i] >= 100 && D.THIRD[i] <= 8000 && isFinite(d)), m = x.reduce((a, b) => a + b, 0) / x.length; return v.map((d) => d - m); };
  let bal = null;
  function drawBalance(at) {
    const { g, w, h } = prep("#c-bal"), x0 = 34, x1 = w - 8, X = (f) => x0 + (Math.log(f / 20) / Math.log(1000)) * (x1 - x0);
    const a = centered(st.m.an.spec.mid), b = centered(D.moodCurve(D.MOODS.balanced.slope));
    const ok = (f, v) => f >= 31.5 && f <= 16000 && isFinite(v);
    let top = -99, low = 99;
    D.THIRD.forEach((f, i) => { if (ok(f, a[i])) { top = Math.max(top, a[i], b[i]); low = Math.min(low, a[i], b[i]); } });
    top = Math.ceil((top + 1) / 6) * 6;
    const lo = Math.max(top - 48, Math.min(top - 24, Math.floor((low - 1) / 6) * 6)), y = (v) => 6 + ((top - v) / (top - lo)) * (h - 28);
    for (let v = top; v >= lo; v -= 6) { g.globalAlpha = 1; hline(g, w, y(v), css("--sc-grid")); tag(g, num(v, 0), 4, y(v) + (v === top ? 6 : 0)); }
    for (const [f, t] of [[50, "50"], [100, "100"], [300, "300"], [1000, "1k"], [3000, "3k"], [10000, "10k"]]) tag(g, t, X(f), h - 9, "center");
    const line = (v, color, dash) => {
      g.strokeStyle = color; g.lineWidth = 2; g.setLineDash(dash || []); g.beginPath();
      let on = false;
      D.THIRD.forEach((f, i) => { if (!ok(f, v[i])) return; const yy = Math.min(h - 20, y(v[i])); if (on) g.lineTo(X(f), yy); else g.moveTo(X(f), yy); on = true; });
      g.stroke(); g.setLineDash([]);
    };
    line(b, css("--rb-muted"), [6, 5]);
    line(a, css("--rb-gold"));
    bal = { X, a, b, ok };
    if (at == null) { $("#bal-read").innerHTML = "&nbsp;"; return; }
    const f = D.THIRD[at];
    g.fillStyle = css("--rb-gold"); g.strokeStyle = css("--sc-plot"); g.lineWidth = 2;
    g.beginPath(); g.arc(X(f), Math.min(h - 20, y(a[at])), 5, 0, 7); g.fill(); g.stroke();
    const d = a[at] - b[at];
    $("#bal-read").textContent = `${f >= 1000 ? f / 1000 + "kHz" : f + "Hz"}: 기준보다 ${Math.abs(d) < 0.5 ? "거의 같음" : `${Math.abs(d).toFixed(1)}dB ${d > 0 ? "많음" : "적음"}`}`;
  }
  $("#c-bal").addEventListener("pointermove", (e) => {
    if (!bal) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let bi = -1;
    D.THIRD.forEach((f, i) => { if (bal.ok(f, bal.a[i]) && (bi < 0 || Math.abs(bal.X(f) - x) < Math.abs(bal.X(D.THIRD[bi]) - x))) bi = i; });
    if (bi >= 0) drawBalance(bi);
  });
  $("#c-bal").addEventListener("pointerleave", () => { if (bal) drawBalance(); });

  function drawAll() { if (!st.m) return; drawWave(); drawLoud(); drawSpec(); drawMelody(); drawBalance(); }

  // ---------- 재생과 커서 ----------
  // 원본과 '읽어 낸 음'(악보 초안)을 같은 시각에 함께 틀고, 어느 쪽을 들려줄지는 음량으로만 고른다
  let actx = null, node = null, playing = false, t0 = 0, pos = 0, hoverT = null, tones = null, mixMode = "song", gains = null;
  const GAIN = { song: [1, 0], notes: [0, 1], both: [0.55, 0.8] };
  function setMix(m) { mixMode = m; if (gains) gains.forEach((g, i) => g.gain.setTargetAtTime(GAIN[m][i], actx.currentTime, 0.02)); if (m !== "song" && st.buf && !playing) start(pos); }
  // 음 목록 → 들어 볼 소리(배음 몇 개짜리 부드러운 건반)
  function setNotes(list) {
    const was = playing ? now() : null;
    if (was != null) stop();
    tones = null; mixMode = "song";
    const r = document.querySelector('input[name="sh-mix"][value="song"]');
    if (r) r.checked = true;
    if (!list) return;
    const fs = 22050, n = Math.ceil(st.buf.duration * fs), x = new Float32Array(n);
    for (const e of list) {
      const a = Math.floor(e.t0 * fs), len = Math.min(n - a, Math.floor((e.t1 - e.t0 + 0.12) * fs)), hold = (e.t1 - e.t0) * fs, w = (2 * Math.PI * 440 * Math.pow(2, (e.m - 69) / 12)) / fs;
      for (let i = 0; i < len; i++) x[a + i] += 0.16 * Math.min(1, i / 110) * Math.exp(-i / (0.9 * fs)) * (i > hold ? Math.max(0, 1 - (i - hold) / (0.12 * fs)) : 1) * (Math.sin(w * i) + 0.45 * Math.sin(2 * w * i) + 0.2 * Math.sin(3 * w * i));
    }
    let pk = 0;
    for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(x[i]));
    if (pk > 0.9) for (let i = 0; i < n; i++) x[i] *= 0.9 / pk;
    tones = new AudioBuffer({ length: n, sampleRate: fs, numberOfChannels: 1 });
    tones.copyToChannel(x, 0);
  }
  const now = () => (playing ? Math.min(st.buf.duration, Math.max(0, actx.currentTime - t0)) : pos);
  function halt() { if (node) { node.onended = null; try { node.stop(); } catch (e) { /* 이미 멈춤 */ } node.disconnect(); node = null; if (gains) { gains.forEach((g) => { if (g.src) g.src.stop(); g.disconnect(); }); gains = null; } } }
  function start(from) {
    if (!st.buf) return;
    actx = actx || new AudioContext();
    actx.resume();
    halt();
    pos = Math.max(0, Math.min(from, st.buf.duration - 0.05));
    node = actx.createBufferSource();
    gains = GAIN[mixMode].map((v) => { const g = actx.createGain(); g.gain.value = v; g.connect(actx.destination); return g; });
    node.buffer = st.buf; node.connect(gains[0]);
    node.onended = () => stop(true);
    t0 = actx.currentTime + 0.03 - pos;
    node.start(actx.currentTime + 0.03, pos);
    if (tones) { const s = (gains[1].src = actx.createBufferSource()); s.buffer = tones; s.connect(gains[1]); s.start(actx.currentTime + 0.03, pos); }
    playing = true; hoverT = null; $("#hover").hidden = true;
    button(); requestAnimationFrame(tick);
  }
  function stop(reset) {
    if (playing) pos = now();
    halt();
    playing = false;
    if (reset) pos = 0;
    button(); if (st.m) place();
  }
  const seek = (t) => { if (playing) start(t); else { pos = Math.max(0, Math.min(t, st.buf.duration)); place(); } };
  function button() { $("#play").classList.toggle("is-on", playing); $("#play").setAttribute("aria-label", playing ? "멈춤 (Pause)" : "재생 (Play)"); }
  function tick() { if (!playing) return; place(); requestAnimationFrame(tick); }

  function box() { const p = $("#c-wave").parentElement; return { x: p.offsetLeft, w: p.clientWidth }; }
  function place() {
    if (!st.buf) return;
    const b = box(), t = now(), dur = st.buf.duration;
    $("#cursor").style.transform = `translateX(${b.x + (t / dur) * b.w}px)`;
    if (document.activeElement !== $("#seek") || playing) $("#seek").value = (t / dur) * 1000;
    $("#seek").setAttribute("aria-valuetext", time(t));
    readout(hoverT == null ? t : hoverT);
    window.SCANSHEET.at(t, playing);
  }
  // 그 시각의 구간·화음·음·음량 — 그림 위에 손을 올리면 그 자리, 아니면 재생 위치
  const inside = (list, t) => list.find((s) => t >= s.t0 && t < s.t1);
  function readout(t) {
    const out = [`${time(t)}`], u = st.mus, s = st.m.an.loud.shortTerm;
    if (u) {
      const sec = inside(u.sections, t), ch = inside(u.chords, t), n = inside(st.notes, t);
      if (sec) out.push(`구간 ${F.sectionName(sec)}`);
      if (ch) out.push(`화음 ${F.chordName(ch.id)}`);
      if (n) out.push(`멜로디 ${F.noteName(n.midi)}`);
    }
    const v = s[Math.min(s.length - 1, Math.max(0, Math.round((t - 1.5) / 0.1)))];
    if (v > -70) out.push(`${num(v)} LUFS`);
    const key = out.join("|");
    if (readout.key === key) return;
    readout.key = key;
    $("#readout").replaceChildren(...out.map((x, i) => el(i ? "span" : "b", "", x)));
  }

  const timeAt = (e) => { const b = box(), r = $("#strips").getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left - b.x) / b.w)) * st.buf.duration; };
  $("#strips").addEventListener("pointermove", (e) => {
    if (!st.buf || e.pointerType === "touch") return;
    hoverT = timeAt(e);
    const b = box();
    $("#hover").hidden = false;
    $("#hover").style.transform = `translateX(${b.x + (hoverT / st.buf.duration) * b.w}px)`;
    readout(hoverT);
  });
  $("#strips").addEventListener("pointerleave", () => { hoverT = null; $("#hover").hidden = true; if (st.buf) readout(now()); });
  $("#strips").addEventListener("click", (e) => { if (st.buf && e.target.closest(".sc-plot")) seek(timeAt(e)); });
  $("#play").addEventListener("click", () => { if (playing) stop(); else start(pos); });
  $("#seek").addEventListener("input", (e) => { if (st.buf) seek((e.target.value / 1000) * st.buf.duration); });
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || !st.buf || $("#result").hidden || e.target.closest("button, a, select, label, input:not(#seek)")) return;
    e.preventDefault();
    if (playing) stop(); else start(pos);
  });

  // ---------- 넘기기·저장 ----------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("rebroni-handoff", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("files");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function send(item, url) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction("files", "readwrite");
        tx.objectStore("files").put(item, "pending");
        tx.oncomplete = res;
        tx.onerror = tx.onabort = () => rej(tx.error);
      });
      db.close();
      location.href = url;
    } catch (e) { fail("음원을 넘기지 못했습니다. 기기의 저장 공간을 확인하거나, 그 페이지에서 파일을 직접 골라 주세요."); }
  }
  // Light DAW는 아직 공개 메뉴에 없는 관리자용 → 이 기기에서 써 본 적이 있을 때만 버튼을 보인다
  async function dawUsed() {
    try {
      if (localStorage.getItem("rebroni-daw-settings")) return true;
      return !!indexedDB.databases && (await indexedDB.databases()).some((d) => d.name === "rebroni-daw");
    } catch (e) { return false; }
  }
  // 찾은 울림의 자리도 넘긴다 → Mastering의 울림 탭에 꺼진 후보로 들어간다
  const ringSpots = () => (st.flaws ? st.flaws.rings : []).filter((r) => !r.harmonic).slice(0, 8).map(({ t0, t1, f }) => ({ t0, t1, f }));
  $("#to-master").addEventListener("click", () => { if (st.blob && !st.released) send({ name: st.name + st.ext, blob: st.blob, rings: ringSpots() }, "../mastering/?from=scan"); });
  $("#to-daw").addEventListener("click", () => {
    if (!st.blob || st.released) return;
    const u = st.mus, t = u && u.tempo;
    send({ name: st.name + st.ext, blob: st.blob, scan: u ? {
      grid: t ? { bpm: Math.round(t.bpm * 100) / 100, sig: t.meter, offset: t.offset } : null,
      markers: u.sections.filter((s) => !s.cont).map((s) => ({ t: s.t0, name: F.sectionName(s) })),
    } : null }, "../daw/?from=scan");
  });
  $("#save").addEventListener("click", () => {
    if (!st.m) return;
    const a = el("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + F.report(st.name, st.groups, st.finds, st.mus)], { type: "text/plain;charset=utf-8" }));
    a.download = `${st.name.replace(/[\\/:*?"<>|]/g, "_")}_scan.txt`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  });

  // 악보 초안(sheet.js)이 쓰는 것
  window.SCANAPP = { seek, now, setMix, setNotes, decode: (ab) => decode(ab, M.sniff(ab).rate) };

  // ---------- 고르기 ----------
  // 받는 쪽(Mastering·Light DAW)이 이름에서 마지막 점 뒤를 확장자로 보고 떼므로, 곡 제목의 점이 잘리지 않게 확장자를 붙여 넘긴다
  const extOf = (n) => (n.match(/\.[a-z0-9]{2,5}$/i) || [".wav"])[0];
  const openFile = (f) => scan(f.name.replace(/\.[a-z0-9]{2,5}$/i, ""), extOf(f.name), async () => f);
  $("#file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) { $("#rel").value = ""; openFile(f); } });
  let depth = 0;
  const over = (on) => $("#drop").classList.toggle("is-over", on);
  addEventListener("dragenter", (e) => { e.preventDefault(); depth++; over(true); });
  addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; over(false); } });
  addEventListener("dragover", (e) => e.preventDefault());
  addEventListener("drop", (e) => { e.preventDefault(); depth = 0; over(false); const f = e.dataTransfer.files[0]; if (f) { $("#rel").value = ""; openFile(f); } });

  const songs = new Map();
  $("#rel-btn").addEventListener("click", async (e) => {
    const b = e.currentTarget, sel = $("#rel"), was = b.innerHTML;
    b.disabled = true; b.textContent = "앨범을 불러오는 중"; fail("");
    try {
      const { loadAlbums } = await import("../data-service.js");
      const first = el("option", "", "발매곡을 고르세요"); first.value = "";
      sel.replaceChildren(first);
      for (const a of await loadAlbums()) {
        const list = (a.tracks || []).filter((t) => t.audioUrl && !t.unlisted);
        if (!list.length) continue;
        const og = el("optgroup"); og.label = a.title || a.id;
        for (const t of list) {
          const o = el("option", "", t.title || `Track ${t.no}`); o.value = `${a.id}-${t.no}`;
          songs.set(o.value, { title: o.textContent, url: new URL(t.audioUrl, new URL("../", location.href)).href });
          og.append(o);
        }
        sel.append(og);
      }
      if (!songs.size) throw new Error("empty");
      sel.hidden = false; b.hidden = true; sel.focus();
    } catch (err) {
      fail("발매곡 목록을 불러오지 못했습니다. 연결을 확인하고 다시 눌러 주세요.");
      b.innerHTML = was; b.disabled = false;
    }
  });
  $("#rel").addEventListener("change", (e) => {
    const s = songs.get(e.target.value);
    if (s) scan(s.title, extOf(new URL(s.url).pathname), async () => { const r = await fetch(s.url); if (!r.ok) throw new Error("발매곡을 내려받지 못했습니다."); return r.blob(); }, true);
  });

  // ---------- 화면 크기·테마 ----------
  let rt = 0;
  const redraw = () => { clearTimeout(rt); rt = setTimeout(() => { if (st.m && !$("#result").hidden) { drawAll(); window.SCANSHEET.redraw(); place(); } }, 120); };
  addEventListener("resize", redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  if (local) window.__scan = { st, scan, openFile, start, stop };
})();
