/* Rebroni 음원 스캐너 — 잰 값을 사람이 읽을 말로
 * music(A)    : 빛의 악보 분석(../lumen/analysis.js + form.js)에서 빠르기·조성·화음·멜로디·구성을 간추린다
 * findings()  : 살펴볼 점. 고칠 곳을 찾는 것이 목적이고, 누가(사람·AI) 만든 소리인지는 판단하지 않는다
 * report()    : 텍스트 리포트
 */
(function (root) {
  "use strict";

  const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
  const KO = { C: "다", D: "라", E: "마", F: "바", G: "사", A: "가", B: "나" };
  const num = (v, d = 1) => (isFinite(v) ? (v < 0 && +v.toFixed(d) !== 0 ? "−" : "") + Math.abs(v).toFixed(d) : "—");
  const time = (s) => { s = Math.max(0, isFinite(s) ? s : 0); return Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0"); };
  const khz = (f) => (f / 1000).toFixed(1) + " kHz";
  const noteName = (m) => { const r = Math.round(m); return NAMES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1); };
  const chordName = (id) => NAMES[id % 12] + ["", "m", "7"][(id / 12) | 0];
  function keyKo(k) {
    const n = NAMES[k.tonic];
    return (n[1] === "♯" ? "올림" : n[1] === "♭" ? "내림" : "") + KO[n[0]] + (k.mode === "minor" ? "단조" : "장조");
  }
  // DJ들이 쓰는 카멜롯 표기 — 숫자가 같거나 하나 차이면 이어 틀 때 자연스럽다
  function camelot(k) {
    const t = k.mode === "minor" ? k.tonic + 3 : k.tonic;
    return (((t * 7) % 12) + 7) % 12 + 1 + (k.mode === "minor" ? "A" : "B");
  }

  // 박들을 지나는 가장 곧은 선 → 빠르기, 마디 첫 박 자리, 흔들림
  function tempo(A) {
    if (!A.hasBeat || A.beats.length < 16) return null;
    const P = 60 / A.bpm, b = A.beats, k = [0];
    for (let i = 1; i < b.length; i++) k.push(k[i - 1] + Math.max(1, Math.round((b[i] - b[i - 1]) / P)));
    const n = b.length, mk = k.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) { x += (k[i] - mk) * (b[i] - mb); y += (k[i] - mk) ** 2; }
    const step = x / y, t0 = mb - mk * step;
    const err = b.map((t, i) => Math.abs(t - t0 - k[i] * step)).sort((p, q) => p - q)[Math.floor(0.9 * (n - 1))];
    const d = Math.max(0, A.downbeat.indexOf(true)), bar = step * A.meter;
    let offset = ((t0 + k[d] * step) % bar + bar) % bar;
    if (bar - offset < 0.06) offset = 0; // 첫 박이 0초에 아주 조금 못 미친 것 — 한 마디 뒤로 밀리지 않게
    return { bpm: 60 / step, meter: A.meter, offset, steady: err < 0.06, err, conf: A.beatConf };
  }

  function music(A) {
    const grid = A.hasBeat ? { T: A.beats, down: A.downbeat, meter: A.meter, bpm: A.bpm } : null;
    const chords = root.MV.findTension(A, grid).chords, share = new Map();
    for (const c of chords) share.set(c.id, (share.get(c.id) || 0) + c.t1 - c.t0);
    const top = [...share].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, s]) => ({ name: chordName(id), share: s / A.duration }));

    const notes = A.notes, sung = notes.reduce((s, n) => s + n.t1 - n.t0, 0);
    let mel = null;
    if (sung > 5 && notes.length > 10) {
      const byPitch = new Map();
      for (const n of notes) { const m = Math.round(n.midi); byPitch.set(m, (byPitch.get(m) || 0) + n.t1 - n.t0); }
      const sorted = [...byPitch].sort((a, b) => a[0] - b[0]);
      // 잘못 들은 몇 음에 끌려가지 않게, 길이로 따져 아래위 2%는 뺀 음역
      const at = (q) => { let s = 0; for (const [m, d] of sorted) { s += d; if (s >= q * sung) return m; } return sorted[sorted.length - 1][0]; };
      const lo = at(0.02), hi = at(0.98);
      mel = { lo, hi, most: sorted.reduce((a, b) => (b[1] > a[1] ? b : a))[0], span: hi - lo, count: notes.length, share: sung / A.duration };
    }
    // 되돌아오지만 멜로디가 거의 없는 묶음(같은 도입과 끝맺음 등)은 후렴이라 부르지 않는다
    const ch = A.sections.filter((s) => s.chorus), len = ch.reduce((s, c) => s + c.t1 - c.t0, 0);
    const sungIn = ch.reduce((s, c) => s + notes.reduce((q, n) => q + Math.max(0, Math.min(n.t1, c.t1) - Math.max(n.t0, c.t0)), 0), 0);
    const sections = mel && len && sungIn / len < 0.4 * mel.share ? A.sections.map((s) => Object.assign({}, s, { chorus: false })) : A.sections;
    return {
      tempo: tempo(A), key: A.key, keyKo: keyKo(A.key), camelot: camelot(A.key), chords, top, mel,
      sections, changes: A.duration > 0 ? ((chords.length - 1) / A.duration) * 60 : 0,
    };
  }
  const sectionName = (s) => (s.chorus ? "후렴" : s.label);

  // 저역은 50Hz부터: 그 아래는 기준 곡선보다 실제 곡이 늘 적어서(발매곡 16곡 중앙값 −6dB) 넣으면 모든 곡이 "저역 부족"이 된다
  const REGIONS = [
    [50, 125, "저역(킥·베이스)"], [160, 500, "중저역(따뜻함·탁함)"], [630, 2000, "중역(목소리·악기 몸통)"],
    [2500, 6300, "선명도 대역"], [8000, 16000, "공기감(높은 고역)"],
  ];
  function balance(an) {
    const D = root.RDSP, diff = D.curveDiff(an.spec.mid, D.moodCurve(D.MOODS.balanced.slope));
    return REGIONS.map(([lo, hi, name]) => {
      const v = diff.filter((d, i) => D.THIRD[i] >= lo && D.THIRD[i] <= hi && isFinite(d));
      return { name, db: v.length ? -v.reduce((a, b) => a + b, 0) / v.length : 0 }; // + = 기준보다 많음
    });
  }

  /* → [{ lv: 'bad'|'warn'|'info'|'ok', title, text, t?(들어 볼 자리) 또는 ts?(여러 자리), fix?: 'mastering'|'edit' }] */
  function findings(file, m, flaws) {
    const { an, time: T, clip, spec } = m, out = [], add = (lv, title, text, o) => out.push(Object.assign({ lv, title, text }, o));
    const I = an.loud.integrated;

    if (clip.count >= 3) add(clip.count >= 30 ? "bad" : "warn", `소리가 눌려 깎인 곳 ${clip.count >= 400 ? "400곳 이상" : clip.count + "곳"}`,
      "파형의 꼭대기가 납작하게 잘려 있습니다(클리핑). 지직거림이 들리면 마스터링 전 믹스에서 음량을 낮춰 다시 뽑는 것이 가장 좋습니다.", { t: clip.times[0] });
    if (an.tp > 0) add("warn", `트루 피크 ${num(an.tp)} dBTP`, file.lossy ? "압축을 풀 때 상한(0)을 넘는 파일입니다. 다음에 마스터링할 때 상한을 −1 dBTP로 낮추면 안전합니다." : "스트리밍용으로 바뀔 때 넘쳐서 찌그러질 수 있습니다. 상한을 −1 dBTP로 맞추세요.", { fix: "mastering" });
    else if (an.tp > -0.5) add("info", `트루 피크 ${num(an.tp)} dBTP`, "여유가 거의 없습니다. 스트리밍 배포용이라면 −1 dBTP가 안전합니다.", { fix: "mastering" });

    if (an.plr < 8) add("warn", `음량이 많이 눌려 있음 (PLR ${num(an.plr)} dB)`, "큰 소리와 평균 소리의 차이가 작아 타격감이 줄고 오래 들으면 피곤할 수 있습니다.", { fix: "mastering" });
    if (I > -9) add("info", `꽤 큰 음원 (${num(I)} LUFS)`, "대부분의 스트리밍 서비스는 이 곡을 줄여서 틉니다. 크게 만든 이점은 없고 눌린 소리만 남을 수 있습니다.", { fix: "mastering" });
    else if (I < -20) add("info", `조용한 음원 (${num(I)} LUFS)`, "다른 곡과 이어 들으면 작게 들릴 수 있습니다. 의도한 것이 아니라면 음량을 올려 주세요.", { fix: "mastering" });

    if (spec.cutoff && spec.cutoff < 18500) add(file.lossy === false ? "warn" : "info", `고음이 ${khz(spec.cutoff)}에서 끊김`,
      file.lossy === false
        ? `${file.format} 파일이지만 그 위의 소리가 없습니다. 압축 음원에서 바꾼 파일이거나, 만들 때부터 고음이 비어 있던 소리일 수 있습니다. 원본 파일이 따로 있는지 확인해 보세요.`
        : "압축하면서 높은 고음이 잘렸습니다. 마스터링에는 압축 전 WAV를 쓰는 것이 좋습니다.");
    if (file.rate > 50000 && spec.cutoff && spec.cutoff < 23000) add("info", `${khz(file.rate)} 파일이지만 실제 소리는 ${khz(spec.cutoff)}까지`, "높은 표본화율로 바꾸기만 한 파일일 수 있습니다. 용량만 커지고 소리는 달라지지 않습니다.");

    if (flaws) {
      const early = (list) => list.slice(0, 3).map((s) => s.t).sort((a, b) => a - b), H = flaws.holes;
      if (H.wide) add(file.lossy === false ? "warn" : "info", `고음이 군데군데 빠져 있음 (곡의 ${Math.round(H.share * 100)}%)`,
        "센 압축을 거친 음원에서 흔한 손상으로, 고음이 거칠게 스치거나 보글거리는 소리로 들릴 수 있습니다. " + (file.lossy === false ? `${file.format} 파일이지만 압축 음원에서 바꾼 것일 수 있으니 원본을 찾아보세요.` : "마스터링에는 압축 전 WAV를 쓰는 것이 좋습니다."), { ts: early(H.spots) });
      else if (H.spots.length) add("info", `고음이 거칠게 들릴 수 있는 곳 ${H.spots.length}곳`, "고음 일부가 잘게 빠져 있습니다. 스치거나 보글거리는 소리가 나는지 들어 보세요. 효과음이나 편곡 때문일 수도 있습니다.", { ts: early(H.spots) });
      const ring = flaws.rings.filter((r) => !r.harmonic);
      if (ring.length) add("info", `금속성 울림이 의심되는 곳 ${ring.length}곳`,
        `${[...new Set(ring.slice(0, 3).map((r) => khz(r.f)))].join(", ")} 자리가 3초쯤 꺼지지 않고 솟아 있습니다. 귀에 거슬리는지 들어 보세요. 종·심벌·신스처럼 원래 그런 소리일 수도 있습니다. 내 파일이면 Mastering의 ‘울림’ 탭에서 이 자리만 줄일 수 있습니다.`, { ts: early(ring) });
    }

    if (m.dualMono) add("info", "좌우가 똑같은 모노 음원", "스테레오 파일이지만 두 채널의 소리가 같습니다.");
    else {
      if (T.worst.corr < -0.2) add("warn", `좌우가 서로 지우는 곳 (상관 ${num(T.worst.corr, 2)})`, "휴대폰·스마트 스피커처럼 모노로 들으면 이 부분의 소리가 작아지거나 사라질 수 있습니다.", { t: T.worst.t, fix: "mastering" });
      if (an.spec.lowSideDb > -12) add("warn", "저음이 좌우로 퍼져 있음", "150Hz 아래의 킥·베이스는 가운데 모아야 단단하게 들립니다. Mastering의 ‘저역 모노화’로 고칠 수 있습니다.", { fix: "mastering" });
      if (Math.abs(T.balance) > 1.5) add("info", `${T.balance > 0 ? "왼쪽" : "오른쪽"}이 ${num(Math.abs(T.balance))} dB 더 큼`, "의도한 배치가 아니라면 좌우 균형을 맞춰 주세요.", { fix: "edit" });
    }

    for (const b of balance(an)) if (Math.abs(b.db) >= 5) add("info", `${b.name}이 ${b.db > 0 ? "많은" : "적은"} 편 (${b.db > 0 ? "+" : "−"}${Math.abs(b.db).toFixed(1)} dB)`,
      "무난한 균형을 기준으로 견준 값입니다. 장르의 색깔이면 그대로 두어도 됩니다.", { fix: "mastering" });

    if (T.endDb > -34 && T.tail < 0.05) add("warn", "끝이 갑자기 끊김", "마지막 소리가 아직 울리는 중에 파일이 끝납니다. 짧은 페이드아웃을 넣으면 자연스럽습니다.", { t: Math.max(0, an.duration - 4), fix: "edit" });
    if (T.head > 1.5) add("info", `앞에 ${T.head.toFixed(1)}초 무음`, "곡이 늦게 시작하는 느낌을 줄 수 있습니다.", { t: 0, fix: "edit" });
    if (T.tail > 5) add("info", `뒤에 ${T.tail.toFixed(1)}초 무음`, "다음 곡으로 넘어가기 전 공백이 길어집니다.", { t: Math.max(0, an.duration - T.tail - 2), fix: "edit" });
    if (T.gaps.length) add("info", `중간 무음 ${T.gaps.length}곳`, "의도한 쉼인지 들어 보세요.", { t: Math.max(0, T.gaps[0].t0 - 1.5), fix: "edit" });
    if (T.dc > 0.003) add("info", "파형이 한쪽으로 치우침(직류 성분)", "들리지는 않지만 음량 여유를 깎습니다. Mastering의 25Hz 아래 정리로 없어집니다.", { fix: "mastering" });

    const rank = { bad: 0, warn: 1, info: 2 };
    out.sort((a, b) => rank[a.lv] - rank[b.lv]);
    if (!out.some((f) => f.lv !== "info")) out.unshift({ lv: "ok", title: "눈에 띄는 문제 없음", text: "클리핑·넘침·위상·끊김을 살펴봤지만 바로 고쳐야 할 곳은 없습니다." });
    return out;
  }

  const wide = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/;
  const pad = (t, n) => t + " ".repeat(Math.max(1, n - [...t].reduce((a, c) => a + (wide.test(c) ? 2 : 1), 0)));
  // groups = 화면과 같은 속성 표 [{ title, rows: [[이름, 값, 설명]] }]
  function report(name, groups, finds, mus) {
    const L = ["Rebroni Sound Scan · 음원 스캔 리포트", "=".repeat(48), `음원 : ${name}`, `일시 : ${new Date().toLocaleString()}`, ""];
    for (const g of groups) { L.push(`[${g.title}]`); for (const [k, v] of g.rows) L.push(pad(k, 22) + v); L.push(""); }
    if (mus) {
      L.push("[구성 — 추정]");
      for (const s of mus.sections) L.push(pad(`${time(s.t0)}–${time(s.t1)}`, 14) + sectionName(s) + (s.climax ? " (가장 센 곳)" : ""));
      L.push("");
    }
    L.push("[살펴볼 점]");
    for (const f of finds) L.push(`- ${f.title}${f.ts && f.ts.length ? ` [${f.ts.map(time).join(", ")}]` : f.t != null ? ` [${time(f.t)}]` : ""}\n  ${f.text}`);
    L.push("", "빠르기·조성·화음·멜로디·구성은 소리를 듣고 추정한 값입니다.", "music.rebroni.com/scan — 음원은 기기 밖으로 전송되지 않았습니다.");
    return L.join("\n");
  }

  root.SCANF = { music, findings, report, balance, sectionName, noteName, chordName, keyKo, num, time, khz };
})(typeof self !== "undefined" ? self : this);
