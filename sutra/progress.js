// 이어 읽기 — 읽던 곳을 이 기기에만 기억하고(localStorage), 서재 입구와 차례에 '이어 읽기'를 보여 준다. 경전마다 따로 기억한다.
// 법구경 품 화면(.su-gatha)은 게송까지, 선가귀감 화면(.su-day)은 대목까지 기록하고, .su-resume[data-book]이 있는 화면에서는 보여 준다.
const DWELL = 1500;     // 스크롤을 멈추고 이만큼 머물러야 읽은 것으로 본다
const upTo = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;

const BOOKS = {
  dhammapada: {
    key: "rebroni-sutra-progress",
    ok: p => upTo(p.no, 26) && upTo(p.v, 423),
    path: p => `dhammapada/${p.no}/#v${p.v}`,
    label: p => `법구경 ${p.no}. ${p.name} ${p.v}번`,
  },
  seonga: {
    key: "rebroni-sutra-progress-seonga",
    ok: p => upTo(p.no, 30),
    path: p => `seonga/${p.no}/`,
    label: p => `선가귀감 ${p.no}. ${p.name}`,
  },
};

function read(book) {
  try {
    const p = JSON.parse(localStorage.getItem(book.key));
    return p && typeof p.name === "string" && book.ok(p) ? p : null;
  } catch (e) { return null; }
}
function write(book, p) {
  try { localStorage.setItem(book.key, JSON.stringify(p)); } catch (e) { /* 저장이 막힌 브라우저 */ }
}

function recordGatha(page) {
  const book = BOOKS.dhammapada;
  const no = Number(location.pathname.match(/\/dhammapada\/(\d+)\//)?.[1]);
  const name = page.querySelector("h1").textContent.replace(/^\d+\.\s*/, "");
  const verses = [...page.querySelectorAll(".su-verse")];
  if (!no || !verses.length) return;

  // 화면 위쪽 40% 선을 지난 마지막 게송
  const current = () => {
    const line = innerHeight * 0.4;
    let i = -1;
    while (i + 1 < verses.length && verses[i + 1].getBoundingClientRect().top <= line) i++;
    return i;
  };

  // 검색 결과나 공유 링크로 한 게송만 보러 온 때는 읽던 자리를 바꾸지 않는다. 두 게송 넘게 옮겨 가면 읽기 시작한 것으로 본다.
  const peekAt = () => {
    const i = verses.findIndex(v => `#${v.id}` === location.hash);
    return i >= 0 && read(book)?.v !== Number(verses[i].id.slice(1)) ? i : -1;
  };
  let peek = peekAt();
  addEventListener("hashchange", () => { peek = peekAt(); });

  let timer = 0;
  const note = () => {
    const i = current();
    if (i < 0 || document.hidden) return;
    if (peek >= 0 && Math.abs(i - peek) <= 2) return;
    peek = -1;
    write(book, { no, name, v: Number(verses[i].id.slice(1)) });
  };
  addEventListener("scroll", () => { clearTimeout(timer); timer = setTimeout(note, DWELL); }, { passive: true });
}

// 선가귀감은 하루 한 대목이라, '오늘의 물음'까지 읽으면 다음 대목을 이어 읽을 곳으로 적는다.
function recordDay(page) {
  const book = BOOKS.seonga;
  const no = Number(location.pathname.match(/\/seonga\/(\d+)\//)?.[1]);
  const ask = page.querySelector(".su-ask"), next = page.querySelector('.su-turn a[rel="next"]');
  if (!no || !ask) return;
  const here = { no, name: page.querySelector("h1").textContent.trim() };
  const after = next ? { no: no + 1, name: next.dataset.name } : here;

  let timer = 0;
  const note = () => {
    if (document.hidden) return;
    const done = ask.getBoundingClientRect().top <= innerHeight * 0.8;
    // 검색 결과나 공유 링크로 한 단락만 보러 온 때는 끝까지 읽어야 기록한다
    if (!done && /^#[vg]\d+$/.test(location.hash)) return;
    write(book, done ? after : here);
  };
  const wait = () => { clearTimeout(timer); timer = setTimeout(note, DWELL); };
  addEventListener("scroll", wait, { passive: true });
  wait();
}

function show(box) {
  const book = BOOKS[box.dataset.book];
  const link = box.querySelector("a");
  const render = () => {
    const p = read(book);
    box.hidden = !p;
    if (!p) return;
    link.href = new URL(book.path(p), import.meta.url).href;
    link.querySelector("b").textContent = book.label(p);
  };
  box.querySelector("button").addEventListener("click", () => {
    try { localStorage.removeItem(book.key); } catch (e) { /* 저장이 막힌 브라우저 */ }
    render();
  });
  addEventListener("pageshow", render);     // 뒤로 가기로 돌아왔을 때도 새로 읽는다
  render();
}

const gatha = document.querySelector(".su-gatha"), day = document.querySelector(".su-day");
if (gatha) recordGatha(gatha);
if (day) recordDay(day);
document.querySelectorAll(".su-resume[data-book]").forEach(show);
