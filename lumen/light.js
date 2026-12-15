/* Lumen Score — 빛 파일: 발매곡을 미리 들어 둔 분석
 * 듣는 사람이 곡을 열 때 음원을 통째로 받아 듣지 않고, 이 작은 파일로 바로 그림을 그린다.
 * 놓는 곳: admin이 음원을 올릴 때 만들어 R2 lumen/에 올린 것(트랙의 light) → 없으면 저장소 lumen/light/{앨범-번호}.lum(make.html).
 * 만들기(MV.buildLight — admin·make.html)와 읽기(빛의 악보)가 모두 이 파일을 쓴다. 듣는 사람과 같은 길: decodeAudioData 48kHz → MV.analyze.
 *
 * 파일 = gzip( 'LUM1' + 머리 길이(u32) + 머리 JSON + 채널들 )
 *  채널은 0~1 값을 1바이트(음높이는 2바이트)로, 앞 값과의 차이로 적어 잘 줄어든다.
 *  그림에 쓰는 것만 담는다(A.light = true). 박을 손으로 고치거나 스템을 넣을 때는 그때 원곡을 통째로 듣는다 */
(function (root) {
  'use strict';
  const MV = (root.MV = root.MV || {});
  const MAGIC = 'LUM1', VER = 1;
  // 강약 격자(fpsO) 위 0~1 값들. dyn·energy는 dynRaw에서 다시 만든다(분석과 같은 식)
  const ON_O = ['dynRaw', 'bass', 'treble', 'bright', 'build', 'tension'];
  const r4 = (v) => Math.round(v * 1e4) / 1e4, r3 = (v) => Math.round(v * 1e3) / 1e3;
  const ev = (list) => (list || []).map((e) => [r4(e.t), r3(e.s)]);
  const unEv = (list) => list.map(([t, s]) => ({ t, s }));

  /* ---------- 채널 ---------- */
  function u8Of(arr, L = 255, stride = 1, offset = 0, n = arr.length) { // 0~1 → 0~L, 앞 값과의 차이
    const out = new Uint8Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const v = arr[i * stride + offset], q = v > 0 ? (v >= 1 ? L : Math.round(v * L)) : 0;
      out[i] = (q - prev) & 255;
      prev = q;
    }
    return out;
  }
  function fromU8(bytes, L = 255, out = new Float32Array(bytes.length), stride = 1, offset = 0) {
    let q = 0;
    for (let i = 0; i < bytes.length; i++) { q = (q + bytes[i]) & 255; out[i * stride + offset] = q / L; }
    return out;
  }
  function u16Pitch(pitch) { // 음높이(반음, NaN = 노래 없음) → 1/100 반음, 0 = 없음
    const out = new Uint8Array(pitch.length * 2);
    let prev = 0;
    for (let i = 0; i < pitch.length; i++) {
      const m = pitch[i], q = Number.isNaN(m) ? 0 : Math.max(1, Math.min(65535, Math.round(m * 100)));
      const d = (q - prev) & 65535;
      out[2 * i] = d & 255; out[2 * i + 1] = d >> 8;
      prev = q;
    }
    return out;
  }
  function fromU16Pitch(bytes) {
    const n = bytes.length >> 1, out = new Float32Array(n);
    let q = 0;
    for (let i = 0; i < n; i++) { q = (q + bytes[2 * i] + (bytes[2 * i + 1] << 8)) & 65535; out[i] = q ? q / 100 : NaN; }
    return out;
  }

  /* ---------- 담기 ---------- */
  // meta = { id, src(음원 주소), title } — src가 바뀌면(음원을 새로 올리면) 이 파일은 쓰지 않는다
  MV.packLight = function (A, meta) {
    const nO = A.dynRaw.length, nP = A.pitch.length;
    const parts = [];
    const chans = [];
    const add = (k, bytes, L = 255) => { chans.push([k, bytes.length, L]); parts.push(bytes); };
    for (const k of ON_O) add(k, u8Of(A[k]));
    add('pitch', u16Pitch(A.pitch), 0);
    add('conf', u8Of(A.conf));
    // 화음: 음마다 한 줄씩(시간 순서 — 이웃이 비슷해 잘 줄어든다), 64단계면 그림에서는 구별되지 않고 파일은 2/3
    for (let p = 0; p < 12; p++) add('chroma' + p, u8Of(A.chroma, 63, 12, p, nP), 63);
    add('overview', u8Of(A.overview));
    const head = {
      v: VER, id: meta.id, src: meta.src, title: meta.title || '',
      duration: A.duration, fpsO: A.fpsO, offO: A.offO, fpsP: A.fpsP, offP: A.offP, nO, nP,
      key: A.key, pitchRange: A.pitchRange.map(r4),
      notes: A.notes.map((n) => [r4(n.t0), r4(n.t1), r4(n.midi), r3(n.conf), r3(n.vel)]),
      phrases: A.phrases.map((p) => [r4(p.t0), r4(p.t1)]),
      kick: ev(A.kick), snare: ev(A.snare), hat: ev(A.hat),
      bpm: A.bpm, beats: A.beats.map(r4), downbeat: A.downbeat.map((d) => (d ? 1 : 0)), meter: A.meter,
      hasBeat: A.hasBeat, beatConf: r3(A.beatConf), barConf: r3(A.barConf),
      sections: A.sections, drops: ev(A.drops), releases: ev(A.releases),
      chans,
    };
    const json = new TextEncoder().encode(JSON.stringify(head, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e5) / 1e5 : v)));
    const total = 8 + json.length + parts.reduce((s, b) => s + b.length, 0), out = new Uint8Array(total);
    for (let i = 0; i < 4; i++) out[i] = MAGIC.charCodeAt(i);
    new DataView(out.buffer).setUint32(4, json.length, true);
    out.set(json, 8);
    let o = 8 + json.length;
    for (const b of parts) { out.set(b, o); o += b.length; }
    return out; // 이것을 gzip으로 줄여 파일로 둔다
  };

  /* ---------- 만들기 ---------- */
  // FNV-1a 32비트 → 36진수 (파일 지문, 캐시를 넘기는 ?v=)
  MV.lightHash = function (bytes) {
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  };
  const gzip = async (raw) => new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  // 음원 바이트(ArrayBuffer) → { gz: 파일 바이트, A: 분석, v: 지문, d: 길이(초, 1/1000) }. meta = { id, src, title }. analysis.js·form.js가 먼저 있어야 한다
  MV.buildLight = async function (bytes, meta, onProgress) {
    const buf = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes);
    const A = await MV.analyze(buf, onProgress);
    const gz = await gzip(MV.packLight(A, meta));
    return { gz, A, v: MV.lightHash(gz), d: Math.round(A.duration * 1000) / 1000 };
  };

  /* ---------- 읽기 ---------- */
  // raw = gzip을 푼 바이트. 머리만 볼 때는 headOnly
  MV.readLightHead = function (raw) {
    const s = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
    if (s !== MAGIC) throw new Error('빛 파일이 아님');
    const len = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + len)));
    if (head.v !== VER) throw new Error('빛 파일 판이 다름');
    return { head, at: 8 + len };
  };
  MV.unpackLight = function (raw) {
    const { head: H, at } = MV.readLightHead(raw), I = MV.analysisInternals;
    const ch = {}, lv = {};
    let o = at;
    for (const [k, n, L] of H.chans) { ch[k] = raw.subarray(o, o + n); lv[k] = L; o += n; }
    if (o !== raw.length) throw new Error('빛 파일 길이가 맞지 않음');
    const A = {
      light: true, src: H.src,
      duration: H.duration, fpsO: H.fpsO, offO: H.offO, fpsP: H.fpsP, offP: H.offP,
      key: H.key, pitchRange: H.pitchRange,
      notes: H.notes.map(([t0, t1, midi, conf, vel]) => ({ t0, t1, midi, conf, vel })),
      phrases: H.phrases.map(([t0, t1]) => ({ t0, t1 })),
      kick: unEv(H.kick), snare: unEv(H.snare), hat: unEv(H.hat),
      bpm: H.bpm, beats: H.beats, downbeat: H.downbeat.map(Boolean), meter: H.meter,
      hasBeat: H.hasBeat, beatConf: H.beatConf, barConf: H.barConf, byHand: false,
      sections: H.sections, drops: unEv(H.drops), releases: unEv(H.releases),
    };
    for (const k of ON_O) A[k] = fromU8(ch[k], lv[k]);
    A.pitch = fromU16Pitch(ch.pitch);
    A.conf = fromU8(ch.conf, lv.conf);
    A.chroma = new Float32Array(H.nP * 12);
    for (let p = 0; p < 12; p++) fromU8(ch['chroma' + p], lv['chroma' + p], A.chroma, 12, p);
    A.overview = fromU8(ch.overview, lv.overview);
    // 분석과 같은 식으로: 강약(빠르게 오르고 0.25초에 걸쳐 내려옴)·1.5초 평균 에너지
    A.dyn = I.envelope(A.dynRaw, A.fpsO, 0.02, 0.25);
    A.energy = I.movingAvg(A.dynRaw, Math.round(1.5 * A.fpsO));
    return A;
  };
})(typeof window !== 'undefined' ? window : globalThis);
