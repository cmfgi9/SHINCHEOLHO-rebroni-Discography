// Cloudflare Pages Function — /api/gom-stats (관리자 전용: 심법심경 문서 방문 집계 읽기)
//   GET /api/gom-stats?days=30  → { ready: true, since, rows: [{ day, path, kind, agent, n }] }
//                                  D1 바인딩(STATS)이 없으면 { ready: false }
// 집계를 쓰는 쪽은 functions/_gom-stats.js (grammar-of-mind/_middleware.js, llms.txt.js).
// 인증은 /api/media 와 같은 방식: Firebase ID 토큰 → Firestore admins/{uid} 읽기가 200이면 관리자.
import { ensureTable, kstDay } from "../_gom-stats.js";

const PROJECT_ID = "rebroni-music-web";
const PUBLIC_ORIGIN = "https://music.rebroni.com";

function allowedOrigin(origin) {
  if (!origin) return null;
  if (origin === PUBLIC_ORIGIN) return origin;
  if (/^https:\/\/([a-z0-9-]+\.)?shincheolho-rebroni-discography\.pages\.dev$/.test(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function cors(request) {
  const o = allowedOrigin(request.headers.get("Origin"));
  return o ? {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin"
  } : { "Vary": "Origin" };
}

function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(request), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request);
  if (auth.error) return json(request, { error: auth.error }, auth.status);
  if (!env.STATS) return json(request, { ready: false });

  const days = Math.min(366, Math.max(1, parseInt(new URL(request.url).searchParams.get("days") || "30", 10) || 30));
  const since = kstDay(Date.now() - (days - 1) * 86400000);
  try {
    await ensureTable(env.STATS);
    const { results } = await env.STATS
      .prepare("SELECT day, path, kind, agent, n FROM gom_hits WHERE day >= ?1 ORDER BY day DESC, n DESC")
      .bind(since).all();
    return json(request, { ready: true, since, today: kstDay(), rows: results || [] });
  } catch (e) {
    return json(request, { error: "집계를 읽지 못했습니다: " + (e && e.message) }, 500);
  }
}

function b64urlJson(part) {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))));
}

async function requireAdmin(request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/);
  if (!m) return { error: "로그인이 필요합니다.", status: 401 };
  const token = m[1];
  let payload;
  try { payload = b64urlJson(token.split(".")[1]); } catch (e) { return { error: "잘못된 토큰입니다.", status: 401 }; }
  if (payload.aud !== PROJECT_ID || payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return { error: "잘못된 토큰입니다.", status: 401 };
  if (!payload.exp || payload.exp * 1000 < Date.now()) return { error: "로그인이 만료되었습니다. 새로고침 후 다시 시도하세요.", status: 401 };
  const uid = payload.user_id || payload.sub;
  if (typeof uid !== "string" || !/^[A-Za-z0-9]{1,128}$/.test(uid)) return { error: "잘못된 토큰입니다.", status: 401 };

  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/admins/${uid}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 200) return { uid };
  if (res.status === 401) return { error: "로그인이 만료되었거나 유효하지 않습니다.", status: 401 };
  return { error: "관리자 권한이 없습니다.", status: 403 };
}
