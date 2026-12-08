// Milestones planning: turn a template + due date into dated steps, and re-plan
// unfinished steps. Rules:
//   - Steps sit at a share of the time left (a template's `at`, 0..1).
//   - Blocked days (default Fri + Sat) are skipped when there are other days to use.
//   - A step's time is 8 PM on its day, or earlier on the due day, and never after the due time.

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DEFAULT_BLOCKED = [5, 6]; // Fri, Sat
const STEP_HOUR = 20;

export const TEMPLATES = {
  project: { label: "CS project", steps: [
    { title: "Read the spec and set up the repo", at: 0.05, estMin: 45 },
    { title: "Get the first test passing", at: 0.25, estMin: 60 },
    { title: "Core features working", at: 0.55, estMin: 120 },
    { title: "Edge cases and tests", at: 0.8, estMin: 90 },
    { title: "Submit early", at: 0.95, estMin: 30 },
  ] },
  paper: { label: "Paper", steps: [
    { title: "Pick the topic", at: 0.05, estMin: 30 },
    { title: "Find sources", at: 0.2, estMin: 60 },
    { title: "Outline", at: 0.35, estMin: 45 },
    { title: "Full draft", at: 0.6, estMin: 120 },
    { title: "Revise", at: 0.85, estMin: 60 },
    { title: "Citations and submit", at: 0.95, estMin: 30 },
  ] },
  exam: { label: "Exam", steps: [] },        // built from the topics you list
  presentation: { label: "Presentation", steps: [
    { title: "Outline", at: 0.15, estMin: 30 },
    { title: "Make the slides", at: 0.5, estMin: 90 },
    { title: "Practice run 1", at: 0.75, estMin: 30 },
    { title: "Practice run 2", at: 0.92, estMin: 30 },
  ] },
  application: { label: "Application", steps: [
    { title: "Tweak the resume", at: 0.1, estMin: 45 },
    { title: "Apply", at: 0.3, estMin: 30 },
    { title: "Online assessment", at: 0.6, estMin: 90 },
    { title: "Follow up", at: 0.95, estMin: 15 },
  ] },
  custom: { label: "Custom", steps: [] },   // your own steps, spaced evenly
};

const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };

/** Days a step can land on, from `from` up to the due date, minus blocked days (unless that leaves nothing). */
export function availableDays(from, due, blocked = DEFAULT_BLOCKED) {
  const days = [];
  const first = startOfDay(from), last = startOfDay(due);
  // a step on the due day only makes sense if the due time leaves room (due at 9 AM → use the day before)
  const dueDate = new Date(due);
  const useDueDay = dueDate.getHours() >= 12;
  for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
    if (+d === +last && !useDueDay && +first !== +last) continue;
    days.push(new Date(d));
  }
  const open = days.filter(d => !blocked.includes(d.getDay()));
  return open.length ? open : days.length ? days : [startOfDay(from)];
}

/** Time for a step on a given day: 8 PM, pulled earlier if it would land after the due time. */
function stepTime(day, due, from) {
  const t = new Date(day); t.setHours(STEP_HOUR, 0, 0, 0);
  let ms = +t;
  if (ms > due - 60 * 60e3) ms = due - 60 * 60e3;   // at least an hour before it's due
  if (ms < from) ms = Math.min(from + 30 * 60e3, due); // never in the past
  return Math.min(ms, due);
}

/** Place steps (each with `at` 0..1) between `from` and `due`. Returns new step objects with `date`. */
export function placeSteps(steps, from, due, blocked = DEFAULT_BLOCKED) {
  const days = availableDays(from, due, blocked);
  const n = days.length;
  let prev = 0;
  return steps.map(s => {
    let idx = Math.round(Math.max(0, Math.min(1, s.at)) * (n - 1));
    idx = Math.max(idx, prev); prev = idx;          // keep the order
    return { ...s, date: stepTime(days[idx], due, from) };
  });
}

/* ---------- exams ----------
   Study sessions spread out, then a final review the night before. With units listed
   ("Functions", "Rate of change"), every unit is its own study step ("Review Functions"). With more units than
   evenings, units share an evening, back to back. Without units, 1 to 3 open sessions.
   A unit can be light (one 30 min step) or heavy (two steps on different days, part 1 and 2).
   Big exams (opts.group, or on their own with more than SIMPLE_OVER units) put the units into bigger steps instead,
   each listing what it covers: { kind: "study", units: [unit lines, like "Derivatives (heavy)"] }.
     group "sessions": a few review sessions of about two hours, cut where a chapter ends when it can
     group "chapters": one step per chapter (a long chapter gets two or more nights)
     group "lessons":  one step per unit, as above
   Units can sit under chapter headings in the units box: a line like "# Trigonometry" starts a chapter.
   Steps are named after their chapters ("Trigonometry, part 1"), or "Lessons 1–11" without chapters.
   (Older saved plans may still have the longer kinds: gather, first, quiz, practice,
   mistakes, cheat, night, again. Those keep working.) */
const at8 = (day, h = STEP_HOUR) => { const t = new Date(day); t.setHours(h, 0, 0, 0); return +t; };
export const UNIT_MIN = 60;
/** More units than this and an exam plan is simple, unless you pick otherwise. */
export const SIMPLE_OVER = 5;
// How big a unit is, written after it in the units box: "Derivatives (heavy)".
// Light is one short step, normal one hour, heavy two one-hour steps on different days.
export const SIZES = ["light", "normal", "heavy"];
const SIZE_RE = /\s*[([]\s*(light|small|easy|normal|medium|heavy|big|hard)\s*[)\]]\s*$/i;
const sizeWord = w => /light|small|easy/i.test(w) ? "light" : /heavy|big|hard/i.test(w) ? "heavy" : "normal";
/** A chapter heading in the units box: "# Trigonometry" (or "## Trigonometry:"). */
const HEADING = /^\s*#+\s*(.+?)\s*:?\s*$/;
/** Units from typed text: one per line (or comma separated), no repeats. [{ title, size, chapter? }] */
export function unitList(text) {
  const seen = new Set(), out = [];
  let chapter = "";
  for (const line of String(text || "").split("\n")) {
    const h = line.match(HEADING);
    if (h) { chapter = h[1].trim(); continue; }
    for (const raw of line.split(",")) {
      let t = raw.trim().replace(/^[-•*\d.)\s]+/, "").trim(), size = "normal";
      const m = t.match(SIZE_RE);
      if (m) { size = sizeWord(m[1]); t = t.slice(0, m.index).trim(); }
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase()); out.push({ title: t, size, ...(chapter ? { chapter } : {}) });
    }
  }
  return out;
}
/** Back to units box text, with the chapter headings. */
export function unitText(units) {
  const out = []; let ch = "";
  for (const u of units) { if ((u.chapter || "") !== ch) { ch = u.chapter || ""; if (ch) out.push(`# ${ch}`); } out.push(unitLine(u)); }
  return out.join("\n");
}
/** Ways to put a big exam's units on the plan. */
export const GROUPS = { sessions: "Review sessions", chapters: "One per chapter", lessons: "One per lesson" };
export const unitsFrom = text => unitList(text).map(u => u.title);
/** The unit names in a list of unit lines ("Derivatives (heavy)" → "Derivatives"). */
export const unitNames = lines => (lines || []).filter(l => !/^\s*#/.test(l)).map(l => (unitList(l)[0] || { title: String(l) }).title);
/** One line of the units box, with its size if it isn't normal. */
export const unitLine = u => u.size && u.size !== "normal" ? `${u.title} (${u.size})` : u.title;
/** Set the size of one unit in the units box text, keeping the other lines as typed. */
export function setUnitSize(text, title, size) {
  return String(text || "").split("\n").map(l => {
    const [u] = unitList(l);
    return u && u.title.toLowerCase() === String(title).toLowerCase() ? unitLine({ title: u.title, size }) : l;
  }).join("\n");
}

/** How a plan with these units is grouped when you haven't picked: one step each, or sessions past SIMPLE_OVER. */
export const groupFor = (n, { group, simple } = {}) => group || (simple === true ? "sessions" : simple === false ? "lessons" : n > SIMPLE_OVER ? "sessions" : "lessons");
/** Exam steps with dates. opts: { topics: [] (the units: names, or { title, size, chapter }), group, simple (older: true = sessions) } */
export function examPlan(from, due, blocked = DEFAULT_BLOCKED, { topics = [], simple, group } = {}) {
  // a heavy unit is two sessions: learn it, then come back to it another day
  const seen = new Set(), ts = [];
  for (const t of topics) {
    const u = typeof t === "string" ? { title: t.trim(), size: "normal" } : { title: String(t.title || "").trim(), size: t.size || "normal", ...(t.chapter ? { chapter: t.chapter } : {}) };
    if (!u.title || seen.has(u.title.toLowerCase())) continue;
    seen.add(u.title.toLowerCase());
    if (u.size === "heavy") ts.push({ ...u, part: 1 }, { ...u, part: 2 });
    else ts.push(u);
  }
  const units = ts.filter(u => u.part !== 2).map(({ part, ...u }) => u);
  const how = groupFor(units.length, { group, simple });
  if (how !== "lessons" && units.length > 1) return simplePlan(from, due, blocked, units, how);
  // part 2 of a heavy unit goes after every first pass, so the two land on different days
  ts.sort((a, b) => (a.part === 2) - (b.part === 2));
  const nightBefore = startOfDay(due - 864e5);
  // working days: everything before the night before (or just today if the exam is tomorrow).
  // With under 3 open days, skipped days (Fri/Sat) get used too: it's crunch time.
  const before = b => availableDays(from, due, b).filter(d => +d < +nightBefore);
  let days = before(blocked);
  if (days.length < 3) { const all = before([]); if (all.length > days.length) days = all; }
  if (!days.length) days = [startOfDay(from)];
  const n = days.length;
  const when = i => stepTime(days[Math.max(0, Math.min(n - 1, i))], due, from);
  const out = [];
  const add = (s, date) => out.push({ estMin: 45, ...s, date });

  // how many sessions: one per unit, or by how much time there is
  const k = ts.length || (n >= 6 ? 3 : n >= 3 ? 2 : 1);
  // spread them out: first one soon, last one a day or so before the final review
  const at = i => k === 1 ? Math.floor((n - 1) / 2) : Math.round(i * (n - 1) / (k - 1));
  for (let i = 0; i < k; i++) add(ts.length
    ? { title: ts[i].part ? `Review ${ts[i].title} (part ${ts[i].part})` : `Review ${ts[i].title}`, estMin: ts[i].size === "light" ? 30 : UNIT_MIN,
      kind: "study", topic: ts[i].title, ...(ts[i].part ? { part: ts[i].part } : {}) }
    : { title: k === 1 ? "Study" : `Study (${i + 1} of ${k})`, estMin: 60, kind: "study" }, when(at(i)));
  // the night before (never in the past, never after the exam)
  const t = at8(nightBefore);
  add({ title: "Final review", estMin: 45, kind: "review" }, t > from ? Math.min(t, due - 3600e3) : Math.min(from + 30 * 60e3, due));
  return chainDays(out, from, due);
}

// reviewing a lesson you've already been taught, in a bigger step: about 15 minutes (10 light, 30 heavy)
const revMin = u => u.size === "light" ? 10 : u.size === "heavy" ? 30 : 15;
const minsOf = run => run.reduce((t, u) => t + revMin(u), 0);
/** Split units, in order, into k runs of about the same time. Prefers to end a run where a chapter ends. */
function cutRuns(units, k) {
  const runs = [];
  let i = 0;
  for (let j = 0; j < k; j++) {
    const runsLeft = k - j, goal = minsOf(units.slice(i)) / runsLeft;
    const run = [units[i++]];
    let mins = revMin(run[0]);
    // leave at least one unit for every run still to come
    while (units.length - i > runsLeft - 1) {
      const u = units[i], prev = units[i - 1], newCh = !!u.chapter && u.chapter !== prev.chapter;
      if (j === k - 1) { mins += revMin(u); run.push(units[i++]); continue; }
      if (newCh && mins >= goal * 0.7) break;                           // a chapter ends here and this run is big enough
      const chLeft = u.chapter && !newCh ? minsOf(units.slice(i).filter((x, n, a) => a.slice(0, n + 1).every(y => y.chapter === u.chapter))) : Infinity;
      if (mins + revMin(u) / 2 <= goal || chLeft <= goal * 0.4) { mins += revMin(u); run.push(units[i++]); continue; }
      break;
    }
    runs.push(run);
  }
  return runs;
}
/** One run per chapter; a chapter of more than about 2.5 hours gets split over two or more nights. */
function chapterRuns(units) {
  const out = [];
  for (const u of units) { const last = out[out.length - 1]; if (last && (last[0].chapter || "") === (u.chapter || "")) last.push(u); else out.push([u]); }
  return out.flatMap(run => { const parts = Math.ceil(minsOf(run) / 180); return parts > 1 ? cutRuns(run, Math.min(parts, run.length)) : [run]; });
}
/** The name of a run: its chapter(s), or "Lessons 4–9" when there are no chapters. */
function runTitle(run, units, start, partOf) {
  const chs = [...new Set(run.map(u => u.chapter).filter(Boolean))];
  if (!chs.length || run.some(u => !u.chapter)) return run.length === 1 ? `Review ${run[0].title}` : `Lessons ${start + 1}–${start + run.length}`;
  if (chs.length === 1) {
    const whole = units.filter(u => u.chapter === chs[0]).length;
    if (whole === run.length) return chs[0];
    partOf[chs[0]] = (partOf[chs[0]] || 0) + 1;
    return `${chs[0]}, part ${partOf[chs[0]]}`;
  }
  return chs.length === 2 ? `${chs[0]}, ${chs[1]}` : `${chs[0]} to ${chs[chs.length - 1]}`;
}
/** A big exam's plan: the units, in the order they were taught, in a few bigger steps, then the final review. */
function simplePlan(from, due, blocked, units, how = "sessions") {
  const nightBefore = startOfDay(due - 864e5);
  const before = b => availableDays(from, due, b).filter(d => +d < +nightBefore);
  let days = before(blocked);
  if (days.length < 3) { const all = before([]); if (all.length > days.length) days = all; }
  if (!days.length) days = [startOfDay(from)];
  const n = days.length, total = minsOf(units);
  // one per chapter (chapters can share an evening, back to back); otherwise sessions of about 2.5 hours,
  // never more sessions than units or open days, and at most 4
  const runs = how === "chapters" && units.some(u => u.chapter) ? chapterRuns(units)
    : cutRuns(units, Math.max(1, Math.min(units.length, n, 4, Math.max(n >= 6 ? 2 : 1, Math.ceil(total / 150)))));
  const k = runs.length, at = i => k === 1 ? Math.floor((n - 1) / 2) : Math.round(i * (n - 1) / (k - 1));
  const out = [], partOf = {};
  let start = 0;
  runs.forEach((run, j) => {
    const est = Math.min(180, Math.max(30, Math.round(minsOf(run) / 15) * 15));
    out.push({ title: k === 1 && run.length > 1 ? "Full review" : runTitle(run, units, start, partOf), estMin: est, kind: "study", units: run.map(unitLine),
      date: stepTime(days[Math.max(0, Math.min(n - 1, at(j)))], due, from) });
    start += run.length;
  });
  const t = at8(nightBefore);
  out.push({ title: "Final review", estMin: 45, kind: "review", date: t > from ? Math.min(t, due - 3600e3) : Math.min(from + 30 * 60e3, due) });
  return chainDays(out, from, due);
}

/** Steps that share a day become one study block: back to back, ending where the last one starts. */
function chainDays(steps, from, due) {
  const groups = new Map();
  steps.forEach((s, i) => { const k = +startOfDay(s.date); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ ...s, i }); });
  const out = [];
  for (const g of groups.values()) {
    for (let j = g.length - 2; j >= 0; j--) g[j].date = g[j + 1].date - (g[j].estMin || 45) * 60e3;
    const shift = Math.max(0, from + 30 * 60e3 - g[0].date);   // never in the past
    for (const s of g) out.push({ ...s, date: Math.min(s.date + shift, due - 3600e3) + s.i });   // + i keeps the order on ties
  }
  return out.sort((a, b) => a.date - b.date).map(({ i, ...s }) => s);
}

/** A "Shaky" quiz gets one more review: tomorrow evening, before the practice exam if there's room. */
export function shakyReviewDate(steps, now, due) {
  const practice = steps.find(s => s.kind === "practice" && !s.done && s.date > now);
  const tomorrow = at8(startOfDay(now + 864e5));
  let t = practice && practice.date - 864e5 > now ? Math.min(tomorrow, practice.date - 3600e3) : tomorrow;
  t = Math.min(t, due - 864e5 > now ? due - 864e5 : due - 3600e3);
  return Math.max(t, now + 30 * 60e3);
}

/* ---------- breaks ----------
   Breaks and days off come from Schedule's semester ({ label, from, to }). An open step on
   one moves to the nearest open day before the exam (earlier wins a tie), keeping its time,
   and skipped days (Fri/Sat) are only used when nothing else is close. Left alone: finished
   steps, steps you dated yourself (pinned), and the final review, which belongs to the night before. */
const addDays = (t, k) => { const d = new Date(t); d.setDate(d.getDate() + k); return +d; };
export function offBreaks(steps, now, due, breaks = [], blocked = DEFAULT_BLOCKED) {
  const off = new Map();
  for (const b of breaks || []) {
    if (!b || !b.from) continue;
    for (let d = +startOfDay(b.from), end = +startOfDay(b.to || b.from), n = 0; d <= end && n < 120; d = addDays(d, 1), n++) off.set(d, b.label || "Break");
  }
  if (!off.size) return { steps, moved: [] };
  const first = +startOfDay(now), dueDay = +startOfDay(due);
  const last = new Date(due).getHours() >= 12 ? dueDay : addDays(dueDay, -1);
  const free = (d, strict) => !off.has(d) && d >= first && d <= last && !(strict && blocked.includes(new Date(d).getDay()));
  const moved = [], dates = new Map(steps.map(s => [s.id, s.date]));
  const stays = s => s.done || s.pinned || s.kind === "review" || s.kind === "night" || !off.has(+startOfDay(s.date));
  const out = steps.map(s => {
    if (stays(s)) return s;
    const d0 = +startOfDay(s.date);
    let pick = null;
    for (const strict of [true, false]) {
      for (let k = 1; k <= 60 && pick === null; k++) for (const d of [addDays(d0, -k), addDays(d0, k)]) if (free(d, strict)) { pick = d; break; }
      if (pick !== null) break;
    }
    if (pick === null) return s;
    const t = new Date(s.date), nd = new Date(pick); nd.setHours(t.getHours(), t.getMinutes(), 0, 0);
    let ms = Math.min(+nd, due - 3600e3);
    // another step already at that time on that day: go right before it, the way study blocks chain
    const len = (s.estMin || 45) * 60e3;
    for (let n = 0; n < 8; n++) {
      const hit = steps.find(x => x.id !== s.id && !x.done && Math.abs(dates.get(x.id) - ms) < len && +startOfDay(dates.get(x.id)) === pick);
      if (!hit) break;
      ms = dates.get(hit.id) - len;
    }
    if (ms < now) ms = Math.min(now + 30 * 60e3, due);
    dates.set(s.id, ms);
    moved.push({ id: s.id, label: off.get(d0) });
    return { ...s, date: ms, offBreak: off.get(d0) };
  });
  return { steps: moved.length ? out : steps, moved };
}

/** Steps for a template. Custom uses `lines`; your own templates pass `steps` ({ title, at, estMin }).
 *  (Exams have their own builder above.) */
export function templateSteps(template, { lines = [], steps } = {}) {
  if (Array.isArray(steps)) return steps.map(s => ({ ...s })).sort((a, b) => a.at - b.at);
  if (template === "custom") {
    const ls = lines.map(l => l.trim()).filter(Boolean);
    return ls.map((t, i) => ({ title: t, at: ls.length === 1 ? 0.8 : 0.05 + (i / (ls.length - 1)) * 0.9, estMin: 45 }));
  }
  return (TEMPLATES[template] || TEMPLATES.project).steps.map(s => ({ ...s }));
}

/** Build a full plan. Steps may carry kind/topic (exams use them for Got it / Shaky). */
export function buildPlan(template, from, due, blocked = DEFAULT_BLOCKED, opts = {}) {
  const placed = template === "exam" ? examPlan(from, due, blocked, opts) : placeSteps(templateSteps(template, opts), from, due, blocked);
  return placed.map((s, i) => ({
    id: "s" + (i + 1) + Math.random().toString(36).slice(2, 6), title: s.title, date: s.date, estMin: s.estMin || 45, done: false,
    ...(s.kind ? { kind: s.kind } : {}), ...(s.topic ? { topic: s.topic } : {}), ...(s.part ? { part: s.part } : {}), ...(s.units ? { units: s.units } : {}),
  }));
}

/** Re-plan: spread unfinished steps evenly from today to the due date, in order. Finished steps stay put. */
// An exam's final review stays on the night before; the other open steps spread out before it.
export function replan(steps, now, due, blocked = DEFAULT_BLOCKED) {
  const order = [...steps].filter(s => !s.done).sort((a, b) => a.date - b.date);
  if (!order.length) return steps;
  const from = Math.min(now, due);
  const byId = new Map();
  const finals = order.filter(s => s.kind === "review" || s.kind === "night");
  let end = due;
  if (finals.length) {
    const t = at8(startOfDay(due - 864e5));
    end = t > from ? Math.min(t, due - 3600e3) : Math.min(from + 30 * 60e3, due);
    finals.forEach((s, i) => byId.set(s.id, end + i));
  }
  const open = order.filter(s => !finals.includes(s));
  const k = open.length;
  if (k) placeSteps(open.map((s, i) => ({ ...s, at: k === 1 ? 0.5 : i / (k - 1) * 0.9 })), from, end, blocked)
    .forEach(s => byId.set(s.id, s.date));
  // a re-planned step isn't one you dated yourself anymore
  return steps.map(s => { if (s.done) return s; const { pinned, offBreak, ...rest } = s; return { ...rest, date: byId.get(s.id) }; });
}
