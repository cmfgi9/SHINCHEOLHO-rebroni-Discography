// 반야심경 독송 — 한 글자에 목탁 한 번, 글자를 따라 표시한다. 소리는 브라우저에서 합성(파일·전송 없음).
import { settings, save, apply } from "../reader.js?v=2";

const REPEAT_LAST = 3;      // 마지막 진언은 세 번
const AHEAD = 1.6;          // 소리를 미리 예약하는 시간(초)

const root = document.querySelector(".su-read");
const playBtn = document.getElementById("chant-play");
const resetBtn = document.getElementById("chant-reset");
const tempo = document.getElementById("chant-tempo");
const tempoOut = document.getElementById("chant-tempo-out");
const moktak = document.getElementById("chant-moktak");
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- 본문 → 글자 목록 ----------
const verses = [...document.querySelectorAll("[data-chant]")];
const beats = [];   // { verse, ph, marks[] } | { rest: true }

function splitChars(el) {
  const text = el.textContent;
  el.textContent = "";
  return [...text].map(c => {
    const b = document.createElement("b");
    b.textContent = c;
    el.append(b);
    return b;
  });
}

function build() {
  verses.forEach((verse, vi) => {
    const own = [];
    for (const ph of verse.querySelectorAll(".su-ph")) {
      const han = splitChars(ph.querySelector(".su-han"));
      const um = splitChars(ph.querySelector(".su-um"));
      um.forEach((u, i) => own.push({ verse, ph, marks: [han[i], u] }));
    }
    const times = vi === verses.length - 1 ? REPEAT_LAST : 1;
    for (let k = 0; k < times; k++) beats.push(...own, { rest: true });
  });
}

// ---------- 재생 ----------
let engine = null;
let playing = false;
let next = 0;            // 다음에 예약할 글자
let nextAt = 0;          // 그 글자의 시각(오디오 시계)
let queue = [];          // 예약했지만 아직 화면에 표시하지 않은 글자 { i, at }
let shown = -1;          // 화면에 표시한 글자
let timer = 0, raf = 0, wake = null;

const step = () => 60 / settings.tempo;

function mark(i) {
  const old = beats[shown], now = beats[i];
  if (old && old.marks) old.marks.forEach(b => b.classList.remove("is-on"));
  if (old && old.ph && old.ph !== now?.ph) old.ph.classList.remove("is-now");
  shown = i;
  if (!now || now.rest) return;
  now.marks.forEach(b => b.classList.add("is-on"));
  if (now.ph !== old?.ph) {
    now.ph.classList.add("is-now");
    follow(now.ph);
  }
  if (!now.verse.classList.contains("is-now")) {
    root.querySelector(".su-verse.is-now, .su-title.is-now")?.classList.remove("is-now");
    now.verse.classList.add("is-now");
  }
}

function follow(el) {
  const r = el.getBoundingClientRect();
  const h = innerHeight;
  if (r.top > h * 0.22 && r.bottom < h * 0.62) return;
  scrollTo({ top: scrollY + r.top - h * 0.34, behavior: calm.matches ? "auto" : "smooth" });
}

function schedule() {
  if (!playing) return;
  const now = engine.now;
  if (nextAt < now) nextAt = now + 0.05;   // 화면이 가려져 타이머가 늦어진 경우
  while (next < beats.length && nextAt < now + AHEAD) {
    if (!beats[next].rest && settings.moktak) engine.bell("moktak", nextAt, 1, 0.55);
    queue.push({ i: next, at: nextAt });
    nextAt += step();
    next++;
  }
}

function frame() {
  if (!playing) return;
  const heard = engine.now - (engine.ctx.outputLatency || 0);
  let due = -1;
  while (queue.length && queue[0].at <= heard) due = queue.shift().i;
  if (due >= 0) mark(due);
  if (next >= beats.length && !queue.length) return finish();
  raf = requestAnimationFrame(frame);
}

async function start() {
  playBtn.disabled = true;
  try {
    if (!engine) {
      const { Engine } = await import("../../meditate/audio-engine.js?v=3");
      engine = new Engine();
    }
    await engine.play();
    engine.setMasterVolume(0.85);
  } catch (e) {
    playBtn.disabled = false;
    playBtn.firstChild.textContent = "소리를 켤 수 없어요 ";
    return;
  }
  playBtn.disabled = false;
  if (!settings.um) { settings.um = true; apply(); save(); }   // 따라 읽을 독음은 보이게
  if (next >= beats.length) next = 0;
  // 쉬었다 이어 갈 때는 읽던 구절의 첫 글자부터
  while (next > 0 && beats[next].ph && beats[next - 1].ph === beats[next].ph) next--;
  playing = true;
  root.classList.add("is-chanting");
  let lead = 0.3;
  if (next === 0) { engine.bell("bowl", engine.now + 0.2, 1, 0.6); lead = 2.6; }
  nextAt = engine.now + lead;
  queue = [];
  schedule();
  timer = setInterval(schedule, 200);
  raf = requestAnimationFrame(frame);
  label();
  try { wake = await navigator.wakeLock?.request("screen"); } catch (e) { wake = null; }
  if (!playing) releaseWake();
}

function releaseWake() { wake?.release().catch(() => {}); wake = null; }

function halt() {
  playing = false;
  clearInterval(timer);
  cancelAnimationFrame(raf);
  queue = [];
  releaseWake();
  label();
}

function pause() {
  engine.cancelScheduled("bell");
  halt();
  next = Math.max(0, shown);
  engine.pause();
}

function clear() {
  mark(-1);
  root.classList.remove("is-chanting");
  root.querySelectorAll(".is-now").forEach(el => el.classList.remove("is-now"));
}

function finish() {
  engine.bell("bowl", engine.now + 0.6, 1, 0.6);
  next = 0;
  halt();
  clear();
  setTimeout(() => { if (!playing) engine.pause(3); }, 9000);   // 마지막 울림이 사라진 뒤 정리
}

function reset() {
  if (playing) pause();
  next = 0;
  clear();
  label();
  scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" });
}

function label() {
  const [ko, en] = playing ? ["잠시 멈춤", "Pause"] : next > 0 ? ["이어서 독송", "Resume"] : ["독송 시작", "Chant along"];
  playBtn.innerHTML = `${ko} <small>${en}</small>`;
  resetBtn.hidden = !playing && next === 0;
}

function showTempo() {
  tempo.value = settings.tempo;
  tempoOut.textContent = `1분 ${settings.tempo}자`;
}

build();
settings.tempo = Math.min(220, Math.max(60, settings.tempo));
showTempo();
moktak.checked = settings.moktak;
label();

playBtn.addEventListener("click", () => (playing ? pause() : start()));
resetBtn.addEventListener("click", reset);
tempo.addEventListener("input", () => { settings.tempo = Number(tempo.value); showTempo(); });
tempo.addEventListener("change", save);
moktak.addEventListener("change", () => { settings.moktak = moktak.checked; save(); });
addEventListener("pagehide", () => { if (playing) pause(); });
