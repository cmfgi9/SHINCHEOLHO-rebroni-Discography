// 경전 본문 검색 — 반야심경·법구경·선가귀감을 우리말·독음·한자·번호·품과 대목 이름으로 찾는다.
// 목록(search.json)은 검색칸을 처음 쓸 때 한 번 받고, 찾는 일은 모두 기기 안에서 한다(검색어를 보내지 않음).
const DATA = new URL("search.json?v=5", import.meta.url);
const PAGE = 20;

// 같은 글자의 다른 모양을 하나로 (앞 글자 → 뒤 글자)
const FROM = [..."衆爲卽眞僞飮毀淸敎强愼絶甁靑徧亂産旣値幷緖說顔屛净无楽乐叅絃栢猫雞麁礙箇迹"];
const TO = [..."眾為即真偽飲毁清教強慎絕瓶青遍乱產既值并緒説顏屏淨無樂樂參弦柏貓鷄粗碍個跡"];
const VAR = new Map(FROM.map((c, i) => [c, TO[i]]));
const one = c => { const n = c.normalize("NFKC").toLowerCase(); return VAR.get(n) || n; };
const norm = s => [...s.normalize("NFC")].map(one).join("");

const form = document.getElementById("su-search");
const input = form.querySelector("input");
const state = form.querySelector(".su-search-state");
const list = form.querySelector(".su-hits");
const more = form.querySelector(".su-more");

let data = null, loading = null, hits = [], terms = [], shown = 0, timer = 0;

function load() {
  loading ||= fetch(DATA).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    const chapter = book => ([no, name, han, sub, first, last]) => ({ book, no, name, han, sub, first, last, key: norm(`${name} ${han} ${sub}`) });
    const verse = book => ([no, id, han, um, ko]) => ({ book: no ? book : "heart", no, id, v: Number(id.slice(1)), han, um, ko, nHan: norm(han), nUm: um, nKo: norm(ko) });
    data = {
      chapters: [...d.chapters.map(chapter("dhammapada")), ...d.days.map(chapter("seonga"))],
      verses: [...d.verses.map(verse("dhammapada")), ...d.passages.map(verse("seonga"))],
    };
  }).catch(e => { loading = null; throw e; });
  return loading;
}

// 짧은 낱말은 구절 안에서만, 긴 것은 구절을 이어서도 찾는다 (제악막작제선봉행)
function inPhrases(text, term) {
  return text.includes(term) || (term.length > 2 && text.replaceAll(" ", "").includes(term));
}
function has(x, term) {
  if (x.nKo.includes(term)) return true;
  if (/^[가-힣]+$/.test(term)) return term.length > 1 && inPhrases(x.nUm, term);
  return inPhrases(x.nHan, term);
}

function find(q) {
  const num = q.match(/^(\d{1,3})\s*번?$/);
  if (num) {
    const n = Number(num[1]);
    return data.verses.filter(x => x.no && x.id === `v${n}`);
  }
  const chap = q.match(/^(\d{1,2})\s*품$/);
  if (chap) return data.chapters.filter(c => c.book === "dhammapada" && c.no === Number(chap[1]));
  return [
    ...data.chapters.filter(c => terms.every(t => t.length > 1 && c.key.includes(t))),
    ...data.verses.filter(x => terms.every(t => has(x, t))),
  ];
}

// 찾은 낱말에 <mark>. joined면 띄어쓰기를 건너뛰고 맞춘다.
function marked(el, text, joined) {
  const chars = [...text], at = [];
  let flat = "";
  chars.forEach((c, i) => { if (joined && c === " ") return; for (const u of one(c)) { flat += u; at.push(i); } });
  const on = new Set();
  for (const t of terms) {
    if (joined && t.length < 2 && /[가-힣]/.test(t)) continue;
    for (let p = flat.indexOf(t); p >= 0; p = flat.indexOf(t, p + 1)) {
      const a = at[p], b = at[p + t.length - 1];
      if (joined && t.length <= 2 && b - a >= t.length) continue;
      for (let i = a; i <= b; i++) on.add(i);
    }
  }
  for (let i = 0; i < chars.length;) {
    const hit = on.has(i);
    let j = i;
    while (j < chars.length && on.has(j) === hit) j++;
    const part = chars.slice(i, j).join("");
    if (hit) { const m = document.createElement("mark"); m.textContent = part; el.append(m); }
    else el.append(part);
    i = j;
  }
}

function add(parent, tag, cls, text, joined) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (cls === "su-han") el.lang = "ko-Hani";
  marked(el, text, joined);
  parent.append(el);
}

// 어느 경전의 어디인지
function place(x) {
  if (x.book === "heart") return `반야심경 ${x.v ? `${x.v}번째 구절` : "제목"}`;
  const range = x.first === x.last ? x.first : `${x.first}–${x.last}`;
  if (x.name) return x.book === "seonga" ? `선가귀감 · ${range}번 단락` : `법구경 · ${range}번`;
  const { name } = data.chapters.find(c => c.book === x.book && c.no === x.no);
  return x.book === "seonga" ? `선가귀감 ${x.no}. ${name} · ${x.v}번 단락${x.id[0] === "g" ? "의 노래" : ""}` : `법구경 ${x.no}. ${name} ${x.v}번`;
}

function item(x) {
  const li = document.createElement("li"), a = document.createElement("a"), where = document.createElement("span");
  where.className = "su-hit-where";
  a.append(where);
  where.textContent = place(x);
  a.href = new URL(`${x.book}/${x.no ? `${x.no}/` : ""}${x.name ? "" : `#${x.id}`}`, import.meta.url).href;
  if (x.name) {
    add(a, "b", "su-serif", `${x.no}. ${x.name}`, false);
    add(a, "span", "su-ko", x.sub, false);
  } else {
    add(a, "span", "su-han", x.han, true);
    add(a, "span", "su-um", x.um, true);
    add(a, "span", "su-ko", x.ko, false);
  }
  li.append(a);
  return li;
}

function next() {
  const from = shown;
  list.append(...hits.slice(shown, shown + PAGE).map(item));
  shown = Math.min(hits.length, shown + PAGE);
  more.hidden = shown >= hits.length;
  return from;
}

async function run() {
  const raw = input.value.trim();
  history.replaceState({ ...history.state, suQuery: raw }, "");      // 결과를 보고 뒤로 오면 되살린다
  const q = raw.normalize("NFC").replace(/[ㄱ-ㅎㅏ-ㅣ]/g, "").trim();  // 아직 다 치지 않은 글자는 뺀다
  if (!q) { list.replaceChildren(); more.hidden = true; state.textContent = ""; return; }
  if (!data) {
    state.textContent = "본문을 불러오는 중…";
    try { await load(); } catch (e) { state.textContent = "본문을 불러오지 못했습니다. 잠시 뒤 다시 찾아 주세요."; return; }
    if (input.value.trim() !== raw) return;       // 기다리는 동안 바뀌었으면 다음 차례에 맡긴다
  }
  terms = norm(q).split(/[\s.,!?·…'"“”‘’]+/).filter(Boolean);
  hits = terms.length ? find(q) : [];
  shown = 0;
  list.replaceChildren();
  next();
  state.textContent = hits.length ? `${hits.length}곳을 찾았습니다.` : "찾은 곳이 없습니다. 다른 낱말이나 번호로 찾아보세요.";
}

input.addEventListener("focus", () => { load().catch(() => { /* 찾을 때 다시 받는다 */ }); }, { once: true });
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 150); });
form.addEventListener("submit", e => { e.preventDefault(); clearTimeout(timer); run(); if (matchMedia("(pointer: coarse)").matches) input.blur(); });
more.addEventListener("click", () => { const from = next(); list.children[from]?.querySelector("a").focus(); });

if (history.state?.suQuery) { input.value = history.state.suQuery; run(); }
