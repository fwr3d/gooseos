// Deadline Hub: one list of every deadline.
// Brightspace due dates come in automatically from your Brightspace calendar
// subscription link; Gradescope, Ed and anything else go in with quick add.
//
// Saved through the shared store as items of app "deadlines":
//   { title, course, list?, due (ms or null), source, done, url?, uid?, edited?, created, cents?, notes? }
//   notes: what you typed in the deadline panel (panel.js). url: Brightspace's link, or one you pasted there.
//   cents: money it costs (frat dues, rent). Wallet holds it back from "safe to spend" until it's done,
//   and marking it done logs it as a purchase there (id "p-dl-<deadline id>").
//   list: a list id from js/lists.js (school, frat, personal, money, or yours).
//   Without one, it's School when there's a course and Personal when there isn't.
// Settings live in app "deadlines-config", item "brightspace": { url, lastSync }.
//   doneAt: when you checked it off (ms). skipped: true when you let one of a weekly series go (series.js).
// Brightspace deadlines you delete leave a note in app "deadlines-gone" ({ at }, same id),
// so the next sync doesn't bring them back.
import * as store from "../../store.js";
import { svg, tile } from "../../icons.js";
import * as lists from "../../lists.js";
import { kit, appBar, popMenu, label } from "../kit.js";
import { appIcon } from "../../icons.js";
import { parseCapture, dueLabel, toLocalInput } from "./parse.js";
import { parseICS, eventsToDeadlines, idFor, isAvailableOnly } from "./ics.js";
import { findSeries, tucked as foldIds, streak, stateOf } from "./series.js";
import { openPanel } from "./panel.js";

const APP = "deadlines";
const CFG = "deadlines-config";
const GONE = "deadlines-gone";
const SOURCES = {
  brightspace: { label: "Brightspace", icon: "graduationCap" },
  gradescope: { label: "Gradescope", icon: "listChecks" },
  ed: { label: "Ed", icon: "messageSquare" },
  syllabus: { label: "Syllabus", icon: "inbox" },
  manual: { label: "Added by you", icon: "pencil" },
};
const COURSE_COLORS = ["#2f5bea", "#e5484d", "#22a45d", "#e08a00", "#8b5cf6", "#0e9fb0", "#db2777", "#64748b"];
const SYNC_EVERY = 30 * 60 * 1000;

const uid = () => Math.random().toString(36).slice(2, 10);
export const moneyText = c => `$${(c / 100).toLocaleString(undefined, { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const toCents = v => { const n = parseFloat(String(v ?? "").replace(/[$,\s]/g, "")); return isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
/** "frat dues $120 fri" → { text: "frat dues fri", cents: 12000 }. Needs the $, so "proj 3" stays a title. */
function takeAmount(text) {
  const m = String(text).match(/(^|\s)\$\s?(\d+(?:[.,]\d{1,2})?)(?=\s|$)/);
  return m ? { text: (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim(), cents: toCents(m[2].replace(",", ".")) } : { text, cents: 0 };
}
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function courseColor(c) { let h = 0; for (const ch of String(c)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COURSE_COLORS[h % COURSE_COLORS.length]; }

/** "in 5h", "in 3d", "2d late", "due now". */
function timeLeft(due, now = Date.now()) {
  if (!due) return { text: "", cls: "" };
  const ms = due - now, abs = Math.abs(ms), m = abs / 60000, h = m / 60, d = h / 24;
  const n = d >= 1 ? `${Math.floor(d)}d` : h >= 1 ? `${Math.floor(h)}h` : `${Math.max(1, Math.floor(m))}m`;
  if (ms < 0) return { text: abs < 60000 ? "now" : `${n} late`, cls: "late" };
  return { text: `in ${n}`, cls: ms < 24 * 3600e3 ? "soon" : "" };
}

/* ---------- data ---------- */
export async function loadDeadlines() {
  const rows = await store.list(APP);
  return rows.map(r => ({ id: r.id, ...r.data })).filter(d => d && d.title !== undefined);
}
/** Courses for matching "cs" → "CS 18000": Schedule's course list first, then courses already used here. */
export async function knownCourses() {
  const seen = new Map();
  try { for (const c of await store.list("courses")) { const code = c.data && c.data.code; if (code) seen.set(code.toLowerCase(), code); } } catch (e) { /* no Schedule yet */ }
  for (const d of await loadDeadlines()) if (d.course && !seen.has(d.course.toLowerCase())) seen.set(d.course.toLowerCase(), d.course);
  return [...seen.values()];
}

/** CS classes can be worked on in the Code app. */
export const isCS = d => /^\s*cs\b/i.test((d && d.course) || "");

/** Exams get the full reminder ramp: tagged by the syllabus scanner, or named like one. */
const isExam = d => d.type === "exam" || (/\b(exam|midterm|final)\b/i.test(d.title || "") && !/\bfinal\s+(project|paper|presentation|report|essay)\b/i.test(d.title || ""));

/** Shared agenda (read by Reminders and Today): open deadlines plus ones finished in the last 2 days. */
export async function agenda() {
  const cutoff = Date.now() - 2 * 864e5, ls = await lists.loadLists();
  return (await loadDeadlines())
    .filter(d => !d.done || (d.due || 0) > cutoff)
    .map(d => ({ key: `${APP}:${d.id}`, title: d.title, due: d.due || null, kind: isExam(d) ? "exam" : "deadline", course: d.course || "", list: lists.listOf(d, ls), done: !!d.done, open: `#${APP}/${d.id}` }));
}

/* After marking done: an exam, project, homework or quiz gets a Grades entry waiting on its score.
   One with an amount gets logged in Wallet as paid. Returns { grade, paid }.
   Back to not done: both go again (the Grades entry only if no score went in). */
async function afterDone(d) {
  const out = { grade: null, paid: false };
  try { out.grade = await (await import("../grades/grades.js")).addWaiting(d); } catch (e) { console.error(e); }
  if (d.cents > 0) try { out.paid = await (await import("../wallet/wallet.js")).payDue(d); } catch (e) { console.error(e); }
  return out;
}
async function afterUndone(id) {
  try { await (await import("../grades/grades.js")).dropWaiting(id); } catch (e) { console.error(e); }
  try { await (await import("../wallet/wallet.js")).unpayDue(id); } catch (e) { console.error(e); }
}
/** Undo a done: not done again, and its Grades entry and Wallet payment go too. */
export async function undoDone(id) {
  const d = await store.get(APP, id);
  if (d && d.done) { const { doneAt, skipped, ...rest } = d; await store.put(APP, id, { ...rest, done: false }); }
  await afterUndone(id);
}

/** Mark one agenda item done ("deadlines:<id>"). */
export async function complete(key) {
  const id = String(key).replace(new RegExp(`^${APP}:`), "");
  const d = await store.get(APP, id);
  if (d && !d.done) { await store.put(APP, id, { ...d, done: true, doneAt: Date.now() }); await afterDone({ id, ...d }); }
}
/** Add a deadline from quick-capture text. Returns the saved item, or null if empty. */
export async function addFromText(text) {
  const amt = takeAmount(text);
  const p = parseCapture(amt.text, new Date(), await knownCourses(), await lists.loadLists());
  if (!p.title && !p.course) return null;
  const id = "d-" + uid();
  const item = { title: p.title || p.course, course: p.course, list: p.list || (p.course ? "school" : "personal"), due: p.due ? p.due.getTime() : null, source: p.source || "manual", done: false, created: Date.now(), ...(amt.cents ? { cents: amt.cents } : {}) };
  await store.put(APP, id, item);
  return { id, ...item };
}

/** Remember a Brightspace deadline was deleted on purpose, so syncing skips it from now on. */
async function forget(d) { if (d && d.source === "brightspace") await store.put(GONE, d.id, { at: Date.now() }); }
async function getConfig() { return (await store.get(CFG, "brightspace")) || {}; }

/** Pull the Brightspace calendar and update the list. Returns { added, updated, removed }. */
export async function syncBrightspace() {
  const cfg = await getConfig();
  if (!cfg.url) throw new Error("not-connected");
  const r = await fetch("/api/ics?url=" + encodeURIComponent(cfg.url), { cache: "no-store" });
  const text = await r.text();
  if (!r.ok) throw new Error(text || `Brightspace sync failed (${r.status}).`);
  const now = Date.now(), from = now - 21 * 864e5, to = now + 200 * 864e5;
  const incoming = eventsToDeadlines(parseICS(text)).filter(e => e.due >= from && e.due <= to);
  const existing = new Map((await loadDeadlines()).filter(d => d.source === "brightspace").map(d => [d.id, d]));
  const goneRows = await store.list(GONE).catch(() => []), gone = new Set(goneRows.map(r => r.id));
  let added = 0, updated = 0, removed = 0;
  const seen = new Set(), ids = new Set(incoming.map(e => idFor(e.uid)));
  for (const e of incoming) {
    const id = idFor(e.uid);
    if (gone.has(id)) continue;   // you deleted this one
    seen.add(id);
    const cur = existing.get(id);
    if (!cur) { await store.put(APP, id, { title: e.title, course: e.course, due: e.due, source: "brightspace", done: false, url: e.url, uid: e.uid, created: now }); added++; continue; }
    if (cur.edited) continue;
    if (cur.title !== e.title || cur.due !== e.due || cur.course !== e.course || (cur.url || "") !== e.url) {
      const { id: _drop, ...rest } = cur;
      await store.put(APP, id, { ...rest, title: e.title, course: e.course, due: e.due, url: e.url }); updated++;
    }
  }
  // gone from Brightspace (and still upcoming, not done) → remove
  for (const [id, d] of existing) if (!seen.has(id) && !d.done && !d.edited && d.due && d.due > now) { await store.remove(APP, id); removed++; }
  // notes for deadlines Brightspace no longer lists can go once they're two months old
  for (const r of goneRows) if (!ids.has(r.id) && (r.data && r.data.at || 0) < now - 60 * 864e5) await store.remove(GONE, r.id);
  await store.put(CFG, "brightspace", { ...cfg, lastSync: now });
  return { added, updated, removed };
}

/** Disconnect Brightspace and delete every deadline it brought in. Things you added yourself stay.
 *  Returns how many were removed, plus undo. */
export async function removeBrightspace() {
  const cfg = await getConfig();
  const gone = (await loadDeadlines()).filter(d => d.source === "brightspace");
  for (const d of gone) await store.remove(APP, d.id);
  await store.remove(CFG, "brightspace");
  const undo = async () => {
    for (const { id, ...data } of gone) await store.put(APP, id, data);
    if (cfg.url) await store.put(CFG, "brightspace", cfg);
  };
  return { count: gone.length, undo };
}

/* ---------- duplicate cleanup ---------- */
/** Title for comparing: lowercase, no "(closes)" / "(7e)" notes, no punctuation, no "submission". */
const normTitle = t => String(t || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9#]+/g, " ").replace(/\bsubmission\b/g, " ").replace(/\s+/g, " ").trim();
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const wordPrefix = (a, b) => b === a || b.startsWith(a + " ");

/** Are these the same assignment? Same class, and either the same title close in time,
 *  or (Brightspace + one you typed) one title starting with the other on the same day. */
function isCopy(a, b) {
  if ((a.course || "").toLowerCase() !== (b.course || "").toLowerCase() || !a.due || !b.due) return false;
  const x = normTitle(a.title), y = normTitle(b.title);
  if (!x || !y) return false;
  const bsA = a.source === "brightspace", bsB = b.source === "brightspace";
  const gap = Math.abs(a.due - b.due);
  if (bsA && bsB) return x === y && gap <= 60e3;                       // a due time and its "closes" twin
  if (bsA !== bsB) {
    const bs = bsA ? a : b, other = bsA ? b : a;
    if (!other.done && other.due > bs.due + 864e5) return false;       // typed date is later: maybe an extension, leave both
    return (x === y && gap <= 7 * 864e5) || ((wordPrefix(x, y) || wordPrefix(y, x)) && sameDay(a.due, b.due));
  }
  return x === y && gap <= 864e5;
}

/** Remove "Available" entries and merge copies of the same deadline. Done wins.
 *  Returns { removed, merged, undo } (undo puts everything back), or null if nothing changed. */
export async function cleanDuplicates() {
  const all = await loadDeadlines(), snap = new Map(all.map(d => [d.id, { ...d }]));
  const gone = new Set(), changed = new Map();
  for (const d of all) if (d.source === "brightspace" && !d.edited && isAvailableOnly(d.title)) gone.add(d.id);
  const rank = d => (d.source === "brightspace" ? 0 : 1e9) + (/\(closes\)\s*$/i.test(d.title) ? 1e8 : 0) + (d.created || 0) / 1e6;
  const live = all.filter(d => !gone.has(d.id)).sort((a, b) => rank(a) - rank(b));
  let merged = 0;
  for (let i = 0; i < live.length; i++) {
    const k = live[i]; if (gone.has(k.id)) continue;
    for (let j = i + 1; j < live.length; j++) {
      const o = live[j]; if (gone.has(o.id) || !isCopy(k, o)) continue;
      gone.add(o.id); merged++;
      if ((o.done && !k.done) || (o.list && !k.list)) { k.done = k.done || o.done; k.list = k.list || o.list; changed.set(k.id, true); }
    }
  }
  if (!gone.size && !changed.size) return null;
  for (const id of gone) { await forget(snap.get(id)); await store.remove(APP, id); }
  for (const id of changed.keys()) { const { id: _i, ...data } = live.find(d => d.id === id); await store.put(APP, id, data); }
  const removed = gone.size - merged;
  const undo = async () => { for (const id of gone) await store.remove(GONE, id); for (const id of [...gone, ...changed.keys()]) { const { id: _i, ...data } = snap.get(id); await store.put(APP, id, data); } };
  return { removed, merged, undo };
}

/* ---------- view state ---------- */
let ctx0, root;
const $ = s => root.querySelector(s);
let items = [];
let allLists = [];
let listFilter = "all";   // a list id, or "all"
let filter = "all";       // a course, inside the School list
let showAllDone = false;
let showDone = false;
let showRepeats = false;  // list every upcoming one of a weekly series, not just the next
let lastUndo = null;
let panel = null;         // the open deadline panel (panel.js), if any

function groups(list, now = new Date()) {
  const t0 = new Date(now); t0.setHours(0, 0, 0, 0);
  const t1 = +t0 + 864e5, t2 = +t0 + 2 * 864e5, t7 = +t0 + 7 * 864e5;
  const g = { late: [], today: [], tomorrow: [], week: [], later: [], nodate: [], done: [] };
  for (const d of list) {
    if (d.done) g.done.push(d);
    else if (!d.due) g.nodate.push(d);
    else if (d.due < +now) g.late.push(d);
    else if (d.due < t1) g.today.push(d);
    else if (d.due < t2) g.tomorrow.push(d);
    else if (d.due < t7) g.week.push(d);
    else g.later.push(d);
  }
  for (const k of Object.keys(g)) g[k].sort((a, b) => k === "done" ? (b.due || 0) - (a.due || 0) : (a.due || 0) - (b.due || 0));
  return g;
}

function rowHtml(d) {
  const left = d.done ? { text: "", cls: "" } : timeLeft(d.due);
  const src = SOURCES[d.source] || SOURCES.manual;
  const lid = lists.listOf(d, allLists), l = lists.byId(allLists, lid);
  // School items already show their course; everything else shows its list
  const tagOf = (name, color) => `<span class="dl-tag"><i style="background:${esc(color)}"></i>${esc(name)}</span>`;
  const tag = d.course && lid === "school" ? tagOf(d.course, courseColor(d.course))
    : `${l ? tagOf(l.name, l.color) : ""}${d.course ? tagOf(d.course, courseColor(d.course)) : ""}`;
  return `<div class="dl-row ${d.done ? "done" : ""}${panel && panel.id === d.id ? " sel" : ""}" data-id="${d.id}">
    <button class="dl-check" data-act="toggle" aria-label="${d.done ? "Mark not done" : "Mark done"}">${svg("check")}</button>
    <button class="dl-main" data-act="edit">
      <span class="t">${esc(d.title)}${isExam(d) ? `<span class="dl-exam">Exam</span>` : ""}</span>
      <span class="dl-meta">${tag}<span title="${src.label}">${svg(src.icon)}</span><span>${d.due ? esc(dueLabel(d.due)) : "No date"}</span>${d.cents > 0 ? `<span class="dl-amt">${esc(moneyText(d.cents))}</span>` : ""}</span>
    </button>
    ${left.text ? `<span class="dl-left ${left.cls}">${left.text}</span>` : ""}
  </div>`;
}

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  [items, allLists] = await Promise.all([loadDeadlines(), lists.loadLists()]);
  const cfg = await getConfig();
  if (listFilter !== "all" && !allLists.some(l => l.id === listFilter)) listFilter = "all";
  const inList = listFilter === "all" ? items : items.filter(d => lists.listOf(d, allLists) === listFilter);
  // course buttons only inside School
  const courses = listFilter === "school" ? [...new Set(inList.filter(d => !d.done && d.course).map(d => d.course))].sort() : [];
  if (filter !== "all" && !courses.includes(filter)) filter = "all";
  const shown = filter === "all" ? inList : inList.filter(d => d.course === filter);
  // weekly ones: the list keeps the next of each series; the rest wait in the "Every week" card
  const series = findSeries(shown.filter(d => !isExam(d)));
  const fold = showRepeats ? new Set() : foldIds(series);
  const g = groups(shown.filter(d => !fold.has(d.id)));
  const openIn = id => items.filter(d => !d.done && lists.listOf(d, allLists) === id).length;

  const openAll = items.filter(d => !d.done), lateAll = openAll.filter(d => d.due && d.due < Date.now()).length;
  $("#dl-status").hidden = false;
  $("#dl-status").textContent = openAll.length ? `${openAll.length} open${lateAll ? ` · ${lateAll} late` : ""}` : "All caught up";
  $("#dl-filters").innerHTML = [`<button data-l="all" aria-pressed="${listFilter === "all"}">All${openAll.length ? `<span class="dl-fn">${openAll.length}</span>` : ""}</button>`,
    ...allLists.map(l => { const n = openIn(l.id); return `<button data-l="${esc(l.id)}" aria-pressed="${listFilter === l.id}"><i style="background:${esc(l.color)}"></i>${esc(l.name)}<span class="dl-fn">${n}</span></button>`; }),
    `<button class="dl-fedit" data-act="lists" aria-label="Edit lists" title="Edit lists">${svg("pencil")}</button>`].join("");
  $("#dl-courses").innerHTML = courses.length > 1 ? [`<button data-f="all" aria-pressed="${filter === "all"}">All classes</button>`,
    ...courses.map(c => `<button data-f="${esc(c)}" aria-pressed="${filter === c}"><i style="background:${courseColor(c)}"></i>${esc(c)}</button>`)].join("") : "";
  $("#dl-courses").hidden = courses.length < 2;

  $("#dl-connect").innerHTML = cfg.url ? "" : connectHtml();
  wireConnect();

  const SECS = [["late", "Overdue"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "This week"], ["later", "Later"], ["nodate", "No date"]];
  const stale = g.late.filter(d => d.due < Date.now() - 7 * 864e5).length;
  let html = SECS.filter(([k]) => g[k].length).map(([k, label]) =>
    `<section class="dl-sec ${k === "late" ? "late" : ""}"><h3>${label}<span class="n">${g[k].length}</span></h3><div class="dl-list">${g[k].map(rowHtml).join("")}</div>
      ${k === "late" && stale ? `<button class="dl-more" data-act="clear-old">Mark the ${stale} that are over a week late as done</button>` : ""}</section>`).join("");
  if (!html) {
    const ln = listFilter !== "all" ? lists.byId(allLists, listFilter) : null;
    html = ln && listFilter !== "school" ? `<div class="dl-empty"><b>Nothing in ${esc(ln.name)}</b>Add one above, like “${esc(ln.name.toLowerCase())} ${ln.id === "money" ? "pay rent" : ln.id === "frat" ? "chapter meeting" : "call mom"} sun 7pm”.</div>`
      : `<div class="dl-empty"><b>${shown.length ? "All caught up" : "Nothing here yet"}</b>${shown.length ? "No open deadlines. Nice." : "Type one above, like “cs proj 3 fri 11:59”, or connect Brightspace."}</div>`;
  }
  if (series.length) html += seriesHtml(series, fold.size);
  if (g.done.length) {
    const doneList = showAllDone ? g.done : g.done.slice(0, 5);
    html += `<button class="dl-donebtn" id="dl-donebtn" aria-expanded="${showDone}">${svg("check")}Done · ${g.done.length}${svg("chevronDown", showDone ? "up" : "")}</button>`;
    if (showDone) html += `<section class="dl-sec"><div class="dl-list">${doneList.map(rowHtml).join("")}</div>
      ${g.done.length > 5 ? `<button class="dl-more" id="dl-more-done">${showAllDone ? "Show fewer" : `Show all ${g.done.length}`}</button>` : ""}</section>`;
  }
  $("#dl-sections").innerHTML = html;
  const more = $("#dl-more-done"); if (more) more.onclick = () => { showAllDone = !showAllDone; render(); };
  const db = $("#dl-donebtn"); if (db) db.onclick = () => { showDone = !showDone; render(); };
  paintSide(cfg);
  if (panel) panel.update(items.find(x => x.id === panel.id) || null);

  const tucked = !cfg.url && cardTucked();
  if (tucked) $("#dl-connect").innerHTML = "";
  bsState = { url: !!cfg.url, tucked };
}
let bsState = { url: false, tucked: false };

/* ---------- every week: one row per repeating deadline (series.js) ---------- */
const SHORT = t => new Date(t).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
const STATE_TXT = { ok: "on time", late: "done late", skip: "skipped", missed: "missed", open: "coming up" };
function seriesHtml(series, folded) {
  const now = Date.now(), run = streak(series, now);
  const row = s => {
    const past = s.items.filter(d => d.due < now || d.done), future = s.items.filter(d => !d.done && d.due >= now);
    const cells = [...past.slice(-12), ...future.slice(0, 3)];
    return `<div class="dl-srow">
      <div class="dl-sname"><b>${esc(s.name)}</b><span class="dl-meta">${s.course ? `<span class="dl-tag"><i style="background:${courseColor(s.course)}"></i>${esc(s.course)}</span>` : ""}<span>${esc(s.cadence)}</span></span>
        <span class="dl-ssub">${s.total ? `${s.onTime} of ${s.total} on time` : "None due yet"}${s.left ? ` · ${s.left} to go` : ""}</span></div>
      <div class="dl-strip" role="list">${cells.map(d => { const st = d === s.next ? "next" : stateOf(d, now);
        return `<button class="dl-cell ${st}" role="listitem" data-item="${esc(d.id)}" title="${esc(d.title)} · ${esc(SHORT(d.due))} · ${STATE_TXT[st === "next" ? "open" : st]}" aria-label="${esc(d.title)}, ${esc(SHORT(d.due))}, ${STATE_TXT[st === "next" ? "open" : st]}"></button>`; }).join("")}</div>
      <div class="dl-snext">${s.next ? `<em>Next</em><b>${esc(SHORT(s.next.due))}</b><button class="ak-ghost dl-sm" data-act="ser-skip" data-id="${esc(s.next.id)}" title="Let this one go: no reminders, and it counts as skipped">Skip</button>` : `<em>Done</em><b>All of them</b>`}</div>
    </div>`;
  };
  return `<section class="dl-sec dl-ser"><h3>Every week<span class="n">${series.length}</span>${run >= 3 ? `<span class="dl-run">${run} on time in a row</span>` : ""}</h3>
    <div class="dl-list">${series.map(row).join("")}</div>
    ${folded || showRepeats ? `<button class="dl-more" data-act="ser-all">${showRepeats ? "Show only the next of each in the list" : `${folded} more coming up ${folded === 1 ? "is" : "are"} tucked in here. Show ${folded === 1 ? "it" : "them"} in the list`}</button>` : ""}</section>`;
}

/* ---------- side column: next up, this week, costs money, Brightspace ---------- */
const agoText = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
function bigLeft(ms) {
  const m = Math.max(0, ms) / 60000, h = m / 60, d = h / 24;
  return d >= 2 ? `${Math.floor(d)}d` : h >= 1 ? `${Math.floor(h)}h` : `${Math.max(1, Math.floor(m))}m`;
}
function paintSide(cfg) {
  const now = Date.now(), open = items.filter(d => !d.done);
  const next = open.filter(d => d.due && d.due >= now).sort((a, b) => a.due - b.due)[0];
  const parts = [];
  if (next) {
    const start = next.created && next.created < next.due ? next.created : next.due - 7 * 864e5;
    const ring = Math.max(0, Math.min(1, (now - start) / (next.due - start)));
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const when = next.due < +t0 + 864e5 ? `${new Date(next.due).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} tonight` : dueLabel(next.due);
    parts.push(`<section class="ak-card dl-next" aria-label="Next up"><span class="ak-label">Next up</span>
      <span class="dl-next-top"><span class="dl-next-ic">${appIcon("deadlines", { ring })}</span><span class="dl-next-v"><b>${bigLeft(next.due - now)}</b><span>left · ${esc(when)}</span></span></span>
      <button class="dl-next-t" data-item="${esc(next.id)}"><b>${esc(next.title)}</b><span>${esc([next.course, next.cents ? moneyText(next.cents) : ""].filter(Boolean).join(" · ") || "Open it to see details")}</span></button>
      <span class="dl-next-acts" id="dl-next-acts" data-id="${esc(next.id)}">${isCS(next) ? `<button class="ak-ghost dl-sm" data-go="code/deadline:${encodeURIComponent(next.id)}">${svg("code")}Open in Code</button>` : ""}</span></section>`);
  }
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const days = [...Array(7)].map((_, i) => { const a = +t0 + i * 864e5; return { a, n: open.filter(d => d.due && d.due >= a && d.due < a + 864e5).length, l: new Date(a).toLocaleDateString([], { weekday: "narrow" }) }; });
  const total = days.reduce((s, d) => s + d.n, 0), max = Math.max(1, ...days.map(d => d.n));
  parts.push(`<section class="ak-card dl-week" aria-label="This week">${label("This week", `${total} due`)}
    <span class="dl-bars">${days.map((d, i) => `<span class="${i === 0 && d.n ? "now" : ""}" title="${d.n} due"><i style="height:${d.n ? 14 + Math.round(d.n / max * 52) : 6}px" class="${d.n ? "" : "none"}"></i><em>${esc(d.l)}</em></span>`).join("")}</span></section>`);
  const money = open.filter(d => d.cents > 0).sort((a, b) => (a.due || 9e15) - (b.due || 9e15)).slice(0, 5);
  if (money.length) parts.push(`<section class="ak-card dl-money" aria-label="Costs money">${label("Costs money", "held back in Wallet")}
    ${money.map(d => `<button class="dl-mrow" data-item="${esc(d.id)}"><span>${esc(d.title)} ${d.due ? `<em>· ${esc(new Date(d.due).toLocaleDateString([], { weekday: "short" }))}</em>` : ""}</span><b>${esc(moneyText(d.cents))}</b></button>`).join("")}</section>`);
  if (cfg.url) parts.push(`<section class="dl-bspill" aria-label="Brightspace">${svg("graduationCap")}<span><b>Brightspace</b> · ${cfg.lastSync ? `synced ${agoText(cfg.lastSync)}` : "not synced yet"}</span>
    <button class="ak-circle dl-sm" id="dl-sync" aria-label="Sync Brightspace" title="Sync Brightspace">${svg("refreshCw")}</button></section>`);
  else if (bsState.tucked) parts.push(`<section class="dl-bspill" aria-label="Brightspace">${svg("graduationCap")}<span><b>Brightspace</b> · not connected</span>
    <button class="ak-ghost dl-sm" id="dl-bs">Connect</button></section>`);
  const side = $("#dl-side");
  side.innerHTML = parts.join("");
  const sync = $("#dl-sync"); if (sync) sync.onclick = () => runSync(true);
  const bs = $("#dl-bs"); if (bs) bs.onclick = () => { tuckCard(false); render(); };
  if (next) {
    const acts = $("#dl-next-acts");
    import("../index.js").then(async m => {
      if (!m.default.some(a => a.id === "milestones" && !a.hidden)) return;
      const plan = await (await import("../milestones/milestones.js")).planFor(next.id);
      if (!acts.isConnected || acts.dataset.id !== next.id || acts.querySelector("[data-plan]")) return;
      acts.insertAdjacentHTML("beforeend", `<button class="ak-ghost dl-sm" data-plan data-go="${plan ? `milestones/${encodeURIComponent(plan.id)}` : `milestones/new?deadline=${encodeURIComponent(next.id)}`}">${svg("listChecks")}${plan ? "Open its plan" : "Break it into steps"}</button>`);
    }).catch(() => {});
  }
}

function cardTucked() { try { return localStorage.getItem("dl-connect-tucked") === "1"; } catch (e) { return false; } }
function tuckCard(on) { try { localStorage.setItem("dl-connect-tucked", on ? "1" : "0"); } catch (e) { /* ignore */ } }

function connectHtml() {
  return `<div class="dl-connect">
    <span class="tile-ic" style="${tile("blue")}">${svg("graduationCap")}</span>
    <div class="grow">
      <div class="t">Pull in Brightspace automatically</div>
      <div class="s">Brightspace gives every student a private calendar link with all their due dates. Paste it here once and GooseOS keeps your list updated.</div>
      <ol>
        <li>In Brightspace, open <b>Calendar</b>.</li>
        <li>Click <b>Subscribe</b> (top right of the calendar).</li>
        <li>Pick <b>All Courses</b>, then copy the link it shows.</li>
      </ol>
      <input id="dl-bs-url" type="url" inputmode="url" placeholder="https://…brightspace.com/d2l/le/calendar/feed/…" aria-label="Brightspace calendar link">
      <span class="err" id="dl-bs-err"></span>
      <div class="row-actions"><button class="pill-btn" id="dl-bs-save">Connect</button><button class="pill-btn secondary" id="dl-bs-later">Not now</button></div>
    </div></div>`;
}
function wireConnect() {
  const btn = $("#dl-bs-save"); if (!btn) return;
  $("#dl-bs-later").onclick = () => { tuckCard(true); render(); ctx0.toast("Connect Brightspace any time from the ⋯ menu or the Brightspace card."); };
  btn.onclick = async () => {
    const url = $("#dl-bs-url").value.trim(), err = $("#dl-bs-err");
    err.textContent = "";
    let u; try { u = new URL(url); } catch (e) { err.textContent = "That doesn't look like a link. Copy the whole thing from Brightspace."; return; }
    if (!/(^|\.)(brightspace\.com|desire2learn\.com)$/i.test(u.hostname) || !/\/calendar\/feed\//i.test(u.pathname)) { err.textContent = "That's not a Brightspace calendar link. In Brightspace: Calendar → Subscribe → copy the link."; return; }
    btn.disabled = true; btn.textContent = "Connecting…";
    await store.put(CFG, "brightspace", { url, lastSync: 0 });
    try { const r = await syncBrightspace(); ctx0.toast(`Brightspace connected. ${r.added} deadline${r.added === 1 ? "" : "s"} added.`); }
    catch (e) { await store.remove(CFG, "brightspace"); err.textContent = e.message; btn.disabled = false; btn.textContent = "Connect"; return; }
    render();
  };
}

async function runSync(manual) {
  const btn = $("#dl-sync");
  btn?.classList.add("spin");
  try {
    const r = await syncBrightspace();
    if (manual) ctx0.toast(r.added || r.updated || r.removed ? `Brightspace: ${r.added} new, ${r.updated} changed, ${r.removed} removed.` : "Brightspace is up to date.");
  } catch (e) {
    if (manual || e.message !== "not-connected") ctx0.toast(navigator.onLine ? e.message : "You're offline. Brightspace will sync when you're back online.");
  } finally { btn?.classList.remove("spin"); await tidy(); render(); }
}

/** Clean copies and "Available" entries, and say so (with Undo) when something changed. */
async function tidy() {
  try {
    const r = await cleanDuplicates(); if (!r) return;
    const bits = [r.merged ? `merged ${r.merged} duplicate${r.merged === 1 ? "" : "s"}` : "", r.removed ? `hid ${r.removed} “Available” entr${r.removed === 1 ? "y" : "ies"}` : ""].filter(Boolean);
    ctx0.toast(`Tidied up: ${bits.join(", ")}.`, { label: "Undo", run: async () => { await r.undo(); document.querySelector(".toast").hidden = true; render(); } });
  } catch (e) { console.error(e); }
}

/* ---------- edit sheet ---------- */
function openEdit(d) {
  const back = document.createElement("div"); back.className = "dl-back";
  const isNew = !d;
  d = d || { title: "", course: "", list: listFilter !== "all" ? listFilter : "", due: null, source: "manual", done: false };
  const curList = isNew && !d.list ? "school" : lists.listOf(d, allLists);
  back.innerHTML = `<form class="dl-sheet" role="dialog" aria-modal="true" aria-label="${isNew ? "New deadline" : "Edit deadline"}">
    <h2>${isNew ? "New deadline" : "Edit deadline"}</h2>
    <label>What<input class="field" name="title" required value="${esc(d.title)}" placeholder="Project 3"></label>
    <div class="two">
      <label>List<select class="field" name="list">${allLists.map(l => `<option value="${esc(l.id)}" ${curList === l.id ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label>
      <label>Course<input class="field" name="course" value="${esc(d.course)}" placeholder="${curList === "school" ? "CS 18000" : "None"}" list="dl-course-opts"></label>
    </div>
    <label>From<select class="field" name="source">${Object.entries(SOURCES).map(([k, v]) => `<option value="${k}" ${d.source === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></label>
    <div class="dl-dueamt">
      <label>Due<input class="field" type="datetime-local" name="due" value="${d.due ? toLocalInput(d.due) : ""}"></label>
      <label>Amount<input class="field" name="cents" inputmode="decimal" value="${d.cents > 0 ? (d.cents / 100).toFixed(d.cents % 100 ? 2 : 0) : ""}" placeholder="$ none" aria-label="Amount, if it costs money"></label>
    </div>
    <div class="dl-more">
      ${d.url ? `<a class="ak-ghost" href="${esc(d.url)}" target="_blank" rel="noopener">${svg("externalLink")}<span>Open in Brightspace</span></a>` : ""}
      ${!isNew && isCS(d) ? `<button type="button" class="ak-ghost" data-act="code">${svg("code")}<span>Open in Code</span></button>` : ""}
      ${isNew ? "" : `<button type="button" class="ak-ghost" data-act="breakdown" hidden>${svg("listChecks")}<span>Break it into steps</span></button>`}
    </div>
    <div class="acts">
      ${isNew ? "<span></span>" : `<button type="button" class="pill-btn danger" data-act="del">Delete</button>`}
      <span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span>
    </div>
    <datalist id="dl-course-opts">${[...new Set(items.map(i => i.course).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join("")}</datalist>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form");
  const close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.querySelector('[data-act="cancel"]').onclick = close;
  const del = f.querySelector('[data-act="del"]');
  if (del) del.onclick = async () => {
    close();
    const raw = await store.get(APP, d.id);
    await forget(d); await store.remove(APP, d.id); render();
    ctx0.toast(`Deleted “${d.title}”`, raw && { label: "Undo", run: async () => {
      if (d.source === "brightspace") await store.remove(GONE, d.id);
      await store.put(APP, d.id, raw); render();
    } });
  };
  const code = f.querySelector('[data-act="code"]');
  if (code) {
    store.list("code").then(ps => { if (ps.some(p => p.data && p.data.deadline === d.id)) code.lastChild.textContent = "Keep working in Code"; }).catch(() => {});
    code.onclick = () => { close(); location.hash = `code/deadline:${encodeURIComponent(d.id)}`; };
  }
  // "Break it down" appears once the Milestones app exists
  const bd = f.querySelector('[data-act="breakdown"]');
  if (bd) import("../index.js").then(async m => {
    if (!m.default.some(a => a.id === "milestones" && !a.hidden)) return;
    const plan = await (await import("../milestones/milestones.js")).planFor(d.id);
    if (plan) bd.lastChild.textContent = "Open its plan";
    bd.hidden = false;
    bd.onclick = () => { close(); location.hash = plan ? `milestones/${encodeURIComponent(plan.id)}` : `milestones/new?deadline=${encodeURIComponent(d.id)}`; };
  }).catch(() => {});
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f);
    const next = { ...d, title: fd.get("title").trim(), course: fd.get("course").trim(), list: fd.get("list"), source: fd.get("source"), due: fd.get("due") ? new Date(fd.get("due")).getTime() : null };
    if (!next.title) return;
    const cents = toCents(fd.get("cents"));
    if (cents) next.cents = cents; else delete next.cents;
    const { id, ...data } = next;
    if (!isNew && d.source === "brightspace") data.edited = true;
    await store.put(APP, isNew ? "d-" + uid() : d.id, isNew ? { ...data, created: Date.now() } : data);
    close(); render();
  };
  setTimeout(() => f.querySelector('[name="title"]').focus(), 50);
}

function saveFilter() { try { localStorage.setItem("dl-list", listFilter); } catch (e) { /* ignore */ } }

/* ---------- lists sheet: rename, recolor, add, remove ---------- */
function openLists() {
  const back = document.createElement("div"); back.className = "dl-back";
  const swatches = (name, cur) => `<span class="dl-sw">${lists.COLORS.map(c => `<label><input type="radio" name="${name}" value="${c}" ${c === cur ? "checked" : ""}><i style="background:${c}"></i></label>`).join("")}</span>`;
  const row = l => `<div class="dl-lrow" data-lid="${esc(l.id)}">
      <input class="field" data-k="name" value="${esc(l.name)}" aria-label="List name" required>
      ${swatches("c-" + l.id, l.color)}
      ${l.starter ? `<span class="dl-lx"></span>` : `<button type="button" class="icon-btn dl-lx" data-act="rm" aria-label="Remove ${esc(l.name)}">${svg("x")}</button>`}
    </div>`;
  back.innerHTML = `<form class="dl-sheet" role="dialog" aria-modal="true" aria-label="Lists">
    <h2>Lists</h2>
    <span class="dl-note">Quick add puts things in a list when you start with its name (“frat dues fri”) or tag it anywhere (“call mom sun #personal”).</span>
    <div class="dl-lrows">${allLists.map(row).join("")}</div>
    <div class="dl-lnew"><input class="field" id="dl-lnew" placeholder="New list, like Work or Gym" aria-label="New list name"><button type="button" class="pill-btn secondary" data-act="add">Add</button></div>
    <div class="acts"><span></span><span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span></div>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.querySelector('[data-act="cancel"]').onclick = close;
  const removed = new Set();
  f.addEventListener("click", e => {
    const rm = e.target.closest('[data-act="rm"]');
    if (rm) { const r = rm.closest("[data-lid]"); removed.add(r.dataset.lid); r.remove(); }
  });
  f.querySelector('[data-act="add"]').onclick = async () => {
    const inp = f.querySelector("#dl-lnew"), name = inp.value.trim();
    if (!name) return inp.focus();
    if (lists.matchList(name, allLists)) { ctx0.toast(`There's already a list called ${name}.`); return; }
    await lists.addList(name);
    close(); await render(); openLists();
  };
  f.querySelector("#dl-lnew").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); f.querySelector('[data-act="add"]').click(); } });
  f.onsubmit = async e => {
    e.preventDefault();
    for (const id of removed) await lists.removeList(id);
    for (const r of f.querySelectorAll("[data-lid]")) {
      const l = allLists.find(x => x.id === r.dataset.lid); if (!l) continue;
      const name = r.querySelector('[data-k="name"]').value.trim() || l.name;
      const color = (r.querySelector("input[type=radio]:checked") || {}).value || l.color;
      if (name !== l.name || color !== l.color) await lists.saveList(l.id, { name, color, order: l.order });
    }
    close(); render();
    if (removed.size) ctx0.toast(`Removed. Anything in ${removed.size === 1 ? "that list" : "those lists"} is now in Personal.`);
  };
}

/** Check it off, or back to not done. Done gets a toast with Undo. */
async function toggleDone(d) {
  const { id, ...data } = d;
  const { doneAt, skipped, ...rest } = data;
  await store.put(APP, id, d.done ? rest : { ...rest, done: true, doneAt: Date.now() });
  if (!d.done) {
    lastUndo = d;
    const r = await afterDone(d);
    const extra = r.paid ? ` · ${moneyText(d.cents)} logged in Wallet` : r.grade ? " · waiting on a score in Grades" : "";
    ctx0.toast(`Done: ${d.title}${extra}`, { label: "Undo", run: async () => { const { id: i2, ...dd } = lastUndo; await store.put(APP, i2, { ...dd, done: false }); await afterUndone(i2); document.querySelector(".toast").hidden = true; render(); } });
  } else await afterUndone(id);
  render();
}

/** Open the deadline panel for d (or move it to d). */
function showPanel(d) {
  if (panel) panel.close();
  panel = openPanel(root, d, {
    slot: $("#dl-body"), listId: lists.listOf(d, allLists), toast: (m) => ctx0.toast(m),
    onDone: async x => { const saved = await store.get(APP, x.id); if (saved) await toggleDone({ id: x.id, ...saved }); },
    onEdit: x => openEdit(items.find(i => i.id === x.id) || x),
    onClose: () => { panel = null; root.querySelectorAll(".dl-row.sel").forEach(r => r.classList.remove("sel")); },
  });
  root.querySelectorAll(".dl-row").forEach(r => r.classList.toggle("sel", r.dataset.id === d.id));
}

/* ---------- markup ---------- */
const MARKUP = () => `
  ${appBar({ id: "deadlines", name: "Deadlines", statusId: "dl-status", moreId: "dl-more", more: "More" })}
  <div class="dl-scroll"><div class="dl-body" id="dl-body">
    <div class="dl-maincol">
      <form class="dl-add" id="dl-add" autocomplete="off">
        <div class="dl-add-row">${svg("plus")}<input id="dl-add-in" placeholder="“cs proj 3 fri 11:59” or “frat dues $120 fri”" aria-label="Add a deadline or reminder"><button class="pill-btn" type="submit">Add</button></div>
        <div class="dl-preview" id="dl-add-prev"></div>
      </form>
      <div id="dl-connect"></div>
      <div class="dl-filters" id="dl-filters" role="group" aria-label="List"></div>
      <div class="dl-filters dl-courses" id="dl-courses" role="group" aria-label="Class" hidden></div>
      <div id="dl-sections"></div>
    </div>
    <aside class="dl-side" id="dl-side" aria-label="Overview"></aside>
  </div></div>`;

/** Shared live preview for quick-capture inputs. */
export async function previewHtml(text) {
  if (!text.trim()) return "";
  const ls = await lists.loadLists(), amt = takeAmount(text);
  const p = parseCapture(amt.text, new Date(), await knownCourses(), ls);
  const src = p.source ? SOURCES[p.source] : null;
  const l = lists.byId(ls, p.list || (p.course ? "school" : "personal"));
  return [
    l && (p.list || !p.course) ? `<span class="chip course" style="background:${esc(l.color)}">${esc(l.name)}</span>` : "",
    p.course ? `<span class="chip course" style="background:${courseColor(p.course)}">${esc(p.course)}</span>` : "",
    `<span class="chip">${esc(p.title || "…")}</span>`,
    `<span class="chip">${svg("clock")}${p.due ? esc(dueLabel(p.due)) : "No date"}</span>`,
    amt.cents ? `<span class="chip">${svg("wallet")}${esc(moneyText(amt.cents))}</span>` : "",
    src ? `<span class="chip">${svg(src.icon)}${src.label}</span>` : "",
  ].join("");
}

/* ---------- app interface ---------- */
let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./deadlines.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  if (panel) panel.close();
  ctx0 = ctx; root = el; panel = null; loadCss();
  el.classList.remove("dl-panel-open");
  kit(el); el.classList.add("dl");
  el.innerHTML = MARKUP();
  const input = $("#dl-add-in");
  input.addEventListener("input", async () => { $("#dl-add-prev").innerHTML = await previewHtml(input.value); });
  $("#dl-add").onsubmit = async e => {
    e.preventDefault();
    const item = await addFromText(input.value);
    if (!item) return;
    input.value = ""; $("#dl-add-prev").innerHTML = "";
    ctx0.toast(`Added “${item.title}”${item.due ? ` · ${dueLabel(item.due)}` : ""}`);
    render();
  };
  const bsOff = async () => {
    const r = await removeBrightspace(); tuckCard(true);
    ctx0.toast(`Brightspace removed: ${r.count} deadline${r.count === 1 ? "" : "s"} deleted.`, { label: "Undo", run: async () => { await r.undo(); tuckCard(false); document.querySelector(".toast").hidden = true; render(); } });
    render();
  };
  $("#dl-more").onclick = e => popMenu(e.currentTarget, [
    { label: "New deadline with details", icon: "plus", run: () => openEdit(null) },
    { label: "Edit lists", icon: "pencil", run: () => openLists() },
    bsState.url && { label: "Sync Brightspace now", icon: "refreshCw", run: () => runSync(true) },
    !bsState.url && bsState.tucked && { label: "Connect Brightspace", icon: "graduationCap", run: () => { tuckCard(false); render(); } },
    bsState.url && { label: "Remove Brightspace and its deadlines", icon: "trash2", danger: true, run: bsOff },
  ]);
  $("#dl-side").addEventListener("click", e => {
    const go = e.target.closest("[data-go]"); if (go) { location.hash = go.dataset.go; return; }
    const o = e.target.closest("[data-item]"); if (o) { const d = items.find(x => x.id === o.dataset.item); if (d) showPanel(d); }
  });
  $("#dl-filters").addEventListener("click", e => {
    if (e.target.closest('[data-act="lists"]')) return openLists();
    const b = e.target.closest("[data-l]"); if (b) { listFilter = b.dataset.l; filter = "all"; saveFilter(); render(); }
  });
  $("#dl-courses").addEventListener("click", e => { const b = e.target.closest("[data-f]"); if (b) { filter = b.dataset.f; render(); } });
  try { listFilter = localStorage.getItem("dl-list") || "all"; } catch (e) { /* ignore */ }
  $("#dl-sections").addEventListener("click", async e => {
    if (e.target.closest('[data-act="clear-old"]')) {
      const cut = Date.now() - 7 * 864e5, old = items.filter(d => !d.done && d.due && d.due < cut && (filter === "all" || d.course === filter) && (listFilter === "all" || lists.listOf(d, allLists) === listFilter));
      for (const { id, ...data } of old) await store.put(APP, id, { ...data, done: true });
      ctx0.toast(`Marked ${old.length} as done.`, { label: "Undo", run: async () => { for (const { id, ...data } of old) await store.put(APP, id, { ...data, done: false }); document.querySelector(".toast").hidden = true; render(); } });
      render(); return;
    }
    const ser = e.target.closest("[data-act^=\"ser-\"]");
    if (ser && ser.dataset.act === "ser-all") { showRepeats = !showRepeats; render(); return; }
    if (ser && ser.dataset.act === "ser-skip") {
      const d = items.find(x => x.id === ser.dataset.id); if (!d) return;
      const { id, ...data } = d;
      await store.put(APP, id, { ...data, done: true, skipped: true, doneAt: Date.now() });
      ctx0.toast(`Skipped ${d.title}`, { label: "Undo", run: async () => { await store.put(APP, id, data); document.querySelector(".toast").hidden = true; render(); } });
      render(); return;
    }
    const cell = e.target.closest(".dl-cell[data-item]");
    if (cell) { const d = items.find(x => x.id === cell.dataset.item); if (d) showPanel(d); return; }
    const row = e.target.closest(".dl-row"); if (!row) return;
    const d = items.find(x => x.id === row.dataset.id); if (!d) return;
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "toggle") await toggleDone(d);
    else if (act === "edit") { if (panel && panel.id === d.id) panel.close(); else showPanel(d); }
  });
  store.onChange(ch => { if ((ch.app === APP || ch.app === CFG || ch.app === "lists") && ctx0.isActive()) render(); });
  await render();
}

/** show("d-abc") opens that deadline (links like #deadlines/d-abc from Today and Reminders). */
async function show(arg) {
  await tidy();
  await render();
  const want = typeof arg === "string" && arg ? decodeURIComponent(arg) : "";
  if (want) { const d = items.find(x => x.id === want); if (d) showPanel(d); }
  const cfg = await getConfig();
  if (cfg.url && Date.now() - (cfg.lastSync || 0) > SYNC_EVERY) runSync(false);
}

/** Red bubble on the icon: overdue + due in the next 24 hours. */
async function badge() {
  const now = Date.now();
  const n = (await loadDeadlines()).filter(d => !d.done && d.due && d.due < now + 24 * 3600e3).length;
  return n || "";
}

/** Home-screen widget: the next few deadlines. */
async function widget(el) {
  loadCss();
  const now = Date.now();
  const open = (await loadDeadlines()).filter(d => !d.done && d.due).sort((a, b) => a.due - b.due);
  const next = open.filter(d => d.due > now - 3 * 864e5).slice(0, 3);
  const weekCount = open.filter(d => d.due < now + 7 * 864e5).length;
  el.innerHTML = `<div class="w-k">${svg("calendarClock")}Deadlines${weekCount ? ` · ${weekCount} this week` : ""}</div>
    ${next.length ? `<div class="w-dl-list">${next.map(d => { const l = timeLeft(d.due); return `<div class="w-dl ${l.cls || "later"}"><b>${esc(d.title)}</b><span>${d.course ? esc(d.course) + " · " : ""}${esc(dueLabel(d.due))}</span></div>`; }).join("")}</div>`
      : `<div class="w-dl-empty">Nothing due. Tap to add one.</div>`}`;
  // try a quiet Brightspace refresh now and then
  getConfig().then(cfg => { if (cfg.url && navigator.onLine && Date.now() - (cfg.lastSync || 0) > SYNC_EVERY) syncBrightspace().catch(() => {}); });
}

export default { id: APP, name: "Deadlines", icon: "calendarClock", tint: "red", dock: true, wideWidget: true, mount, show, badge, widget, agenda, complete };
