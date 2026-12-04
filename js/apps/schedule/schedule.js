// Class Schedule: your weekly classes, labs and PSOs, with a now/next widget.
// It also owns the course list every other app uses.
//
// Saved items:
//   app "courses", one per course:
//     { code: "CS 18000", name, color, meetings: [{ id, days: "MWF", start: "09:30", end: "10:20", room, kind }] }
//     weights?: [{ label, pct }], topics?: [{ title, date }]   (from the Syllabus Scanner; topics = exam units)
//     days use M T W R F S U  (R = Thursday, U = Sunday)
//   app "schedule", item "semester": { start, end (ms), breaks: [{ id, label, from, to }] }
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel, ask } from "../kit.js";
import { courseColor } from "../deadlines/deadlines.js";

const APP = "schedule";
const COURSES = "courses";
const BY_JS_DAY = "UMTWRFS";          // index = Date.getDay()
const WEEK = "MTWRFSU";
const DAY_SHORT = { M: "Mon", T: "Tue", W: "Wed", R: "Thu", F: "Fri", S: "Sat", U: "Sun" };
const DAY_BTN = { M: "M", T: "Tu", W: "W", R: "Th", F: "F", S: "Sa", U: "Su" };
const KINDS = { lecture: "Lecture", lab: "Lab", rec: "Recitation", pso: "PSO", sem: "Seminar", other: "Class" };
const KIND_WORDS = { lecture: "lecture", lec: "lecture", lab: "lab", rec: "rec", recitation: "rec", pso: "pso", sem: "sem", seminar: "sem" };
const SWATCHES = ["#2f5bea", "#e5484d", "#22a45d", "#e08a00", "#8b5cf6", "#0e9fb0", "#db2777", "#64748b"];

const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const toMin = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
export const fmtTime = s => { const m = toMin(s); return new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const at = (d0, hhmm) => { const d = new Date(d0); const m = toMin(hhmm); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return +d; };
const dateInput = t => { if (!t) return ""; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fromDateInput = v => { if (!v) return null; const [y, m, d] = v.split("-").map(Number); return +new Date(y, m - 1, d); };
const shortDate = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export function inTime(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}
export const daysLabel = days => WEEK.split("").filter(d => (days || "").includes(d)).map(d => DAY_BTN[d]).join(" ");

/* ---------- data ---------- */
export async function loadCourses() {
  const rows = await store.list(COURSES);
  return rows.map(r => ({ id: r.id, ...r.data })).filter(c => c && c.code).sort((a, b) => a.code.localeCompare(b.code));
}
export async function loadSemester() { return (await store.get(APP, "semester")) || { breaks: [] }; }
export const colorOf = c => (c && c.color) || courseColor(c ? c.code : "");

/** Is the day of t a class day? Off days: before/after the semester, or on a break. */
export function dayStatus(sem, t) {
  const d = dayStart(t);
  if (sem.start && d < dayStart(sem.start)) return { off: true, label: "Before the semester" };
  if (sem.end && d > dayStart(sem.end)) return { off: true, label: "The semester is over" };
  for (const b of sem.breaks || []) if (b.from && d >= dayStart(b.from) && d <= dayStart(b.to || b.from)) return { off: true, label: b.label || "Break" };
  return { off: false };
}

/** Every class meeting on the day of t, soonest first, with real start/end times. */
export function meetingsOn(courses, sem, t) {
  if (dayStatus(sem, t).off) return [];
  const d0 = dayStart(t), letter = BY_JS_DAY[new Date(t).getDay()];
  const out = [];
  for (const c of courses) for (const m of c.meetings || []) {
    if (!(m.days || "").includes(letter) || !m.start || !m.end) continue;
    out.push({ course: c, meeting: m, start: at(d0, m.start), end: at(d0, m.end) });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The class going on at time t, or null. Reminders uses this to stay quiet during class. */
export async function isInClass(t = Date.now()) {
  const [cs, sem] = await Promise.all([loadCourses(), loadSemester()]);
  return meetingsOn(cs, sem, t).find(x => x.start <= t && t < x.end) || null;
}

/** Everything the widget and Today need: now, next, the rest of today, and the next class day. */
export async function status(t = Date.now()) {
  const [courses, sem] = await Promise.all([loadCourses(), loadSemester()]);
  const today = meetingsOn(courses, sem, t);
  const now = today.find(x => x.start <= t && t < x.end) || null;
  const next = today.find(x => x.start > t) || null;
  let nextDay = null;
  for (let i = 1; i <= 14 && !nextDay; i++) {
    const d = new Date(dayStart(t)); d.setDate(d.getDate() + i);
    const list = meetingsOn(courses, sem, +d);
    if (list.length) nextDay = { ...list[0], inDays: i };
  }
  return { courses, sem, today, now, next, nextDay, off: dayStatus(sem, t) };
}

/* ---------- typing a class in one line ---------- */
// "CS 18000 MWF 9:30-10:20 LWSN B151", "ma 26100 TR 1:30-2:45pm room 204", "cs 18000 pso W 3:30-4:20"
export function parseDays(tok) {
  const s = String(tok).toLowerCase().replace(/[\/,.]/g, "");
  if (!s || s.length > 14) return "";
  const re = /(mon|m)|(tues|tue|tu)|(wed|w)|(thurs|thur|thu|th|r)|(fri|f)|(sat|sa)|(sun|su)|(t)/y;
  const map = "MTWRFSUT";
  let found = "";
  re.lastIndex = 0;
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (!m) return "";
    found += map[m.slice(1).findIndex(Boolean)];
  }
  return WEEK.split("").filter(d => found.includes(d)).join("");
}
const TIME_RE = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?\b/i;
function guessHour(h) { return h >= 13 ? h : h === 12 ? 12 : h >= 1 && h <= 7 ? h + 12 : h; }
function to24(h, ap) { return ap === "p" ? (h % 12) + 12 : h % 12; }
function timeRange(m) {
  const h1 = +m[1], m1 = +(m[2] || 0), h2 = +m[4], m2 = +(m[5] || 0);
  const a1 = m[3] ? m[3][0].toLowerCase() : "", a2 = m[6] ? m[6][0].toLowerCase() : "";
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return null;
  const e = a2 ? to24(h2, a2) : guessHour(h2);
  let s;
  if (a1) s = to24(h1, a1);
  else if (a2) { s = to24(h1, a2); if (s * 60 + m1 >= e * 60 + m2) s = to24(h1, a2 === "p" ? "a" : "p"); }
  else s = guessHour(h1);
  if (s * 60 + m1 >= e * 60 + m2) return null;
  return [`${pad(s)}:${pad(m1)}`, `${pad(e)}:${pad(m2)}`];
}
export function parseClassLine(text) {
  let s = String(text || "").trim();
  const out = { code: "", days: "", start: "", end: "", room: "", kind: "lecture" };
  const cm = s.match(/^([a-z]{2,5})\s*([a-z]?\d{3,5}[a-z]?)\b/i);
  if (cm) { out.code = `${cm[1].toUpperCase()} ${cm[2].toUpperCase()}`; s = s.slice(cm[0].length); }
  let before = s, after = "";
  const tm = s.match(TIME_RE);
  if (tm) { const r = timeRange(tm); if (r) [out.start, out.end] = r; before = s.slice(0, tm.index); after = s.slice(tm.index + tm[0].length); }
  const room = [];
  for (const w of before.split(/\s+/).filter(Boolean)) {
    const lw = w.toLowerCase().replace(/[(),]/g, "");
    if (!out.days) { const d = parseDays(w); if (d) { out.days = d; continue; } }
    if (KIND_WORDS[lw]) { out.kind = KIND_WORDS[lw]; continue; }
    if (!/^(room|rm|in|at|@)$/.test(lw)) room.push(w);
  }
  for (const w of after.split(/\s+/).filter(Boolean)) {
    const lw = w.toLowerCase().replace(/[(),]/g, "");
    if (KIND_WORDS[lw]) { out.kind = KIND_WORDS[lw]; continue; }
    if (!/^(room|rm|in|at|@)$/.test(lw)) room.push(w);
  }
  out.room = room.join(" ").trim();
  return out;
}

/** Add a meeting from a typed line. Joins an existing course with the same code. */
async function addFromLine(text) {
  const p = parseClassLine(text);
  if (!p.code) throw new Error("Start with the course code, like “CS 18000”.");
  if (!p.days) throw new Error("Add the days, like MWF or TR.");
  if (!p.start) throw new Error("Add the time, like 9:30-10:20.");
  const courses = await loadCourses();
  const meeting = { id: uid(), days: p.days, start: p.start, end: p.end, room: p.room, kind: p.kind };
  const cur = courses.find(c => c.code.replace(/\s/g, "").toLowerCase() === p.code.replace(/\s/g, "").toLowerCase());
  if (cur) {
    const { id, ...data } = cur;
    await store.put(COURSES, id, { ...data, meetings: [...(data.meetings || []), meeting] });
    return { course: cur, meeting, joined: true };
  }
  const used = new Set(courses.map(c => c.color));
  const color = SWATCHES.find(c => !used.has(c)) || courseColor(p.code);
  const id = "c-" + uid();
  const course = { code: p.code, name: "", color, meetings: [meeting] };
  await store.put(COURSES, id, course);
  return { course: { id, ...course }, meeting, joined: false };
}

/* ---------- view ---------- */
let ctx0, root, tab = "today", weekOff = 0;
const $ = s => root.querySelector(s);
try { tab = localStorage.getItem("sc-tab") || "today"; } catch (e) { /* ignore */ }
const D = 864e5;
const addDays = (t, n) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() + n); return +d; };
const monday = t => { const d = new Date(dayStart(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; };
const DAY_LET = { M: "M", T: "T", W: "W", R: "Th", F: "F", S: "Sa", U: "Su" };
const hr = s => fmtTime(s).replace(":00", "").replace(/\s/g, "");
const meetSummary = c => (c.meetings || []).map(m => `${m.kind && m.kind !== "lecture" ? (KINDS[m.kind] || "Class") + " " : ""}${WEEK.split("").filter(d => (m.days || "").includes(d)).map(d => DAY_LET[d]).join("")} ${hr(m.start)}`).join(" · ") || "No meetings yet";

function meetingRow(x, t) {
  const c = x.course, m = x.meeting;
  let pill = "";
  if (t >= x.end) pill = `<span class="sc-when">done</span>`;
  else if (t >= x.start) pill = `<span class="ak-chip blue">now · ${inTime(x.end - t)} left</span>`;
  else if (x.start - t < 3 * 3600e3) pill = `<span class="sc-when soon">in ${inTime(x.start - t)}</span>`;
  return `<button class="ap-row sc-mrow ${t >= x.end ? "sc-past" : ""}" data-course="${c.id}">
    <span class="sc-time tnum">${fmtTime(m.start)}<small>${fmtTime(m.end)}</small></span>
    <span class="sc-stripe" style="background:${colorOf(c)}"></span>
    <span class="grow"><span class="t">${esc(c.code)} <span class="sc-kind">${esc(KINDS[m.kind] || "Class")}</span></span><span class="s">${esc(m.room || "No room yet")}${c.name ? " · " + esc(c.name) : ""}</span></span>
    ${pill}</button>`;
}

function weekHtml(courses, sem, t) {
  const used = WEEK.split("").filter(d => "MTWRF".includes(d) || courses.some(c => (c.meetings || []).some(m => (m.days || "").includes(d))));
  const all = courses.flatMap(c => (c.meetings || []).filter(m => m.start && m.end));
  if (!all.length) return "";
  const lo = Math.max(0, Math.floor(Math.min(...all.map(m => toMin(m.start))) / 60));
  const hi = Math.min(24, Math.ceil(Math.max(...all.map(m => toMin(m.end))) / 60));
  const H = 56, now = new Date(t), nowMin = now.getHours() * 60 + now.getMinutes();
  const mon = addDays(monday(t), 7 * weekOff), dateOf = d => addDays(mon, WEEK.indexOf(d));
  const hours = []; for (let h = lo; h <= hi; h++) hours.push(h);
  const col = d => {
    const day = dateOf(d), off = dayStatus(sem, day), isToday = day === dayStart(t);
    const blocks = [];
    if (!off.off) for (const c of courses) for (const m of c.meetings || []) {
      if (!(m.days || "").includes(d) || !m.start || !m.end) continue;
      const top = (toMin(m.start) - lo * 60) / 60 * H, h = (toMin(m.end) - toMin(m.start)) / 60 * H;
      const on = isToday && nowMin >= toMin(m.start) && nowMin < toMin(m.end);
      blocks.push(`<button class="sc-block ${on ? "on" : ""}" data-course="${c.id}" style="top:${top + 2}px;height:${Math.max(h - 4, 22)}px;--c:${colorOf(c)}"><b>${esc(c.code)}</b><span>${esc(KINDS[m.kind] || "")}${m.room ? " · " + esc(m.room) : ""}</span>${h >= 80 ? `<small>${fmtTime(m.start)}</small>` : ""}</button>`);
    }
    const line = isToday && nowMin >= lo * 60 && nowMin <= hi * 60 && !off.off ? `<i class="sc-now" style="top:${(nowMin - lo * 60) / 60 * H}px"></i>` : "";
    return `<div class="sc-col ${isToday ? "today" : ""} ${off.off ? "off" : ""}" style="height:${(hi - lo) * H}px">${off.off ? `<span class="sc-offday">${esc(off.label)}</span>` : ""}${blocks.join("")}${line}</div>`;
  };
  const last = dateOf(used[used.length - 1]);
  const title = `${shortDate(mon)} – ${new Date(last).getMonth() === new Date(mon).getMonth() ? new Date(last).getDate() : shortDate(last)}`;
  return `<section class="ak-card sc-weekc">
    <div class="sc-wnav"><span class="sc-wtitle">${title}</span>
      <button class="ak-circle sm" data-week="-1" aria-label="Earlier week" title="Earlier week">${svg("chevronLeft")}</button>
      <button class="ak-ghost sm" data-week="0" ${weekOff ? "" : "disabled"}>This week</button>
      <button class="ak-circle sm" data-week="1" aria-label="Later week" title="Later week">${svg("chevronRight")}</button></div>
    <div class="sc-week-wrap"><div class="sc-week" style="--n:${used.length}">
    <div></div>${used.map(d => { const day = dateOf(d), td = day === dayStart(t); return `<div class="sc-dh ${td ? "today" : ""}"><span>${DAY_SHORT[d]}</span><b>${new Date(day).getDate()}</b></div>`; }).join("")}
    <div class="sc-hours" style="height:${(hi - lo) * H}px">${hours.map(h => `<span style="top:${(h - lo) * H}px">${new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" })}</span>`).join("")}</div>
    ${used.map(col).join("")}
  </div></div></section>`;
}

/** The Now card: the class on now with a note box, then what's next and the gap after it. */
async function nowCard(st, t) {
  const x = st.now, n = st.next, out = [];
  const row = (label, y, sub, big) => `<button class="sc-nw ${big ? "big" : ""}" data-course="${y.course.id}"><span class="sc-bar" style="background:${colorOf(y.course)}"></span><span class="grow"><span class="t">${esc(y.course.code)} <span class="sc-kind">${esc(label)}</span></span><span class="s">${esc(sub)}</span></span></button>`;
  if (x) {
    const pct = Math.round((t - x.start) / (x.end - x.start) * 100);
    out.push(row(KINDS[x.meeting.kind] || "Class", x, `${x.meeting.room ? x.meeting.room + " · " : ""}ends in ${inTime(x.end - t)}`, true),
      `<span class="sc-prog"><i style="width:${pct}%;background:${colorOf(x.course)}"></i></span>`,
      `<form class="sc-qn" data-course="${esc(x.course.code)}" autocomplete="off"><input placeholder="Quick note for ${esc(x.course.code)}…" aria-label="Quick note for ${esc(x.course.code)}"><button class="ak-ghost sm" type="submit">Save</button></form>`);
  }
  if (n) {
    if (x) out.push(`<span class="sc-hr"></span>`);
    out.push(row("next", n, `${fmtTime(n.meeting.start)} · in ${inTime(n.start - t)}${n.meeting.room ? " · " + n.meeting.room : ""}`, !x));
    const after = st.today.find(y => y.start >= n.end), gap = after ? after.start - n.end : 0;
    if (gap >= 30 * 6e4) {
      let fit = null;
      try { const ag = await import("../../agenda.js"); fit = (await ag.list()).filter(i => i.kind !== "ping" && i.estMin && i.estMin * 6e4 <= gap).sort((a, b) => (a.due || Infinity) - (b.due || Infinity))[0]; } catch (e) { /* ignore */ }
      out.push(`<span class="sc-free"><span class="sc-free-ic">${appIcon(fit && fit.app === "milestones" ? "milestones" : "today")}</span><span><b>${inTime(gap)} free</b> after ${esc(n.course.code)}.${fit ? ` Fits ${esc(fit.title)}.` : ""}</span></span>`);
    }
  }
  if (!x && !n) {
    const nd = st.nextDay;
    out.push(`<div class="sc-nw"><span class="grow"><span class="t">${st.off.off ? esc(st.off.label) : st.today.length ? "Done with classes for today" : "No classes today"}</span>${nd ? `<span class="s">Next: ${esc(nd.course.code)} ${nd.inDays === 1 ? "tomorrow" : new Date(nd.start).toLocaleDateString(undefined, { weekday: "long" })} at ${fmtTime(nd.meeting.start)}</span>` : ""}</span></div>`);
  }
  const left = st.today.filter(y => y.start > t).length - (n ? 1 : 0);
  if (left > 0) out.push(`<span class="sc-more">+ ${left} more class${left === 1 ? "" : "es"} later today</span>`);
  const when = new Date(t).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  return `<section class="ak-card sc-nowc">${kLabel(x ? "Now" : "Up next", esc(when))}${out.join("")}</section>`;
}

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  const t = Date.now();
  const st = await status(t);
  const { courses, sem } = st;
  root.querySelectorAll(".sc-tabs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.tab === tab));

  // status chip: where you are in the semester
  const chip = $("#sc-status");
  let chipText = "";
  if (sem.start && sem.end) {
    const w0 = monday(sem.start), total = Math.ceil((dayStart(sem.end) + D - w0) / (7 * D));
    if (t < sem.start) chipText = `Classes start ${shortDate(sem.start)}`;
    else if (t > dayStart(sem.end) + D) chipText = "The semester is over";
    else chipText = `Week ${Math.floor((dayStart(t) - w0) / (7 * D)) + 1} of ${total} · last day ${shortDate(sem.end)}`;
  }
  chip.hidden = !chipText; chip.textContent = chipText;

  let main = "";
  if (!courses.length) {
    main = `<div class="ak-card"><div class="ap-empty"><b>Add your classes</b>Type one line per class above, like<br><code>CS 18000 MWF 9:30-10:20 LWSN B151</code><br>Add labs and PSOs the same way, with “lab” or “pso”.</div></div>`;
  } else if (tab === "today") {
    const head = st.off.off ? `<div class="ak-card sc-off"><b>${esc(st.off.label)}</b><span>No classes today.</span></div>` : "";
    main = head + (st.today.length
      ? `<section>${kLabel("Today", `${st.today.length} class${st.today.length === 1 ? "" : "es"}`)}<div class="sc-list">${st.today.map(x => meetingRow(x, t)).join("")}</div></section>`
      : st.off.off ? "" : `<div class="ak-card"><div class="ap-empty"><b>No classes today</b>${st.nextDay ? `Next: ${esc(st.nextDay.course.code)} ${st.nextDay.inDays === 1 ? "tomorrow" : new Date(st.nextDay.start).toLocaleDateString(undefined, { weekday: "long" })} at ${fmtTime(st.nextDay.meeting.start)}` : ""}</div></div>`);
  } else {
    main = weekHtml(courses, sem, t);
  }

  const courseRows = courses.map(c => `<div class="sc-crow">
      <span class="sc-cdot" style="--c:${colorOf(c)}"><i></i></span>
      <span class="grow"><span class="t">${esc(c.code)}${c.name ? ` <span class="sc-kind">${esc(c.name)}</span>` : ""}</span><span class="s">${esc(meetSummary(c))}</span></span>
      <button class="ak-circle sm" data-course="${c.id}" aria-label="Notes for ${esc(c.code)}" title="Notes for ${esc(c.code)}">${svg("notebook")}</button>
      <button class="ak-circle sm" data-edit="${c.id}" aria-label="Edit ${esc(c.code)}" title="Edit ${esc(c.code)}">${svg("pencil")}</button></div>`).join("");

  const brk = sem.breaks || [];
  const semPct = sem.start && sem.end ? Math.max(0, Math.min(100, Math.round((t - sem.start) / (dayStart(sem.end) + D - sem.start) * 100))) : 0;
  const semHtml = `<section class="ak-card sc-semc">${kLabel("Semester", `<button class="sc-link" id="sc-sem-edit">${sem.start && sem.end ? "Edit dates" : "Set dates"}</button>`)}
    ${sem.start && sem.end ? `<span class="sc-semd">${shortDate(sem.start)} – ${shortDate(sem.end)}</span><span class="sc-semp"><i style="width:${semPct}%"></i></span>
      ${brk.length ? `<span class="sc-brks">${brk.map(b => `<span><b>${esc(b.label)}</b>${shortDate(b.from)}${b.to && dayStart(b.to) !== dayStart(b.from) ? `–${new Date(b.to).getMonth() === new Date(b.from).getMonth() ? new Date(b.to).getDate() : shortDate(b.to)}` : ""}</span>`).join("")}</span>` : ""}
      <span class="sc-note">No classes on breaks. Milestones moves steps off them.</span>`
    : `<span class="sc-note">Not set. Add the first and last day so the widget goes quiet on days off.</span>`}</section>`;

  // the minute timer redraws: keep a half-typed note
  const qn = $(".sc-qn input"), draft = qn ? qn.value : "", typing = qn && document.activeElement === qn;
  $("#sc-main").innerHTML = main;
  $("#sc-side").innerHTML = (courses.length ? await nowCard(st, t) : "")
    + (courses.length ? `<section class="ak-card sc-courses">${kLabel("Courses", `${courses.length} · used by every app`)}${courseRows}</section>` : "")
    + semHtml;
  $("#sc-sem-edit").onclick = () => openSemester(sem);
  const qn2 = $(".sc-qn input");
  if (qn2) { qn2.value = draft; if (typing) qn2.focus(); import("./class.js").then(m => m.wireNoteBox(qn2.form, { toast: ctx0.toast })); }
}

function preview(text) {
  if (!text.trim()) return "";
  const p = parseClassLine(text);
  return [
    p.code ? `<span class="chip">${esc(p.code)}</span>` : `<span class="chip" style="color:var(--muted)">course code?</span>`,
    p.days ? `<span class="chip">${daysLabel(p.days)}</span>` : `<span class="chip" style="color:var(--muted)">days?</span>`,
    p.start ? `<span class="chip">${svg("clock")}${fmtTime(p.start)} – ${fmtTime(p.end)}</span>` : `<span class="chip" style="color:var(--muted)">time?</span>`,
    `<span class="chip">${esc(KINDS[p.kind])}</span>`,
    p.room ? `<span class="chip">${esc(p.room)}</span>` : "",
  ].join("");
}

/* ---------- course sheet ---------- */
function meetingEditor(m) {
  return `<div class="sc-meet" data-mid="${m.id}">
    <div class="two">
      <label>Type<select class="field" data-k="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${m.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label>Room<input class="field" data-k="room" value="${esc(m.room)}" placeholder="LWSN B151"></label>
    </div>
    <div class="ap-days" role="group" aria-label="Days">${WEEK.split("").map(d => `<button type="button" data-day="${d}" aria-pressed="${(m.days || "").includes(d)}">${DAY_BTN[d]}</button>`).join("")}</div>
    <div class="three">
      <label>Starts<input class="field" type="time" data-k="start" value="${esc(m.start)}"></label>
      <label>Ends<input class="field" type="time" data-k="end" value="${esc(m.end)}"></label>
      <label>&nbsp;<button type="button" class="pill-btn secondary" data-act="rm-meet" style="color:var(--bad)">Remove</button></label>
    </div>
  </div>`;
}

function openCourse(c) {
  const isNew = !c;
  c = c || { code: "", name: "", color: SWATCHES[0], meetings: [{ id: uid(), days: "", start: "", end: "", room: "", kind: "lecture" }] };
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet" role="dialog" aria-modal="true" aria-label="${isNew ? "New course" : "Edit course"}">
    <h2>${isNew ? "New course" : esc(c.code)}</h2>
    <div class="two">
      <label>Code<input class="field" name="code" required value="${esc(c.code)}" placeholder="CS 18000"></label>
      <label>Name<input class="field" name="name" value="${esc(c.name)}" placeholder="Problem Solving"></label>
    </div>
    <label>Color<span class="sc-swatches">${SWATCHES.map(s => `<button type="button" data-color="${s}" aria-label="Color ${s}" aria-pressed="${colorOf(c) === s}" style="background:${s}"></button>`).join("")}<input type="color" name="color" value="${esc(colorOf(c))}" aria-label="Custom color"></span></label>
    <div class="sc-meets">${(c.meetings || []).map(meetingEditor).join("")}</div>
    <button type="button" class="link-btn" data-act="add-meet" style="align-self:flex-start">+ Add a lab, PSO or another meeting</button>
    <span class="ap-err" id="sc-err"></span>
    <div class="acts">
      ${isNew ? "<span></span>" : `<button type="button" class="pill-btn secondary" data-act="del" style="color:var(--bad)">Delete course</button>`}
      <span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span>
    </div>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.addEventListener("click", async e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.day) { b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); return; }
    if (b.dataset.color) { f.color.value = b.dataset.color; f.querySelectorAll("[data-color]").forEach(x => x.setAttribute("aria-pressed", x === b)); return; }
    const act = b.dataset.act;
    if (act === "cancel") close();
    else if (act === "add-meet") f.querySelector(".sc-meets").insertAdjacentHTML("beforeend", meetingEditor({ id: uid(), days: "", start: "", end: "", room: "", kind: "lab" }));
    else if (act === "rm-meet") b.closest(".sc-meet").remove();
    else if (act === "del") {
      if (!(await ask(`Delete ${c.code}?`, "Its meeting times go too. Grades, Deadlines and Today won't link to it anymore."))) return;
      close();
      const raw = await store.get(COURSES, c.id);
      await store.remove(COURSES, c.id); render();
      ctx0.toast(`Deleted ${c.code}`, raw && { label: "Undo", run: async () => { await store.put(COURSES, c.id, raw); render(); } });
    }
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const meetings = [...f.querySelectorAll(".sc-meet")].map(el => ({
      id: el.dataset.mid,
      kind: el.querySelector('[data-k="kind"]').value,
      room: el.querySelector('[data-k="room"]').value.trim(),
      start: el.querySelector('[data-k="start"]').value,
      end: el.querySelector('[data-k="end"]').value,
      days: [...el.querySelectorAll("[data-day]")].filter(x => x.getAttribute("aria-pressed") === "true").map(x => x.dataset.day).join(""),
    }));
    const bad = meetings.find(m => !m.days || !m.start || !m.end || toMin(m.start) >= toMin(m.end));
    if (bad) { f.querySelector("#sc-err").textContent = "Each meeting needs at least one day, and a start time before its end time."; return; }
    const code = f.code.value.trim().replace(/^([a-z]{2,5})\s*(\d)/i, (_, a, b) => `${a.toUpperCase()} ${b}`);
    const data = { code, name: f.name.value.trim(), color: f.color.value, meetings };
    await store.put(COURSES, isNew ? "c-" + uid() : c.id, data);
    close(); render();
  };
  setTimeout(() => (isNew ? f.code : f.name).focus(), 50);
}

/* ---------- semester sheet ---------- */
function breakRow(b) {
  return `<div class="sc-break" data-bid="${b.id}"><input class="field" data-k="label" value="${esc(b.label)}" placeholder="Spring break" aria-label="Break name">
    <input class="field" type="date" data-k="from" value="${dateInput(b.from)}" aria-label="First day off"><input class="field" type="date" data-k="to" value="${dateInput(b.to)}" aria-label="Last day off">
    <button type="button" class="icon-btn" data-act="rm-break" aria-label="Remove break">${svg("x")}</button></div>`;
}
function openSemester(sem) {
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet" role="dialog" aria-modal="true" aria-label="Semester dates">
    <h2>Semester dates</h2>
    <p class="note">On days outside the semester or during a break, the widget and reminders know there's no class.</p>
    <div class="two">
      <label>First day of classes<input class="field" type="date" name="start" value="${dateInput(sem.start)}"></label>
      <label>Last day of classes<input class="field" type="date" name="end" value="${dateInput(sem.end)}"></label>
    </div>
    <label>Breaks and days off</label>
    <div class="sc-breaks">${(sem.breaks || []).map(breakRow).join("")}</div>
    <button type="button" class="link-btn" data-act="add-break" style="align-self:flex-start">+ Add a break</button>
    <div class="acts"><span></span><span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">Save</button></span></div>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.act === "cancel") close();
    else if (b.dataset.act === "add-break") f.querySelector(".sc-breaks").insertAdjacentHTML("beforeend", breakRow({ id: uid(), label: "", from: null, to: null }));
    else if (b.dataset.act === "rm-break") b.closest(".sc-break").remove();
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const breaks = [...f.querySelectorAll(".sc-break")].map(el => {
      const from = fromDateInput(el.querySelector('[data-k="from"]').value);
      return { id: el.dataset.bid, label: el.querySelector('[data-k="label"]').value.trim() || "Break", from, to: fromDateInput(el.querySelector('[data-k="to"]').value) || from };
    }).filter(b => b.from);
    await store.put(APP, "semester", { start: fromDateInput(f.start.value), end: fromDateInput(f.end.value), breaks });
    close(); render();
  };
}

/* ---------- app interface ---------- */
let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./schedule.css", import.meta.url).href;
  document.head.appendChild(link);
}

let timer = null;
async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("sc");
  el.innerHTML = `
    ${appBar({ id: "schedule", name: "Schedule", statusId: "sc-status", right: `<button class="ak-solid" id="sc-new" aria-label="New course">${svg("plus")}<span>New course</span></button>` })}
    <div class="ap-scroll"><div class="ap-body sc-body"><div class="sc-cols2"><div class="sc-maincol">
      <form class="sc-add" id="sc-add" autocomplete="off">
        <div class="sc-add-row">${svg("plus")}<input id="sc-add-in" placeholder="Add a class… “CS 18000 MWF 9:30-10:20 LWSN B151”" aria-label="Add a class"><button class="ak-ghost" type="submit">Add</button></div>
        <div class="sc-prev" id="sc-prev"></div>
      </form>
      <div id="sc-main"></div>
    </div><aside class="sc-side" id="sc-side"></aside></div></div></div>`;
  el.querySelector(".ak-title").insertAdjacentHTML("afterend", `<div class="ap-tabs sc-tabs" role="group" aria-label="View"><button data-tab="today">Today</button><button data-tab="week">Week</button></div>`);
  const input = $("#sc-add-in");
  input.addEventListener("input", () => { $("#sc-prev").innerHTML = preview(input.value); });
  $("#sc-add").onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await addFromLine(input.value);
      input.value = ""; $("#sc-prev").innerHTML = "";
      ctx0.toast(r.joined ? `Added a ${KINDS[r.meeting.kind].toLowerCase()} to ${r.course.code}` : `Added ${r.course.code}`);
      render();
    } catch (err) { ctx0.toast(err.message); }
  };
  el.querySelector(".sc-tabs").addEventListener("click", e => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    tab = b.dataset.tab; try { localStorage.setItem("sc-tab", tab); } catch (e2) { /* ignore */ }
    render();
  });
  $("#sc-new").onclick = () => openCourse(null);
  el.addEventListener("click", async e => {
    const wk = e.target.closest("[data-week]");
    if (wk) { weekOff = +wk.dataset.week === 0 ? 0 : weekOff + +wk.dataset.week; render(); return; }
    // the pencil edits the class; anywhere else on a class opens its sheet (room, what's due, the plan)
    const ed = e.target.closest("[data-edit]");
    if (ed) { const c = (await loadCourses()).find(x => x.id === ed.dataset.edit); if (c) openCourse(c); return; }
    const b = e.target.closest("[data-course]"); if (!b) return;
    import("./class.js").then(m => m.openClassSheet(root, b.dataset.course, { toast: ctx0.toast }));
  });
  store.onChange(ch => { if ((ch.app === COURSES || ch.app === APP) && ctx0.isActive()) render(); });
  await render();
}
/** show("") the schedule · show("class/<course id>") the schedule with that class's sheet open */
function show(arg) {
  const a = typeof arg === "string" ? arg : "";
  if (a.startsWith("class/")) {
    history.replaceState(null, "", `#${APP}`);
    import("./class.js").then(m => m.openClassSheet(root, decodeURIComponent(a.slice(6)), { toast: ctx0.toast }));
  }
  render(); clearInterval(timer); timer = setInterval(() => { if (ctx0.isActive()) render(); }, 60000); }
function hide() { clearInterval(timer); }

/** Home widget: what's on now, what's next. */
async function widget(el) {
  loadCss();
  const t = Date.now(), st = await status(t);
  const k = `<div class="w-k">${svg("calendar")}Classes</div>`;
  if (!st.courses.length) { el.innerHTML = `${k}<div class="w-dl-empty">Add your classes to see what's next.</div>`; return; }
  const line = (label, x, sub) => `<div class="w-sc"><span class="w-sc-k">${label}</span><b style="--c:${colorOf(x.course)}">${esc(x.course.code)}</b><span>${sub}</span></div>`;
  let body = "";
  if (st.now) {
    const pct = Math.round((t - st.now.start) / (st.now.end - st.now.start) * 100);
    body += line("Now", st.now, `${esc(KINDS[st.now.meeting.kind] || "Class")} · ends in ${inTime(st.now.end - t)}`) + `<div class="ap-bar-meter" style="height:6px"><i style="width:${pct}%;background:${colorOf(st.now.course)}"></i></div>`;
  }
  if (st.next) body += line(st.now ? "Next" : "Next · in " + inTime(st.next.start - t), st.next, `${fmtTime(st.next.meeting.start)}${st.next.meeting.room ? " · " + esc(st.next.meeting.room) : ""}`);
  if (!st.now && !st.next) {
    const nd = st.nextDay;
    body += `<div class="w-big">${st.off.off ? esc(st.off.label) : st.today.length ? "Done for today" : "No class today"}</div>`;
    if (nd) body += line(nd.inDays === 1 ? "Tomorrow" : new Date(nd.start).toLocaleDateString(undefined, { weekday: "long" }), nd, `${fmtTime(nd.meeting.start)}${nd.meeting.room ? " · " + esc(nd.meeting.room) : ""}`);
  } else if (!st.next && st.now) body += `<div class="w-sc"><span class="w-sc-k">Then</span><span>Done for today</span></div>`;
  el.innerHTML = k + `<div class="w-sc-list">${body}</div>`;
}

export default { id: APP, name: "Schedule", icon: "calendar", tint: "blue", mount, show, hide, widget };
