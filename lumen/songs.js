/* Lumen Score — 발매곡 고르기
 * 사이트 앨범(../data-service.js: Firestore → albums.json)에서 음원이 등록된 공개 곡만 보여 준다(비발매 표시 곡 제외).
 * 목록은 처음 필요할 때 한 번만 읽는다(창을 열 때, 또는 주소의 ?song=으로 곡을 찾을 때). 고른 곡을 여는 일(빛 파일·음원·가사·커버)은 app.js의 openSong()이 한다.
 * onPick({ id, title, album, url, src, cover, bg, lyrics }) — id는 "앨범-곡 번호"(예: ep2-1), 곡별 기억·빛 파일·주소의 키로 쓰인다.
 * light = admin이 음원과 함께 만든 빛 파일 { url, d } — 지금 음원(audioUrl)으로 만든 것일 때만, 아니면 null(→ 저장소 light/index.json)
 * bg = admin에 등록한 [빛으로 보기] 배경 [{ url, kind: 'image'|'video' }] — 곡 것(tracks[].lumenBg)이 있으면 그것, 없으면 앨범 것(lumenBg), 둘 다 없으면 [] → 앨범 커버 */
(function () {
  'use strict';
  const MV = (window.MV = window.MV || {});
  const ROOT = new URL('../', document.currentScript.src); // 커버·음원의 상대 주소는 사이트 루트 기준

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const bgList = (list) => (Array.isArray(list) ? list : []).filter((b) => b && b.url)
    .map((b) => ({ url: new URL(b.url, ROOT).href, kind: b.kind === 'video' ? 'video' : 'image' }));
  // "현관 앞에서 (Before I Open the Door)" → ["현관 앞에서", "Before I Open the Door"], 괄호 뒤 꼬리표(-Original)는 앞 제목에 붙인다
  function splitTitle(title) {
    const m = String(title).match(/^([^(]+?)\s*\(([^()]+)\)\s*(.*)$/);
    return m ? [(m[1] + (m[3] ? ' ' + m[3] : '')).trim(), m[2].trim()] : [String(title).trim(), ''];
  }

  MV.SongPicker = class {
    constructor(dlg, onPick) {
      this.dlg = dlg;
      this.onPick = onPick;
      this.albums = null;  // [{ id, title, cover, year, songs: [...] }]
      this.cur = null;     // 펼친 앨범 id
      this.playing = null; // 지금 열려 있는(방금 들은) 곡 id
      this.$ = (s) => dlg.querySelector(s);
      this.$('[data-s="retry"]').addEventListener('click', () => this._load());
    }

    open(playing) {
      this.playing = playing || null;
      this.dlg.showModal();
      if (this.albums) this._render(); else this._load();
    }

    // 앨범 목록 (한 번만 읽는다. 실패하면 다음에 다시)
    load() {
      if (this.albums) return Promise.resolve(this.albums);
      if (!this._p) this._p = this._fetch().finally(() => { this._p = null; });
      return this._p;
    }
    async find(id) { for (const a of await this.load()) for (const s of a.songs) if (s.id === id) return s; return null; }
    // 같은 앨범의 다음 곡 (마지막 곡이면 null)
    after(id) {
      const a = this.albums && this.albums.find((x) => x.songs.some((s) => s.id === id));
      return a ? a.songs[a.songs.findIndex((s) => s.id === id) + 1] || null : null;
    }

    async _fetch() {
      const { loadAlbums } = await import(new URL('data-service.js', ROOT).href);
      const albums = [];
      for (const a of await loadAlbums()) {
        const albumBg = bgList(a.lumenBg);
        const songs = (a.tracks || []).filter((t) => t.audioUrl && !t.unlisted).map((t) => ({
          id: `${a.id}-${t.no}`,
          no: t.no,
          title: t.title || `Track ${t.no}`,
          album: a.title || a.id,
          albumId: a.id,
          artist: a.artist || '',
          url: new URL(t.audioUrl, ROOT).href,
          src: t.audioUrl, // 등록된 주소 그대로 — 빛 파일이 이 음원의 것인지 견준다
          cover: a.cover ? new URL(a.cover, ROOT).href : '',
          bg: bgList(t.lumenBg).length ? bgList(t.lumenBg) : albumBg,
          light: t.light && t.light.url && t.light.src === t.audioUrl ? { url: new URL(t.light.url, ROOT).href, d: t.light.d } : null,
          lyrics: (t.lyrics && (t.lyrics.ko || t.lyrics.en)) || '',
        }));
        if (songs.length) albums.push({ id: a.id, title: a.title || a.id, cover: songs[0].cover, year: String(a.release || '').slice(0, 4), songs });
      }
      if (albums.length) this.albums = albums;
      return albums;
    }

    async _load() {
      if (this.loading) return;
      this.loading = true;
      this._say('앨범을 불러오는 중 · Loading albums');
      try {
        if (!(await this.load()).length) { this._say('음원이 등록된 앨범을 찾지 못했어요 · No songs found', true); return; }
        this._say('');
        this._render();
      } catch (e) {
        console.error('[lumen] 앨범 목록', e);
        this._say('앨범을 불러오지 못했어요. 연결을 확인해 주세요 · Could not load albums', true);
      } finally { this.loading = false; }
    }

    _say(msg, retry) {
      this.$('.status').textContent = msg;
      this.$('.status').hidden = !msg;
      this.$('[data-s="retry"]').hidden = !retry;
    }

    _render() {
      const now = this.albums.find((a) => a.songs.some((s) => s.id === this.playing));
      if (!this.cur || now) this.cur = (now || this.albums[0]).id; // 듣는 곡의 앨범을 펼쳐 둔다
      const strip = this.$('.albums');
      strip.replaceChildren(...this.albums.map((a) => {
        const b = el('button', 'album' + (a.id === this.cur ? ' on' : ''));
        b.type = 'button';
        b.setAttribute('aria-pressed', a.id === this.cur);
        if (a.cover) {
          const img = el('img');
          img.crossOrigin = 'anonymous'; // 같은 그림을 배경으로 다시 읽으므로 처음부터 CORS로 받아 둔다
          img.alt = '';
          img.src = a.cover;
          b.append(img);
        }
        b.append(el('b', '', a.title.replace(/&/g, '&\u200b')), el('small', '', [a.year, `${a.songs.length}곡`].filter(Boolean).join(' · ')));
        b.addEventListener('click', () => { this.cur = a.id; this._mark(); this._songs(true); });
        b.dataset.id = a.id;
        return b;
      }));
      this._songs();
      const on = strip.querySelector('.on');
      if (on) { strip.scrollLeft = on.offsetLeft - strip.offsetLeft - 8; on.focus({ preventScroll: true }); }
    }

    _mark() {
      for (const b of this.$('.albums').children) {
        const on = b.dataset.id === this.cur;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
      }
    }

    _songs(top) {
      const a = this.albums.find((x) => x.id === this.cur), list = this.$('.songs');
      list.setAttribute('aria-label', a.title);
      list.replaceChildren(...a.songs.map((s) => {
        const b = el('button', 'song' + (s.id === this.playing ? ' on' : '')), [main, sub] = splitTitle(s.title);
        b.type = 'button';
        const tx = el('span');
        tx.append(el('b', '', main));
        if (sub) tx.append(el('small', '', sub));
        b.append(el('i', '', s.no), tx);
        b.addEventListener('click', () => { this.dlg.close(); this.onPick(s); });
        return b;
      }));
      const on = list.querySelector('.on');
      if (top) list.scrollTop = 0;
      else if (on) list.scrollTop = on.offsetTop - list.offsetTop - 60;
    }
  };
})();
