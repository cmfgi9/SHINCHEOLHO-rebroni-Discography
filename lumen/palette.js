/* Lumen Score — 배경 이미지에서 분위기·색 뽑기
 * k-means로 대표색을 찾고, 그 색상(hue)을 지킨 채 '빛나는 색'으로 밝혀 시각 기호에 쓴다.
 * 황금빛 배경 → 금·호박색 빛, 푸른 밤 → 청은빛, 무채색 → 은빛.
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return [h, s, l];
  }
  function hsl2rgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  const luma = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const mixRGB = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t].map(Math.round);
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  function kmeans(px, k) {
    const n = px.length / 3;
    const C = [];
    // 평균에서 시작해 가장 먼 점을 차례로 (maximin)
    let mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < n; i++) { mr += px[i * 3]; mg += px[i * 3 + 1]; mb += px[i * 3 + 2]; }
    C.push([mr / n, mg / n, mb / n]);
    const dmin = new Float32Array(n).fill(1e12);
    while (C.length < k) {
      const c = C[C.length - 1];
      let fi = 0, fd = -1;
      for (let i = 0; i < n; i++) {
        const d = (px[i * 3] - c[0]) ** 2 + (px[i * 3 + 1] - c[1]) ** 2 + (px[i * 3 + 2] - c[2]) ** 2;
        if (d < dmin[i]) dmin[i] = d;
        if (dmin[i] > fd) { fd = dmin[i]; fi = i; }
      }
      C.push([px[fi * 3], px[fi * 3 + 1], px[fi * 3 + 2]]);
    }
    const as = new Uint8Array(n), cnt = new Float64Array(k);
    for (let it = 0; it < 14; it++) {
      const sum = Array.from({ length: k }, () => [0, 0, 0]);
      cnt.fill(0);
      for (let i = 0; i < n; i++) {
        let bj = 0, bd = 1e12;
        for (let j = 0; j < k; j++) {
          const d = (px[i * 3] - C[j][0]) ** 2 + (px[i * 3 + 1] - C[j][1]) ** 2 + (px[i * 3 + 2] - C[j][2]) ** 2;
          if (d < bd) { bd = d; bj = j; }
        }
        as[i] = bj;
        cnt[bj]++;
        sum[bj][0] += px[i * 3]; sum[bj][1] += px[i * 3 + 1]; sum[bj][2] += px[i * 3 + 2];
      }
      for (let j = 0; j < k; j++) if (cnt[j]) C[j] = [sum[j][0] / cnt[j], sum[j][1] / cnt[j], sum[j][2] / cnt[j]];
    }
    const out = [];
    for (let j = 0; j < k; j++) if (cnt[j] > 0) out.push({ rgb: C[j].map(Math.round), w: cnt[j] / n });
    // 아주 가까운 색은 합친다
    for (let a = 0; a < out.length; a++) {
      for (let b = out.length - 1; b > a; b--) {
        const d = Math.hypot(out[a].rgb[0] - out[b].rgb[0], out[a].rgb[1] - out[b].rgb[1], out[a].rgb[2] - out[b].rgb[2]);
        if (d < 22) { out[a].w += out[b].w; out.splice(b, 1); }
      }
    }
    return out.sort((a, b) => b.w - a.w);
  }

  MV.buildPalette = function (clusters) {
    let lum = 0, sat = 0, warm = 0;
    const info = clusters.map((c) => {
      const [h, s, l] = rgb2hsl(...c.rgb);
      lum += c.w * luma(c.rgb);
      sat += c.w * s * (1 - Math.abs(2 * l - 1));
      warm += (c.w * (c.rgb[0] - c.rgb[2])) / 255;
      return { ...c, h, s, l };
    });
    // 색감 있는 색을 우선 (아주 어둡거나 하얀 색은 '빛'으로 쓰기 어렵다)
    const usable = info
      .map((c) => ({ ...c, score: c.w * (0.25 + c.s) * (c.l > 0.06 && c.l < 0.97 ? 1 : 0.2) }))
      .sort((a, b) => b.score - a.score);
    const glows = [];
    for (const c of usable) {
      if (glows.some((g) => hueDist(g.h, c.h) < 14 && Math.abs(g.s0 - c.s) < 0.25)) continue;
      const gray = c.s < 0.1;
      const s = gray ? c.s * 1.4 : clamp(Math.max(c.s * 1.12, 0.45), 0, 0.92);
      const l = clamp(0.66 + 0.08 * (1 - lum), 0.6, 0.76);
      glows.push({ h: c.h, s, l, s0: c.s, rgb: hsl2rgb(c.h, s, l) });
      if (glows.length >= 5) break;
    }
    if (!glows.length) glows.push({ h: 220, s: 0.2, l: 0.72, s0: 0.1, rgb: hsl2rgb(220, 0.2, 0.72) });
    // 이웃 색을 보태 최소 3색
    const base = glows[0];
    let add = 0;
    while (glows.length < 3) {
      const h = base.h + (add++ % 2 ? -1 : 1) * 24 * Math.ceil(add / 2);
      glows.push({ h, s: base.s * 0.9, l: base.l + 0.04, s0: base.s0, rgb: hsl2rgb(h, base.s * 0.9, base.l + 0.04) });
    }
    const primary = glows[0].rgb;
    // 강조색은 주된 색과 어울리는(색상 차 70° 이내) 색 중 가장 선명한 것 — 분위기를 깨지 않게
    const near = glows.filter((g) => hueDist(g.h, base.h) < 70 && g.s > 0.3);
    const accG = (near.length ? near : glows).slice().sort((a, b) => b.s - a.s)[0];
    const accent = hsl2rgb(accG.h, Math.min(0.95, accG.s * 1.05), 0.62);
    const highlight = hsl2rgb(base.h, Math.min(base.s * 0.55, 0.55), 0.9);
    const darkest = info.slice().sort((a, b) => luma(a.rgb) - luma(b.rgb))[0];
    const shadow = hsl2rgb(darkest.h, Math.min(darkest.s, 0.5), Math.min(darkest.l, 0.07));
    // 12음 → 팔레트 안의 그라데이션 (5도권 순서)
    const ring = glows.slice(0, 5).sort((a, b) => a.h - b.h).map((g) => g.rgb);
    const pitchColors = [];
    for (let pc = 0; pc < 12; pc++) {
      const f = (pc * 7) % 12;
      const pos = (f / 12) * ring.length, i0 = Math.floor(pos) % ring.length, i1 = (i0 + 1) % ring.length;
      pitchColors[pc] = mixRGB(ring[i0], ring[i1], pos - Math.floor(pos));
    }
    warm /= 1;
    const style = warm > 0.08 ? 'ember' : warm < -0.05 ? 'crystal' : 'dust';
    return {
      primary, accent, highlight, shadow,
      glows: glows.map((g) => g.rgb),
      pitchColors,
      swatches: info.map((c) => c.rgb),
      mood: { lum, sat, warm },
      style,
      overlay: clamp(0.28 + 0.75 * Math.max(0, lum - 0.22), 0.28, 0.7), // 밝은 이미지일수록 더 눌러야 빛이 보인다
    };
  };

  MV.extractPalette = function (img) {
    const S = 96;
    const sc = Math.min(1, S / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const w = Math.max(1, Math.round((img.naturalWidth || img.width) * sc));
    const h = Math.max(1, Math.round((img.naturalHeight || img.height) * sc));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) px.push(d[i], d[i + 1], d[i + 2]);
    return MV.buildPalette(kmeans(Float32Array.from(px), 7));
  };

  MV.defaultPalette = function () {
    return MV.buildPalette([
      { rgb: [14, 18, 38], w: 0.55 },
      { rgb: [52, 66, 120], w: 0.2 },
      { rgb: [150, 168, 220], w: 0.12 },
      { rgb: [205, 196, 235], w: 0.08 },
      { rgb: [110, 150, 190], w: 0.05 },
    ]);
  };

  MV.color = { rgb2hsl, hsl2rgb, mixRGB, luma };
})();
