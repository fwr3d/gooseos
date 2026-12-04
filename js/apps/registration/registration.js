// Registration: Autopilot plans every semester to graduation by your rules, then picks next semester's sections.
// Your degree requirements live in one list (Claude reads your degree audit into it, or you paste a list by hand;
// then you check classes off as you take them).
// Draft next semester with section times and see clashes, missing prerequisites and your credit load
// before your window opens. Reminders ping you when registration opens and before the last day to drop.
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
//          term = a semester after next you plan to take it ("Spring 2028"), or "" / missing
//          (next semester's classes live in "plan" instead; changing the plan's term pulls in the ones set for it)
//   "plan": { term: "Fall 2027", regOpens (ms) | null, regDone, dropBy (ms, 11:59 PM that day) | null, dropDone,
//             courses: [{ id, code, name, credits, meetings: [{ id, days: "MWF", start: "09:30", end: "10:20" }],
//                         sections: [{ id, name: "001", meetings }] (every way to take it, from Claude), section: the one picked }],
//             rules: Autopilot's rules { grad: "Spring 2029" | "", load: "12-14"|"15-17"|"18+", early: "any"|"9"|"10",
//                    fri: "normal"|"noon"|"off", summer: "no"|"yes", hard: "spread"|"fast" } }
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
    const code = slot ? rawName : cleanCode(rawCode) || rawCode;
    if (!code || seen.has(norm(code))) continue;
    seen.add(norm(code));
    const st = status.toLowerCase();
    const item = {
      code, name: slot ? "" : rawName, credits: Math.max(0, parseFloat(cr) || 0), group,
      prereqs: prereqsIn(pre, code),
      done: /^(done|complete|completed|taken|passed|transfer)/.test(st), taking: /^(taking|in progress|ip|current|enrolled)/.test(st),
    };
    if (slot) { item.slot = rawName; item.options = parseOptions(opts); }
    list.push(item);
  }
  // if the lines don't add up to the degree, the rest goes in one slot so the totals match the audit
  const sum = list.reduce((n, r) => n + r.credits, 0);
  if (total && sum < total) list.push({ code: "Other credits", name: "", credits: total - sum, group: "Electives", prereqs: [], done: false, taking: false, slot: "Other credits", options: [] });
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
  const now = new Set([...taking, ...reqs.filter(r => r.taking).map(r => r.code)].map(norm).filter(c => !done.has(c)));
  const planned = new Set(plan.courses.map(c => norm(c.code)));
  const byCode = new Map(reqs.map(r => [norm(r.code), r]));
  const met = p => choices(p).some(c => done.has(norm(c)) || now.has(norm(c)));
  const state = r => {
    const k = norm(r.code);
    if (done.has(k)) return "done";
    if (now.has(k)) return "taking";
    const missing = r.prereqs.filter(p => !met(p));
    if (planned.has(k)) return missing.length ? "planned-locked" : "planned";
    if (r.term) return "later";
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

/* ---------- semesters ---------- */
const SEASON = { winter: 0, spring: 1, summer: 2, fall: 3 };
const PER_TERM = 15;   // credits a semester, for "semesters to go"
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

/**
 * Every semester after next, up to graduation: the ones you put classes in, plus enough empty ones
 * (and any gaps) to fit what's left at PER_TERM credits each.
 * -> { terms: [{ name, list, cr }], more (empty semesters when the plan's term can't be read), grad, toGo }
 */
function roadmap(reqs, plan, a) {
  const later = [];
  for (const r of reqs) {
    if (a.reqStates.get(r.id).state !== "later") continue;
    let t = later.find(x => sameTerm(x.name, r.term));
    if (!t) later.push(t = { name: r.term, list: [] });
    t.list.push(r);
  }
  const left = reqs.filter(r => { const s = a.reqStates.get(r.id).state; return s === "ready" || s === "locked"; });
  // no requirements yet: still lay out the next few semesters so there's somewhere to plan
  let extra = reqs.length ? Math.ceil(left.reduce((n, r) => n + (+r.credits || 0), 0) / PER_TERM) : 3;
  const readable = later.filter(t => termKey(t.name) !== Infinity), odd = later.filter(t => termKey(t.name) === Infinity);
  let names = [], more = 0;
  if (termKey(plan.term) !== Infinity) {
    const cands = [];
    for (let t = plan.term, i = 0; i < 16; i++) cands.push(t = termAfter(t));
    const all = [...cands, ...readable.map(t => t.name).filter(n => !cands.some(c => sameTerm(c, n)))].sort((x, y) => termKey(x) - termKey(y));
    const lastNamed = Math.max(-Infinity, ...readable.map(t => termKey(t.name)));
    for (const n of all) {
      const has = readable.find(t => sameTerm(t.name, n));
      if (has) names.push(has.name);
      else if (extra > 0) { names.push(n); extra--; }
      else if (termKey(n) < lastNamed) names.push(n);   // an empty gap before a planned semester
    }
  } else {
    names = readable.sort((x, y) => termKey(x.name) - termKey(y.name)).map(t => t.name);
    more = extra;
  }
  names.push(...odd.map(t => t.name));
  const terms = names.map(name => {
    const list = (later.find(t => t.name === name) || { list: [] }).list;
    return { name, list, cr: list.reduce((n, r) => n + (+r.credits || 0), 0) };
  });
  const lastReadable = [...names].reverse().find(n => termKey(n) !== Infinity);
  return { terms, more, grad: more ? "" : lastReadable || (termKey(plan.term) !== Infinity ? plan.term : ""), toGo: (plan.term || plan.courses.length ? 1 : 0) + terms.length + more };
}

/* ---------- autopilot ---------- */
export const RULES = {
  grad: { q: "Graduate by", opts: null },   // "" = whenever, else a semester name ("Spring 2029")
  load: { q: "Credits each semester", opts: [["12-14", "12–14"], ["15-17", "15–17"], ["18+", "18+"]] },
  early: { q: "Earliest class", opts: [["any", "Any time"], ["9", "After 9"], ["10", "After 10"]] },
  fri: { q: "Fridays", opts: [["normal", "Normal"], ["noon", "Done by noon"], ["off", "Off"]] },
  summer: { q: "Summer classes", opts: [["no", "No"], ["yes", "Yes"]] },
  hard: { q: "Hard classes", opts: [["spread", "Spread them out"], ["fast", "Get them over with"]] },
};
const RULE_DEFAULTS = { grad: "", load: "15-17", early: "any", fri: "normal", summer: "no", hard: "spread" };
const rulesOf = p => ({ ...RULE_DEFAULTS, ...(p.rules || {}) });
const CAP = { "12-14": 14, "15-17": 17, "18+": 19 };
/** The semester you register for next: in the fall it's spring, the rest of the year it's fall. */
export function nextTermName(now = new Date()) { return now.getMonth() >= 8 ? `Spring ${now.getFullYear() + 1}` : `Fall ${now.getFullYear()}`; }
/** Spring -> Summer -> Fall when summers count, else Spring -> Fall. */
function stepTerm(t, summer) { const p = parseTerm(t); return summer && p && p.season === "spring" ? `Summer ${p.year}` : termAfter(t); }
/** 300-level and up counts as hard: "CS 35400" -> 3, "CS 354" -> 3. */
const level = code => { const m = String(code).match(/\s[A-Z]?(\d)\d{2}/); return m ? +m[1] : 0; };

/**
 * Lay every class you still need into semesters, by your rules. Classes already in next semester's plan
 * and ones you set a semester for stay where they are; the rest go in as soon as their prerequisites are
 * met, the ones that unlock the most first.
 * -> { terms: [{ name, list: [{ code, name, credits, id, fixed }], cr }], grad, onTrack (null when "whenever"), news (classes it would move) }
 */
export function autopilot(reqs, plan, a, rules) {
  const first = termKey(plan.term) !== Infinity ? plan.term : nextTermName();
  const cap = CAP[rules.load] || 17, hardCap = rules.hard === "spread" ? 2 : 9, summer = rules.summer === "yes";
  const onList = new Set(reqs.map(r => norm(r.code)));
  const when = new Map();   // code -> semester index (-1 = done or taking)
  for (const r of reqs) { const s = a.reqStates.get(r.id).state; if (s === "done" || s === "taking") when.set(norm(r.code), -1); }
  const names = [first];
  for (let i = 1; i < 16; i++) names.push(stepTerm(names[i - 1], summer));
  const terms = names.map(name => ({ name, list: [], cr: 0, hard: 0 }));
  const add = (i, x) => { const t = terms[i]; t.list.push(x); t.cr += +x.credits || 0; if (level(x.code) >= 3) t.hard++; when.set(norm(x.code), i); };
  for (const c of plan.courses) if (!when.has(norm(c.code))) add(0, { code: c.code, name: c.name, credits: +c.credits || 0, fixed: true });
  let left = [];
  for (const r of reqs) {
    if (when.has(norm(r.code))) continue;
    const i = r.term ? names.findIndex(n => sameTerm(n, r.term)) : -1;
    if (i > 0 && a.reqStates.get(r.id).state === "later") add(i, { code: r.code, name: r.name, credits: +r.credits || 0, id: r.id, fixed: true });
    else left.push(r);
  }
  // how many classes wait on this one, all the way down
  const deps = new Map(), memo = new Map();
  for (const r of left) for (const p of r.prereqs) for (const c of choices(p)) { const k = norm(c); deps.set(k, [...(deps.get(k) || []), norm(r.code)]); }
  const weight = (k, seen = new Set()) => { if (memo.has(k)) return memo.get(k); if (seen.has(k)) return 0; seen.add(k); const w = (deps.get(k) || []).reduce((n, d) => n + 1 + weight(d, seen), 0); memo.set(k, w); return w; };
  left.sort((x, y) => weight(norm(y.code)) - weight(norm(x.code)) || (x.order ?? 0) - (y.order ?? 0));
  const ready = (r, i) => r.prereqs.every(p => choices(p).some(c => { const k = norm(c); return !onList.has(k) || (when.has(k) && when.get(k) < i); }));
  for (let i = 0; i < terms.length && left.length; i++) {
    const t = terms[i], room = parseTerm(t.name)?.season === "summer" ? 7 : cap;
    for (const r of [...left]) {
      const cr = +r.credits || 0;
      if (!ready(r, i) || (t.cr && t.cr + cr > room) || (level(r.code) >= 3 && t.hard >= hardCap)) continue;
      add(i, { code: r.code, name: r.name, credits: cr, id: r.id, fixed: false });
      left = left.filter(x => x !== r);
    }
    if (!t.list.length && left.length && !terms.slice(i + 1).some(x => x.list.length)) {   // stuck on a prerequisite loop: take the next one anyway
      const r = left.shift(); add(i, { code: r.code, name: r.name, credits: +r.credits || 0, id: r.id, fixed: false });
    }
  }
  const used = terms.filter(t => t.list.length);
  const last = used.length ? used[used.length - 1].name : "";
  const keep = terms.slice(0, terms.indexOf(used[used.length - 1]) + 1);
  return { terms: keep, grad: last, unplaced: left.length, onTrack: rules.grad && last ? termKey(last) <= termKey(rules.grad) : null,
    news: keep.flatMap((t, i) => t.list.filter(x => !x.fixed).map(x => ({ ...x, term: t.name, next: i === 0 }))) };
}

/** "Spring 2029" -> "May 2029", "Fall 2028" -> "Dec 2028" */
const gradLabel = t => { const p = parseTerm(t); return p ? `${{ spring: "May", summer: "Aug", fall: "Dec", winter: "Jan" }[p.season]} ${p.year}` : t; };

/** Every way to take next semester's classes with no overlaps, best fit for your rules first (at most 3). */
export function schedules(courses, rules) {
  const opts = courses.map(c => (c.sections && c.sections.length ? c.sections : [{ id: "", name: "", meetings: c.meetings || [] }]));
  if (!opts.some(o => o.length > 1)) return [];
  const early = rules.early === "any" ? 0 : +rules.early * 60;
  const out = [];
  let tried = 0;
  const walk = (i, pick, slots) => {
    if (tried > 20000) return;
    if (i === opts.length) { tried++; out.push({ pick: [...pick], slots }); return; }
    for (const s of opts[i]) {
      const mine = (s.meetings || []).filter(m => m.days && m.start && m.end).map(m => ({ days: m.days, s: toMin(m.start), e: toMin(m.end) }));
      if (mine.some(x => slots.some(y => [...x.days].some(d => y.days.includes(d)) && x.s < y.e && y.s < x.e))) continue;
      pick.push(s); walk(i + 1, pick, [...slots, ...mine]); pick.pop();
    }
  };
  walk(0, [], []);
  const score = o => o.slots.reduce((n, x) => n
    + (early && x.s < early ? 100 : 0)
    + (x.days.includes("F") ? (rules.fri === "off" ? 100 : rules.fri === "noon" && x.e > 12 * 60 ? 60 : 0) : 0)
    + (x.e > 17 * 60 ? 8 : 0), 0) + gaps(o.slots) / 30;
  return out.map(o => ({ ...o, score: score(o) })).sort((x, y) => x.score - y.score).slice(0, 3).map(o => ({ ...o, facts: factsOf(o.slots, rules) }));
}
/** Minutes of waiting between classes over the week. */
function gaps(slots) {
  let n = 0;
  for (const d of "MTWRF") {
    const day = slots.filter(x => x.days.includes(d)).sort((x, y) => x.s - y.s);
    for (let i = 1; i < day.length; i++) n += Math.max(0, day[i].s - day[i - 1].e);
  }
  return n;
}
function factsOf(slots, rules) {
  const clock = m => fmtTime(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  const first = Math.min(...slots.map(x => x.s)), fri = slots.filter(x => x.days.includes("F")), last = Math.max(...slots.map(x => x.e));
  const early = rules.early === "any" ? 0 : +rules.early * 60;
  const out = [];
  if (slots.length) out.push({ ok: !early || first >= early, t: `Starts ${clock(first)} at the earliest` });
  out.push(fri.length ? { ok: rules.fri === "normal" || (rules.fri === "noon" && Math.max(...fri.map(x => x.e)) <= 12 * 60), t: `Friday done ${clock(Math.max(...fri.map(x => x.e)))}` } : { ok: true, t: "Fridays off" });
  if (slots.length) out.push({ ok: last <= 17 * 60, t: `Latest class ends ${clock(last)}` });
  return out;
}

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
  later: { chip: "", tone: "" },   // shows its semester instead
};
let allOpen = false;   // the full requirements list under the roadmap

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
    const warn = c.already ? "Already done" : c.takingNow ? "You're taking it now" : c.missing.length ? `Needs ${c.missing.join(", ")} first` : "";
    const inClash = cl.some(x => x.a.course.id === c.id || x.b.course.id === c.id);
    const sub = [c.req && c.req.group, meetLine(c) || (c.sections && c.sections.length ? plural(c.sections.length, "section") + " to pick from" : "No section times yet")].filter(Boolean).join(" · ");
    const abbr = (c.code.match(/^[A-Z]+/) || ["?"])[0].slice(0, 2);
    return `<div class="rg-pc${warn ? " warn" : ""}" data-cid="${esc(c.id)}">
      <span class="rg-av" style="--c:${COLORS[i % COLORS.length]}" aria-hidden="true">${esc(abbr)}</span>
      <button class="rg-pc-main" data-edit-course="${esc(c.id)}"><b>${esc(c.code)}${c.name ? ` <span class="rg-nm">${esc(c.name)}</span>` : ""}</b>
        <span class="rg-sub">${warn ? `<em>${esc(warn)}</em> · ` : ""}${esc(sub)}${inClash ? ` · <em>clashes</em>` : ""}</span></button>
      <span class="rg-cr">${credits(c.credits || 0)}</span>
      <button class="icon-btn" data-drop-course="${esc(c.id)}" aria-label="Take ${esc(c.code)} out of the plan">${svg("x")}</button>
    </div>`;
  }).join("");
  const clashText = cl.length ? `<div class="rg-alert">${svg("triangleAlert")}<span>${cl.map(x => `${esc(x.a.course.code)} and ${esc(x.b.course.code)} overlap on ${[...x.days].map(d => DAY_SHORT[d]).join(", ")}`).filter((v, i, arr) => arr.indexOf(v) === i).join(". ")}.</span></div>` : "";
  const reg = p.regOpens && !p.regDone ? `<span class="ak-chip orange rg-reg">${p.regOpens <= Date.now() ? "Registration is open" : `Registration ${esc(mdt(p.regOpens))}`}</span>` : "";
  return `<section class="ak-card rg-plan">
    <div class="rg-plan-h">
      <div class="rg-plan-t">
        <span class="rg-over">Next semester</span>
        <label class="rg-term"><span class="sr">Semester</span><input id="rg-term" value="${esc(p.term)}" placeholder="Name it (e.g. Spring 2027)" autocomplete="off"></label>
      </div>
      ${reg}${loadChip}
    </div>
    ${p.courses.length ? `<div class="rg-pcs">${rows}</div>` : `<div class="ap-empty"><b>No classes yet</b>Add the ones you want from your requirements, or type any class.</div>`}
    <div class="rg-add-row"><button class="ak-ghost" id="rg-add-course">${svg("plus")}Add a class</button><span class="ap-hint">Full-time is ${FULL_TIME}+ credits.</span></div>
    ${clashText}
    ${weekGrid(p.courses, cl)}
  </section>`;
}

/** Before any requirements: where "Still needed" goes, asking for the degree audit. */
function pasteCard() {
  return `<section class="rg-side">${label("Still needed")}<div class="ap-card rg-needs rg-ask">
    <b>Add your degree audit</b>
    <span>Claude reads it for you. Then this shows what's left, and the top shows how far along you are and when you graduate.</span>
    <div class="rg-req-acts"><button class="ak-solid" id="rg-paste">${svg("fileText")}Add my audit</button><button class="ak-ghost" id="rg-add-req">${svg("plus")}Add one</button></div>
  </div></section>`;
}

/** Credits for each requirement group: done, taking now, planned, and what's left to place. */
function needCard(reqs, a) {
  const groups = [];
  for (const r of reqs) {
    const g = r.group || "Other", cr = +r.credits || 0;
    let x = groups.find(y => y.name === g);
    if (!x) groups.push(x = { name: g, need: 0, done: 0, now: 0, plan: 0 });
    const s = a.reqStates.get(r.id).state;
    x.need += cr;
    if (s === "done") x.done += cr; else if (s === "taking") x.now += cr; else if (s !== "ready" && s !== "locked") x.plan += cr;
  }
  const w = (n, of) => `${of ? Math.round(n / of * 1000) / 10 : 0}%`;
  return `<section class="rg-side">${label("Credits by requirement")}<div class="ap-card rg-needs">
    ${groups.map(g => {
      const left = g.need - g.done - g.now - g.plan;
      return `<button class="rg-need" data-group="${esc(g.name)}">
        <span class="rg-need-t"><span class="grow">${esc(g.name)}</span><span class="rg-cr">${+(g.done + g.now + g.plan).toFixed(1)} of ${credits(g.need)}</span></span>
        <span class="rg-gbar" aria-hidden="true"><i style="width:${w(g.done, g.need)}"></i><i class="now" style="width:${w(g.now, g.need)}"></i><i class="plan" style="width:${w(g.plan, g.need)}"></i></span>
        <span class="rg-need-s${left > 0 ? "" : " ok"}">${left > 0 ? `${credits(left)} not placed yet` : g.done >= g.need ? "Done" : "All placed"}</span>
      </button>`;
    }).join("")}
    <div class="rg-key"><span><i></i>Done</span><span><i class="now"></i>Taking now</span><span><i class="plan"></i>Planned</span></div>
  </div></section>`;
}

/** Five day columns with each class as a block; slots = [{ days, s, e, n }] (n = which class, for its color). */
function miniWeek(slots) {
  const from = Math.min(8 * 60, ...slots.map(x => Math.floor(x.s / 60) * 60)), to = Math.max(18 * 60, ...slots.map(x => Math.ceil(x.e / 60) * 60)), span = to - from;
  return `<div class="rg-mini" aria-hidden="true">${[..."MTWRF"].map(d => `<div><span>${DAY_SHORT[d]}</span><div class="rg-mini-day">${slots.filter(x => x.days.includes(d))
    .map(x => `<i style="top:${((x.s - from) / span * 100).toFixed(1)}%;height:${((x.e - x.s) / span * 100).toFixed(1)}%;background:${COLORS[x.n % COLORS.length]}"></i>`).join("")}</div></div>`).join("")}</div>`;
}

let lastSched = [];   // the schedule options on screen, for "Use this one"
/** Autopilot: your rules on the left; the plan to graduation and next semester's best schedules on the right. */
function autoCard(p, reqs, auto, rules) {
  const chip = (k, v, t) => `<button type="button" data-rule="${k}" data-val="${esc(v)}" aria-pressed="${rules[k] === v}">${esc(t)}</button>`;
  const first = termKey(p.term) !== Infinity ? p.term : nextTermName();
  const gradOpts = [];
  for (let t = first, i = 0; i < 10; i++, t = termAfter(t)) gradOpts.push(t);
  const ruleRows = Object.entries(RULES).map(([k, r]) => `<div class="rg-rule"><span>${r.q}</span>${k === "grad"
    ? `<select class="rg-grad" id="rg-grad" aria-label="Graduate by"><option value="">Whenever</option>${gradOpts.map(t => `<option value="${esc(t)}"${sameTerm(t, rules.grad) ? " selected" : ""}>${gradLabel(t)}</option>`).join("")}</select>`
    : `<div class="rg-opts" role="group" aria-label="${r.q}">${r.opts.map(([v, t]) => chip(k, v, t)).join("")}</div>`}</div>`).join("");
  let out;
  if (!reqs.length) {
    out = `<div class="rg-head"><span class="rg-over">Autopilot</span><h2>Add your degree audit and it lays out every semester to graduation.</h2></div>
      <div><button class="ak-solid" data-paste>${svg("fileText")}Add my audit</button></div>`;
  } else {
    const late = auto.onTrack === false, sems = auto.terms.length;
    const over = auto.onTrack === true ? `<span class="rg-over ok">On track</span>` : late ? `<span class="rg-over warn">A semester or more late</span>` : `<span class="rg-over">Autopilot</span>`;
    // late because of a prerequisite chain, not because the semesters are full?
    const lastT = auto.terms[auto.terms.length - 1], prevT = auto.terms[auto.terms.length - 2];
    let chain = "";
    if (late && prevT) for (const x of lastT.list) {
      const r = reqs.find(y => norm(y.code) === norm(x.code));
      const wait = r && r.prereqs.flatMap(choices).find(c => prevT.list.some(z => norm(z.code) === norm(c)));
      if (wait) { chain = `${x.code} has to wait for ${wait}, so it can't come sooner.`; break; }
    }
    const sub = late ? `That's after ${gradLabel(rules.grad)}. ${chain || "Allow more credits a semester or summer classes."}`
      : `${plural(sems, "semester")} to go${auto.unplaced ? ` · ${plural(auto.unplaced, "class")} couldn't fit` : ""}`;
    const path = auto.terms.map((t, i) => `<button class="rg-sem${i ? "" : " next"}" ${i ? `data-term="${esc(t.name)}"` : `data-goto-plan`}>
        <span class="rg-sem-h"><b>${esc(t.name)}</b><span>${credits(t.cr)}</span></span>
        <span class="rg-sem-l">${t.list.length ? t.list.map(x => x.fixed ? esc(x.code) : `<em>${esc(x.code)}</em>`).join(", ") : "Nothing yet"}</span>
      </button>`).join("");
    const nNew = auto.news.length;
    const apply = nNew ? `<div class="rg-apply"><button class="ak-solid" id="rg-apply">${svg("check")}Use this plan</button><span>Puts ${plural(nNew, "class")} in your semesters (the ones in <em>italics</em>). Change any of them after.</span></div>`
      : `<div class="rg-apply"><span>Every class has a semester. Change a rule and it plans again.</span></div>`;
    let sched = "";
    if (p.courses.length) {
      lastSched = schedules(p.courses, rules);
      const term = esc(p.term || "Next semester");
      if (lastSched.length) {
        sched = `<div class="rg-scheds"><div class="rg-scheds-h"><h3>${term} schedules</h3><button class="link-btn" id="rg-sections">Update section times</button></div><div class="rg-sched-grid">${lastSched.map((o, i) => {
          const using = o.pick.every((s, j) => p.courses[j].section === s.name && s.name);
          const slots = o.pick.flatMap((s, j) => (s.meetings || []).filter(m => m.days && m.start && m.end).map(m => ({ days: m.days, s: toMin(m.start), e: toMin(m.end), n: j })));
          return `<article class="rg-sched${i ? "" : " best"}">
            <div class="rg-sched-h"><b>Option ${"ABC"[i]}</b>${i ? "" : `<span class="ak-chip green">Best fit</span>`}</div>
            ${miniWeek(slots)}
            <ul>${o.facts.map(f => `<li class="${f.ok ? "ok" : "meh"}">${svg(f.ok ? "check" : "minus")}${esc(f.t)}</li>`).join("")}</ul>
            <span class="rg-sched-secs">${o.pick.map((s, j) => s.name ? `${esc(p.courses[j].code)} ${esc(s.name)}` : "").filter(Boolean).join(" · ")}</span>
            ${using ? `<span class="ak-chip purple rg-using">In your plan</span>` : `<button class="${i ? "ak-ghost" : "ak-solid"}" data-sched="${i}">Use this one</button>`}
          </article>`;
        }).join("")}</div></div>`;
      } else {
        sched = `<div class="rg-scheds rg-sched-ask"><b>Let Autopilot pick your sections</b><span>Paste your school's class search results for ${esc(p.courses.map(c => c.code).join(", "))}. Claude reads every section, then Autopilot shows the weeks that fit your rules best.</span>
          <div><button class="ak-ghost" id="rg-sections">${svg("clock")}Find section times</button></div></div>`;
      }
    }
    out = `<div class="rg-head">${over}<h2>You graduate ${esc(gradLabel(auto.grad) || "—")}.</h2><span class="rg-head-s">${esc(sub)}</span></div>
      <div class="rg-path">${path}</div>${apply}${sched}`;
  }
  return `<section class="rg-auto"><div class="rg-rules"><span class="rg-over">Your rules</span><h2>Tell it how you want your semesters. It plans every one.</h2>${ruleRows}</div>
    <div class="rg-auto-out">${out}</div></section>`;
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
    <div class="rg-req-acts"><button class="ak-solid" id="rg-paste">${svg("fileText")}Add my audit</button><button class="ak-ghost" id="rg-add-req">${svg("plus")}Add one</button></div>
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
    return `<div class="rg-grp" data-gname="${esc(g.name)}"><div class="rg-grp-h"><span>${esc(g.name)}</span><span>${gDone} of ${g.list.length}</span></div>
      <div class="ap-card">${list.map(r => {
        const st = a.reqStates.get(r.id), meta = STATE[st.state];
        const pre = r.prereqs.length ? (st.missing.length && st.state !== "done" && st.state !== "taking" ? `Needs ${st.missing.join(", ")}` : `After ${r.prereqs.join(", ")}`) : "";
        const canPlan = st.state === "ready" || st.state === "locked" || st.state === "later";
        const open = isOpenSlot(r), fills = r.slot && !open ? `Fills ${r.slot}` : "";
        const pick = r.slot && r.options && r.options.length && st.state !== "done" && st.state !== "taking"
          ? `<button class="ak-chip rg-pick-btn${open ? " blue" : ""}" data-pick="${esc(r.id)}">${open ? `Pick a class · ${r.options.length}` : "Change"}</button>` : "";
        return `<div class="ap-row rg-req ${st.state}${st.state === "done" ? " done" : ""}${open ? " slot" : ""}">
          <button class="ap-check" data-toggle="${esc(r.id)}" aria-label="${st.state === "done" ? "Not done" : "Mark done"}: ${esc(r.code)}">${svg("check")}</button>
          <button class="grow rg-req-main" data-edit-req="${esc(r.id)}"><span class="t">${esc(r.code)}${r.name ? ` <span class="rg-nm">${esc(r.name)}</span>` : ""}</span>
            <span class="s">${[credits(r.credits || 0), fills, open && !pick ? "Any class that counts" : "", pre].filter(Boolean).map(esc).join(" · ")}</span></button>
          ${pick}
          ${st.state === "later" ? `<span class="ak-chip">${esc(shortTerm(r.term))}</span>` : meta.chip ? `<span class="ak-chip ${meta.tone}">${meta.chip}</span>` : ""}
          ${canPlan ? `<button class="ak-circle rg-plan-btn" data-plan="${esc(r.id)}" aria-label="Plan ${esc(r.code)} for a semester" title="Plan it">${svg("plus")}</button>` : ""}
        </div>`;
      }).join("")}</div></div>`;
  }).join("");
  return `<details class="ak-card rg-reqs rg-all" id="rg-all"${allOpen ? " open" : ""}>
    <summary class="rg-all-h"><span class="grow"><b>All requirements</b><span>${credits(a.doneCr)} of ${credits(a.total)} done · check off, edit or plan each class</span></span>${svg("chevronRight")}</summary>
    <div class="rg-meter" role="img" aria-label="${pct}% of credits done, ${nowPct}% in progress"><i style="width:${pct}%"></i><i class="now" style="width:${nowPct}%"></i></div>
    <div class="rg-req-acts">
      <div class="ak-tabs" role="group" aria-label="Show">${[["all", "All"], ["ready", "Can take"], ["todo", "Left"], ["done", "Done"]].map(([k, t]) => `<button data-filter="${k}" aria-pressed="${filter === k}">${t} <span class="rg-n">${counts[k]}</span></button>`).join("")}</div>
      <span class="ap-spacer"></span>
      <button class="ak-circle" id="rg-req-more" aria-label="More">${svg("ellipsis")}</button>
    </div>
    ${body || `<div class="ap-empty"><b>Nothing here</b>${filter === "ready" ? "Every class left still needs something first." : "Try another filter."}</div>`}
  </details>`;
}

async function render() {
  if (!root) return;
  const now = Date.now();
  const [reqs, p, taking] = await Promise.all([loadReqs(), loadPlan(), takingNow()]);
  const a = analyze(reqs, p, taking), cl = clashes(p.courses);
  const st = $("#rg-status");
  const statusText = p.regOpens && !p.regDone ? (p.regOpens <= now ? "Registration is open" : `Opens ${inWhen(p.regOpens, now).replace("in ", "in ")}`) : p.courses.length ? `${plural(p.courses.length, "class")} planned` : "";
  if (st) { st.textContent = statusText; st.hidden = !statusText; }
  const road = roadmap(reqs, p, a), rules = rulesOf(p), auto = autopilot(reqs, p, a, rules);
  const y = $(".ap-scroll").scrollTop;
  $("#rg-body").innerHTML = `${autoCard(p, reqs, auto, rules)}
    <div class="rg-cols"><div class="rg-left" id="rg-plan-col">${planCard(p, a, cl)}</div>
    <div class="rg-right">${reqs.length ? needCard(reqs, a) : pasteCard()}${datesCard(p, now)}</div></div>
    ${reqs.length ? reqsCard(reqs, a) : ""}`;
  $(".ap-scroll").scrollTop = y;
  wire(reqs, p, road, auto);
}

/** A requirement you still have to pick a class for. */
const isOpenSlot = r => !!r.slot && norm(r.code) === norm(r.slot);

/** Where a requirement can go: next semester, a later one you've laid out, or one you type. */
function planMenu(btn, r, p, road) {
  const items = [];
  if (isOpenSlot(r) && r.options && r.options.length) items.push({ label: "Pick a class first…", icon: "check", run: () => pickSheet(r.id) });
  items.push({ label: `Next semester${p.term ? ` (${p.term})` : ""}`, icon: "plus", run: () => planNext(r) });
  for (const t of road.terms.slice(0, 5)) if (!sameTerm(t.name, r.term || "")) items.push({ label: t.name, icon: "calendar", run: () => setTerm(r, t.name) });
  if (r.term) items.push({ label: "Not planned yet", icon: "x", run: () => setTerm(r, "") });
  items.push({ label: "Another semester…", icon: "pencil", run: () => reqSheet(r.id, true) });
  popMenu(btn, items);
}
async function setTerm(r, term) {
  const { id, ...data } = r;
  await store.put(APP, id, { ...data, term });
  render();
}
async function planNext(r) {
  const q = await loadPlan();
  if (!q.courses.some(c => norm(c.code) === norm(r.code))) q.courses.push({ id: uid(), code: r.code, name: r.name || "", credits: +r.credits || 3, meetings: [] });
  await savePlan(q);
  if (r.term) { const { id, ...data } = r; await store.put(APP, id, { ...data, term: "" }); }
  render();
  if (ctx0 && ctx0.toast) ctx0.toast(`${r.code} added to ${q.term || "next semester"}. Tap it to add section times.`);
}

function wire(reqs, p, road, auto) {
  const on = (sel, ev, f) => root.querySelectorAll(sel).forEach(el => el.addEventListener(ev, f));
  const setRule = async (k, v) => { const q = await loadPlan(); q.rules = { ...rulesOf(q), [k]: v }; await savePlan(q); render(); };
  on("[data-rule]", "click", e => setRule(e.currentTarget.dataset.rule, e.currentTarget.dataset.val));
  const grad = $("#rg-grad"); if (grad) grad.onchange = () => setRule("grad", grad.value);
  on("[data-paste]", "click", pasteSheet);
  on("[data-goto-plan]", "click", () => $("#rg-plan-col").scrollIntoView({ behavior: "smooth", block: "start" }));
  const apply = $("#rg-apply");
  if (apply) apply.onclick = async () => {
    const q = await loadPlan();
    if (!q.term && auto.terms[0]) q.term = auto.terms[0].name;
    for (const x of auto.news) {
      const r = reqs.find(y => y.id === x.id);
      if (!r) continue;
      if (x.next) { if (!q.courses.some(c => norm(c.code) === norm(r.code))) q.courses.push({ id: uid(), code: r.code, name: r.name || "", credits: +r.credits || 3, meetings: [] }); }
      else { const { id, ...data } = r; await store.put(APP, id, { ...data, term: x.term }); }
    }
    await savePlan(q); render();
    if (ctx0 && ctx0.toast) ctx0.toast(`${plural(auto.news.length, "class")} planned through ${auto.grad}.`);
  };
  on("[data-sched]", "click", async e => {
    const o = lastSched[+e.currentTarget.dataset.sched]; if (!o) return;
    const q = await loadPlan();
    q.courses = q.courses.map((c, j) => o.pick[j] && o.pick[j].name ? { ...c, section: o.pick[j].name, meetings: o.pick[j].meetings.map(m => ({ ...m, id: uid() })) } : c);
    await savePlan(q); render();
    if (ctx0 && ctx0.toast) ctx0.toast("Sections set. Your week is below.");
  });
  const secs = $("#rg-sections"); if (secs) secs.onclick = sectionsSheet;
  const term = $("#rg-term");
  term.onchange = async () => {
    const q = await loadPlan(), name = term.value.trim();
    q.term = name;
    // classes you'd set aside for this semester move into the plan
    const moving = name ? reqs.filter(r => r.term && !r.done && sameTerm(r.term, name)) : [];
    for (const r of moving) {
      if (!q.courses.some(c => norm(c.code) === norm(r.code))) q.courses.push({ id: uid(), code: r.code, name: r.name || "", credits: +r.credits || 3, meetings: [] });
      const { id, ...data } = r;
      await store.put(APP, id, { ...data, term: "" });
    }
    await savePlan(q); render();
    if (moving.length && ctx0 && ctx0.toast) ctx0.toast(`${plural(moving.length, "class")} you set for ${name} moved into the plan.`);
  };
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
  on("[data-plan]", "click", e => {
    const r = reqs.find(x => x.id === e.currentTarget.dataset.plan); if (!r) return;
    planMenu(e.currentTarget, r, p, road);
  });
  on("[data-term]", "click", e => termSheet(e.currentTarget.dataset.term));
  on("[data-pick]", "click", e => pickSheet(e.currentTarget.dataset.pick));
  const all = $("#rg-all");
  if (all) all.addEventListener("toggle", () => { allOpen = all.open; });
  on("[data-group]", "click", e => {
    if (!all) return;
    const name = e.currentTarget.dataset.group;
    if (filter !== "all" && filter !== "todo") { filter = "todo"; }
    allOpen = true;
    render().then(() => { const g = [...root.querySelectorAll("[data-gname]")].find(x => x.dataset.gname === name); (g || $("#rg-all")).scrollIntoView({ behavior: "smooth", block: "start" }); });
  });
  const paste = $("#rg-paste"); if (paste) paste.onclick = pasteSheet;
  const add = $("#rg-add-req"); if (add) add.onclick = () => reqSheet(null);
  const more = $("#rg-req-more");
  if (more) more.onclick = () => popMenu(more, [
    { label: "Update from my audit", icon: "fileText", run: pasteSheet },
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

async function reqSheet(id, focusTerm) {
  const reqs = await loadReqs(), r = id ? reqs.find(x => x.id === id) : null;
  const groups = [...new Set(reqs.map(x => x.group).filter(Boolean))];
  const p = await loadPlan(), terms = [];
  for (let t = p.term, i = 0; i < 8 && termKey(t) !== Infinity; i++) terms.push(t = termAfter(t));
  for (const x of reqs) if (x.term && !terms.some(t => sameTerm(t, x.term))) terms.push(x.term);
  sheet(`<h2>${r ? esc(r.code) : "Add a class"}</h2>
    <div class="rg-two"><label>Code<input class="field" name="code" value="${esc(r ? r.code : "")}" placeholder="CS 25100" required ${focusTerm ? "" : "autofocus"}></label>
    <label>Credits<input class="field" name="credits" type="number" min="0" max="12" step="0.5" value="${esc(r ? r.credits : 3)}"></label></div>
    <label>Name<input class="field" name="name" value="${esc(r ? r.name : "")}" placeholder="Data Structures and Algorithms"></label>
    <label>Group<input class="field" name="group" value="${esc(r ? r.group : groups[0] || "")}" list="rg-groups" placeholder="CS core"><datalist id="rg-groups">${groups.map(g => `<option value="${esc(g)}">`).join("")}</datalist></label>
    <label>Take after<input class="field" name="prereqs" value="${esc(r ? r.prereqs.join(", ") : "")}" placeholder="CS 18200, MA 16100 or MA 16500"></label>
    <label>Plan for<input class="field" name="term" value="${esc(r && r.term || "")}" list="rg-terms" placeholder="A semester after next, like ${esc(terms[1] || "Spring 2028")}" ${focusTerm ? "autofocus" : ""}><datalist id="rg-terms">${terms.map(t => `<option value="${esc(t)}">`).join("")}</datalist></label>
    <p class="ap-err" data-err></p>
    <div class="acts">${r ? `<button type="button" class="pill-btn danger" data-del>Delete</button>` : "<span></span>"}<span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const code = cleanCode(f.code.value);
    if (!code) { f.querySelector("[data-err]").textContent = "Use a course code like CS 25100."; return false; }
    if (reqs.some(x => x.id !== id && norm(x.code) === norm(code))) { f.querySelector("[data-err]").textContent = `${code} is already on your list.`; return false; }
    let term = f.term.value.trim();
    const pt = parseTerm(term);
    if (pt) term = termName(pt);
    const data = { code, name: f.name.value.trim(), credits: Math.max(0, +f.credits.value || 0), group: f.group.value.trim(), prereqs: prereqsIn(f.prereqs.value, code), done: r ? !!r.done : false, order: r && r.order != null ? r.order : nextOrder(reqs), term: "" };
    if (r && r.taking) data.taking = true;
    if (r && r.slot) { data.slot = r.slot; data.options = r.options || []; }
    if (term && p.term && sameTerm(term, p.term)) {   // that's next semester: it goes in the plan
      if (!p.courses.some(c => norm(c.code) === norm(code))) p.courses.push({ id: uid(), code, name: data.name, credits: data.credits, meetings: [] });
      await savePlan(p);
    } else data.term = term;
    await store.put(APP, r ? r.id : `r-${uid()}`, data);
  },
  (f, close) => {
    const del = f.querySelector("[data-del]");
    if (del) del.onclick = async () => { close(); if (await ask(`Delete ${r.code}?`, "It comes off your requirements list.")) { await store.remove(APP, r.id); render(); } };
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
/** Set the class a slot is filled with, and rename it in next semester's plan if it's there. */
async function fillSlot(r, code, name) {
  const { id, ...data } = r;
  await store.put(APP, id, { ...data, code, name });
  const p = await loadPlan(), c = p.courses.find(x => norm(x.code) === norm(r.code));
  if (c) { c.code = code; c.name = name || ""; await savePlan(p); }
}

/** Pick which requirements go in a semester after next. */
async function termSheet(name) {
  const [reqs, p, taking] = await Promise.all([loadReqs(), loadPlan(), takingNow()]);
  const a = analyze(reqs, p, taking);
  const pick = reqs.filter(r => { const s = a.reqStates.get(r.id).state; return s === "ready" || s === "locked" || (s === "later" && sameTerm(r.term, name)); });
  const others = reqs.filter(r => a.reqStates.get(r.id).state === "later" && !sameTerm(r.term, name)).length;
  const row = r => {
    const st = a.reqStates.get(r.id), on = st.state === "later";
    return `<label class="rg-pick"><input type="checkbox" name="pick" value="${esc(r.id)}" data-cr="${+r.credits || 0}" ${on ? "checked" : ""}>
      <span class="grow"><b>${esc(r.code)}${r.name ? ` <span class="rg-nm">${esc(r.name)}</span>` : ""}</b>
      <span>${[r.group, credits(r.credits || 0), st.missing.length ? `needs ${st.missing.join(", ")}` : ""].filter(Boolean).map(esc).join(" · ")}</span></span></label>`;
  };
  sheet(`<h2>${esc(name)}</h2>
    <p class="ap-hint">Check the classes you'd take this semester.${others ? ` ${plural(others, "class")} set for other semesters aren't shown.` : ""}</p>
    ${pick.length ? `<div class="rg-picks">${pick.map(row).join("")}</div>` : reqs.length ? `<div class="ap-empty"><b>Nothing left to plan</b>Every class on your list is done, in progress or set for a semester.</div>`
      : `<div class="ap-empty"><b>Add your degree audit first</b>Then you can pick classes for ${esc(name)} here.</div>`}
    <div class="acts"><span class="ap-hint" data-sum></span><span class="rg-acts-r"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn">Save</button></span></div>`,
  async f => {
    const on = new Set([...f.querySelectorAll("[name=pick]:checked")].map(x => x.value));
    for (const r of pick) {
      const want = on.has(r.id), has = !!r.term && sameTerm(r.term, name);
      if (want === has) continue;
      const { id, ...data } = r;
      await store.put(APP, id, { ...data, term: want ? name : "" });
    }
  },
  f => {
    const sum = () => { const cr = [...f.querySelectorAll("[name=pick]:checked")].reduce((n, x) => n + +x.dataset.cr, 0); f.querySelector("[data-sum]").textContent = credits(cr); };
    f.addEventListener("change", sum); sum();
  });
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

/** Every section of next semester's classes, read by Claude from your school's class search. */
async function sectionsSheet() {
  const p = await loadPlan();
  if (!p.courses.length) return;
  sheet(`<h2>Section times</h2>
    <ol class="rg-steps">
      <li><span><b>Search your classes on the registration site.</b> Look up ${esc(p.courses.map(c => c.code).join(", "))} for ${esc(p.term || "next semester")}. Copy the results, or take screenshots.</span></li>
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
    const q = await loadPlan();
    let n = 0;
    q.courses = q.courses.map(c => { const s = got.get(norm(c.code)); if (!s) return c; n++; return { ...c, sections: s, section: "" }; });
    await savePlan(q);
    if (ctx0 && ctx0.toast) ctx0.toast(`Sections for ${plural(n, "class")}. Pick a schedule up top.`);
  },
  f => {
    const prev = f.querySelector("[data-preview]"), go = f.querySelector("[data-go]");
    f.text.addEventListener("input", () => {
      const got = parseSections(f.text.value);
      if (!got) { go.disabled = true; prev.innerHTML = f.text.value.trim() ? `<span class="ap-err">Paste Claude's whole answer, starting with GOOSEOS SECTIONS.</span>` : ""; return; }
      const rows = p.courses.map(c => { const s = got.get(norm(c.code)); return `<span class="${s ? "" : "done"}"><b>${esc(c.code)}</b><em>${s ? plural(s.length, "section option") : "Not in the answer: keeps the times you typed"}</em></span>`; }).join("");
      go.disabled = !p.courses.some(c => got.has(norm(c.code)));
      prev.innerHTML = `<div class="rg-prev-list">${rows}</div>`;
    });
    f.querySelector("[data-claude]").onclick = async () => {
      const [{ copyText }, { claudeUrl }] = await Promise.all([import("../milestones/workspace.js"), import("../milestones/prompts.js")]);
      const prompt = sectionsPrompt(p.term, p.courses), ok = await copyText(prompt);
      openOutside(claudeUrl(prompt));
      if (ctx0 && ctx0.toast) ctx0.toast(ok ? "Prompt copied. Paste the class search results under it in Claude." : "Couldn't copy the prompt.");
      f.text.focus();
    };
  });
}

/** Swap the requirements list for the audit's. Classes on both keep their id and any semester you picked. */
async function importAudit(reqs, audit) {
  const have = new Map(reqs.map(r => [norm(r.code), r])), keep = new Set();
  const picked = new Map(reqs.filter(r => r.slot && !isOpenSlot(r)).map(r => [norm(r.slot), r]));   // slots you already chose a class for
  const inAudit = new Set(audit.list.map(g => norm(g.code)));
  let order = 0;
  for (const g of audit.list) {
    const was = g.slot && picked.get(norm(g.slot));
    if (was && !g.done && !g.taking && !inAudit.has(norm(was.code))) { g.code = was.code; g.name = was.name; }
    const old = have.get(norm(g.code)), id = old && !keep.has(old.id) ? old.id : `r-${uid()}`;
    keep.add(id);
    await store.put(APP, id, { ...g, prereqs: g.prereqs.length ? g.prereqs : old ? old.prereqs : [], order: order++,
      term: old && old.term && !g.done && !g.taking ? old.term : "" });
  }
  for (const r of reqs) if (!keep.has(r.id)) await store.remove(APP, r.id);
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
    const same = c && norm(c.code) === norm(code);   // a renamed class drops the old class's sections
    const data = { ...(same ? { sections: c.sections, section: c.section } : {}), id: c ? c.id : uid(), code, name: f.name.value.trim() || (req ? req.name : ""), credits: Math.max(0, +f.credits.value || 0),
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
