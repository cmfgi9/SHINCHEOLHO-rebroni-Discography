// /grammar-of-mind/* — 문서는 그대로 내보내고, 받아 간 횟수만 센다 (functions/_gom-stats.js)
import { countRequest, withTextType } from "../_gom-stats.js";

export async function onRequest(context) {
  const response = withTextType(context.request, await context.next());
  try { countRequest(context, response); } catch (e) { /* 집계 실패는 무시 */ }
  return response;
}
