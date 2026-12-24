// Rebroni Light DAW — 스템 파일 이름 읽기 (화면과 무관한 순수 함수)
// Suno: '곡 (Vocals).wav' … '곡 (1).wav'(완성곡). 다른 도구: 'vocals.wav' · 'song_drums.wav'

const STEMS = [
  [/back(ing)?[ _-]*vocal|chorus|harmon|choir/i, "Backing Vocals 코러스"], // "Vocals"보다 먼저
  [/vocal|vox|voice|lead/i, "Vocals 보컬"],
  [/drum|kick|snare/i, "Drums 드럼"],
  [/bass/i, "Bass 베이스"],
  [/guitar/i, "Guitar 기타"],
  [/piano|keys?\b|keyboard/i, "Keys 건반"],
  [/synth|pad/i, "Synth 신스"],
  [/string|violin|cello/i, "Strings 현악"],
  [/brass|trumpet|horn/i, "Brass 금관"],
  [/wood ?wind|flute|sax|clarinet/i, "Woodwinds 목관"],
  [/perc/i, "Percussion 퍼커션"],
  [/\bfx\b|effect/i, "FX 효과"],
  [/instrumental|\binst\b|backing ?track/i, "Instrumental 반주"],
  [/other|misc/i, "Other 그 밖의 소리"],
];
const VOCAL = "Vocals 보컬", CHOIR = "Backing Vocals 코러스", INST = "Instrumental 반주";
const ORDER = [VOCAL, CHOIR]; // 보컬이 맨 위, 나머지는 STEMS 순서
const SONG = /^(full[ _-]?)?(mix|song|master|original)$|^full$|^(완성곡|원곡)$/i;

const bare = (n) => String(n).normalize("NFC").replace(/\.[^.]+$/, "").trim();
const noCopy = (n) => n.replace(/\s*\(\d+\)$/, "").trim(); // 내려받을 때 붙는 (1)
const roleOf = (s) => (STEMS.find(([re]) => re.test(s)) || [])[1] || null;

// 마지막으로 맞는 괄호 = 악기, 그 앞 = 곡 제목
function fromParen(n) {
  const hit = [...noCopy(n).matchAll(/\(([^()]+)\)/g)].filter((m) => roleOf(m[1])).pop();
  return hit ? { role: roleOf(hit[1]), title: noCopy(n).slice(0, hit.index).trim() } : null;
}
function fromWord(n) {
  const s = noCopy(n), cut = Math.max(s.lastIndexOf("_"), s.lastIndexOf("-"));
  const tail = cut >= 0 ? roleOf(s.slice(cut + 1)) : null;
  return tail ? { role: tail, title: s.slice(0, cut).trim() } : roleOf(s) ? { role: roleOf(s), title: "" } : null;
}

// 파일 이름들 → 스템 묶음이 아니면 null, 맞으면 { title, sure, items: [{ index, track, ref }] } (트랙 순서대로)
// sure = 이름만으로 한 곡의 스템이 분명함(괄호·같은 제목·'vocals.wav' 같은 한 낱말) — 스템 버튼이 아닌 길에서는 이때만 스템으로 다룬다
// ref = 완성곡·반주처럼 스템과 소리가 겹치는 파일 → 비교용 트랙
export function planStems(names) {
  const ns = names.map(bare);
  // 괄호로 적힌 파일이 있으면 괄호만 믿는다 — 곡 제목의 'Voice'·'Bass'를 악기로 읽지 않게
  const paren = ns.map(fromParen);
  const byParen = paren.filter(Boolean).length >= 2;
  let hits = byParen ? paren : ns.map(fromWord);
  const count = new Map();
  for (const h of hits) if (h && h.title) count.set(h.title, (count.get(h.title) || 0) + 1);
  const title = [...count].sort((a, b) => b[1] - a[1]).map(([t]) => t)[0] || "";
  const isSong = (n) => {
    const s = noCopy(n);
    return (title && s === title) || SONG.test(s) || SONG.test(s.slice(Math.max(s.lastIndexOf("_"), s.lastIndexOf("-")) + 1).trim());
  };
  // 'Piano Ver.' 같은 괄호가 제목에 든 완성곡
  hits = hits.map((h, i) => (h && isSong(ns[i]) ? null : h));
  if (hits.filter(Boolean).length < 2) return null;
  const parts = hits.some((h) => h && ![VOCAL, CHOIR, INST].includes(h.role)); // 악기별로 나뉜 묶음이면 반주는 겹친다
  const items = ns.map((n, index) => {
    const h = hits[index];
    if (!h) return isSong(n) ? { index, order: 100, track: "완성곡", ref: true } : { index, order: 90, track: n, ref: false };
    const o = ORDER.indexOf(h.role);
    return h.role === INST && parts ? { index, order: 101, track: "반주", ref: true }
      : { index, order: o >= 0 ? o : 2 + STEMS.findIndex(([, name]) => name === h.role), track: h.role, ref: false };
  }).sort((a, b) => a.order - b.order);
  const sure = byParen || (count.get(title) || 0) >= 2 || hits.every((h, i) => !h || !/\s/.test(noCopy(ns[i])));
  return { title, sure, items };
}
