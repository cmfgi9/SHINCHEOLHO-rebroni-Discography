// 캐릭터 데이터 공용 모듈 (홈·캐릭터 페이지·관리자)
// 1순위: Firestore `characters` (published == true)  2순위: characters.json (정적 폴백)
// 캐릭터 = { id, name, nameEn, guide, featured, published, order, focal, description, descriptionEn, albumIds[], images[] }
// 이미지 = { id, sm, md, lg, w, h, caption, paths[] }  — images[0]이 대표 이미지.
//   sm(480px)·md(800px)·lg(최대 1800px) 주소. 정적 이미지는 사이트 루트 기준 상대 경로("characters/gaia-md.jpg"),
//   업로드 이미지는 Firebase Storage 전체 주소. paths[]는 Storage 경로(삭제용, 정적 이미지는 빈 배열).
import { firebaseConfig } from "./firebase-config.js";

const ROOT = new URL("./", import.meta.url);
export const siteUrl = p => new URL(p, ROOT).href;
export const imgUrl = (image, size = "md") => image ? siteUrl(image[size] || image.md || image.lg || image.sm || "") : "";

export const GUIDES = {
  music: { label: "Music & Archive", ko: "음악과 아카이브", href: "music/" },
  healing: { label: "Healing Space", ko: "쉼과 명상", href: "healing/" },
  studio: { label: "Creator Tools", ko: "창작 도구", href: "studio/" },
  story: { label: "Story & Fan", ko: "이야기와 팬", href: "story/" },
};

// characters.json의 이미지 이름("gaia") → 이미지 객체
export function staticImage(name) {
  return {
    id: name,
    sm: `characters/${name}-sm.jpg`,
    md: `characters/${name}-md.jpg`,
    lg: `characters/${name}.jpg`,
    w: 1152, h: 1728, caption: "", paths: [],
  };
}

export function normalize(c) {
  const images = (c.images || []).map(i => typeof i === "string" ? staticImage(i) : i).filter(i => i && (i.md || i.lg || i.sm));
  return {
    id: c.id,
    name: c.name || c.id,
    nameEn: c.nameEn || "",
    guide: c.guide || "",
    featured: !!c.featured,
    published: c.published !== false,
    order: Number.isFinite(+c.order) ? +c.order : 999,
    focal: c.focal || "50% 22%",
    description: c.description || "",
    descriptionEn: c.descriptionEn || "",
    albumIds: Array.isArray(c.albumIds) ? c.albumIds : [],
    images,
  };
}

export async function loadStaticCharacters() {
  const res = await fetch(siteUrl("characters.json"), { cache: "no-cache" });
  const data = await res.json();
  return (data.characters || []).map((c, i) => normalize({ order: i, ...c }));
}

async function loadFirestoreCharacters() {
  if (!firebaseConfig?.projectId) return [];
  const VER = "10.12.2";
  const { initializeApp, getApps } = await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-app.js`);
  const { getFirestore, collection, query, where, getDocs } =
    await import(`https://www.gstatic.com/firebasejs/${VER}/firebase-firestore.js`);
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const snap = await getDocs(query(collection(getFirestore(app), "characters"), where("published", "==", true)));
  return snap.docs.map(d => normalize({ ...d.data(), id: d.id }));
}

let cache = null;
export function loadCharacters() {
  cache ??= (async () => {
    let list = [];
    try {
      list = await loadFirestoreCharacters();
    } catch (e) {
      console.warn("[characters] Firestore 로드 실패 → characters.json 폴백:", e);
    }
    if (!list.length) list = await loadStaticCharacters().catch(() => []);
    return list
      .filter(c => c.published && c.images.length)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  })();
  return cache;
}

export const esc = s => String(s ?? "").replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
