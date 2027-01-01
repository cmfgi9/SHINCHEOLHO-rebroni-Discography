// Cloudflare Pages Function — GET /api/sutra-cards (법구경 그림 카드 '설연과 읽는 법구경' 목록)
//   → { verses: { "1": { kr: "dhp-001-kr.webp?v=…", en, zh, ja, source, sm }, … } }   (파일은 /media/sutra/ 아래)
// 따로 적어 두는 목록 없이 R2의 파일 이름을 그대로 읽는다: sutra/dhp-<게송 세 자리>-<kr|en|zh|ja|source|sm>.<webp|jpg>
// 공개 날짜는 sutra/dhp-dates.json = { "1": "2027-01-02", … } — 한국 시간으로 그날이 되어야 목록에 나온다. 날짜가 없으면 바로 공개.
// 올리기·지우기는 /api/media (관리자). 관리자 토큰을 함께 보내면 캐시 없이,
// 아직 열리지 않은 게송까지 { verses, dates }로 준다.
import { json, requireAdmin, onRequestOptions } from "./media.js";

const PREFIX = "sutra/dhp-";
const NAME_RE = /^sutra\/(dhp-(\d{3})-(kr|en|zh|ja|source|sm)\.(?:webp|jpg))$/;
const DATES = "sutra/dhp-dates.json";
const EDGE_SECONDS = 120;

export { onRequestOptions };

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.MEDIA) return json(request, { verses: {} });

  if (request.headers.get("Authorization")) {
    const auth = await requireAdmin(request);
    if (auth.error) return json(request, { error: auth.error }, auth.status);
    const [verses, dates] = await Promise.all([listCards(env.MEDIA), readDates(env.MEDIA)]);
    return json(request, { verses, dates });
  }

  const cache = globalThis.caches?.default;
  const key = new Request(new URL("/api/sutra-cards", request.url).href);
  const hit = await cache?.match(key);
  if (hit) return hit;
  // 날짜를 못 읽으면 오류로 끝낸다 (예약한 카드가 먼저 공개되지 않도록)
  const [verses, dates] = await Promise.all([listCards(env.MEDIA), readDates(env.MEDIA)]);
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // 한국 날짜
  for (const no of Object.keys(verses)) if (dates[no] > today) delete verses[no];
  const res = new Response(JSON.stringify({ verses }), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${EDGE_SECONDS}` }
  });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

async function readDates(bucket) {
  const o = await bucket.get(DATES);
  return o ? JSON.parse(await o.text()) : {};
}

async function listCards(bucket) {
  const verses = {}, newest = {};
  let cursor;
  do {
    const page = await bucket.list({ prefix: PREFIX, cursor });
    for (const o of page.objects) {
      const m = o.key.match(NAME_RE);
      if (!m) continue;
      const no = Number(m[2]), at = new Date(o.uploaded).getTime(), slot = `${no}-${m[3]}`;
      if (no < 1 || no > 423 || at <= (newest[slot] ?? -1)) continue;   // webp·jpg가 함께 있으면 나중 것
      newest[slot] = at;
      (verses[no] ??= {})[m[3]] = `${m[1]}?v=${at.toString(36)}`;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return verses;
}
