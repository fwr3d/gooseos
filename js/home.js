// The home screen: pages of apps that get used together (Today, Class, Study, Life).
// Each page shows its apps as round icons and two widgets under them; the dock flips pages.
// An app's icon is Halo normally (with a progress ring when it has one) and Cutout when it needs you.
// The page you were on is kept on this device ("home-page").
import apps from "./apps/index.js";
import * as store from "./store.js";
import * as files from "./files.js";
import { list as agendaList } from "./agenda.js";
import { appIcon, svg } from "./icons.js";
import { status as classStatus } from "./apps/schedule/schedule.js";
import { loadMilestones } from "./apps/milestones/milestones.js";
import { loadDeadlines } from "./apps/deadlines/deadlines.js";
import { status as walletStatus } from "./apps/wallet/wallet.js";
import { forToday as resetWeek } from "./apps/reset/reset.js";
import { standing } from "./apps/grades/grades.js";
import { drawThumb } from "./apps/whiteboard/whiteboard.js";
import { status as promptsStatus } from "./apps/prompts/prompts.js";
import { status as regStatus } from "./apps/registration/registration.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const D = 864e5, H = 36e5, M = 6e4;

export const PAGES = [
  { name: "Today", apps: ["today", "deadlines", "schedule", "reminders"], widgets: ["day", "due"] },
  { name: "Class", apps: ["syllabus", "whiteboard", "pdf", "transfer", "registration"], widgets: ["class", "board"] },
  { name: "Study", apps: ["milestones", "code", "grades", "prompts"], widgets: ["milestone", "code"] },
  { name: "Life", apps: ["wallet", "reset"], widgets: ["money", "reset"] },
];

/* ---------- small helpers ---------- */
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const addDays = (t, n) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() + n); return +d; };
const monday = t => addDays(t, -((new Date(t).getDay() + 6) % 7));
/** "12:30" (no AM/PM, like the clock) */
const hm = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "");
const wd = t => new Date(t).toLocaleDateString(undefined, { weekday: "short" });
const md = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** "13h", "38m", "3d" */
function left(ms) { const m = Math.max(1, Math.round(ms / M)); if (m < 60) return `${m}m`; const h = Math.floor(m / 60); return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`; }
/** "70 min", "2h 10m" */
const dur = ms => { const m = Math.round(ms / M); return m < 120 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`; };
/** "13h" today and tomorrow morning, "Thu" this week, "Dec 9" later; "late" when past */
function when(t, now = Date.now()) {
  if (t < now) return "late";
  if (t - now < 24 * H) return left(t - now);
  return t < addDays(now, 7) ? wd(t) : md(t);
}
function ago(t) { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; }
const plural = (n, w, ws = w + "s") => `${n} ${n === 1 ? w : ws}`;

/** "Wednesday, December 2 · 10:42" for the line above the page name. */
export function clockText(n = new Date()) {
  return `${n.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · ${hm(n)}`;
}

let page = (() => { try { return Math.max(0, Math.min(PAGES.length - 1, +localStorage.getItem("home-page") || 0)); } catch (e) { return 0; } })();
const savePage = () => { try { localStorage.setItem("home-page", String(page)); } catch (e) { /* this visit only */ } };

/* ---------- reading every app's data once per redraw ---------- */
async function safe(f, d) { try { return await f(); } catch (e) { console.error(e); return d; } }
async function gather() {
  const now = Date.now();
  const byId = id => apps.find(a => a.id === id);
  const badge = id => safe(async () => { const a = byId(id); return a && a.badge ? (await a.badge()) || "" : ""; }, "");
  const [agenda, sched, ms, dls, wallet, reset, grades, gradeDrop, boards, pdfs, fileList, progs, prompts, reg, b] = await Promise.all([
    safe(() => agendaList({ done: true }), []),
    safe(() => classStatus(now), null),
    safe(() => loadMilestones(), []),
    safe(() => loadDeadlines(), []),
    safe(() => walletStatus(now), null),
    safe(() => resetWeek(now), null),
    safe(() => standing(), null),
    safe(async () => { const g = byId("grades"); return g && g.summary ? await g.summary() : null; }, null),
    safe(() => store.list("whiteboard"), []),
    safe(() => store.list("pdf"), []),
    safe(() => files.list(), []),
    safe(() => store.list("code"), []),
    safe(() => promptsStatus(now), null),
    safe(() => regStatus(now), null),
    Promise.all(["deadlines", "reminders", "reset", "transfer"].map(badge)),
  ]);
  const [bDead, bRem, bReset, bTrans] = b;
  return { now, agenda, sched, ms, dls, wallet, reset, grades, gradeDrop, boards, pdfs, fileList, progs, prompts, reg, bDead, bRem, bReset, bTrans };
}

/* ---------- what each icon says: the line under it, its ring and whether it needs you ---------- */
const due = i => i.due && i.kind !== "ping";
function activeMilestone(ms) {
  return ms.filter(m => !m.deadlineDone && m.steps.some(s => !s.done)).sort((a, b) => (a.due || Infinity) - (b.due || Infinity))[0] || null;
}
function latestBoard(rows) {
  return rows.filter(r => r.data && Array.isArray(r.data.strokes)).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0] || null;
}
function latestProg(rows) {
  const r = rows.filter(r => r.data && r.id.startsWith("p-") && r.data.files && r.data.files.length).sort((a, b) => (b.data.updated || b.updated || 0) - (a.data.updated || a.updated || 0))[0];
  return r ? { id: r.id, ...r.data } : null;
}
function latestPdf(d) {
  const marked = d.pdfs.filter(r => r.data && r.data.updated).sort((a, b) => b.data.updated - a.data.updated);
  for (const r of marked) { const f = d.fileList.find(x => x.id === r.id); if (f) return { file: f, at: r.data.updated }; }
  const f = d.fileList.filter(files.isPdf).sort((a, b) => (b.created || 0) - (a.created || 0))[0];
  return f ? { file: f, at: f.created || 0 } : null;
}
const stripExt = n => String(n || "").replace(/\.[a-z0-9]{1,5}$/i, "");

function states(d) {
  const { now } = d, s0 = dayStart(now), s1 = s0 + D;
  const out = {};

  // Today: what's due today (and anything late); the ring fills as today's things get done
  const todays = d.agenda.filter(i => due(i) && i.due >= s0 && i.due < s1);
  const lateOpen = d.agenda.filter(i => due(i) && !i.done && i.due < s0);
  const openN = todays.filter(i => !i.done).length + lateOpen.length;
  out.today = { data: openN ? plural(openN, "thing") : "All clear", ring: todays.length ? todays.filter(i => i.done).length / todays.length : null };

  // Deadlines: time to the next one, how many are late; ring = this week's deadlines done
  const open = d.dls.filter(x => !x.done && x.due).sort((a, b) => a.due - b.due);
  const late = open.filter(x => x.due < now).length, next = open.find(x => x.due >= now);
  const w0 = monday(now), w1 = addDays(w0, 7), week = d.dls.filter(x => x.due >= w0 && x.due < w1);
  out.deadlines = { data: [next ? when(next.due, now) : late ? "" : "Nothing due", late ? `${late} late` : ""].filter(Boolean).join(" · "),
    ring: week.length ? week.filter(x => x.done).length / week.length : null, urgent: !!d.bDead };

  // Schedule: the class going on (ring = how far through it), else the next one (ring = today's classes done)
  const st = d.sched;
  if (!st || !st.courses.length) out.schedule = { data: "Add your classes", ring: null };
  else if (st.now) out.schedule = { data: `${st.now.course.code} · ${left(st.now.end - now)} left`, ring: (now - st.now.start) / (st.now.end - st.now.start) };
  else {
    const doneN = st.today.filter(x => x.end <= now).length;
    const ring = st.today.length ? doneN / st.today.length : null;
    if (st.next) out.schedule = { data: `${st.next.course.code} at ${hm(st.next.start)}`, ring };
    else if (st.off && st.off.off) out.schedule = { data: st.off.label || "Day off", ring: null };
    else out.schedule = { data: st.today.length ? "Done for today" : "No class today", ring };
  }

  // Reminders: the next thing it will ping you about; Cutout when something is overdue
  const up = d.agenda.filter(i => !i.done && i.due && i.due >= now)[0];
  out.reminders = { data: d.bRem ? `${d.bRem} overdue` : up ? `${up.due < s1 ? hm(up.due) : wd(up.due)} · ${up.title}` : "Nothing coming up", ring: null, urgent: !!d.bRem };

  // Syllabus: the week of the semester
  const sem = st && st.sem;
  const wk = sem && sem.start && now >= sem.start ? Math.floor((now - monday(sem.start)) / (7 * D)) + 1 : 0;
  out.syllabus = { data: wk && (!sem.end || now <= sem.end + D) ? `Week ${wk}` : "Scan a syllabus" };

  const lb = latestBoard(d.boards);
  out.whiteboard = { data: lb ? `${lb.data.course || lb.data.name || "Board"} · ${md(lb.updated)}` : "Start a board" };

  const lp = latestPdf(d);
  out.pdf = { data: lp ? stripExt(lp.file.name) : "Open a PDF" };

  const waiting = +d.bTrans || 0;
  if (waiting) {
    const fresh = d.fileList.filter(f => f.scope === "transfer").slice(0, waiting);
    const photos = fresh.length && fresh.every(files.isImage);
    out.transfer = { data: `${waiting} ${photos ? "photo" : "file"}${waiting === 1 ? "" : "s"} waiting`, urgent: true };
  } else out.transfer = { data: "Nothing new" };

  // Milestones: the one due soonest; ring = its steps done; Cutout when a step is behind
  const am = activeMilestone(d.ms);
  if (am) {
    const doneN = am.steps.filter(x => x.done).length;
    const behind = am.steps.some(x => !x.done && x.date && x.date < s0);
    out.milestones = { data: `${am.title} · ${doneN} of ${am.steps.length}`, ring: doneN / am.steps.length, urgent: behind };
  } else out.milestones = { data: "Plan a big project" };

  const pg = latestProg(d.progs);
  out.code = { data: pg ? `${pg.active || pg.files[0].name} · ${ago(pg.updated || pg.created || now)}` : "Write some Python" };

  const g = d.grades;
  out.grades = d.gradeDrop ? { data: d.gradeDrop.value, urgent: true }
    : { data: g && g.gpa !== null ? `${g.gpa.toFixed(1)} GPA` : "Add your scores" };

  // Wallet: a due coming up this week, else what's safe to spend; Cutout when over for the month
  const ws = d.wallet;
  if (!ws) out.wallet = { data: "Set up your money" };
  else {
    const soon = ws.dues.find(x => x.due && x.due >= s0 && x.due < now + 7 * D);
    out.wallet = { data: ws.left < 0 ? "Over this month" : soon ? `${soon.title} ${wd(soon.due)}` : `${(ws.perDay / 100).toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: ws.perDay < 1000 ? 2 : 0 })}/day`, urgent: ws.left < 0 };
  }

  // Weekly Reset: this week's must-dos done; Cutout on Sunday evening until next week is planned
  const rs = d.reset;
  if (d.bReset || (rs && rs.nudge)) out.reset = { data: "Plan next week", urgent: true };
  else if (rs && rs.pins.length) { const n = rs.pins.filter(p => p.done).length; out.reset = { data: `${n} of ${rs.pins.length} done`, ring: n / rs.pins.length }; }
  else out.reset = { data: new Date(now).getDay() === 0 ? "Sunday · plan the week" : "Plan on Sunday" };

  // Prompts: what's waiting on Claude, or what just came back
  out.prompts = { data: d.prompts ? d.prompts.data : "Make a file", ring: null };

  // Registration: the registration date when it is close, else how much of the degree is done
  out.registration = d.reg || { data: "Plan next semester" };

  return out;
}

/* ---------- widgets ---------- */
const lb = (color, text, em = "", emStyle = "") => `<span class="hw-lb"><i style="background:${color}"></i><span class="hw-lt">${text}</span>${em ? `<em${emStyle ? ` style="${emStyle}"` : ""}>${em}</em>` : ""}</span>`;
const row = (a, b, bStyle = "") => `<span class="hw-row"><span>${a}</span><span${bStyle ? ` style="${bStyle}"` : ""}>${b}</span></span>`;
const LATE = "color:var(--hm-late)";

const WIDGETS = {
  // the day from 8a to 8p: classes, the next free stretch, and must-do slots from Weekly Reset
  day(d) {
    const { now } = d, s0 = dayStart(now), st = d.sched;
    const classes = st && !(st.off && st.off.off) ? st.today : [];
    const slots = ((d.reset && d.reset.pins) || []).filter(p => p.slot && !p.done && p.slot.start >= s0 && p.slot.start < s0 + D).map(p => p.slot);
    let a = s0 + 8 * H, b = s0 + 20 * H;
    for (const x of [...classes, ...slots]) { a = Math.min(a, s0 + Math.floor((x.start - s0) / H) * H); b = Math.max(b, s0 + Math.ceil((x.end - s0) / H) * H); }
    const busy = [...classes, ...slots].map(x => [x.start, x.end]).sort((p, q) => p[0] - q[0]);
    let gap = null, t = Math.max(now, a);
    for (const [x, y] of [...busy, [b, b]]) { if (y <= t) continue; if (x - t >= 30 * M) { gap = [t, x]; break; } t = Math.max(t, y); }
    const pct = v => `${((v - a) / (b - a) * 100).toFixed(2)}%`;
    const wid = (x, y) => `${((Math.min(y, b) - Math.max(x, a)) / (b - a) * 100).toFixed(2)}%`;
    const blocks = [
      ...classes.map(x => [x.start, x.end, "var(--hm-blue)"]),
      ...(gap ? [[gap[0], gap[1], "var(--hm-blue-pale)"]] : []),
      ...slots.map(x => [x.start, x.end, "var(--hm-purple-pale)"]),
    ];
    const em = gap ? `${dur(gap[1] - gap[0])} free at ${hm(gap[0])}` : now >= b ? "Done for today" : "Booked till the evening";
    const ticks = [...Array(5)].map((_, i) => new Date(a + (b - a) * i / 4)).map(x => x.toLocaleTimeString(undefined, { hour: "numeric" }).replace(/\s?([AP])M$/i, (_, c) => c.toLowerCase()));
    return { open: "today", label: "Today's day", html: `${lb("var(--hm-blue)", classes.length ? plural(classes.length, "class", "classes") : st && st.courses.length ? "No class today" : "Today", em)}
      <span class="hw-day">${blocks.map(([x, y, c]) => `<span style="left:${pct(Math.max(x, a))};width:${wid(x, y)};background:${c}"></span>`).join("")}
        ${now >= a && now <= b ? `<i style="left:${pct(now)}"></i>` : ""}</span>
      <span class="hw-ticks">${ticks.map(x => `<span>${esc(x)}</span>`).join("")}</span>` };
  },
  // the next three deadlines
  due(d) {
    const { now } = d, open = d.dls.filter(x => !x.done && x.due).sort((a, b) => a.due - b.due);
    const late = open.filter(x => x.due < now), next = open.filter(x => x.due >= now);
    const list = [...next, ...late.slice().reverse()].slice(0, 3);
    const weekN = next.filter(x => x.due < now + 7 * D).length;
    return { open: "deadlines", label: "Deadlines", html: `${lb("var(--hm-orange)", "Deadlines", late.length ? `${late.length} late` : weekN ? `${weekN} this week` : "", late.length ? LATE : "")}
      <span class="hw-rows">${list.length ? list.map(x => row(esc(x.title), esc(when(x.due, now)), x.due >= now && x.due - now < 24 * H ? LATE : "")).join("")
        : `<span class="hw-sub">Nothing due. Add one with the magnifier button below.</span>`}</span>` };
  },
  // the class going on or the next one, with what's due for it soon
  class(d) {
    const { now } = d, st = d.sched, pick = st && (st.now || st.next || st.nextDay);
    if (!pick) return { open: "schedule", label: "Classes", html: `${lb("var(--hm-blue)", "Classes")}<span class="hw-t">${st && st.courses.length ? "No more classes this week" : "Add your classes in Schedule"}</span><span class="hw-sub">Rooms, times and what's due for each class</span>` };
    const c = pick.course, isNow = st.now === pick;
    const at = isNow ? "now" : st.next === pick ? `at ${hm(pick.start)}` : `${pick.inDays === 1 ? "tomorrow" : wd(pick.start)} ${hm(pick.start)}`;
    const code = String(c.code || "").toLowerCase().replace(/\s+/g, "");
    const soon = d.dls.filter(x => !x.done && x.due && x.due >= now - D && x.due < now + 7 * D && String(x.course || "").toLowerCase().replace(/\s+/g, "") === code).sort((a, b) => a.due - b.due).slice(0, 3);
    const sem = st.sem, wk = sem && sem.start && now >= sem.start ? Math.floor((now - monday(sem.start)) / (7 * D)) + 1 : 0;
    const dueLine = soon.map(x => `${x.title} ${x.due < now ? "late" : x.due < dayStart(now) + D ? "today" : wd(x.due)}`).join(" · ");
    return { open: `schedule/class/${encodeURIComponent(c.id)}`, label: `${c.code} class`, html: `${lb(esc(c.color || "var(--hm-blue)"), `${esc(c.code)} ${esc(at)}`, esc(pick.meeting.room || ""))}
      <span class="hw-t">${esc([wk ? `Week ${wk}` : "", c.name || ""].filter(Boolean).join(" · ") || c.code)}</span>
      <span class="hw-sub">${esc(dueLine || (isNow ? `Ends at ${hm(pick.end)}` : "Nothing due for this class this week"))}</span>` };
  },
  // the last whiteboard you drew on
  board(d) {
    const r = latestBoard(d.boards);
    return { open: "whiteboard", label: "Last board", cls: "hw-board", html: `<span class="hw-thumb">${r && r.data.strokes.length ? "<canvas></canvas>" : `<span class="hw-empty">Tap to draw</span>`}</span>
      <span class="hw-foot">${lb("var(--hm-ink)", r ? `Last board · ${esc(r.data.course || r.data.name || "Board")}, ${esc(md(r.updated))}` : "Whiteboard")}<span class="hw-sub">open</span></span>`,
      after(el) { const c = el.querySelector("canvas"); if (!c || !r) return; let n = 0; const go = () => { if (!c.isConnected || !drawThumb(c, r.data)) { if (++n < 30) requestAnimationFrame(go); } }; requestAnimationFrame(go); } };
  },
  // the milestone due soonest: its next step and a bar per step
  milestone(d) {
    const m = activeMilestone(d.ms);
    if (!m) return { open: "milestones", label: "Milestones", html: `${lb("var(--hm-purple)", "Milestones")}<span class="hw-t">Break a big project into steps</span><span class="hw-sub">Papers, exams and projects, spaced out for you</span>` };
    const steps = m.steps.slice().sort((a, b) => (a.date || 0) - (b.date || 0)), i = steps.findIndex(x => !x.done), nx = steps[i];
    const many = steps.length > 12, doneN = steps.filter(x => x.done).length;
    const bars = many ? `<span class="hw-bar"><i style="width:${Math.round(doneN / steps.length * 100)}%"></i></span>`
      : `<span class="hw-bars" style="grid-template-columns:repeat(${steps.length},minmax(0,1fr))">${steps.map((x, j) => `<i class="hw-bar" style="${x.done ? "background:var(--hm-purple)" : j === i ? "background:var(--hm-purple-mid)" : ""}"></i>`).join("")}</span>`;
    const sub = [nx.date ? (nx.date < dayStart(d.now) ? "behind" : nx.date < dayStart(d.now) + D ? "today" : `${wd(nx.date)} ${md(nx.date)}`) : "", nx.estMin ? `${nx.estMin} min` : "", m.course || ""].filter(Boolean).join(" · ");
    return { open: `milestones/${encodeURIComponent(m.id)}`, label: m.title, html: `${lb("var(--hm-purple)", esc(m.title), m.due ? esc(when(m.due, d.now)) : "")}
      <span class="hw-t">Step ${i + 1} of ${steps.length} · ${esc(nx.title)}</span><span class="hw-sub">${esc(sub)}</span>${bars}` };
  },
  // the program you worked on last: its first lines and its tests
  code(d) {
    const p = latestProg(d.progs);
    if (!p) return { open: "code", label: "Code", html: `${lb("var(--hm-ink)", "Code")}<span class="hw-t">Write and run Python</span><span class="hw-sub">Labs and homework, with tests</span>` };
    const f = p.files.find(x => x.name === p.active) || p.files[0];
    const lines = String(f.text || "").split("\n").filter(l => l.trim() && !/^\s*#/.test(l)).slice(0, 2);
    const dl = p.deadline && d.dls.find(x => x.id === p.deadline);
    const tests = (p.tests || []).length;
    return { open: `code/${encodeURIComponent(p.id)}`, label: f.name, html: `${lb("var(--hm-ink)", esc(f.name), dl ? `for ${esc(dl.title)}` : "")}
      <span class="hw-code">${lines.length ? lines.map(l => esc(l.replace(/\t/g, "  ")).replace(/^ +/, s => "&nbsp;".repeat(s.length))).join("<br>") : "&nbsp;"}</span>
      <span class="hw-sub">${esc([tests ? plural(tests, "test") : "No tests yet", `edited ${ago(p.updated || p.created || d.now)}`].join(" · "))}</span>` };
  },
  // this week's money: dues coming up and what you've spent
  money(d) {
    const ws = d.wallet;
    if (!ws) return { open: "wallet", label: "Wallet", html: `${lb("var(--hm-green)", "This week")}<span class="hw-t">Set up your monthly money</span><span class="hw-sub">See what's safe to spend each day</span>` };
    const end = d.now + 7 * D, dues = ws.dues.filter(x => !x.due || x.due < end).slice(0, 2);
    const usd = c => (c / 100).toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: c % 100 ? 2 : 0 });
    return { open: "wallet", label: "Wallet this week", html: `${lb("var(--hm-green)", "This week", ws.left < 0 ? "over" : "", ws.left < 0 ? LATE : "")}
      <span class="hw-rows">${dues.map(x => row(esc(x.title), `${x.due ? (x.due < d.now ? "late" : esc(wd(x.due))) : "no date"} · ${usd(x.cents)}`, x.due && x.due < d.now ? LATE : "")).join("")}
        ${row("Spent so far", usd(ws.weekSpent))}
        ${row(ws.left < 0 ? "Over for the month" : "Safe to spend", ws.left < 0 ? usd(-ws.left) : `${usd(Math.floor(ws.perDay))}/day`, ws.left < 0 ? LATE : "")}</span>` };
  },
  // this week's must-dos from Weekly Reset
  reset(d) {
    const rs = d.reset, sunday = new Date(d.now).getDay() === 0;
    if (!rs || !rs.pins.length) return { open: "reset", label: "Weekly Reset", html: `${lb("var(--hm-purple)", sunday ? "Sunday reset" : "Weekly Reset", rs && rs.nudge ? "now" : "")}
      <span class="hw-t">${rs && rs.nudge ? "Plan next week" : "No must-dos this week"}</span><span class="hw-sub">Five minutes: what's due, what's behind, your top 3</span>` };
    const n = rs.pins.filter(p => p.done).length;
    return { open: "reset", label: "Weekly Reset", html: `${lb("var(--hm-purple)", rs.nudge ? "Sunday reset" : "This week's must-dos", `${n} of ${rs.pins.length}`)}
      <span class="hw-rows">${rs.pins.slice(0, 3).map(p => row(`${p.done ? "✓ " : ""}${esc(p.title)}`, esc(p.done ? "" : p.slot && p.slot.end > d.now ? `${wd(p.slot.start)} ${hm(p.slot.start)}` : p.due ? when(p.due, d.now) : ""))).join("")}</span>` };
  },
};

/* ---------- drawing ---------- */
// the dock: magnifier, page arrows, settings
const NAV = { search: "search", prev: "chevronLeft", next: "chevronRight", settings: "sliders" };
const navSvg = k => svg(NAV[k]);

function pagesNow() {
  const shown = apps.filter(a => !a.hidden), placed = new Set(PAGES.flatMap(p => p.apps));
  const extra = shown.filter(a => !placed.has(a.id)).map(a => a.id);
  return PAGES.map((p, i) => ({ ...p, apps: [...p.apps.filter(id => shown.some(a => a.id === id)), ...(i === PAGES.length - 1 ? extra : [])] }));
}

let last = null;   // { d, st } from the newest redraw, so flipping pages is instant
function iconHtml(a, s) {
  s = s || { data: "" };
  return `<button class="hm-app" data-open="${a.id}" aria-label="${esc(a.name)}${s.data ? `, ${esc(s.data)}` : ""}${s.urgent ? ", needs attention" : ""}">${appIcon(a.id, s)}<span class="hm-an">${esc(a.name)}</span><span class="hm-ad">${esc(s.data || "")}</span></button>`;
}
function drawPage() {
  if (!last) return;
  const ps = pagesNow(), p = ps[page];
  $("#hm-title").textContent = p.name;
  $("#hm-tabs").innerHTML = ps.map((x, i) => `<button class="hm-tab" data-page="${i}" aria-current="${i === page ? "page" : "false"}">${esc(x.name)}</button>`).join("");
  $("#hm-dots").innerHTML = ps.map((_, i) => `<i${i === page ? ' class="on"' : ""}></i>`).join("");
  $("#hm-apps").setAttribute("aria-label", `${p.name} apps`);
  $("#hm-apps").innerHTML = p.apps.map(id => iconHtml(apps.find(a => a.id === id), last.st[id])).join("");
  const ws = p.widgets.map(k => { try { return WIDGETS[k](last.d); } catch (e) { console.error(e); return null; } }).filter(Boolean);
  const els = ws.map(w => {
    const el = document.createElement("button");
    el.className = `hw${w.cls ? " " + w.cls : ""}`; el.dataset.open = w.open; el.setAttribute("aria-label", w.label);
    el.innerHTML = w.html; return el;
  });
  const box = $("#hm-widgets");
  box.setAttribute("aria-label", `${p.name} widgets`);
  box.replaceChildren(...els);
  ws.forEach((w, i) => w.after && w.after(els[i]));
}
function go(i) { const n = pagesNow().length; page = ((i % n) + n) % n; savePage(); drawPage(); }

let wired = false;
function wire() {
  if (wired) return; wired = true;
  $("#hm-tabs").addEventListener("click", e => { const b = e.target.closest("[data-page]"); if (b) go(+b.dataset.page); });
  $("#hm-prev").onclick = () => go(page - 1);
  $("#hm-next").onclick = () => go(page + 1);
  $("#hm-dock").querySelectorAll("svg[data-nav]").forEach(s => { s.outerHTML = navSvg(s.dataset.nav); });
  document.addEventListener("keydown", e => {
    if ($("#home").hidden || !$("#sheet").hidden || e.target.closest("input,textarea,select,[contenteditable]") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowLeft") go(page - 1); else if (e.key === "ArrowRight") go(page + 1);
  });
  // swipe sideways to flip pages on a phone
  let sx = 0, sy = 0, st = 0;
  const main = $("#home");
  main.addEventListener("touchstart", e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
  main.addEventListener("touchend", e => {
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Date.now() - st < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(page + (dx < 0 ? 1 : -1));
  }, { passive: true });
}

/** Draw the whole home screen. */
let homeRun = 0;
export async function renderHome() {
  // two redraws can overlap (sync and a local change at once); only the newest one keeps drawing
  const run = ++homeRun;
  wire();
  const d = await gather();
  if (run !== homeRun) return;
  last = { d, st: states(d) };
  page = Math.min(page, pagesNow().length - 1);
  $("#hm-date").textContent = clockText();
  drawPage();
}
