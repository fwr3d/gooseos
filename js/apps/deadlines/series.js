// Weekly ones: deadlines that repeat ("Reading response 6", "Lab 7: Hash tables") grouped into one series.
// Nothing new is saved for a series. It's worked out from the deadlines themselves:
//   same class, and the same title once the number (and anything after a ":" or " - ") is taken out.
//   Three or more make a series.
// A deadline in a series can carry: doneAt (ms, when you checked it off) and skipped: true (you let it go).

const DAY = 864e5;
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** "Lab 7: Hash tables" → "Lab #", "Week 5 reading quiz" → "Week # reading quiz", "Homework" → null (no number). */
export function stemOf(title) {
  const t = String(title || "").split(/\s[-–—]\s|:/)[0].trim();
  if (!/\d/.test(t)) return null;
  const stem = t.replace(/#?\s*\d+[a-z]?\b/gi, "#").replace(/\s+/g, " ").trim();
  return stem.replace(/#/g, "").trim().length >= 2 ? stem : null;
}
/** The number in the title, to order a series when two share a due date. */
const numOf = title => +(String(title).match(/\d+/) || [0])[0];
const medianGap = dues => { const g = dues.slice(1).map((t, i) => (t - dues[i]) / DAY).sort((a, b) => a - b); return g.length ? g[Math.floor(g.length / 2)] : 0; };
const keyOf = d => { const s = stemOf(d.title); return s ? `${String(d.course || "").toLowerCase()}|${s.toLowerCase()}` : null; };

/** How it repeats: "Mondays 11:59 PM", "Every other Tuesday", "Every 3 days". */
function cadence(dues) {
  if (dues.length < 2) return "";
  const gaps = dues.slice(1).map((t, i) => Math.round((t - dues[i]) / DAY)).sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)];
  const days = dues.map(t => new Date(t).getDay()), top = mode(days), same = days.filter(x => x === top).length / days.length >= 0.6;
  const times = dues.map(t => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })), time = mode(times);
  const timeTxt = times.filter(x => x === time).length / times.length >= 0.6 ? ` ${time}` : "";
  if (same && gap >= 6 && gap <= 8) return `${DAYS[top]}${timeTxt}`;
  if (same && gap >= 13 && gap <= 15) return `Every other ${DAYS[top].slice(0, -1)}`;
  if (gap <= 1) return "Almost every day";
  return `Every ${gap} days`;
}
function mode(arr) { const n = new Map(); for (const x of arr) n.set(x, (n.get(x) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0][0]; }

/** What happened to one deadline in a series. */
export function stateOf(d, now = Date.now()) {
  if (d.skipped) return "skip";
  if (d.done) return d.doneAt && d.due && d.doneAt > d.due + 60e3 ? "late" : "ok";
  if (!d.due) return "open";
  return d.due < now ? "missed" : "open";
}

/** Group deadlines into series (pass them without exams: those never fold away). Returns [{ key, name, course, items (by due), cadence, next, done, onTime, total }]. */
export function findSeries(items, now = Date.now()) {
  const by = new Map();
  for (const d of items) {
    if (!d.due) continue;
    const k = keyOf(d); if (!k) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(d);
  }
  const out = [];
  for (const [key, list] of by) {
    if (list.length < 3) continue;
    list.sort((a, b) => a.due - b.due || numOf(a.title) - numOf(b.title));
    const past = list.filter(d => d.due < now || d.done);
    const next = list.find(d => !d.done && d.due >= now) || null;
    out.push({ key, name: stemOf(list[0].title).replace(/\s*#\s*/g, " ").replace(/\s+/g, " ").trim(), course: list[0].course || "",
      items: list, cadence: cadence(list.map(d => d.due)), next,
      done: past.filter(d => stateOf(d, now) === "ok" || stateOf(d, now) === "late").length,
      onTime: past.filter(d => stateOf(d, now) === "ok").length, total: past.filter(d => !d.skipped).length,
      left: list.filter(d => !d.done && d.due >= now).length, gap: medianGap(list.map(d => d.due)) });
  }
  return out.sort((a, b) => (a.next ? a.next.due : 9e15) - (b.next ? b.next.due : 9e15));
}

/** Deadlines the list can leave out: the open ones past the next one, in a series that comes around at least every two weeks. */
export function tucked(series) {
  const ids = new Set();
  for (const s of series) if (s.gap <= 15) for (const d of s.items) if (!d.done && s.next && d.due > s.next.due) ids.add(d.id);
  return ids;
}

/** On time in a row, counting back from the latest one that's due, across every series. */
export function streak(series, now = Date.now()) {
  const all = series.flatMap(s => s.items).filter(d => d.due < now || d.done).sort((a, b) => b.due - a.due);
  let n = 0;
  for (const d of all) { const st = stateOf(d, now); if (st === "ok") n++; else if (st === "skip") continue; else break; }
  return n;
}
