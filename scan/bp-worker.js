/* Basic Pitch(Spotify, Apache-2.0) 모델 실행 — TensorFlow.js WebAssembly
 * { i, w(2초 창, 22050Hz Float32Array) } → { i, f, o }  f = 울리는 정도, o = 치는 순간 (KEEP프레임 × 88건반)
 */
"use strict";
importScripts("vendor/tf-core.es2017.min.js", "vendor/tf-converter.es2017.min.js", "vendor/tf-backend-wasm.es2017.min.js");

const N = 43844, KEEP = 142, EDGE = 15, KEYS = 88;
const base = new URL("vendor/", self.location.href).href;

// WASM 백엔드에 없는 연산은 이것 하나
tf.registerKernel({
  kernelName: "DivNoNan", backendName: "wasm",
  kernelFunc({ inputs: { a, b }, backend }) {
    const out = backend.makeOutput(tf.backend_util.assertAndGetBroadcastShape(a.shape, b.shape), "float32");
    const A = backend.typedArrayFromHeap(a), B = backend.typedArrayFromHeap(b), O = backend.typedArrayFromHeap(out);
    if (A.length !== O.length || O.length % B.length) throw new Error("DivNoNan: 예상하지 못한 모양");
    const k = O.length / B.length;
    for (let i = 0; i < O.length; i++) { const c = B[(i / k) | 0]; O[i] = c ? A[i] / c : 0; }
    return out;
  },
});

const ready = (async () => {
  tf.wasm.setWasmPaths(base);
  if (!(await tf.setBackend("wasm"))) throw new Error("이 브라우저에서는 WebAssembly를 쓸 수 없습니다.");
  await tf.ready();
  const get = async (n) => { const r = await fetch(base + "basic-pitch/" + n); if (!r.ok) throw new Error("채보 모델을 내려받지 못했습니다."); return r; };
  const j = await (await get("model.json")).json(), m = j.weightsManifest[0];
  const w = await (await get(m.paths[0])).arrayBuffer();
  return tf.loadGraphModel({ load: async () => ({ modelTopology: j.modelTopology, weightSpecs: m.weights, weightData: w, format: j.format }) });
})();
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ error: String((e && e.message) || e) }));

onmessage = async (ev) => {
  try {
    const model = await ready, { i, w } = ev.data;
    const x = tf.tensor3d(w, [1, N, 1]), r = model.execute(x, ["Identity_1", "Identity_2"]);
    const [f, o] = r.map((t) => { const d = t.dataSync().slice(EDGE * KEYS, (EDGE + KEEP) * KEYS); t.dispose(); return d; });
    x.dispose();
    postMessage({ i, f, o }, [f.buffer, o.buffer]);
  } catch (e) { postMessage({ error: String((e && e.message) || e) }); }
};
