const L = window.LESSON;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const $ = (id) => document.getElementById(id);
const HINT = "Rasmni bosib yana tinglang va ovoz çiqarib takrorlang";
// Many later words have no picture: show a play sign in its place and say "tap the word", not "tap the picture".
const NOPIC_HINT = "Sözni bosib yana tinglang va ovoz çiqarib takrorlang";
window.noPic = (img) => {
  const card = img.closest(".word");
  card.classList.add("nopic");
  card.title = NOPIC_HINT;
  const tip = card.querySelector(".tip");
  if (tip) tip.textContent = NOPIC_HINT;
};
const LETTER_HINT = "Harfni bosib nomini yana tinglang";
const ARABIC = /[؀-ۿ]/;
const PASS = 0.8; // share of right answers that counts a part as learned
// Audio URLs carry the lesson data's version, so re-recorded clips are not served from the browser cache.
const VER = [...document.scripts].map((el) => el.src.match(/\/(?!app\.js)[\w-]+\.js\?v=(\w+)/)?.[1]).find(Boolean) ?? "";
const clip = (src) => `audio/${src}.mp3?v=${VER}`;

// The lesson is split into short parts; each part is its own run of screens.
const quizSteps = (quiz) => quiz.map((q, i) => ({ type: "quiz", q, i, lead: i === 0 ? `uz-${L.quiz.id}` : null, audio: q.audio ? `ar-${q.audio}` : null, after: q.show ? `ar-${q.show}` : null }));
const parts = L.sessions.map((p, n) => ({
  ...p, n,
  steps: [
    // The part's notes sit on its first screen and play after the intro, so the learner reaches the words sooner.
    { type: "intro", audio: `uz-${p.intro.id}`, more: (p.notes || []).map((b) => `uz-${b.id}`) },
    ...(p.words || []).map((w, i) => ({ type: "word", w, i, audio: `ar-${w.id}` })),
    ...(p.letters || []).map((l, i) => ({ type: "letter", l, i, audio: `ar-${l.id}` })),
    ...(p.tanwin ? [{ type: "explain", block: p.tanwin, audio: `uz-${p.tanwin.id}` }] : []),
    // A long rule may be split: its explanation and first examples, then the rest of the examples on a second screen.
    ...(p.patterns || []).flatMap((pt) => pt.split
      ? [{ type: "pattern", p: pt, audio: `uz-${pt.id}`, ex: pt.examples.slice(0, pt.split) },
         { type: "pattern", p: pt, audio: null, ex: pt.examples.slice(pt.split), more: true }]
      : [{ type: "pattern", p: pt, audio: `uz-${pt.id}`, ex: pt.examples }]),
    // A reading question shows the Arabic and plays it only after the answer, so the sound does not give it away.
    // The first question is preceded by the spoken instruction (lead) instead of a screen of its own.
    ...quizSteps(p.quiz),
    { type: "result" },
  ],
}));

// Every Arabic text the quiz may show, by id: words, letters' example words, pattern examples, reading lists.
const texts = {};
JSON.stringify(L, (k, v) => { if (v && v.id && v.ar) texts[v.id] = v; return v; });

// Answers survive a reload: one record per part in localStorage.
const store = (id) => `${L.id}:${id}`;
const answersOf = (part) => JSON.parse(localStorage.getItem(store(part.id)) || "{}");
const saveAnswers = (part, a) => localStorage.setItem(store(part.id), JSON.stringify(a));
const scoreOf = (part) => {
  const a = answersOf(part);
  return { right: part.quiz.filter((q, i) => a[i] === q.answer).length, done: Object.keys(a).length === part.quiz.length };
};

// Questions answered wrong come back in "Bugungi takror" until they are answered right: "<part id>/<question>".
const MISSED = `${L.id}:missed`;
const missed = () => JSON.parse(localStorage.getItem(MISSED) || "[]");
const REVIEW = "takror";
function reviewPart() {
  const quiz = missed().map((k) => {
    const [pid, i] = k.split("/");
    const q = parts.find((p) => p.id === pid)?.quiz[i];
    return q && { ...q, from: k };
  }).filter(Boolean);
  localStorage.removeItem(store(REVIEW));
  return { id: REVIEW, n: -1, title: "Bugungi takror", quiz, steps: [...quizSteps(quiz), { type: "result" }] };
}

// XP and a weekly streak, shared by every page of the course. The student sets how many days a week they study;
// a missed day breaks nothing, only a week below the goal does.
const STATS = "madina:stats";
const stats = () => ({ xp: 0, days: [], goal: 3, ...JSON.parse(localStorage.getItem(STATS) || "{}") });
const saveStats = (st) => localStorage.setItem(STATS, JSON.stringify(st));
const XP = 10; // per right answer
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const weekOf = (d) => { const m = new Date(d); m.setHours(12, 0, 0, 0); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return dayKey(m); };
function week(st) {
  const perWeek = {};
  st.days.forEach((k) => { const w = weekOf(new Date(`${k}T12:00`)); perWeek[w] = (perWeek[w] || 0) + 1; });
  const now = new Date();
  const thisWeek = perWeek[weekOf(now)] || 0;
  // The week in progress counts once it reaches the goal; until then it does not break the streak.
  let streak = 0;
  const d = new Date(now);
  if (thisWeek < st.goal) d.setDate(d.getDate() - 7);
  while ((perWeek[weekOf(d)] || 0) >= st.goal) { streak++; d.setDate(d.getDate() - 7); }
  return { thisWeek, streak };
}
function track(key, right) {
  const st = stats();
  const today = dayKey(new Date());
  if (!st.days.includes(today)) st.days.push(today);
  if (right) st.xp += XP;
  saveStats(st);
  const list = missed().filter((k) => k !== key);
  if (!right) list.push(key);
  localStorage.setItem(MISSED, JSON.stringify(list));
}

let part = null; // null = the lesson's home screen
let picked = null; // the recording chosen in a pick-the-sound question, before it is checked
let index = 0;
let answers = {};
let started = false; // browsers play sound only after the student has touched the page
let current = null;

function readHash() {
  const [id, step] = location.hash.slice(1).split("/");
  part = parts.find((p) => p.id === id) || null;
  index = part ? Math.min(Math.max(parseInt(step, 10) || 0, 0), part.steps.length - 1) : 0;
  answers = part ? answersOf(part) : {};
}

function play(src, button, then) {
  stop();
  const audio = new Audio(clip(src));
  current = { audio, button };
  button?.classList.add("playing");
  audio.onended = () => { button?.classList.remove("playing"); then?.(); };
  audio.play().catch(() => button?.classList.remove("playing"));
}
function stop() {
  if (!current) return;
  current.audio.pause();
  current.button?.classList.remove("playing");
  current = null;
}

const playBtn = (src, cls = "", label = "Tinglaş") =>
  `<button class="play ${cls}" data-src="${src}" aria-label="${label}">▶</button>`;
const explainBox = (src, text) => `<div class="explain">${playBtn(src, "main")}<p>${esc(text)}</p></div>`;
// Marks written on a tatweel (ـَ ـٌ) are tiny at heading size, so they get the class marks.
// A heading that lists single letters or marks ("س · ص — ingiçka va qalin", "ـَ ـِ ـُ — a, i, u") shows them left to right,
// in the order the Uzbek words after the dash name them; a word or phrase keeps its own right-to-left order.
const ONE_LETTER = /^ـ?[\u064B-\u0652\u0670]*[؀-ۿ][\u064B-\u0652\u0670]*ـ?$/;
const arHead = (s) => {
  const cls = `ar${s.includes("ـ") ? " marks" : ""}`;
  const items = s.split(/\s+(?:·\s+)?/);
  return items.length > 1 && items.every((x) => ONE_LETTER.test(x) || /^[؟،]$/.test(x))
    ? `<span class="ar-list">${items.map((x) => `<span class="${cls}" lang="ar">${esc(x)}</span>`).join(s.includes("·") ? '<span aria-hidden="true">·</span>' : "")}</span>`
    : `<span class="${cls}" lang="ar">${esc(s)}</span>`;
};
const title = (t) => t.split(" — ").map((s, i) => (i === 0 && /[؀-ۿ]/.test(s) ? arHead(s) : `<span>${i ? "— " : ""}${esc(s)}</span>`)).join("");
// Single words fit two to a row even on a phone; sentences need the whole width.
const short = (e) => e.ar.replace(/[\u064B-\u0652\u0670]/g, "").length <= 6;
const partName = (p) => (p.n < 0 ? p.title : `${p.n + 1}-qism · ${p.title}`);
const soundLabel = (q, j, done) => `${j + 1}-ovoz${done === undefined ? "" : ` · ${texts[q.sounds[j]].tr}`}`;
// Plain text with its Arabic runs set right to left.
const mixed = (t) => esc(t).replace(/[؀-ۿ](?:[؀-ۿ\s]*[؀-ۿ])?/g, (m) => `<span class="ar" lang="ar">${m}</span>`);
const forms = (l) => (l.joins === false ? [l.ar, l.ar, `ـ${l.ar}`, `ـ${l.ar}`] : [l.ar, `${l.ar}ـ`, `ـ${l.ar}ـ`, `ـ${l.ar}`]);
const FORM_NAMES = ["alohida", "boşida", "örtasida", "oxirida"];
const exampleBtn = (e) => `
  <button class="ex" data-src="ar-${e.id}" aria-label="${esc(e.uz || e.tr)} — tinglaş">
    <span class="play soft" aria-hidden="true">▶</span>
    <span class="text"><span class="ar" lang="ar">${esc(e.ar)}</span>
      <span class="meta"><span class="tr">${esc(e.tr)}</span>${e.uz ? `<span>${esc(e.uz)}${e.cognate ? ' <span class="chip">taniş söz</span>' : ""}</span>` : ""}</span></span>
  </button>`;
function newItems(p) {
  if (p.letters) return `${p.letters.length} ta yangi harf`;
  if (p.words) return `${p.words.length} ta yangi söz`;
  if (p.patterns) return `${p.patterns.length} ta mavzu`;
  return `${p.quiz.length} ta savol`;
}
function prompt(q) {
  if (q.sounds) return "Yozuvni öqing, ovozlarni tinglab töğrisini tanlang";
  if (q.where) return mixed(`Bu sözda ${q.where} harfi qayerda?`);
  if (q.show) return q.read ? "Öqing va töğri öqilişini tanlang" : "Öqing va maʼnosini tanlang";
  if (q.options.every((o) => ARABIC.test(o))) return "Tinglang va eşitganingizni tanlang";
  return "Tinglang va tarjimani tanlang";
}

// The part the main button opens from the lesson's home screen.
const upNext = () => parts.find((p) => !scoreOf(p).done) || parts[0];
const finished = () => parts.filter((p) => scoreOf(p).done).length;

// Previous and next lesson as two cards; the contents link stays a quiet text link under them.
function lessonNav() {
  const links = L.links || [];
  const next = links.find((l) => !l.href.startsWith("kitob") && l.uz.endsWith("→"));
  const prev = links.find((l) => !l.href.startsWith("kitob") && l.uz.startsWith("←"));
  const toc = links.find((l) => l.href.startsWith("kitob"));
  const name = (l) => esc((l.uz.match(/\d+A?-(?:kitob, \d+A?-dars|dars|kitob)/) || [l.uz.replace(/[←→]/g, "").trim()])[0]);
  const card = (l, cls, label) => (l ? `<a class="navcard ${cls}" href="${esc(l.href)}"><small>${label}</small><b>${name(l)}</b></a>` : "<span></span>");
  return `<nav class="lesson-nav" aria-label="Darslar">${card(prev, "prev", "← Oldingi")}${card(next, "fwd", "Keyingi →")}</nav>
    ${toc ? `<a class="link toc" href="${esc(toc.href)}">${esc(toc.uz.replace(/^←\s*/, ""))}</a>` : ""}`;
}

function statsBar() {
  const st = stats();
  const { thisWeek, streak } = week(st);
  return `<div class="stats">
    <span class="stat" title="Haftalik maqsadga yetgan haftalar ketma-ket"><b>${streak}</b> hafta ketma-ket</span>
    <span class="stat"><b>${st.xp}</b> XP</span>
    <span class="stat">Bu hafta <b>${Math.min(thisWeek, 7)} / ${st.goal}</b> kun</span>
    <label class="stat goal">Maqsad <select data-goal aria-label="Haftalik maqsad">${[2, 3, 5, 7].map((g) => `<option value="${g}" ${g === st.goal ? "selected" : ""}>haftasiga ${g} kun</option>`).join("")}</select></label>
  </div>`;
}

const views = {
  home: () => `
    <div class="screen">
      <div class="lesson-head">
        <h1>${mixed(L.title.split(":").slice(1).join(":").trim() || L.title)}</h1>
        <div class="lesson-progress"><span class="meter" aria-hidden="true"><span style="width:${(finished() / parts.length) * 100}%"></span></span>
          <span>${finished()} / ${parts.length} qism tugallandi</span></div>
      </div>
      ${statsBar()}
      <div class="parts">${missed().length ? `<button class="part review" data-review>
          <span class="num" aria-hidden="true">↻</span>
          <span class="text"><span class="name">Bugungi takror</span><span class="meta">${missed().length} ta savol: oldin xato javob berganlaringiz</span></span>
        </button>` : ""}${parts.map((p) => {
        const { right, done } = scoreOf(p);
        const status = done ? `${right} / ${p.quiz.length} töğri` : newItems(p);
        return `<button class="part ${done ? "done" : ""}${p === upNext() ? " up-next" : ""}" data-part="${p.id}">
          <span class="num">${done ? "✓" : p.n + 1}</span>
          <span class="text"><span class="name">${mixed(partName(p))}</span><span class="meta">${esc(status)}</span></span>
          <span class="go" aria-hidden="true">›</span>
        </button>`;
      }).join("")}</div>
      ${lessonNav()}
      <details class="credits"><summary>Manbalar</summary><p>${esc(L.credits)}</p></details>
    </div>`,
  intro: (s) => `
    <div class="screen center">
      <p class="kicker">${esc(L.title)}</p>
      <h1>${mixed(partName(part))}</h1>
      ${explainBox(s.audio, part.intro.uz)}
      ${(part.notes || []).map((b) => `<h2>${title(b.title)}</h2>${explainBox(`uz-${b.id}`, b.uz)}`).join("")}
      ${part.vocab ? `<p class="note">${esc(part.vocab.uz)}</p>` : ""}
    </div>`,
  explain: (s) => `
    <div class="screen center">
      <h2>${title(s.block.title)}</h2>
      ${explainBox(s.audio, s.block.uz)}
    </div>`,
  word: (s) => `
    <div class="screen">
      <p class="kicker">Yangi söz · ${s.i + 1} / ${part.words.length}</p>
      <button class="word main" data-src="${s.audio}" aria-label="${esc(s.w.uz)} — tinglaş" title="${HINT}">
        <span class="pic">${s.i === 0 ? `<span class="tip" role="note">${HINT}</span>` : ""}<img src="img/${s.w.id}.svg" alt="" onerror="noPic(this)"><span class="play big soft" aria-hidden="true">▶</span></span>
        <span class="ar" lang="ar">${esc(s.w.ar)}</span>
        <span class="tr">${esc(s.w.tr)}</span>
        <span class="uz">${esc(s.w.uz)}</span>${s.w.cognate ? '<span class="chip">taniş söz</span>' : ""}
      </button>
    </div>`,
  letter: (s) => `
    <div class="screen">
      <p class="kicker">Yangi harf · ${s.i + 1} / ${part.letters.length}</p>
      <button class="letter main" data-src="${s.audio}" aria-label="${esc(s.l.tr)} — tinglaş" title="${LETTER_HINT}">
        <span class="pic">${s.i === 0 ? `<span class="tip" role="note">${LETTER_HINT}</span>` : ""}<span class="ar" lang="ar">${esc(s.l.ar)}</span></span>
        <span class="tr">${esc(s.l.tr)}</span>
      </button>
      <p class="sound">Tovuşi: <b>${esc(s.l.sound)}</b></p>
      <div class="forms">${forms(s.l).map((f, i) => `
        <div class="form"><span class="ar" lang="ar">${esc(f)}</span><span class="lab">${FORM_NAMES[i]}</span></div>`).join("")}</div>
      ${exampleBtn(s.l.word)}
    </div>`,
  pattern: (s) => `
    <div class="screen">
      ${s.more ? `<p class="kicker">Yana misollar</p>` : ""}
      <h2>${title(s.p.title)}</h2>
      ${s.more ? "" : explainBox(s.audio, s.p.uz)}
      <div class="examples${s.ex.every(short) ? " short" : ""}">${s.ex.map(exampleBtn).join("")}</div>
    </div>`,
  quiz: (s) => {
    const done = answers[s.i];
    return `
    <div class="screen">
      <p class="kicker">${esc(L.quiz.title)} · ${s.i + 1} / ${part.quiz.length}</p>
      <div class="question">${s.q.see
        ? `<div class="show${s.q.see.length > 16 ? " long" : ""}"><span class="ar" lang="ar">${esc(s.q.see)}</span></div>`
        : s.q.show
        ? `<button class="show main${texts[s.q.show].ar.length > 16 ? " long" : ""}" data-src="${s.after}" ${done === undefined ? "disabled" : ""} aria-label="Tinglaş"><span class="ar" lang="ar">${esc(texts[s.q.show].ar)}</span></button>`
        : playBtn(s.audio, "big main", "Savolni tinglaş")}<span class="muted">${prompt(s.q)}</span></div>
      <div class="options${!s.q.sounds && s.q.options.every((o) => ONE_LETTER.test(o)) ? " letters" : ""}">${s.q.sounds
        ? s.q.sounds.map((id, j) => {
          const cls = done === undefined ? (j === picked ? "picked" : "") : j === s.q.answer ? "right" : j === done ? "wrong" : "";
          return `<button class="option sound ${cls}" data-option="${j}" data-src="ar-${id}"><span class="play soft" aria-hidden="true">▶</span> ${esc(soundLabel(s.q, j, done))}</button>`;
        }).join("")
        : s.q.options.map((o, j) => {
          const cls = done === undefined ? "" : j === s.q.answer ? "right" : j === done ? "wrong" : "";
          return `<button class="option ${cls}" data-option="${j}" ${done === undefined ? "" : "disabled"}>${mixed(o)}</button>`;
        }).join("")}</div>
      <div class="feedback ${done === undefined ? "" : done === s.q.answer ? "right" : "wrong"}" role="status">${
        done === undefined ? "" : done === s.q.answer ? `Töğri! +${XP} XP` : `Töğri javob: ${s.q.sounds ? esc(soundLabel(s.q, s.q.answer, done)) : mixed(s.q.options[s.q.answer])}`}</div>
    </div>`;
  },
  result: () => {
    const { right } = scoreOf(part);
    const passed = right >= part.quiz.length * PASS;
    return `
    <div class="screen center">
      <p class="kicker">${mixed(partName(part))} tugadi</p>
      <div class="score">${right} / ${part.quiz.length}</div>
      <p class="xp">+${right * XP} XP</p>
      <p class="muted" style="text-align:center">${part.id === REVIEW
        ? (right === part.quiz.length ? "Barakalla! Takrorlaş uçun savol qolmadi." : "Xato qilgan savollaringiz keyingi takrorda yana çiqadi.")
        : passed
        ? (right === part.quiz.length ? "Barakalla! Hammasi töğri." : part.n + 1 < parts.length ? "Yaxşi! Keyingi qismga öting." : "Yaxşi! Hamma qismlarni tugatdingiz.")
        : "Bu qismni yana bir bor takrorlang: misollarni tinglab, savollarga qaytadan javob bering."}</p>
      ${part.id === REVIEW ? "" : `<button class="link" data-restart><span aria-hidden="true">↻</span> Qismni qaytadan boşlaş</button>`}
    </div>`;
  },
};

function nextLabel(s) {
  if (!part) return finished() === parts.length ? "Takrorlaş" : parts.some((p) => Object.keys(answersOf(p)).length) ? "Davom etiş" : "Boşlaş";
  if (s.type === "intro") return "Boşlaş";
  if (s.type === "quiz" && answers[s.i] === undefined) return s.q.sounds && picked !== null ? "Tekşiriş" : "Javobni tanlang";
  if (s.type === "result") return part.n >= 0 && part.n + 1 < parts.length ? "Keyingi qism" : "Qismlar röyxatiga";
  return "Davom etiş";
}

// Where the learner is, as in Navigate's lesson header: book · lesson · part.
const BOOK_NO = (L.id.match(/^madina(\d)-/) || [0, "1"])[1];
const BOOK = BOOK_NO === "0" ? "Tayyorlov" : `${BOOK_NO}-kitob`;
const LESSON = BOOK_NO === "0" ? "" : L.title.split(":")[0];
function crumb() {
  const bits = [LESSON, part && part.n >= 0 ? `${part.n + 1}-qism` : ""].filter(Boolean).map(esc);
  return `<span class="badge">${esc(BOOK)}</span>${bits.join(" · ")}`;
}
document.querySelector(".top").insertAdjacentHTML("afterend", '<div class="crumb" id="crumb"></div>');

function render(direction = "fwd") {
  stop();
  if (direction !== "still") picked = null;
  const s = part ? part.steps[index] : { type: "home" };
  $("stage").innerHTML = views[s.type](s);
  $("stage").firstElementChild.classList.add(direction);
  $("stage").scrollTop = 0;
  const progress = part ? Math.round((index / (part.steps.length - 1)) * 100) : 0;
  $("bar").style.width = `${progress}%`;
  $("progress").setAttribute("aria-valuenow", progress);
  $("count").textContent = part ? `${index + 1}/${part.steps.length}` : "";
  $("crumb").innerHTML = crumb();
  $("back").disabled = !part;
  document.querySelector(".app").classList.toggle("at-home", !part);
  const next = $("next");
  next.textContent = nextLabel(s);
  next.classList.toggle("wait", s.type === "quiz" && answers[s.i] === undefined && !(s.q.sounds && picked !== null));
  history.replaceState(null, "", part ? `#${part.id}/${index}` : location.pathname + location.search);
  const main = $("stage").querySelector(".main");
  const chain = (srcs) => srcs.length && play(srcs[0], $("stage").querySelector(`[data-src="${srcs[0]}"]`), () => chain(srcs.slice(1)));
  const question = () => s.audio && play(s.audio, main, () => chain(s.more || []));
  if (started && direction !== "still") s.lead ? play(s.lead, null, question) : question();
  const after = part?.steps[index + 1]?.audio;
  if (after) new Audio(clip(after)).preload = "auto";
}

function open(p, at = 0) {
  part = p; index = at; answers = p ? answersOf(p) : {};
  // The contents page offers "Davom etiş" from here: the last part opened, on any page of the course.
  if (p && p.id !== REVIEW) localStorage.setItem("madina:last", JSON.stringify({ page: location.pathname.split("/").pop() || "index.html", part: p.id, at: Date.now() }));
  render(p ? "fwd" : "back");
}

function go(delta, fromButton = false) {
  if (!part) {
    if (delta > 0 && fromButton) open(upNext());
    return;
  }
  const s = part.steps[index];
  if (delta > 0 && s.type === "quiz" && answers[s.i] === undefined) {
    if (fromButton && s.q.sounds && picked !== null) answer(picked);
    return;
  }
  if (delta > 0 && s.type === "result") {
    if (fromButton) open(part.n >= 0 ? parts[part.n + 1] || null : null); // a swipe never leaves the result screen
    return;
  }
  if (delta < 0 && index === 0) return open(null);
  index += delta;
  render(delta > 0 ? "fwd" : "back");
}

// Any touch, click or key counts as permission to play sound from here on.
["pointerdown", "keydown"].forEach((t) => document.addEventListener(t, () => { started = true; }, { capture: true }));
$("next").addEventListener("click", () => go(1, true));
$("back").addEventListener("click", () => go(-1, true));
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
  if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
});

function answer(j) {
  const s = part.steps[index];
  answers[s.i] = j;
  saveAnswers(part, answers);
  track(s.q.from || `${part.id}/${s.i}`, j === s.q.answer);
  render("still");
  if (s.after) play(s.after, $("stage").querySelector(".show"));
  $("next").focus();
}

$("stage").addEventListener("change", (e) => {
  if (!e.target.matches("[data-goal]")) return;
  saveStats({ ...stats(), goal: Number(e.target.value) });
  render("still");
});

$("stage").addEventListener("click", (e) => {
  if (e.target.closest("[data-review]")) return open(reviewPart());
  const card = e.target.closest("[data-part]");
  if (card) return open(parts.find((p) => p.id === card.dataset.part));
  if (e.target.closest("[data-restart]")) {
    localStorage.removeItem(store(part.id));
    return open(part);
  }
  const option = e.target.closest(".option");
  if (option) {
    const s = part.steps[index];
    const j = Number(option.dataset.option);
    // A recording option plays when tapped; it is only checked with the Tekşiriş button.
    if (s.q.sounds) {
      if (answers[s.i] === undefined) { picked = j; render("still"); }
      const again = $("stage").querySelector(`.option[data-option="${j}"]`);
      return play(option.dataset.src, again.querySelector(".play"));
    }
    if (answers[s.i] !== undefined) return;
    return answer(j);
  }
  const playable = e.target.closest("[data-src]");
  if (playable) play(playable.dataset.src, playable.classList.contains("ex") ? playable.querySelector(".play") : playable);
});

// Swipe between screens; a mostly vertical move scrolls instead.
let touch = null;
$("stage").addEventListener("touchstart", (e) => { touch = e.touches[0]; }, { passive: true });
$("stage").addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.clientX;
  const dy = e.changedTouches[0].clientY - touch.clientY;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
}, { passive: true });

readHash();
render();
