// 홈: 대표 캐릭터 히어로 순환 · 캐릭터 띠 · 최신 앨범
import { loadAlbums } from "./data-service.js";
import { loadCharacters, imgUrl, siteUrl, esc } from "./characters-data.js";

/* ===== 히어로 순환 (featured 캐릭터의 대표 이미지) ===== */
function initHero(chars) {
  const frame = document.getElementById("hero-frame");
  const dots = document.getElementById("hero-dots");
  const nameEl = document.getElementById("hero-name");
  const nameEnEl = document.getElementById("hero-name-en");
  const featured = chars.filter(c => c.featured);
  if (!frame || !featured.length) return;

  // HTML의 첫 장(설연)을 첫 featured 캐릭터로 맞춘다 (관리자에서 바뀌었을 수 있음)
  const first = frame.querySelector("img");
  const setImg = (el, c) => {
    const im = c.images[0];
    el.src = imgUrl(im, "md");
    el.srcset = `${imgUrl(im, "md")} 800w, ${imgUrl(im, "lg")} 1600w`;
    el.alt = `${c.name}${c.nameEn ? ` (${c.nameEn})` : ""}`;
    el.style.objectPosition = c.focal;
  };
  if (!first.src.endsWith(imgUrl(featured[0].images[0], "md").split("/").pop())) setImg(first, featured[0]);
  nameEl.textContent = featured[0].name;
  nameEnEl.textContent = featured[0].nameEn;

  const imgs = [first];
  featured.slice(1).forEach(c => {
    const el = document.createElement("img");
    el.sizes = "(max-width: 820px) 78vw, 440px";
    el.loading = "lazy";
    setImg(el, c);
    frame.appendChild(el);
    imgs.push(el);
  });

  // 히어로 그림을 누르면 그 캐릭터 페이지로
  let cur = 0;
  frame.style.cursor = "pointer";
  frame.addEventListener("click", () => { location.href = siteUrl(`characters/?id=${encodeURIComponent(featured[cur].id)}`); });

  if (featured.length < 2) { dots.innerHTML = ""; return; }
  dots.innerHTML = featured.map((c, i) =>
    `<button type="button" aria-label="${esc(c.name)} 보기"${i === 0 ? ' aria-current="true"' : ""}></button>`).join("");
  const dotEls = [...dots.children];

  function show(i) {
    cur = (i + featured.length) % featured.length;
    imgs.forEach((el, k) => el.classList.toggle("is-on", k === cur));
    dotEls.forEach((d, k) => d.setAttribute("aria-current", k === cur ? "true" : "false"));
    nameEl.textContent = featured[cur].name;
    nameEnEl.textContent = featured[cur].nameEn;
  }
  dotEls.forEach((d, i) => d.addEventListener("click", () => { show(i); restart(); }));

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let timer = null;
  function restart() {
    clearInterval(timer);
    if (!reduce) timer = setInterval(() => { if (!document.hidden) show(cur + 1); }, 7000);
  }
  frame.addEventListener("mouseenter", () => clearInterval(timer));
  frame.addEventListener("mouseleave", restart);
  restart();
}

/* ===== 캐릭터 띠 → 캐릭터 페이지 ===== */
function initGallery(chars) {
  const grid = document.getElementById("char-grid");
  if (!grid) return;
  grid.innerHTML = chars.map(c => `
    <a class="rb-char" href="${siteUrl(`characters/?id=${encodeURIComponent(c.id)}`)}">
      <img src="${esc(imgUrl(c.images[0], "sm"))}" alt="" loading="lazy" style="object-position:${esc(c.focal)}">
      <span class="rb-serif">${esc(c.name)}<small>${esc(c.nameEn)}${c.images.length > 1 ? ` · ${c.images.length}장` : ""}</small></span>
    </a>`).join("") + `
    <div class="rb-char-next"><div>곧 합류할 캐릭터<br>엘리시아 · 노바 · 리온<br><span style="font-size:12px">Elysia · Nova · Rion</span></div></div>`;
}

/* ===== 최신 앨범 ===== */
async function initLatest() {
  const el = document.getElementById("latest-album");
  if (!el) return;
  try {
    const albums = await loadAlbums();
    const a = albums[0];
    if (!a) throw new Error("앨범 없음");
    const count = (a.tracks || []).filter(t => !t.unlisted).length;
    el.innerHTML = `
      ${a.cover ? `<img src="${esc(siteUrl(a.cover))}" alt="${esc(a.title)} 커버" loading="lazy">` : ""}
      <div>
        <span class="rb-label">LATEST RELEASE · ${esc(a.ordinal || "")}</span>
        <h3 class="rb-serif">${esc(a.title)}</h3>
        <p>${a.release ? `Release ${esc(a.release)} · ` : ""}${count}곡 · ${esc(a.label || "Rebroni Music")}</p>
        <a class="rb-btn rb-btn-gold" href="${siteUrl("music/")}#${encodeURIComponent(a.id)}">앨범 보기 · View album</a>
      </div>`;
  } catch (e) {
    console.warn("[home] 최신 앨범 로드 실패:", e);
    el.innerHTML = `<div><span class="rb-label">DISCOGRAPHY</span>
      <h3 class="rb-serif">전체 앨범 보기</h3>
      <a class="rb-btn" href="${siteUrl("music/")}">Music &amp; Archive →</a></div>`;
  }
}

loadCharacters().then(chars => {
  initHero(chars);
  initGallery(chars);
});
initLatest();
