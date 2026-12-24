// Rebroni Light DAW — ZIP 묶기 (압축 없이 담기만 한다: 음원은 줄지 않고, 원본 바이트가 그대로 남는다)
// 파일은 Blob째 이어 붙이므로 큰 음원도 메모리에는 하나씩만 올라간다.
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const hex = (ab) => Array.from(new Uint8Array(ab), (b) => b.toString(16).padStart(2, "0")).join("");

// 압축 파일 안에서 쓸 이름 — 윈도우에서 못 쓰는 글자를 바꾸고 길이를 줄인다
export const zipName = (s) => (String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim().slice(0, 100).replace(/[. ]+$/, "") || "이름 없음");

export class Zip {
  constructor() { this.parts = []; this.dir = []; this.at = 0; this.names = new Set(); }
  // path = "폴더/이름.확장자" → 겹치면 (2), (3)…을 붙인다. hash면 SHA-256도 구한다. { path, size, sha }
  async add(path, data, { time = Date.now(), hash = false } = {}) {
    const m = /^(.*?)(\.[^./]*)?$/.exec(path);
    for (let n = 2; this.names.has(path.toLowerCase()); n++) path = `${m[1]} (${n})${m[2] || ""}`;
    this.names.add(path.toLowerCase());
    const blob = data instanceof Blob ? data : new Blob([data]);
    const buf = await blob.arrayBuffer();
    const size = buf.byteLength, crc = crc32(new Uint8Array(buf));
    const sha = hash ? hex(await crypto.subtle.digest("SHA-256", buf)) : "";
    const name = new TextEncoder().encode(path);
    if (this.at + size + name.length + 30 > 0xffffffff - 1e6) throw new Error("묶을 파일이 4GB를 넘습니다. AI 스템 원본을 빼고 다시 해 주세요.");
    const d = new Date(time);
    const dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosD = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const head = (central) => {
      const v = new DataView(new ArrayBuffer(central ? 46 : 30));
      let o = 0;
      const u16 = (x) => { v.setUint16(o, x, true); o += 2; }, u32 = (x) => { v.setUint32(o, x, true); o += 4; };
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(dosT); u16(dosD); u32(crc); u32(size); u32(size); u16(name.length); u16(0); // 0x0800 = 이름이 UTF-8
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(this.at); }
      return v.buffer;
    };
    this.dir.push(head(true), name);
    this.parts.push(head(false), name, blob);
    this.at += 30 + name.length + size;
    return { path, size, sha };
  }
  finish() {
    const n = this.dir.length / 2, dirSize = this.dir.reduce((s, x) => s + x.byteLength, 0);
    const v = new DataView(new ArrayBuffer(22));
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, n, true); v.setUint16(10, n, true);
    v.setUint32(12, dirSize, true); v.setUint32(16, this.at, true);
    return new Blob([...this.parts, ...this.dir, v.buffer], { type: "application/zip" });
  }
}
