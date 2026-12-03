// Today: your day in one screen. It saves nothing of its own; it reads
//   - js/agenda.js for anything due (deadlines, project steps, to-dos)
//   - Schedule for classes
//   - Reminders for things that came due while GooseOS was closed
//   - any app's summary() for a one-line status (Wallet: money left this week)
// After 8 PM it switches to Tomorrow.
//
// summary() contract, for any app: -> { label, value, sub?, pct? (0-100), tone?: "good"|"warn"|"bad", open? } or null
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel, ask } from "../kit.js";
import { courseColor } from "../deadlines/deadlines.js";
import apps from "../index.js";
import * as agenda from "../../agenda.js";
import { status as classStatus, colorOf, fmtTime, inTime, meetingsOn } from "../schedule/schedule.js";
import { dueLabel } from "../deadlines/parse.js";
import { forToday as resetToday, togglePin } from "../reset/reset.js";
import { loadLists, byId } from "../../lists.js";
import { openClassSheet, wireNoteBox } from "../schedule/class.js";

// which list Today shows ("all" or a list id). Per device, so the laptop and phone can differ.
let listPick = "all";
try { listPick = localStorage.getItem("td-list") || "all"; } catch (e) { /* ignore */ }
function setPick(id) { listPick = id; try { localStorage.setItem("td-list", id); } catch (e) { /* ignore */ } }

const APP = "today";
const EVENING = 20;          // 8 PM: switch to "Tomorrow"
const HEAVY_MIN = 4 * 60;    // more planned work than this in a day gets a warning
const OLD_LATE = 3 * 864e5;  // overdue longer than this folds into one "old items" row
const ANYTIME_MAX = 5;       // undated to-dos shown before "show all"
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const addDays = (t, n) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() + n); return +d; };
const timeOnly = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

async function summaries() {
  const out = [];
  for (const a of apps) {
    if (!a.summary || a.hidden || a.id === APP) continue;
    try { const s = await a.summary(); if (s) out.push({ ...s, app: a, open: s.open || `#${a.id}` }); } catch (e) { console.error(e); }
  }
  return out;
}

/** Everything the screen and the widget show. */
async function gather(now = Date.now()) {
  const evening = new Date(now).getHours() >= EVENING;
  const t0 = dayStart(now), t1 = addDays(now, 1), t2 = addDays(now, 2), t4 = addDays(now, 4);
  const [all, cls, sums, missed, reset, lists] = await Promise.all([agenda.list(), classStatus(now), summaries(), store.get("reminders", "missed"),
    resetToday(now).catch(e => { console.error(e); return { pins: [], note: "", nudge: false }; }), loadLists()]);
  const pick = listPick !== "all" && lists.some(l => l.id === listPick) ? listPick : "all";
  rowLists = pick === "all" ? lists : null;
  const items = pick === "all" ? all : all.filter(i => i.list === pick);
  const todo = items.filter(i => i.due && i.kind !== "ping");
  const anytime = items.filter(i => !i.due && i.kind !== "ping");
  const allLate = todo.filter(i => i.due < now);
  // more than 3 days late: usually something you finished but never checked off
  const late = allLate.filter(i => now - i.due <= OLD_LATE), oldLate = allLate.filter(i => now - i.due > OLD_LATE);
  const today = todo.filter(i => i.due >= now && i.due < t1);
  const tomorrow = todo.filter(i => i.due >= t1 && i.due < t2);
  const soon = todo.filter(i => i.due >= (evening ? t2 : t1) && i.due < t4);
  const focusList = evening ? tomorrow : today;
  const workMin = focusList.concat(evening ? [] : late).reduce((s, i) => s + (i.estMin || 0), 0);
  const tomorrowClasses = meetingsOn(cls.courses, cls.sem, t1 + 12 * 3600e3);
  const missedList = ((missed && missed.list) || []).filter(m => now - m.at < 2 * 864e5);
  // classes belong to School: hide them when another list is picked
  const showClasses = pick === "all" || pick === "school";
  // class prep: what's due for the next class at or before it starts (deadlines and plan steps)
  const nextCls = evening ? tomorrowClasses[0] || null : cls.next || (!cls.now && cls.nextDay) || null;
  const prep = nextCls ? prepFor(all, nextCls, now) : [];
  return { now, evening, late, oldLate, anytime, today, tomorrow, soon, focusList, workMin, cls, tomorrowClasses, sums, missedList, t0, reset, lists, pick, showClasses, nextCls, prep };
}

const sameCourse = (a, b) => !!a && !!b && a.replace(/\s+/g, "").toLowerCase() === b.replace(/\s+/g, "").toLowerCase();
/** Open deadlines and milestone steps for x's course, due at or before x starts (skipping long-forgotten late ones). */
function prepFor(items, x, now) {
  return items.filter(i => (i.app === "deadlines" || i.app === "milestones") && i.due && i.due <= x.start && now - i.due <= OLD_LATE && sameCourse(i.course, x.course.code));
}

/** Time left on the right of a row: orange when late or within a day. */
function pill(i, now) {
  if (!i.due) return "";
  const ms = i.due - now, d = Math.round((dayStart(i.due) - dayStart(now)) / 864e5);
  if (ms < 0) { const late = now - i.due; return `<span class="td-when late">${late < 864e5 ? inTime(late) : Math.floor(late / 864e5) + "d"} late</span>`; }
  if (ms < 864e5) return `<span class="td-when soon">in ${ms < 3600e3 ? inTime(ms) : Math.round(ms / 3600e3) + "h"}</span>`;
  return `<span class="td-when">in ${Math.max(1, d)}d</span>`;
}
/** The small course or list chip on a row. */
function tag(i) {
  const l = rowLists && i.list && i.list !== "school" && !i.course ? byId(rowLists, i.list) : null;
  if (i.course) return `<span class="td-tag"><i style="background:${courseColor(i.course)}"></i>${esc(i.course)}</span>`;
  if (l) return `<span class="td-tag"><i style="background:${esc(l.color || "var(--k-muted)")}"></i>${esc(l.name)}</span>`;
  return "";
}
function kindLabel(i) { return i.kind === "step" ? "Step" : i.kind === "task" ? "To-do" : i.appName === "Deadlines" ? "" : i.appName; }

let rowLists = null;   // set by gather(): lists to name on rows, only when showing All
function itemRow(i, now) {
  const meta = [kindLabel(i), !i.due ? "" : i.due < now ? `was due ${dueLabel(i.due)}` : dueLabel(i.due)].filter(Boolean).map(esc).join(`<span class="td-sep">·</span>`);
  return `<div class="ap-row td-row ${i.due && i.due < now ? "is-late" : ""}" data-key="${esc(i.key)}">
    <button class="ap-check" data-act="done" aria-label="Mark done">${svg("check")}</button>
    <button class="grow td-open" data-act="open"><span class="t">${esc(i.title)}</span><span class="td-meta">${tag(i)}${meta ? `<span>${meta}</span>` : ""}</span></button>
    ${i.attach && i.attach.length ? `<button class="td-att" data-file="${esc(i.attach[0].id)}" title="Open ${esc(i.attach[0].name)}">${svg("paperclip")}<span>${esc(i.attach[0].name)}</span>${i.attach.length > 1 ? `<b>+${i.attach.length - 1}</b>` : ""}</button>` : ""}
    ${pill(i, now)}
  </div>`;
}

function classBlock(g) {
  const { cls, now, evening } = g;
  if (!cls.courses.length) return `<button class="ak-card ap-row td-setup" data-go="#schedule"><span class="td-ic">${appIcon("schedule")}</span><span class="grow"><span class="t">Add your classes</span><span class="s">Then Today shows what's on now and next.</span></span>${svg("chevronRight")}</button>`;
  const rows = [];
  const prep = x => x && x === g.nextCls && g.prep.length ? `<div class="td-prep"><span class="td-prep-k">Before ${esc(x.course.code)}</span>${g.prep.map(i => itemRow(i, now)).join("")}</div>` : "";
  const row = (label, x, sub) => `<button class="ap-row td-cls" data-class="${esc(x.course.id)}"><span class="td-bar" style="background:${colorOf(x.course)}"></span><span class="grow"><span class="t">${esc(x.course.code)} <span class="td-kind">${esc(label)}</span></span><span class="s">${esc(sub)}</span></span>${label === "now" ? `<span class="ak-chip blue">Live</span>` : ""}</button>`;
  if (evening) {
    if (g.tomorrowClasses.length) {
      const f = g.tomorrowClasses[0];
      rows.push(row("first class tomorrow", f, `${fmtTime(f.meeting.start)}${f.meeting.room ? " · " + f.meeting.room : ""} · ${g.tomorrowClasses.length} class${g.tomorrowClasses.length === 1 ? "" : "es"} tomorrow`), prep(f));
    } else rows.push(`<div class="ap-row"><span class="grow"><span class="t">No classes tomorrow</span></span></div>`);
  } else {
    if (cls.now) rows.push(row("now", cls.now, `ends in ${inTime(cls.now.end - now)}${cls.now.meeting.room ? " · " + cls.now.meeting.room : ""}`),
      `<form class="td-qn" data-course="${esc(cls.now.course.code)}" autocomplete="off"><input class="field" placeholder="Quick note for ${esc(cls.now.course.code)}…" aria-label="Quick note for ${esc(cls.now.course.code)}"><button class="pill-btn secondary" type="submit">Save</button></form>`);
    if (cls.next) rows.push(row("next", cls.next, `${fmtTime(cls.next.meeting.start)} · in ${inTime(cls.next.start - now)}${cls.next.meeting.room ? " · " + cls.next.meeting.room : ""}`), prep(cls.next));
    const left = cls.today.filter(x => x.start > now).length - (cls.next ? 1 : 0);
    if (left > 0) rows.push(`<div class="ap-row"><span class="grow"><span class="s">+ ${left} more class${left === 1 ? "" : "es"} later today</span></span></div>`);
    if (!cls.now && !cls.next) rows.push(`<div class="ap-row"><span class="grow"><span class="t">${cls.off.off ? esc(cls.off.label) : cls.today.length ? "Done with classes for today" : "No classes today"}</span>${cls.nextDay ? `<span class="s">Next: ${esc(cls.nextDay.course.code)} ${cls.nextDay.inDays === 1 ? "tomorrow" : new Date(cls.nextDay.start).toLocaleDateString(undefined, { weekday: "long" })} at ${fmtTime(cls.nextDay.meeting.start)}</span>` : ""}</span></div>`, prep(cls.nextDay));
  }
  return `<section class="ak-card td-classes">${kLabel(evening ? "Tomorrow's classes" : "Classes", "from Schedule")}${rows.join("")}</section>`;
}

function sumCard(s) {
  const tone = s.tone ? ` ${s.tone}` : "";
  const ring = typeof s.pct === "number" ? Math.max(0, Math.min(100, s.pct)) / 100 : null;
  return `<button class="td-sum${tone}" data-go="${esc(s.open)}">
    <span class="td-sum-k"><span class="td-ic">${appIcon(s.app.id, { ring })}</span>${esc(s.label)}</span>
    <span class="td-sum-v">${esc(s.value)}</span>
    ${s.sub ? `<span class="td-sum-s">${esc(s.sub)}</span>` : ""}
  </button>`;
}

/* ---------- view ---------- */
let ctx0, root, timer = null, showOld = false, showAllAnytime = false;
const $ = s => root.querySelector(s);

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  const g = await gather();
  const { now, evening } = g;
  const dateText = new Date(evening ? addDays(now, 1) : now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const focusTitle = evening ? "Due tomorrow" : "Due today";
  const parts = [];

  const st = $("#td-status");
  if (st) st.hidden = false;
  if (st) st.textContent = evening ? `${timeOnly(now)} · Showing tomorrow` : `${timeOnly(now)} · Switches to tomorrow at 8 PM`;
  const sec = (name, n, body, cls = "") => `<section class="td-sec ${cls}" aria-label="${esc(name)}">${kLabel(name, n)}${body}</section>`;

  parts.push(`<header class="td-head"><div><div class="td-eyebrow">${evening ? "Tonight, getting ready for" : "Today"}</div><h2>${esc(dateText)}</h2></div>
    <button class="pill-btn" id="td-add">${svg("plus")} Quick add</button></header>`);
  parts.push(`<div class="td-lists" role="group" aria-label="Show list">${[{ id: "all", name: "All" }, ...g.lists].map(l =>
    `<button data-list="${esc(l.id)}" aria-pressed="${g.pick === l.id}">${l.color ? `<i style="background:${esc(l.color)}"></i>` : ""}${esc(l.name)}</button>`).join("")}</div>`);

  if (g.missedList.length) parts.push(`<button class="ak-card td-banner" data-go="#reminders"><span class="td-ic big">${appIcon("reminders")}</span><span class="grow"><span class="t">${g.missedList.length} reminder${g.missedList.length === 1 ? "" : "s"} came due while GooseOS was closed</span><span class="s">${esc(g.missedList.slice(0, 3).map(m => m.title).join(" · "))}</span></span>${svg("chevronRight")}</button>`);

  const rs = g.reset;
  if (rs.nudge) parts.push(`<button class="ak-card td-banner" data-go="#reset"><span class="td-ic big">${appIcon("reset")}</span><span class="grow"><span class="t">Plan next week</span><span class="s">Five minutes: what's due, what's behind, your top 3.</span></span>${svg("chevronRight")}</button>`);
  const note = rs.note ? `<section class="ak-card td-note">${kLabel("From Sunday you")}<span>${esc(rs.note)}</span></section>` : "";
  const pins = rs.pins.length ? `<section class="ak-card td-pins">${kLabel("Must do this week", `${rs.pins.filter(p => p.done).length}/${rs.pins.length}`)}${rs.pins.map(p => `<div class="td-pin ${p.done ? "done" : ""}">
      <button class="ap-check" data-act="pin" data-week="${rs.week}" data-pin="${esc(p.id)}" aria-label="${p.done ? "Done" : "Mark done"}">${svg("check")}</button>
      <button class="grow td-open" data-go="${esc(p.open)}"><span class="t">${esc(p.title)}</span>${p.sub ? `<span class="s">${esc(p.sub)}</span>` : ""}</button></div>`).join("")}</section>` : "";
  if (note || pins) parts.push(`<div class="td-pair">${note}${pins}</div>`);

  const nOld = g.oldLate.length;
  if (g.late.length || nOld) parts.push(sec("Overdue", g.late.length + nOld, `<div class="td-list">${g.late.map(i => itemRow(i, now)).join("")}
    ${nOld ? `<div class="ap-row td-old"><span class="grow"><span class="t">${nOld} older item${nOld === 1 ? "" : "s"}</span><span class="s">More than 3 days late. Probably done already?</span></span>
      <button class="ak-ghost" data-act="old-show">${showOld ? "Hide" : "Show"}</button><button class="ak-ghost" data-act="old-done">Mark all done</button></div>
      ${showOld ? g.oldLate.map(i => itemRow(i, now)).join("") : ""}` : ""}</div>`, "late"));

  const planned = g.workMin ? ` · about ${g.workMin >= 60 ? `${Math.floor(g.workMin / 60)}h${g.workMin % 60 ? ` ${g.workMin % 60}m` : ""}` : `${g.workMin} min`} planned` : "";
  parts.push(sec(focusTitle, `${g.focusList.length}${planned}`, `${g.workMin > HEAVY_MIN ? `<span class="ak-chip orange td-heavy">about ${Math.round(g.workMin / 60)}h of planned work. That's a lot for one day.</span>` : ""}${g.focusList.length
    ? `<div class="td-list">${g.focusList.map(i => itemRow(i, now)).join("")}</div>`
    : `<div class="td-list"><div class="ap-empty"><b>Nothing due ${evening ? "tomorrow" : "today"}</b>${g.soon.length ? `Next up: ${esc(g.soon[0].title)}, ${esc(dueLabel(g.soon[0].due))}.` : "Enjoy it."}</div></div>`}`));

  if (g.anytime.length) {
    const list = showAllAnytime ? g.anytime : g.anytime.slice(0, ANYTIME_MAX);
    parts.push(sec("Anytime", g.anytime.length, `<div class="td-list">${list.map(i => itemRow(i, now)).join("")}
      ${g.anytime.length > ANYTIME_MAX ? `<button class="ap-row td-more" data-act="anytime-more"><span class="grow"><span class="s">${showAllAnytime ? "Show fewer" : `Show all ${g.anytime.length}`}</span></span></button>` : ""}</div>`));
  }

  if (g.soon.length) parts.push(sec("Coming up", g.soon.length, `<div class="td-list">${g.soon.map(i => itemRow(i, now)).join("")}</div>`));

  const side = `${g.showClasses ? classBlock(g) : ""}
    ${g.sums.length ? `<section class="td-glance">${kLabel("At a glance")}<div class="td-sums">${g.sums.map(sumCard).join("")}</div></section>` : ""}`;

  // the minute timer redraws Today: keep a half-typed class note
  const qn = $(".td-qn input"), draft = qn ? qn.value : "", typing = qn && document.activeElement === qn;
  $("#td-body").innerHTML = `<div class="td-cols2"><div class="td-main">${parts.join("")}</div><aside class="td-side">${side}</aside></div>`;
  const qn2 = $(".td-qn input");
  if (qn2) { qn2.value = draft; if (typing) qn2.focus(); wireNoteBox(qn2.form, { toast: ctx0.toast }); }
  $("#td-add").onclick = async () => { const cap = await import("../../capture.js"); cap.open(); };
}

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./today.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("td");
  el.innerHTML = `${appBar({ id: "today", name: "Today", statusId: "td-status" })}
    <div class="ap-scroll"><div class="ap-body" id="td-body"></div></div>`;
  el.addEventListener("click", async e => {
    const fb = e.target.closest("[data-file]");
    if (fb) { const m = await import("../milestones/milestones.js"); m.openAttachment(fb.dataset.file); return; }
    const cl = e.target.closest("[data-class]");
    if (cl) { openClassSheet(root, cl.dataset.class, { toast: ctx0.toast }); return; }
    const lp = e.target.closest("[data-list]");
    if (lp) { setPick(lp.dataset.list); render(); return; }
    const go = e.target.closest("[data-go]");
    if (go) { location.hash = go.dataset.go.replace(/^#/, ""); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    if (b.dataset.act === "old-show") { showOld = !showOld; render(); return; }
    if (b.dataset.act === "anytime-more") { showAllAnytime = !showAllAnytime; render(); return; }
    if (b.dataset.act === "old-done") {
      const g = await gather();
      if (!g.oldLate.length || !(await ask(`Mark ${g.oldLate.length} old overdue item${g.oldLate.length === 1 ? "" : "s"} as done?`, "", "Mark done", { danger: false }))) return;
      for (const i of g.oldLate) await agenda.complete(i.key);
      showOld = false; ctx0.toast(`Marked ${g.oldLate.length} done.`); render(); return;
    }
    if (b.dataset.act === "pin") {
      if (b.closest(".td-pin").classList.contains("done")) return;
      await togglePin(+b.dataset.week, b.dataset.pin); ctx0.toast("Must-do done."); render(); return;
    }
    const key = b.closest("[data-key]").dataset.key;
    if (b.dataset.act === "done") {
      await agenda.complete(key);
      ctx0.toast("Marked done.");
      render();
    } else if (b.dataset.act === "open") {
      const it = (await agenda.list({ done: true })).find(i => i.key === key);
      if (it) location.hash = it.open.replace(/^#/, "");
    }
  });
  store.onChange(() => { if (ctx.isActive()) { clearTimeout(rt); rt = setTimeout(render, 250); } });
  await render();
}
let rt = null;
function show() { render(); clearInterval(timer); timer = setInterval(() => { if (ctx0.isActive()) render(); }, 60000); }
function hide() { clearInterval(timer); }

/** The big widget at the top of the home screen. */
async function widget(el) {
  loadCss();
  const g = await gather();
  const { now, evening } = g;
  const list = [...(evening ? [] : g.late), ...g.focusList].slice(0, 3);
  const more = (evening ? 0 : g.late.length) + g.focusList.length - list.length;
  const c = g.cls;
  let classLine = "";
  if (c.courses.length && g.showClasses) {
    if (evening) { const f = g.tomorrowClasses[0]; classLine = f ? `First class tomorrow: <b>${esc(f.course.code)}</b> at ${fmtTime(f.meeting.start)}` : "No classes tomorrow"; }
    else if (c.now) classLine = `Now: <b>${esc(c.now.course.code)}</b>, ends in ${inTime(c.now.end - now)}${c.next ? ` · next ${esc(c.next.course.code)} at ${fmtTime(c.next.meeting.start)}` : ""}`;
    else if (c.next) classLine = `Next class: <b>${esc(c.next.course.code)}</b> at ${fmtTime(c.next.meeting.start)}${c.next.meeting.room ? ` · ${esc(c.next.meeting.room)}` : ""}`;
    else classLine = c.today.length ? "Done with classes for today" : "No classes today";
  }
  el.innerHTML = `<div class="w-k">${svg(evening ? "moon" : "sun")}${evening ? "Tomorrow" : "Today"}${g.pick !== "all" ? ` · ${esc(byId(g.lists, g.pick).name)}` : ""}${g.late.length && !evening ? ` · <span style="color:var(--bad)">${g.late.length} overdue</span>` : ""}</div>
    <div class="w-td-list">${list.length ? list.map(i => `<div class="w-td ${i.due < now ? "late" : i.due - now < 3 * 3600e3 ? "soon" : ""}"><b>${esc(i.title)}</b><span>${esc([i.course, i.due < now ? "late" : timeOnly(i.due)].filter(Boolean).join(" · "))}</span></div>`).join("")
      : `<div class="w-td-empty">Nothing due ${evening ? "tomorrow" : "today"}${g.soon.length ? `. Next: ${esc(g.soon[0].title)}, ${esc(dueLabel(g.soon[0].due))}` : ""}.</div>`}
      ${more > 0 ? `<div class="w-td-more">+ ${more} more</div>` : ""}</div>
    <div class="w-td-foot">${classLine ? `<span>${svg("calendar")}${classLine}</span>` : ""}${g.sums.map(s => `<span>${svg(s.app.icon)}${esc(s.label)}: <b>${esc(s.value)}</b></span>`).join("")}</div>`;
}

export default { id: APP, name: "Today", icon: "sun", tint: "warm", wideWidget: true, topWidget: true, mount, show, hide, widget };
