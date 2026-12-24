/* Rebroni 음원 스캐너 Worker — 소리 측정을 화면과 분리된 스레드에서 실행합니다.
 * 먼저 잰 값(done)을 보내고, 시간이 더 걸리는 고음 결함 찾기(flaws)는 이어서 따로 보냅니다. */
importScripts("../mastering/dsp.js?v=1", "measure.js?v=2", "flaws.js?v=2");

self.onmessage = (e) => {
  const { id, chs, fs } = e.data;
  try {
    const m = SCANM.measure(chs, fs, (p) => self.postMessage({ type: "progress", id, p }));
    self.postMessage({ type: "done", id, m }, [m.spec.img.buffer, m.wave.peak.buffer, m.wave.rms.buffer]);
    let x = null; // 실패해도 앞의 결과는 그대로 쓴다
    try { x = SCANX.find(chs, fs, m.spec.cutoff); } catch (err) { console.error("[scan] 고음 결함", err); }
    self.postMessage({ type: "flaws", id, x });
  } catch (err) {
    self.postMessage({ type: "error", id, message: String((err && err.message) || err) });
  }
};
