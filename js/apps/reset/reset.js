// Weekly Reset: a five-minute Sunday checklist that sets up the week.
//   1. What's due: everything this week, by day, plus anything still overdue
//   2. Anything behind: Milestones projects with steps past their date
//   3. Pick up to 3 must-dos, pinned to the top of Today all week
//   4. A one-line note to Monday-you, shown on Today Monday and sent Monday 8 AM
//
// Saved items: app "reset", id "w-YYYY-MM-DD" (the Monday of the week planned):
//   { week (ms), pins: [{ id, key?, title, done, slot?, noSlot? }], note, doneAt (ms) }
//   A pin with a key points at an agenda item (a deadline, a step). Without
//   one it's a to-do you typed yourself.
//   slot: { start, end } (ms), a time you said yes to. noSlot: you turned the suggestion down.
//   Suggestions come from open gaps between your classes (Schedule), before the pin is due.
// On Sunday you plan the week starting tomorrow. Any other day, this week.
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, popMenu, label as kLabel } from "../kit.js";
import { courseColor } from "../deadlines/deadlines.js";
import * as agenda from "../../agenda.js";
import { loadMilestones } from "../milestones/milestones.js";
import { dueLabel } from "../deadlines/parse.js";
import { loadCourses, loadSemester, meetingsOn } from "../schedule/schedule.js";

const APP = "reset", D = 864e5, MAX = 3, PING_HOUR = 20, NOTE_HOUR = 8;
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const addDays = (t, n) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() + n); return +d; };
const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const md = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const dayHead = t => new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
const monday = t => addDays(t, -((new Date(t).getDay() + 6) % 7));
const isSunday = t => new Date(t).getDay() === 0;
const hours = m => m >= 90 ? `about ${Math.round(m / 60)}h` : `${Math.round(m / 5) * 5 || 5}m`;

/** The Monday of the week you'd plan right now. */
export const targetWeek = (now = Date.now()) => isSunday(now) ? addDays(now, 1) : monday(now);
const wid = w => `w-${ymd(w)}`;
async function getPlan(w) { const p = await store.get(APP, wid(w)); return p && p.doneAt ? p : null; }

/** The plan Today should show: the week you're in, or on Sunday the one you just planned. */
async function activePlan(now) {
  const w = targetWeek(now), p = await getPlan(w);
  if (p || !isSunday(now)) return { w, p };
  const w0 = monday(now);
  return { w: w0, p: await getPlan(w0) };
}

/* ---------- when to do each must-do ---------- */
const M = 60e3, EVENING = 21, MIN_GAP = 60 * M, WORK = 90 * M, WALK = 10 * M;
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const slotLabel = s => `${new Date(s.start).toLocaleDateString(undefined, { weekday: "short" })} ${clock(s.start)} – ${clock(s.end)}`;
const up15 = t => Math.ceil(t / (15 * M)) * 15 * M;

/** Open stretches of an hour or more between classes (and after the last class until 9 PM) on class days,
 *  from now to the end of week w. null when Schedule has no classes. */
async function openGaps(now, w) {
  let courses = [], sem = { breaks: [] };
  try { [courses, sem] = await Promise.all([loadCourses(), loadSemester()]); } catch (e) { return null; }
  if (!courses.some(c => (c.meetings || []).length)) return null;
  const out = [];
  for (let t = dayStart(Math.max(now, w)); t < addDays(w, 7); t = addDays(t, 1)) {
    const busy = [];
    for (const x of meetingsOn(courses, sem, t)) {
      const last = busy[busy.length - 1];
      if (last && x.start <= last.end) { last.end = Math.max(last.end, x.end); last.code = x.course.code; }
      else busy.push({ start: x.start, end: x.end, code: x.course.code });
    }
    busy.forEach((b, i) => {
      const start = up15(Math.max(b.end + WALK, now)), end = i + 1 < busy.length ? busy[i + 1].start - WALK : t + EVENING * 3600e3;
      const next = busy[i + 1];
      if (end - start >= MIN_GAP) out.push({ start, end, why: next ? `before ${next.code} at ${clock(next.start)}` : "after your last class" });
    });
  }
  return out;
}
/** One suggested time per open pin: the first gap that fits before it's due, no two pins at once. */
function suggestSlots(pins, gaps) {
  const taken = pins.filter(p => p.slot && !p.done).map(p => p.slot), out = {};
  for (const p of pins) {
    if (p.done || p.slot || p.noSlot) continue;
    const len = Math.min(180 * M, Math.max(45 * M, (p.estMin || 0) * M || WORK)), due = p.due || Infinity;
    for (const g of gaps) {
      let s = g.start;
      for (const t of taken.slice().sort((a, b) => a.start - b.start)) if (s < t.end && t.start < s + len) s = t.end;
      const e = Math.min(g.end, s + len);
      if (e - s >= Math.min(len, MIN_GAP) && e <= due) { out[p.id] = { start: s, end: e, why: g.why }; taken.push(out[p.id]); break; }
    }
  }
  return out;
}
async function patchPin(w, id, patch) {
  const p = await store.get(APP, wid(w)); if (!p) return;
  const pin = p.pins.find(x => x.id === id); if (!pin) return;
  Object.assign(pin, patch);
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete pin[k];
  await store.put(APP, wid(w), p);
}

const kindLabel = i => i.kind === "step" ? "Step" : i.kind === "task" ? "To-do" : "";
const subOf = i => [i.course, kindLabel(i), dueLabel(i.due)].filter(Boolean).join(" · ");

/** For Today: pinned must-dos, Monday's note, and whether to nudge you to reset. */
export async function forToday(now = Date.now()) {
  const out = { week: 0, pins: [], note: "", nudge: false };
  out.nudge = isSunday(now) && new Date(now).getHours() >= 17 && !(await getPlan(addDays(now, 1)));
  const { w, p } = await activePlan(now);
  if (!p) return out;
  out.week = w;
  const items = await agenda.list({ done: true });
  const when = pin => pin.slot && !pin.done && pin.slot.end > now ? slotLabel(pin.slot) : "";
  out.pins = p.pins.map(pin => {
    // sub (shown on Today) leads with the time you picked; baseSub is the same without it
    if (!pin.key) return { ...pin, sub: [when(pin), "Your own"].filter(Boolean).join(" · "), baseSub: "Your own", open: "#reset" };
    const it = items.find(i => i.key === pin.key);
    // Gone from the agenda means it was finished (or deleted) somewhere else.
    if (!it) return { ...pin, done: true, sub: "", open: "#reset" };
    const x = { ...pin, title: it.title, done: !!it.done, due: it.due || null, estMin: it.estMin || 0, open: it.open };
    return { ...x, sub: [when(x), subOf(it)].filter(Boolean).join(" · "), baseSub: subOf(it) };
  });
  if (p.note && now >= w && now < addDays(w, 1)) out.note = p.note;
  return out;
}

/** Check off a pin. Pins that point at a deadline or step mark that done too. */
export async function togglePin(w, id) {
  const p = await store.get(APP, wid(w)); if (!p) return;
  const pin = p.pins.find(x => x.id === id); if (!pin) return;
  if (pin.key) { if (pin.done) return; await agenda.complete(pin.key); pin.done = true; }
  else pin.done = !pin.done;
  await store.put(APP, wid(w), p);
}

/* ---------- for Reminders ---------- */
async function agendaItems() {
  const now = Date.now(), out = [], next = addDays(monday(now), 7);
  // Sunday 8 PM, unless next week is already planned. (Can't count what's due here:
  // agenda() runs while the agenda is being built.)
  if (!(await getPlan(next))) out.push({ key: `${APP}:sun-${ymd(next)}`, title: "Weekly Reset", kind: "ping", due: addDays(next, -1) + PING_HOUR * 3600e3,
    done: false, open: "#reset", body: "Five minutes: see what's due this week and pick your top 3." });
  for (const w of [monday(now), next]) {
    const p = await getPlan(w), at = w + NOTE_HOUR * 3600e3;
    if (p && p.note && p.doneAt < at && now < addDays(w, 1))
      out.push({ key: `${APP}:note-${ymd(w)}`, title: "Note from Sunday you", kind: "ping", due: at, done: false, open: "#reset", body: p.note });
  }
  return out;
}
async function badge() {
  const now = Date.now();
  return isSunday(now) && new Date(now).getHours() >= 17 && !(await getPlan(addDays(now, 1))) ? 1 : "";
}

/* ---------- view ---------- */
const STEPS = ["What's due", "Anything behind", "Pick your must-dos", "Note to Monday"];
const LEADS = ["Everything due between now and Sunday, and anything still overdue.", "Milestones projects with steps past their date, and what's next.",
  `Pick up to ${MAX}. They stay pinned to the top of Today until Sunday.`, `One line for Monday morning. It shows on Today and comes as a notification at ${NOTE_HOUR} AM.`];
const FOOT = ["Next, anything behind in your projects.", "Next, pick the few that would make this week a win.",
  "After this, GooseOS suggests a time for each one between your classes.", "Finish to pin your must-dos to Today."];
let ctx0, root, mode = "intro", step = 0, draft = null;
const $ = s => root.querySelector(s);
const wkday = t => new Date(t).toLocaleDateString(undefined, { weekday: "short" });
const dotOf = i => `<i class="rs-dot" style="background:${i.course ? courseColor(i.course) : "var(--k-faint)"}"></i>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Done or not, for each pin of a saved plan. A pin gone from the agenda was finished somewhere else. */
const pinDone = (pin, all) => { if (!pin.key) return !!pin.done; const it = all.find(i => i.key === pin.key); return !it || !!it.done; };

async function gather(now = Date.now()) {
  const w = targetWeek(now), end = addDays(w, 7);
  const items = (await agenda.list()).filter(i => i.due && i.kind !== "ping");
  const late = items.filter(i => i.due < now);
  const week = items.filter(i => i.due >= now && i.due < end);
  let ms = []; try { ms = await loadMilestones(); } catch (e) { /* no Milestones */ }
  const projects = ms.filter(m => !m.deadlineDone).map(m => {
    const open = m.steps.filter(s => !s.done);
    return { m, behind: open.filter(s => s.date < now), thisWeek: open.filter(s => s.date >= now && s.date < end), next: open.sort((a, b) => a.date - b.date)[0],
      ring: m.steps.length ? (m.steps.length - open.length) / m.steps.length : 0 };
  }).filter(x => x.next && (x.behind.length || x.thisWeek.length || x.m.due < end)).sort((a, b) => b.behind.length - a.behind.length || a.m.due - b.m.due);
  let courses = [], sem = { breaks: [] };
  try { [courses, sem] = await Promise.all([loadCourses(), loadSemester()]); } catch (e) { /* no Schedule */ }
  // last week: how the must-dos went, and the note you left
  const prev = await getPlan(addDays(w, -7));
  let last = null;
  if (prev) { const all = await agenda.list({ done: true }); last = { note: prev.note || "", done: prev.pins.map(p => pinDone(p, all)) }; }
  return { now, w, end, late, week, cal: items.filter(i => i.due >= w && i.due < end), projects, hasMs: ms.length > 0, plan: await getPlan(w), courses, sem, last };
}

const classCount = (g, t) => meetingsOn(g.courses, g.sem, t).length;

/* ---------- side cards ---------- */
function lastCard(g) {
  if (!g.last) return "";
  const n = g.last.done.filter(Boolean).length, all = g.last.done.length;
  return `<div class="rs-last"><b>Last week</b>
    ${all ? `<span class="rs-segs">${g.last.done.map(d => `<i class="${d ? "on" : ""}"></i>`).join("")}</span>` : ""}
    <span>${all ? `${n} of ${plural(all, "must-do")} done.` : "No must-dos picked."}${g.last.note ? ` Your note: “${esc(g.last.note)}”` : ""}</span></div>`;
}

function weekCard(g) {
  const days = []; for (let t = dayStart(g.now); t < g.end; t = addDays(t, 1)) days.push(t);
  const counts = days.map(t => classCount(g, t)), most = Math.min(4, Math.max(0, ...counts));
  return `<section class="ak-card rs-side">${kLabel("This week", most ? "bars = classes" : "")}
    <div class="rs-days">${days.map((t, k) => {
      const list = g.week.filter(i => i.due >= t && i.due < addDays(t, 1));
      const late = k === 0 ? g.late : [];
      return `<div class="rs-day"><span class="rs-dn"><span>${esc(wkday(t))}</span><b>${new Date(t).getDate()}</b></span>
        <span class="rs-chips">${late.length ? `<span class="rs-chip bad">${late.length} overdue</span>` : ""}${list.map(i => `<a class="rs-chip" href="${esc(i.open)}" title="${esc(subOf(i))}">${dotOf(i)}${esc(i.title)}</a>`).join("") || (late.length ? "" : `<span class="rs-free">nothing due</span>`)}</span>
        ${most ? `<span class="rs-bars" aria-label="${plural(counts[k], "class")}">${Array.from({ length: most }, (_, j) => `<i class="${j < counts[k] ? "on" : ""}"></i>`).join("")}</span>` : ""}</div>`;
    }).join("")}</div></section>`;
}

function projRow(x) {
  return `<a class="rs-proj" href="#milestones/${esc(x.m.id)}"><span class="ak-dot">${appIcon("milestones", { ring: x.ring })}</span>
    <span class="grow"><span class="t">${esc(x.m.title)}</span><span class="s">Next: ${esc(x.next.title)} · ${esc(x.behind.length ? `was ${wkday(x.next.date)}` : dueLabel(x.next.date))}</span></span>
    ${x.behind.length ? `<span class="ak-chip orange">${x.behind.length} behind</span>` : x.thisWeek.length ? `<span class="ak-chip">${x.thisWeek.length} this week</span>` : `<span class="ak-chip">due ${esc(md(x.m.due))}</span>`}</a>`;
}
function behindCard(g) {
  return `<section class="ak-card rs-side">${kLabel("Behind", "from Milestones")}
    ${g.projects.length ? `<div class="rs-projs">${g.projects.map(projRow).join("")}</div>` : `<p class="rs-hint">${g.hasMs ? "Every project step is on track." : "No projects yet."}</p>`}</section>`;
}

/* ---------- the four steps ---------- */
function item(i, { check = false } = {}) {
  return `<div class="rs-item" data-key="${esc(i.key)}">
    ${check ? `<button class="rs-tick" data-act="done" aria-label="Mark done">${svg("check")}</button>` : ""}
    <a class="grow rs-link" href="${esc(i.open)}"><span class="t">${dotOf(i)}${esc(i.title)}${i.kind === "exam" ? `<span class="ak-chip blue">exam</span>` : ""}</span><span class="s">${esc(subOf(i))}</span></a>
  </div>`;
}

function stepDue(g) {
  const days = [];
  for (let t = dayStart(g.now); t < g.end; t = addDays(t, 1)) {
    const list = g.week.filter(i => i.due >= t && i.due < addDays(t, 1));
    if (list.length) days.push({ t, list });
  }
  const min = g.week.reduce((n, i) => n + (i.estMin || 0), 0);
  const busiest = days.slice().sort((a, b) => b.list.length - a.list.length)[0];
  const facts = [plural(g.week.length, "thing") + " due", min ? `${hours(min)} of planned work` : "", busiest && busiest.list.length >= 3 ? `busiest: ${new Date(busiest.t).toLocaleDateString(undefined, { weekday: "long" })}` : ""].filter(Boolean);
  return `<p class="rs-facts">${esc(facts.join(" · "))}</p>
    ${g.late.length ? `<div class="rs-grp bad">${kLabel("Still overdue", String(g.late.length))}<div class="rs-list">${g.late.map(i => item(i, { check: true })).join("")}</div>
      <p class="rs-hint">Already done? Check it off so it stops nagging.</p></div>` : ""}
    ${days.length ? days.map(d => `<div class="rs-grp">${kLabel(d.t === dayStart(g.now) ? "Today" : dayHead(d.t), String(d.list.length))}<div class="rs-list">${d.list.map(i => item(i)).join("")}</div></div>`).join("")
      : `<div class="rs-empty"><b>Nothing due this week</b>A light one. Good week to get ahead on something big.</div>`}`;
}

function stepBehind(g) {
  if (!g.projects.length) return `<div class="rs-empty"><b>${g.hasMs ? "Nothing behind" : "No projects yet"}</b>${g.hasMs ? "Every project step is on track." : "Got a big paper or project coming? Milestones splits it into steps and spaces them out."}
    ${g.hasMs ? "" : `<div><a class="ak-ghost" href="#milestones">Open Milestones</a></div>`}</div>`;
  return `<p class="rs-facts">${g.projects.some(x => x.behind.length) ? "Catch these up early in the week, before they stack." : "All on track. Here's what's planned this week."}</p>
    <div class="rs-projs big">${g.projects.map(projRow).join("")}</div>`;
}

function stepPick(g) {
  const keys = new Set(draft.pins.map(p => p.key).filter(Boolean));
  const own = draft.pins.filter(p => !p.key);
  const cands = [...g.late, ...g.week];
  const pick = (on, attrs, i, sub, chip = "") => `<button class="rs-pick ${on ? "on" : ""}" ${attrs} aria-pressed="${on}"><span class="rs-box">${svg("check")}</span>
    <span class="grow"><span class="t">${dotOf(i)}<span class="tt">${esc(i.title)}</span>${chip}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</span></button>`;
  return `${own.length || cands.length ? `<div class="rs-picks">
      ${own.map(p => pick(true, `data-act="unpin" data-id="${esc(p.id)}"`, p, "Your own")).join("")}
      ${cands.map(i => pick(keys.has(i.key), `data-act="pick" data-key="${esc(i.key)}"`, i, subOf(i), i.due < g.now ? `<span class="ak-chip orange">${i.kind === "step" ? "behind" : "overdue"}</span>` : "")).join("")}
    </div>` : `<div class="rs-empty"><b>Nothing due to pick from</b>Add your own below.</div>`}
    <form class="rs-own" id="rs-own"><input class="field" id="rs-own-t" placeholder="Or add your own, like “email advisor”" maxlength="80" autocomplete="off"><button class="ak-ghost">${svg("plus")}Add</button></form>`;
}

function stepNote() {
  return `<textarea class="field rs-note" id="rs-note" rows="3" maxlength="200" placeholder="Like: start the CS project before Wednesday, not after.">${esc(draft.note)}</textarea>`;
}

function stepSub(g, i) {
  if (i === 0) return `${g.week.length} this week, ${g.late.length} overdue`;
  if (i === 1) { const n = g.projects.reduce((s, x) => s + x.behind.length, 0); return n ? plural(n, "project step") : g.projects.length ? "all on track" : "nothing to catch up"; }
  if (i === 2) return draft.pins.length ? `${draft.pins.length} of ${MAX} picked` : `up to ${MAX}`;
  return draft.note.trim() ? draft.note.trim() : "one line";
}

function viewWizard(g) {
  const segs = step === 2 ? `<span class="rs-segs big">${Array.from({ length: MAX }, (_, i) => `<i class="${i < draft.pins.length ? "on" : ""}"></i>`).join("")}</span>` : "";
  return `<div class="rs-wiz">
    <section class="ak-card rs-rail" aria-label="Steps">
      ${kLabel("Five minutes", `step ${step + 1} of ${STEPS.length}`)}
      <nav class="rs-stepnav">${STEPS.map((t, i) => `<button class="rs-step ${i < step ? "past" : ""}" data-act="go" data-step="${i}" ${i === step ? `aria-current="step"` : ""}>
        <span class="n">${i < step ? svg("check") : i + 1}</span><span class="grow"><span class="t">${esc(t)}</span><span class="s">${esc(stepSub(g, i))}</span></span></button>`).join("")}</nav>
      ${lastCard(g)}
    </section>
    <section class="ak-card rs-main">
      <div class="rs-mhead"><span><h2 class="rs-h">${STEPS[step]}</h2><span class="rs-lead">${esc(LEADS[step])}</span></span>${segs}</div>
      ${[stepDue, stepBehind, stepPick, stepNote][step](g)}
      <span class="rs-fill"></span>
      <div class="rs-foot"><span class="rs-hint">${esc(FOOT[step])}</span>
        <button class="ak-ghost" data-act="back">${step ? "Back" : "Cancel"}</button>
        <button class="ak-solid" data-act="${step === STEPS.length - 1 ? "finish" : "next"}">${step === STEPS.length - 1 ? "Finish" : "Next"}</button></div>
    </section>
    <div class="rs-ctx">${step === 0 ? behindCard(g) : step === 1 ? weekCard(g) : weekCard(g) + behindCard(g)}</div>
  </div>`;
}

function viewIntro(g) {
  const n = g.week.length;
  return `<div class="rs-wiz rs-intro-w">
    <section class="ak-card rs-intro">
      ${kLabel("Weekly Reset", `week of ${md(g.w)}`)}
      <h2 class="rs-h">Five minutes for the week ahead</h2>
      <p class="rs-lead">See what's due, catch anything behind, pick your top ${MAX}, and leave a note for Monday-you.</p>
      <ol class="rs-stepnav plain">${STEPS.map((t, i) => `<li class="rs-step"><span class="n">${i + 1}</span><span class="grow"><span class="t">${esc(t)}</span></span></li>`).join("")}</ol>
      <p class="rs-hint">${n ? `${plural(n, "thing")} due between now and Sunday${g.late.length ? `, plus ${g.late.length} overdue` : ""}.` : "Nothing due yet this week."}</p>
      <div><button class="ak-solid" data-act="start">Start</button></div>
      ${lastCard(g)}
    </section>
    <div class="rs-ctx">${weekCard(g)}${g.projects.length ? behindCard(g) : ""}</div>
  </div>`;
}

/* ---------- the planned week ---------- */
const HPX = 48;
function weekCal(g, pins, sugg) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(g.w, i)), today = dayStart(g.now);
  const dayOf = t => days.findIndex(d => t >= d && t < addDays(d, 1));
  const hr = t => (t - dayStart(t)) / 36e5;
  const blocks = [], lines = [];
  days.forEach((t, d) => { for (const x of meetingsOn(g.courses, g.sem, t)) blocks.push({ d, s: x.start, e: x.end, cls: "cl", t: x.course.code }); });
  for (const p of pins) {
    if (p.done) continue;
    const s = p.slot || sugg[p.id]; if (!s || dayOf(s.start) < 0) continue;
    blocks.push({ d: dayOf(s.start), s: s.start, e: s.end, cls: p.slot ? "pk" : "sg", t: p.title, sub: p.slot ? `${clock(s.start)} – ${clock(s.end)}` : "suggested", pin: p.slot ? null : { id: p.id, ...s } });
  }
  for (const i of g.cal) {
    const d = dayOf(i.due); if (d < 0) continue;
    const late = new Date(i.due).getHours() === 23 && new Date(i.due).getMinutes() === 59;
    if (i.kind === "exam" && !late) blocks.push({ d, s: i.due, e: Math.min(i.due + 120 * M, addDays(i.due, 1) - 1), cls: "ex", t: i.title, sub: clock(i.due), open: i.open });
    else lines.push({ d, at: i.due, t: i.title, open: i.open });
  }
  let h0 = 8, h1 = 21;
  for (const b of blocks) { h0 = Math.min(h0, Math.floor(hr(b.s))); h1 = Math.max(h1, Math.ceil(hr(b.e) || 24)); }
  h1 = Math.min(24, h1);
  const y = t => Math.max(0, Math.min((h1 - h0) * HPX, (hr(t) - h0) * HPX));
  const H = (h1 - h0) * HPX;
  // due lines: labels that would overlap step down; near the bottom they sit above the line
  const dueLines = ls => { let last = -99, k = 0; return ls.sort((a, b) => a.at - b.at).map(l => {
    const top = y(l.at); k = top - last < 16 ? k + 1 : 0; last = top;
    const up = top > H - 20, off = (up ? -1 : 1) * k * 15;
    return `<a class="rs-due${up ? " up" : ""}" style="top:${top}px;--o:${off}px" href="${esc(l.open)}" title="${esc(l.t)} due ${esc(clock(l.at))}"><span>${esc(l.t)} due ${esc(clock(l.at))}</span></a>`;
  }).join(""); };
  const hl = h => h === 12 ? "Noon" : h === 24 ? "Midnight" : `${(h + 11) % 12 + 1} ${h < 12 ? "AM" : "PM"}`;
  return `<div class="rs-cal"><div class="rs-cal-in">
    <div class="rs-cal-head"><span></span>${days.map(t => `<span class="${t === today ? "now" : ""}">${esc(wkday(t))}<b>${new Date(t).getDate()}</b></span>`).join("")}</div>
    <div class="rs-cal-body" style="height:${H}px;--h:${HPX}px">
      <div class="rs-cal-hours">${Array.from({ length: h1 - h0 + 1 }, (_, k) => `<span style="top:${k * HPX}px">${hl(h0 + k)}</span>`).join("")}</div>
      ${days.map((t, d) => `<div class="rs-cal-col ${t === today ? "now" : ""}">
        ${blocks.filter(b => b.d === d).map(b => {
          const top = y(b.s), h = Math.max(24, y(b.e) - top), st = `top:${top}px;height:${h}px`;
          const inner = `<b>${esc(b.t)}</b>${b.sub ? `<span>${esc(b.sub)}</span>` : ""}`;
          return b.pin ? `<button class="rs-ev sg" style="${st}" data-act="slot-ok" data-id="${esc(b.pin.id)}" data-start="${b.pin.start}" data-end="${b.pin.end}" title="Use this time">${inner}</button>`
            : b.open ? `<a class="rs-ev ${b.cls}" style="${st}" href="${esc(b.open)}">${inner}</a>` : `<div class="rs-ev ${b.cls}" style="${st}">${inner}</div>`;
        }).join("")}
        ${dueLines(lines.filter(l => l.d === d))}
        ${t === today && hr(g.now) >= h0 && hr(g.now) <= h1 ? `<i class="rs-now" style="top:${y(g.now)}px"></i>` : ""}
      </div>`).join("")}
    </div></div></div>`;
}

async function viewDone(g) {
  const t = await forToday(g.now);
  const pins = t.week === g.w ? t.pins : [];
  const done = pins.filter(p => p.done).length;
  const gaps = await openGaps(g.now, g.w);
  const sugg = gaps && pins.some(p => !p.done) ? suggestSlots(pins, gaps) : {};
  let solid = false;
  const slotHtml = p => {
    if (p.done) return "";
    if (p.slot) return `<div class="rs-slot on">${svg("clock")}<span class="grow">${esc(slotLabel(p.slot))}${dayStart(p.slot.start) === dayStart(g.now) ? " · today" : ""}</span><button class="rs-x" data-act="slot-clear" data-id="${esc(p.id)}" aria-label="Clear this time" title="Clear this time">${svg("x")}</button></div>`;
    const s = sugg[p.id]; if (!s) return "";
    const cls = solid ? "ak-ghost" : "ak-solid"; solid = true;
    return `<div class="rs-slot">${svg("clock")}<span class="grow"><b>Do it ${esc(slotLabel(s))}</b><small>Free ${esc(s.why)}</small></span>
      <button class="${cls} rs-sm" data-act="slot-ok" data-id="${esc(p.id)}" data-start="${s.start}" data-end="${s.end}">Use this time</button>
      <button class="rs-x" data-act="slot-no" data-id="${esc(p.id)}" aria-label="Dismiss suggestion" title="Dismiss">${svg("x")}</button></div>`;
  };
  const open = pins.filter(p => !p.done && !p.slot && !p.noSlot);
  const slotNote = !open.length ? "" : gaps === null ? `<p class="rs-hint">Add your classes in <a href="#schedule">Schedule</a> to get a time for each must-do.</p>`
    : open.some(p => sugg[p.id]) ? "" : `<p class="rs-hint">No open hour between classes left before these are due.</p>`;
  const items = await agenda.list({ done: true });
  const course = p => { const it = p.key && items.find(i => i.key === p.key); return it ? it.course : ""; };
  return `<div class="rs-done">
    <section class="ak-card rs-plan">
      <div class="rs-phead"><span>${kLabel("Weekly Reset")}<h2 class="rs-h">Week of ${esc(md(g.w))} is set</h2></span>
        <button class="ak-ghost rs-sm" data-act="redo">${svg("undo2")}Redo</button></div>
      <div class="rs-mbar">${kLabel("Must do this week")}<span class="rs-segs">${pins.map(p => `<i class="${p.done ? "on" : ""}"></i>`).join("")}</span><b>${done}/${pins.length}</b></div>
      ${pins.length ? pins.map(p => `<div class="rs-pin ${p.done ? "done" : ""}"><div class="rs-prow">
          <button class="rs-tick ${p.done ? "on" : ""}" data-act="pin" data-id="${esc(p.id)}" aria-label="${p.done ? "Done" : "Mark done"}">${svg("check")}</button>
          <a class="grow rs-link" href="${esc(p.open)}"><span class="t">${dotOf({ course: course(p) })}<span class="tt">${esc(p.title)}</span></span>${(p.baseSub ?? p.sub) ? `<span class="s">${esc(p.baseSub ?? p.sub)}</span>` : ""}</a></div>${slotHtml(p)}</div>`).join("")
        : `<div class="rs-empty"><b>No must-dos picked</b>Redo the reset to pick up to ${MAX}.</div>`}
      ${slotNote}
      ${g.plan.note ? `${kLabel("Note for Monday")}<div class="rs-quote">${esc(g.plan.note)}</div>
        <span class="rs-hint rs-ic">${svg("bell")}Shown on Today and sent Monday at ${NOTE_HOUR} AM</span>` : ""}
      ${lastCard(g)}
      <span class="rs-fill"></span>
      <p class="rs-hint">${plural(g.week.length, "thing")} due between now and Sunday.${pins.length ? ` ${pins.length === 1 ? "This one stays" : `These ${pins.length} stay`} at the top of Today.` : ""}</p>
    </section>
    <section class="ak-card rs-weekc">
      <div class="rs-whead">${kLabel("Your week")}<div class="rs-legend">
        <span><i class="cl"></i>Classes, from Schedule</span><span><i class="pk"></i>Time you picked</span><span><i class="sg"></i>Suggested</span><span><i class="ex"></i>Exam</span><span><i class="dl"></i>Due</span></div></div>
      ${gaps === null ? `<p class="rs-hint">Add your classes in <a href="#schedule">Schedule</a> to see them here.</p>` : ""}
      ${weekCal(g, pins, sugg)}
    </section>
  </div>`;
}

function setStatus(g) {
  const s = $("#rs-status"); if (!s) return;
  const range = `${md(g.w)} – ${md(addDays(g.w, 6))}`;
  s.innerHTML = mode === "done" ? `Next reset: Sunday at ${PING_HOUR - 12} PM` : `${esc(new Date(g.now).toLocaleDateString(undefined, { weekday: "long" }))} · planning <b>${esc(range)}</b>`;
  s.hidden = false;
}

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  const g = await gather();
  if (mode === "done" && !g.plan) mode = "intro";
  const html = mode === "intro" ? viewIntro(g) : mode === "done" ? await viewDone(g) : viewWizard(g);
  $("#rs-body").innerHTML = html;
  setStatus(g);
  // a phone shows part of the week: start it at today
  const cal = $(".rs-cal"), col = cal && cal.querySelector(".rs-cal-col.now");
  if (col && cal.scrollWidth > cal.clientWidth) cal.scrollLeft = col.offsetLeft - 46;
  const own = $("#rs-own");
  if (own) own.onsubmit = e => {
    e.preventDefault();
    const t = $("#rs-own-t").value.trim(); if (!t) return;
    if (draft.pins.length >= MAX) { ctx0.toast(`Pick ${MAX} at most. Unpick one first.`); return; }
    draft.pins.push({ id: "p" + uid(), title: t }); render().then(() => $("#rs-own-t") && $("#rs-own-t").focus());
  };
  const note = $("#rs-note");
  if (note) { note.oninput = () => { draft.note = note.value; }; note.focus(); }
}

async function startWizard(from) {
  draft = { pins: from ? from.pins.map(p => ({ ...p })) : [], note: from ? from.note || "" : "" };
  mode = "wizard"; step = 0;
  await render(); root.querySelector(".ap-scroll").scrollTop = 0;
}

async function finish() {
  const now = Date.now(), w = targetWeek(now), old = await store.get(APP, wid(w));
  const was = new Map(((old && old.pins) || []).map(p => [p.key || p.id, p.done]));
  await store.put(APP, wid(w), { week: w, note: draft.note.trim(), doneAt: now,
    pins: draft.pins.map(p => ({ id: p.id, ...(p.key ? { key: p.key } : {}), title: p.title, done: !!was.get(p.key || p.id),
      ...(p.slot ? { slot: p.slot } : {}), ...(p.noSlot ? { noSlot: true } : {}) })) });
  agenda.refresh();
  const n = draft.pins.length;
  mode = "done"; draft = null;
  ctx0.toast(n ? `Week set. Your ${n === 1 ? "must-do is" : `${n} must-dos are`} pinned to Today.` : "Week set.");
  await render(); root.querySelector(".ap-scroll").scrollTop = 0;
}

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./reset.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("rs");
  el.innerHTML = `${appBar({ id: APP, name: "Weekly Reset", statusId: "rs-status", moreId: "rs-more" })}
    <div class="ap-scroll"><div class="ap-body" id="rs-body"></div></div>`;
  $("#rs-more").onclick = async e => {
    const plan = await getPlan(targetWeek());
    popMenu(e.currentTarget, [
      ...(mode === "wizard" ? [] : [{ label: plan ? "Redo this week's reset" : "Start the reset", icon: "listChecks", run: () => startWizard(plan) }]),
      { label: "Open Schedule", icon: "calendar", run: () => { location.hash = "#schedule"; } },
      { label: "Open Milestones", icon: "milestone", run: () => { location.hash = "#milestones"; } },
    ]);
  };
  el.addEventListener("click", async e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const act = b.dataset.act, scrollTop = () => { root.querySelector(".ap-scroll").scrollTop = 0; };
    if (act === "start") startWizard(null);
    else if (act === "redo") startWizard(await getPlan(targetWeek()));
    else if (act === "next") { step++; await render(); scrollTop(); }
    else if (act === "go") { step = +b.dataset.step; await render(); scrollTop(); }
    else if (act === "back") { if (step) { step--; await render(); scrollTop(); } else { mode = (await getPlan(targetWeek())) ? "done" : "intro"; draft = null; render(); } }
    else if (act === "finish") finish();
    else if (act === "done") { await agenda.complete(b.closest("[data-key]").dataset.key); ctx0.toast("Marked done."); render(); }
    else if (act === "pin") { await togglePin(targetWeek(), b.dataset.id); render(); }
    else if (act === "slot-ok") { const slot = { start: +b.dataset.start, end: +b.dataset.end }; await patchPin(targetWeek(), b.dataset.id, { slot, noSlot: undefined }); ctx0.toast(`Set for ${slotLabel(slot)}`); render(); }
    else if (act === "slot-no") { await patchPin(targetWeek(), b.dataset.id, { noSlot: true }); render(); }
    else if (act === "slot-clear") { await patchPin(targetWeek(), b.dataset.id, { slot: undefined, noSlot: undefined }); render(); }
    else if (act === "unpin") { draft.pins = draft.pins.filter(p => p.id !== b.dataset.id); render(); }
    else if (act === "pick") {
      const key = b.dataset.key, i = draft.pins.findIndex(p => p.key === key);
      if (i >= 0) draft.pins.splice(i, 1);
      else if (draft.pins.length >= MAX) { ctx0.toast(`Pick ${MAX} at most. Unpick one first.`); return; }
      else draft.pins.push({ id: "p" + uid(), key, title: b.querySelector(".tt").textContent });
      render();
    }
  });
  store.onChange(ch => { if (ch.source === "remote" && ctx.isActive() && mode !== "wizard") render(); });
}

async function show(arg) {
  if (mode === "wizard" && draft) return render();
  if (arg === "start") return startWizard(null);
  mode = (await getPlan(targetWeek())) ? "done" : "intro";
  await render();
}

export default { id: APP, name: "Weekly Reset", icon: "listChecks", tint: "green", mount, show, badge, agenda: agendaItems, complete() {} };
