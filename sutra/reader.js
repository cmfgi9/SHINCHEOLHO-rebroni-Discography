// 경전 읽기 화면 공용 — 한자·독음·우리말·산스크리트어 켜고 끄기, 글자 크기.
// 설정은 이 기기에만 저장한다(localStorage rebroni-sutra-settings). 본문은 HTML에 있어 스크립트 없이도 모두 읽힌다.

const KEY = "rebroni-sutra-settings";
const LAYERS = ["han", "um", "ko", "sa"];
const SIZES = [0.88, 1, 1.15, 1.32, 1.5];
const DEFAULTS = { han: true, um: true, ko: true, sa: false, size: 1, tempo: 120, moktak: true };

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    const s = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k]) s[k] = saved[k];
    if (!SIZES[s.size]) s.size = DEFAULTS.size;
    return s;
  } catch (e) { return { ...DEFAULTS }; }
}

export const settings = load();

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* 저장이 막힌 브라우저 */ }
}

const root = document.querySelector(".su-read");
const buttons = [...document.querySelectorAll("[data-layer]")];
const here = LAYERS.filter(l => buttons.some(b => b.dataset.layer === l));   // 이 경전에 있는 층만

export function apply() {
  for (const l of LAYERS) root.classList.toggle(`show-${l}`, settings[l]);
  for (const b of buttons) b.setAttribute("aria-pressed", String(settings[b.dataset.layer]));
  root.style.setProperty("--su-size", SIZES[settings.size]);
  document.getElementById("su-smaller").disabled = settings.size === 0;
  document.getElementById("su-larger").disabled = settings.size === SIZES.length - 1;
}

for (const b of buttons) {
  b.addEventListener("click", () => {
    const layer = b.dataset.layer;
    // 마지막 하나는 끄지 않는다 (빈 화면 방지)
    if (settings[layer] && here.filter(l => settings[l]).length === 1) return;
    settings[layer] = !settings[layer];
    apply();
    save();
  });
}

for (const [id, step] of [["su-smaller", -1], ["su-larger", 1]]) {
  document.getElementById(id).addEventListener("click", () => {
    settings.size = Math.min(SIZES.length - 1, Math.max(0, settings.size + step));
    apply();
    save();
  });
}

// 다른 경전에서 켜 둔 층이 여기에 없으면 우리말을 보여 준다
if (!here.some(l => settings[l])) settings.ko = true;
apply();
