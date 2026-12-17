// Rebroni Music 공통 상단 메뉴·푸터
// - <div id="rb-header"></div>, <div id="rb-footer"></div> 자리에 그린다.
// - 링크는 이 파일 위치(사이트 루트) 기준이라 어느 하위 경로에서 불러도 맞는다.
// - <body data-page="home|music|healing|studio|story"> 로 현재 메뉴를 표시한다.
// - <body data-theme-external> 이면 테마 버튼을 그리지 않는다(디스코그래피는 app.js가 테마를 관리).
// - 새 공개 영역을 추가하면 NAV에 넣고 sitemap.xml에도 등록한다.

const ROOT = new URL("./", import.meta.url);
const url = p => new URL(p, ROOT).href;

export const NAV = [
  { id: "music", href: "music/", en: "Music", ko: "음악·아카이브" },
  { id: "healing", href: "healing/", en: "Healing", ko: "쉼과 명상" },
  { id: "studio", href: "studio/", en: "Studio", ko: "창작 도구" },
  { id: "story", href: "story/", en: "Story", ko: "이야기·팬" },
];

const SNS = [
  ["Instagram", "https://instagram.com/cmfgi9cmfgi8"],
  ["X", "https://x.com/nowncom1"],
  ["YouTube", "https://youtube.com/@Rebroni"],
  ["Facebook", "https://facebook.com/charlieshin75"],
];

const body = document.body;
const page = body.dataset.page || "";

function getTheme() {
  try { return localStorage.getItem("theme") || "dark"; } catch (e) { return "dark"; }
}

function renderHeader() {
  const slot = document.getElementById("rb-header");
  if (!slot) return;
  const links = NAV.map(n =>
    `<a href="${url(n.href)}"${n.id === page ? ' aria-current="page"' : ""}>${n.en}<small>${n.ko}</small></a>`
  ).join("");
  const themeBtn = body.hasAttribute("data-theme-external")
    ? ""
    : `<button type="button" class="rb-icon-btn" id="rb-theme" aria-label="테마 전환 (Switch theme)"></button>`;
  slot.innerHTML = `
    <header class="rb-header${body.hasAttribute("data-theme-external") ? " is-static" : ""}">
      <div class="rb-header-in">
        <a class="rb-logo rb-serif" href="${url("./")}" aria-label="Rebroni Music 홈">Rebroni <b>Music</b></a>
        <nav class="rb-nav" aria-label="주요 메뉴 (Main menu)">${links}</nav>
        ${themeBtn}
      </div>
    </header>`;

  const btn = document.getElementById("rb-theme");
  if (!btn) return;
  const apply = theme => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("theme", theme); } catch (e) { /* 무시 */ }
    btn.textContent = theme === "dark" ? "🌿" : "🌌";
    btn.title = theme === "dark" ? "Nature Green 테마로 전환" : "Cosmic Dark 테마로 전환";
  };
  let theme = getTheme();
  apply(theme);
  btn.addEventListener("click", () => {
    theme = theme === "dark" ? "nature" : "dark";
    apply(theme);
  });
}

function renderFooter() {
  const slot = document.getElementById("rb-footer");
  if (!slot) return;
  const sns = SNS.map(([name, href]) =>
    `<a href="${href}" target="_blank" rel="noopener">${name}</a>`).join("");
  slot.innerHTML = `
    <footer class="rb-footer">
      <div class="rb-wrap rb-footer-in">
        <div>
          <p class="rb-serif" style="color:var(--rb-text);font-size:17px">Rebroni Music</p>
          <p>&copy; 2025–2026 SHINCHEOLHO-rebroni · Rebroni Music. All rights reserved.</p>
        </div>
        <div class="rb-footer-links">
          ${sns}
          <button type="button" class="rb-linkbtn" id="qr-btn">QR</button>
          <a href="${url("grammar-of-mind/")}">심법심경 · Grammar of Mind</a>
          <a href="${url("privacy.html")}">개인정보 처리방침 (Privacy)</a>
        </div>
      </div>
    </footer>`;

  // 디스코그래피는 기존 #qr-modal을 app.js가 연다. 그 밖의 페이지는 여기서 만든다.
  if (document.getElementById("qr-modal")) return;
  const modal = document.createElement("div");
  modal.className = "rb-qr";
  modal.innerHTML = `<img src="${url("QRcode-music.rebroni.com.jpg")}" alt="music.rebroni.com QR 코드">`;
  document.body.appendChild(modal);
  document.getElementById("qr-btn").addEventListener("click", () => modal.classList.add("is-open"));
  modal.addEventListener("click", () => modal.classList.remove("is-open"));
  document.addEventListener("keydown", e => { if (e.key === "Escape") modal.classList.remove("is-open"); });
}

renderHeader();
renderFooter();
