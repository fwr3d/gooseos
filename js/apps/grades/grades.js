// Grades: type in each score as it comes back. Shows your current grade in
// every class and the average you need on what's left for an A, B or C.
//
// Classes come from Schedule (app "courses"). Grading weights live on the
// course as weights: [{ label, pct }]. The Syllabus Scanner puts them there;
// you can also type them in here. A class with no weights is graded on total points.
//
// Saved items:
//   app "grades", id "k-…": a class added here instead of in Schedule { code, name?, weights? }
//   app "grades", id "s-<courseId>": { cutoffs: { A, B, C, D } }   (percent; default 90/80/70/60)
//   app "grades", id "g-…": one graded item { course (course id), cat (weight label), title,
//                                             score (number, or null = still to come), outOf, at (ms the score was typed) }
//   app "grades", id "g-dl-<deadline id>": added when a graded deadline is marked done
//                                             { ...same, outOf: null until you type it, waiting: true, deadline, doneAt }
//                                             "waiting on a score" until the score goes in
//
// The math: each category's average is points earned / points possible. Your
// current grade is the weighted average of the categories that have a score.
// For "what do I need", every item still to come (and every category with
// nothing added yet) is assumed to get the same average x, and we solve for x.
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel, popMenu, ask } from "../kit.js";
import { courseColor } from "../deadlines/deadlines.js";

const APP = "grades", D = 864e5;
const LETTERS = ["A", "B", "C", "D"];
const DEFAULT_CUTOFFS = { A: 90, B: 80, C: 70, D: 60 };
const POINTS = "Points";   // the one bucket when a class has no weights

const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => { const n = parseFloat(String(v ?? "").replace(/[%\s,]/g, "")); return isFinite(n) ? n : NaN; };
const pct = (x, d = 1) => `${(Math.round(x * 10 ** d) / 10 ** d).toFixed(d).replace(/\.0+$/, "")}%`;
const pts = n => String(Math.round(n * 100) / 100);
const md = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const an = L => `${L === "A" || L === "F" ? "an" : "a"} ${L}`;
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/* ---------- data ---------- */
async function scheduleCourses() {
  try { const m = await import("../schedule/schedule.js"); return (await m.loadCourses()).map(c => ({ ...c, own: false })); }
  catch (e) { return []; }
}
async function loadAll() {
  const [sched, rows] = await Promise.all([scheduleCourses(), store.list(APP)]);
  const own = [], items = [], settings = {};
  for (const r of rows) {
    if (!r.data) continue;
    if (r.id.startsWith("k-") && r.data.code) own.push({ id: r.id, ...r.data, own: true });
    else if (r.id.startsWith("s-")) settings[r.id.slice(2)] = r.data;
    else if (r.id.startsWith("g-") && r.data.course) items.push({ id: r.id, ...r.data });
  }
  const courses = [...sched, ...own].sort((a, b) => a.code.localeCompare(b.code));
  return { courses, items, settings };
}
const cutoffsOf = (settings, id) => ({ ...DEFAULT_CUTOFFS, ...((settings[id] && settings[id].cutoffs) || {}) });
const weightsOf = c => (c.weights || []).filter(w => w && w.label && +w.pct > 0);

function letterOf(p, cut) {
  for (const L of LETTERS) if (p >= cut[L] - 1e-9) return L;
  return "F";
}
const rank = L => L === "F" ? 4 : LETTERS.indexOf(L);
const toneOf = L => L === "A" || L === "B" ? "good" : L === "C" ? "warn" : "bad";

/**
 * Everything about one class. `asOf` pretends scores typed after that moment
 * haven't come back yet (used for "dropped a letter this week").
 */
function grade(course, allItems, cut, asOf = Infinity) {
  const weights = weightsOf(course);
  const mine = allItems.filter(i => i.course === course.id);
  const graded = i => typeof i.score === "number" && isFinite(i.score) && (i.at || 0) <= asOf;
  const cats = (weights.length ? weights : [{ label: POINTS, pct: 100 }]).map(w => ({ label: w.label, w: +w.pct, items: [], earned: 0, possible: 0, toCome: 0, nGraded: 0, nToCome: 0 }));
  const loose = [];
  for (const i of mine) {
    const c = weights.length ? cats.find(c => same(c.label, i.cat)) : cats[0];
    if (!c) { loose.push(i); continue; }
    c.items.push(i);
    const out = +i.outOf > 0 ? +i.outOf : 0;
    if (graded(i)) { c.earned += i.score; c.possible += out; c.nGraded++; }
    else { c.toCome += out; c.nToCome++; }
  }
  const totalW = cats.reduce((n, c) => n + c.w, 0) || 1;
  // final = a + b * x, x = average on everything still to come
  let a = 0, b = 0, gW = 0, gSum = 0;
  for (const c of cats) {
    c.avg = c.possible > 0 ? c.earned / c.possible : null;
    const all = c.possible + c.toCome;
    if (all > 0) { a += c.w * c.earned / all; b += c.w * c.toCome / all; }
    else b += c.w;   // nothing added yet: all of it still to come
    if (c.avg !== null) { gW += c.w; gSum += c.w * c.avg; }
  }
  a /= totalW; b /= totalW;
  const current = gW > 0 ? gSum / gW * 100 : null;
  const need = {};
  for (const L of LETTERS) {
    const t = cut[L] / 100;
    if (b < 1e-9) need[L] = { kind: "done", final: a * 100 };
    else {
      const x = (t - a) / b;
      need[L] = x <= 0 ? { kind: "locked" } : x > 1 + 1e-9 ? { kind: "out", max: (a + b) * 100 } : { kind: "need", x: x * 100 };
    }
  }
  return {
    course, cats, loose, current, letter: current === null ? null : letterOf(current, cut),
    left: b * 100, counted: gW / totalW * 100, need, cut,
    nGraded: cats.reduce((n, c) => n + c.nGraded, 0), nToCome: cats.reduce((n, c) => n + c.nToCome, 0),
    weighted: weights.length > 0, weightSum: weights.reduce((n, w) => n + +w.pct, 0),
  };
}

/** Classes that dropped a letter in the last 7 days. */
async function drops(now = Date.now()) {
  const { courses, items, settings } = await loadAll();
  const out = [];
  for (const c of courses) {
    const cut = cutoffsOf(settings, c.id), g = grade(c, items, cut), was = grade(c, items, cut, now - 7 * D);
    if (g.letter && was.letter && rank(g.letter) > rank(was.letter)) out.push({ g, was });
  }
  return out;
}

async function putItem(id, data) { await store.put(APP, id, data); }

/* ---------- waiting on a score: graded deadlines you finished ---------- */
const isWaiting = i => !!i.waiting && typeof i.score !== "number";
/** exam, quiz, project or homework, from the syllabus type or the title; null for anything else. */
function gradedKind(d) {
  if (["exam", "quiz", "project", "homework"].includes(d.type)) return d.type;
  const t = d.title || "";
  if (/\b(exam|midterm|final)\b/i.test(t) && !/\bfinal\s+(paper|presentation|report|essay)\b/i.test(t) && !/\bproj(ect)?\b/i.test(t)) return "exam";
  if (/\bquiz(zes)?\b/i.test(t)) return "quiz";
  if (/\bproj(ect)?\b/i.test(t)) return "project";
  if (/\b(homework|hw|problem set|pset)\b/i.test(t)) return "homework";
  return null;
}
const CAT_WORDS = { exam: /exam|midterm|final|test/i, quiz: /quiz/i, project: /project/i, homework: /homework|\bhw\b|assignment|problem|pset/i };
const codeKey = s => String(s || "").replace(/\s+/g, "").toLowerCase();
/** A deadline was marked done. If it gets a grade, add it here with an empty score (once).
 *  Returns { id, code } when something was added, else null. */
export async function addWaiting(d) {
  const kind = d && d.id && d.course ? gradedKind(d) : null; if (!kind) return null;
  const { courses, items } = await loadAll();
  const course = courses.find(c => codeKey(c.code) === codeKey(d.course)); if (!course) return null;
  const id = "g-dl-" + d.id;
  if (items.some(i => i.id === id || i.deadline === d.id || (i.course === course.id && same(i.title, d.title)))) return null;
  const ws = weightsOf(course);
  const cat = ws.length ? ((ws.find(w => CAT_WORDS[kind].test(w.label)) || {}).label || "") : POINTS;
  await store.put(APP, id, { course: course.id, cat, title: d.title, score: null, outOf: null, at: null, waiting: true, deadline: d.id, doneAt: Date.now() });
  return { id, code: course.code };
}
/** The deadline went back to not done: drop its entry if no score went in yet. */
export async function dropWaiting(deadlineId) {
  const id = "g-dl-" + deadlineId, it = await store.get(APP, id);
  if (it && isWaiting(it)) await store.remove(APP, id);
}
async function saveWeights(course, weights) {
  const weightsFrom = { by: "you", at: Date.now() };
  if (course.own) { const raw = (await store.get(APP, course.id)) || { code: course.code }; await store.put(APP, course.id, { ...raw, weights, weightsFrom }); return; }
  const raw = await store.get("courses", course.id);
  if (raw) await store.put("courses", course.id, { ...raw, weights, weightsFrom });
}

/* ---------- view ---------- */
let ctx0, root, openId = null, target = "A";
const openCats = new Map();   // "<course>|<cat>" -> true/false when you open or fold a category
const $ = s => root.querySelector(s);
const wide = () => matchMedia("(min-width: 900px)").matches;
function setRoute() { history.replaceState(null, "", `${location.pathname}${location.search}#grades${openId ? "/" + encodeURIComponent(openId) : ""}`); }

function undoToast(msg, undo) {
  ctx0.toast(msg, { label: "Undo", run: async () => { const t = document.querySelector(".toast"); if (t) t.hidden = true; await undo(); render(); } });
}

import { latest } from "../../latest.js";
const render = latest(renderNow);
let shownCourse = null;
async function renderNow() {
  const data = await loadAll();
  if (openId && !data.courses.some(c => c.id === openId)) openId = null;
  // wide screens always show a class next to the list; phones show the list until you open one
  const course = data.courses.find(c => c.id === openId) || data.courses[0] || null;
  shownCourse = course;
  root.classList.toggle("gr-open", !!openId);
  root.classList.toggle("gr-none", !data.courses.length);
  const waiting = data.items.filter(i => isWaiting(i) && data.courses.some(c => c.id === i.course));
  const st = $("#gr-status");
  // on a phone only the part that matters fits: the class count drops out when something is waiting
  st.innerHTML = data.courses.length ? (waiting.length ? `<span class="ak-wide">${data.courses.length} class${data.courses.length === 1 ? "" : "es"} · </span><b>${waiting.length} waiting on a score</b>` : `${data.courses.length} class${data.courses.length === 1 ? "" : "es"}`) : "";
  st.hidden = !data.courses.length;
  renderList(data, course);
  if (course) renderCourse(course, data); else $("#gr-main").innerHTML = "";
}

function needLine(n, L) {
  if (!n) return "";
  if (n.kind === "done") return `Final: ${pct(n.final)}`;
  if (n.kind === "locked") return `${L} is locked in`;
  if (n.kind === "out") return `${L} is out of reach`;
  return `${L} needs ${pct(n.x, 1)}`;
}
/** The best letter still in reach, and what it takes. */
function bestReach(g) {
  for (const L of LETTERS) { const n = g.need[L]; if (n.kind === "locked" || n.kind === "need") return { L, n }; }
  return null;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
/** One line under each class: what it takes from here. */
function classLine(g) {
  const nWait = g.cats.reduce((n, c) => n + c.items.filter(isWaiting).length, 0) + g.loose.filter(isWaiting).length;
  const toCome = g.nToCome - nWait;
  if (g.current === null) return toCome ? `${toCome} still to come · no scores yet` : nWait ? `${nWait} waiting on a score` : "No scores yet";
  if (g.left <= 0.05) return `All graded · final ${pct(g.current)}, ${an(g.letter)}`;
  const best = bestReach(g);
  if (!best) return `Below a D even with 100% on the rest`;
  const lost = best.L !== "A" ? `${cap(an("A"))} is out of reach · ` : "";
  if (best.n.kind === "locked") return best.L === "A" ? "A locked in, even with zeros" : `${lost}${best.L} locked in`;
  const keep = g.letter && rank(g.letter) <= rank(best.L) ? "to keep" : "for";
  return best.L === "A" ? `Need ${pct(best.n.x, 1)} on the rest ${keep} an A` : `${lost}need ${pct(best.n.x, 1)} ${keep} ${an(best.L)}`;
}

const letterDot = L => `<span class="gr-lt">${L || "—"}</span>`;

function renderList({ courses, items, settings }, shown) {
  const side = $("#gr-side");
  if (!courses.length) {
    side.innerHTML = `
      <div class="ap-card pad gr-intro">
        <span class="gr-ic">${appIcon("grades")}</span>
        <h2>Know where you stand</h2>
        <p class="gr-note">Add each score as it comes back. Grades shows your grade in every class and what you need on the rest.</p>
        <a class="ak-solid" href="#schedule">Add classes in Schedule</a>
        <p class="gr-note">Scan a syllabus too, and its grading weights fill in here by themselves.</p>
        ${addClassForm()}
      </div>`;
    wireAddClass();
    return;
  }
  const gs = courses.map(c => grade(c, items, cutoffsOf(settings, c.id)));
  const waiting = items.filter(i => isWaiting(i) && courses.some(c => c.id === i.course)).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0));
  const codeOf = id => courses.find(c => c.id === id).code;
  side.innerHTML = `<section class="ap-card gr-classes">
    ${waiting.length ? `${kLabel("Waiting on a score")}
      ${waiting.map(i => `<button class="gr-wait" data-wait="${esc(i.id)}">
        <span class="ak-dot">${appIcon("deadlines")}</span>
        <span class="grow"><span class="t">${esc(i.title || "Untitled")}</span><span class="s">${esc([codeOf(i.course), i.cat && i.cat !== POINTS ? i.cat : "", i.doneAt ? `done ${md(i.doneAt)}${i.deadline ? " in Deadlines" : ""}` : ""].filter(Boolean).join(" · "))}</span></span>
        <span class="ak-chip orange sm">Add score</span></button>`).join("")}
      <p class="gr-hint">Finished, not graded yet. Tap one when the score comes back.</p>
      <span class="gr-sep"></span>` : ""}
    ${kLabel("Your classes", "from Schedule")}
    ${gs.map(g => {
      const col = courseColor(g.course.code), on = shown && shown.id === g.course.id;
      return `<button class="gr-class" data-class="${esc(g.course.id)}" aria-current="${on}">
        <span class="gr-class-top"><i class="gr-cdot" style="background:${col}"></i>
          <span class="grow"><span class="t">${esc(g.course.code)}</span>${g.course.name ? `<span class="s">${esc(g.course.name)}</span>` : ""}</span>
          ${g.current === null ? "" : `<span class="gr-num">${pct(g.current)}</span>`}${letterDot(g.letter)}</span>
        <span class="gr-meter"><i style="width:${g.current === null ? 0 : Math.max(0, Math.min(100, g.current))}%;background:${col}"></i></span>
        <span class="gr-sub">${esc(classLine(g))}${g.weighted ? "" : " · points"}</span>
      </button>`;
    }).join("")}
    <span class="gr-fill"></span>
    ${addClassForm()}
  </section>`;
  side.querySelectorAll("[data-class]").forEach(b => b.onclick = () => openCourse(b.dataset.class));
  side.querySelectorAll("[data-wait]").forEach(b => b.onclick = async () => {
    const it = items.find(i => i.id === b.dataset.wait); if (!it) return;
    await openCourse(it.course);
    const c = courses.find(x => x.id === it.course);
    editItem(it, grade(c, items, cutoffsOf(settings, c.id)));
  });
  wireAddClass();
}

const addClassForm = () => `<details class="gr-addclass"><summary>${svg("plus")}Class not in Schedule?</summary>
  <form class="ap-input" id="gr-newclass" autocomplete="off"><input id="gr-newcode" placeholder="Course code, like CS 25100" aria-label="Course code"><button class="ak-ghost sm" type="submit">Add</button></form></details>`;
function wireAddClass() {
  const f = $("#gr-newclass"); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault();
    const code = $("#gr-newcode").value.trim(); if (!code) return $("#gr-newcode").focus();
    const id = "k-" + uid();
    await store.put(APP, id, { code });
    openCourse(id);
  };
}
function openCourse(id) {
  openId = id; setRoute();
  if (!wide()) root.querySelector(".ap-scroll").scrollTop = 0;
  return render();
}

function needBig(n, L, g) {
  if (n.kind === "done") return `<span class="gr-need-v"><b>${pct(n.final)}</b><span>Everything's graded. That's your final, ${an(letterOf(n.final, g.cut))}.</span></span>`;
  if (n.kind === "locked") return `<span class="gr-need-v"><b class="good">Locked in</b><span>even zeros on everything left keep ${an(L)}</span></span>`;
  if (n.kind === "out") return `<span class="gr-need-v"><b class="bad">Out of reach</b><span>100% on the rest gets you ${pct(n.max)}, ${an(letterOf(n.max, g.cut))}</span></span>`;
  const tone = n.x > 95 ? "bad" : n.x > 85 ? "warn" : "";
  return `<span class="gr-need-v"><b class="${tone}">${pct(n.x, 1)}</b><span>average on the ${pct(g.left, 0)} still to come</span></span>`;
}

/** How much of each category is graded, sized by its weight. */
function weightBar(g, col) {
  const done = Math.max(0, Math.min(100, 100 - g.left));
  const cats = g.cats.filter(c => c.w > 0);
  return `<div class="gr-wbar">
    <div class="gr-wb" role="img" aria-label="${pct(done, 0)} of the grade is graded, ${pct(100 - done, 0)} still to come">${cats.map(c => {
      const all = c.possible + c.toCome, f = all > 0 ? c.possible / all * 100 : 0;
      return `<span style="flex:${c.w}"><i style="width:${f}%;background:${col}"></i></span>`;
    }).join("")}</div>
    ${g.weighted ? `<div class="gr-wbl">${cats.map(c => `<span style="flex:${c.w}"><b>${esc(c.label)}</b> ${pts(c.w)}%</span>`).join("")}</div>` : ""}
    <span class="gr-legend"><span><i style="background:${col}"></i>graded, ${pct(done, 0)}</span><span><i></i>still to come, ${pct(100 - done, 0)}</span></span>
  </div>`;
}

/** Where this class's weights came from. */
function weightSource(course) {
  const f = course.weightsFrom || {};
  if (f.by === "syllabus") return `<span class="gr-src"><span class="ak-dot">${appIcon("syllabus")}</span><span>From your syllabus scan${f.at ? `, ${md(f.at)}` : ""}</span></span>`;
  if (f.by === "you") return `<span class="gr-src"><span class="ak-dot">${appIcon("grades")}</span><span>Typed in by you${f.at ? `, ${md(f.at)}` : ""}</span></span>`;
  return `<span class="gr-src"><span class="ak-dot">${appIcon(course.own ? "grades" : "schedule")}</span><span>${course.own ? "Saved on this class here" : "Saved on the class in Schedule"}</span></span>`;
}

function renderCourse(course, { items, settings }) {
  const g = grade(course, items, cutoffsOf(settings, course.id));
  const n = g.need[target], col = courseColor(course.code);
  const catOpts = g.cats.map(c => `<option value="${esc(c.label)}">${esc(c.label)}</option>`).join("");
  const itemRow = i => {
    const done = typeof i.score === "number", wait = isWaiting(i);
    const p = done && +i.outOf > 0 ? i.score / i.outOf * 100 : null;
    const out = +i.outOf > 0 ? `<small>/${pts(i.outOf)}</small>` : "";
    return `<button class="gr-item ${done ? "" : "tocome"}" data-item="${esc(i.id)}">
      <span class="grow"><span class="t">${esc(i.title || "Untitled")}</span><span class="s">${done ? `Graded ${md(i.at || Date.now())}` : wait ? `Done${i.doneAt ? ` ${md(i.doneAt)}` : ""} · tap to add the score` : "Still to come"}</span></span>
      <span class="gr-score">${done ? `${pts(i.score)}${out}` : `—${out}`}</span>
      <span class="gr-pc">${p !== null ? `<span class="ak-chip blue sm">${pct(p, 0)}</span>` : wait ? `<span class="ak-chip orange sm">waiting</span>` : `<span class="ak-chip sm">to come</span>`}</span>
    </button>`;
  };
  const catOpen = c => { const k = course.id + "|" + c.label; return openCats.has(k) ? openCats.get(k) : c.items.length <= 5; };
  const catHtml = c => {
    const open = catOpen(c), nTo = c.nToCome;
    const sub = g.weighted ? `${pts(c.w)}% of grade` : "Graded on total points";
    const avg = c.avg !== null ? pct(c.avg * 100) : "";
    const items = c.items.slice().sort((a, b) => (typeof a.score === "number") - (typeof b.score === "number") || (b.at || 0) - (a.at || 0));
    return `<div class="gr-cat${open ? " open" : ""}">
      <button class="gr-cat-h" data-cat="${esc(c.label)}" aria-expanded="${open}"><span class="t">${esc(c.label)}</span>
        <span class="s">${sub}${open || !c.items.length ? "" : ` · ${c.nGraded} graded${nTo ? `, ${nTo} to come` : ""}`}</span><span class="grow"></span>
        <span class="gr-cat-avg">${avg}</span>${c.items.length ? svg("chevronDown") : ""}</button>
      ${open ? (items.length ? items.map(itemRow).join("") : g.weighted ? `<p class="gr-hint">Counts as still to come until you add something.</p>` : "") : ""}
    </div>`;
  };
  const others = ["A", "B", "C"].filter(L => L !== target).map(L => needLine(g.need[L], L)).join(" · ");
  $("#gr-main").innerHTML = `
    <section class="ap-card gr-hero">
      <div class="gr-now">
        <span class="gr-code"><i class="gr-cdot" style="background:${col}"></i>${esc(course.code)}<span class="ak-chip sm">${n.kind === "done" && g.nGraded ? "Final grade" : "Current grade"}</span></span>
        ${g.current === null ? `<span class="gr-big muted">—</span><span class="gr-note">Add your first score.</span>`
          : `<span class="gr-big"><span class="gr-lt big">${g.letter}</span>${pct(g.current)}</span>
             <span class="gr-note">From ${g.nGraded} score${g.nGraded === 1 ? "" : "s"}. ${g.letter === "F" ? `A D starts at ${pts(g.cut.D)}%.` : `${cap(an(g.letter))} starts at ${pts(g.cut[g.letter])}%.`}</span>`}
      </div>
      <span class="gr-vline"></span>
      <div class="gr-need">
        ${n.kind === "done" ? `${kLabel("Where it ended")}${g.nGraded ? needBig(n, target, g) : `<span class="gr-note">Nothing added yet.</span>`}
          <span class="gr-note">Add something that's still to come (leave the score empty) to see what you need on it.</span>`
        : `<span class="gr-need-head">${kLabel("What do I need?")}
          <span class="gr-seg" role="group" aria-label="Target grade">${["A", "B", "C"].map(L => `<button data-target="${L}" aria-pressed="${target === L}">${L}</button>`).join("")}</span></span>
          ${needBig(n, target, g)}
          <span class="gr-others">${esc(others)}</span>`}
        ${weightBar(g, col)}
      </div>
    </section>
    <div class="gr-pair">
      <section class="ap-card gr-cats">
        ${g.cats.map(catHtml).join("")}
        ${g.loose.length ? `<div class="gr-cat open bad"><div class="gr-cat-h"><span class="t">No category</span><span class="s">These don't count. Tap one to pick a category.</span></div>${g.loose.map(itemRow).join("")}</div>` : ""}
      </section>
      <div class="gr-aside">
        <form class="ak-card gr-add" id="gr-add" autocomplete="off">
          ${kLabel("Add a score")}
          <input class="field" name="title" placeholder="What was it? (Quiz 3)" aria-label="Name" required>
          <div class="gr-add-row"><input class="field" name="score" inputmode="decimal" placeholder="Score" aria-label="Score (leave empty if not graded yet)">
            <span class="gr-slash">/</span><input class="field" name="outOf" inputmode="decimal" placeholder="Out of" aria-label="Out of" required></div>
          <div class="gr-add-row">${g.weighted ? `<select class="field" name="cat" aria-label="Category">${catOpts}</select>` : `<span class="grow"></span>`}
            <button class="ak-solid" type="submit">Add</button></div>
          <span class="gr-note">Leave the score empty for something still to come.</span>
        </form>
        <section class="ak-card gr-weights">
          ${g.weighted ? `${kLabel("Grading weights")}
            <div class="gr-wlist">${g.cats.map(c => `<span class="ak-chip sm ink">${esc(c.label)} ${pts(c.w)}%</span>`).join("")}</div>
            ${weightSource(course)}
            ${Math.abs(g.weightSum - 100) > 0.01 ? `<span class="gr-note warn">These add up to ${pts(g.weightSum)}%, so each is scaled to fit.</span>` : ""}`
          : `${kLabel("No grading weights yet")}<span class="gr-note">Grading on total points for now. Scan the syllabus, or type the weights in.</span>`}
          <span class="gr-sep"></span>
          <span class="gr-cuth">Letter cutoffs</span>
          <div class="gr-cutl">${LETTERS.map(L => `<span><b>${L}</b>${pts(g.cut[L])}%</span>`).join("")}</div>
          <div class="gr-wacts"><button type="button" class="ak-ghost sm" id="gr-editw">${svg("pencil")}${g.weighted ? "Edit weights" : "Add weights"}</button>${g.weighted ? "" : `<a class="ak-ghost sm" href="#syllabus">Scan syllabus</a>`}</div>
        </section>
      </div>
    </div>`;

  root.querySelectorAll("[data-target]").forEach(b => b.onclick = () => { target = b.dataset.target; render(); });
  root.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => { const c = g.cats.find(x => x.label === b.dataset.cat); openCats.set(course.id + "|" + c.label, !catOpen(c)); render(); });
  const f = $("#gr-add");
  f.onsubmit = async e => {
    e.preventDefault();
    const title = f.title.value.trim(), outOf = num(f.outOf.value), raw = f.score.value.trim(), score = raw === "" ? null : num(raw);
    if (!title) return f.title.focus();
    if (!(outOf > 0)) { f.outOf.focus(); ctx0.toast("Out of needs a number, like 20"); return; }
    if (raw !== "" && !(score >= 0)) { f.score.focus(); ctx0.toast("Score needs a number"); return; }
    const id = "g-" + Date.now().toString(36) + uid();
    const cat = g.weighted ? f.cat.value : POINTS;
    await putItem(id, { course: course.id, cat, title, score, outOf, at: score === null ? null : Date.now() });
    await render();
    const nf = $("#gr-add"); if (nf.cat) nf.cat.value = cat; nf.title.focus();
    undoToast(`Added ${title}${score === null ? " (still to come)" : ` · ${pts(score)}/${pts(outOf)}`}`, () => store.remove(APP, id));
  };
  root.querySelectorAll("[data-item]").forEach(b => b.onclick = () => {
    const it = items.find(i => i.id === b.dataset.item); if (it) editItem(it, g);
  });
  $("#gr-editw").onclick = () => editWeights(course, g, settings);
}

function sheet(html) {
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet gr-sheet" role="dialog" aria-modal="true" autocomplete="off">${html}</form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  const c = f.querySelector('[data-act="cancel"]'); if (c) c.onclick = close;
  return { f, close };
}

function editItem(it, g) {
  const opts = g.cats.map(c => `<option value="${esc(c.label)}" ${same(c.label, it.cat) ? "selected" : ""}>${esc(c.label)}</option>`).join("");
  const wait = isWaiting(it);
  const { f, close } = sheet(`<h2>${wait ? "Add the score" : "Edit score"}</h2>
    <label>Name<input class="field" name="title" value="${esc(it.title)}" required></label>
    <div class="two"><label>Score<input class="field" name="score" inputmode="decimal" value="${typeof it.score === "number" ? pts(it.score) : ""}" placeholder="Not graded yet"></label>
      <label>Out of<input class="field" name="outOf" inputmode="decimal" value="${+it.outOf > 0 ? pts(it.outOf) : ""}" placeholder="100" required></label></div>
    ${g.weighted ? `<label>Category<select class="field" name="cat">${g.cats.some(c => same(c.label, it.cat)) ? "" : `<option value="" selected>Pick one</option>`}${opts}</select></label>` : ""}
    <div class="acts"><button type="button" class="pill-btn danger" data-act="del">Delete</button>
      <span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span></div>`);
  f.querySelector('[data-act="del"]').onclick = async () => {
    close(); await store.remove(APP, it.id); await render();
    const { id, ...data } = it;
    undoToast(`Deleted ${it.title}`, () => store.put(APP, id, data));
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const outOf = num(f.outOf.value), raw = f.score.value.trim(), score = raw === "" ? null : num(raw);
    if (!(outOf > 0)) return f.outOf.focus();
    if (raw !== "" && !(score >= 0)) return f.score.focus();
    if (f.cat && !f.cat.value) return f.cat.focus();
    const changed = score !== it.score;
    const { id, ...data } = it;
    if (score !== null) delete data.waiting;
    await putItem(id, { ...data, title: f.title.value.trim() || it.title, outOf, score, cat: f.cat ? f.cat.value : it.cat,
      at: score === null ? null : changed || !it.at ? Date.now() : it.at });
    close(); render();
  };
}

function editWeights(course, g, settings) {
  const ws = weightsOf(course).map(w => ({ label: w.label, pct: +w.pct }));
  const cut = cutoffsOf(settings, course.id);
  const row = (w = { label: "", pct: "" }) => `<div class="gr-wrow"><input class="field" data-w="label" value="${esc(w.label)}" placeholder="Exams" aria-label="Category">
    <input class="field" data-w="pct" inputmode="decimal" value="${w.pct === "" ? "" : pts(w.pct)}" placeholder="40" aria-label="Percent"><span>%</span>
    <button type="button" class="icon-btn" data-w="rm" aria-label="Remove">${svg("x")}</button></div>`;
  const { f, close } = sheet(`<h2>${esc(course.code)} grading</h2>
    <span class="note">${course.own ? "" : "Saved on the class, same place the Syllabus Scanner puts them. "}Leave empty to grade on total points.</span>
    <div class="gr-wrows">${(ws.length ? ws : [{ label: "", pct: "" }]).map(row).join("")}</div>
    <div class="gr-wfoot"><button type="button" class="ak-ghost sm" data-act="addw">${svg("plus")}Add category</button><span class="note" id="gr-wsum"></span></div>
    <label>Letter cutoffs (lowest percent for each)</label>
    <div class="gr-cuts">${LETTERS.map(L => `<label>${L}<input class="field" name="cut${L}" inputmode="decimal" value="${pts(cut[L])}"></label>`).join("")}</div>
    <div class="acts">${course.own ? `<button type="button" class="pill-btn danger" data-act="delclass">Delete class</button>` : "<span></span>"}
      <span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span></div>`);
  const rows = () => [...f.querySelectorAll(".gr-wrow")];
  const sum = () => { const s = rows().reduce((n, r) => n + (num(r.querySelector('[data-w="pct"]').value) || 0), 0); f.querySelector("#gr-wsum").textContent = s ? `Total ${pts(s)}%` : ""; };
  const wire = () => rows().forEach(r => {
    r.querySelector('[data-w="rm"]').onclick = () => { r.remove(); if (!rows().length) { f.querySelector(".gr-wrows").insertAdjacentHTML("beforeend", row()); wire(); } sum(); };
    r.querySelector('[data-w="pct"]').oninput = sum;
  });
  wire(); sum();
  f.querySelector('[data-act="addw"]').onclick = () => { f.querySelector(".gr-wrows").insertAdjacentHTML("beforeend", row()); wire(); rows().at(-1).querySelector("input").focus(); };
  const del = f.querySelector('[data-act="delclass"]');
  if (del) del.onclick = async () => {
    if (!(await ask(`Delete ${course.code}?`, "Its scores and weights go too, on all your devices."))) return;
    close();
    const { items } = await loadAll();
    for (const i of items.filter(i => i.course === course.id)) await store.remove(APP, i.id);
    await store.remove(APP, course.id); await store.remove(APP, "s-" + course.id);
    openId = null; setRoute(); render(); ctx0.toast(`Deleted ${course.code}`);
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const next = [];
    for (const r of rows()) {
      const label = r.querySelector('[data-w="label"]').value.trim(), p = num(r.querySelector('[data-w="pct"]').value);
      if (!label && !r.querySelector('[data-w="pct"]').value.trim()) continue;
      if (!label) return r.querySelector('[data-w="label"]').focus();
      if (!(p > 0 && p <= 100)) return r.querySelector('[data-w="pct"]').focus();
      if (next.some(w => same(w.label, label))) { ctx0.toast(`"${label}" is in there twice`); return; }
      next.push({ label, pct: p });
    }
    const cuts = {};
    for (const L of LETTERS) { const v = num(f["cut" + L].value); if (!(v >= 0 && v <= 100)) return f["cut" + L].focus(); cuts[L] = v; }
    if (!(cuts.A > cuts.B && cuts.B > cuts.C && cuts.C > cuts.D)) { ctx0.toast("Cutoffs should go down from A to D"); return; }
    await saveWeights(course, next);
    // scores typed while grading on points keep working: move them into the only category
    if (next.length === 1) {
      const { items } = await loadAll();
      for (const i of items.filter(i => i.course === course.id && same(i.cat, POINTS))) { const { id, ...d } = i; await store.put(APP, id, { ...d, cat: next[0].label }); }
    }
    const same4 = LETTERS.every(L => cuts[L] === DEFAULT_CUTOFFS[L]);
    if (same4) { if (settings[course.id]) await store.remove(APP, "s-" + course.id); }
    else await store.put(APP, "s-" + course.id, { cutoffs: cuts });
    close(); render(); ctx0.toast("Saved");
  };
}

/**
 * What one still-to-come item needs for each letter, if everything else still to come
 * scores your current average in its category (or your overall grade where a category
 * has no scores yet). With no scores at all, it's the same x as everything left.
 * Each value is { kind: "need", x (percent on this item) } | { kind: "locked" } | { kind: "out", max } | { kind: "done", final }.
 */
function needOnItem(course, allItems, cut, itemId) {
  const g = grade(course, allItems, cut);
  const it = allItems.find(i => i.id === itemId);
  const cat = it && g.cats.find(c => c.items.includes(it));
  if (!cat || typeof it.score === "number" || !(+it.outOf > 0)) return null;
  if (g.current === null) return g.need;
  const overall = g.current / 100, totalW = g.cats.reduce((n, c) => n + c.w, 0) || 1;
  let base = 0, slope = 0;
  for (const c of g.cats) {
    const all = c.possible + c.toCome, rate = c.avg ?? overall;
    if (all <= 0) { base += c.w * rate; continue; }
    const others = c.toCome - (c === cat ? +it.outOf : 0);
    base += c.w * (c.earned + others * rate) / all;
    if (c === cat) slope += c.w * +it.outOf / all;
  }
  base /= totalW; slope /= totalW;
  const need = {};
  for (const L of LETTERS) {
    const x = (cut[L] / 100 - base) / slope;
    need[L] = x <= 0 ? { kind: "locked" } : x > 1 + 1e-9 ? { kind: "out", max: (base + slope) * 100 } : { kind: "need", x: x * 100 };
  }
  return need;
}

const words = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * For an exam in Milestones: the score it needs for an A, B and C.
 * Finds the class by code and the still-to-come score whose name matches the exam.
 * Returns null when the class has no scores or items in Grades.
 *   { code, courseId, item: { title, outOf } | null, need: { A, B, C } }   (item null = the average on everything left)
 */
export async function examNeed({ course, title }) {
  if (!course) return null;
  const { courses, items, settings } = await loadAll();
  const c = courses.find(x => same(x.code, course)); if (!c) return null;
  const mine = items.filter(i => i.course === c.id); if (!mine.length) return null;
  const cut = cutoffsOf(settings, c.id), t = words(title);
  const open = mine.filter(i => typeof i.score !== "number" && +i.outOf > 0);
  const hit = t ? open.find(i => words(i.title) === t) || open.find(i => { const w = words(i.title); return w && (t.includes(w) || w.includes(t)); }) : null;
  const need = hit ? needOnItem(c, items, cut, hit.id) : grade(c, items, cut).need;
  if (!need) return null;
  return { code: c.code, courseId: c.id, item: hit ? { title: hit.title, outOf: +hit.outOf } : null, need: { A: need.A, B: need.B, C: need.C } };
}

/* ---------- for the rest of GooseOS ---------- */
/** Today's At a glance: only when a class dropped a letter this week. */
async function summary() {
  const d = await drops(); if (!d.length) return null;
  const worst = d.sort((a, b) => a.g.current - b.g.current)[0];
  const tone = worst.g.letter === "A" || worst.g.letter === "B" ? "warn" : "bad";
  return d.length === 1
    ? { label: "Grades", value: `${worst.g.course.code} down to ${worst.g.letter}`, sub: `Was ${an(worst.was.letter)} a week ago · ${pct(worst.g.current)} now`,
        pct: Math.max(0, Math.min(100, Math.round(worst.g.current))), tone, open: `#grades/${encodeURIComponent(worst.g.course.id)}` }
    : { label: "Grades", value: `${d.length} classes dropped a letter`, sub: d.map(x => `${x.g.course.code} ${x.was.letter}→${x.g.letter}`).join(" · "), tone, open: "#grades" };
}

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./grades.css", import.meta.url).href;
  document.head.appendChild(link);
}
async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("gr");
  el.innerHTML = `${appBar({ id: "grades", name: "Grades", statusId: "gr-status", moreId: "gr-more", homeId: "gr-home" })}
    <div class="ap-scroll"><div class="ap-body" id="gr-body"><div class="gr-cols"><aside class="gr-side" id="gr-side"></aside><div class="gr-main" id="gr-main"></div></div></div></div>`;
  $("#gr-home").insertAdjacentHTML("afterend", `<button class="ak-back gr-back" id="gr-back" aria-label="All classes">${svg("chevronLeft")}<span>Classes</span></button>`);
  $("#gr-back").onclick = () => { openId = null; setRoute(); render(); };
  $("#gr-more").onclick = e => popMenu(e.currentTarget, [
    shownCourse && { label: `${shownCourse.code} grading weights`, icon: "pencil", run: () => $("#gr-editw")?.click() },
    { label: "Add a class not in Schedule", icon: "plus", run: () => { if (!wide()) { openId = null; setRoute(); render().then(() => { const d = $(".gr-addclass"); if (d) { d.open = true; $("#gr-newcode").focus(); } }); return; } const d = $(".gr-addclass"); if (d) { d.open = true; $("#gr-newcode").focus(); } } },
    { label: "Scan a syllabus", icon: "scanText", run: () => { location.hash = "#syllabus"; } },
  ]);
  store.onChange(ch => { if ((ch.app === APP || ch.app === "courses") && ch.source === "remote" && ctx.isActive()) render(); });
}
async function show(arg) {
  openId = arg ? decodeURIComponent(arg) : null;
  await render();
}

// exported for tests
/** Each class's letter right now, and a 4.0 GPA from those letters (credits weigh in when a class has them). */
export async function standing() {
  const { courses, items, settings } = await loadAll();
  const list = courses.map(c => grade(c, items, cutoffsOf(settings, c.id))).filter(g => g.letter);
  const pts = { A: 4, B: 3, C: 2, D: 1, F: 0 };
  const w = g => +g.course.credits > 0 ? +g.course.credits : 1;
  const tw = list.reduce((n, g) => n + w(g), 0);
  return { list, gpa: tw ? list.reduce((n, g) => n + pts[g.letter] * w(g), 0) / tw : null };
}
export { grade, letterOf, drops, needOnItem, DEFAULT_CUTOFFS };
export default { id: APP, name: "Grades", icon: "calculator", tint: "violet", mount, show, summary };
