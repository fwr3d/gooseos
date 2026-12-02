// Spacing steps out across every milestone at once, so a busy week shares its evenings.
//
// An evening takes at most DAY_STEPS steps and about DAY_MIN minutes (one longer step can
// have an evening to itself). Steps start after your last class that day (never before
// EVENING) and run back to back. Steps you dated yourself (pinned) stay put, and so does an
// exam's final review, which belongs to the night before.
//
// balance() runs whenever milestones load:
//   - unfinished steps from a past day roll forward to the next free evenings
//   - a milestone with too much piled on one evening gets spread out
//   - an evening that's too full across milestones hands a step to a nearby free one
//   - steps that overlap on the same evening get lined up back to back
// Moved steps get movedFrom/movedAt so the step list can say so for a few days.
import { DEFAULT_BLOCKED } from "./plan.js";

export const DAY_STEPS = 2, DAY_MIN = 120;
const EVENING = 19 * 60, LATEST_START = 21 * 60;
const day0 = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const addDays = (t, k) => { const d = new Date(t); d.setDate(d.getDate() + k); return +d; };
const len = s => s.estMin || 45;
const ceil15 = t => Math.ceil(t / 900e3) * 900e3;
const byDate = (a, b) => a.date - b.date;
const isFinal = s => s.kind === "review" || s.kind === "night";
const active = (m, now) => !m.deadlineDone && m.due > now + 3600e3;

/** Days off from Schedule's breaks, as a Set of day starts. */
export function offDays(breaks = []) {
  const off = new Set();
  for (const b of breaks) {
    if (!b || !b.from) continue;
    for (let d = day0(b.from), end = day0(b.to || b.from), n = 0; d <= end && n < 120; d = addDays(d, 1), n++) off.add(d);
  }
  return off;
}

/** Today, unless it's already late: then tomorrow. */
const firstDay = now => new Date(now).getHours() < 21 ? day0(now) : addDays(day0(now), 1);
/** The last day a step can go on: the due day only if it's due in the afternoon or later. */
const lastDay = (due, first) => { const d = day0(due); return new Date(due).getHours() >= 12 || d <= first ? d : addDays(d, -1); };
function dayList(first, last, blocked, off) {
  const all = [];
  for (let d = first; d <= last; d = addDays(d, 1)) all.push(d);
  const open = all.filter(d => !off.has(d) && !blocked.includes(new Date(d).getDay()));
  if (open.length) return open;
  const notOff = all.filter(d => !off.has(d));
  return notOff.length ? notOff : all.length ? all : [first];
}

/** When an evening starts: 7 PM, or half an hour after your last class. */
const startOf = (day, ctx) => day + Math.min(LATEST_START, Math.max(EVENING, Math.ceil(((ctx.classEnd ? ctx.classEnd(day) : 0) + 30) / 15) * 15)) * 60e3;
const fits = (l, s) => !l || l.n === 0 || (l.n < DAY_STEPS && l.min + len(s) <= DAY_MIN);
const over = l => l.n > DAY_STEPS || (l.n > 1 && l.min > DAY_MIN);

function addLoad(load, s) {
  const d = day0(s.date), l = load.get(d) || { n: 0, min: 0, end: 0 };
  l.n++; l.min += len(s); l.end = Math.max(l.end, s.date + len(s) * 60e3);
  load.set(d, l);
}
/** Open steps of every active milestone from `first` on, by day. */
function loadOf(list, now, first, skip = () => false) {
  const load = new Map();
  for (const m of list) if (active(m, now)) for (const s of m.steps) if (!s.done && s.date >= first && !skip(m, s)) addLoad(load, s);
  return load;
}
/** The next free time on a day, after its evening starts and after what's already there. */
function slotOn(day, load, ctx, now, due) {
  const l = load.get(day);
  let t = Math.max(startOf(day, ctx), l ? l.end : 0);
  if (t < now + 30 * 60e3) t = ceil15(now + 30 * 60e3);
  return Math.max(Math.min(t, due - 3600e3), Math.min(now + 30 * 60e3, due));
}

/**
 * New dates for a milestone's open steps, around everything else that's planned.
 * mode "spread": spaced evenly, bigger steps taking more room. mode "keep": each step
 *   stays as close to its current day as the evenings allow (for a fresh plan, or
 *   rolling missed steps forward).
 * force: ids to move even if pinned. mark: note movedFrom on steps that change day.
 * Returns { steps, moved } (moved = how many changed day).
 */
export function respace(m, others, now, ctx, { mode = "keep", force = [], mark = false } = {}) {
  const first = firstDay(now), blocked = m.blockedDays || DEFAULT_BLOCKED, off = ctx.off || new Set();
  const free = s => !s.pinned || force.includes(s.id);
  const open = m.steps.filter(s => !s.done).sort(byDate);
  const load = loadOf(others.filter(x => x.id !== m.id), now, first);
  for (const s of open) if (!free(s) && s.date >= first) addLoad(load, s);
  const finals = open.filter(s => free(s) && isFinal(s)), rest = open.filter(s => free(s) && !isFinal(s));
  const night = finals.length ? Math.max(first, addDays(day0(m.due), -1)) : null;
  let last = lastDay(m.due, first);
  if (night !== null) last = Math.max(first, Math.min(last, addDays(night, -1)));
  const fin = new Map();
  for (const s of finals) { const t = slotOn(night, load, ctx, now, m.due); fin.set(s.id, t); addLoad(load, { ...s, date: t }); }

  /** Place the steps on these days, in order. Returns the times and how many didn't fit anywhere. */
  const place = days => {
    const n = days.length, l2 = new Map([...load].map(([k, v]) => [k, { ...v }])), out = new Map(fin);
    // where each step would ideally go: its own day (keep), or evenly with bigger steps taking more room (spread)
    const total = rest.reduce((a, s) => a + len(s), 0);
    let cum = 0, prev = days[0], over = 0;
    for (const s of rest) {
      let want;
      if (mode === "keep") want = days.filter(d => d <= day0(s.date)).pop() ?? days[0];
      else { const pos = (cum + len(s) / 2) / total; cum += len(s); want = days[Math.round(pos * (n - 1))]; }
      const aim = Math.max(want, prev), cand = days.filter(d => d >= prev).sort((a, b) => Math.abs(a - aim) - Math.abs(b - aim) || a - b);
      let d = cand.find(x => fits(l2.get(x), s));
      if (d === undefined) {   // every evening is full: the least busy one near where it wanted to be
        over++;
        const score = x => { const l = l2.get(x) || { n: 0, min: 0 }; return l.n * 1000 + l.min + Math.abs(x - aim) / 864e5; };
        d = cand.length ? cand.reduce((a, b) => score(b) < score(a) ? b : a) : prev;
      }
      prev = d;
      const t = slotOn(d, l2, ctx, now, m.due);
      out.set(s.id, t); addLoad(l2, { ...s, date: t });
    }
    return { out, over };
  };
  // skipped days (Fri/Sat) only get used when the other evenings can't hold everything
  let best = place(dayList(first, last, blocked, off));
  if (best.over) { const all = place(dayList(first, last, [], off)); if (all.over < best.over) best = all; }
  const out = best.out;

  let moved = 0;
  const steps = m.steps.map(s => {
    if (!out.has(s.id)) return s;
    const { pinned, offBreak, ...r } = s, t = out.get(s.id);
    const changed = day0(t) !== day0(s.date);
    if (changed) moved++;
    return { ...r, date: t, ...(offBreak && !changed ? { offBreak } : {}), ...(mark && changed ? { movedFrom: s.date, movedAt: now } : {}) };
  });
  return { steps, moved };
}

/** How far over the limits a milestone's own movable steps are (0 = fine). */
function ownOverload(m, first) {
  const load = new Map();
  for (const s of m.steps) if (!s.done && !s.pinned && !isFinal(s) && s.date >= first) addLoad(load, s);
  let x = 0;
  for (const l of load.values()) if (over(l)) x += Math.max(0, l.n - DAY_STEPS) * 60 + Math.max(0, l.min - DAY_MIN);
  return x;
}

/**
 * Fix up every milestone (see the top of the file). Changes the list in place and
 * returns { changed: ids to save, missed, busy } with counts of moved steps.
 */
export function balance(list, now, ctx) {
  const first = firstDay(now), today = day0(now), changed = new Set();
  let missed = 0, busy = 0;
  const live = list.filter(m => active(m, now)).sort((a, b) => a.due - b.due);

  // 1. missed steps roll forward; a pile-up on one evening gets spread out
  for (const m of live) {
    const late = m.steps.filter(s => !s.done && s.date < today).map(s => s.id);
    if (late.length) {
      const r = respace(m, list, now, ctx, { mode: "keep", force: late, mark: true });
      m.steps = r.steps; missed += late.length; changed.add(m.id);
      continue;
    }
    const before = ownOverload(m, first);
    if (!before) continue;
    const r = respace(m, list, now, ctx, { mode: "spread", mark: true });
    if (ownOverload({ steps: r.steps }, first) < before) { m.steps = r.steps; busy += r.moved; changed.add(m.id); }
  }

  // 2. an evening that's too full across milestones: the step with the most time to spare moves
  const load = loadOf(live, now, first);
  for (const [day, l] of [...load.entries()].sort((a, b) => a[0] - b[0])) {
    if (!over(l)) continue;
    const here = live.flatMap(m => m.steps.filter(s => !s.done && !s.pinned && !isFinal(s) && day0(s.date) === day).map(s => ({ m, s })))
      .sort((a, b) => b.m.due - a.m.due);
    for (const { m, s } of here) {
      if (!over(load.get(day))) break;
      const own = m.steps.filter(x => !x.done).sort(byDate), i = own.indexOf(s);
      const lo = Math.max(first, i > 0 ? day0(own[i - 1].date) : first);
      const hasFinal = own.some(isFinal);
      let hi = i < own.length - 1 ? day0(own[i + 1].date) : lastDay(m.due, first);
      if (hasFinal) hi = Math.min(hi, addDays(day0(m.due), -2));
      const days = dayList(lo, Math.max(lo, hi), m.blockedDays || DEFAULT_BLOCKED, ctx.off || new Set())
        .filter(d => d !== day && fits(load.get(d), s))
        .sort((a, b) => Math.abs(a - day) - Math.abs(b - day) || a - b);
      if (!days.length) continue;
      const t = slotOn(days[0], load, ctx, now, m.due);
      const from = load.get(day); from.n--; from.min -= len(s);
      const { pinned, offBreak, ...r } = s;
      const next = { ...r, date: t, movedFrom: s.date, movedAt: now };
      addLoad(load, next);
      m.steps = m.steps.map(x => x === s ? next : x);
      busy++; changed.add(m.id);
    }
  }

  // 3. each evening's steps line up back to back from when the evening starts
  //    (today's only get pushed later when they overlap, never pulled earlier)
  const byDay = new Map();
  for (const m of live) for (const s of m.steps) if (!s.done && s.date >= first) {
    const d = day0(s.date); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push({ m, s });
  }
  for (const [day, group] of byDay) {
    group.sort((a, b) => a.s.date - b.s.date || a.m.due - b.m.due);
    let cursor = day === today ? 0 : startOf(day, ctx);
    for (const g of group) {
      const s = g.m.steps.find(x => x.id === g.s.id);
      const t = Math.min(cursor, g.m.due - 3600e3);
      if (!s.pinned && !isFinal(s) && t !== s.date && (day !== today ? t >= day : s.date < cursor && t > s.date)) {
        g.m.steps = g.m.steps.map(x => x === s ? { ...x, date: t } : x);
        changed.add(g.m.id);
        cursor = t + len(s) * 60e3;
      } else cursor = Math.max(cursor, s.date + len(s) * 60e3);
    }
  }
  return { changed: [...changed], missed, busy };
}
