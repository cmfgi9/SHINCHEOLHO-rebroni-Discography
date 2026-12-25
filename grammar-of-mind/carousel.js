// 심법심경 이미지 캐러셀 — 경전 본문을 돕는 그림 (본문을 대신하지 않는다)
// - 순서·제목·대체 텍스트는 carousel/slides.json 이 기준. 이미지를 바꾸면 그 파일만 고치면 된다.
// - 넘김은 CSS scroll-snap(gom.css). 여기서는 언어 전환·현재 위치·버튼·키보드·크게 보기만 맡는다.
// - 고른 언어의 <img>만 만들므로 다른 언어 이미지는 받지 않는다.

const BASE = new URL("./carousel/", import.meta.url);
const root = document.querySelector(".gom-carousel");
const track = root.querySelector(".gom-track");
const count = root.querySelector(".gom-count");
const title = root.querySelector(".gom-title");
const prev = root.querySelector("[data-step='-1']");
const next = root.querySelector("[data-step='1']");
const langBtns = [...root.querySelectorAll("[data-lang]")];

let slides = null;      // slides.json
// 처음 보여 줄 언어: 한국어 → 한국어, 힌디어·산스크리트어 → 힌디어, 그 밖에는 English·漢文
let lang = { ko: "ko", hi: "hi", sa: "hi" }[(navigator.language || "").toLowerCase().split("-")[0]] || "en";
let cur = 0;
let byUser = false;     // 손가락·휠로 넘기는 중인지 (버튼으로 옮길 때는 cur가 이미 정해져 있다)
let items = [];         // 장마다 <button>

const ENLARGE = { ko: "크게 보기", en: "Enlarge", hi: "बड़ा करके देखें" };
const imgSrc = i => new URL(slides[lang][i].src, BASE).href;
const clamp = i => Math.max(0, Math.min(items.length - 1, i));

function setEnds(p, n, i) {
  p.setAttribute("aria-disabled", String(i === 0));
  n.setAttribute("aria-disabled", String(i === items.length - 1));
}

function update() {
  items.forEach((b, i) => {
    b.tabIndex = i === cur ? 0 : -1;   // Tab은 지금 장에 한 번만 멈추고, 장 사이는 화살표로
    if (i === cur) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  });
  count.textContent = `${cur + 1} / ${items.length}`;
  title.textContent = slides[lang][cur].title;
  setEnds(prev, next, cur);
}

// 고른 언어의 그림으로 바꾼다. 자리(버튼)는 그대로라 보던 장과 스크롤 위치가 유지된다.
function showLang(l) {
  lang = l;
  track.lang = title.lang = l;
  langBtns.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lang === l)));
  items.forEach((b, i) => {
    const s = slides[l][i];
    const img = document.createElement("img");
    img.loading = i === cur ? "eager" : "lazy";   // src보다 먼저 정해야 lazy가 듣는다
    img.decoding = "async";
    img.width = 1080;
    img.height = 1920;
    img.alt = s.alt;
    img.src = imgSrc(i);
    b.replaceChildren(img);
    b.setAttribute("aria-label", `${ENLARGE[l]} ${i + 1} / ${items.length}: ${s.alt}`);
  });
  update();
}

function go(i, instant) {
  byUser = false;
  cur = clamp(i);
  const left = items[cur].parentElement.offsetLeft - items[0].parentElement.offsetLeft;
  track.scrollTo(instant ? { left, behavior: "instant" } : { left });   // 부드러움은 CSS scroll-behavior가 정한다
  const ahead = items[cur + 1]?.firstElementChild;
  if (ahead) ahead.loading = "eager";                                   // 넘기기 시작하면 다음 장은 미리
  update();
}

function onScroll() {
  if (!byUser) return;
  const step = items[1].parentElement.offsetLeft - items[0].parentElement.offsetLeft;
  const atEnd = track.scrollLeft >= track.scrollWidth - track.clientWidth - 2;
  const i = atEnd ? items.length - 1 : clamp(Math.round(track.scrollLeft / step));
  if (i !== cur) { cur = i; update(); }
}

/* ===== 크게 보기 — site.css의 .rb-viewer 모양을 쓰는 <dialog> (초점 가두기·Esc는 브라우저가) ===== */
const viewer = document.createElement("dialog");
viewer.className = "rb-viewer gom-viewer";
viewer.setAttribute("aria-label", "이미지 크게 보기 (Image viewer)");
viewer.innerHTML = `
  <button type="button" class="rb-icon-btn rb-viewer-close" aria-label="닫기 (Close)">✕</button>
  <button type="button" class="rb-viewer-nav prev" aria-label="이전 이미지 (Previous)">‹</button>
  <figure>
    <img width="1080" height="1920" alt="">
    <figcaption aria-live="polite"><span></span><span class="rb-viewer-count"></span></figcaption>
  </figure>
  <button type="button" class="rb-viewer-nav next" aria-label="다음 이미지 (Next)">›</button>`;
const vImg = viewer.querySelector("img");
const [vTitle, vCount] = viewer.querySelectorAll("figcaption span");
const vPrev = viewer.querySelector(".prev");
const vNext = viewer.querySelector(".next");
let at = 0;

function show(i) {
  at = clamp(i);
  const s = slides[lang][at];
  viewer.querySelector("figure").lang = lang;
  vImg.src = imgSrc(at);
  vImg.alt = s.alt;
  vTitle.textContent = s.title;
  vCount.textContent = `${at + 1} / ${items.length}`;
  setEnds(vPrev, vNext, at);
}

function openViewer(i) {
  show(i);
  viewer.showModal();
  document.body.style.overflow = "hidden";
}

function initViewer() {
  document.body.appendChild(viewer);
  viewer.querySelector(".rb-viewer-close").addEventListener("click", () => viewer.close());
  vPrev.addEventListener("click", () => show(at - 1));
  vNext.addEventListener("click", () => show(at + 1));
  viewer.addEventListener("click", e => { if (e.target === viewer || e.target.tagName === "FIGURE") viewer.close(); });
  viewer.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft") show(at - 1);
    else if (e.key === "ArrowRight") show(at + 1);
  });
  // 닫으면 크게 보던 장으로 캐러셀도 옮긴다
  viewer.addEventListener("close", () => {
    document.body.style.overflow = "";
    go(at, true);
    items[cur].focus({ preventScroll: true });
  });
  let x0 = null;
  viewer.addEventListener("touchstart", e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  viewer.addEventListener("touchend", e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

async function init() {
  const r = await fetch(new URL("slides.json", BASE));
  if (!r.ok) throw new Error(`slides.json ${r.status}`);
  slides = await r.json();

  items = slides.ko.map((_, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.addEventListener("click", () => openViewer(i));
    li.appendChild(b);
    track.appendChild(li);
    return b;
  });
  showLang(lang);
  initViewer();

  langBtns.forEach(b => b.addEventListener("click", () => { if (b.dataset.lang !== lang) showLang(b.dataset.lang); }));
  prev.addEventListener("click", () => go(cur - 1));
  next.addEventListener("click", () => go(cur + 1));
  root.addEventListener("keydown", e => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    go(cur + d);
    if (track.contains(document.activeElement)) items[cur].focus({ preventScroll: true });
  });
  for (const t of ["touchstart", "wheel", "pointerdown"]) track.addEventListener(t, () => { byUser = true; }, { passive: true });
  track.addEventListener("scroll", onScroll, { passive: true });
  // 화면 폭이 바뀌면(회전 등) 보던 장을 다시 맞춘다
  let w = track.clientWidth;
  new ResizeObserver(() => { if (track.clientWidth !== w) { w = track.clientWidth; go(cur, true); } }).observe(track);
}

init().catch(e => { root.hidden = true; console.warn("[gom-carousel]", e); });   // 그림이 없어도 본문은 그대로
