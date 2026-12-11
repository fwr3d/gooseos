// Nag Reminders: every dated item from js/agenda.js gets notifications that
// come more often as the due time gets closer, and keep coming once it's late,
// until you mark it done or snooze it.
//
// Saved items (app "reminders"):
//   "settings":  { intensity: "chill"|"normal"|"relentless", quietFrom: "01:00", quietTo: "08:00", holdInClass: true,
//                  byList: { <list id>: "chill"|"normal"|"relentless"|"off" },   lists that nag differently (missing = same as intensity)
//                  feedSkip: [<list id>] }                                       lists left out of the phone calendar
//   "missed":    { list: [{ key, title, at }] }  reminders that came due while GooseOS was closed
//   <agenda key>: { sent: ["3d", "1d", ...], snoozedUntil }
//
// It runs while GooseOS is open (an installed window counts, even minimized).
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel, ask } from "../kit.js";
import { courseColor } from "../deadlines/deadlines.js";
import * as agenda from "../../agenda.js";
import * as notify from "../../notify.js";
import { isInClass } from "../schedule/schedule.js";
import { dueLabel } from "../deadlines/parse.js";
import * as feed from "../../feed.js";
import * as sync from "../../sync.js";
import { loadLists } from "../../lists.js";

const APP = "reminders";
const H = 3600e3, D = 24 * H;
const DEFAULTS = { intensity: "normal", quietFrom: "01:00", quietTo: "08:00", holdInClass: true, byList: {}, feedSkip: [] };

/** How hard one item nags: its list's setting, or the main one. "off" = never. */
export function intensityFor(item, settings) {
  const own = item && item.list && settings.byList ? settings.byList[item.list] : null;
  return own || settings.intensity;
}
const RAMPS = {
  chill: ["1d", "1h"],
  normal: ["3d", "1d", "morning", "3h", "1h"],
  relentless: ["3d", "1d", "morning", "6h", "3h", "1h", "30m"],
};
const OFFSETS = { "3d": 3 * D, "1d": D, "6h": 6 * H, "3h": 3 * H, "1h": H, "30m": 30 * 60e3 };
const RAMP_TEXT = {
  chill: "1 day and 1 hour before",
  normal: "3 days, 1 day, the morning of, 3 hours and 1 hour before",
  relentless: "3 days, 1 day, the morning of, 6 h, 3 h, 1 h and 30 min before",
};
const LATE_EVERY = 2 * H, LATE_FOR = 3 * D;
const STALE = 10 * 60e3;   // a step this old when GooseOS opens goes to "missed" instead of buzzing

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const toMin = s => { const [h, m] = String(s || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
function ago(ms) { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; }

export async function getSettings() { return { ...DEFAULTS, ...((await store.get(APP, "settings")) || {}) }; }

/** The reminder times for one item: [{ id, at }]. */
export function stepsFor(item, settings, now = Date.now()) {
  if (!item.due) return [];
  const due = item.due;
  if (item.kind === "ping") return [{ id: "at", at: due }];
  const intensity = intensityFor(item, settings);
  if (intensity === "off") return [];
  const ids = item.kind === "deadline" || item.kind === "exam" ? RAMPS[intensity] || RAMPS.normal : ["1d", "morning"];
  const out = [];
  for (const id of ids) {
    if (id === "morning") {
      const m = new Date(due); m.setHours(9, 0, 0, 0);
      if (due - m.getTime() >= 2 * H) out.push({ id, at: m.getTime() });
    } else out.push({ id, at: due - OFFSETS[id] });
  }
  // a step (a study session, a piece of a project) is something you sit down and do: ping when it starts
  if (item.kind === "step") out.push({ id: "start", at: due });
  if (item.kind === "deadline" || item.kind === "step") {
    for (let t = due + LATE_EVERY, n = 1; t <= Math.min(now, due + LATE_FOR); t += LATE_EVERY, n++) out.push({ id: `late${n}`, at: t, late: true });
  }
  // drop steps that bunch up (e.g. "1 day" and "morning of" within the same hour)
  out.sort((a, b) => a.at - b.at);
  return out.filter((s, i) => i === 0 || s.at - out[i - 1].at >= 20 * 60e3 || s.late);
}

function inQuiet(settings, t) {
  const d = new Date(t), m = d.getHours() * 60 + d.getMinutes(), a = toMin(settings.quietFrom), b = toMin(settings.quietTo);
  return a === b ? false : a < b ? m >= a && m < b : m >= a || m < b;
}

function whenText(item, now) {
  const left = item.due - now;
  if (item.kind === "ping") return "";
  if (item.kind === "step" && left <= 0 && left > -15 * 60e3) return `Time to start${item.estMin ? ` · about ${item.estMin} min` : ""}`;
  if (left < 0) return `Overdue by ${ago(-left)} · was due ${dueLabel(item.due)}`;
  if (left < H) return `Due in ${Math.max(1, Math.round(left / 60000))} min`;
  if (left < D) return `Due in ${Math.round(left / H)} hours · ${dueLabel(item.due)}`;
  return `Due ${dueLabel(item.due)}`;
}
const titleOf = item => (item.course ? `${item.course} · ` : "") + item.title;

/* ---------- the scheduler ---------- */
let ctx0 = null, bootAt = Date.now(), ticking = false, lastFired = 0;

async function tick() {
  if (ticking) return; ticking = true;
  try {
    const now = Date.now();
    const [settings, items] = await Promise.all([getSettings(), agenda.list()]);
    const quiet = inQuiet(settings, now);
    const cls = settings.holdInClass ? await isInClass(now).catch(() => null) : null;
    const missed = [];
    for (const item of items) {
      if (!item.due || item.done) continue;
      const st = await store.get(APP, item.key);
      if (!st) { await store.put(APP, item.key, { sent: [], seen: now }); continue; }   // first time we see it
      const steps = stepsFor(item, settings, now).filter(s => s.at <= now);
      if (!steps.length) continue;
      const sent = new Set(st.sent || []);
      // steps that were already past when the item showed up (you just added it) never buzz
      // a start ping over 2 hours old is skipped too: by then the "still not done" nudge has taken over
      const early = steps.filter(s => (s.at < (st.seen || 0) || (s.id === "start" && s.at < now - LATE_EVERY)) && !sent.has(s.id));
      if (early.length) { early.forEach(s => sent.add(s.id)); await store.put(APP, item.key, { ...st, sent: [...sent] }); }
      let todo = steps.filter(s => !sent.has(s.id));
      const snoozeDue = st.snoozedUntil && st.snoozedUntil <= now && !st.snoozeFired;
      if (st.snoozedUntil && st.snoozedUntil > now) continue;
      if (!todo.length && !snoozeDue) continue;
      const latest = todo[todo.length - 1] || { id: "snooze", at: st.snoozedUntil };
      // came due while GooseOS was closed → list it as missed, don't buzz for old news
      if (latest.at < bootAt - STALE) {
        missed.push({ key: item.key, title: titleOf(item), at: latest.at });
        await store.put(APP, item.key, { ...st, sent: [...sent, ...todo.map(s => s.id)], snoozeFired: true });
        continue;
      }
      if (quiet && !item.loud) continue;   // loud: something you asked to hear about right away
      if (cls && !item.loud && item.due > cls.end) continue;   // hold until class ends, unless it's due before then
      const ok = await fire(item, now);
      if (ok || notify.permission() !== "granted") await store.put(APP, item.key, { ...st, sent: [...sent, ...todo.map(s => s.id)], snoozeFired: true });
    }
    if (missed.length) {
      const cur = (await store.get(APP, "missed")) || { list: [] };
      const keys = new Set(missed.map(m => m.key));
      await store.put(APP, "missed", { list: [...missed, ...cur.list.filter(m => !keys.has(m.key))].slice(0, 20) });
      if (ctx0) ctx0.toast(`${missed.length} reminder${missed.length === 1 ? "" : "s"} came due while GooseOS was closed.`, { label: "See", run: () => { location.hash = "reminders"; document.querySelector(".toast").hidden = true; } });
    }
  } catch (e) { console.error("reminders", e); }
  finally { ticking = false; }
}

async function fire(item, now) {
  const body = whenText(item, now);
  const shown = await notify.show(item.kind === "ping" ? item.title : titleOf(item), {
    body: item.kind === "ping" ? item.body || "" : body, tag: item.key, data: { key: item.key, open: item.open },
    actions: item.kind === "ping" ? [] : [{ action: "done", title: "Done" }, notifSnooze(now)],
  });
  if (!shown && ctx0 && now - lastFired > 4000) {
    // no notification permission: at least show it inside GooseOS
    ctx0.toast(`${titleOf(item)} · ${body}`, { label: "Open", run: () => { location.hash = item.open.replace(/^#/, ""); document.querySelector(".toast").hidden = true; } });
  }
  lastFired = now;
  return shown;
}

/** Snooze choices: 1 hour, tonight at 8, tomorrow at 9 AM. "Tonight" only before 7 PM. */
const TONIGHT = 20, MORNING = 9;
function snoozeTimes(now = Date.now()) {
  const d = new Date(now), at = (dayOff, h) => { const x = new Date(d); x.setDate(x.getDate() + dayOff); x.setHours(h, 0, 0, 0); return +x; };
  const out = [{ id: "1h", label: "1 hour", at: now + H, msg: "Snoozed for 1 hour." }];
  if (d.getHours() < TONIGHT - 1) out.push({ id: "tonight", label: "Tonight", at: at(0, TONIGHT), msg: "Snoozed until 8 PM." });
  // before 5 AM, "tomorrow morning" means later today
  out.push({ id: "am", label: "Tomorrow morning", at: at(d.getHours() < 5 ? 0 : 1, MORNING), msg: "Snoozed until 9 AM." });
  return out;
}

export async function snooze(key, ms = H) { return snoozeTo(key, Date.now() + ms); }
export async function snoozeTo(key, until) {
  const st = (await store.get(APP, key)) || { sent: [] };
  await store.put(APP, key, { ...st, snoozedUntil: until, snoozeFired: false });
}

/** The notification's snooze button: 1 hour in the daytime, tomorrow morning in the evening. */
function notifSnooze(now = Date.now()) {
  return new Date(now).getHours() >= 18 || new Date(now).getHours() < 5
    ? { action: "snooze-am", title: "Snooze till morning" } : { action: "snooze", title: "Snooze 1 hour" };
}

async function onAction({ action, data }) {
  const key = data && data.key; if (!key) return;
  if (action === "done") { await agenda.complete(key); if (ctx0) ctx0.toast("Marked done."); }
  else if (action === "snooze") { await snooze(key); if (ctx0) ctx0.toast("Snoozed for 1 hour."); }
  else if (action === "snooze-am") { const t = snoozeTimes().find(s => s.id === "am"); await snoozeTo(key, t.at); if (ctx0) ctx0.toast(t.msg); }
}

function start(ctx) {
  ctx0 = ctx; bootAt = Date.now();
  notify.onAction(onAction);
  setTimeout(tick, 2500);
  setInterval(tick, 30000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
  // first run: offer to turn notifications on (needs a click, so it rides on the toast button)
  setTimeout(async () => {
    if (notify.permission() !== "default") return;
    const items = await agenda.list();
    if (!items.some(i => i.due)) return;
    ctx.toast("Turn on reminders so deadlines can't sneak up on you.", { label: "Turn on", run: async () => { document.querySelector(".toast").hidden = true; const p = await notify.ask(); ctx.toast(p === "granted" ? "Reminders are on." : "Reminders stay inside GooseOS. You can turn them on in the Reminders app."); } });
  }, 5000);
}

/* ---------- view ---------- */
let root;
const $ = s => root.querySelector(s);

function permCard() {
  const p = notify.permission();
  if (p === "granted") return "";
  if (!notify.supported) return `<div class="ak-card rm-perm"><b>This browser can't show notifications</b><span>Reminders will show inside GooseOS while it's open.</span></div>`;
  if (p === "denied") return `<div class="ak-card rm-perm"><b>Notifications are blocked</b><span>Click the lock or settings icon next to the address bar (or in the app window's title bar), set <b>Notifications</b> to Allow, then reload GooseOS. Until then, reminders show inside GooseOS while it's open.</span></div>`;
  return `<div class="ak-card rm-perm"><b>Turn on notifications</b><span>So reminders reach you even when you're in another window.</span><button class="ak-ghost" id="rm-allow">${svg("bell")}Turn on notifications</button></div>`;
}

/* Calendar feed: reminders that reach your phone when GooseOS is closed (js/feed.js). */
async function feedCard() {
  const link = await feed.getLink();
  const head = kLabel("On your phone", link ? `<span class="rm-on"><i></i>link on</span>` : "");
  if (!link) {
    const why = `<span>GooseOS can only remind you while it's open. Add your deadlines to your phone's calendar and it alerts you any time, with the same timing as “How hard to nag”.</span>`;
    return sync.signedIn()
      ? `<div class="ak-card rm-feed">${head}${why}<span class="rm-grow"></span><button class="ak-ghost sm" id="rm-feed-make">${svg("calendar")}Make my calendar link</button></div>`
      : `<div class="ak-card rm-feed">${head}${why}<span>This needs sync, so your phone can reach your deadlines.</span><span class="rm-grow"></span><button class="ak-ghost sm" data-open="settings">${sync.enabled ? "Sign in to sync" : "Sync is off"}</button></div>`;
  }
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  return `<div class="ak-card rm-feed">${head}
    <span>Your deadlines are in your phone's calendar, so it alerts you with the same timing even when GooseOS is closed. New and changed deadlines show up there within an hour or so.</span>
    ${local ? `<span class="rm-feed-warn">You're on this computer's test address, so this link won't work on a phone. Make it from the real GooseOS site.</span>` : ""}
    <span class="rm-grow"></span>
    <div class="rm-feed-row"><a class="ak-ghost sm" href="${esc(feed.urlFor(link.token, "webcal"))}">${svg("calendar")}Add to calendar</a><button class="ak-ghost sm" id="rm-feed-copy">${svg("copy")}Copy link</button><button class="rm-off" id="rm-feed-off">Turn off</button></div>
    <span class="rm-hint">On iPhone, if alerts don't appear, open the subscribed calendar's settings and switch off “Remove Alerts”. Google Calendar ignores a feed's alerts, so set default notifications for the calendar there. Keep this link private: anyone with it can see your deadline titles.</span>
  </div>`;
}

async function nextFor(item, settings, now) {
  const st = (await store.get(APP, item.key)) || { sent: [] };
  if (st.snoozedUntil && st.snoozedUntil > now) return { at: st.snoozedUntil, snoozed: true };
  const steps = stepsFor(item, settings, now + LATE_FOR);
  const sent = new Set(st.sent || []);
  const s = steps.find(x => x.at > now && !sent.has(x.id));
  return s ? { at: s.at, id: s.id } : null;
}

const timeOf = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function dayOf(t, now) {
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  const days = Math.floor((t - +d0) / D);
  if (days === 0) return new Date(t).getHours() >= 18 ? "Tonight" : "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return new Date(t).toLocaleDateString(undefined, { weekday: "short" });
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const STEP_TEXT = { "3d": "3 days before", "1d": "1 day before", morning: "Morning of", "6h": "6 hours before", "3h": "3 hours before", "1h": "1 hour before", "30m": "30 min before", start: "Time to start" };
let lists0 = [];
function dotFor(item) {
  if (item.course) return courseColor(item.course);
  const l = item.list && lists0.find(x => x.id === item.list);
  return l ? l.color : "var(--k-faint)";
}

/** The nag timing for one level, drawn as a small timeline: dots before the due line, then late nags. */
function rampSvg(level) {
  const ids = RAMPS[level] || RAMPS.normal, X0 = 20, DUE = 290;
  const hrs = { "3d": 72, "1d": 24, morning: 10, "6h": 6, "3h": 3, "1h": 1, "30m": 0.5 };
  const xOf = id => Math.round(DUE - (DUE - X0) * Math.log(1 + hrs[id]) / Math.log(73));
  const lab = { "3d": "3d", "1d": "1d", morning: "9 AM", "6h": "6h", "3h": "3h", "1h": "1h", "30m": "30m" };
  let lastX = -99, flip = false;
  const dots = ids.map(id => {
    const x = xOf(id); flip = x - lastX < 26 ? !flip : false; lastX = x;
    return `<circle cx="${x}" cy="34" r="6" fill="var(--k-ink)"/><text x="${x}" y="${flip ? 58 : 16}" text-anchor="middle" font-size="12" fill="var(--k-muted)">${lab[id]}</text>`;
  }).join("");
  const label = `${level[0].toUpperCase() + level.slice(1)}: ${RAMP_TEXT[level]}, then every 2 hours once late`;
  return `<svg class="rm-ramp" viewBox="0 0 380 74" role="img" aria-label="${esc(label)}">
    <path d="M${X0} 34H${DUE}" stroke="var(--k-line2)" stroke-width="2"/>
    <path d="M${DUE} 34H372" stroke="var(--k-orange)" stroke-width="2" stroke-dasharray="3 5"/>
    ${dots}
    <path d="M${DUE} 22v24" stroke="var(--k-orange)" stroke-width="2.5" stroke-linecap="round"/>
    <text x="${DUE}" y="16" text-anchor="middle" font-size="12" font-weight="500" fill="var(--k-ink)">Due</text>
    <circle cx="312" cy="34" r="4" fill="var(--k-card)" stroke="var(--k-orange)" stroke-width="2"/><circle cx="334" cy="34" r="4" fill="var(--k-card)" stroke="var(--k-orange)" stroke-width="2"/><circle cx="356" cy="34" r="4" fill="var(--k-card)" stroke="var(--k-orange)" stroke-width="2"/>
    <text x="334" y="70" text-anchor="middle" font-size="11.5" fill="var(--k-faint)">every 2 h late</text>
    <text x="${X0}" y="70" font-size="11.5" fill="var(--k-faint)">before a deadline or exam</text>
  </svg>`;
}

function itemRow(item, n, now) {
  const sub = n.snoozed ? `Snoozed until ${dayOf(n.at, now).toLowerCase()} · due ${dueLabel(item.due)}` : `${STEP_TEXT[n.id] || (/^late/.test(n.id || "") ? "Nudge if still not done" : "Reminder")} · due ${dueLabel(item.due)}`;
  return `<div class="rm-row" data-key="${esc(item.key)}">
    <button class="ap-check" data-act="done" aria-label="Mark done">${svg("check")}</button>
    <span class="rm-when"><b>${timeOf(n.at)}</b><span>${esc(dayOf(n.at, now))}</span></span>
    <span class="rm-vr"></span>
    <button class="grow rm-open" data-act="open"><span class="t"><i style="background:${esc(dotFor(item))}"></i><span>${esc(titleOf(item))}</span>${n.snoozed ? `<span class="rm-snzd">snoozed</span>` : ""}</span><span class="s">${esc(sub)}</span></button>
    <button class="rm-snzb" data-act="snooze" aria-label="Snooze" title="Snooze" aria-haspopup="menu">${svg("bellOff")}</button>
  </div>`;
}
function lateRow(item, n, now) {
  const late = now - item.due;
  return `<div class="rm-late" data-key="${esc(item.key)}">
    <span class="rm-late-ic">${appIcon("deadlines", { urgent: true })}</span>
    <button class="grow rm-open" data-act="open"><span class="t">${esc(titleOf(item))}</span><span class="s">Was due ${esc(dueLabel(item.due))}${n ? ` · next nag ${n.snoozed ? "after snooze, " : ""}at ${timeOf(n.at)}` : ""}</span></button>
    <span class="ak-chip orange">${late < D ? Math.max(1, Math.round(late / H)) + " h" : Math.round(late / D) + " d"} late</span>
    <button class="ak-ghost sm" data-act="snooze" aria-haspopup="menu">${svg("bellOff")}Snooze</button>
    <button class="ak-solid sm" data-act="done">${svg("check")}Done</button>
  </div>`;
}

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  const now = Date.now();
  const [settings, items, missed] = await Promise.all([getSettings(), agenda.list(), store.get(APP, "missed")]);
  const dated = items.filter(i => i.due && i.kind !== "ping");
  const late = dated.filter(i => i.due < now);
  const upcoming = [];
  for (const i of dated.filter(i => i.due >= now)) { const n = await nextFor(i, settings, now); if (n) upcoming.push({ item: i, n }); }
  upcoming.sort((a, b) => a.n.at - b.n.at);
  const lateNext = await Promise.all(late.map(i => nextFor(i, settings, now)));
  const missedList = ((missed && missed.list) || []).filter(m => now - m.at < 2 * D);

  // header chips: holding during class, notifications
  const cls = settings.holdInClass ? await isInClass(now).catch(() => null) : null;
  const hold = $("#rm-hold");
  hold.hidden = !cls;
  if (cls) hold.innerHTML = `<span class="rm-hold-ic">${appIcon("schedule")}</span><span><b>Holding during ${esc(cls.course.code)}</b> · until ${timeOf(cls.end)}</span>`;
  const p = notify.permission(), perm = $("#rm-perm");
  perm.innerHTML = `<i style="background:${p === "granted" ? "var(--k-green)" : "var(--k-orange)"}"></i>${p === "granted" ? "Notifications on" : p === "denied" ? "Notifications blocked" : "Notifications off"}`;

  const feedHtml = await feedCard();
  const [lists, link] = await Promise.all([loadLists(), feed.getLink()]);
  lists0 = lists;
  const skip = new Set(settings.feedSkip || []);
  const LEVELS = [["", "Same"], ["chill", "Chill"], ["normal", "Normal"], ["relentless", "Relentless"], ["off", "Off"]];
  const byListHtml = `<div class="rm-lists"><div class="rm-lhead"><span>List</span><span>Nag</span>${link ? `<span>Phone</span>` : ""}</div>${lists.map(l => `<div class="rm-lrow">
      <span class="rm-lname"><i style="background:${esc(l.color)}"></i>${esc(l.name)}</span>
      <select class="rm-sel" data-blist="${esc(l.id)}" aria-label="How hard to nag for ${esc(l.name)}">${LEVELS.map(([v, t]) => `<option value="${v}" ${(settings.byList || {})[l.id] === v || (!v && !(settings.byList || {})[l.id]) ? "selected" : ""}>${t}</option>`).join("")}</select>
      ${link ? `<label class="rm-sw"><input type="checkbox" role="switch" data-flist="${esc(l.id)}" ${skip.has(l.id) ? "" : "checked"} aria-label="Send ${esc(l.name)} to phone"><i></i></label>` : ""}
    </div>`).join("")}</div>`;

  $("#rm-main").innerHTML = `
    ${permCard()}
    ${late.length ? `<section class="ak-card rm-latec">${kLabel(`Overdue · ${late.length}`, "nags every 2 hours until done")}${late.map((i, k) => lateRow(i, lateNext[k], now)).join("")}</section>` : ""}
    <section class="ak-card rm-next">${kLabel("Next reminders", "from Deadlines, Milestones and your lists")}
      ${upcoming.length ? upcoming.slice(0, 12).map(({ item, n }) => itemRow(item, n, now)).join("") : `<div class="ap-empty"><b>Nothing to remind you about</b>Add deadlines in Deadlines and they'll show up here.</div>`}</section>
    <div class="rm-pair">
      ${missedList.length ? `<section class="ak-card rm-missed">${kLabel(`While GooseOS was closed · ${missedList.length}`, `<button class="rm-link" id="rm-clear">Clear</button>`)}${missedList.map(m => `<span class="rm-mi"><b>${esc(m.title)}</b><span>Reminder was due ${esc(dueLabel(m.at))}</span></span>`).join("")}</section>` : ""}
      ${feedHtml}
    </div>`;
  $("#rm-side").innerHTML = `<section class="ak-card rm-howc">${kLabel("How hard to nag")}
      <div class="rm-seg" role="group" aria-label="How hard to nag">${["chill", "normal", "relentless"].map(k => `<button data-int="${k}" aria-pressed="${settings.intensity === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join("")}</div>
      ${rampSvg(settings.intensity)}
      <span class="rm-hint">Study sessions and project steps get 1 day before, the morning of, and a ping when they start. To-dos get 1 day before and the morning of.</span>
      ${byListHtml}
      <span class="rm-hr"></span>
      <div class="rm-quiet"><span class="rm-qh">${svg("moon")}Quiet hours</span>
        <div class="rm-qrow"><input class="rm-time" type="time" id="rm-qf" value="${esc(settings.quietFrom)}" aria-label="Quiet from"><span>to</span><input class="rm-time" type="time" id="rm-qt" value="${esc(settings.quietTo)}" aria-label="Quiet until"></div></div>
      <label class="rm-holdrow"><span class="rm-hold-ic">${appIcon("schedule")}</span><span class="grow"><b>Hold during class</b><span>Waits for class to end, using Schedule</span></span><span class="rm-sw"><input type="checkbox" role="switch" id="rm-class" ${settings.holdInClass ? "checked" : ""}><i></i></span></label>
      <span class="rm-hr"></span>
      <button class="ak-ghost" id="rm-test">${svg("bell")}Send a test reminder</button>
    </section>`;

  const allow = $("#rm-allow");
  if (allow) allow.onclick = async () => { const p = await notify.ask(); ctx0.toast(p === "granted" ? "Reminders are on." : "Notifications weren't allowed."); render(); };
  const make = $("#rm-feed-make");
  if (make) make.onclick = async () => {
    make.disabled = true; make.textContent = "Making link…";
    try { await feed.create(); ctx0.toast("Calendar link is on."); }
    catch (e) {
      console.error(e);
      ctx0.toast(e.message === "signed-out" ? "Sign in to sync first." : !navigator.onLine ? "You're offline. Try again when you're connected." : "Couldn't make the link. The feed part of supabase/schema.sql may not have been run yet.");
    }
    render();
  };
  const copy = $("#rm-feed-copy");
  if (copy) copy.onclick = async () => {
    const link = await feed.getLink(); if (!link) return;
    try { await navigator.clipboard.writeText(feed.urlFor(link.token)); ctx0.toast("Link copied."); }
    catch (e) { ctx0.toast("Couldn't copy. Use “Add to calendar” instead."); }
  };
  const off = $("#rm-feed-off");
  if (off) off.onclick = async () => {
    if (!(await ask("Turn off your calendar link?", "Calendars subscribed to it will stop updating.", "Turn off"))) return;
    try { await feed.remove(); ctx0.toast("Calendar link is off."); }
    catch (e) { console.error(e); ctx0.toast(e.message === "signed-out" ? "Sign in to sync to turn it off." : "Couldn't turn it off. Try again."); }
    render();
  };
  const clear = $("#rm-clear"); if (clear) clear.onclick = async () => { await store.put(APP, "missed", { list: [] }); render(); };
  root.querySelectorAll("[data-int]").forEach(b => b.onclick = () => save({ intensity: b.dataset.int }));
  root.querySelectorAll("[data-blist]").forEach(s => s.onchange = () => {
    const byList = { ...(settings.byList || {}) };
    if (s.value) byList[s.dataset.blist] = s.value; else delete byList[s.dataset.blist];
    save({ byList });
  });
  root.querySelectorAll("[data-flist]").forEach(c => c.onchange = () => {
    const s = new Set(settings.feedSkip || []);
    if (c.checked) s.delete(c.dataset.flist); else s.add(c.dataset.flist);
    save({ feedSkip: [...s] });
  });
  $("#rm-qf").onchange = e => save({ quietFrom: e.target.value || DEFAULTS.quietFrom });
  $("#rm-qt").onchange = e => save({ quietTo: e.target.value || DEFAULTS.quietTo });
  $("#rm-class").onchange = e => save({ holdInClass: e.target.checked });
  $("#rm-test").onclick = async () => {
    if (notify.permission() === "default") await notify.ask();
    const ok = await notify.show("Test reminder", { body: "This is what a reminder looks like.", tag: "reminders:test", data: { key: "", open: "#reminders" } });
    ctx0.toast(ok ? "Sent. Check your notifications." : "Notifications are off, so reminders show here instead.");
  };
}
function closeSnoozeMenu() { root.querySelectorAll(".rm-snz").forEach(m => m.remove()); }
function openSnoozeMenu(btn, key) {
  const had = btn.parentElement.querySelector(".rm-snz");
  closeSnoozeMenu(); if (had) return;
  const m = document.createElement("div"); m.className = "rm-snz"; m.setAttribute("role", "menu"); m.dataset.key = key;
  m.innerHTML = snoozeTimes().map(s => `<button role="menuitem" data-snz="${s.id}">${s.label}<span>${esc(dueLabel(s.at))}</span></button>`).join("");
  btn.parentElement.appendChild(m);
  m.querySelector("button").focus();
}

async function save(patch) { await store.put(APP, "settings", { ...(await getSettings()), ...patch }); render(); }

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./reminders.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  root = el; loadCss();
  kit(el); el.classList.add("rm");
  el.innerHTML = `
    ${appBar({ id: "reminders", name: "Reminders", right: `<span class="rm-chip" id="rm-hold" hidden></span><span class="rm-chip" id="rm-perm"></span>` })}
    <div class="ap-scroll"><div class="ap-body rm-body" id="rm-body"><div class="rm-cols"><div class="rm-main" id="rm-main"></div><aside class="rm-side" id="rm-side"></aside></div></div></div>`;
  el.addEventListener("click", async e => {
    const pick = e.target.closest("[data-snz]");
    if (pick) {
      const t = snoozeTimes().find(s => s.id === pick.dataset.snz);
      if (t) { await snoozeTo(pick.closest(".rm-snz").dataset.key, t.at); ctx0.toast(t.msg); }
      closeSnoozeMenu(); render(); return;
    }
    const b = e.target.closest("[data-act]"); if (!b) { closeSnoozeMenu(); return; }
    const key = b.closest("[data-key]").dataset.key;
    if (b.dataset.act === "done") { await agenda.complete(key); ctx0.toast("Marked done."); }
    else if (b.dataset.act === "snooze") { openSnoozeMenu(b, key); return; }
    else if (b.dataset.act === "open") { const it = (await agenda.list()).find(i => i.key === key); if (it) location.hash = it.open.replace(/^#/, ""); return; }
    render();
  });
  store.onChange(() => { if (ctx.isActive()) { clearTimeout(rt); rt = setTimeout(render, 200); } });
  let wasIn = sync.signedIn();
  sync.onStatus(() => { const now = sync.signedIn(); if (now !== wasIn && ctx.isActive()) render(); wasIn = now; });
  await render();
}
let rt = null;

/** Red bubble: how many things are overdue. */
async function badge() {
  const now = Date.now();
  const n = (await agenda.list()).filter(i => i.due && i.due < now && i.kind !== "ping").length;
  return n || "";
}

export default { id: APP, name: "Reminders", icon: "bell", tint: "warm", mount, show: render, badge, start };
