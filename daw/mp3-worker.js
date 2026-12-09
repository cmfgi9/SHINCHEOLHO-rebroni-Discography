// Rebroni Light DAW — MP3 인코딩 Worker (LAME: vendor/lamejs.iife.js, LGPL-3.0, 수정 없이 별도 파일로 사용)
importScripts("vendor/lamejs.iife.js?v=1");

onmessage = (e) => {
  try {
    const { left, right, sampleRate, kbps } = e.data;
    const enc = new lamejs.Mp3Encoder(2, sampleRate, kbps);
    const BLOCK = 1152 * 20;
    const l16 = new Int16Array(BLOCK), r16 = new Int16Array(BLOCK);
    const parts = [];
    const n = left.length;
    let lastReport = 0;
    for (let i = 0; i < n; i += BLOCK) {
      const m = Math.min(BLOCK, n - i);
      for (let k = 0; k < m; k++) {
        const a = Math.max(-1, Math.min(1, left[i + k])), b = Math.max(-1, Math.min(1, right[i + k]));
        l16[k] = a < 0 ? a * 32768 : a * 32767;
        r16[k] = b < 0 ? b * 32768 : b * 32767;
      }
      const out = enc.encodeBuffer(l16.subarray(0, m), r16.subarray(0, m));
      if (out.length) parts.push(new Uint8Array(out));
      if (i - lastReport > sampleRate * 5) { lastReport = i; postMessage({ progress: i / n }); }
    }
    const end = enc.flush();
    if (end.length) parts.push(new Uint8Array(end));
    postMessage({ progress: 1 });
    postMessage({ blob: new Blob(parts, { type: "audio/mpeg" }) });
  } catch (err) {
    postMessage({ error: String((err && err.message) || err) });
  }
};
