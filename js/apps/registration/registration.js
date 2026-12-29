// Registration: every class you still need and the semester you'd take it in, as far ahead as you like.
// You pick everything; it never plans or blocks a class for you. Pages: Plan (all your semesters), Classes
// (search and add), Week (class times in one semester), Credits, and a page for each class.
// Your degree requirements live in one list (Claude reads your degree audit into it, or you paste a list by hand).
// Reminders ping you when registration opens and before the last day to drop.
//
// The block Claude sends back for a degree audit (see auditPrompt):
//   GOOSEOS DEGREE
//   degree: Computer Science, BS
//   total: 120
//   group: CS core
//   CS 18000 | Problem Solving and O-O Programming | 4 | done
//   CS 25100 | Data Structures | 3 | todo | CS 18200, CS 24000
//   - | Track requirement 1 | 3 | todo | | CS 35200 Compilers; CS 35400 Operating Systems
//     (a slot: a requirement you pick a class for. Until you pick, its name is used as its code.)
//   prerequisites with "or": "CS 18200, MA 16100 or MA 16500" (any one of the "or" classes is enough)
//
// Saved items (app "registration"):
//   "r-…": a requirement { code: "CS 25100", name, credits, group: "CS core", prereqs: ["CS 18200", "MA 16100 or MA 16500"],
//          done, taking, order, term, slot, options }
//          slot = the requirement this fills ("Track requirement 1"), options = [{ code, name }] that can fill it;
//          picking one sets code/name to it (code === slot means nothing picked yet)
//          taking = in progress this semester, per the audit (a class in Schedule counts too)
//          order = its place in the list (pasted lists keep their order; groups show in first-seen order)
//          two requirements with the same name get a number: "Humanities elective", "Humanities elective 2"
//          term = the semester you plan to take it ("Spring 2028"), or "" / missing
//          meetings: [{ id, days: "MWF", start: "09:30", end: "10:20" }] = its class times in that semester
//          sections: [{ id, name: "001", meetings }] (every way to take it, from Claude), section: the one picked
//   "x-…": a class that isn't a requirement { code, name, credits, term, meetings, sections, section } (id "x-CS25100")
//   "s-…": a semester you added to the plan by hand { name: "Fall 2029" }
//   "d-term": { term: "Fall 2027" } the semester you register for next
//   "d-open": { at (ms) | null, done } registration opens · "d-drop": { at (11:59 PM that day) | null, done } last day to drop
//   Every class and date is its own item, so edits on two devices don't overwrite each other.
//   "plan": how versions before 10.7 saved next semester, all in one item { term, regOpens, regDone, dropBy, dropDone, added,
//          courses: [{ id, code, name, credits, meetings, sections, section }] }. settle() moves it into the items above.
//          moved = the values already moved, so a change made later by an old version can be told apart.
//   days use M T W R F S U (R = Thursday, U = Sunday), like Schedule.
// A class in Schedule that isn't checked off counts as "taking now": it meets prerequisites for next term.
import * as store from "../../store.js";
import { svg } from "../../icons.js";
import { kit, appBar, label, ask, popMenu, openOutside } from "../kit.js";
import { loadCourses, fmtTime } from "../schedule/schedule.js";

const APP = "registration", PLAN = "plan", D = 864e5;
const WEEK = "MTWRFSU";
const DAY_BTN = { M: "M", T: "Tu", W: "W", R: "Th", F: "F", S: "Sa", U: "Su" };
const DAY_SHORT = { M: "Mon", T: "Tue", W: "Wed", R: "Thu", F: "Fri", S: "Sat", U: "Sun" };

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
const CODE = /\b([A-Z]{2,5})\s?-?\s?([A-Z]?\d{3,5}[A-Z]?)\b/g;   // "CS 25100", "MUS Z2010", "MATH-165"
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
 * Prerequisites: "CS 18200, MA 16100 or MA 16500" -> ["CS 18200", "MA 16100 or MA 16500"].
 * Each entry must be met; an entry with "or" is met by any one of its classes. `self` (the class itself) is left out.
 */
export function prereqsIn(s, self = "") {
  const out = [];
  for (const part of String(s || "").toUpperCase().split(/[,;]|\bAND\b/)) {
    const codes = [...new Set(codesIn(part))].filter(c => norm(c) !== norm(self));
    if (!codes.length) continue;
    if (/\bOR\b|\//.test(part)) out.push(codes.join(" or "));
    else out.push(...codes);
  }
  return [...new Set(out)];
}
/** "MA 16100 or MA 16500" -> ["MA 16100", "MA 16500"] */
const choices = p => String(p).split(/\s+or\s+/i);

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
      .replace(/\b([A-Za-z]{2,5})\s?-?\s?([A-Za-z]?\d{3,5}[A-Za-z]?)\b/, "")
      .replace(/\((\d+(?:\.\d)?)[^)]*\)/g, "").replace(/\b\d(?:\.\d)?\s*(?:cr\.?|credits?|credit hours?|hrs?)\b/ig, "")
      .replace(/\b(done|taken|completed)\b/ig, "")
      .replace(/^[\s:\-–—,.]+|[\s:\-–—,.(]+$/g, "").replace(/\s{2,}/g, " ");
    const prereqs = prereqsIn(tail.replace(/^\s*(pre-?req(uisite)?s?|requires?|after)\b\s*:?/i, ""), code);
    out.push({ code, name, credits: cr ? +cr[1] : 3, group, prereqs: [...new Set(prereqs)], done });
  }
  return out;
}

/* ---------- degree audit, read by Claude ---------- */
/** The prompt you paste your audit under. Claude answers with the GOOSEOS DEGREE block (top of file). */
export function auditPrompt() {
  return [
    "Below is my degree audit (pasted text or screenshots). Turn it into the full list of what my degree requires, then answer with only this block, in a code block, and nothing else:",
    "",
    "GOOSEOS DEGREE",
    "degree: <major and degree>",
    "total: <credits needed to graduate>",
    "group: <requirement group, like Major core or Gen ed>",
    "<course code> | <course name> | <credits> | <done, taking or todo> | <prerequisites, or leave empty>",
    "- | <requirement name> | <credits> | todo | | <class that fills it>; <class that fills it>; ...",
    "group: <next group>",
    "<course code> | <course name> | <credits> | <done, taking or todo> |",
    "",
    "Rules:",
    "- One line per class. Write each course code exactly as the audit does, like CS 25100 or MUS Z201.",
    "- done = finished with credit, including transfer and AP credit. taking = in progress this semester. todo = everything else.",
    "- A requirement I still have to pick a class for (like Track Requirement 1, a science elective or a gen ed area) is one line with - as the code and the requirement as the name. In the last field, list the classes that can fill it, as code and name, separated by semicolons, like: - | Track requirement 1 | 3 | todo | | CS 35200 Compilers; CS 35400 Operating Systems. Take them from the audit's \"choose from\" list. If it lists more than 20, give the 20 most common. If it gives no list, use what you know about my school, and leave the field empty only if you have no idea.",
    "- If a class I took or am taking already fills a requirement, write that class instead of the requirement.",
    "- Include free electives as slots too, so the credits add up to the total.",
    "- Prerequisites: only classes that must come first, comma separated. When any one of several classes works, join them with or, like: CS 18200, MA 16100 or MA 16500. Leave it empty if the audit doesn't say and you aren't sure.",
    "- Keep the audit's groups and order. Use 4 to 10 groups.",
    "",
    "My degree audit:",
    "",
  ].join("\n");
}

/** Read Claude's answer. Fences, bullets and blank lines are fine. -> { degree, total, list } or null without the header */
export function parseAudit(text) {
  const t = String(text || "");
  if (!/gooseos\s+degree/i.test(t)) return null;
  const list = [], seen = new Set();
  // "Humanities elective" twice is two requirements, so the second becomes "Humanities elective 2"
  const unique = name => { let s = name; for (let n = 2; seen.has(norm(s)); n++) s = `${name} ${n}`; return s; };
  let group = "", degree = "", total = 0;
  for (const raw of t.split(/\r?\n/)) {
    const l = raw.trim().replace(/^[-•*]\s+(?=\S.*\|)/, "");
    if (!l || /^`{3}/.test(l) || /^gooseos\s+degree$/i.test(l)) continue;
    let m;
    if ((m = l.match(/^degree\s*:\s*(.+)$/i))) { degree = m[1].trim(); continue; }
    if ((m = l.match(/^total\s*:\s*(\d+(?:\.\d+)?)/i))) { total = +m[1]; continue; }
    if ((m = l.match(/^group\s*:\s*(.+)$/i))) { group = m[1].trim(); continue; }
    const p = l.split("|").map(s => s.trim());
    if (p.length < 3) continue;
    const [rawCode, rawName = "", cr = "", status = "", pre = "", opts = ""] = p;
    const slot = !rawCode || /^[-–—]+$/.test(rawCode);
    const real = !slot && cleanCode(rawCode), code = real || unique(slot ? rawName : rawCode);
    if (!code || seen.has(norm(code))) continue;   // the same class listed twice counts once
    seen.add(norm(code));
    const st = status.toLowerCase();
    const item = {
      code, name: slot ? "" : rawName, credits: Math.max(0, parseFloat(cr) || 0), group,
      prereqs: prereqsIn(pre, code),
      done: /^(done|complete|completed|taken|passed|transfer)/.test(st), taking: /^(taking|in progress|ip|current|enrolled)/.test(st),
    };
    if (slot) { item.slot = code; item.options = parseOptions(opts); }
    list.push(item);
  }
  // if the lines don't add up to the degree, the rest goes in one slot so the totals match the audit
  const sum = list.reduce((n, r) => n + r.credits, 0);
  const rest = unique("Other credits");
  if (total && sum < total) list.push({ code: rest, name: "", credits: total - sum, group: "Electives", prereqs: [], done: false, taking: false, slot: rest, options: [] });
  return { degree, total, list };
}
/** "CS 35200 Compilers; CS 35400 Operating Systems" -> [{ code, name }] (commas work too when there are no semicolons) */
export function parseOptions(s) {
  const t = String(s || "").trim();
  const parts = t.includes(";") ? t.split(";") : t.split(/,(?=\s*[A-Za-z]{2,5}\s?-?\s?[A-Za-z]?\d)/);
  const out = [], seen = new Set();
  for (const part of parts) {
    const code = cleanCode(part);
    if (!code || seen.has(norm(code))) continue;
    seen.add(norm(code));
    const name = part.replace(/\b([A-Za-z]{2,5})\s?-?\s?([A-Za-z]?\d{3,5}[A-Za-z]?)\b/, "").replace(/^[\s:\-–—,.(]+|[\s,.)]+$/g, "").trim();
    out.push({ code, name });
  }
  return out;
}

/* ---------- data ---------- */
/** Saved items, after settle() has tidied them. */
async function rows() { await settle(); return store.list(APP); }
async function loadReqs() {
  return (await rows()).filter(r => r.id.startsWith("r-") && r.data && r.data.code)
    .map(r => ({ id: r.id, ...r.data, prereqs: r.data.prereqs || [] }))
    .sort((a, b) => (a.order ?? 1e15) - (b.order ?? 1e15) || a.code.localeCompare(b.code));
}
/** The next free spot at the end of the list. */
const nextOrder = reqs => reqs.reduce((n, r) => Math.max(n, (r.order ?? 0) + 1), 0);
/** The next semester's name, the two dates and the semesters you added. */
async function loadPlan() {
  const all = await rows(), at = id => (all.find(r => r.id === id) || {}).data || {}, open = at("d-open"), drop = at("d-drop");
  return { term: at("d-term").term || "", regOpens: open.at || null, regDone: !!open.done, dropBy: drop.at || null, dropDone: !!drop.done,
    added: all.filter(r => r.id.startsWith("s-") && r.data && r.data.name).map(r => r.data.name) };
}
/** Change a class on the degree list, starting from what's saved now (it may have synced since the page was drawn). */
async function editReq(id, fn) {
  const cur = await store.get(APP, id);
  if (cur) await store.put(APP, id, fn(cur));
}
/** A class without its times. */
const bare = ({ meetings, sections, section, ...rest }) => rest;
const extraId = code => `x-${norm(code)}`;
const semId = name => `s-${norm(name)}`;

let settling = null;
const settle = () => settling || (settling = settleNow().finally(() => { settling = null; }));
/**
 * Move an old "plan" item into one item per class and date, and fold classes added by hand into the degree list
 * when they're on it. What it writes keeps the old edit's time, so it never beats a newer edit from another device.
 */
async function settleNow() {
  const saved = new Map((await store.list(APP)).map(r => [r.id, r])), out = new Map();
  const write = (id, data, updated) => { out.set(id, { id, data, updated }); if (data) saved.set(id, { id, data, updated }); else saved.delete(id); };
  const ofKind = k => [...saved.values()].filter(r => r.id.startsWith(k) && r.data && r.data.code);
  const old = saved.get(PLAN);
  if (old && old.data) {
    const p = old.data, was = p.moved, t = old.updated;
    const now = { term: p.term || "", regOpens: p.regOpens || null, regDone: !!p.regDone, dropBy: p.dropBy || null, dropDone: !!p.dropDone, added: p.added || [] };
    const courses = p.courses || [];
    if (!was || courses.length || JSON.stringify(now) !== JSON.stringify(was)) {
      // moved before: only what an old version changed since. Not moved: only what isn't saved the new way yet.
      const put = (id, keys, data) => {
        const cur = saved.get(id);
        if (was ? keys.some(k => now[k] !== was[k]) : !cur && keys.some(k => now[k])) write(id, data, Math.max(t, cur ? cur.updated + 1 : 0));
      };
      put("d-term", ["term"], { term: now.term });
      put("d-open", ["regOpens", "regDone"], { at: now.regOpens, done: now.regDone });
      put("d-drop", ["dropBy", "dropDone"], { at: now.dropBy, done: now.dropDone });
      for (const n of now.added) if (!saved.has(semId(n)) && !(was && was.added.includes(n))) write(semId(n), { name: n }, t);
      for (const n of was ? was.added : []) if (!now.added.includes(n) && saved.has(semId(n))) write(semId(n), null, Math.max(t, saved.get(semId(n)).updated + 1));
      const term = now.term || nextTermName();
      for (const c of courses) {
        const k = norm(c.code), r = ofKind("r-").find(x => norm(x.data.code) === k);
        if (r) { if (!r.data.term && !r.data.done) write(r.id, { ...bare(r.data), term, ...timesOf(c) }, Math.max(t, r.updated + 1)); }
        else if (!ofKind("x-").some(x => norm(x.data.code) === k)) write(extraId(c.code), { code: c.code, name: c.name || "", credits: +c.credits || 0, term, ...timesOf(c) }, t);
      }
      write(PLAN, { ...p, courses: [], moved: now }, t + 1);
    }
  }
  const newest = new Map();
  for (const x of ofKind("x-").sort((a, b) => b.updated - a.updated)) {
    const k = norm(x.data.code), r = ofKind("r-").find(y => norm(y.data.code) === k);
    if (r && !r.data.done && !r.data.taking && x.data.term && (!r.data.term || x.updated > r.updated)) write(r.id, { ...bare(r.data), term: x.data.term, ...timesOf(x.data) }, Math.max(r.updated, x.updated) + 1);
    if (r || newest.has(k)) write(x.id, null, x.updated + 1); else newest.set(k, x);
  }
  if (out.size) await store.carry(APP, [...out.values()]);
}
async function takingNow() {
  try { return (await loadCourses()).map(c => c.code).filter(Boolean); } catch (e) { return []; }
}

/** Where every requirement stands: done, taking, planned (in a semester) or open. */
function analyze(reqs, taking) {
  const done = new Set(reqs.filter(r => r.done).map(r => norm(r.code)));
  const now = new Set([...taking, ...reqs.filter(r => r.taking).map(r => r.code)].map(norm).filter(c => !done.has(c)));
  const state = r => { const k = norm(r.code); return done.has(k) ? "done" : now.has(k) ? "taking" : r.term ? "planned" : "open"; };
  const reqStates = new Map(reqs.map(r => [r.id, state(r)]));
  const sum = s => reqs.filter(r => !s || reqStates.get(r.id) === s).reduce((n, r) => n + (+r.credits || 0), 0);
  return { reqStates, now, total: sum(), doneCr: sum("done"), nowCr: sum("taking") };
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

/* ---------- semesters ---------- */
const SEASON = { winter: 0, spring: 1, summer: 2, fall: 3 };
/** "Fall 2027", "fall '27", "2027 Fall" -> { season: "fall", year: 2027 }; null when it isn't a semester. */
export function parseTerm(s) {
  const t = String(s || ""), m = t.match(/\b(winter|spring|summer|fall|autumn)\b/i), y = t.match(/\b(\d{4})\b/) || t.match(/(?:^|[\s'’])(\d{2})\b/);
  if (!m || !y) return null;
  const season = m[1].toLowerCase() === "autumn" ? "fall" : m[1].toLowerCase();
  return { season, year: +y[1] < 100 ? 2000 + +y[1] : +y[1] };
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const termName = p => `${cap(p.season)} ${p.year}`;
const termKey = s => { const p = parseTerm(s); return p ? p.year * 4 + SEASON[p.season] : Infinity; };
const shortTerm = s => { const p = parseTerm(s); return p ? `${cap(p.season)} ${String(p.year).slice(2)}` : s; };
const sameTerm = (a, b) => norm(a) === norm(b) || (termKey(a) !== Infinity && termKey(a) === termKey(b));
/** The regular semester after this one (summers are skipped): Fall 2027 -> Spring 2028. */
export function termAfter(s) {
  const p = parseTerm(s);
  if (!p) return "";
  return termName(p.season === "fall" ? { season: "spring", year: p.year + 1 } : p.season === "winter" ? { season: "spring", year: p.year } : { season: "fall", year: p.year });
}

/** The semester you register for next: in the fall it's spring, the rest of the year it's fall. */
export function nextTermName(now = new Date()) { return now.getMonth() >= 8 ? `Spring ${now.getFullYear() + 1}` : `Fall ${now.getFullYear()}`; }

/* ---------- section times, read by Claude ---------- */
/** The prompt for section times: you paste your school's class search results under it. */
export function sectionsPrompt(term, courses) {
  return `I'm picking sections for ${term || "next semester"}. Below this message I'll paste the class search results from my school's registration site for these classes: ${courses.map(c => c.code).join(", ")}.

Read them and reply with ONLY this block, nothing before or after it:

GOOSEOS SECTIONS
CS 25100 | 001 | MWF 09:30-10:20; T 13:30-15:20
CS 25100 | 002 | MWF 11:30-12:20; R 13:30-15:20

Rules:
- One line for each way to take a class: code | section | meeting times.
- If the lecture and the lab or recitation are picked separately, write each lecture + lab pair as its own line, with both sections in the middle field (like 001/L03). At most 10 lines a class.
- Meeting times: days with M T W R F S U (R is Thursday), then 24-hour start-end. Separate meetings with semicolons.
- Leave out sections that are full or closed if the results say so, and ones with no set time.
- Use the class codes exactly as I wrote them above.`;
}
/** Claude's GOOSEOS SECTIONS block -> Map(code -> [{ id, name, meetings }]), or null without the header. */
export function parseSections(text) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.trim());
  const at = lines.findIndex(l => /^GOOSEOS SECTIONS\b/i.test(l));
  if (at < 0) return null;
  const out = new Map();
  const hm = (h, m, ap) => { h = +h; if (ap) { ap = ap.toLowerCase(); if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; } return `${pad(h)}:${m}`; };
  for (const l of lines.slice(at + 1)) {
    const f = l.split("|").map(s => s.trim());
    if (f.length < 3) continue;
    const code = cleanCode(f[0]);
    if (!code) continue;
    const meetings = [];
    for (const part of f.slice(2).join(" ").split(/;/)) {
      const m = part.match(/\b([MTWRFSU]{1,7})\s+(\d{1,2}):(\d{2})\s*(am|pm)?\s*[-–]\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i);
      if (m) meetings.push({ id: uid(), days: m[1].toUpperCase(), start: hm(m[2], m[3], m[4] || m[7]), end: hm(m[5], m[6], m[7]) });
    }
    if (!meetings.length) continue;
    const k = norm(code);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push({ id: uid(), name: f[1], meetings });
  }
  return out;
}

/* ---------- for Today and Reminders ---------- */
async function agenda() {
  const p = await loadPlan(), out = [], term = p.term || nextTermName();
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
  if (key === `${APP}:open`) await store.put(APP, "d-open", { at: p.regOpens, done: true });
  else if (key === `${APP}:drop` || key === `${APP}:drop-week`) await store.put(APP, "d-drop", { at: p.dropBy, done: true });
}

/** For the home icon: the next date that matters, or how far along the degree is. */
export async function status(now = Date.now()) {
  const [reqs, p, taking] = await Promise.all([loadReqs(), loadPlan(), takingNow()]);
  const a = analyze(reqs, taking);
  const ring = a.total ? a.doneCr / a.total : null;
  if (p.regOpens && !p.regDone && p.regOpens - now < 14 * D) {
    return { data: p.regOpens <= now ? "Register now" : `Opens ${p.regOpens - now < 7 * D ? new Date(p.regOpens).toLocaleDateString(undefined, { weekday: "short" }) : md(p.regOpens)}`, ring, urgent: p.regOpens - now < D };
  }
  if (!reqs.length) return { data: "Plan next semester", ring: null };
  return { data: `${credits(a.doneCr).replace(" cr", "")} of ${credits(a.total)} done`, ring };
}

/* ---------- the plan as one model ---------- */
const TONES = ["#2f62e8", "#7d55d0", "#23915a", "#e8582a", "#0e8f9e", "#c7327c", "#b67a00", "#64748b"];
const EXTRA = "#8a867e";
/** The times part of a saved class, without the empty fields. */
const timesOf = x => ({ ...(x.meetings && x.meetings.length ? { meetings: x.meetings } : {}), ...(x.sections && x.sections.length ? { sections: x.sections, section: x.section || "" } : {}) });
async function loadExtras() { return (await rows()).filter(r => r.id.startsWith("x-") && r.data && r.data.code).map(r => ({ id: r.id, ...r.data })); }

/**
 * Everything the pages draw from. An item is a class, wherever it's saved:
 * { key, code, name, credits, group, color, state, term, req?, extraId?, meetings, sections, section }
 * terms = [{ name, first, added, list, cr }], open = classes with no semester yet.
 */
async function load() {
  const [reqs, p, extras, taking] = await Promise.all([loadReqs(), loadPlan(), loadExtras(), takingNow()]);
  const a = analyze(reqs, taking), first = p.term || nextTermName();
  const groups = [...new Set(reqs.map(r => r.group || "Other"))];
  const color = g => groups.includes(g) ? TONES[groups.indexOf(g) % TONES.length] : EXTRA;
  const items = reqs.map(r => {
    const state = a.reqStates.get(r.id);
    return { key: norm(r.code), code: r.code, name: r.name || "", credits: +r.credits || 0, group: r.group || "Other", color: color(r.group || "Other"), req: r, state,
      term: state === "planned" ? r.term : "", meetings: [], ...timesOf(r) };
  });
  const have = new Set(items.map(i => i.key));
  for (const x of extras) {
    const k = norm(x.code);
    if (have.has(k) || a.now.has(k)) continue;   // on the degree list, or already taking it
    have.add(k); items.push({ key: k, code: x.code, name: x.name || "", credits: +x.credits || 0, group: "", color: EXTRA, state: "extra", term: x.term, extraId: x.id, meetings: [], ...timesOf(x) });
  }
  // the next four semesters, plus any you added or put a class in
  const names = [first], add = n => { if (n && !names.some(x => sameTerm(x, n))) names.push(n); };
  for (let t = first, i = 0; i < 3 && termKey(t) !== Infinity; i++) add(t = termAfter(t));
  items.forEach(i => add(i.term));
  (p.added || []).forEach(add);
  names.sort((x, y) => (termKey(x) - termKey(y)) || 0);
  const terms = names.map(name => {
    const list = items.filter(i => i.term && sameTerm(i.term, name));
    return { name, first: sameTerm(name, first), added: (p.added || []).some(n => sameTerm(n, name)), list, cr: list.reduce((n, i) => n + i.credits, 0) };
  });
  const planCr = items.filter(i => i.req && i.term).reduce((n, i) => n + i.credits, 0);
  return { reqs, p, a, first, groups, color, items, terms, open: items.filter(i => i.state === "open"), planCr, leftCr: Math.max(0, a.total - a.doneCr - a.nowCr - planCr) };
}

const isOpenSlot = r => !!r.slot && norm(r.code) === norm(r.slot);
const whenOf = i => i.state === "done" ? "Done" : i.state === "taking" ? "Taking now" : i.term || "Not planned";
const titleOf = i => i.name || i.code;
const subOf = i => [i.req && isOpenSlot(i.req) ? "Pick a class" : i.name ? i.code : "", credits(i.credits)].filter(Boolean).join(" · ");

/** Put a class in a semester, or take it out with term "". Times belong to a semester, so a move drops them. */
async function putIn(i, term, times = {}) {
  if (i.req) await editReq(i.req.id, r => ({ ...bare(r), term, ...(term ? times : {}) }));
  else if (term) await store.put(APP, i.extraId || extraId(i.code), { code: i.code, name: i.name || "", credits: i.credits, term, ...times });
  else if (i.extraId) await store.remove(APP, i.extraId);
}
/** Save class times without moving the class. */
async function saveTimes(i, times) {
  if (i.req) await editReq(i.req.id, r => ({ ...bare(r), ...times }));
  else if (i.extraId) await store.put(APP, i.extraId, { code: i.code, name: i.name, credits: i.credits, term: i.term, ...times });
}

/* ---------- pages ---------- */
let root = null, ctx0 = null, cssOn = false, M = null;
let page = "plan", from = "plan", cls = "", target = "", week = "", q = "", filter = "open";   // what's on screen
const $ = s => root.querySelector(s);
const toast = t => { if (ctx0 && ctx0.toast) ctx0.toast(t); };
const TABS = [["plan", "Plan"], ["classes", "Classes"], ["week", "Week"], ["credits", "Credits"]];

function loadCss() {
  if (cssOn) return; cssOn = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./registration.css", import.meta.url).href;
  document.head.appendChild(link);
}

const pct = (n, of) => `${of ? Math.min(100, Math.round(n / of * 1000) / 10) : 0}%`;
const num = n => credits(n).replace(" cr", "");
const crs = n => `${num(n)} ${+n === 1 ? "credit" : "credits"}`;
const tint = i => `style="--c:${i.color}"`;
const block = (i, sub = subOf(i), css = "") => `<button class="rg-blk" data-cls="${esc(i.key)}" style="--c:${i.color};${css}"><b>${esc(titleOf(i))}</b><span>${esc(sub)}</span></button>`;
const orb = i => `<span class="rg-orb" ${tint(i)}><i></i></span>`;
const radio = (attr, on, t, right = "") => `<button class="rg-li" ${attr} aria-pressed="${on}"><span class="rg-rad"></span><span class="rg-t"><b>${esc(t)}</b></span><span class="rg-m">${esc(right)}</span></button>`;

/** The big number and the one bar: done, taking now, planned, not planned. */
const bigCredits = m => `<div class="rg-big">${num(m.a.doneCr)}<span>of ${crs(m.a.total)}</span></div>`;
function splitBar(m) {
  const { doneCr, nowCr, total } = m.a;
  return `<div class="rg-split" role="img" aria-label="${crs(doneCr)} done, ${num(nowCr)} now, ${num(m.planCr)} planned, ${num(m.leftCr)} not planned">
      ${[["done", doneCr], ["now", nowCr], ["plan", m.planCr], ["left", m.leftCr]].filter(x => x[1] > 0).map(([k, n]) => `<i class="${k}" style="width:${pct(n, total)}"></i>`).join("")}</div>
    <div class="rg-key"><span><i class="done"></i>Done</span><span><i class="now"></i>${num(nowCr)} now</span><span><i class="plan"></i>${num(m.planCr)} planned</span><span><i class="left"></i>${num(m.leftCr)} not planned</span></div>`;
}
const askAudit = () => `<section class="ak-card rg-ask"><h2>Start with your degree audit</h2>
  <p>Claude reads it and fills in every class you've done and every class you still need.</p>
  <div class="rg-acts"><button class="ak-solid" data-act="audit">${svg("fileText")}Add my audit</button><button class="ak-ghost" data-act="add-req">${svg("plus")}Add classes myself</button></div></section>`;

function groupsOf(m) {
  return m.groups.map(name => {
    const list = m.items.filter(i => i.req && i.group === name), sum = f => list.filter(f).reduce((n, i) => n + i.credits, 0);
    return { name, color: m.color(name), need: sum(() => true), done: sum(i => i.state === "done"), now: sum(i => i.state === "taking") };
  });
}

function planPage(m) {
  const last = [...m.terms].reverse().find(t => t.list.length);
  const top = m.reqs.length ? `<section class="ak-card rg-hero"><div class="rg-hero-a">${label("Done so far")}${bigCredits(m)}${splitBar(m)}</div>
      <div class="rg-hero-b">${label("Last semester")}<h2>${esc(last ? last.name : "Not set")}</h2><p>${m.leftCr ? `${crs(m.leftCr)} still need a semester` : "Every class has a semester"}</p>
        <button class="ak-solid" data-page="classes">${svg("plus")}Add classes</button></div></section>` : askAudit();
  const sems = m.terms.map(t => `<section class="ak-card rg-sem" aria-label="${esc(t.name)}"><div class="rg-sem-h"><h2>${esc(t.name)}</h2><span class="rg-m">${crs(t.cr)}</span></div>
      ${t.list.map(i => block(i)).join("")}<span class="grow"></span>
      <div class="rg-sem-f"><button class="rg-add" data-addto="${esc(t.name)}" aria-label="Add a class to ${esc(t.name)}">${svg("plus")}Add class</button>${t.added && !t.list.length && !t.first ? `<button class="icon-btn" data-hide="${esc(t.name)}" aria-label="Remove ${esc(t.name)}">${svg("x")}</button>` : ""}</div></section>`).join("");
  const open = m.reqs.length ? `<section class="ak-card rg-pad">${label("Not planned", crs(m.leftCr))}<div>${m.open.map(i => `<button class="rg-li" data-cls="${esc(i.key)}">${orb(i)}<span class="rg-t"><b>${esc(titleOf(i))}</b><span>${esc(subOf(i))}${i.req.prereqs.length ? ` · after ${esc(nameList(m, i.req.prereqs))}` : ""}</span></span>${svg("chevronRight")}</button>`).join("") || `<p class="rg-none">Every class has a semester.</p>`}</div></section>` : "";
  const now = Date.now(), p = m.p;
  const date = (t, name, done) => t ? `<div class="rg-date"><span>${name}</span><b>${done ? "Done" : esc(md(t))}</b><span class="rg-m">${done ? esc(md(t)) : inWhen(t, now)}</span></div>` : "";
  const dates = `<section class="ak-card">${label("Registration", `<button class="link-btn" data-act="dates">${p.regOpens || p.dropBy ? "Edit" : "Add dates"}</button>`)}
    ${date(p.regOpens, "Opens", p.regDone)}${date(p.dropBy, "Last day to drop", p.dropDone)}${p.regOpens || p.dropBy ? "" : `<p class="rg-m">Add the day ${esc(m.first)} registration opens and you'll get a reminder.</p>`}</section>`;
  return `<div class="rg-cols"><div class="rg-main">${top}<div class="rg-sems">${sems}<button class="rg-more-sem" data-act="add-term"><span class="ak-circle">${svg("plus")}</span>Another semester</button></div></div>
    <aside class="rg-rail">${open}${dates}</aside></div>`;
}

/** ["CS 25200", "MA 16100 or MA 16500"] -> "Systems Programming and MA 16100 or MA 16500" */
const nameList = (m, pre) => pre.map(p => { const i = choices(p).length === 1 && m.items.find(x => x.key === norm(p)); return i ? titleOf(i) : p; }).join(" and ");

const hit = (s, term) => term.split(/\s+/).every(w => s.includes(w));
function classList(m) {
  const s = q.trim().toLowerCase(), bare = s.replace(/\s+/g, "");
  const match = (code, name, more = "") => !s || hit(`${code} ${name} ${more}`.toLowerCase(), s) || norm(code).toLowerCase().includes(bare);
  const show = i => match(i.code, i.name, i.req && i.req.slot) && (s || filter === "all" || (filter === "open" ? i.state === "open" : i.group === filter));
  const row = i => {
    const slot = i.req && isOpenSlot(i.req) && i.state !== "done";
    const right = i.state === "done" || i.state === "taking" ? `<span class="ak-chip">${whenOf(i)}</span>`
      : i.term ? `<span class="ak-chip rg-tag" ${tint(i)}>${esc(shortTerm(i.term))}</span><button class="icon-btn" data-out="${esc(i.key)}" aria-label="Take ${esc(titleOf(i))} out of ${esc(i.term)}">${svg("x")}</button>`
      : `<button class="ak-ghost" data-in="${esc(i.key)}" aria-label="Add ${esc(titleOf(i))} to ${esc(target)}">Add</button>`;
    return `<div class="rg-row"><button class="rg-li" data-cls="${esc(i.key)}">${orb(i)}<span class="rg-t"><b>${esc(titleOf(i))}</b><span>${esc(slot ? `Pick a class · ${credits(i.credits)}` : subOf(i))}${i.req && i.req.prereqs.length ? ` · after ${esc(nameList(m, i.req.prereqs))}` : ""}</span></span></button>${right}</div>`;
  };
  const sec = (t, rows) => rows.length ? `<div class="rg-sec"><span>${esc(t)}</span><span>${plural(rows.length, "class")}</span></div>${rows.join("")}` : "";
  let html = [...m.groups, ""].map(g => sec(g || "Not on your degree list", m.items.filter(i => i.group === g && show(i)).map(row))).join("");
  if (s) {   // classes that could fill a requirement you haven't picked for
    const seen = new Set(m.items.map(i => i.key)), opts = [];
    for (const r of m.reqs) if (r.slot && !r.done) for (const o of r.options || []) if (!seen.has(norm(o.code)) && match(o.code, o.name)) { seen.add(norm(o.code)); opts.push([r, o]); }
    html += sec("Could fill a requirement", opts.slice(0, 20).map(([r, o]) => `<div class="rg-row"><div class="rg-li">${orb({ color: m.color(r.group || "Other") })}<span class="rg-t"><b>${esc(o.name || o.code)}</b><span>${esc(o.code)} · ${credits(r.credits)} · for ${esc(r.slot)}</span></span></div><button class="ak-ghost" data-opt="${esc(o.code)}" data-slot="${esc(r.id)}" aria-label="Add ${esc(o.name || o.code)} to ${esc(target)}">Add</button></div>`));
    const typed = cleanCode(q);
    if (typed && !seen.has(norm(typed))) html += `<div class="rg-row"><div class="rg-li">${orb({ color: EXTRA })}<span class="rg-t"><b>${esc(typed)}</b><span>Not on your degree list</span></span></div><button class="ak-ghost" data-new="${esc(typed)}">Add</button></div>`;
  }
  return html || `<p class="rg-none">${s ? "Nothing matches. Type a class code like CS 25100 to add one that isn't on your list." : m.reqs.length ? "Nothing here." : "No classes yet. Add your audit, or type a class code above."}</p>`;
}
function classesPage(m) {
  const t = m.terms.find(x => sameTerm(x.name, target));
  const pills = [["open", "Not planned"], ["all", "All"], ...m.groups.map(g => [g, g])];
  return `<div class="rg-cols"><div class="rg-main">
      <label class="ak-card rg-search">${svg("search")}<span class="sr">Search classes</span><input id="rg-q" data-f="q" type="search" value="${esc(q)}" placeholder="Search your classes, or type any code" autocomplete="off" spellcheck="false"></label>
      <div class="ak-tabs" role="group" aria-label="Show">${pills.map(([k, n]) => `<button data-filter="${esc(k)}" aria-pressed="${filter === k}">${m.groups.includes(k) ? `<i class="rg-dot" style="background:${m.color(k)}"></i>` : ""}${esc(n)}</button>`).join("")}</div>
      <section class="ak-card rg-list" id="rg-list">${classList(m)}</section></div>
    <aside class="rg-rail"><section class="ak-card rg-pad">${label("Adding to")}<div role="group" aria-label="Adding to">${m.terms.map(x => radio(`data-target="${esc(x.name)}"`, x === t, x.name, crs(x.cr))).join("")}</div></section>
      <section class="ak-card">${label(`In ${t.name}`, crs(t.cr))}${t.list.map(i => block(i)).join("") || `<p class="rg-m">Nothing here yet.</p>`}</section></aside></div>`;
}

function classPage(m, i) {
  const r = i.req, slot = r && isOpenSlot(r), fixed = i.state === "done" || i.state === "taking";
  const pre = r ? r.prereqs.map(p => {
    const on = choices(p).map(c => m.items.find(x => x.key === norm(c))).filter(Boolean);
    const best = on.find(x => x.state === "done" || x.state === "taking") || on.find(x => x.term) || on[0];
    return best ? block(best, whenOf(best)) : `<div class="rg-nil">${esc(p)}<span>Not on your list</span></div>`;
  }) : [];
  const after = m.items.filter(x => x.req && x.key !== i.key && x.req.prereqs.some(p => choices(p).some(c => norm(c) === i.key)));
  const facts = [[num(i.credits), i.credits === 1 ? "credit" : "credits"], [whenOf(i), fixed ? "status" : "semester"], ...(i.meetings.length ? [[meetLine(i.meetings), "class times"]] : [])];
  return `<button class="rg-backlink" data-page="${from}">${svg("chevronLeft")}Back to ${from === "classes" ? "classes" : from}</button>
  <div class="rg-cols"><div class="rg-main"><section class="ak-card rg-class"><div class="rg-tags">${i.name || !slot ? `<span class="ak-chip rg-tag" ${tint(i)}>${esc(i.code)}</span>` : ""}<span class="ak-chip">${esc(i.group || "Not on your degree list")}</span>${r && r.slot && !slot ? `<span class="ak-chip">Fills ${esc(r.slot)}</span>` : ""}</div>
      <h2>${esc(titleOf(i))}</h2>
      <div class="rg-facts">${facts.map(([a, b]) => `<span><b>${esc(a)}</b>${b}</span>`).join("")}</div>
      <div class="rg-acts">${r && r.slot && !fixed ? `<button class="${slot ? "ak-solid" : "ak-ghost"}" data-act="pick">${slot ? "Pick a class" : "Pick a different class"}</button>` : ""}
        ${i.term ? `<button class="ak-ghost" data-times="${esc(i.key)}">${svg("clock")}${i.meetings.length ? "Edit times" : "Add times"}</button>` : ""}
        ${r ? `<button class="ak-ghost" data-act="done" aria-pressed="${r.done === true}">${svg("check")}${r.done ? "Done" : "Mark done"}</button><button class="ak-ghost" data-act="edit">${svg("pencil")}Edit</button>` : ""}</div></section>
    ${r ? `<section class="ak-card">${label("How it connects")}<div class="rg-chain"><div><span class="rg-m">Comes before</span>${pre.join("") || `<div class="rg-nil">Nothing needed</div>`}</div>${svg("chevronRight")}
      <div><span class="rg-m">This class</span><div class="rg-blk rg-me" ${tint(i)}><b>${esc(titleOf(i))}</b><span>${esc(whenOf(i))}</span></div></div>${svg("chevronRight")}
      <div><span class="rg-m">Opens up</span>${after.map(x => block(x, whenOf(x))).join("") || `<div class="rg-nil">Nothing after it</div>`}</div></div></section>` : ""}</div>
  <aside class="rg-rail">${fixed ? "" : `<section class="ak-card rg-pad">${label("Take it in")}<div role="group" aria-label="Take it in">${m.terms.map(t => radio(`data-put="${esc(t.name)}"`, !!i.term && sameTerm(i.term, t.name), t.name, crs(t.cr))).join("")}${radio(`data-put=""`, !i.term, i.req ? "Not planned" : "Take it out of my plan")}</div></section>`}</aside></div>`;
}

const meetLine = ms => (ms || []).filter(x => x.days && x.start).map(x => `${[...x.days].map(d => DAY_BTN[d]).join("")} ${fmtTime(x.start)}`).join(", ");
/** The week as blocks; classes that overlap sit side by side. */
function weekGrid(list) {
  const slots = list.flatMap(i => i.meetings.filter(x => x.days && x.start && x.end).flatMap(x => [...x.days].map(d => ({ i, d, s: toMin(x.start), e: toMin(x.end), x }))));
  const days = "MTWRF" + (slots.some(x => x.d === "S") ? "S" : "") + (slots.some(x => x.d === "U") ? "U" : "");
  const a = Math.min(480, ...slots.map(x => Math.floor(x.s / 60) * 60)), b = Math.max(1020, ...slots.map(x => Math.ceil(x.e / 60) * 60)), H = 58;
  const hours = []; for (let t = a; t <= b; t += 60) hours.push(t);
  const col = d => {
    const day = slots.filter(x => x.d === d).sort((x, y) => x.s - y.s || x.e - y.e);
    // lanes: a run of overlapping classes shares the width
    let run = [], end = -1; const done = r => r.forEach(x => { x.of = Math.max(...r.map(y => y.lane)) + 1; });
    for (const x of day) {
      if (x.s >= end) { done(run); run = []; }
      const busy = run.filter(y => y.e > x.s).map(y => y.lane); x.lane = 0; while (busy.includes(x.lane)) x.lane++;
      run.push(x); end = Math.max(end, x.e);
    }
    if (run.length) done(run);
    return `<div class="rg-day">${hours.map((_, n) => `<i class="rg-line" style="top:${n * H}px"></i>`).join("")}${day.map(x => block(x.i, `${fmtTime(x.x.start)} – ${fmtTime(x.x.end)}`, `top:${(x.s - a) / 60 * H}px;height:${Math.max(22, (x.e - x.s) / 60 * H - 2)}px;left:calc(${x.lane / x.of * 100}% + 3px);width:calc(${100 / x.of}% - 6px)`)).join("")}</div>`;
  };
  return { slots, days, html: `<div class="rg-wk" style="--days:${days.length}"><span></span>${[...days].map(d => `<span class="rg-dh">${DAY_SHORT[d]}</span>`).join("")}
    <div class="rg-hours" style="height:${(hours.length - 1) * H}px">${hours.map((t, n) => `<span style="top:${n * H}px">${fmtTime(`${pad(t / 60)}:00`).replace(":00", "")}</span>`).join("")}</div>${[...days].map(col).join("")}</div>` };
}
function weekPage(m) {
  const n = Math.max(0, m.terms.findIndex(t => sameTerm(t.name, week))), t = m.terms[n], g = weekGrid(t.list);
  const cl = clashes(t.list.map(i => ({ id: i.key, meetings: i.meetings })));
  const mins = g.slots.reduce((s, x) => s + x.e - x.s, 0), free = [..."MTWRF"].filter(d => !g.slots.some(x => x.d === d)).map(d => ({ M: "Monday", T: "Tuesday", W: "Wednesday", R: "Thursday", F: "Friday" })[d]);
  const row = i => {
    const bad = cl.some(x => x.a.course.id === i.key || x.b.course.id === i.key), secs = i.sections || [];
    const name = s => [s.name, meetLine(s.meetings)].filter(Boolean).join(" · ");
    const pick = !secs.length ? "" : secs.length > 4
      ? `<select class="field" data-secs="${esc(i.key)}" aria-label="Section for ${esc(titleOf(i))}"><option value="">Pick a section</option>${secs.map(s => `<option value="${esc(s.id)}"${i.section && i.section === s.name ? " selected" : ""}>${esc(name(s))}</option>`).join("")}</select>`
      : `<div class="ak-tabs">${secs.map(s => `<button data-sec="${esc(s.id)}" data-key="${esc(i.key)}" aria-pressed="${!!i.section && i.section === s.name}">${esc(name(s))}</button>`).join("")}</div>`;
    return `<div class="rg-time"><div class="rg-time-h"><i class="rg-dot" style="background:${i.color}"></i><button class="rg-name" data-cls="${esc(i.key)}">${esc(titleOf(i))}</button>${bad ? `<span class="rg-over">Overlaps</span>` : ""}</div>
      ${pick}<div class="rg-time-f"><span class="rg-m">${esc(secs.length && i.section ? "" : meetLine(i.meetings))}</span><button class="link-btn" data-times="${esc(i.key)}">${i.meetings.length ? "Edit times" : "Add times"}</button></div></div>`;
  };
  return `<div class="rg-cols"><div class="rg-main"><section class="ak-card rg-weekcard"><div class="rg-week-h"><h2>${esc(t.name)}</h2><button class="ak-circle" data-week="${esc((m.terms[n - 1] || {}).name || "")}" ${n ? "" : "disabled"} aria-label="Earlier semester">${svg("chevronLeft")}</button><button class="ak-circle" data-week="${esc((m.terms[n + 1] || {}).name || "")}" ${n < m.terms.length - 1 ? "" : "disabled"} aria-label="Later semester">${svg("chevronRight")}</button></div>${g.html}</section></div>
    <aside class="rg-rail"><section class="ak-card">${label("Class times", crs(t.cr))}${t.list.map(row).join("") || `<p class="rg-m">No classes in ${esc(t.name)} yet.</p>`}
        <div class="rg-acts"><button class="ak-ghost" data-addto="${esc(t.name)}">${svg("plus")}Add class</button>${t.list.length ? `<button class="ak-ghost" data-act="sections">${svg("search")}Find sections</button>` : ""}</div></section>
      ${g.slots.length ? `<section class="ak-card">${label("Your week")}<div class="rg-big sm">${Math.round(mins / 6) / 10}<span>hours in class</span></div><p class="rg-m">${free.length ? `${free.join(" and ")} off` : "Class every day"}</p></section>` : ""}</aside></div>`;
}

function creditsPage(m) {
  if (!m.reqs.length) return askAudit();
  const done = m.items.filter(i => i.state === "done");
  const bars = [...(m.a.doneCr ? [["So far", m.a.doneCr, "done"]] : []), ...(m.a.nowCr ? [["Now", m.a.nowCr, "now"]] : []), ...m.terms.map(t => [shortTerm(t.name), t.cr, "plan"])], top = Math.max(18, m.a.doneCr, m.a.nowCr, ...m.terms.map(t => t.cr));
  return `<section class="ak-card rg-chead"><div>${label("Credits done")}${bigCredits(m)}</div><div>${splitBar(m)}</div></section>
  <div class="rg-half"><section class="ak-card">${label("By requirement", "done of needed")}${groupsOf(m).map(g => { const left = g.need - g.done - g.now; return `<button class="rg-need" data-group="${esc(g.name)}"><span class="rg-need-t"><i class="rg-dot" style="background:${g.color}"></i><b>${esc(g.name)}</b><span>${num(g.done)}<em> of ${num(g.need)}</em></span></span>
      <span class="rg-gbar"><i style="width:${pct(g.done, g.need)};background:${g.color}"></i></span><span class="rg-m">${left > 0 || g.now ? [g.now ? `${num(g.now)} now` : "", left > 0 ? `${num(left)} still to take` : ""].filter(Boolean).join(", ") : "Finished"}</span></button>`; }).join("")}</section>
    <div class="rg-main"><section class="ak-card">${label("Credits each semester")}<div class="rg-bars">${bars.map(([t, n, k]) => `<div><b>${num(n)}</b><i class="${k}" style="height:${Math.max(3, Math.round(n / top * 120))}px"></i><span>${esc(t)}</span></div>`).join("")}</div></section>
      ${done.length ? `<section class="ak-card">${label("Finished", crs(m.a.doneCr))}<div class="rg-fin">${done.map(i => `<button data-cls="${esc(i.key)}"><span class="rg-ck" style="background:${i.color}">${svg("check")}</span><span class="grow">${esc(titleOf(i))}</span><span class="rg-m">${credits(i.credits)}</span></button>`).join("")}</div></section>` : ""}</div></div>`;
}

async function render(top) {
  if (!root) return;
  const m = M = await load(), now = Date.now();
  if (!m.terms.some(t => sameTerm(t.name, target))) target = m.first;
  if (!m.terms.some(t => sameTerm(t.name, week))) week = m.first;
  if (filter !== "open" && filter !== "all" && !m.groups.includes(filter)) filter = "open";
  const item = page === "class" && m.items.find(i => i.key === cls);
  if (page === "class" && !item) page = from;
  const st = $("#rg-status"), p = m.p, text = p.regOpens && !p.regDone ? (p.regOpens <= now ? "Registration is open" : `Opens ${inWhen(p.regOpens, now)}`) : "";
  st.textContent = text; st.hidden = !text;
  const tab = page === "class" ? from : page;
  $("#rg-tabs").innerHTML = TABS.map(([k, t]) => `<button data-page="${k}" aria-pressed="${tab === k}">${t}</button>`).join("");
  // keep your place: the scroll, and the button or box you were on
  const scroll = $(".ap-scroll"), y = top ? 0 : scroll.scrollTop, on = document.activeElement, mark = on && root.contains(on) && markOf(on);
  $("#rg-body").innerHTML = page === "classes" ? classesPage(m) : page === "class" ? classPage(m, item) : page === "week" ? weekPage(m) : page === "credits" ? creditsPage(m) : planPage(m);
  scroll.scrollTop = y;
  if (mark) { const el = [...root.querySelectorAll(mark.tag)].find(x => { const k = markOf(x); return k && k.id === mark.id; }); if (el) el.focus({ preventScroll: true }); }
}
/** A name for a control that survives a redraw: its tag and data attributes. */
const markOf = el => { const id = Object.entries(el.dataset).map(x => x.join("=")).join("&"); return id ? { tag: el.tagName, id } : null; };
function go(to) { page = to; return render(true); }

const byKey = k => M.items.find(i => i.key === k);
async function click(e) {
  const el = e.target.closest("button"); if (!el || !root.contains(el) || el.closest(".ap-sheet,.ak-menu")) return;
  const d = el.dataset;
  if (d.page) return go(d.page);
  if (d.cls) { if (page !== "class") from = page; cls = d.cls; return go("class"); }
  if (d.addto) { target = d.addto; filter = "open"; q = ""; return go("classes"); }
  if (d.target) { target = d.target; return render(); }
  if (d.week) { week = d.week; return render(); }
  if (d.filter) { filter = d.filter; q = ""; return render(); }
  if (d.group) { filter = d.group; q = ""; return go("classes"); }
  if (d.in) { await putIn(byKey(d.in), target); return render(); }
  if (d.out) { await putIn(byKey(d.out), ""); return render(); }
  if (d.put != null) { const i = byKey(cls); if (!(i.term && d.put && sameTerm(i.term, d.put))) await putIn(i, d.put); return render(); }
  if (d.opt) {   // a class from a requirement's list: it fills that requirement, then goes in the semester
    const r = M.reqs.find(x => x.id === d.slot), o = r.options.find(x => x.code === d.opt);
    if (isOpenSlot(r)) { await fillSlot(r, o.code, o.name); await render(); await putIn(byKey(norm(o.code)), target); }
    else await putIn({ key: norm(o.code), code: o.code, name: o.name, credits: +r.credits || 3 }, target);
    return render();
  }
  if (d.new) return courseSheet(null, target, d.new);
  if (d.times) { const i = byKey(d.times); return courseSheet(i, i.term); }
  if (d.sec) return pickSection(d.key, d.sec);
  if (d.hide) { for (const n of M.p.added) if (sameTerm(n, d.hide)) await store.remove(APP, semId(n)); return render(); }
  const i = byKey(cls);
  switch (d.act) {
    case "audit": return pasteSheet();
    case "add-req": return reqSheet(null);
    case "dates": return datesSheet();
    case "sections": return sectionsSheet(week);
    case "pick": return pickSheet(i.req.id);
    case "edit": return reqSheet(i.req.id);
    case "done": await editReq(i.req.id, r => ({ ...r, done: !i.req.done })); return render();
    case "add-term": return termMenu(el);
  }
}
async function pickSection(key, id) {
  const i = byKey(key), s = i.sections.find(x => x.id === id);
  await saveTimes(i, { sections: i.sections, section: s ? s.name : "", meetings: s ? s.meetings.map(x => ({ ...x, id: uid() })) : [] });
  render();
}
/** Semesters you can add: the next one, and any summer in between. */
function termMenu(btn) {
  const names = M.terms.map(t => t.name).filter(n => termKey(n) !== Infinity), out = [];
  const offer = n => { if (n && !names.some(x => sameTerm(x, n)) && !out.includes(n)) out.push(n); };
  offer(names.length ? termAfter(names[names.length - 1]) : nextTermName());
  for (const n of names) { const t = parseTerm(n); if (t.season === "spring") offer(`Summer ${t.year}`); else if (t.season === "fall" && !sameTerm(n, names[0])) offer(`Summer ${t.year}`); }
  popMenu(btn, out.map(n => ({ label: n, icon: "calendar", run: async () => { await store.put(APP, semId(n), { name: n }); render(); } })));
}
function moreMenu() {
  popMenu($("#rg-more"), [
    { label: M.reqs.length ? "Update from my audit" : "Add my audit", icon: "fileText", run: pasteSheet },
    { label: "Add a class to my degree", icon: "plus", run: () => reqSheet(null) },
    { label: "Semester and dates", icon: "calendar", run: datesSheet },
    M.reqs.length && { label: "Delete my degree list", icon: "trash2", danger: true, run: async () => {
      if (!(await ask("Delete your degree list?", `All ${M.reqs.length} classes on it go away, with the semesters you picked for them. Classes in ${M.first} stay.`))) return;
      const stay = M.items.filter(i => i.req && i.term && sameTerm(i.term, M.first));
      for (const r of M.reqs) await store.remove(APP, r.id);
      for (const i of stay) await store.put(APP, extraId(i.code), { code: i.code, name: i.name, credits: i.credits, term: i.term, ...timesOf(i) });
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

/** Next semester's name and the two dates Reminders pings you about. */
async function datesSheet() {
  const p = await loadPlan(), check = (n, on, t) => `<label class="rg-pick rg-check"><input type="checkbox" name="${n}" ${on ? "checked" : ""}><span class="grow">${t}</span></label>`;
  sheet(`<h2>Semester and dates</h2>
    <label>Registering for<input class="field" name="term" value="${esc(p.term || nextTermName())}" placeholder="Spring 2027" required></label>
    <label>Registration opens<input class="field" type="datetime-local" name="open" value="${localInput(p.regOpens)}"></label>
    ${p.regOpens ? check("regDone", p.regDone, "I've registered") : ""}
    <label>Last day to drop<input class="field" type="date" name="drop" value="${dateInput(p.dropBy)}"></label>
    ${p.dropBy ? check("dropDone", p.dropDone, "Done with this one") : ""}
    <p class="ap-hint">Reminders pings you when registration opens, a week before the drop date and on the day.</p>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const t = parseTerm(f.term.value), name = t ? termName(t) : f.term.value.trim();
    // only what you changed here, so a date set on another device stays. Classes stay in their semesters.
    if (name && !sameTerm(name, p.term || nextTermName())) await store.put(APP, "d-term", { term: name });
    const tick = async (id, at, done, box) => { const on = !!(box && box.checked); if (on !== done) await store.put(APP, id, { at, done: on }); };
    if (localInput(p.regOpens) === f.open.value) await tick("d-open", p.regOpens, p.regDone, f.regDone);
    else await store.put(APP, "d-open", { at: fromLocal(f.open.value), done: false });
    if (dateInput(p.dropBy) === f.drop.value) await tick("d-drop", p.dropBy, p.dropDone, f.dropDone);
    else await store.put(APP, "d-drop", { at: fromDate(f.drop.value), done: false });
  });
}

/** Add or edit a class on your degree list. */
async function reqSheet(id) {
  const reqs = await loadReqs(), r = id ? reqs.find(x => x.id === id) : null, slot = r && isOpenSlot(r);
  const groups = [...new Set(reqs.map(x => x.group).filter(Boolean))];
  sheet(`<h2>${r ? esc(r.name || r.code) : "Add a class to your degree"}</h2>
    <div class="rg-two"><label>${slot ? "Requirement" : "Code"}<input class="field" name="code" value="${esc(r ? r.code : "")}" placeholder="CS 25100" required ${slot ? "readonly" : "autofocus"}></label>
    <label>Credits<input class="field" name="credits" type="number" min="0" max="12" step="0.5" value="${esc(r ? r.credits : 3)}"></label></div>
    ${slot ? "" : `<label>Name<input class="field" name="name" value="${esc(r ? r.name : "")}" placeholder="Data Structures and Algorithms"></label>`}
    <label>Group<input class="field" name="group" value="${esc(r ? r.group : groups[0] || "")}" list="rg-groups" placeholder="CS core"><datalist id="rg-groups">${groups.map(g => `<option value="${esc(g)}">`).join("")}</datalist></label>
    <label>Take after<input class="field" name="prereqs" value="${esc(r ? r.prereqs.join(", ") : "")}" placeholder="CS 18200, MA 16100 or MA 16500"></label>
    <p class="ap-err" data-err></p>
    <div class="acts">${r ? `<button type="button" class="pill-btn danger" data-del>Delete</button>` : "<span></span>"}<span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const code = slot ? r.code : cleanCode(f.code.value);
    if (!code) { f.querySelector("[data-err]").textContent = "Use a course code like CS 25100."; return false; }
    if (reqs.some(x => x.id !== id && norm(x.code) === norm(code))) { f.querySelector("[data-err]").textContent = `${code} is already on your list.`; return false; }
    const data = { code, name: slot ? "" : f.name.value.trim(), credits: Math.max(0, +f.credits.value || 0), group: f.group.value.trim(), prereqs: prereqsIn(f.prereqs.value, code) };
    if (!r) await store.put(APP, `r-${uid()}`, { done: false, order: nextOrder(reqs), term: "", ...data });
    else {
      await editReq(r.id, x => ({ ...(norm(code) === norm(r.code) ? x : bare(x)), ...data }));   // a different class: its times don't apply
      if (cls === norm(r.code)) cls = norm(code);
    }
  },
  (f, close) => {
    const del = f.querySelector("[data-del]");
    if (del) del.onclick = async () => { close(); if (await ask(`Delete ${r.code}?`, "It comes off your degree list and out of your plan.")) {
      await store.remove(APP, r.id); render(); } };
  });
}
/** Choose the class that fills a requirement slot ("Track requirement 1"), from its list or typed in. */
async function pickSheet(id) {
  const reqs = await loadReqs(), r = reqs.find(x => x.id === id);
  if (!r || !r.slot) return;
  const open = isOpenSlot(r), opts = r.options || [];
  const taken = new Set(reqs.filter(x => x.id !== id).map(x => norm(x.code)));
  sheet(`<h2>${esc(r.slot)}</h2>
    <p class="ap-hint">${credits(r.credits || 0)}${r.group ? ` · ${esc(r.group)}` : ""}. Pick the class you want to take for it.</p>
    ${opts.length ? `<div class="rg-picks">${opts.map((o, i) => `<label class="rg-pick"><input type="radio" name="opt" value="${i}" ${!open && norm(o.code) === norm(r.code) ? "checked" : ""}>
      <span class="grow"><b>${esc(o.code)}${o.name ? ` <span class="rg-nm">${esc(o.name)}</span>` : ""}</b>${taken.has(norm(o.code)) ? `<span>Already on your list</span>` : ""}</span></label>`).join("")}</div>` : ""}
    <label>Or another class<input class="field" name="other" placeholder="CS 35200" value="${!open && !opts.some(o => norm(o.code) === norm(r.code)) ? esc(r.code) : ""}"></label>
    <p class="ap-err" data-err></p>
    <div class="acts">${open ? "<span></span>" : `<button type="button" class="pill-btn secondary" data-clear>Unpick</button>`}<span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const typed = f.other.value.trim(), sel = f.querySelector("[name=opt]:checked");
    let pickd = null;
    if (typed) { const c = cleanCode(typed); if (!c) { f.querySelector("[data-err]").textContent = "Use a course code like CS 35200."; return false; } pickd = opts.find(o => norm(o.code) === norm(c)) || { code: c, name: "" }; }
    else if (sel) pickd = opts[+sel.value];
    if (!pickd) { f.querySelector("[data-err]").textContent = "Pick a class, or type one."; return false; }
    if (taken.has(norm(pickd.code))) { f.querySelector("[data-err]").textContent = `${pickd.code} is already on your list.`; return false; }
    await fillSlot(r, pickd.code, pickd.name);
  },
  (f, close) => {
    f.addEventListener("change", e => { if (e.target.name === "opt") f.other.value = ""; });
    const clear = f.querySelector("[data-clear]");
    if (clear) clear.onclick = async () => { close(); await fillSlot(r, r.slot, ""); render(); };
  });
}
/** Set the class a slot is filled with. It stays in its semester. */
async function fillSlot(r, code, name) {
  await editReq(r.id, x => ({ ...bare(x), code, name }));
  if (cls === norm(r.code)) cls = norm(code);
}

async function pasteSheet() {
  const reqs = await loadReqs();
  sheet(`<h2>Your degree audit</h2>
    <ol class="rg-steps">
      <li><span><b>Open your degree audit.</b> At most schools it's called Degree Works, in your student portal. Select everything and copy it, or take screenshots.</span></li>
      <li><span><b>Have Claude read it.</b> This copies a prompt and opens Claude. Paste your audit under the prompt and send.</span>
        <button type="button" class="ak-ghost" data-claude>${svg("copy")}Copy prompt and open Claude</button></li>
      <li><span><b>Paste Claude's answer here.</b> It starts with GOOSEOS DEGREE.</span></li>
    </ol>
    <textarea class="field rg-paste" name="text" rows="8" spellcheck="false" placeholder="GOOSEOS DEGREE
degree: Computer Science, BS
total: 120
group: CS core
CS 18000 | Problem Solving and O-O Programming | 4 | done
CS 25100 | Data Structures | 3 | todo | CS 18200"></textarea>
    <div class="rg-preview" data-preview></div>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn" data-go disabled>Add classes</button></span></div>`,
  async f => {
    const audit = parseAudit(f.text.value);
    if (audit) {
      if (!audit.list.length) return false;
      await importAudit(reqs, audit);
      if (ctx0 && ctx0.toast) ctx0.toast(`${plural(audit.list.length, "requirement")} from your audit.`);
      return;
    }
    // no GOOSEOS DEGREE block: read it as a plain list, one class per line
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
    const rows = got => `<div class="rg-prev-list">${got.slice(0, 60).map(g => `<span class="${g.done ? "done" : ""}"><b>${esc(g.code)}</b>${g.name ? ` ${esc(g.name)}` : ""}<em>${[g.group, credits(g.credits), g.taking ? "taking now" : "", g.prereqs.length ? `after ${g.prereqs.join(", ")}` : ""].filter(Boolean).map(esc).join(" · ")}</em></span>`).join("")}</div>`;
    const update = () => {
      const audit = parseAudit(f.text.value);
      if (audit) {
        const l = audit.list, cr = l.reduce((n, r) => n + r.credits, 0), doneCr = l.filter(r => r.done).reduce((n, r) => n + r.credits, 0);
        go.disabled = !l.length;
        go.textContent = l.length ? (reqs.length ? "Replace my list" : `Add ${plural(l.length, "requirement")}`) : "Add classes";
        prev.innerHTML = l.length ? `<span>${esc(audit.degree || "Your degree")}: ${plural(l.length, "requirement")}, ${credits(cr)}. ${credits(doneCr)} done, ${l.filter(r => r.taking).length} in progress.${reqs.length ? ` This replaces the ${plural(reqs.length, "class")} on your list now. Semesters you picked for a class stay.` : ""}</span>${rows(l)}`
          : `<span class="ap-err">That has the header but no classes. Paste Claude's whole answer.</span>`;
        return;
      }
      const got = parseList(f.text.value), have = new Set(reqs.map(r => norm(r.code)));
      go.disabled = !got.length;
      go.textContent = got.length ? `Add ${plural(got.length, "class")}` : "Add classes";
      const fresh = got.filter(g => !have.has(norm(g.code))).length;
      prev.innerHTML = got.length ? `<span>${plural(got.length, "class")} found${fresh < got.length ? ` (${got.length - fresh} already on your list)` : ""}, ${got.filter(g => g.done).length} done, ${got.filter(g => g.prereqs.length).length} with prerequisites. For the cleanest list, use Claude's answer instead.</span>${rows(got)}` : "";
    };
    f.text.addEventListener("input", update);
    f.querySelector("[data-claude]").onclick = async () => {
      const [{ copyText }, { claudeUrl }] = await Promise.all([import("../milestones/workspace.js"), import("../milestones/prompts.js")]);
      const prompt = auditPrompt(), ok = await copyText(prompt);
      openOutside(claudeUrl(prompt));
      if (ctx0 && ctx0.toast) ctx0.toast(ok ? "Prompt copied. Paste your audit under it in Claude." : "Couldn't copy the prompt.");
      f.text.focus();
    };
  });
}

/** Every section of a semester's classes, read by Claude from your school's class search. */
async function sectionsSheet(term) {
  const m = await load(), list = (m.terms.find(t => sameTerm(t.name, term)) || { list: [] }).list.filter(i => !(i.req && isOpenSlot(i.req)));
  if (!list.length) { toast("Pick your classes first."); return; }
  sheet(`<h2>Section times</h2>
    <ol class="rg-steps">
      <li><span><b>Search your classes on the registration site.</b> Look up ${esc(list.map(c => c.code).join(", "))} for ${esc(term)}. Copy the results, or take screenshots.</span></li>
      <li><span><b>Have Claude read them.</b> This copies a prompt and opens Claude. Paste the results under it and send.</span>
        <button type="button" class="ak-ghost" data-claude>${svg("copy")}Copy prompt and open Claude</button></li>
      <li><span><b>Paste Claude's answer here.</b> It starts with GOOSEOS SECTIONS.</span></li>
    </ol>
    <textarea class="field rg-paste" name="text" rows="7" spellcheck="false" placeholder="GOOSEOS SECTIONS
CS 25100 | 001 | MWF 09:30-10:20; T 13:30-15:20"></textarea>
    <div class="rg-preview" data-preview></div>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn" data-go disabled>Save sections</button></span></div>`,
  async f => {
    const got = parseSections(f.text.value);
    if (!got || !got.size) return false;
    let n = 0;
    for (const i of list) { const s = got.get(i.key); if (s) { n++; await saveTimes(i, { sections: s, section: "", meetings: i.meetings }); } }
    toast(`Sections for ${plural(n, "class")}. Pick one for each.`);
  },
  f => {
    const prev = f.querySelector("[data-preview]"), go = f.querySelector("[data-go]");
    f.text.addEventListener("input", () => {
      const got = parseSections(f.text.value);
      if (!got) { go.disabled = true; prev.innerHTML = f.text.value.trim() ? `<span class="ap-err">Paste Claude's whole answer, starting with GOOSEOS SECTIONS.</span>` : ""; return; }
      const rows = list.map(c => { const s = got.get(norm(c.code)); return `<span class="${s ? "" : "done"}"><b>${esc(c.code)}</b><em>${s ? plural(s.length, "section option") : "Not in the answer: keeps the times you typed"}</em></span>`; }).join("");
      go.disabled = !list.some(c => got.has(norm(c.code)));
      prev.innerHTML = `<div class="rg-prev-list">${rows}</div>`;
    });
    f.querySelector("[data-claude]").onclick = async () => {
      const [{ copyText }, { claudeUrl }] = await Promise.all([import("../milestones/workspace.js"), import("../milestones/prompts.js")]);
      const prompt = sectionsPrompt(term, list), ok = await copyText(prompt);
      openOutside(claudeUrl(prompt));
      if (ctx0 && ctx0.toast) ctx0.toast(ok ? "Prompt copied. Paste the class search results under it in Claude." : "Couldn't copy the prompt.");
      f.text.focus();
    };
  });
}

/** Swap the requirements list for the audit's. Classes on both keep their id, and a class you'd planned keeps its semester. */
async function importAudit(reqs, audit) {
  const left = new Set(reqs), codes = new Set(audit.list.map(g => norm(g.code))), slots = new Set(audit.list.filter(g => g.slot).map(g => norm(g.slot)));
  const base = s => norm(String(s).replace(/\s+\d+$/, "")), find = fn => [...left].find(fn);
  const free = r => !isOpenSlot(r) && !codes.has(norm(r.code));   // a class you picked that the audit doesn't list itself
  let order = 0;
  for (const g of audit.list) {
    const slot = g.slot && !g.done && !g.taking;
    const old = (slot && find(r => r.slot && norm(r.slot) === norm(g.slot) && free(r)))
      || find(r => norm(r.code) === norm(g.code))
      // one of several same-named slots got finished, so the numbers shifted: keep the choice you made for another one
      || (slot && find(r => r.slot && base(r.slot) === base(g.slot) && !slots.has(norm(r.slot)) && free(r)));
    if (old) left.delete(old);
    const pick = old && slot && !isOpenSlot(old) ? { code: old.code, name: old.name } : {};
    await store.put(APP, old ? old.id : `r-${uid()}`, { ...g, ...pick, prereqs: g.prereqs.length ? g.prereqs : old ? old.prereqs : [], order: order++,
      ...(old && old.term && !g.done && !g.taking ? { term: old.term, ...timesOf(old) } : { term: "" }) });
  }
  for (const r of left) {
    await store.remove(APP, r.id);
    if (r.term && !r.done && !isOpenSlot(r)) await store.put(APP, extraId(r.code), { code: r.code, name: r.name || "", credits: +r.credits || 0, term: r.term, ...timesOf(r) });
  }
}

/** Class times for a class in a semester, or a new class for one. */
async function courseSheet(i, term, code0 = "") {
  let meetings = i ? i.meetings.map(m => ({ ...m })) : [];
  if (!meetings.length) meetings.push({ id: uid(), days: "", start: "", end: "" });
  const own = !i || i.state === "extra";   // not on the degree list, so its name and credits live here
  const meetHtml = () => meetings.map((m, n) => `<div class="rg-meet" data-m="${n}">
      <div class="ap-days" role="group" aria-label="Days">${WEEK.split("").map(d => `<button type="button" data-day="${d}" aria-pressed="${m.days.includes(d)}">${DAY_BTN[d]}</button>`).join("")}</div>
      <div class="rg-two"><label>Starts<input class="field" type="time" data-k="start" value="${esc(m.start)}"></label><label>Ends<input class="field" type="time" data-k="end" value="${esc(m.end)}"></label></div>
      ${meetings.length > 1 ? `<button type="button" class="link-btn rg-rm-meet" data-rm="${n}">Remove these times</button>` : ""}
    </div>`).join("");
  sheet(`<h2>${i ? esc(titleOf(i)) : `Add to ${esc(term)}`}</h2>
    ${own ? `<div class="rg-two"><label>Code<input class="field" name="code" value="${esc(i ? i.code : code0)}" placeholder="CS 25100" required ${i ? "readonly" : ""}></label>
    <label>Credits<input class="field" name="credits" type="number" min="0" max="12" step="0.5" value="${esc(i ? i.credits : 3)}"></label></div>
    <label>Name<input class="field" name="name" value="${esc(i ? i.name : "")}" placeholder="Optional" ${i ? "" : "autofocus"}></label>` : ""}
    <div class="rg-sec-lab">Class times <span>${i ? "" : "Leave empty if you don't know yet. "}Lecture, lab or recitation: add each one.</span></div>
    <div data-meets>${meetHtml()}</div>
    <button type="button" class="ak-ghost rg-add-meet" data-add-meet>${svg("plus")}More times</button>
    <p class="ap-err" data-err></p>
    <div class="acts"><span></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">${i ? "Save" : "Add"}</button></span></div>`,
  async f => {
    const err = t => { f.querySelector("[data-err]").textContent = t; return false; };
    const code = own ? cleanCode(f.code.value) || (i && i.code) : i.code;
    if (!code) return err("Use a course code like CS 25100.");
    if (!i && M.items.some(x => x.key === norm(code))) return err(`${code} is already on your list.`);
    if (meetings.some(m => (m.days || m.start || m.end) && !(m.days && m.start && m.end))) return err("Pick the days, a start and an end, or leave the times empty.");
    if (meetings.some(m => m.days && toMin(m.end) <= toMin(m.start))) return err("A class ends before it starts.");
    const set = meetings.filter(m => m.days), info = own ? { name: f.name.value.trim(), credits: Math.max(0, +f.credits.value || 0) } : {};
    if (!i) { await putIn({ key: norm(code), code, ...info }, term, { meetings: set }); return; }
    const same = JSON.stringify(set) === JSON.stringify(i.meetings);   // typed times no longer match a section
    await saveTimes({ ...i, ...info }, { meetings: set, ...(i.sections ? { sections: i.sections, section: same ? i.section : "" } : {}) });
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
  });
}

async function mount(el, ctx) {
  root = el; ctx0 = ctx;
  kit(el); loadCss(); el.classList.add("rg");
  el.innerHTML = `${appBar({ id: APP, name: "Registration", statusId: "rg-status", moreId: "rg-more" })}
    <div class="ap-scroll"><div class="ap-body" id="rg-body"></div></div>`;
  $(".ak-title").insertAdjacentHTML("afterend", `<nav class="rg-tabs" id="rg-tabs" aria-label="Registration pages"></nav>`);
  el.addEventListener("click", click);
  el.addEventListener("input", e => { if (e.target.id === "rg-q") { q = e.target.value; $("#rg-list").innerHTML = classList(M); } });
  el.addEventListener("change", e => { if (e.target.dataset.secs) pickSection(e.target.dataset.secs, e.target.value); });
  $("#rg-more").onclick = moreMenu;
  store.onChange(ch => { if ((ch.app === APP || ch.app === "courses") && ch.source === "remote" && ctx.isActive && ctx.isActive()) render(); });
}
async function show(arg) { if (TABS.some(t => t[0] === arg)) page = arg; await render(); }

export default { id: APP, name: "Registration", icon: "graduationCap", tint: "blue", mount, show, agenda, complete };
