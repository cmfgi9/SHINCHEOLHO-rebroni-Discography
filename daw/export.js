// Rebroni Light DAW — 마스터 병합(OfflineAudioContext) · WAV/MP3 인코딩 · Mastering으로 넘기기
import { buildGraph, dbToGain, projectLength } from "./engine.js?v=3";

// 프로젝트 전체를 스테레오로 렌더링한다. onProgress(0..1)
export async function renderMix(project, sources, sampleRate, onProgress) {
  project = { ...project, tracks: project.tracks.filter((t) => !t.ref) }; // 비교용 트랙은 솔로 중이어도 내보내지 않는다
  const len = projectLength(project);
  if (len <= 0) throw new Error("내보낼 클립이 없습니다.");
  const frames = Math.ceil(len * sampleRate);
  const oc = new OfflineAudioContext(2, frames, sampleRate);
  const master = oc.createGain();
  master.gain.value = dbToGain(project.master.vol);
  master.connect(oc.destination);
  buildGraph(oc, master, project, sources, 0, 0);
  // 진행률: 몇 초마다 잠깐 멈춰 알린다 (suspend가 없는 브라우저는 건너뜀)
  if (onProgress && oc.suspend) {
    const step = Math.max(2, len / 40);
    for (let t = step; t < len; t += step) {
      oc.suspend(t).then(() => { onProgress(t / len); oc.resume(); }).catch(() => {});
    }
  }
  const buf = await oc.startRendering();
  if (onProgress) onProgress(1);
  return buf;
}

export function peakOf(buf) {
  let m = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
  }
  return m;
}

// 피크가 ceilingDb를 넘으면 전체 음량을 낮춰 맞춘다 (리미터가 아닌 단순 게인 조절)
export function guardPeak(buf, ceilingDb = -1) {
  const peak = peakOf(buf), lim = dbToGain(ceilingDb);
  if (peak <= lim) return { peak, scaled: false };
  const k = lim / peak;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
  return { peak, scaled: true };
}

export function encodeWav(buf, bits = 24) {
  const chs = buf.numberOfChannels, n = buf.length, bps = bits / 8;
  const data = Array.from({ length: chs }, (_, i) => buf.getChannelData(i));
  const size = n * chs * bps;
  const ab = new ArrayBuffer(44 + size), v = new DataView(ab);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + size, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, chs, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * chs * bps, true);
  v.setUint16(32, chs * bps, true); v.setUint16(34, bits, true);
  str(36, "data"); v.setUint32(40, size, true);
  let o = 44;
  if (bits === 16) {
    for (let i = 0; i < n; i++) for (let c = 0; c < chs; c++) {
      const dither = (Math.random() - Math.random()) / 32768; // TPDF 디더
      const s = Math.max(-1, Math.min(1, data[c][i] + dither));
      v.setInt16(o, Math.round(s * 32767), true); o += 2;
    }
  } else {
    for (let i = 0; i < n; i++) for (let c = 0; c < chs; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      const x = Math.round(s * 8388607);
      v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}

// MP3는 Worker에서 LAME(lamejs)로 인코딩한다
export function encodeMp3(buf, kbps, onProgress) {
  return new Promise((res, rej) => {
    const w = new Worker("mp3-worker.js?v=1");
    const left = buf.getChannelData(0).slice();
    const right = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
    w.onmessage = (e) => {
      const m = e.data;
      if (m.progress != null && onProgress) onProgress(m.progress);
      if (m.blob) { w.terminate(); res(m.blob); }
      if (m.error) { w.terminate(); rej(new Error(m.error)); }
    };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message || "MP3 인코딩 실패")); };
    w.postMessage({ left, right, sampleRate: buf.sampleRate, kbps }, [left.buffer, right.buffer]);
  });
}

export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// 같은 사이트의 Mastering으로 음원을 넘긴다 (IndexedDB "rebroni-handoff", Mastering→Visualizer와 같은 형식)
export async function sendToMastering(blob, name) {
  const d = await new Promise((res, rej) => {
    const r = indexedDB.open("rebroni-handoff", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  await new Promise((res, rej) => {
    const t = d.transaction("files", "readwrite");
    t.objectStore("files").put({ name, blob }, "pending");
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
  location.href = "../mastering/?from=daw";
}
