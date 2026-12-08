// Lessons: a big exam's units one by one. An exam plan made from units keeps the list it was made with
// (units: unit lines, with "# Chapter" headings, see plan.js; plans the app made itself keep autoUnits),
// and each lesson can be marked after you review it. Saved on the milestone:
//   marks: { "<lesson, lowercase>": "good" | "shaky" }
// A session step covers several lessons (step.units). Its row shows a strip, one bar per lesson, and asks
// which ones were shaky once it's done. The workspace lists a session's lessons, each with Practice,
// and the whole exam gets a map of every lesson, grouped by chapter.
import { svg } from "../../icons.js";
import { unitList, unitNames } from "./plan.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const keyOf = t => String(t || "").trim().toLowerCase();
const namesOf = s => s.units ? unitNames(s.units) : s.topic ? [s.topic] : [];
const MARK_TXT = { good: "Got it", shaky: "Shaky" };

/** Every lesson on an exam plan, in order: [{ title, size, chapter?, key, sid (its step), mark ("good" | "shaky" | null) }] */
export function lessonsOf(m) {
  const study = m.steps.filter(s => s.kind === "study" && (s.units || s.topic)).sort((a, b) => a.date - b.date);
  const stepOf = new Map();
  for (const s of study) for (const n of namesOf(s)) if (!stepOf.has(keyOf(n))) stepOf.set(keyOf(n), s.id);
  // the list it was made with comes first (it has the chapters); then anything added to the steps since
  const list = unitList((m.units || m.autoUnits || []).join("\n")).filter(u => stepOf.has(keyOf(u.title)));
  const have = new Set(list.map(u => keyOf(u.title)));
  for (const s of study) for (const n of namesOf(s)) if (!have.has(keyOf(n))) { have.add(keyOf(n)); list.push({ title: n, size: "normal" }); }
  const marks = m.marks || {};
  // older plans: a one-unit step rated Got it or Shaky on its own
  const rated = new Map(m.steps.filter(s => s.topic && s.rating).map(s => [keyOf(s.topic), s.rating]));
  return list.map(u => { const key = keyOf(u.title); return { ...u, key, sid: stepOf.get(key) || null, mark: marks[key] || rated.get(key) || null }; });
}
/** Lessons in one step, in order. */
export const lessonsIn = (lessons, step) => { const k = new Set(namesOf(step).map(keyOf)); return lessons.filter(l => k.has(l.key)); };
/** Steps that cover several lessons. */
export const sessionsOf = m => m.steps.filter(s => s.units && s.units.length > 1).sort((a, b) => a.date - b.date);
/** A plan big enough for the lesson map: an exam with more than 5 lessons. */
export const hasLessons = (m, lessons) => m.template === "exam" && lessons.length > 5;
/** The milestone with these lessons marked (mark null clears). */
export function withMarks(m, titles, mark) {
  const marks = { ...(m.marks || {}) };
  for (const t of titles) { if (mark) marks[keyOf(t)] = mark; else delete marks[keyOf(t)]; }
  return { ...m, marks };
}
const counts = ls => ({ good: ls.filter(l => l.mark === "good").length, shaky: ls.filter(l => l.mark === "shaky").length, open: ls.filter(l => !l.mark).length });
const lessonsAttr = ls => esc(JSON.stringify(ls.map(l => l.title)));

/** One bar per lesson: green got it, orange shaky, gray not yet. */
export const strip = (ls, cls = "") => `<span class="ml-strip ${cls}" aria-hidden="true">${ls.map(l => `<i class="${l.mark || ""}"></i>`).join("")}</span>`;

/** Under a session step's title: what it covers, and once it's done, which lessons were shaky. */
export function sessionBody(m, s, lessons) {
  const ls = lessonsIn(lessons, s), n = sessionsOf(m).findIndex(x => x.id === s.id) + 1, c = counts(ls);
  const meta = `<span class="ml-meta">${n ? `Session ${n} · ` : ""}${ls.length} lessons${s.done ? ` · ${c.good} got it${c.shaky ? ` · ${c.shaky} shaky` : ""}${c.open ? ` · ${c.open} to mark` : ""}` : ""}</span>`;
  let more;
  if (s.done && c.open) {
    more = `<div class="ml-rate" data-sess="${esc(s.id)}"><span><b>Which ones were shaky?</b> Tap them. The rest count as got it.</span>
      <span class="ml-chips">${ls.map(l => `<button type="button" class="ml-chip pick" data-act="lsn-pick" data-lesson="${esc(l.title)}" aria-pressed="${l.mark === "shaky"}">${esc(l.title)}</button>`).join("")}</span>
      <span class="ml-rbtns"><button class="pill-btn secondary" data-act="lsn-none">None, all good</button><button class="pill-btn" data-act="lsn-save">${c.shaky ? `Save · ${c.shaky} shaky` : "Save"}</button></span></div>`;
  } else if (s.done) {
    const sh = ls.filter(l => l.mark === "shaky");
    more = sh.length ? `<span class="ml-chips"><span class="ml-lab">Shaky:</span>${sh.map(l => `<span class="ml-chip shaky">${esc(l.title)}</span>`).join("")}<button class="ms-ob sm" data-act="lsn-practice" data-lessons="${lessonsAttr(sh)}">${svg("play")}Practice ${sh.length === 1 ? "it" : `these ${sh.length}`}</button></span>` : "";
  } else {
    const show = ls.slice(0, 5);
    more = `<span class="ml-chips">${show.map(l => `<span class="ml-chip ${l.mark || ""}">${esc(l.title)}</span>`).join("")}${ls.length > show.length ? `<span class="ml-lab">+${ls.length - show.length} more</span>` : ""}</span>`;
  }
  return `${meta}${strip(ls)}${more}`;
}

/** The shaky pile: every lesson marked shaky, with one button to practice just those. */
export function shakyPile(lessons) {
  const sh = lessons.filter(l => l.mark === "shaky");
  if (!sh.length) return "";
  return `<section class="ml-pile"><span class="grow"><b>${sh.length} shaky lesson${sh.length === 1 ? "" : "s"}</b>
    <span>${esc(sh.slice(0, 6).map(l => l.title).join(" · "))}${sh.length > 6 ? ` · +${sh.length - 6} more` : ""}</span></span>
    <button class="ml-pilebtn" data-act="lsn-practice" data-lessons="${lessonsAttr(sh)}">${svg("play")}Practice ${sh.length === 1 ? "it" : `just these ${sh.length}`}</button></section>`;
}

/** Every lesson on the exam as tiles, grouped by chapter (or by step without chapters). filter: "all" | "shaky" | "open" */
export function lessonMap(m, lessons, filter = "all") {
  const c = counts(lessons), byCh = lessons.some(l => l.chapter);
  const steps = new Map(m.steps.map(s => [s.id, s]));
  const groups = [];
  for (const l of lessons) {
    const g = byCh ? (l.chapter || "Other") : (steps.get(l.sid)?.title || "Other");
    const last = groups[groups.length - 1];
    if (last && last.name === g) last.ls.push(l); else groups.push({ name: g, ls: [l] });
  }
  const keep = l => filter === "shaky" ? l.mark === "shaky" : filter === "open" ? !l.mark : true;
  const seg = (f, label, n) => `<button data-act="lsn-filter" data-f="${f}" aria-selected="${filter === f}">${label} ${n}</button>`;
  return `<section class="ak-card ml-map">
    <div class="ml-maph"><span class="ml-k">Every lesson</span><span class="ml-sum">${c.good} got it · ${c.shaky} shaky · ${c.open} not yet</span>
      <span class="ws-seg" role="group" aria-label="Show">${seg("all", "All", lessons.length)}${seg("shaky", "Shaky", c.shaky)}${seg("open", "Not yet", c.open)}</span></div>
    ${strip(lessons, "big")}
    ${groups.filter(g => g.ls.some(keep)).map(g => `<div class="ml-grp"><span class="ml-gname"><b>${esc(g.name)}</b><span>${g.ls.length} lesson${g.ls.length === 1 ? "" : "s"}</span></span>
      <span class="ml-tiles">${g.ls.filter(keep).map(l => `<button class="ml-tile ${l.mark || ""}" data-act="lsn-tile" data-lesson="${esc(l.title)}" title="${esc(l.title)}${l.mark ? ` · ${MARK_TXT[l.mark].toLowerCase()}` : ""}"><span>${esc(l.title)}</span>${l.mark === "shaky" ? "<em>shaky</em>" : ""}</button>`).join("")}</span></div>`).join("")
      || `<p class="ml-none">${filter === "shaky" ? "Nothing marked shaky." : "Every lesson is marked."}</p>`}
    <span class="ml-hint">Tap a lesson to practice just that one, or to mark it.</span>
  </section>`;
}

/** The lessons in a session, for its workspace: mark each one, practice each one. */
export function sessionLessons(step, lessons) {
  const ls = lessonsIn(lessons, step), c = counts(ls);
  if (ls.length < 2) return "";
  const markBtn = l => `<button class="ml-mark ${l.mark || ""}" data-act="lsn-cycle" aria-label="${l.mark ? `${MARK_TXT[l.mark]}. Change` : "Mark it"}" title="${l.mark ? MARK_TXT[l.mark] : "Not yet: tap to mark got it, again for shaky"}">${l.mark === "good" ? svg("check") : l.mark === "shaky" ? "?" : ""}</button>`;
  return `<div class="ml-ws">
    <div class="ml-wsbar"><span class="grow">${strip(ls)}<span class="ml-meta">${c.good + c.shaky} of ${ls.length} marked${c.shaky ? ` · ${c.shaky} shaky` : ""}</span></span>
      <button class="ms-ob sm" data-act="lsn-practice" data-lessons="${lessonsAttr(ls)}">${svg("play")}Practice all ${ls.length}</button></div>
    <div class="ml-lessons">${ls.map(l => `<div class="ml-lrow ${l.mark || ""}" data-lesson="${esc(l.title)}">${markBtn(l)}
      <span class="grow"><span class="t">${esc(l.title)}</span>${l.mark ? `<span class="s">${MARK_TXT[l.mark]}</span>` : ""}</span>
      <button class="ms-ob sm" data-act="lsn-practice" data-lessons="${lessonsAttr([l])}">Practice</button></div>`).join("")}</div>
  </div>`;
}
/** Not yet → got it → shaky → not yet. */
export const nextMark = mark => mark === "good" ? "shaky" : mark === "shaky" ? null : "good";
