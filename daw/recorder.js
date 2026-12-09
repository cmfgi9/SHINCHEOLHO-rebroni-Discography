// Rebroni Light DAW — 마이크 녹음 (허밍·내레이션·목소리)
// - 음악 녹음이므로 브라우저의 에코 제거·잡음 억제·자동 음량을 끈다 (원음 그대로).
// - 녹음은 AudioWorklet(rec-worklet.js)이 컨텍스트 프레임 기준으로 모은다 → 재생과 같은 시계라 박자가 맞는다.
// - 지연(레이턴시) 보정: 들은 소리에 맞춰 부른 소리가 녹음되기까지 걸린 시간만큼 클립 앞부분을 건너뛴다(비파괴, offset).
//   값은 [지연 측정](헤드폰을 마이크에 대고 딸깍 소리 녹음) 또는 브라우저가 알려 주는 추정값을 쓴다.
// 녹음한 소리는 서버로 보내지 않는다. 원본은 IndexedDB(rebroni-daw)에 WAV로 보관.

export class Recorder {
  constructor(engine) {
    this.engine = engine;
    this.node = null;
    this.stream = null;
    this.onLevel = null;
    this.chunks = [];
    this._resolve = null;
    this._module = false;
  }

  get ready() { return !!this.node; }

  async open(deviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("이 브라우저는 마이크 녹음을 지원하지 않습니다.");
    const ctx = this.engine.ensure();
    if (ctx.state !== "running") await ctx.resume();
    this.close();
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (deviceId) audio.deviceId = { exact: deviceId };
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    if (!this._module) { await ctx.audioWorklet.addModule("rec-worklet.js?v=1"); this._module = true; }
    this.stream = stream;
    this.src = ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(ctx, "rec-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    // 출력은 쓰지 않지만 그래프에 이어 두어야 처리가 계속된다
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.src.connect(this.node).connect(this.sink).connect(ctx.destination);
    // 소프트웨어 모니터(내 목소리 듣기) — 지연이 있어 기본은 끔. 마이크의 헤드폰 단자(직접 모니터)를 권장
    this.mon = ctx.createGain();
    this.mon.gain.value = 0;
    this.src.connect(this.mon).connect(ctx.destination);
    this.node.port.onmessage = (e) => {
      const m = e.data;
      if (m.peak != null && this.onLevel) this.onLevel(m.peak);
      if (m.chunk) {
        if (m.chunk.length) this.chunks.push(m.chunk);
        if (m.done && this._resolve) { const r = this._resolve; this._resolve = null; r(); }
      }
    };
    const tr = stream.getAudioTracks()[0];
    this.label = tr ? tr.label : "";
    this.settings = tr && tr.getSettings ? tr.getSettings() : {};
    tr && tr.addEventListener("ended", () => this.close());
  }

  setMonitor(on) {
    if (this.mon) this.mon.gain.setTargetAtTime(on ? 1 : 0, this.engine.ctx.currentTime, 0.02);
  }

  // 브라우저가 알려 주는 값으로 추정한 왕복 지연(초)
  estimateLatency() {
    const ctx = this.engine.ctx;
    const inLat = (this.settings && this.settings.latency) || 0;
    return (ctx ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0) + inLat;
  }

  // 컨텍스트 시각 at부터 모으기 시작
  begin(at) {
    this.chunks = [];
    this.node.port.postMessage({ cmd: "start", frame: Math.round(at * this.engine.ctx.sampleRate) });
  }

  // 멈추고 모은 샘플(Float32Array, 모노)을 돌려준다
  end() {
    return new Promise((res) => {
      this._resolve = () => {
        const n = this.chunks.reduce((s, c) => s + c.length, 0);
        const out = new Float32Array(n);
        let o = 0;
        for (const c of this.chunks) { out.set(c, o); o += c.length; }
        this.chunks = [];
        res(out);
      };
      this.node.port.postMessage({ cmd: "stop" });
    });
  }

  close() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    [this.src, this.node, this.sink, this.mon].forEach((n) => { try { n && n.disconnect(); } catch (e) { /* 이미 끊김 */ } });
    this.stream = this.src = this.node = this.sink = this.mon = null;
  }

  // 지연 측정: 딸깍 소리 8번을 내보내며 녹음하고, 들어온 시각과의 차이(중앙값)를 잰다.
  // 헤드폰을 마이크 가까이에 대거나 스피커로 측정한다. 반환 { sec, hits, spread }
  async measureLatency() {
    const ctx = this.engine.ctx, sr = ctx.sampleRate;
    const t0 = ctx.currentTime + 0.2;
    const times = Array.from({ length: 8 }, (_, k) => t0 + 0.35 + k * 0.4);
    const burst = ctx.createBuffer(1, Math.round(sr * 0.003), sr);
    const bd = burst.getChannelData(0);
    for (let i = 0; i < bd.length; i++) bd[i] = (i % 2 ? -1 : 1) * 0.9 * (1 - i / bd.length);
    this.begin(t0);
    for (const at of times) {
      const s = ctx.createBufferSource();
      s.buffer = burst;
      s.connect(ctx.destination);
      s.start(at);
    }
    await new Promise((r) => setTimeout(r, (times[times.length - 1] - ctx.currentTime + 0.45) * 1000));
    const x = await this.end();
    // 잡음 바닥: 첫 딸깍 전 0.3초
    let noise = 0;
    for (let i = 0; i < Math.min(x.length, Math.round(0.3 * sr)); i++) noise = Math.max(noise, Math.abs(x[i]));
    const hits = [];
    for (const at of times) {
      const e = Math.round((at - t0) * sr), w = Math.round(0.35 * sr);
      let mx = 0;
      for (let i = e; i < Math.min(x.length, e + w); i++) mx = Math.max(mx, Math.abs(x[i]));
      if (mx < Math.max(noise * 4, 0.02)) continue;
      const th = mx * 0.5;
      for (let i = e; i < Math.min(x.length, e + w); i++) if (Math.abs(x[i]) >= th) { hits.push((i - e) / sr); break; }
    }
    if (hits.length < 5) return { sec: null, hits: hits.length, spread: null };
    hits.sort((a, b) => a - b);
    const med = hits[Math.floor(hits.length / 2)];
    const near = hits.filter((h) => Math.abs(h - med) < 0.01);
    const spread = near.length ? near[near.length - 1] - near[0] : null;
    return { sec: near.length >= 5 ? med : null, hits: near.length, spread };
  }
}

// 모노 Float32 → AudioBuffer
export function toBuffer(ctx, data) {
  const b = ctx.createBuffer(1, Math.max(1, data.length), ctx.sampleRate);
  b.copyToChannel(data, 0);
  return b;
}
