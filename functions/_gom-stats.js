// 심법심경(Grammar of Mind) 문서 방문 집계 — 공용 도우미
// functions/grammar-of-mind/_middleware.js 와 functions/llms.txt.js 가 쓴다 (밑줄로 시작하는 파일은 경로가 되지 않음).
//
// 무엇을 세나: /grammar-of-mind/ 페이지와 문서 파일, /llms.txt 를 GET으로 받아 간 횟수.
// 무엇을 남기나: KST 날짜 · 문서 경로 · 방문자 종류(kind) · 봇 이름(agent, 브라우저는 "browser") · 횟수.
//   IP 주소·전체 User-Agent·쿠키 등 개인을 알아볼 수 있는 값은 저장하지 않는다.
// 저장소: Cloudflare D1 (Pages 바인딩 이름 STATS). 바인딩이 없으면 아무것도 하지 않고 문서는 그대로 나간다.
// 봇 이름은 스스로 밝히는 값이라 흉내 낼 수 있다 — 대략적인 흐름으로 본다.

export const DOCS = new Set([
  "/grammar-of-mind/",
  "/grammar-of-mind/README.md",
  "/grammar-of-mind/sutra_multilingual.md",
  "/grammar-of-mind/sutra-multilingual.md",
  "/grammar-of-mind/commentary.md",
  "/grammar-of-mind/ai-spec.md",
  "/grammar-of-mind/grammar_of_mind_v1.yaml",
  "/grammar-of-mind/Grammar_of_Mind_Sutra_v1.1.pdf",
  "/grammar-of-mind/Grammar_of_Mind_Sutra_v1.1.docx",
  "/grammar-of-mind/Grammar_of_Mind_Commentary_v1.1.pdf",
  "/grammar-of-mind/Grammar_of_Mind_Commentary_v1.1.docx",
  "/grammar-of-mind/Grammar_of_Mind_AI_Alignment_Specification_v1.1.pdf",
  "/grammar-of-mind/Grammar_of_Mind_AI_Alignment_Specification_v1.1.docx",
  "/llms.txt"
]);

// [종류, 이름표, User-Agent에서 찾을 낱말] — 위에서부터 먼저 맞는 것
//   ai-user    : 사람이 AI 대화에서 요청해 그때 가져간 것
//   ai-search  : AI 검색(답변 출처) 색인
//   ai-crawler : AI 학습·수집
//   search     : 일반 검색엔진
const AGENTS = [
  ["ai-user", "ChatGPT-User", /ChatGPT-User/i],
  ["ai-user", "Claude-User", /Claude-User/i],
  ["ai-user", "Perplexity-User", /Perplexity-User/i],
  ["ai-user", "MistralAI-User", /MistralAI-User/i],
  ["ai-user", "DuckAssistBot", /DuckAssistBot/i],
  ["ai-user", "Google-NotebookLM", /NotebookLM/i],
  ["ai-search", "OAI-SearchBot", /OAI-SearchBot/i],
  ["ai-search", "Claude-SearchBot", /Claude-SearchBot/i],
  ["ai-search", "PerplexityBot", /PerplexityBot/i],
  ["ai-crawler", "GPTBot", /GPTBot/i],
  ["ai-crawler", "ClaudeBot", /ClaudeBot|anthropic-ai|Claude-Web/i],
  ["ai-crawler", "Google-Extended", /Google-Extended|Google-CloudVertexBot/i],
  ["ai-crawler", "Applebot-Extended", /Applebot-Extended/i],
  ["ai-crawler", "Meta", /meta-externalagent|meta-externalfetcher|FacebookBot/i],
  ["ai-crawler", "Amazonbot", /Amazonbot/i],
  ["ai-crawler", "Bytespider", /Bytespider/i],
  ["ai-crawler", "CCBot", /CCBot/i],
  ["ai-crawler", "cohere-ai", /cohere-ai|cohere-training/i],
  ["ai-crawler", "Diffbot", /Diffbot/i],
  ["ai-crawler", "AI2Bot", /AI2Bot/i],
  ["ai-crawler", "YouBot", /YouBot/i],
  ["search", "Googlebot", /Googlebot/i],
  ["search", "Bingbot", /bingbot|BingPreview/i],
  ["search", "Naver", /Yeti|NaverBot/i],
  ["search", "Daum", /Daum/i],
  ["search", "Applebot", /Applebot/i],
  ["search", "DuckDuckBot", /DuckDuckBot/i],
  ["search", "YandexBot", /YandexBot/i],
  ["search", "Baiduspider", /Baiduspider/i]
];
const OTHER_BOT = /bot|crawl|spider|slurp|fetch|curl|wget|python|httpx|requests|axios|go-http|node-fetch|java\/|okhttp|scrapy|headless|preview|monitor/i;

export function classify(ua) {
  ua = String(ua || "");
  if (!ua) return ["bot", "(none)"];
  for (const [kind, name, re] of AGENTS) if (re.test(ua)) return [kind, name];
  if (OTHER_BOT.test(ua)) return ["bot", "other"];
  return ["browser", "browser"];
}

export function kstDay(now = Date.now()) {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const SQL_TABLE = `CREATE TABLE IF NOT EXISTS gom_hits (
  day TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, agent TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path, kind, agent))`;
const SQL_HIT = `INSERT INTO gom_hits (day, path, kind, agent, n) VALUES (?1, ?2, ?3, ?4, 1)
  ON CONFLICT (day, path, kind, agent) DO UPDATE SET n = n + 1`;

export async function ensureTable(db) {
  await db.prepare(SQL_TABLE).run();
}

async function hit(db, row) {
  try {
    await db.prepare(SQL_HIT).bind(...row).run();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await ensureTable(db);
    await db.prepare(SQL_HIT).bind(...row).run();
  }
}

// 응답을 돌려준 뒤(waitUntil) 한 번 센다. 집계가 실패해도 문서 제공에는 영향 없음.
export function countRequest(context, response) {
  const { request, env } = context;
  const db = env.STATS;
  if (!db || request.method !== "GET") return;
  if (![200, 206, 304].includes(response.status)) return;
  let path = new URL(request.url).pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"index.html".length);
  if (!DOCS.has(path)) return;
  // PDF 보기 프로그램은 조각(Range)으로 여러 번 받는다 — 처음 조각만 센다
  const range = request.headers.get("Range");
  if (range && !/^bytes=0-/.test(range)) return;
  const [kind, agent] = classify(request.headers.get("User-Agent"));
  context.waitUntil(hit(db, [kstDay(), path, kind, agent]).catch(e => console.warn("[gom-stats]", e && e.message)));
}

// _headers 의 Content-Type 이 Functions를 거친 응답에 붙지 않을 때를 대비해 여기서도 맞춘다.
const TEXT_TYPES = { md: "text/markdown; charset=utf-8", yaml: "text/yaml; charset=utf-8", txt: "text/plain; charset=utf-8" };
export function withTextType(request, response) {
  const ext = (new URL(request.url).pathname.match(/\.([a-z]+)$/) || [])[1];
  const type = TEXT_TYPES[ext];
  if (!type || response.status !== 200 || response.headers.get("Content-Type") === type) return response;
  const r = new Response(response.body, response);
  r.headers.set("Content-Type", type);
  return r;
}
