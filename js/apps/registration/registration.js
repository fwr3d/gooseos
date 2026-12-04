// Registration: plan next semester's classes. Your degree requirements live in one list (pasted once,
// checked off as you take them). Draft next semester with section times and see clashes, missing
// prerequisites and your credit load before your window opens. Reminders ping you when registration
// opens and before the last day to drop.
//
// Saved items (app "registration"):
//   "r-…": a requirement { code: "CS 25100", name, credits, group: "CS core", prereqs: ["CS 18200"], done, order }
//          order = its place in the list (pasted lists keep their order; groups show in first-seen order)
//   "plan": { term: "Fall 2027", regOpens (ms) | null, regDone, dropBy (ms, 11:59 PM that day) | null, dropDone,
//             courses: [{ id, code, name, credits, meetings: [{ id, days: "MWF", start: "09:30", end: "10:20" }] }] }
//   days use M T W R F S U (R = Thursday, U = Sunday), like Schedule.
// A class in Schedule that isn't checked off counts as "taking now": it meets prerequisites for next term.
import * as store from "../../store.js";
import { svg } from "../../icons.js";
import { kit, appBar, label, ask, popMenu } from "../kit.js";
import { loadCourses, fmtTime } from "../schedule/schedule.js";

const APP = "registration", PLAN = "plan", D = 864e5;
const WEEK = "MTWRFSU";
const DAY_BTN = { M: "M", T: "Tu", W: "W", R: "Th", F: "F", S: "Sa", U: "Su" };
const DAY_SHORT = { M: "Mon", T: "Tue", W: "Wed", R: "Thu", F: "Fri", S: "Sat", U: "Sun" };
const COLORS = ["#2f5bea", "#e5484d", "#22a45d", "#e08a00", "#8b5cf6", "#0e9fb0", "#db2777", "#64748b"];
const FULL_TIME = 12, HEAVY = 18;

const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").replace(/\s+/g, "").toUpperCase();
const toMin = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const pad = n => String(n).padStart(2, "0");
const plural = (n, w) => `${n} ${n === 1 ? w : /(s|x|ch|sh)$/.test(w) ? w + "es" : w + "s"}`;
const credits = n => `${+n % 1 ? (+n).toFixed(1) : +n} cr`;
const md = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const mdt = t => new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const localInput = t => { if (!t) return ""; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dateInput = t => { if (!t) return ""; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fromDate = v => { if (!v) return null; const [y, m, d] = v.split("-").map(Number); return +new Date(y, m - 1, d, 23, 59); };
const fromLocal = v => { if (!v) return null; const t = +new Date(v); return isFinite(t) ? t : null; };
/** "in 3d", "in 5h", "today", "passed" */
function inWhen(t, now = Date.now()) {
  const ms = t - now;
  if (ms < 0) return "passed";
  if (ms < 36e5) return `in ${Math.max(1, Math.round(ms / 6e4))}m`;
  if (ms < 2 * D) return `in ${Math.round(ms / 36e5)}h`;
  return `in ${Math.round(ms / D)}d`;
}

/* ---------- course codes and the paste parser ---------- */
const CODE = /\b([A-Z]{2,5})\s?-?\s?(\d{3,5}[A-Z]?)\b/g;
// words that look like a course code but aren't ("Fall 2027", "Year 2025", "Total 120")
const NOT_CODE = /^(FALL|YEAR|TERM|SEM|PAGE|ROOM|TOTAL|HOURS|HRS|CR|UNITS|CLASS|AND|THE|FOR|WITH|MIN|MAX)$/;
/** "cs25100" -> "CS 25100"; null when there's no code. */
export function cleanCode(s) {
  CODE.lastIndex = 0;
  const t = String(s || "").toUpperCase();
  let m;
  while ((m = CODE.exec(t))) if (!NOT_CODE.test(m[1])) return `${m[1]} ${m[2]}`;
  return null;
}
const codesIn = s => { const out = []; CODE.lastIndex = 0; let m; const t = String(s || ""); while ((m = CODE.exec(t))) if (!NOT_CODE.test(m[1])) out.push(`${m[1]} ${m[2]}`); return out; };

/**
 * A pasted degree plan or checklist -> requirements. One class per line; a line with no course code
 * starts a group ("Math", "CS core:"). Picks up credits like "(3)" or "4 cr", prerequisites after
 * "prereq", "requires" or "after", and marks a line done when it starts with x, [x] or ✓.
 */
export function parseList(text) {
  const out = [], seen = new Set();
  let group = "";
  for (let raw of String(text || "").split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    let done = false;
    const mark = line.match(/^(\[[xX✓✔]\]|[xX✓✔](?=\s)|-\s*\[[xX]\])\s*/);
    if (mark) { done = true; line = line.slice(mark[0].length); }
    line = line.replace(/^(\[\s?\]|[-*•·]|\d+[.)])\s*/, "");
    if (/\b(done|taken|completed)\b/i.test(line)) done = true;
    const split = line.search(/\b(pre-?req(uisite)?s?|requires?|after)\b\s*:?/i);
    const head = split >= 0 ? line.slice(0, split) : line, tail = split >= 0 ? line.slice(split) : "";
    const code = cleanCode(head);
    if (!code) {
      const g = line.replace(/[:\-–—]+$/, "").trim();
      if (g.length <= 60) group = g;
      continue;
    }
    if (seen.has(norm(code))) continue;
    seen.add(norm(code));
    const cr = head.match(/\((\d+(?:\.\d)?)\s*(?:cr\.?|credits?|credit hours?|hrs?|ch)?\)/i) || head.match(/\b(\d(?:\.\d)?)\s*(?:cr\.?|credits?|credit hours?|hrs?)\b/i);
    const name = head
      .replace(/\b([A-Za-z]{2,5})\s?-?\s?(\d{3,5}[A-Za-z]?)\b/, "")
      .replace(/\((\d+(?:\.\d)?)[^)]*\)/g, "").replace(/\b\d(?:\.\d)?\s*(?:cr\.?|credits?|credit hours?|hrs?)\b/ig, "")
      .replace(/\b(done|taken|completed)\b/ig, "")
      .replace(/^[\s:\-–—,.]+|[\s:\-–—,.(]+$/g, "").replace(/\s{2,}/g, " ");
    const prereqs = codesIn(tail.toUpperCase()).filter(c => norm(c) !== norm(code));
    out.push({ code, name, credits: cr ? +cr[1] : 3, group, prereqs: [...new Set(prereqs)], done });
  }
  return out;
}

/* ---------- data ---------- */
async function loadReqs() {
  return (await store.list(APP)).filter(r => r.id.startsWith("r-") && r.data && r.data.code)
    .map(r => ({ id: r.id, ...r.data, prereqs: r.data.prereqs || [] }))
    .sort((a, b) => (a.order ?? 1e15) - (b.order ?? 1e15) || a.code.localeCompare(b.code));
}
/** The next free spot at the end of the list. */
const nextOrder = reqs => reqs.reduce((n, r) => Math.max(n, (r.order ?? 0) + 1), 0);
async function loadPlan() {
  const p = await store.get(APP, PLAN);
  return { term: "", regOpens: null, regDone: false, dropBy: null, dropDone: false, courses: [], ...(p || {}) };
}
const savePlan = p => store.put(APP, PLAN, p);
async function takingNow() {
  try { return (await loadCourses()).map(c => c.code).filter(Boolean); } catch (e) { return []; }
}

/** Where every requirement stands, and what each drafted class still needs. */
function analyze(reqs, plan, taking) {
  const done = new Set(reqs.filter(r => r.done).map(r => norm(r.code)));
  const now = new Set(taking.map(norm).filter(c => !done.has(c)));
  const planned = new Set(plan.courses.map(c => norm(c.code)));
  const byCode = new Map(reqs.map(r => [norm(r.code), r]));
  const met = c => done.has(norm(c)) || now.has(norm(c));
  const state = r => {
    const k = norm(r.code);
    if (done.has(k)) return "done";
    if (now.has(k)) return "taking";
    const missing = r.prereqs.filter(p => !met(p));
    if (planned.has(k)) return missing.length ? "planned-locked" : "planned";
    return missing.length ? "locked" : "ready";
  };
  const reqStates = new Map(reqs.map(r => [r.id, { state: state(r), missing: r.prereqs.filter(p => !met(p)) }]));
  const courses = plan.courses.map(c => {
    const req = byCode.get(norm(c.code));
    const missing = req ? req.prereqs.filter(p => !met(p)) : [];
    return { ...c, req, missing, already: done.has(norm(c.code)), takingNow: now.has(norm(c.code)) };
  });
  const total = reqs.reduce((n, r) => n + (+r.credits || 0), 0);
  const doneCr = reqs.filter(r => done.has(norm(r.code))).reduce((n, r) => n + (+r.credits || 0), 0);
  const nowCr = reqs.filter(r => now.has(norm(r.code))).reduce((n, r) => n + (+r.credits || 0), 0);
  return { reqStates, courses, total, doneCr, nowCr, load: plan.courses.reduce((n, c) => n + (+c.credits || 0), 0) };
}

/** Pairs of drafted meetings that overlap: [{ a, b, days: "MWF" }] with a/b = { course, meeting }. */
export function clashes(courses) {
  const slots = [];
  for (const c of courses) for (const m of c.meetings || []) if (m.days && m.start && m.end) slots.push({ course: c, meeting: m });
  const out = [];
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
    const a = slots[i], b = slots[j];
    if (a.course.id === b.course.id && a.meeting.id === b.meeting.id) continue;
    const days = [...a.meeting.days].filter(d => b.meeting.days.includes(d)).join("");
    if (days && toMin(a.meeting.start) < toMin(b.meeting.end) && toMin(b.meeting.start) < toMin(a.meeting.end)) out.push({ a, b, days });
  }
  return out;
}

/* ---------- for Today and Reminders ---------- */
async function agenda() {
  const p = await loadPlan(), out = [], term = p.term || "next semester";
  if (p.regOpens) out.push({ key: `${APP}:open`, title: `Register for ${term}`, kind: "deadline", list: "school", due: p.regOpens, done: !!p.regDone, open: "#registration" });
  if (p.dropBy) {
    out.push({ key: `${APP}:drop`, title: "Last day to drop a class", kind: "deadline", list: "school", due: p.dropBy, done: !!p.dropDone, open: "#registration" });
    const week = new Date(p.dropBy - 7 * D); week.setHours(9, 0, 0, 0);   // 9 AM, a week out
    if (!p.dropDone && +week > Date.now() - D) out.push({ key: `${APP}:drop-week`, title: "Drop deadline in a week", kind: "ping", list: "school", due: +week, done: false, open: "#registration",
      body: `Last day to drop is ${md(p.dropBy)}. Anything you want out of?` });
  }
  return out;
}
async function complete(key) {
  const p = await loadPlan();
  if (key === `${APP}:open`) p.regDone = true;
  else if (key === `${APP}:drop` || key === `${APP}:drop-week`) p.dropDone = true;
  else return;
  await savePlan(p);
}

/** For the home icon: the next date that matters, or how far along the degree is. */
export async function status(now = Date.now()) {
  const [reqs, p, taking] = await Promise.all([loadReqs(), loadPlan(), takingNow()]);
  const a = analyze(reqs, p, taking);
  const ring = a.total ? a.doneCr / a.total : null;
  if (p.regOpens && !p.regDone && p.regOpens - now < 14 * D) {
    return { data: p.regOpens <= now ? "Register now" : `Opens ${p.regOpens - now < 7 * D ? new Date(p.regOpens).toLocaleDateString(undefined, { weekday: "short" }) : md(p.regOpens)}`, ring, urgent: p.regOpens - now < D };
  }
  if (!reqs.length) return { data: "Plan next semester", ring: null };
  return { data: `${credits(a.doneCr).replace(" cr", "")} of ${credits(a.total)} done`, ring };
}

/* ---------- screen ---------- */
let root = null, ctx0 = null, filter = "all", cssOn = false;
const $ = s => root.querySelector(s);

function loadCss() {
  if (cssOn) return; cssOn = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./registration.css", import.meta.url).href;
  document.head.appendChild(link);
}

const STATE = {
  done: { chip: "", tone: "" },
  taking: { chip: "Taking now", tone: "blue" },
  planned: { chip: "In your plan", tone: "purple" },
  "planned-locked": { chip: "In your plan", tone: "purple" },
  ready: { chip: "Can take", tone: "" },
  locked: { chip: "", tone: "" },
};

function weekGrid(courses, cl) {
  const used = courses.flatMap(c => (c.meetings || []).filter(m => m.days && m.start && m.end));
  if (!used.length) return `<div class="rg-grid-empty">Add section times and your week shows up here.</div>`;
  const days = "MTWRF" + (used.some(m => m.days.includes("S")) ? "S" : "") + (used.some(m => m.days.includes("U")) ? "U" : "");
  const from = Math.min(8 * 60, ...used.map(m => Math.floor(toMin(m.start) / 60) * 60));
  const to = Math.max(17 * 60, ...used.map(m => Math.ceil(toMin(m.end) / 60) * 60));
  const span = to - from, clashIds = new Set(cl.flatMap(x => [...x.days].flatMap(d => [`${x.a.course.id}/${x.a.meeting.id}/${d}`, `${x.b.course.id}/${x.b.meeting.id}/${d}`])));
  const hours = [];
  for (let m = from; m <= to; m += 60) hours.push(m);
  const color = c => COLORS[courses.indexOf(c) % COLORS.length];
  const cols = [...days].map(d => {
    const blocks = [];
    for (const c of courses) for (const m of c.meetings || []) {
      if (!m.days || !m.days.includes(d) || !m.start || !m.end) continue;
      const top = (toMin(m.start) - from) / span * 100, h = (toMin(m.end) - toMin(m.start)) / span * 100;
      const bad = clashIds.has(`${c.id}/${m.id}/${d}`);
      blocks.push(`<span class="rg-blk${bad ? " clash" : ""}" style="top:${top.toFixed(2)}%;height:${h.toFixed(2)}%;--c:${color(c)}" title="${esc(`${c.code} · ${fmtTime(m.start)} – ${fmtTime(m.end)}`)}"><b>${esc(c.code).replace(/^(\S+ )/, `<i class="sj">$1</i>`)}</b><span>${esc(fmtTime(m.start))}</span></span>`);
    }
    return `<div class="rg-col"><div class="rg-dh">${DAY_SHORT[d]}</div><div class="rg-day">${hours.slice(0, -1).map(() => `<i></i>`).join("")}${blocks.join("")}</div></div>`;
  }).join("");
  const ticks = hours.map(m => `<span style="top:${((m - from) / span * 100).toFixed(2)}%">${fmtTime(`${pad(Math.floor(m / 60))}:00`).replace(":00", "")}</span>`).join("");
  return `<div class="rg-grid"><div class="rg-ticks"><div class="rg-dh"></div><div class="rg-tk">${ticks}</div></div>${cols}</div>`;
}

function planCard(p, a, cl) {
  const meetLine = c => (c.meetings || []).filter(m => m.days && m.start).map(m => `${[...m.days].map(d => DAY_BTN[d]).join("")} ${fmtTime(m.start)}–${fmtTime(m.end)}`).join(" · ");
  const loadChip = !p.courses.length ? "" : a.load < FULL_TIME ? `<span class="ak-chip orange">${credits(a.load)} · under full-time</span>`
    : a.load > HEAVY ? `<span class="ak-chip orange">${credits(a.load)} · heavy load</span>` : `<span class="ak-chip">${credits(a.load)}</span>`;
  const rows = a.courses.map((c, i) => {
    const warn = c.already ? `<span class="ak-chip orange">Already done</span>`
      : c.takingNow ? `<span class="ak-chip orange">Taking it now</span>`
      : c.missing.length ? `<span class="ak-chip orange">Needs ${esc(c.missing.join(", "))}</span>`
      : c.req && c.req.prereqs.length ? `<span class="ak-chip green">Prereqs met</span>` : "";
    const inClash = cl.some(x => x.a.course.id === c.id || x.b.course.id === c.id);
    return `<div class="rg-pc" data-cid="${esc(c.id)}">
      <span class="rg-sw" style="background:${COLORS[i % COLORS.length]}"></span>
      <button class="rg-pc-main" data-edit-course="${esc(c.id)}"><b>${esc(c.code)}</b>${c.name ? ` <span class="rg-nm">${esc(c.name)}</span>` : ""}
        <span class="rg-sub">${esc(meetLine(c) || "No section times yet")}${inClash ? ` · <em>clashes</em>` : ""}</span></button>
      ${warn}<span class="rg-cr">${credits(c.credits || 0)}</span>
      <button class="icon-btn" data-drop-course="${esc(c.id)}" aria-label="Take ${esc(c.code)} out of the plan">${svg("x")}</button>
    </div>`;
  }).join("");
  const clashText = cl.length ? `<div class="rg-alert">${svg("triangleAlert")}<span>${cl.map(x => `${esc(x.a.course.code)} and ${esc(x.b.course.code)} overlap on ${[...x.days].map(d => DAY_SHORT[d]).join(", ")}`).filter((v, i, arr) => arr.indexOf(v) === i).join(". ")}.</span></div>` : "";
  return `<section class="ak-card rg-plan">
    <div class="rg-plan-h">
      <label class="rg-term"><span class="sr">Semester</span><input id="rg-term" value="${esc(p.term)}" placeholder="Next semester (e.g. Fall 2027)" autocomplete="off"></label>
      ${loadChip}
    </div>
    ${p.courses.length ? `<div class="rg-pcs">${rows}</div>` : `<div class="ap-empty"><b>No classes yet</b>Add the ones you want from your requirements, or type any class.</div>`}
    <div class="rg-add-row"><button class="ak-ghost" id="rg-add-course">${svg("plus")}Add a class</button><span class="ap-hint">Full-time is ${FULL_TIME}+ credits.</span></div>
    ${clashText}
    ${weekGrid(p.courses, cl)}
  </section>`;
}

function datesCard(p, now) {
  const row = (id, title, t, isDone, input, hint) => `<div class="rg-date${isDone ? " done" : ""}">
      <div class="rg-date-t"><b>${title}</b><span>${t ? (isDone ? "Done" : `${esc(input === "date" ? md(t) : mdt(t))} · ${inWhen(t, now)}`) : esc(hint)}</span></div>
      <input class="field" type="${input === "date" ? "date" : "datetime-local"}" id="${id}" value="${input === "date" ? dateInput(t) : localInput(t)}" aria-label="${title}">
      ${t ? `<button class="ak-ghost rg-done-btn" data-done="${id}" aria-pressed="${!!isDone}">${svg("check")}${isDone ? "Done" : id === "rg-open" ? "Registered" : "Done"}</button>` : ""}
    </div>`;
  return `<section class="ak-card rg-dates">
    ${label("Dates", "Reminders will ping you")}
    ${row("rg-open", "Registration opens", p.regOpens, p.regDone, "local", "Your time ticket, from the registrar")}
    ${row("rg-drop", "Last day to drop", p.dropBy, p.dropDone, "date", "A ping a week before, and the day of")}
  </section>`;
}

function reqsCard(reqs, a) {
  if (!reqs.length) return `<section class="ak-card rg-reqs">
    ${label("Degree requirements")}
    <div class="ap-empty"><b>Paste your degree plan</b>Copy the class list from your degree audit or plan of study. One class per line works best.</div>
    <div class="rg-req-acts"><button class="ak-solid" id="rg-paste">${svg("fileText")}Paste a list</button><button class="ak-ghost" id="rg-add-req">${svg("plus")}Add one</button></div>
  </section>`;
  const counts = { all: reqs.length, ready: 0, todo: 0, done: 0 };
  for (const r of reqs) { const s = a.reqStates.get(r.id).state; if (s === "ready") counts.ready++; if (s !== "done") counts.todo++; else counts.done++; }
  const show = r => { const s = a.reqStates.get(r.id).state; return filter === "all" || (filter === "ready" && s === "ready") || (filter === "todo" && s !== "done") || (filter === "done" && s === "done"); };
  const groups = [];
  for (const r of reqs) { const g = r.group || "Other"; let x = groups.find(y => y.name === g); if (!x) groups.push(x = { name: g, list: [] }); x.list.push(r); }
  const pct = a.total ? Math.round(a.doneCr / a.total * 100) : 0, nowPct = a.total ? Math.round(a.nowCr / a.total * 100) : 0;
  const body = groups.map(g => {
    const list = g.list.filter(show);
    if (!list.length) return "";
    const gDone = g.list.filter(r => a.reqStates.get(r.id).state === "done").length;
    return `<div class="rg-grp"><div class="rg-grp-h"><span>${esc(g.name)}</span><span>${gDone} of ${g.list.length}</span></div>
      <div class="ap-card">${list.map(r => {
        const st = a.reqStates.get(r.id), meta = STATE[st.state];
        const pre = r.prereqs.length ? (st.missing.length && st.state !== "done" && st.state !== "taking" ? `Needs ${st.missing.join(", ")}` : `After ${r.prereqs.join(", ")}`) : "";
        const canPlan = st.state === "ready" || st.state === "locked";
        return `<div class="ap-row rg-req ${st.state}${st.state === "done" ? " done" : ""}">
          <button class="ap-check" data-toggle="${esc(r.id)}" aria-label="${st.state === "done" ? "Not done" : "Mark done"}: ${esc(r.code)}">${svg("check")}</button>
          <button class="grow rg-req-main" data-edit-req="${esc(r.id)}"><span class="t">${esc(r.code)}${r.name ? ` <span class="rg-nm">${esc(r.name)}</span>` : ""}</span>
            <span class="s">${[credits(r.credits || 0), pre].filter(Boolean).map(esc).join(" · ")}</span></button>
          ${meta.chip ? `<span class="ak-chip ${meta.tone}">${meta.chip}</span>` : ""}
          ${canPlan ? `<button class="ak-circle rg-plan-btn" data-plan="${esc(r.id)}" aria-label="Add ${esc(r.code)} to next semester" title="Add to next semester">${svg("plus")}</button>` : ""}
        </div>`;
      }).join("")}</div></div>`;
  }).join("");
  return `<section class="ak-card rg-reqs">
    ${label("Degree requirements", `${credits(a.doneCr)} of ${credits(a.total)} done`)}
    <div class="rg-meter" role="img" aria-label="${pct}% of credits done, ${nowPct}% in progress"><i style="width:${pct}%"></i><i class="now" style="width:${nowPct}%"></i></div>
    <div class="rg-req-acts">
      <div class="ak-tabs" role="group" aria-label="Show">${[["all", "All"], ["ready", "Can take"], ["todo", "Left"], ["done", "Done"]].map(([k, t]) => `<button data-filter="${k}" aria-pressed="${filter === k}">${t} <span class="rg-n">${counts[k]}</span></button>`).join("")}</div>
      <span class="ap-spacer"></span>
      <button class="ak-circle" id="rg-req-more" aria-label="More">${svg("ellipsis")}</button>
    </div>
    ${body || `<div class="ap-empty"><b>Nothing here</b>${filter === "ready" ? "Every class left still needs something first." : "Try another filter."}</div>`}
  </section>`;
}

async function render() {
  if (!root) return;
  const now = Date.now();
  const [reqs, p, taking] = await Promise.all([loadReqs(), loadPlan(), takingNow()]);
  const a = analyze(reqs, p, taking), cl = clashes(p.courses);
  const st = $("#rg-status");
  const statusText = p.regOpens && !p.regDone ? (p.regOpens <= now ? "Registration is open" : `Opens ${inWhen(p.regOpens, now).replace("in ", "in ")}`) : p.courses.length ? `${plural(p.courses.length, "class")} planned` : "";
  if (st) { st.textContent = statusText; st.hidden = !statusText; }
  const y = $(".ap-scroll").scrollTop;
  $("#rg-body").innerHTML = `<div class="rg-cols"><div class="rg-left">${planCard(p, a, cl)}${datesCard(p, now)}</div><div class="rg-right">${reqsCard(reqs, a)}</div></div>`;
  $(".ap-scroll").scrollTop = y;
  wire(reqs, p);
}

function wire(reqs, p) {
  const on = (sel, ev, f) => root.querySelectorAll(sel).forEach(el => el.addEventListener(ev, f));
  const term = $("#rg-term");
  term.onchange = async () => { const q = await loadPlan(); q.term = term.value.trim(); await savePlan(q); render(); };
  term.onkeydown = e => { if (e.key === "Enter") term.blur(); };
  $("#rg-add-course").onclick = () => courseSheet(null);
  on("[data-edit-course]", "click", e => courseSheet(e.currentTarget.dataset.editCourse));
  on("[data-drop-course]", "click", async e => { const q = await loadPlan(); q.courses = q.courses.filter(c => c.id !== e.currentTarget.dataset.dropCourse); await savePlan(q); render(); });
  const date = (id, field, parse) => { const el = $(`#${id}`); el.onchange = async () => { const q = await loadPlan(); q[field] = parse(el.value); q[field === "regOpens" ? "regDone" : "dropDone"] = false; await savePlan(q); render(); }; };
  date("rg-open", "regOpens", fromLocal);
  date("rg-drop", "dropBy", fromDate);
  on("[data-done]", "click", async e => { const q = await loadPlan(), k = e.currentTarget.dataset.done === "rg-open" ? "regDone" : "dropDone"; q[k] = !q[k]; await savePlan(q); render(); });
  on("[data-filter]", "click", e => { filter = e.currentTarget.dataset.filter; render(); });
  on("[data-toggle]", "click", async e => { const r = reqs.find(x => x.id === e.currentTarget.dataset.toggle); if (!r) return; const { id, ...data } = r; await store.put(APP, id, { ...data, done: !r.done }); render(); });
  on("[data-edit-req]", "click", e => reqSheet(e.currentTarget.dataset.editReq));
  on("[data-plan]", "click", async e => {
    const r = reqs.find(x => x.id === e.currentTarget.dataset.plan); if (!r) return;
    const q = await loadPlan();
    if (!q.courses.some(c => norm(c.code) === norm(r.code))) q.courses.push({ id: uid(), code: r.code, name: r.name || "", credits: +r.credits || 3, meetings: [] });
    await savePlan(q); render();
    if (ctx0 && ctx0.toast) ctx0.toast(`${r.code} added to ${q.term || "next semester"}. Tap it to add section times.`);
  });
  const paste = $("#rg-paste"); if (paste) paste.onclick = pasteSheet;
  const add = $("#rg-add-req"); if (add) add.onclick = () => reqSheet(null);
  const more = $("#rg-req-more");
  if (more) more.onclick = () => popMenu(more, [
    { label: "Paste more classes", icon: "fileText", run: pasteSheet },
    { label: "Add a class", icon: "plus", run: () => reqSheet(null) },
    { label: "Delete every requirement", icon: "trash2", danger: true, run: async () => {
      if (!(await ask("Delete your requirements?", `All ${reqs.length} classes on the list go away. Your plan for next semester stays.`))) return;
      for (const r of reqs) await store.remove(APP, r.id);
      render();
    } },
  ]);
}

/* ---------- sheets ---------- */
function sheet(html, onSubmit, setup) {
  const host = root;
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet rg-sheet" role="dialog" aria-modal="true" autocomplete="off">${html}</form>`;
  host.appendChild(back);
  const f = back.querySelector("form");
  const key = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const close = () => { back.remove(); document.removeEventListener("keydown", key, true); };
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.querySelectorAll("[data-cancel]").forEach(b => b.onclick = close);
  f.onsubmit = async e => { e.preventDefault(); if ((await onSubmit(f)) !== false) { close(); render(); } };
  document.addEventListener("keydown", key, true);
  if (setup) setup(f, close);
  (f.querySelector("[autofocus]") || f.querySelector("input,textarea"))?.focus();
  return { f, close };
}

async function reqSheet(id) {
  const reqs = await loadReqs(), r = id ? reqs.find(x => x.id === id) : null;
  const groups = [...new Set(reqs.map(x => x.group).filter(Boolean))];
  sheet(`<h2>${r ? esc(r.code) : "Add a class"}</h2>
    <div class="rg-two"><label>Code<input class="field" name="code" value="${esc(r ? r.code : "")}" placeholder="CS 25100" required autofocus></label>
    <label>Credits<input class="field" name="credits" type="number" min="0" max="12" step="0.5" value="${esc(r ? r.credits : 3)}"></label></div>
    <label>Name<input class="field" name="name" value="${esc(r ? r.name : "")}" placeholder="Data Structures and Algorithms"></label>
    <label>Group<input class="field" name="group" value="${esc(r ? r.group : groups[0] || "")}" list="rg-groups" placeholder="CS core"><datalist id="rg-groups">${groups.map(g => `<option value="${esc(g)}">`).join("")}</datalist></label>
    <label>Take after<input class="field" name="prereqs" value="${esc(r ? r.prereqs.join(", ") : "")}" placeholder="CS 18200, CS 24000"></label>
    <p class="ap-err" data-err></p>
    <div class="acts">${r ? `<button type="button" class="pill-btn danger" data-del>Delete</button>` : "<span></span>"}<span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const code = cleanCode(f.code.value);
    if (!code) { f.querySelector("[data-err]").textContent = "Use a course code like CS 25100."; return false; }
    if (reqs.some(x => x.id !== id && norm(x.code) === norm(code))) { f.querySelector("[data-err]").textContent = `${code} is already on your list.`; return false; }
    const data = { code, name: f.name.value.trim(), credits: Math.max(0, +f.credits.value || 0), group: f.group.value.trim(), prereqs: codesIn(f.prereqs.value.toUpperCase()).filter(c => norm(c) !== norm(code)), done: r ? !!r.done : false, order: r && r.order != null ? r.order : nextOrder(reqs) };
    await store.put(APP, r ? r.id : `r-${uid()}`, data);
  },
  (f, close) => {
    const del = f.querySelector("[data-del]");
    if (del) del.onclick = async () => { close(); if (await ask(`Delete ${r.code}?`, "It comes off your requirements list.")) { await store.remove(APP, r.id); render(); } };
  });
}

async function pasteSheet() {
  const reqs = await loadReqs();
  sheet(`<h2>Paste your degree plan</h2>
    <p class="ap-hint">Copy the class list from your degree audit or plan of study. A line without a course code starts a group. Mark finished classes with an x at the start.</p>
    <textarea class="field rg-paste" name="text" rows="10" spellcheck="false" placeholder="CS core
x CS 18000 Problem Solving and OOP (4)
CS 18200 Foundations of CS (3) prereq CS 18000
CS 25100 Data Structures (3) prereq CS 18200, CS 24000

Math
x MA 16100 Calculus I (5)
MA 26100 Multivariate Calculus (4) prereq MA 16200"></textarea>
    <div class="rg-preview" data-preview></div>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn" data-go disabled>Add classes</button></span></div>`,
  async f => {
    const got = parseList(f.text.value), have = new Map(reqs.map(r => [norm(r.code), r]));
    if (!got.length) return false;
    let order = nextOrder(reqs);
    for (const g of got) {
      const old = have.get(norm(g.code));
      if (old) {
        const { id, ...data } = old;
        await store.put(APP, id, { ...data, name: data.name || g.name, group: data.group || g.group, prereqs: data.prereqs.length ? data.prereqs : g.prereqs, done: data.done || g.done });
      } else await store.put(APP, `r-${uid()}`, { ...g, order: order++ });
    }
    if (ctx0 && ctx0.toast) ctx0.toast(`${plural(got.length, "class")} on your list.`);
  },
  f => {
    const prev = f.querySelector("[data-preview]"), go = f.querySelector("[data-go]");
    const update = () => {
      const got = parseList(f.text.value), have = new Set(reqs.map(r => norm(r.code)));
      go.disabled = !got.length;
      go.textContent = got.length ? `Add ${plural(got.length, "class")}` : "Add classes";
      const fresh = got.filter(g => !have.has(norm(g.code))).length;
      prev.innerHTML = got.length ? `<span>${plural(got.length, "class")} found${fresh < got.length ? ` (${got.length - fresh} already on your list)` : ""}, ${got.filter(g => g.done).length} done, ${got.filter(g => g.prereqs.length).length} with prerequisites.</span>
        <div class="rg-prev-list">${got.slice(0, 40).map(g => `<span class="${g.done ? "done" : ""}"><b>${esc(g.code)}</b>${g.name ? ` ${esc(g.name)}` : ""}<em>${[g.group, credits(g.credits), g.prereqs.length ? `after ${g.prereqs.join(", ")}` : ""].filter(Boolean).map(esc).join(" · ")}</em></span>`).join("")}</div>` : "";
    };
    f.text.addEventListener("input", update);
  });
}

async function courseSheet(id) {
  const p = await loadPlan(), reqs = await loadReqs();
  const c = id ? p.courses.find(x => x.id === id) : null;
  let meetings = c ? (c.meetings || []).map(m => ({ ...m })) : [];
  if (!meetings.length) meetings.push({ id: uid(), days: "", start: "", end: "" });
  const meetHtml = () => meetings.map((m, i) => `<div class="rg-meet" data-m="${i}">
      <div class="ap-days" role="group" aria-label="Days">${WEEK.split("").map(d => `<button type="button" data-day="${d}" aria-pressed="${m.days.includes(d)}">${DAY_BTN[d]}</button>`).join("")}</div>
      <div class="rg-two"><label>Starts<input class="field" type="time" data-k="start" value="${esc(m.start)}"></label><label>Ends<input class="field" type="time" data-k="end" value="${esc(m.end)}"></label></div>
      ${meetings.length > 1 ? `<button type="button" class="link-btn rg-rm-meet" data-rm="${i}">Remove these times</button>` : ""}
    </div>`).join("");
  const options = reqs.filter(r => !r.done).map(r => `<option value="${esc(r.code)}">${esc(r.name || "")}</option>`).join("");
  sheet(`<h2>${c ? esc(c.code) : "Add a class"}</h2>
    <div class="rg-two"><label>Code<input class="field" name="code" value="${esc(c ? c.code : "")}" placeholder="CS 25100" list="rg-req-codes" required ${c ? "" : "autofocus"}><datalist id="rg-req-codes">${options}</datalist></label>
    <label>Credits<input class="field" name="credits" type="number" min="0" max="12" step="0.5" value="${esc(c ? c.credits : 3)}"></label></div>
    <label>Name<input class="field" name="name" value="${esc(c ? c.name : "")}" placeholder="Optional"></label>
    <div class="rg-sec-lab">Section times <span>Lecture, lab or recitation. Add each one.</span></div>
    <div data-meets>${meetHtml()}</div>
    <button type="button" class="ak-ghost rg-add-meet" data-add-meet>${svg("plus")}More times (lab, recitation)</button>
    <p class="ap-err" data-err></p>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">${c ? "Save" : "Add to plan"}</button></span></div>`,
  async f => {
    const code = cleanCode(f.code.value);
    if (!code) { f.querySelector("[data-err]").textContent = "Use a course code like CS 25100."; return false; }
    const q = await loadPlan();
    if (q.courses.some(x => x.id !== id && norm(x.code) === norm(code))) { f.querySelector("[data-err]").textContent = `${code} is already in your plan.`; return false; }
    const bad = meetings.find(m => m.days && m.start && m.end && toMin(m.end) <= toMin(m.start));
    if (bad) { f.querySelector("[data-err]").textContent = "A section ends before it starts."; return false; }
    const req = reqs.find(r => norm(r.code) === norm(code));
    const data = { id: c ? c.id : uid(), code, name: f.name.value.trim() || (req ? req.name : ""), credits: Math.max(0, +f.credits.value || 0),
      meetings: meetings.filter(m => m.days && m.start && m.end) };
    if (c) q.courses = q.courses.map(x => x.id === c.id ? data : x); else q.courses.push(data);
    await savePlan(q);
  },
  f => {
    const box = f.querySelector("[data-meets]");
    const redraw = () => { box.innerHTML = meetHtml(); };
    box.addEventListener("click", e => {
      const d = e.target.closest("[data-day]"), rm = e.target.closest("[data-rm]");
      if (d) { const m = meetings[+d.closest("[data-m]").dataset.m]; m.days = m.days.includes(d.dataset.day) ? m.days.replace(d.dataset.day, "") : WEEK.split("").filter(x => x === d.dataset.day || m.days.includes(x)).join(""); d.setAttribute("aria-pressed", m.days.includes(d.dataset.day)); }
      if (rm) { meetings.splice(+rm.dataset.rm, 1); redraw(); }
    });
    box.addEventListener("input", e => { const k = e.target.dataset.k; if (k) meetings[+e.target.closest("[data-m]").dataset.m][k] = e.target.value; });
    f.querySelector("[data-add-meet]").onclick = () => { meetings.push({ id: uid(), days: "", start: "", end: "" }); redraw(); };
    // picking a code from your requirements fills its name and credits
    f.code.addEventListener("change", () => {
      const r = reqs.find(x => norm(x.code) === norm(cleanCode(f.code.value) || ""));
      if (r) { if (!f.name.value) f.name.value = r.name || ""; f.credits.value = r.credits || 3; f.code.value = r.code; }
    });
  });
}

async function mount(el, ctx) {
  root = el; ctx0 = ctx; loadCss();
  kit(el); el.classList.add("rg");
  el.innerHTML = `${appBar({ id: APP, name: "Registration", statusId: "rg-status" })}
    <div class="ap-scroll"><div class="ap-body" id="rg-body"></div></div>`;
  store.onChange(ch => { if ((ch.app === APP || ch.app === "courses") && ch.source === "remote" && ctx.isActive && ctx.isActive()) render(); });
}
async function show() { await render(); }

export default { id: APP, name: "Registration", icon: "graduationCap", tint: "blue", mount, show, agenda, complete };
