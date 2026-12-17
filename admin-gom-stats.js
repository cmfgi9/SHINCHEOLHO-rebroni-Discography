// 관리자: 심법심경(Grammar of Mind) 방문 집계 — /api/gom-stats 를 읽어 표로 보여 준다.
// admin.js와 따로 동작한다(같은 Firebase 앱을 공유). 카드(#view-gom)는 앨범 목록(#view-list)이 보일 때만 보인다.
// 집계 자체는 Pages Functions(functions/_gom-stats.js)가 Cloudflare D1(바인딩 STATS)에 남긴다.
import { firebaseConfig } from "./firebase-config.js";

const VER = "10.12.2";
const { initializeApp, getApps } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`);
const { getAuth, onAuthStateChanged } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-auth.js`);
const { getFirestore, doc, getDoc } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-firestore.js`);

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? "https://music.rebroni.com/api/gom-stats" // 로컬에서도 운영 집계를 읽음
  : "/api/gom-stats";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = n => Number(n || 0).toLocaleString("ko-KR");

const KINDS = [
  ["ai-user", "AI 대화 중 가져감", "사람이 AI에게 부탁해 그때 읽어 간 것 (ChatGPT-User, Claude-User 등)"],
  ["ai-search", "AI 검색 색인", "AI 검색 답변의 출처로 쓰려고 가져간 것"],
  ["ai-crawler", "AI 수집", "AI 학습·수집용 크롤러 (GPTBot, ClaudeBot 등)"],
  ["search", "검색엔진", "Google·Bing·Naver 등"],
  ["bot", "기타 봇·프로그램", "이름을 밝히지 않았거나 목록에 없는 자동 요청"],
  ["browser", "사람(브라우저)", "일반 브라우저 — 관리자 본인 방문도 포함"]
];
const AI_KINDS = new Set(["ai-user", "ai-search", "ai-crawler"]);
const DOC_NAMES = {
  "/grammar-of-mind/": "페이지 (HTML)",
  "/llms.txt": "llms.txt",
  "/grammar-of-mind/README.md": "개요 README.md",
  "/grammar-of-mind/sutra_multilingual.md": "경전 Markdown",
  "/grammar-of-mind/sutra-multilingual.md": "경전 Markdown (예전 링크)",
  "/grammar-of-mind/commentary.md": "해설서 Markdown",
  "/grammar-of-mind/ai-spec.md": "AI 명세 Markdown",
  "/grammar-of-mind/grammar_of_mind_v1.yaml": "YAML 헌장",
  "/grammar-of-mind/Grammar_of_Mind_Sutra_v1.1.pdf": "경전 PDF",
  "/grammar-of-mind/Grammar_of_Mind_Sutra_v1.1.docx": "경전 DOCX",
  "/grammar-of-mind/Grammar_of_Mind_Commentary_v1.1.pdf": "해설서 PDF",
  "/grammar-of-mind/Grammar_of_Mind_Commentary_v1.1.docx": "해설서 DOCX",
  "/grammar-of-mind/Grammar_of_Mind_AI_Alignment_Specification_v1.1.pdf": "AI 명세 PDF",
  "/grammar-of-mind/Grammar_of_Mind_AI_Alignment_Specification_v1.1.docx": "AI 명세 DOCX"
};

let isAdmin = false;
let loaded = false;

function setStatus(msg, cls = "") {
  const el = $("gom-status");
  el.textContent = msg;
  el.className = "status " + cls;
}

function syncVisibility() {
  const show = isAdmin && !$("view-list").classList.contains("hidden");
  $("view-gom").classList.toggle("hidden", !show);
  if (show && !loaded) load();
}
new MutationObserver(syncVisibility).observe($("view-list"), { attributes: true, attributeFilter: ["class"] });

onAuthStateChanged(auth, async user => {
  isAdmin = false;
  loaded = false;
  if (user) {
    try { isAdmin = (await getDoc(doc(db, "admins", user.uid))).exists(); } catch (e) { isAdmin = false; }
  }
  syncVisibility();
});

$("gom-days").addEventListener("change", load);
$("gom-refresh").addEventListener("click", load);

async function load() {
  loaded = true;
  const out = $("gom-out");
  setStatus("불러오는 중…");
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`${API}?days=${encodeURIComponent($("gom-days").value)}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store"
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (!data.ready) {
      out.innerHTML = "";
      setStatus("집계 저장소(Cloudflare D1, 바인딩 이름 STATS)가 아직 연결되지 않았습니다. FIREBASE-SETUP.md 19번 절차를 따라 연결하면 그때부터 셉니다.", "err");
      return;
    }
    render(data);
    setStatus(`${data.since} ~ ${data.today} (한국 시간) · ${new Date().toLocaleTimeString("ko-KR")} 기준`, "ok");
  } catch (e) {
    out.innerHTML = "";
    setStatus("집계를 불러오지 못했습니다: " + e.message, "err");
  }
}

function render({ rows }) {
  const out = $("gom-out");
  if (!rows.length) {
    out.innerHTML = `<p class="muted">이 기간에는 아직 기록이 없습니다.</p>`;
    return;
  }
  const sum = (list) => list.reduce((a, r) => a + r.n, 0);
  const total = sum(rows);
  const ai = sum(rows.filter(r => AI_KINDS.has(r.kind)));
  const byKind = Object.fromEntries(KINDS.map(([k]) => [k, sum(rows.filter(r => r.kind === k))]));

  // 요약
  let html = `<div class="gom-sum">
    <div><b>${num(total)}</b><span>전체 요청</span></div>
    <div class="ai"><b>${num(ai)}</b><span>AI 전체</span></div>
    ${KINDS.map(([k, label, hint]) => `<div title="${esc(hint)}"><b>${num(byKind[k])}</b><span>${esc(label)}</span></div>`).join("")}
  </div>`;

  // 누가 왔나 (봇 이름별)
  const agents = {};
  for (const r of rows) {
    const key = r.kind + "|" + r.agent;
    agents[key] = agents[key] || { kind: r.kind, agent: r.agent, n: 0, docs: new Set() };
    agents[key].n += r.n;
    agents[key].docs.add(r.path);
  }
  const kindLabel = Object.fromEntries(KINDS.map(([k, l]) => [k, l]));
  const agentRows = Object.values(agents).sort((a, b) => b.n - a.n);
  html += `<h3>누가 다녀갔나 · Visitors</h3>
    <table class="gom-table"><thead><tr><th>이름</th><th>종류</th><th class="n">요청</th><th class="n">문서 수</th></tr></thead><tbody>
    ${agentRows.map(a => `<tr class="${AI_KINDS.has(a.kind) ? "is-ai" : ""}"><td>${esc(a.agent === "browser" ? "브라우저" : a.agent)}</td>
      <td>${esc(kindLabel[a.kind] || a.kind)}</td><td class="n">${num(a.n)}</td><td class="n">${a.docs.size}</td></tr>`).join("")}
    </tbody></table>`;

  // 문서별
  const docs = {};
  for (const r of rows) {
    const d = docs[r.path] = docs[r.path] || { path: r.path, all: 0, ai: 0, browser: 0, other: 0 };
    d.all += r.n;
    if (AI_KINDS.has(r.kind)) d.ai += r.n; else if (r.kind === "browser") d.browser += r.n; else d.other += r.n;
  }
  html += `<h3>문서별 · By document</h3>
    <table class="gom-table"><thead><tr><th>문서</th><th class="n">전체</th><th class="n">AI</th><th class="n">사람</th><th class="n">검색·기타</th></tr></thead><tbody>
    ${Object.values(docs).sort((a, b) => b.all - a.all).map(d => `<tr><td><a href="${esc(d.path)}" target="_blank" rel="noopener">${esc(DOC_NAMES[d.path] || d.path)}</a></td>
      <td class="n">${num(d.all)}</td><td class="n">${num(d.ai)}</td><td class="n">${num(d.browser)}</td><td class="n">${num(d.other)}</td></tr>`).join("")}
    </tbody></table>`;

  // 날짜별
  const days = {};
  for (const r of rows) {
    const d = days[r.day] = days[r.day] || { all: 0, ai: 0, names: new Set() };
    d.all += r.n;
    if (AI_KINDS.has(r.kind)) { d.ai += r.n; d.names.add(r.agent); }
  }
  html += `<h3>날짜별 · By day</h3>
    <table class="gom-table"><thead><tr><th>날짜</th><th class="n">전체</th><th class="n">AI</th><th>다녀간 AI</th></tr></thead><tbody>
    ${Object.entries(days).sort((a, b) => b[0].localeCompare(a[0])).map(([day, d]) => `<tr><td>${esc(day)}</td>
      <td class="n">${num(d.all)}</td><td class="n">${num(d.ai)}</td><td>${esc([...d.names].join(", "))}</td></tr>`).join("")}
    </tbody></table>`;

  out.innerHTML = html;
}

// localhost에서만: 로그인 없이 표 모양 확인용 (window.__gom.render({ rows }))
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__gom = { render };
