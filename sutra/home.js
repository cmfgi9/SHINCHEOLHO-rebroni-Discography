// 경전 서재 입구 — 오늘의 한 구절 (한국 날짜마다 바뀜). 스크립트가 없으면 HTML에 적힌 구절이 그대로 보인다.
// 우리말은 heart/index.html의 풀이와 같은 글이다. 한쪽을 고치면 함께 고친다.
const LINES = [
  { v: 2, han: "色卽是空 空卽是色", um: "색즉시공 공즉시색", ko: "모습이 그대로 비어 있음이고, 비어 있음이 그대로 모습이다." },
  { v: 3, han: "不生不滅 不垢不淨 不增不減", um: "불생불멸 불구부정 부증불감", ko: "새로 생겨난 적도 없고 사라지는 일도 없다. 더러워지지도 깨끗해지지도 않으며, 늘지도 줄지도 않는다." },
  { v: 7, han: "無智 亦無得", um: "무지 역무득", ko: "지혜라고 내세울 것도 없고, 얻었다고 할 것도 없다." },
  { v: 8, han: "心無罣碍 無罣碍故 無有恐怖", um: "심무가애 무가애고 무유공포", ko: "마음에 걸리는 것이 없고, 걸리는 것이 없으니 두려움도 없다." },
  { v: 8, han: "遠離顚倒夢想 究竟涅槃", um: "원리전도몽상 구경열반", ko: "거꾸로 된 꿈같은 생각에서 멀리 벗어나, 마침내 더없는 고요에 이른다." },
  { v: 10, han: "能除一切苦 眞實不虛", um: "능제일체고 진실불허", ko: "모든 괴로움을 덜어 주니, 참되어 헛됨이 없다." },
];

const box = document.getElementById("today");
const day = Math.floor((Date.now() + 9 * 3600e3) / 86400e3);
const line = LINES[day % LINES.length];
box.querySelector(".su-han").textContent = line.han;
box.querySelector(".su-um").textContent = line.um;
box.querySelector(".su-ko").textContent = line.ko;
box.querySelector("a").href = `heart/#v${line.v}`;
