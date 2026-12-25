// 검색 목록(search.json) 만들기 — 본문 HTML에서 뽑는다. 본문을 고친 뒤 저장소 루트에서: node sutra/make-index.mjs
// 그리고 search.js 안의 search.json?v= 숫자를 올린다.
import { readFileSync, writeFileSync } from "node:fs";

const here = new URL("./", import.meta.url);
const html = path => readFileSync(new URL(path, here), "utf8");
const text = s => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const all = (s, re) => [...s.matchAll(re)].map(m => text(m[1]));

function verses(path, no) {
  return html(path).split('<li class="su-verse').slice(1).map(li => {
    const v = Number(li.match(/id="v(\d+)"/)[1]);
    const han = all(li, /<span class="su-han"[^>]*>(.*?)<\/span>/g), um = all(li, /<span class="su-um">(.*?)<\/span>/g);
    const ko = all(li, /<p class="su-ko[^"]*">([\s\S]*?)<\/p>/g).join(" ");
    if (!ko || !han.length || han.some((h, i) => [...h].length !== [...um[i]].length)) throw new Error(`${path} #v${v}`);
    return [no, v, han.join(" "), um.join(" "), ko];
  });
}

const chapters = [...html("dhammapada/index.html").matchAll(/<li><a href="(\d+)\/">(.*?)<\/a><\/li>/g)].map(([, no, row]) => {
  const get = re => text(row.match(re)[1]);
  const [first, last] = get(/su-toc-range">(.*?)<\/span>/).split("–").map(Number);
  return [Number(no), get(/<b[^>]*>(.*?)<\/b>/), get(/<span class="su-han"[^>]*>(.*?)<\/span>/), get(/su-toc-sub">(.*?)<\/span>/), first, last];
});
const list = [...verses("heart/index.html", 0), ...chapters.flatMap(c => verses(`dhammapada/${c[0]}/index.html`, c[0]))];
const nums = list.filter(x => x[0]).map(x => x[1]);
if (chapters.length !== 26 || nums.length !== 423 || nums.some((n, i) => n !== i + 1)) throw new Error("법구경 423게송이 차례대로 있지 않습니다");

const lines = a => a.map(x => JSON.stringify(x)).join(",\n");
writeFileSync(new URL("search.json", here), `{"chapters":[\n${lines(chapters)}\n],"verses":[\n${lines(list)}\n]}\n`);
console.log(`품 ${chapters.length} · 구절 ${list.length}`);
