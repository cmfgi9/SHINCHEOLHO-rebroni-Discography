/* Rebroni 음원 스캐너 Worker — 소리 측정을 화면과 분리된 스레드에서 실행합니다. */
importScripts("../mastering/dsp.js?v=1", "measure.js?v=1");

self.onmessage = (e) => {
  const { id, chs, fs } = e.data;
  try {
    const m = SCANM.measure(chs, fs, (p) => self.postMessage({ type: "progress", id, p }));
    self.postMessage({ type: "done", id, m }, [m.spec.img.buffer, m.wave.peak.buffer, m.wave.rms.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", id, message: String((err && err.message) || err) });
  }
};
