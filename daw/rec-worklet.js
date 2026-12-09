// Rebroni Light DAW — 마이크 녹음 AudioWorklet
// 입력을 모노로 섞어 지정한 프레임(start)부터 모은다. 48000프레임마다 메인 스레드로 넘기고(transfer),
// 약 50ms마다 입력 피크를 알린다(입력 레벨 표시용).
class RecCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rec = false;
    this.start = 0;
    this.block = new Float32Array(48000);
    this.fill = 0;
    this.peak = 0;
    this.peakN = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.cmd === "start") { this.rec = true; this.start = m.frame; this.fill = 0; }
      else if (m.cmd === "stop") {
        this.rec = false;
        this.port.postMessage({ chunk: this.block.slice(0, this.fill), done: true });
        this.fill = 0;
      }
    };
  }

  process(inputs) {
    const inp = inputs[0];
    const n = inp && inp[0] ? inp[0].length : 128;
    if (inp && inp.length) {
      const chs = inp.length;
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let c = 0; c < chs; c++) v += inp[c][i];
        v /= chs;
        const a = v < 0 ? -v : v;
        if (a > this.peak) this.peak = a;
        if (this.rec && currentFrame + i >= this.start) {
          this.block[this.fill++] = v;
          if (this.fill === this.block.length) {
            const full = this.block;
            this.port.postMessage({ chunk: full }, [full.buffer]);
            this.block = new Float32Array(48000);
            this.fill = 0;
          }
        }
      }
    }
    this.peakN += n;
    if (this.peakN >= sampleRate / 20) {
      this.port.postMessage({ peak: this.peak });
      this.peak = 0;
      this.peakN = 0;
    }
    return true;
  }
}
registerProcessor("rec-capture", RecCapture);
