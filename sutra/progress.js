// 법구경 이어 읽기 — 읽던 품과 게송을 이 기기에만 기억하고(localStorage), 서재 입구와 차례에 '이어 읽기'를 보여 준다.
// 품 화면(.su-gatha)에서는 기록하고, #su-resume이 있는 화면에서는 보여 준다.
const KEY = "rebroni-sutra-progress";
const DWELL = 1500;     // 스크롤을 멈추고 이만큼 머물러야 읽은 것으로 본다

function read() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    const ok = Number.isInteger(p?.no) && p.no >= 1 && p.no <= 26 && Number.isInteger(p.v) && p.v >= 1 && p.v <= 423 && typeof p.name === "string";
    return ok ? p : null;
  } catch (e) { return null; }
}

function record(page) {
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
    return i >= 0 && read()?.v !== Number(verses[i].id.slice(1)) ? i : -1;
  };
  let peek = peekAt();
  addEventListener("hashchange", () => { peek = peekAt(); });

  let timer = 0;
  const note = () => {
    const i = current();
    if (i < 0 || document.hidden) return;
    if (peek >= 0 && Math.abs(i - peek) <= 2) return;
    peek = -1;
    try { localStorage.setItem(KEY, JSON.stringify({ no, name, v: Number(verses[i].id.slice(1)) })); } catch (e) { /* 저장이 막힌 브라우저 */ }
  };
  addEventListener("scroll", () => { clearTimeout(timer); timer = setTimeout(note, DWELL); }, { passive: true });
}

function show(box) {
  const link = box.querySelector("a");
  const render = () => {
    const p = read();
    box.hidden = !p;
    if (!p) return;
    link.href = new URL(`dhammapada/${p.no}/#v${p.v}`, import.meta.url).href;
    link.querySelector("b").textContent = `법구경 ${p.no}. ${p.name} ${p.v}번`;
  };
  box.querySelector("button").addEventListener("click", () => {
    try { localStorage.removeItem(KEY); } catch (e) { /* 저장이 막힌 브라우저 */ }
    render();
  });
  addEventListener("pageshow", render);     // 뒤로 가기로 돌아왔을 때도 새로 읽는다
  render();
}

const page = document.querySelector(".su-gatha");
if (page) record(page);
const box = document.getElementById("su-resume");
if (box) show(box);
