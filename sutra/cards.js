// 설연과 읽는 법구경 — 게송마다 그림 카드(한국어·English·漢文·日本語·출처)를 펼쳐 본다.
// 카드는 관리자가 admin에서 올린다(R2 sutra/, 목록은 /api/sutra-cards). 카드가 없는 게송에는 아무것도 보이지 않고,
// 본문은 HTML에 그대로 있으므로 목록을 못 읽어도 읽기에는 지장이 없다.

const SLIDES = [
  ["kr", "한국어", "ko"], ["en", "English", "en"], ["zh", "漢文", "ko-Hani"], ["ja", "日本語", "ja"], ["source", "출처", "ko"],
];
const src = file => `/media/sutra/${file}`;
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

let dialog, track, tabs, title, prev, next, cur = 0;

function mark(i) {
  cur = i;
  [...tabs.children].forEach((b, n) => b.setAttribute("aria-pressed", String(n === i)));
  prev.disabled = i === 0;
  next.disabled = i === track.children.length - 1;
}

function go(i, smooth = true) {
  const to = track.children[i];
  if (!to) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  track.scrollTo({ left: to.offsetLeft, behavior: smooth && !calm ? "smooth" : "instant" });
  mark(i);
}

function build() {
  title = el("h2", { className: "rb-serif", id: "su-viewer-title" });
  const close = el("button", { type: "button", className: "su-viewer-close", textContent: "닫기" });
  tabs = el("div", { className: "su-viewer-tabs" });
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "카드 언어 (Card language)");
  track = el("div", { className: "su-viewer-track", tabIndex: 0 });
  prev = el("button", { type: "button", textContent: "← 앞 카드" });
  next = el("button", { type: "button", textContent: "다음 카드 →" });
  dialog = el("dialog", { className: "su-viewer" },
    el("div", { className: "su-viewer-head" }, title, close), tabs, track, el("div", { className: "su-viewer-turn" }, prev, next));
  dialog.setAttribute("aria-labelledby", "su-viewer-title");
  document.querySelector(".su-read").append(dialog);

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });   // 바깥을 누르면 닫기
  dialog.addEventListener("close", () => { document.documentElement.classList.remove("su-viewer-open"); track.replaceChildren(); });
  prev.addEventListener("click", () => go(cur - 1));
  next.addEventListener("click", () => go(cur + 1));
  dialog.addEventListener("keydown", e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); go(Math.max(0, Math.min(track.children.length - 1, cur + step))); }
  });
  // 손가락으로 넘겼을 때: 멈춘 자리의 카드를 지금 카드로
  let timer;
  track.addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (track.clientWidth) mark(Math.round(track.scrollLeft / track.clientWidth)); }, 120);
  });
}

function open(no, files) {
  if (!dialog) build();
  title.textContent = `${no}번 게송`;
  const have = SLIDES.filter(([k]) => files[k]);
  tabs.replaceChildren(...have.map(([, name, lang], i) => {
    const b = el("button", { type: "button", textContent: name, lang });
    b.addEventListener("click", () => go(i));
    return b;
  }));
  track.replaceChildren(...have.map(([k, name], i) => {
    const img = el("img", { width: 1080, height: 1350, decoding: "async", alt: `설연 그림 카드 — 법구경 ${no}번 게송, ${name}` });
    img.loading = i ? "lazy" : "eager";   // src보다 먼저 정해야 lazy가 듣는다
    img.src = src(files[k]);
    return img;
  }));
  document.documentElement.classList.add("su-viewer-open");
  dialog.showModal();
  go(0, false);
}

try {
  const res = await fetch("/api/sutra-cards");
  const { verses } = res.ok ? await res.json() : { verses: {} };
  for (const li of document.querySelectorAll(".su-verse[id^='v']")) {
    const no = Number(li.id.slice(1)), files = verses[no];
    if (!files || !SLIDES.some(([k]) => files[k])) continue;
    const btn = el("button", { type: "button", className: "su-card-open" });
    btn.setAttribute("aria-haspopup", "dialog");
    if (files.sm) btn.append(el("img", { width: 48, height: 60, loading: "lazy", alt: "", src: src(files.sm) }));
    btn.append(el("span", {}, "설연과 읽기", el("span", { className: "rb-en", lang: "en", textContent: "Read with Selene" })));
    btn.addEventListener("click", () => open(no, files));
    li.append(btn);
  }
} catch (e) { /* 목록을 못 읽으면 카드 없이 본문만 */ }
