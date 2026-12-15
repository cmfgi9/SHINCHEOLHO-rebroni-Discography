/* 빛 파일 만들기 (make.html) — 듣는 사람의 브라우저와 같은 길로 푼다: 음원 → decodeAudioData(48kHz) → MV.analyze → MV.packLight → gzip.
 * 파일 이름 {앨범-번호}.lum, index.json = { id: { src: 등록된 음원 주소, v: 파일 지문, d: 길이(초) } } */
(function () {
  'use strict';
  const MV = window.MV, $ = (s) => document.querySelector(s);
  const log = (t) => { $('#log').textContent += '\n' + t; };

  async function songs() { // 공개 앨범에서 음원이 있고 비발매가 아닌 곡
    const { loadAlbums } = await import(new URL('../../data-service.js', location.href).href);
    const out = [];
    for (const a of await loadAlbums()) for (const t of a.tracks || []) {
      if (!t.audioUrl || t.unlisted) continue;
      // admin이 음원과 함께 만들어 둔 빛 파일(R2)이 있는 곡은 저장소에 따로 만들지 않는다(있던 파일은 그대로 둠)
      const r2 = !!(t.light && t.light.url && t.light.src === t.audioUrl);
      out.push({ id: `${a.id}-${t.no}`, title: t.title || '', src: t.audioUrl, r2 });
    }
    return out;
  }
  // 한 곡: { gz: 파일 바이트, entry: index.json 한 줄 } — 만드는 길은 admin과 같은 MV.buildLight
  async function makeOne(s, onProgress) {
    const r = await fetch(new URL(s.src, location.href));
    if (!r.ok) throw new Error('음원 ' + r.status);
    const { gz, A, v, d } = await MV.buildLight(await r.arrayBuffer(), s, onProgress);
    return { gz, A, entry: { src: s.src, v, d } };
  }
  window.lightMaker = { songs, makeOne };

  $('#go').addEventListener('click', async () => {
    if (!window.showDirectoryPicker) { log('이 브라우저는 폴더에 쓸 수 없어요. PC의 Chrome·Edge에서 열어 주세요.'); return; }
    $('#go').disabled = true;
    try {
      const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
      let index = {};
      try { index = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text()); } catch (e) { /* 처음 */ }
      const have = async (name) => { try { await dir.getFileHandle(name); return true; } catch (e) { return false; } };
      const list = await songs(), all = $('#all').checked;
      log(`앨범의 곡 ${list.length}개`);
      let made = 0;
      for (const s of list) {
        if (s.r2) { log(`${s.id}  admin이 만든 빛 파일(R2)을 씀 — 건너뜀`); continue; }
        if (!all && index[s.id] && index[s.id].src === s.src && (await have(s.id + '.lum'))) continue;
        const t0 = performance.now();
        try {
          const { gz, A, entry } = await makeOne(s);
          const w = await (await dir.getFileHandle(s.id + '.lum', { create: true })).createWritable();
          await w.write(gz); await w.close();
          index[s.id] = entry;
          made++;
          log(`${s.id}  ${(gz.length / 1024).toFixed(0)}KB · ${Math.round(A.bpm)} BPM · 음 ${A.notes.length} · 구간 ${A.sections.length} · ${((performance.now() - t0) / 1000).toFixed(1)}초`);
        } catch (e) { log(`${s.id}  만들지 못함: ${e.message}`); }
      }
      const live = new Set(list.map((s) => s.id));
      for (const id of Object.keys(index)) if (!live.has(id)) { delete index[id]; try { await dir.removeEntry(id + '.lum'); } catch (e) { /* 없음 */ } log(`${id}  앨범에서 빠져 지움`); }
      const sorted = Object.fromEntries(Object.keys(index).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((k) => [k, index[k]]));
      const w = await (await dir.getFileHandle('index.json', { create: true })).createWritable();
      await w.write(JSON.stringify(sorted, null, 1) + '\n'); await w.close();
      log(`끝 — 새로 ${made}곡, 모두 ${Object.keys(sorted).length}곡. 이제 커밋하세요.`);
    } catch (e) { log('멈춤: ' + e.message); }
    $('#go').disabled = false;
  });
})();
