// 캐릭터 갤러리(/characters/) · 캐릭터 페이지(/characters/?id=…)
import { loadCharacters, imgUrl, siteUrl, GUIDES, esc } from "../characters-data.js";
import { loadAlbums } from "../data-service.js";

const main = document.getElementById("char-main");
const id = new URLSearchParams(location.search).get("id");

function card(c) {
  return `<a class="rb-char" href="?id=${encodeURIComponent(c.id)}">
      <img src="${esc(imgUrl(c.images[0], "sm"))}" alt="" loading="lazy" style="object-position:${esc(c.focal)}">
      <span class="rb-serif">${esc(c.name)}<small>${esc(c.nameEn)}${c.images.length > 1 ? ` · ${c.images.length}장` : ""}</small></span>
    </a>`;
}

function renderList(chars) {
  document.title = "Characters · 레브로니의 캐릭터 | Rebroni Music";
  main.innerHTML = `
    <section class="rb-hub-hero">
      <div class="rb-wrap" style="padding-top:40px;padding-bottom:32px">
        <p class="rb-eyebrow">CHARACTERS</p>
        <h1 class="rb-serif" style="margin:0 0 10px;font-size:clamp(30px,4vw,46px)">레브로니의 캐릭터</h1>
        <p class="rb-hero-lead" style="margin:0">앨범의 이야기에서 태어난 인물들. 캐릭터를 누르면 더 많은 이미지를 볼 수 있어요.
          <span class="rb-en">Characters born from each album — open one to see the full gallery.</span></p>
      </div>
    </section>
    <section class="rb-section"><div class="rb-wrap"><div class="rb-chars">${chars.map(card).join("")}</div></div></section>`;
}

function renderDetail(c, chars, albums) {
  document.title = `${c.name} ${c.nameEn ? "(" + c.nameEn + ") " : ""}· Characters | Rebroni Music`;
  const g = GUIDES[c.guide];
  const linked = c.albumIds.map(aid => albums.find(a => a.id === aid)).filter(Boolean);
  const others = chars.filter(o => o.id !== c.id);
  const cover = c.images[0];

  main.innerHTML = `
    <section class="rb-hub-hero">
      <div class="rb-wrap rb-char-detail">
        <div class="rb-hero-art">
          <button type="button" class="rb-frame rb-frame-btn" data-open="0" aria-label="대표 이미지 크게 보기">
            <img class="is-on" src="${esc(imgUrl(cover, "md"))}" srcset="${esc(imgUrl(cover, "md"))} 800w, ${esc(imgUrl(cover, "lg"))} 1600w"
              sizes="(max-width: 820px) 78vw, 440px" alt="${esc(c.name)}" style="object-position:${esc(c.focal)}">
          </button>
        </div>
        <div>
          <p class="rb-eyebrow"><a href="./" style="text-decoration:none">← CHARACTERS</a>${g ? ` · ${esc(g.label.toUpperCase())}` : ""}</p>
          <h1 class="rb-serif" style="margin:0;font-size:clamp(36px,5vw,60px);line-height:1.2">${esc(c.name)}</h1>
          ${c.nameEn ? `<p style="margin:2px 0 18px;color:var(--rb-muted);font-size:18px">${esc(c.nameEn)}</p>` : ""}
          ${c.description ? `<p class="rb-hero-lead" style="white-space:pre-line">${esc(c.description)}${c.descriptionEn ? `<span class="rb-en" style="margin-top:8px">${esc(c.descriptionEn)}</span>` : ""}</p>` : ""}
          <div class="rb-hero-cta">
            ${c.images.length ? `<a class="rb-btn rb-btn-gold" href="#gallery">이미지 ${c.images.length}장 보기 · Gallery</a>` : ""}
            ${g ? `<a class="rb-btn" href="${siteUrl(g.href)}">${esc(g.ko)} 안내 →</a>` : ""}
          </div>
          ${linked.length ? `
            <div class="rb-char-albums">
              <span class="rb-label">ALBUMS</span>
              ${linked.map(a => `<a href="${siteUrl("music/")}#${encodeURIComponent(a.id)}">
                  ${a.cover ? `<img src="${esc(siteUrl(a.cover))}" alt="" loading="lazy">` : ""}
                  <span>${esc(a.ordinal || "")}<b>${esc(a.title)}</b></span></a>`).join("")}
            </div>` : ""}
        </div>
      </div>
    </section>

    <section class="rb-section" id="gallery">
      <div class="rb-wrap">
        <div class="rb-section-head"><div>
          <h2 class="rb-serif">${esc(c.name)}의 이미지</h2>
          <p>${c.images.length}장 · 눌러서 크게 보기, 좌우로 넘겨 보기</p>
        </div></div>
        <div class="rb-gallery">
          ${c.images.map((im, i) => `
            <button type="button" class="rb-gallery-item" data-open="${i}" aria-label="${i + 1}번째 이미지 크게 보기">
              <img src="${esc(imgUrl(im, "sm"))}" alt="${esc(im.caption || c.name)}" loading="lazy"
                ${im.w && im.h ? `width="${im.w}" height="${im.h}"` : ""}>
              ${im.caption ? `<span>${esc(im.caption)}</span>` : ""}
            </button>`).join("")}
        </div>
      </div>
    </section>

    ${others.length ? `
    <section class="rb-section">
      <div class="rb-wrap">
        <div class="rb-section-head"><div><h2 class="rb-serif">다른 캐릭터</h2><p>Other characters</p></div>
          <a class="rb-more" href="./">모두 보기 →</a></div>
        <div class="rb-chars">${others.map(card).join("")}</div>
      </div>
    </section>` : ""}`;

  initViewer(c);
}

/* ===== 넘겨 보기 ===== */
function initViewer(c) {
  const box = document.getElementById("viewer");
  const img = document.getElementById("v-img");
  const cap = document.getElementById("v-caption");
  const count = document.getElementById("v-count");
  let cur = 0, lastFocus = null;

  function show(i) {
    cur = (i + c.images.length) % c.images.length;
    const im = c.images[cur];
    img.src = imgUrl(im, "lg");
    img.alt = im.caption || c.name;
    cap.textContent = im.caption || c.name;
    count.textContent = `${cur + 1} / ${c.images.length}`;
    // 다음 장 미리 불러오기
    if (c.images.length > 1) new Image().src = imgUrl(c.images[(cur + 1) % c.images.length], "lg");
  }
  function open(i) {
    lastFocus = document.activeElement;
    show(i);
    box.classList.add("is-open");
    box.classList.toggle("is-single", c.images.length < 2);
    document.body.style.overflow = "hidden";
    document.getElementById("v-close").focus();
  }
  function close() {
    box.classList.remove("is-open");
    document.body.style.overflow = "";
    lastFocus?.focus();
  }

  main.addEventListener("click", e => {
    const b = e.target.closest("[data-open]");
    if (b) open(+b.dataset.open);
  });
  document.getElementById("v-close").onclick = close;
  document.getElementById("v-prev").onclick = () => show(cur - 1);
  document.getElementById("v-next").onclick = () => show(cur + 1);
  box.addEventListener("click", e => { if (e.target === box || e.target.tagName === "FIGURE") close(); });
  document.addEventListener("keydown", e => {
    if (!box.classList.contains("is-open")) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") show(cur - 1);
    else if (e.key === "ArrowRight") show(cur + 1);
  });
  // 휴대폰: 좌우로 밀어 넘기기
  let x0 = null;
  box.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; }, { passive: true });
  box.addEventListener("touchend", e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) show(cur + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

async function init() {
  const chars = await loadCharacters();
  if (!id) return renderList(chars);
  const c = chars.find(o => o.id === id);
  if (!c) {
    main.innerHTML = `<section class="rb-section"><div class="rb-wrap">
      <h1 class="rb-serif">캐릭터를 찾을 수 없어요</h1>
      <p style="color:var(--rb-muted)">주소가 바뀌었거나 아직 공개되지 않은 캐릭터예요.</p>
      <a class="rb-btn" href="./">모든 캐릭터 보기</a></div></section>`;
    return;
  }
  const albums = c.albumIds.length ? await loadAlbums().catch(() => []) : [];
  renderDetail(c, chars, albums);
  if (location.hash === "#gallery") document.getElementById("gallery")?.scrollIntoView();
}

init();
