/* Lumen Score — 돌아오는 빛 (구간마다 제 꽃, 화음의 모임과 퍼짐)
 * 다시 돌아오는 구간마다 그 구간의 멜로디로 꽃을 하나 만든다: 부른 높이가 꽃잎의 너비가 되고(높을수록 넓게), 좌우 대칭인 꽃잎이 겹치며 둥글게 되풀이된다.
 *  - 처음 부를 때: 노래를 따라 꽃잎이 안에서 끝으로 자라고, 구간이 끝날 때 꽃이 닫힌다
 *  - 돌아올 때: 같은 꽃이 흩어졌다 모이며 한꺼번에 피고, 노래하는 자리를 다시 밝힌다. 돌아온 횟수만큼 겹꽃이 된다
 *  - 한 번만 나오는 구간은 비워 둔다 → 꽃이 보이면 '아까 그 대목'
 * 화음이 팽팽해지면(도미넌트 등) 여러 가닥의 빛이 한 선으로 모이고, 풀리는 순간 벌어지며 꽃 모양 물결이 퍼진다.
 * 배경 그림이 있으면 가운데를 비운 화관(꽃잎 두 배)이 되어 얼굴을 덮지 않고 감싼다.
 * 모양은 곡 시각 t만으로 정해진다(이동·내보내기 모두 같은 그림).
 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const M = 28;                   // 꽃잎 반쪽(안 → 끝)을 그리는 점
  const PETALS = [5, 6, 7, 9, 4]; // 후렴은 8잎, 나머지는 나온 순서대로
  const COME = 1.4, GO = 1.6;     // 돌아오기 전에 모이는 시간, 지나간 뒤 사라지는 시간(초)

  class Motif {
    constructor() { this.A = null; this.visits = []; this.flowers = {}; }

    setAnalysis(A) {
      this.A = A;
      this.visits = [];
      this.flowers = {};
      if (!A || !A.sections) return;
      const S = A.sections, most = {};
      for (const s of S) most[s.group] = Math.max(most[s.group] || 0, s.nth);
      let order = 0;
      for (const s of S) {
        if (!(most[s.group] > 1)) continue; // 떨어져서 다시 나오는 구간만
        if (!this.flowers[s.group]) this.flowers[s.group] = this._flower(s, s.chorus ? 8 : PETALS[order++ % PETALS.length]);
        const v = this.visits[this.visits.length - 1];
        if (s.cont && v && v.g === s.group) { v.t1 = s.t1; v.parts.push(s); } // 바로 이어지는 되풀이는 한 번의 방문
        else this.visits.push({ g: s.group, t0: s.t0, t1: s.t1, nth: s.nth, chorus: s.chorus, parts: [s] });
      }
    }

    /* 꽃잎 반쪽(u: 0 = 안, 1 = 꽃잎 끝): 구간을 8~12칸으로 나눠 칸마다 부른 높이(노래가 없으면 소리의 세기)를 너비로.
     * 바탕은 연꽃잎이고 멜로디는 거기에 얹는 물결이라, 어떤 노래든 꽃으로 보인다. a = 벌어진 각(꽃잎 간격의 절반 = 1) */
    _flower(s, k) {
      const A = this.A, len = s.t1 - s.t0, n = clamp(s.bars || 8, 8, 12), raw = [];
      const notes = A.notes.filter((x) => x.t1 > s.t0 && x.t0 < s.t1);
      const ms = notes.map((x) => x.midi).sort((a, b) => a - b), lo = ms[Math.floor(ms.length * 0.08)], hi = ms[Math.floor(ms.length * 0.92)];
      for (let i = 0; i < n; i++) {
        const a = s.t0 + (i / n) * len, b = a + len / n;
        let p = 0, w = 0, e = 0, c = 0;
        for (const x of notes) { const o = Math.min(x.t1, b) - Math.max(x.t0, a); if (o > 0) { p += o * x.midi; w += o; } }
        for (let j = Math.max(0, Math.round((a - A.offO) * A.fpsO)); j < Math.min(A.dyn.length, (b - A.offO) * A.fpsO); j += 4) { e += A.dyn[j]; c++; }
        const loud = c ? e / c : 0.3, high = w > 0.15 && hi - lo > 1 ? clamp((p / w - lo) / (hi - lo), 0, 1) : -1;
        raw.push(high < 0 ? 0.15 + 0.35 * loud : 0.1 + 0.9 * high);
      }
      const at = (u) => { // 이웃한 칸을 둥글게 섞은 곡선
        let v = 0, w = 0;
        for (let i = 0; i < n; i++) { const d = (u * n - 0.5 - i) / 0.75, g = Math.exp(-0.5 * d * d); v += g * raw[i]; w += g; }
        return v / w;
      };
      const a = new Float32Array(M + 1);
      for (let i = 0; i <= M; i++) {
        const u = i / M;
        a[i] = 1.75 * Math.pow(u + 0.06, 0.55) * Math.pow(1 - u, 0.72) * (0.62 + 0.76 * at(u)) * (0.75 + 0.03 * k);
      }
      // 음표 = 꽃잎 위 이슬
      const dew = notes.filter((x) => x.t0 >= s.t0 - 0.05 && x.t0 < s.t1 - 0.05 && x.t1 - x.t0 > 0.12).sort((a, b) => b.vel * (b.t1 - b.t0) - a.vel * (a.t1 - a.t0)).slice(0, 22)
        .sort((a, b) => a.t0 - b.t0).map((x) => ({ u: clamp((x.t0 - s.t0) / len, 0, 1), v: x.vel })); // 길고 센 음 22개까지
      const cnt = new Float32Array(12);
      for (const x of notes) cnt[((Math.round(x.midi) % 12) + 12) % 12] += x.t1 - x.t0;
      return { k, a, dew, len, t0: s.t0, pc: cnt.indexOf(Math.max(...cnt)) };
    }

    // 지금 화음의 팽팽함 0~1
    tension(t) {
      const A = this.A;
      return A && A.tension ? A.tension[clamp(Math.round((t - A.offO) * A.fpsO), 0, A.tension.length - 1)] : 0;
    }

    draw(vis, t, geo, dyn) {
      const A = this.A, ctx = vis.ctx, P = vis.P;
      if (!A) return;
      const T = this.tension(t), land = vis.lift; // 소리 지형에서는 골짜기를 가리지 않게 지평선 위에 해처럼(1). 장면이 넘어가는 동안은 그 사이(0~1)
      if (land) geo = { ...geo, cy: land < 1 ? geo.cy + (geo.H * 0.32 - geo.cy) * land : geo.H * 0.32 };
      const full = Math.min(geo.W, geo.H), side = full * (land ? 1 - 0.28 * land : 1), rest = full * (vis.liftTo ? 0.72 : 1);
      // 가운데 숨: 팽팽하면 작고 밝게 모이고, 풀리면 크고 옅게 퍼진다
      const br = side * (0.5 - 0.27 * T);
      ctx.globalAlpha = (0.1 + 0.16 * T) * (0.45 + 0.75 * dyn) * (vis.bgCur >= 0 ? 0.5 : 1);
      ctx.drawImage(vis._sprite(P.primary), geo.cx - br, geo.cy - br, br * 2, br * 2);
      ctx.globalAlpha = 1;
      for (let i = 0; i < this.visits.length; i++) {
        const v = this.visits[i], back = v.nth > 1;
        if (t < v.t0 - (back ? COME : 0)) break;
        if (t < v.t1 + GO) this._bloom(vis, t, v, geo, dyn, T, side, rest);
      }
    }

    // 꽃잎 p의 반쪽(side ±1)에서 u(0~M 사이 실수) 자리 — 가운데가 (0,0), 첫 꽃잎이 위
    _at(F, p, side, x, sz) {
      const i = Math.min(M - 1, Math.floor(x)), f = x - i, r = (F.r0 + (1 - F.r0) * (x / M)) * sz;
      const th = -Math.PI / 2 + (p * 2 + side * (F.a[i] + (F.a[i + 1] - F.a[i]) * f)) * (Math.PI / F.n);
      return [Math.cos(th) * r, Math.sin(th) * r];
    }
    /* 꽃 그림 세 장을 미리 그려 둔다(매 프레임 붙이기만 — 휴대폰 부담): body 속·번짐·선, thin 선만, hot 밝은 선·이슬
     * 크기·색이 바뀔 때만 다시 만든다 */
    _images(vis, F, col, hot, size, u) {
      const dpr = vis.cv.width / vis.W, key = [col.map(Math.round), hot.map(Math.round), Math.round(size * dpr), F.r0].join();
      if (F.key === key) return F.img;
      const R = size, box = Math.ceil((R + 8 * u) * 2 * dpr), petals = [...Array(F.n).keys()];
      const sheet = (paint) => {
        const c = document.createElement('canvas');
        c.width = c.height = box;
        const g = c.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, box / 2, box / 2);
        g.globalCompositeOperation = 'lighter';
        g.lineJoin = g.lineCap = 'round';
        paint(g);
        return c;
      };
      const shape = new Path2D(), each = petals.map((p) => {
        const one = new Path2D();
        for (let i = 0; i <= M; i++) { const q = this._at(F, p, -1, i, R); i ? one.lineTo(q[0], q[1]) : one.moveTo(q[0], q[1]); }
        for (let i = M - 1; i >= 0; i--) { const q = this._at(F, p, 1, i, R); one.lineTo(q[0], q[1]); }
        shape.addPath(one);
        return one;
      });
      const stroke = (g, w, c, al) => { g.lineWidth = w * u; g.strokeStyle = rgba(c, al); g.stroke(shape); };
      F.key = key;
      F.img = {
        half: box / 2 / dpr / R, // 그림 반쪽의 크기(꽃 반지름 = 1)
        body: sheet((g) => {
          const gr = g.createRadialGradient(0, 0, R * F.r0, 0, 0, R); // 안은 비고 끝으로 갈수록 은은하게. 겹친 곳이 저절로 밝아진다
          gr.addColorStop(0, rgba(col, 0));
          gr.addColorStop(1, rgba(col, 0.17));
          g.fillStyle = gr;
          for (const one of each) g.fill(one);
          stroke(g, 7, col, 0.07);
          stroke(g, 1, col, 0.42);
        }),
        thin: sheet((g) => stroke(g, 1, col, 0.6)),
        hot: sheet((g) => {
          stroke(g, 1.5, MV.color.mixRGB(col, hot, 0.5), 0.8);
          const sp = vis._sprite(col);
          for (const d of F.dew) {
            const sz = u * (5 + 5 * d.v);
            g.globalAlpha = 0.5;
            for (const p of petals) for (const side of [-1, 1]) { const q = this._at(F, p, side, d.u * M, R); g.drawImage(sp, q[0] - sz / 2, q[1] - sz / 2, sz, sz); }
          }
        }),
      };
      return F.img;
    }

    _bloom(vis, t, v, geo, dyn, T, side, rest) {
      const ctx = vis.ctx, P = vis.P, F = this.flowers[v.g], A = this.A, back = v.nth > 1, u = geo.u;
      let part = v.parts[0];
      for (const s of v.parts) if (t >= s.t0) part = s;
      const run = t - v.t0, gone = clamp((t - v.t1) / GO, 0, 1);
      // 지금 노래하는 자리 (조금 어긋나 시작한 구간은 처음 나온 자리에 맞춰 옮긴다)
      const now = clamp((t - part.t0 + (part.shift || 0)) / F.len, 0, 1);
      const arrive = back ? smooth((run + COME) / (COME + 0.5)) : smooth(run / 0.8);
      const alpha = arrive * (1 - smooth(gone)) * (back ? 1 : 0.8);
      if (alpha <= 0.01) return;
      const pop = back && run > 0 ? Math.exp(-run * 2.2) : 0; // 돌아온 순간 활짝
      // 배경 그림이 있으면 가운데(얼굴)를 비우고 꽃잎을 두 배로 늘린 화관, 없으면 안까지 찬 꽃. 세로 화면의 화관은 화면 폭 가득
      const pic = vis.bgCur >= 0, tall = pic && geo.H > geo.W * 1.2, k = pic ? F.k * 2 : F.k;
      F.n = k;
      F.r0 = tall ? 0.64 : pic ? 0.58 : 0.3;
      const base = side * (tall ? (v.chorus ? 0.5 : 0.46) : (v.chorus ? 0.39 : 0.33) + (pic ? 0.03 : 0)); // 아래 꽃잎이 가사 줄을 덮지 않는 크기
      const size = base * (1 - 0.15 * T) * (1 + 0.1 * pop + (back ? 0.35 * (1 - arrive) : 0) + 0.25 * smooth(gone) + 0.03 * vis.motion.kick(t));
      const col = v.chorus ? P.accent : P.pitchColors[F.pc], hot = P.highlight; // 같은 구간 = 같은 색
      const img = this._images(vis, F, col, hot, (base * rest) / side, u); // 옮겨 가는 동안 크기마다 새로 그리지 않게 도착할 크기로
      const drawn = back || t > v.t1 || part !== v.parts[0] ? 1 : now; // 처음이면 부른 데까지만
      const power = alpha * (0.6 + 0.55 * dyn) * (v.chorus ? 1 : 0.8), half = Math.PI / k;

      ctx.save();
      ctx.translate(geo.cx, geo.cy);
      ctx.rotate(0.022 * vis.mt); // 아주 천천히 돈다
      // 그림 한 장을 꽃 반지름 sz로. 꽃잎은 안에서 끝으로 갈수록 멀어지기만 하므로 부른 데까지 = 그 반지름의 원 안
      const put = (c, sz, turn, al) => {
        if (al < 0.004) return;
        const h = img.half * sz;
        ctx.save();
        if (turn) ctx.rotate(turn);
        if (drawn < 1) { ctx.beginPath(); ctx.arc(0, 0, (F.r0 + (1 - F.r0) * drawn) * sz, 0, TAU); ctx.clip(); }
        ctx.globalAlpha = Math.min(1, al);
        ctx.drawImage(c, -h, -h, 2 * h, 2 * h);
        ctx.restore();
      };
      // 풀리는 순간: 같은 꽃 모양의 물결이 밖으로
      if (A.releases) for (let i = A.releases.length - 1; i >= 0; i--) {
        const R = A.releases[i], age = t - R.t;
        if (age < 0) continue;
        if (age > 1.8) break;
        const e = 1 - age / 1.8;
        put(img.thin, size * (1 + 0.5 * (1 - e * e)), 0, 0.6 * R.s * e * e * alpha);
      }
      // 겹꽃: 돌아온 횟수만큼 바깥에 한 겹씩 (셋까지)
      for (let n = 1; n < Math.min(4, v.nth); n++) put(img.body, size * (1 + 0.1 * n), n % 2 ? half : 0, (0.95 - 0.2 * n) * power);
      // 꽃잎: 화음이 팽팽하면 세 가닥이 한 선으로 모이고, 풀리면 벌어진다
      const gap = 0.008 + 0.06 * (1 - T);
      put(img.body, size, 0, power);
      put(img.thin, size * (1 - gap), 0, 0.42 * power);
      put(img.thin, size * (1 + gap), 0, 0.42 * power);
      put(img.hot, size, 0, (0.4 + 0.5 * T) * power);
      if (!pic) put(img.body, size * (0.52 + 0.06 * (1 - T)), half, 0.7 * power); // 안쪽 작은 꽃

      // 지금 노래하는 자리: 꽃잎마다 같은 곳이 밝게 이어진다
      if (gone === 0 && run >= 0 && now < 1) {
        const from = Math.max(0, now - 0.14) * M, to = now * M, sides = [-1, 1], sp = vis._sprite(hot);
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.lineWidth = 2.4 * u;
        ctx.strokeStyle = rgba(hot, Math.min(1, 0.45 * power));
        ctx.beginPath();
        for (let p = 0; p < k; p++) for (const sd of sides) {
          ctx.moveTo(...this._at(F, p, sd, from, size));
          for (let i = Math.floor(from) + 1; i < to; i++) ctx.lineTo(...this._at(F, p, sd, i, size));
          ctx.lineTo(...this._at(F, p, sd, to, size));
        }
        ctx.stroke();
        const dots = (x, sz, al) => {
          ctx.globalAlpha = clamp(al, 0, 1);
          for (let p = 0; p < k; p++) for (const sd of sides) { const q = this._at(F, p, sd, x, size); ctx.drawImage(sp, q[0] - sz / 2, q[1] - sz / 2, sz, sz); }
        };
        dots(to, u * (10 + 18 * dyn), 0.7 * alpha);
        if (!vis.lite) for (const d of F.dew) { // 이슬(음표): 부를 때 반짝인다
          const age = (now - d.u) * F.len;
          if (age < 0) break;
          if (age < 0.8) dots(d.u * M, u * (4 + 5 * d.v + 12 * Math.exp(-age * 4)), 0.8 * Math.exp(-age * 4) * alpha);
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  MV.Motif = Motif;
})();
