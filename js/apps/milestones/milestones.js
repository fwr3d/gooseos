// Milestones: break a big thing (project, paper, exam, presentation, application)
// into small dated steps between now and the due date.
//
// Saved through the shared store as items of app "milestones":
//   { title, course, template, due (ms), deadlineKey?, blockedDays: [0-6], steps: [{ id, title, date (ms), estMin, done, kind?, topic?, part? (1 | 2, a heavy unit's two steps), rating? }], created, autoUnits? }
//   Exams in Deadlines plan themselves (see "exams plan themselves"): id "m-dl-<deadline id>", autoUnits: the unit lines it was made with.
//   Exam steps carry kind ("study" | "review"). A big exam plan (group "sessions" or "chapters", or more than 5 units when
//   group isn't set; older plans: simple: true) has bigger study steps that each cover several units:
//   units: [unit lines, like "Derivatives (heavy)"] (see plan.js). The plan keeps the lines it was made with, chapter
//   headings ("# Trigonometry") included: units: [lines], group?, and how each lesson went: marks: { "<lesson, lowercase>": "good" | "shaky" } (lessons.js). Older plans may have "gather" | "first" | "quiz" | "practice" |
//   "mistakes" | "cheat" | "night" | "again"; a finished "quiz" step there asks Got it / Shaky (rating "good" | "shaky").
//   A Shaky study step adds one "again" step, { kind: "again", topic, ref: "step:<id>" }.
//   Shaky practice questions share one "again" step per questions doc, { kind: "again", topic, ref: "qs:<doc id>", keys: [question keys] }.
//   (Older plans may have one step per question, ref "q:<doc id>:<key>"; those get folded into the shared step.)
//   A step that sat on a Schedule break and was moved has offBreak: "<break name>"; one you dated yourself has pinned: true and isn't moved.
//   A step moved to a free evening (missed, or a crowded night) has movedFrom (its old date) and movedAt.
//   Non-exam plans have a cockpit (cockpit.js) that adds: checklist: [{ id, t, done }], words: { goal, log: [{ t, n }] }, sources: { need, list: [{ id, t }] }.
// Each unfinished step is shared with Reminders and Today through agenda().
import * as store from "../../store.js";
import { svg } from "../../icons.js";
import { dueLabel, toLocalInput } from "../deadlines/parse.js";
import { knownCourses, courseColor } from "../deadlines/deadlines.js";
import { TEMPLATES, DAY_NAMES, DEFAULT_BLOCKED, buildPlan, replan, shakyReviewDate, offBreaks, unitList, setUnitSize, SIZES, unitNames, unitText, GROUPS, groupFor } from "./plan.js";
import { lessonsOf, lessonsIn, hasLessons, withMarks, sessionBody, shakyPile, lessonMap, sessionLessons, nextMark } from "./lessons.js";
import { respace, balance, offDays } from "./spacing.js";
import * as files from "../../files.js";
import * as sync from "../../sync.js";
import { openViewer, viewFile } from "../../viewer.js";
import { loadTemplates, openCreator, stepsFromPlan } from "./templates.js";
import { listDocs, saveDoc, removeDoc, moveDocs, copyText, renderMd, openDocEditor, KINDS } from "./workspace.js";
import { wireChecks } from "../../md.js";
import { classNotesInto } from "../schedule/class.js";
import { kit, appBar, linked as linkedCard, label as kLabel, ask, popMenu } from "../kit.js";
import { appIcon } from "../../icons.js";
import { openPractice, marksOf } from "./practice.js";
import { openPrompts, promptContext, defaultPrompt } from "./prompts.js";
import { syllabusOf, syllabusBlock, loadSyllabi } from "../prompts/syllabi.js";
import { hasCockpit, topRow, tiles, cards, applyForm } from "./cockpit.js";

const tplLabel = m => m.templateName || TEMPLATES[m.template]?.label || "Custom";

// Files attach to a milestone (owner "milestones:<id>") or to one step ("milestones:<id>:<step id>").
// A file named like a rubric goes on the step where you turn the thing in.
const ownerOf = (mid, sid) => sid ? `${APP}:${mid}:${sid}` : `${APP}:${mid}`;
function submitStep(m) {
  const open = [...m.steps].sort((a, b) => a.date - b.date);
  return open.find(s => /\bsubmit|turn in|citations and submit\b/i.test(s.title)) || (m.template === "exam" ? null : open[open.length - 1]) || null;
}
export async function openAttachment(id) {
  const f = await files.get(id); if (!f) return;
  if (files.isPdf(f)) { location.hash = `pdf/${encodeURIComponent(id)}/pen`; return; }   // opens with the pen ready
  viewFile(id, { toast: ctx0 ? ctx0.toast : null });
}

const APP = "milestones";
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** "Mon Dec 1" */
const dayLabel = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
/** "45 min", "1h 30m" */
const lenLabel = m => m < 60 ? `${m} min` : fmtDur(m);
const fmtDur = m => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;

/* ---------- data ---------- */
export async function loadMilestones() {
  await autoExams().catch(() => {});
  const list = (await store.list(APP)).map(r => ({ id: r.id, ...r.data })).filter(m => m && Array.isArray(m.steps));
  const breaks = await loadBreaks();
  for (const m of list) { await followDeadline(m); await followBreaks(m, breaks); }
  await spaceOut(list, breaks);
  return list;
}

/* ---------- spacing steps out across milestones (spacing.js) ---------- */
let lastMoved = { missed: 0, busy: 0 };
/** When your classes end each day, and the days off. */
async function spaceCtx(breaks) {
  let sch = null, courses = [], sem = {};
  try { sch = await import("../schedule/schedule.js"); [courses, sem] = await Promise.all([sch.loadCourses(), sch.loadSemester()]); } catch (e) { sch = null; }
  return { off: offDays(breaks), classEnd: d => sch ? Math.max(0, ...sch.meetingsOn(courses, sem, d).map(x => (x.end - d) / 60e3)) : 0 };
}
/** Missed steps roll forward and crowded evenings thin out; saves what changed. */
async function spaceOut(list, breaks) {
  const r = balance(list, Date.now(), await spaceCtx(breaks));
  for (const id of r.changed) await save(list.find(m => m.id === id));
  lastMoved = { missed: lastMoved.missed + r.missed, busy: lastMoved.busy + r.busy };
}
/** Every milestone (already balanced) plus the spacing context, for placing new steps. */
async function spacing() {
  const breaks = await loadBreaks();
  return { all: await loadMilestones(), ctx: await spaceCtx(breaks) };
}
function movedToast() {
  const { missed, busy } = lastMoved; lastMoved = { missed: 0, busy: 0 };
  const parts = [missed ? `${missed} step${missed === 1 ? "" : "s"} you missed` : "", busy ? `${busy} from busy evenings` : ""].filter(Boolean);
  if (parts.length && ctx0) ctx0.toast(`Moved ${parts.join(" and ")} to free evenings.`);
}
const shortDay = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Breaks and days off from Schedule's semester. */
async function loadBreaks() {
  try { return ((await (await import("../schedule/schedule.js")).loadSemester()).breaks || []).filter(b => b && b.from); }
  catch (e) { return []; }
}
/** Open steps sitting on a break move to the nearest open day (plan.js offBreaks). Returns the moved steps. */
async function followBreaks(m, breaks) {
  if (m.deadlineDone || !breaks.length) return [];
  const r = offBreaks(m.steps, Date.now(), m.due, breaks, m.blockedDays || DEFAULT_BLOCKED);
  if (r.moved.length) { m.steps = r.steps; await save(m); }
  return r.moved;
}
const save = m => { const { id, deadlineDone, ...data } = m; return store.put(APP, id, data); };

/** A plan made from a deadline follows it: a new due date re-plans the open steps,
 *  and once the deadline is checked off the steps stop reminding you (m.deadlineDone). */
async function followDeadline(m) {
  if (!m.deadlineKey) return m;
  const d = await store.get("deadlines", m.deadlineKey.replace(/^deadlines:/, ""));
  if (!d) return m;   // not synced to this device yet, or deleted: leave the plan as it is
  m.deadlineDone = !!d.done;
  if (!d.done && d.due && d.due !== m.due && d.due > Date.now()) {
    m.due = d.due;
    m.steps = replan(m.steps, Date.now(), m.due, m.blockedDays || DEFAULT_BLOCKED);
    await save(m);
  }
  return m;
}
const isOpen = m => !m.deadlineDone && m.steps.some(s => !s.done);
export async function planFor(deadlineId) {
  return (await loadMilestones()).find(m => m.deadlineKey === `deadlines:${deadlineId}`) || null;
}
const progress = m => { const n = m.steps.length, d = m.steps.filter(s => s.done).length; return { n, d, pct: n ? Math.round(d / n * 100) : 0 }; };
const nextStep = m => m.steps.filter(s => !s.done).sort((a, b) => a.date - b.date)[0];

/** Guess a template from a deadline's title. */
function guessTemplate(title) {
  const t = String(title).toLowerCase();
  if (/\b(exam|midterm|final|quiz|test)\b/.test(t)) return "exam";
  if (/\b(paper|essay|report|reflection|draft)\b/.test(t)) return "paper";
  if (/\b(presentation|pres|slides|talk|pitch)\b/.test(t)) return "presentation";
  if (/\b(application|apply|internship|job)\b/.test(t)) return "application";
  return "project";
}

/* ---------- shared agenda (Reminders + Today) ---------- */
export async function agenda() {
  const cutoff = Date.now() - 2 * 864e5, out = [];
  const att = new Map();
  for (const f of await files.list({ scope: "milestone" }).catch(() => [])) { const k = f.owner; if (!att.has(k)) att.set(k, []); att.get(k).push({ id: f.id, name: f.name }); }
  for (const m of await loadMilestones()) {
    if (m.deadlineDone) continue;
    for (const s of m.steps) {
      if (s.done && s.date < cutoff) continue;
      const attach = att.get(ownerOf(m.id, s.id));
      out.push({ key: `${APP}:${m.id}:${s.id}`, title: `${s.title} · ${m.title}`, due: s.date, kind: "step", course: m.course || "", done: !!s.done, open: `#${APP}/${m.id}`, estMin: s.estMin || 0, ...(attach ? { attach } : {}) });
    }
  }
  return out;
}
export async function complete(key) {
  const [, mid, sid] = String(key).split(":");
  const raw = await store.get(APP, mid); if (!raw) return;
  const steps = raw.steps.map(s => s.id === sid ? { ...s, done: true } : s);
  await store.put(APP, mid, { ...raw, steps });
}

/* ---------- view ---------- */
let ctx0, root;
const $ = s => root.querySelector(s);
let current = null;   // open milestone id, or null for the list
let formQ = Promise.resolve();   // cockpit form saves, in order

const courseTag = c => c ? `<span class="ms-ctag"><i style="background:${courseColor(c)}"></i>${esc(c)}</span>` : "";
function card(m) {
  const p = progress(m), nx = nextStep(m), now = Date.now(), late = m.steps.filter(s => !s.done && s.date < now).length;
  if (!isOpen(m)) return `<button class="ms-card ms-fin ${m.id === current ? "on" : ""}" data-id="${m.id}"><span class="ms-fdot">${svg("check")}</span><span class="t">${esc(m.title)}</span><span class="ms-fn">${p.d}/${p.n}</span></button>`;
  return `<button class="ms-card ${m.id === current ? "on" : ""}" data-id="${m.id}">
    <div class="ms-top"><span class="t">${esc(m.title)}</span>${m.deadlineDone && p.d < p.n ? `<span class="ap-pill good">Turned in</span>` : late ? `<span class="ap-pill bad">${late} late</span>` : ""}</div>
    <div class="ms-sub">${courseTag(m.course)}<span>${esc(tplLabel(m))} · due ${esc(dayLabel(m.due))}</span></div>
    ${nx ? `<div class="ms-next">${svg("chevronRight")}<span>Next:</span><b>${esc(nx.title)}</b><span class="ms-nd ${nx.date < now ? "late" : ""}">· ${esc(dueLabel(nx.date))}</span></div>` : ""}
    <div class="ms-meter"><div class="ms-bar"><i style="width:${p.pct}%"></i></div><span>${p.d}/${p.n}</span></div>
  </button>`;
}
const wide = () => matchMedia("(min-width: 900px)").matches;
function paintSide(all) {
  const active = all.filter(isOpen), finished = all.filter(m => !isOpen(m)), now = Date.now();
  const lateSteps = active.reduce((n, m) => n + m.steps.filter(s => !s.done && s.date < now).length, 0);
  const st = $("#ms-status"); st.hidden = !all.length;
  st.textContent = `${active.length} in progress${lateSteps ? ` · ${lateSteps} step${lateSteps === 1 ? "" : "s"} late` : ""}`;
  $("#ms-side").innerHTML = `<button class="ak-solid ms-newbtn" data-act="new">${svg("plus")}New milestone</button>
    ${active.length ? `<div class="ms-slab">${kLabel("In progress", String(active.length))}</div>${active.map(card).join("")}` : ""}
    ${finished.length ? `<div class="ms-slab">${kLabel("Finished", String(finished.length))}</div>${finished.map(card).join("")}` : ""}`;
}

async function renderList() {
  current = null; sel = null; openDoc = null; ws = null; expanded = false; addOpen = false;
  root.classList.remove("ms-on");
  $("#ms-back").hidden = true; root.querySelector("[data-home]").hidden = false;
  const all = (await loadMilestones()).sort((a, b) => a.due - b.due);
  movedToast();
  paintSide(all);
  // a wide screen has room for the plan beside the list, so open the next one
  const first = all.find(isOpen) || all[0];
  if (first && wide()) return go(first.id);
  $("#ms-main").innerHTML = all.length ? "" : `<div class="ap-card"><div class="ap-empty"><b>Break big things into small steps</b>Pick a project, paper, exam or presentation, give it a due date, and GooseOS spaces the steps out for you, skipping Fridays and Saturdays.</div></div>`;
  root.classList.toggle("ms-empty", !all.length);
}

async function renderDetail(id) {
  await loadMilestones();   // rolls missed steps forward and thins out busy evenings first
  const raw = await store.get(APP, id);
  if (!raw) { ctx0.toast("That milestone isn't here anymore."); return renderList(); }
  const m = await followDeadline({ id, ...raw });
  const movedOff = await followBreaks(m, await loadBreaks());
  if (!movedOff.length) movedToast();
  if (movedOff.length) ctx0.toast(`Moved ${movedOff.length === 1 ? "a step" : `${movedOff.length} steps`} off ${[...new Set(movedOff.map(x => x.label))].join(" and ")}.`);
  if (current !== id) { sel = null; openDoc = null; expanded = false; addOpen = false; }
  current = id;
  root.classList.add("ms-on"); root.classList.remove("ms-empty");
  $("#ms-back").hidden = false; root.querySelector("[data-home]").hidden = true;
  paintSide((await loadMilestones()).sort((a, b) => a.due - b.due));
  const p = progress(m), now = Date.now();
  const linked = m.deadlineKey ? await store.get("deadlines", m.deadlineKey.replace(/^deadlines:/, "")) : null;
  const att = await files.list({ owner: ownerOf(id) }).catch(() => []);
  const docs = await listDocs(ownerOf(id)).catch(() => []);
  if (await foldQuestionReviews(id, m, docs)) return renderDetail(id);
  if (sel && !m.steps.some(s => s.id === sel)) sel = null;
  ws = { id, m, att, docs };
  const onStep = sid => att.filter(f => f.owner === ownerOf(id, sid));
  const docsOn = sid => docs.filter(d => d.owner === ownerOf(id, sid));
  const sorted = [...m.steps].sort((a, b) => a.date - b.date);
  // long plans: show the last two finished steps and the next few, the rest behind "N more steps"
  let shown = sorted;
  if (!expanded && sorted.length > 6) {
    const firstOpen = Math.max(0, sorted.findIndex(x => !x.done));
    const from = Math.max(0, Math.min(firstOpen - 2, sorted.length - 5));
    const pick = new Set(sorted.slice(from, from + 5).map(x => x.id));
    if (sel) pick.add(sel);
    shown = sorted.filter(x => pick.has(x.id));
  }
  const hiddenN = sorted.length - shown.length;
  const tool = (act, icon, label) => `<button class="ms-tool" data-act="${act}" aria-label="${label}" title="${label}">${svg(icon)}</button>`;
  const lessons = m.template === "exam" ? lessonsOf(m) : [], big = hasLessons(m, lessons);
  const stepRow = s => {
    const late = !s.done && s.date < now, isSel = s.id === sel;
    // a session covers several lessons: they're marked one by one (lessons.js), not the step as a whole
    const multi = !!(s.units && s.units.length > 1);
    const ask = !multi && (s.kind === "study" || s.kind === "quiz") && s.done && !s.rating && s.part !== 1;
    const rated = multi ? "" : s.rating ? `<button class="ms-tag ${s.rating === "good" ? "green" : "warm"}" data-act="rate-clear" title="Change how it went">${s.rating === "good" ? "got it" : "shaky"}</button>` : "";
    const hasAtt = onStep(s.id).length + docsOn(s.id).length > 0, pdf = onStep(s.id).find(files.isPdf);
    const when = s.done ? "" : `<span class="ms-when${late ? " late" : ""}">${esc(dayLabel(s.date))}<span class="ms-len"> · ${esc(lenLabel(s.estMin || 45))}</span>${late ? " · late" : ""}${s.offBreak ? `<span class="ms-moved"> · moved off ${esc(s.offBreak)}</span>` : s.movedFrom && now - (s.movedAt || 0) < 3 * 864e5 ? `<span class="ms-moved"> · moved from ${esc(shortDay(s.movedFrom))}</span>` : ""}</span>`;
    return `<div class="ms-step ${s.done ? "done" : ""} ${ask ? "ask" : ""} ${isSel ? "sel" : ""}" data-sid="${s.id}">
      <button class="ms-chk" data-act="toggle" aria-label="${s.done ? "Mark not done" : "Mark done"}"><span class="ms-cb">${s.done ? svg("check") : ""}</span></button>
      <div class="grow"><span class="ms-ttl">${esc(s.title)}</span>${when}
        ${multi ? sessionBody(m, s, lessons) : ""}
        ${ask ? `<span class="ms-rate"><span>How did ${esc(s.topic || "it")} go?</span><button class="pill-btn secondary" data-act="rate-good">Got it</button><button class="pill-btn secondary" data-act="rate-shaky">Shaky</button></span>` : ""}</div>
      ${rated}${pdf ? `<button class="ms-tag blue ms-markup" data-act="file" data-fid="${esc(pdf.id)}" title="Write on ${esc(pdf.name)}">${svg("filePen")}Mark up</button>` : hasAtt ? `<span class="ms-hasatt" title="Has notes or files">${svg("paperclip")}</span>` : ""}
      <span class="ms-tools">${tool("rename", "pencilLine", "Rename")}${tool("date", "calendar", "Change date")}${tool("est", "clock", "How long it takes")}${tool("rmstep", "trash2", "Remove step")}</span>
    </div>`;
  };
  const ck = hasCockpit(m), view = ck && !addOpen && localStorage.getItem("ms-view") !== "list" ? "tiles" : "list";
  const nx = nextStep(m);
  const keepTop = $("#ms-main").scrollTop;
  const leftMin = m.steps.filter(s => !s.done).reduce((n, s) => n + (s.estMin || 45), 0);
  const dlId = m.deadlineKey ? m.deadlineKey.replace(/^deadlines:/, "") : "";
  let banner = "";
  if (linked) {
    const ms = linked.due ? linked.due - now : null, start = linked.created && linked.due > linked.created ? linked.created : (linked.due || now) - 7 * 864e5;
    const left = ms === null ? "" : ms < 0 ? "late" : ms < 864e5 ? `in ${Math.max(1, Math.floor(ms / 36e5))}h` : `in ${Math.floor(ms / 864e5)}d`;
    banner = linkedCard({ app: "deadlines", title: linked.title, href: `#deadlines/${encodeURIComponent(dlId)}`, from: "Deadlines",
      ring: linked.done ? 1 : linked.due ? Math.max(0, Math.min(1, (now - start) / (linked.due - start))) : null,
      sub: esc([linked.course, linked.due ? dueLabel(linked.due) : "no due date"].filter(Boolean).join(" · ")),
      chip: linked.done ? "Done" : left, tone: linked.done ? "green" : "orange",
      action: linked.done ? "" : `<button class="ak-ghost" data-act="dl-done">${svg("check")}Mark done</button>` });
  }
  $("#ms-main").innerHTML = `
    <div class="ms-page ms-cols"><div class="ms-left">
    <section class="ak-card ms-head">
      <div class="ms-htop">
        <div class="ms-htitle">
          <div class="ms-meta">${courseTag(m.course)}<span>${esc([tplLabel(m), `due ${dayLabel(m.due)}`].join(" · "))}</span></div>
          <h1>${esc(m.title)}</h1>
        </div>
        <div class="ms-actions">
          <button class="ms-ob" data-act="save-tpl" title="Reuse these steps for the next one">${svg("copy")}Save as template</button>
          <span class="ms-more"><button class="ms-ob icon" data-act="more" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">${svg("ellipsis")}</button>
            <span class="ms-menu" role="menu" hidden>
              <button role="menuitem" data-act="add-open">${svg("plus")}Add a step</button>
              <button role="menuitem" data-act="replan" title="Spread the unfinished steps from today to the due date">${svg("refreshCw")}Re-plan from today</button>
              ${m.template === "exam" ? `<button role="menuitem" data-act="units">${svg("listChecks")}Split into units</button>` : ""}
              ${groupItem(m)}
              <button role="menuitem" data-act="edit">${svg("pencilLine")}Edit plan</button>
              <button role="menuitem" class="danger" data-act="del">${svg("trash2")}Delete</button>
            </span></span>
        </div>
        <span id="ms-del-wrap"></span>
      </div>
      <div class="ms-meter"><div class="ms-bar"><i style="width:${p.pct}%"></i></div><span class="ms-mn">${p.d}/${p.n}</span><span class="ms-mt">${p.d} of ${p.n} steps${leftMin && p.d < p.n ? ` · about ${fmtDur(leftMin)} left` : ""}</span></div>
    </section>
    ${banner}
    ${m.deadlineDone && p.d < p.n ? `<div class="ms-banner"><span class="grow"><b>You checked off the deadline</b><span>The steps left won't remind you anymore.</span></span><button class="ms-ob sm" data-act="finish">Mark all done</button></div>` : ""}
    ${m.template === "exam" ? `<div id="ms-need" hidden></div>` : ""}
    ${ck ? topRow(m, now, nx) : ""}
    ${big ? shakyPile(lessons) : ""}
      <div class="ms-slab${ck ? " mc-slab" : ""}">${kLabel("Steps", "skips Fri and Sat")}${ck ? `<span class="ws-seg mc-view" role="group" aria-label="Show steps as"><button data-act="view-tiles" aria-selected="${view === "tiles"}">Tiles</button><button data-act="view-list" aria-selected="${view === "list"}">List</button></span>` : ""}</div>
      ${view === "tiles" ? tiles(sorted, now, nx, sel) : ""}
      <div class="ms-list ${addOpen ? "adding" : ""}" id="ms-steps"${view === "tiles" ? " hidden" : ""}>
        ${shown.map(stepRow).join("")}
        ${hiddenN ? `<button class="ms-morerow" data-act="more-steps">${svg("ellipsis")}${hiddenN} more step${hiddenN === 1 ? "" : "s"}</button>` : expanded && sorted.length > 6 ? `<button class="ms-morerow" data-act="more-steps">${svg("chevronDown", "up")}Show fewer</button>` : ""}
        <form class="ms-addstep" id="ms-addstep" autocomplete="off">${svg("plus")}<input placeholder="Add a step…" aria-label="Add a step"><button class="ms-ob sm" type="submit">Add</button></form>
      </div>
      ${big ? lessonMap(m, lessons, lsnFilter) : ""}
      ${ck ? cards(m, now) : ""}
    </div><aside class="ms-ws" id="ms-ws" aria-label="Workspace"></aside></div>
    <div class="ms-drophint" id="ms-drophint" aria-hidden="true"></div>`;
  $("#ms-main").scrollTop = keepTop;
  // keep the keyboard on the "Add a step" box (and don't scroll for it) so adding several steps in a row stays smooth
  if (addOpen) { addOpen = false; $("#ms-addstep input")?.focus({ preventScroll: true }); }
  drawWorkspace();
  if (m.template === "exam") drawNeed(m);
}

/* ---------- exam: the score you need on it, from Grades ---------- */
const needPct = x => `${Math.round(x)}%`;
async function drawNeed(m) {
  let r = null;
  try { r = await (await import("../grades/grades.js")).examNeed({ course: m.course, title: m.title }); } catch (e) { r = null; }
  const box = $("#ms-need"); if (!box || current !== m.id || !r) return;
  const link = `<a class="ms-dl" href="#grades/${encodeURIComponent(r.courseId)}">${esc(r.code)} grades</a>`;
  box.className = "ms-need"; box.hidden = false; box.title = "";
  if (r.need.A && r.need.A.kind === "done") {   // nothing in Grades is still to come
    box.innerHTML = `<p class="ms-need-n">${esc(r.code)} is at ${needPct(r.need.A.final)} with nothing left to come in Grades. Add this exam there with no score to see what you need on it.</p>${link}`;
    return;
  }
  const txt = n => !n ? "" : n.kind === "need" ? needPct(n.x) : n.kind === "locked" ? "locked in" : n.kind === "out" ? "out of reach" : "";
  // letters that need the same thing share one entry: "A–B 81%"
  const parts = [];
  for (const L of ["A", "B", "C"]) { const t = txt(r.need[L]), last = parts[parts.length - 1]; if (last && last.t === t) last.Ls.push(L); else parts.push({ Ls: [L], t }); }
  const cls = t => t === "locked in" ? "locked" : t === "out of reach" ? "out" : "";
  box.innerHTML = `<span class="ms-lab">${r.item ? "Need on this exam" : "Average needed on what's left"}</span>
    <span class="ms-need-v">${parts.map(p => `<span class="${cls(p.t)}"><b>${p.Ls.length > 1 ? `${p.Ls[0]}–${p.Ls[p.Ls.length - 1]}` : p.Ls[0]}</b> ${p.t}</span>`).join("")}</span>
    ${link}`;
  box.title = r.item ? `On ${r.item.title}, if you keep your current average on everything else.` : "This exam isn't in Grades yet, so this is the average you need on everything still to come.";
}

/* ---------- workspace: notes and files for the whole project or the selected step ---------- */
let sel = null;       // selected step id, or null for the whole project
let openDoc = null;   // unused now that docs open in a reader; kept so older calls stay harmless
let expanded = false; // long step list shown in full
let addOpen = false;  // the "Add a step" row is showing
let lsnFilter = "all"; // the lesson map shows: "all" | "shaky" | "open"
let ws = null;        // what the last renderDetail loaded: { id, m, att, docs }
const DOC_ICON = { note: "fileText", guide: "notebook", questions: "circleHelp" };
const DOC_KIND = { note: { tint: "gray", tag: "note" }, guide: { tint: "blue", tag: "guide" }, questions: { tint: "violet", tag: "questions" } };
/** "today", "yesterday", "Mon", or "Nov 3". */
function ago(t) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const days = Math.round((+d0 - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" });
}

/** Plain text from markdown, for the short preview. */
const plain = md => String(md || "").replace(/```[\s\S]*?```/g, " ").replace(/^\s*(#{1,6}|[-*+]|\d+[.)])\s+/gm, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
function drawWorkspace() {
  const box = $("#ms-ws"); if (!box || !ws) return;
  const { id, m, att, docs } = ws;
  const step = sel ? m.steps.find(s => s.id === sel) : null;
  const whole = m.template === "exam" ? "exam" : "project";
  // a doc or file whose step was removed counts as the whole plan's
  const stepOf = owner => { const s = String(owner).slice(ownerOf(id).length + 1); return s && m.steps.some(x => x.id === s) ? s : null; };
  const here = x => stepOf(x.owner) === (step ? step.id : null);
  const myDocs = docs.filter(here), myFiles = att.filter(here);
  // what's on the whole plan, counted by kind: "2 study guides · 3 files"
  const allDocs = docs.filter(d => !stepOf(d.owner)), allFiles = att.filter(f => !stepOf(f.owner));
  const nOf = (n, one) => n ? `${n} ${one}${n === 1 ? "" : "s"}` : "";
  const also = step ? [nOf(allDocs.filter(d => d.kind === "guide").length, "study guide"), nOf(allDocs.filter(d => d.kind === "questions").length, "question set"),
    nOf(allDocs.filter(d => d.kind !== "guide" && d.kind !== "questions").length, "note"), nOf(allFiles.length, "file")].filter(Boolean) : [];
  const lessonList = step && step.units && step.units.length > 1 ? sessionLessons(step, lessonsOf(m)) : "";
  const steps = [...m.steps].sort((a, b) => a.date - b.date);
  const docRow = d => {
    const guide = d.kind === "guide", qm = d.kind === "questions" ? marksOf(d) : null, qs = qm ? qm.n : 0;
    const meta = [guide ? "Study guide" : qm ? "Practice questions" : "Note", qs ? `${qs} question${qs === 1 ? "" : "s"}` : `edited ${ago(d.updated || d.created)}`,
      qm && qm.good + qm.shaky + qm.lost ? `${qm.good} got it, ${qm.shaky} shaky${qm.lost ? `, ${qm.lost} no idea` : ""}` : ""].filter(Boolean).join(" · ");
    const excerpt = plain(d.body);
    return `<div class="ws-doc" data-did="${esc(d.id)}">
      <div class="ws-docrow"><button class="ws-row" data-act="ws-open"><span class="ws-ic ${guide ? "acc" : ""}">${svg(DOC_ICON[d.kind] || "fileText")}</span>
        <span class="grow"><span class="t">${esc(d.title)}</span><span class="s">${esc(meta)}</span></span>
        ${guide ? `<span class="ms-tag blue">guide</span>` : ""}</button>
        ${qs ? `<button class="ms-ob sm ws-practice" data-act="ws-practice">${svg("play")}Practice</button>` : ""}</div>
      ${guide && excerpt ? `<div class="ws-prev"><p>${esc(excerpt.length > 170 ? excerpt.slice(0, 170).replace(/\s+\S*$/, "") + "…" : excerpt)}</p><button class="ws-link" data-act="ws-open">Open full guide</button></div>` : ""}
    </div>`;
  };
  const fileRow = f => `<div class="ws-row ms-frow" data-fid="${esc(f.id)}">
      <span class="ws-ic">${svg(files.isPdf(f) ? "fileText" : files.isImage(f) ? "image" : "file")}</span>
      <button class="grow ms-fopen" data-act="file" data-fid="${esc(f.id)}"><span class="t">${esc(f.name)}</span><span class="s">${esc([KINDS[f.kind], files.sizeText(f.size), files.statusText(f)].filter(Boolean).join(" · "))}</span></button>
      ${f.kind === "guide" ? `<span class="ms-tag blue">guide</span>` : ""}
      <span class="ms-tools ws-ftools">
        <select class="field ms-fstep" data-act="fstep" aria-label="Attach ${esc(f.name)} to">
          <option value="">Whole ${whole}</option>
          ${steps.map(s => `<option value="${esc(s.id)}" ${f.owner === ownerOf(id, s.id) ? "selected" : ""}>Step: ${esc(s.title)}</option>`).join("")}
        </select>
        <button class="ms-tool" data-act="fdel" aria-label="Remove ${esc(f.name)}" title="Remove">${svg("trash2")}</button>
      </span>
      <button class="ms-tool ws-fmore" data-act="fmore" aria-label="Options for ${esc(f.name)}">${svg("ellipsis")}</button>
    </div>`;
  const qRev = step && /^qs:/.test(step.ref || "") ? docs.find(d => d.id === step.ref.slice(3)) : null;
  const days = Math.max(0, Math.ceil((m.due - Date.now()) / 864e5));
  const promptSub = [m.course, step ? step.topic || step.title : m.title, step && step.rating === "shaky" ? "rated shaky" : "",
    `${m.template === "exam" ? "exam" : "due"} ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}`].filter(Boolean).join(" · ");
  const wsSub = step ? [step.done ? "Done" : dayLabel(step.date), lenLabel(step.estMin || 45)].join(" · ") : `${m.steps.length} step${m.steps.length === 1 ? "" : "s"} · due ${dayLabel(m.due)}`;
  const cs = /^\s*cs\b/i.test(m.course || ""), dlId = m.deadlineKey ? m.deadlineKey.replace(/^deadlines:/, "") : "";
  box.innerHTML = `<section class="ak-card ws-card">
    <div class="ws-head">
      ${kLabel("Workspace")}
      <span class="ws-seg" role="tablist"><button role="tab" data-act="ws-step" aria-selected="${!!step}">This step</button><button role="tab" data-act="ws-all" aria-selected="${!step}">Whole ${whole}</button></span>
    </div>
    <div class="ws-what"><b>${esc(step ? step.title : m.title)}</b><span>${esc(wsSub)}</span></div>
    ${lessonList}
    <span class="ws-btns">
        <button class="ms-ob sm" data-act="ws-note">${svg("plus")}Note</button>
        <label class="ms-ob sm ws-file" tabindex="0">${svg("paperclip")}File<input type="file" id="ms-fpick" multiple hidden></label></span>
    ${qRev ? `<div class="ws-doc ws-qrev" data-did="${esc(qRev.id)}"><div class="ws-docrow"><span class="ws-row"><span class="ws-ic">${svg("circleHelp")}</span>
      <span class="grow"><span class="t">${esc(qRev.title)}</span><span class="s">${esc(`${(step.keys || []).length} marked shaky or no idea`)}</span></span></span>
      <button class="ms-ob sm ws-practice" data-act="ws-practice-shaky">${svg("play")}Practice these</button></div></div>` : ""}
    <div class="ws-list">
      ${myDocs.map(docRow).join("")}${myFiles.map(fileRow).join("")}
      ${myDocs.length || myFiles.length ? "" : `<label class="ws-empty ws-dropzone">${svg("upload")}<b>Drop files here</b><span>Or <u>choose files</u>, or paste with Ctrl+V. Whole folders work too.${step ? "" : " A rubric goes on the submit step by itself."}</span><input type="file" class="ws-fpick2" multiple hidden></label>`}
    </div>
    ${also.length ? `<button class="ws-also" data-act="ws-all">On the whole ${whole}: <span>${esc(also.join(" · "))}</span></button>` : ""}
    </section>
    <section class="ak-card ws-prompt">
      <span class="ws-pic">${svg("sparkles")}</span>
      <span class="grow"><b>Prompts for Claude</b><span>${esc(promptSub)}</span></span>
      <button class="ms-ob sm ws-copy" data-act="ws-copy">${svg("sparkles")}Prompts</button>
    </section>
    <section class="ak-card ws-keep">${kLabel("Keep going in")}<span class="ws-apps">
      ${cs ? `<a href="#code${dlId ? `/deadline:${encodeURIComponent(dlId)}` : ""}"><span class="ws-app">${appIcon("code")}</span><span><b>Code</b><em>${dlId ? "The program for this" : "Write and run Python"}</em></span></a>` : ""}
      <a href="#whiteboard"><span class="ws-app">${appIcon("whiteboard")}</span><span><b>Whiteboard</b><em>${esc(m.course ? `${m.course} board` : "Sketch it out")}</em></span></a>
      ${m.template === "exam" ? "" : `<a href="#pdf"><span class="ws-app">${appIcon("pdf")}</span><span><b>PDF</b><em>Turn it in</em></span></a>`}
    </span></section>`;
  // notes from class (Today / the class sheet), read only, on the whole exam
  if (!step) classNotesInto(box, m);
}
/** Read a note or guide in full; Edit and Copy from here. */
function openReader(doc, { onEdit, onPractice }) {
  openViewer({
    title: doc.title, sub: `${KINDS[doc.kind] || "Note"} · edited ${ago(doc.updated || doc.created)}`,
    actions: [
      ...(onPractice && doc.kind === "questions" && marksOf(doc).n ? [{ label: "Practice", icon: "play", run: ({ close }) => { close(); onPractice(); } }] : []),
      { label: "Copy text", icon: "copy", run: async () => ctx0.toast(await copyText(doc.body || "") ? "Copied" : "Couldn't copy. Select the text instead.") },
      { label: "Edit", icon: "pencilLine", run: ({ close }) => { close(); onEdit(); } },
      { label: "Open in Code", icon: "code", run: ({ close }) => { close(); location.hash = `code/doc:${encodeURIComponent(doc.id)}`; } },
    ],
    render(body) {
      body.innerHTML = `<article class="fv-doc ws-md">${renderMd(doc.body, { checks: true }) || `<p class="ws-muted">Nothing written yet.</p>`}</article>`;
      // ticking a checklist box saves the doc right away
      wireChecks(body, () => doc.body, async text => { doc.body = text; await saveDoc(doc); });
    },
  });
}
/** Practice a questions doc; the list redraws with the new marks when you close it.
 *  Each question marked Shaky gets a short review step before the exam. */
function practice(id, doc, { only } = {}) {
  openPractice(doc, {
    toast: ctx0.toast, only,
    onClose: async () => {
      const r = await syncQuestionReview(id, doc);
      if (current === id) renderDetail(id);
      if (r && r.added) reviewToast(id, [r]);
    },
  });
}
const qReviewTitle = n => `Review ${n} question${n === 1 ? "" : "s"} you missed`;
const qReviewMin = n => Math.min(60, 10 + 5 * n);
const marksShakyKeys = doc => Object.entries(doc.marks || {}).filter(([, v]) => v === "shaky" || v === "noidea").map(([k]) => k);
/** Keep one review step per questions doc in step with its Shaky marks: made when the first one goes shaky,
 *  its count kept current, and gone once nothing is shaky (if it isn't done yet). Folds in older one-per-question steps. */
async function syncQuestionReview(id, doc) {
  const keys = marksShakyKeys(doc);
  let out = null;
  await update(id, m => {
    const ref = `qs:${doc.id}`, old = s => !s.done && s.kind === "again" && String(s.ref || "").startsWith(`q:${doc.id}:`);
    let steps = m.steps.filter(s => !old(s));
    const cur = steps.find(s => s.ref === ref && !s.done);
    if (!keys.length) { if (cur) steps = steps.filter(s => s !== cur); return { ...m, steps }; }
    if (cur) {
      const auto = /^Review \d+ (shaky question|questions? you missed)/.test(cur.title);   // keep a title you renamed yourself
      Object.assign(cur, { keys, estMin: qReviewMin(keys.length), ...(auto ? { title: qReviewTitle(keys.length) } : {}) });
      out = { step: cur, added: false };
    } else {
      if (m.due - Date.now() < 2 * 3600e3) return { ...m, steps };
      const step = { id: "s" + uid(), title: qReviewTitle(keys.length), date: shakyReviewDate(steps, Date.now(), m.due), estMin: qReviewMin(keys.length),
        done: false, kind: "again", topic: doc.title || "practice questions", ref, keys };
      steps = [...steps, step]; out = { step, added: true };
    }
    return { ...m, steps };
  });
  return out;
}
/** Marks changed somewhere else (the notes panel on the Whiteboard or PDF): keep that doc's review step in step. */
export async function questionsMarked(doc) {
  const mid = String((doc && doc.owner) || "").split(":")[1];
  if (!mid || !(await store.get(APP, mid))) return null;
  return syncQuestionReview(mid, doc);
}
/** Older plans: fold one-review-per-question steps into the shared step. Also catches a review step whose
 *  questions no longer match the doc's marks (marked on another device, or before this was kept in step).
 *  A missing review step isn't made here: you may have removed it on purpose. */
async function foldQuestionReviews(id, m, docs) {
  const ids = new Set(m.steps.filter(s => !s.done && s.kind === "again" && /^q:/.test(s.ref || "")).map(s => s.ref.split(":")[1]));
  for (const d of docs) {
    if (d.kind !== "questions") continue;
    const cur = m.steps.find(s => s.ref === `qs:${d.id}` && !s.done), keys = marksShakyKeys(d);
    if (cur && [...(cur.keys || [])].sort().join("\n") !== [...keys].sort().join("\n")) ids.add(d.id);
  }
  let did = false;
  for (const x of ids) { const d = docs.find(y => y.id === x); if (d) { await syncQuestionReview(id, d); did = true; } }
  return did;
}

/* ---------- shaky topics come back: a short review step before the exam ---------- */
const topicKey = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Add "Review: <topic>" unless an open review for the same step, question or topic is already there.
 *  Returns { step, added } or null when the exam is too close for one. */
async function addReview(id, { topic, ref, estMin = 20 }) {
  let out = null;
  await update(id, m => {
    const same = m.steps.find(s => s.kind === "again" && !s.done && ((ref && s.ref === ref) || (topic && topicKey(s.topic) === topicKey(topic))));
    if (same) { out = { step: same, added: false }; return m; }
    if (m.due - Date.now() < 2 * 3600e3) return m;
    const step = { id: "s" + uid(), title: `Review: ${topic}`, date: shakyReviewDate(m.steps, Date.now(), m.due), estMin, done: false, kind: "again", topic, ...(ref ? { ref } : {}) };
    out = { step, added: true };
    return { ...m, steps: [...m.steps, step] };
  });
  return out;
}
function reviewToast(id, list) {
  const added = list.filter(r => r.added);
  if (!added.length) { ctx0.toast(list.length === 1 ? `“${list[0].step.title}” is already on your plan.` : "Reviews for those are already on your plan."); return; }
  const msg = added.length === 1 ? `Added “${added[0].step.title}” for ${dueLabel(added[0].step.date)}.` : `Added ${added.length} review steps for what was shaky.`;
  ctx0.toast(msg, { label: "Undo", run: async () => {
    const t = document.querySelector(".toast"); if (t) t.hidden = true;
    const ids = new Set(added.map(r => r.step.id));
    await update(id, m => ({ ...m, steps: m.steps.filter(s => !ids.has(s.id)) }));
    if (current === id) renderDetail(id);
  } });
}
/** For the doc editor: builds the prompt for a guide or practice questions on this step. */
const promptFor = sid => kind => defaultPrompt(promptContext(ws.m, sid ? ws.m.steps.find(s => s.id === sid) : null, ws.docs, ws.att), kind);
function markSel() {
  root.querySelectorAll(".ms-step,.mc-tile[data-sid]").forEach(r => r.classList.toggle("sel", r.dataset.sid === sel));
}
function selectStep(sid, { scroll = true } = {}) {
  sel = sid; markSel(); drawWorkspace();
  // on a phone the workspace sits under the steps, so bring it into view
  if (scroll && sid && matchMedia("(max-width: 899px)").matches) $("#ms-ws")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function update(id, fn) {
  const raw = await store.get(APP, id); if (!raw) return;
  const next = fn({ id, ...raw });
  await save(next);
  return next;
}

/* ---------- exam units ----------
   Each unit ("Functions", "Rate of change") is its own study step. Units can come from the
   syllabus: Syllabus Scanner saves dated topic lines on the course ({ topics: [{ title, date }] }),
   and the ones after the class's previous exam and up to this one are this exam's units. */
const sameCourse = (a, b) => String(a || "").replace(/\s+/g, "").toLowerCase() === String(b || "").replace(/\s+/g, "").toLowerCase();
async function syllabusUnits(course, due) {
  if (!course || !due) return [];
  // what your AI read off the syllabus wins (Syllabus Scanner → "Get exact units from your AI")
  const ai = await (await import("../syllabus/units.js")).aiUnitsFor(course, due).catch(() => null);
  if (ai && ai.length) return ai;
  const row = (await store.list("courses").catch(() => [])).find(r => r.data && sameCourse(r.data.code, course));
  const topics = (row && row.data.topics) || [];
  if (!topics.length) return [];
  const exams = (await store.list("deadlines").catch(() => [])).map(r => r.data).filter(d => d && d.due && sameCourse(d.course, course)
    && (d.type === "exam" || /\b(exam|midterm|final)\b/i.test(d.title || "")) && d.due < due - 864e5);
  const prev = exams.reduce((t, d) => Math.max(t, d.due), 0);
  return [...new Set(topics.filter(t => t.date > prev && t.date <= due).map(t => t.title))];
}

/* ---------- exams plan themselves ----------
   Every exam in Deadlines that's due in the next 4 weeks and not done gets a plan on its own
   (id "m-dl-<deadline id>"), with one "Review <unit>" step per unit the syllabus has for it.
   A note in app "milestones-auto" ({ at }, keyed by deadline id) remembers it was made, so a plan
   you delete stays deleted. The plan keeps the units it was made with (autoUnits), and when the
   syllabus or your AI gives better ones later, it's rebuilt with them, as long as you haven't
   checked anything off or changed the units yourself. */
const AUTO = "milestones-auto", AUTO_AHEAD = 28 * 864e5;
const isExam = d => d.type === "exam" || /\b(exam|midterm|test)\b/i.test(d.title || "")
  || (/\bfinal\b/i.test(d.title || "") && !/\b(project|paper|essay|report|presentation|draft|submission)\b/i.test(d.title || ""));
let autoRun = null;
const autoExams = () => autoRun || (autoRun = makeExamPlans().finally(() => { autoRun = null; }));
async function makeExamPlans() {
  const now = Date.now();
  const [dls, ms, made] = await Promise.all([store.list("deadlines"), store.list(APP), store.list(AUTO)].map(p => p.catch(() => [])));
  const done = new Set(made.map(r => r.id));
  const linked = new Map(ms.filter(r => r.data && r.data.deadlineKey).map(r => [r.data.deadlineKey, r]));
  for (const { id, data: d } of dls) {
    if (!d || d.done || !d.due || d.due < now + 3 * 3600e3 || d.due > now + AUTO_AHEAD || !isExam(d)) continue;
    const key = `deadlines:${id}`, have = linked.get(key);
    if (have) { await fillUnits(have, d); continue; }
    if (done.has(id)) continue;
    const units = await syllabusUnits(d.course, d.due);
    await store.put(APP, "m-dl-" + id, { title: d.title, course: d.course || "", due: d.due, template: "exam", blockedDays: [...DEFAULT_BLOCKED],
      steps: buildPlan("exam", now, d.due, DEFAULT_BLOCKED, { topics: unitList(units.join("\n")) }), deadlineKey: key, created: now, autoUnits: units });
    await store.put(AUTO, id, { at: now });
  }
}
// same units and sizes, in any order (missed steps roll forward, so step order can change)
const sameLines = (a, b) => { const k = l => l.map(x => String(x).toLowerCase()).sort().join("\n"); return a.length === b.length && k(a) === k(b); };
async function fillUnits(r, d) {
  const m = r.data, was = m.autoUnits || (m.noUnits ? [] : null);
  if (!was || m.steps.some(s => s.done)) return;
  // you split it yourself: the units on the steps aren't the ones it was made with anymore
  const mine = unitsOfSteps(m.steps.filter(s => s.kind === "study" && (s.topic || s.units)));
  const real = l => l.filter(x => !/^\s*#/.test(x));   // chapter headings aren't units
  if (!sameLines(mine, real(was).map(l => unitLineOf(l)))) return;
  const units = await syllabusUnits(d.course, m.due || d.due);
  if (!real(units).length || sameLines(real(units).map(l => unitLineOf(l)), mine)) return;
  const { noUnits, ...rest } = m;
  await store.put(APP, r.id, { ...rest, autoUnits: units,
    steps: buildPlan("exam", Date.now(), m.due, m.blockedDays || DEFAULT_BLOCKED, { topics: unitList(units.join("\n")), simple: m.simple, group: m.group }) });
}
/** A unit line as unitsOfSteps writes it ("Tuples (heavy)"), so typed and read-back lines compare. */
const unitLineOf = l => { const [u] = unitList(l); return u ? (u.size === "normal" ? u.title : `${u.title} (${u.size})`) : l; };

/** Units as the units box shows them, read back from a plan's steps: two parts make a heavy unit, 30 min a light one. */
function unitsOfSteps(steps) {
  const by = new Map();
  for (const s of steps) {
    if (s.units) { for (const l of s.units) { const [u] = unitList(l); if (u && !by.has(u.title.toLowerCase())) by.set(u.title.toLowerCase(), u); } continue; }
    const k = s.topic.toLowerCase(), u = by.get(k) || { title: s.topic, size: "normal" };
    if (s.part) u.size = "heavy"; else if ((s.estMin || 60) <= 30 && u.size !== "heavy") u.size = "light";
    by.set(k, u);
  }
  return [...by.values()].map(u => u.size === "normal" ? u.title : `${u.title} (${u.size})`);
}
const SIZE_LABEL = { light: "Light", normal: "Normal", heavy: "Heavy" };
/** Plan preview rows. A unit's study step has a size button (Light, Normal, Heavy) that changes it in the units box. */
function planRows(steps) {
  return steps.map(s => {
    const size = s.part ? "heavy" : (s.estMin || 60) <= 30 ? "light" : "normal";
    const chip = s.kind === "study" && s.topic && s.part !== 2
      ? `<button type="button" class="ms-size" data-size-unit="${esc(s.topic)}" data-size="${size}" title="How big this unit is. Click to change.">${SIZE_LABEL[size]}</button>` : "";
    const n = s.units && s.units.length > 1 ? ` · ${s.units.length} lessons` : "";
    return `<div><span>${esc(dueLabel(s.date))}</span><em>${esc(s.title)}${n}</em>${chip}</div>`;
  }).join("");
}
/** The size buttons in the preview, and "Get them from your AI" (copies a prompt that asks for the units). */
function wireUnitsBox(f, box, redraw, info) {
  f.addEventListener("click", async e => {
    const b = e.target.closest("[data-size-unit]");
    if (b) {
      e.preventDefault();
      const next = SIZES[(SIZES.indexOf(b.dataset.size) + 1) % SIZES.length];
      box.value = setUnitSize(box.value, b.dataset.sizeUnit, next); redraw(); return;
    }
    if (e.target.closest("[data-ai]")) {
      e.preventDefault();
      await loadSyllabi();
      const i = info(), ok = await copyText(unitsPrompt(i));
      ctx0.toast(!ok ? "Couldn't copy the prompt." : syllabusOf(i.course) ? "Prompt copied, with your syllabus. Paste it into your AI, then paste the list here."
        : "Prompt copied. Paste it into your AI with your review sheet, then paste the list here.");
      box.focus();
    }
  });
}
const CHAPTERS = 'If the units come in chapters or modules, put a line like "# Chapter name" before each chapter\'s units.';
/** A prompt that turns a syllabus, review sheet or study guide into the units box's list. */
function unitsPrompt({ title, course, due }) {
  const when = due ? ` on ${new Date(due).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}` : "";
  const syl = syllabusOf(course);
  if (syl) return [`I have an exam${title ? ` (${title})` : ""} for ${course}${when}.`,
    "From my syllabus below, list the units or topics this exam covers, in the order they were taught. If I also paste a review sheet, it wins over the syllabus.",
    "One per line and nothing else: no numbers, no bullets, no intro, no explanations. Keep each name short (2 to 5 words).",
    'After a unit that is big or hard, add " (heavy)". After a small or easy one, add " (light)". Leave the rest as they are.',
    CHAPTERS, ...syllabusBlock(syl)].join("\n");
  return [`I have an exam${title ? ` (${title})` : ""}${course ? ` for ${course}` : ""}${when}.`,
    "From what I paste below (syllabus, review sheet, study guide or lecture list), list the units or topics this exam covers, in the order they were taught.",
    "One per line and nothing else: no numbers, no bullets, no intro, no explanations. Keep each name short (2 to 5 words).",
    'After a unit that is big or hard, add " (heavy)". After a small or easy one, add " (light)". Leave the rest as they are.',
    CHAPTERS, "", "Here it is:", ""].join("\n");
}
/* ---------- grouping a big exam's lessons ----------
   An exam plan puts its units on the plan one of three ways (plan.js GROUPS): a few review sessions,
   one step per chapter, or one step per lesson. "Group lessons…" in the menu picks; finished steps and
   reviews stay. Saved on the milestone: group ("sessions" | "chapters" | "lessons"; older plans: simple). */
const openUnitSteps = m => m.steps.filter(s => !s.done && s.kind === "study" && (s.topic || s.units));
/** The units still to study, with their chapters from the list the plan was made with. */
function openUnitList(m) {
  const ch = new Map(unitList((m.units || m.autoUnits || []).join("\n")).map(u => [u.title.toLowerCase(), u.chapter]));
  return unitList(unitsOfSteps(openUnitSteps(m)).join("\n")).map(u => ch.get(u.title.toLowerCase()) ? { ...u, chapter: ch.get(u.title.toLowerCase()) } : u);
}
const groupItem = m => m.template === "exam" && m.due > Date.now() && openUnitList(m).length > 2
  ? `<button role="menuitem" data-act="group">${svg("layers")}Group lessons…</button>` : "";
/** The plan with its open units grouped another way. */
function regroupSteps(m, group, breaks, space) {
  const units = openUnitList(m), blocked = m.blockedDays || DEFAULT_BLOCKED, now = Date.now();
  const fresh = units.length ? buildPlan("exam", now, m.due, blocked, { topics: units, group }).filter(s => s.kind === "study") : [];
  const keep = m.steps.filter(s => s.done || s.kind !== "study" || !(s.topic || s.units));
  const steps = offBreaks([...keep, ...fresh], now, m.due, breaks, blocked).steps;
  return { units, fresh, steps: respace({ ...m, steps }, space.all, now, space.ctx).steps.sort((a, b) => a.date - b.date) };
}
async function regroup(m, group) {
  const breaks = await loadBreaks(), space = await spacing();
  const { units, fresh, steps } = regroupSteps(m, group, breaks, space);
  if (!units.length) return;
  const before = m.steps;
  await update(m.id, x => { const { simple, ...rest } = x; return { ...rest, group, steps }; });
  renderDetail(m.id);
  ctx0.toast(`${units.length} lessons in ${fresh.length} step${fresh.length === 1 ? "" : "s"}`, { label: "Undo", run: async () => {
    const t = document.querySelector(".toast"); if (t) t.hidden = true;
    await update(m.id, x => ({ ...x, group: m.group, simple: m.simple, steps: before })); if (current === m.id) renderDetail(m.id);
  } });
}
const GROUP_DESC = { sessions: "A few evenings of about two hours, cut where a chapter ends", chapters: "Each chapter gets its own step, a long one two nights",
  lessons: "Every lesson gets its own step" };
/** The three ways as buttons, the one in use pressed. Chapters needs chapter headings. */
const groupBtns = (pick, hasCh) => Object.entries(GROUPS).map(([k, label]) => {
  const off = k === "chapters" && !hasCh;
  return `<button type="button" data-group="${k}" aria-pressed="${k === pick}" ${off ? "disabled" : ""}><b>${label}</b><span>${off ? "Needs chapters: put a line like “# Trigonometry” before each chapter's units" : GROUP_DESC[k]}</span></button>`;
}).join("");
async function openGroups(m) {
  const breaks = await loadBreaks(), space = await spacing(), units = openUnitList(m), hasCh = units.some(u => u.chapter);
  let pick = groupFor(units.length, m);
  if (pick === "chapters" && !hasCh) pick = "sessions";
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet ms-sheet" role="dialog" aria-modal="true" aria-label="Group lessons" autocomplete="off">
    <h2>Group lessons</h2>
    <p class="note" style="margin:0">${units.length} lessons still to study. Finished steps and reviews stay.</p>
    <div class="ms-gopts" id="mg-opts"></div>
    <label><span>New steps</span><div class="ms-preview" id="mg-preview"></div></label>
    <div class="acts"><span></span><span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn" type="submit">Use this</button></span></div>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  const draw = () => {
    f.querySelector("#mg-opts").innerHTML = groupBtns(pick, hasCh);
    f.querySelector("#mg-preview").innerHTML = planRows(regroupSteps(m, pick, breaks, space).steps.filter(s => !s.done));
  };
  back.addEventListener("click", e => {
    if (e.target === back || e.target.closest("[data-cancel]")) return close();
    const b = e.target.closest("[data-group]"); if (b && !b.disabled) { pick = b.dataset.group; draw(); }
  });
  f.onsubmit = async e => { e.preventDefault(); close(); await regroup(m, pick); };
  draw();
}

/* ---------- lessons on a big exam (lessons.js) ---------- */
/** Prompts for some lessons, opened on one: the session's own when they're all in it, else the whole exam's. */
function practiceLessons(id, titles, sid, kind = "practice") {
  const m = ws.m, keys = new Set(titles.map(t => t.toLowerCase()));
  const s = sid ? m.steps.find(x => x.id === sid) : null;
  const step = s && s.units && unitNames(s.units).filter(t => keys.has(t.toLowerCase())).length === titles.length ? s : null;
  const owner = ownerOf(id, step ? step.id : null);
  openPrompts(root, { m, step, docs: ws.docs, att: ws.att, toast: ctx0.toast, focus: titles, start: kind,
    save: doc => saveDoc({ ...doc, owner }), onSaved: nid => { openDoc = nid; renderDetail(id); } });
}
async function lessonAct(act, btn, id, sid) {
  const markAs = async (titles, mark) => { await update(id, m => withMarks(m, titles, mark)); renderDetail(id); };
  if (act === "lsn-pick") {
    btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true"));
    const box = btn.closest(".ml-rate"), n = box.querySelectorAll('[aria-pressed="true"]').length;
    box.querySelector('[data-act="lsn-save"]').textContent = n ? `Save · ${n} shaky` : "Save";
  } else if (act === "lsn-save" || act === "lsn-none") {
    const box = btn.closest(".ml-rate"), chips = [...box.querySelectorAll("[data-lesson]")];
    const shaky = act === "lsn-save" ? chips.filter(c => c.getAttribute("aria-pressed") === "true").map(c => c.dataset.lesson) : [];
    const good = chips.map(c => c.dataset.lesson).filter(t => !shaky.includes(t));
    await update(id, m => withMarks(withMarks(m, good, "good"), shaky, "shaky"));
    if (shaky.length) {
      const r = await addReview(id, { topic: shaky.length > 3 ? `${shaky.slice(0, 3).join(", ")} +${shaky.length - 3}` : shaky.join(", "), ref: `step:${box.dataset.sess}` });
      if (r) reviewToast(id, [r]);
    } else ctx0.toast(`All ${good.length} marked got it`);
    renderDetail(id);
  } else if (act === "lsn-practice") {
    practiceLessons(id, JSON.parse(btn.dataset.lessons || "[]"), sid || (btn.closest("#ms-ws") ? sel : null));
  } else if (act === "lsn-cycle") {
    const t = btn.closest("[data-lesson]").dataset.lesson, l = lessonsOf(ws.m).find(x => x.title === t);
    await markAs([t], nextMark(l && l.mark));
  } else if (act === "lsn-filter") {
    lsnFilter = btn.dataset.f || "all"; renderDetail(id);
  } else if (act === "lsn-tile") {
    const t = btn.dataset.lesson, l = lessonsOf(ws.m).find(x => x.title === t) || { mark: null, sid: null };
    popMenu(btn, [
      { label: "Quick checks on it", icon: "play", run: () => practiceLessons(id, [t], l.sid, "practice") },
      { label: "Study guide", icon: "notebook", run: () => practiceLessons(id, [t], l.sid, "guide") },
      { label: "Quiz me live", icon: "sparkles", run: () => practiceLessons(id, [t], l.sid, "live") },
      l.mark !== "good" && { label: "Mark got it", icon: "check", run: () => markAs([t], "good") },
      l.mark !== "shaky" && { label: "Mark shaky", icon: "circleHelp", run: () => markAs([t], "shaky") },
      l.mark && { label: "Clear the mark", icon: "x", run: () => markAs([t], null) },
    ]);
  }
}

/** "Split into units" on an exam plan: unfinished study steps become one step per unit. Finished steps,
    the final review and "again" steps stay. A unit you already finished a step for isn't added again. */
async function openUnits(m) {
  const doneTopics = new Set(m.steps.filter(s => s.done && s.topic).map(s => s.topic.toLowerCase()));
  const current = unitsOfSteps(m.steps.filter(s => !s.done && s.kind === "study" && (s.topic || s.units)));
  const fromSyl = await syllabusUnits(m.course, m.due);
  const breaks = await loadBreaks(), space = await spacing(), blocked = m.blockedDays || DEFAULT_BLOCKED;
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet ms-sheet" role="dialog" aria-modal="true" aria-label="Split into units" autocomplete="off">
    <h2>Split into units</h2>
    <p class="note" style="margin:0">Each unit gets its own study step before the final review. Finished steps stay.</p>
    <label for="mu-units"><span class="ms-units-h">Units (one per line, “# Chapter” starts a chapter)${fromSyl.length ? `<button type="button" class="ms-syl" data-syl>From the syllabus (${fromSyl.length})</button>` : ""}<button type="button" class="ms-syl" data-ai>Get them from your AI</button></span>
      <textarea class="field" name="units" id="mu-units" placeholder="# Limits\nRate of change\nDerivatives (heavy)\n# Applications\nOptimization">${esc(unitText(openUnitList(m)) || current.join("\n"))}</textarea></label>
    <label><span>New steps</span><div class="ms-preview" id="mu-preview"></div></label>
    <span class="ap-err" id="mu-err"></span>
    <div class="acts"><span></span><span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-cancel>Cancel</button><button class="pill-btn" type="submit">Split</button></span></div>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form"), close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back || e.target.closest("[data-cancel]")) close(); });
  const build = () => {
    const units = unitList(f.units.value).filter(u => !doneTopics.has(u.title.toLowerCase()));
    if (!units.length || m.due < Date.now()) return [];
    const fresh = buildPlan("exam", Date.now(), m.due, blocked, { topics: units, simple: m.simple, group: m.group }).filter(s => s.kind === "study");
    const keep = m.steps.filter(s => s.done || s.kind !== "study");
    const steps = offBreaks([...keep, ...fresh], Date.now(), m.due, breaks, blocked).steps;
    return respace({ ...m, steps }, space.all, Date.now(), space.ctx).steps.sort((a, b) => a.date - b.date);
  };
  const preview = () => {
    const steps = build(), box = f.querySelector("#mu-preview");
    box.innerHTML = m.due < Date.now() ? `<div>This exam's date has passed.</div>`
      : planRows(steps.filter(s => !s.done)) || `<div>Write the units above, one per line.</div>`;
  };
  wireUnitsBox(f, f.units, preview, () => ({ title: m.title, course: m.course, due: m.due }));
  f.querySelector("[data-syl]")?.addEventListener("click", () => { f.units.value = fromSyl.join("\n"); preview(); });
  f.units.addEventListener("input", preview);
  preview();
  f.onsubmit = async e => {
    e.preventDefault();
    const steps = build();
    if (!steps.length) { f.querySelector("#mu-err").textContent = "Add at least one unit."; return; }
    const n = steps.filter(s => s.kind === "study" && !s.done).length;
    const lines = f.units.value.split("\n").map(l => l.trim()).filter(Boolean);
    await update(m.id, x => ({ ...x, units: lines, steps }));
    close(); renderDetail(m.id); ctx0.toast(`Split into ${n} unit${n === 1 ? "" : "s"}`);
  };
  setTimeout(() => f.units.focus(), 50);
}

/* ---------- new / edit sheet ---------- */
async function openSheet({ edit, prefill = {} } = {}) {
  const courses = await knownCourses();
  const m = edit || { title: prefill.title || "", course: prefill.course || "", due: prefill.due || null, template: prefill.template || "project", blockedDays: [...DEFAULT_BLOCKED], deadlineKey: prefill.deadlineKey || "" };
  const startTpl = m.template || "custom";
  let template = startTpl, blocked = [...(m.blockedDays || DEFAULT_BLOCKED)];
  let mine = await loadTemplates();
  const breaks = await loadBreaks();
  const space = await spacing();
  /** A fresh plan, off breaks and fitted around your other milestones' evenings. */
  const fit = (due, bl, steps, from = Date.now()) => respace({ id: edit ? edit.id : "", due, blockedDays: bl, steps }, space.all, from, space.ctx).steps;
  const plan = (tpl, from, due, bl, o) => fit(due, bl, offBreaks(buildPlan(tpl, from, due, bl, o), from, due, breaks, bl).steps, from).sort((a, b) => a.date - b.date);
  const openCount = edit ? edit.steps.filter(s => !s.done).length : 0;
  const mineOf = k => mine.find(t => `u:${t.id}` === k);
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<form class="ap-sheet ms-sheet" role="dialog" aria-modal="true" aria-label="${edit ? "Edit milestone" : "New milestone"}" autocomplete="off">
    <h2>${edit ? "Edit milestone" : "New milestone"}</h2>
    ${m.deadlineKey && !edit ? `<p class="note" style="margin:0">Linked to your deadline. Steps will finish before it's due.</p>` : ""}
    <label>What<input class="field" name="title" required value="${esc(m.title)}" placeholder="Project 3"></label>
    <div class="two">
      <label>Course<input class="field" name="course" value="${esc(m.course)}" placeholder="CS 18000" list="ms-courses"></label>
      <label>Due<input class="field" type="datetime-local" name="due" required value="${m.due ? toLocalInput(m.due) : ""}"></label>
    </div>
    <div class="ms-tpl-l"><span>Template</span><div class="ms-tpls" id="ms-tpls"></div></div>
    <label id="ms-extra-l" for="ms-extra" hidden><span id="ms-extra-h"></span><textarea class="field" name="extra" id="ms-extra"></textarea></label>
    <div class="ms-tpl-l" id="ms-group-l" hidden><span>Group the lessons</span><div class="ms-gopts row" id="ms-group"></div></div>
    <label>Skip these days<div class="ap-days">${DAY_NAMES.map((d, i) => `<button type="button" data-day="${i}" aria-pressed="${blocked.includes(i)}">${d}</button>`).join("")}</div></label>
    ${edit ? `<p class="note" style="margin:0" id="ms-edit-note"></p>` : ""}
    <label id="ms-preview-l" ${edit ? "hidden" : ""}><span>${edit ? "New steps" : "Plan"}</span><div class="ms-preview" id="ms-preview"></div></label>
    <span class="ap-err" id="ms-err"></span>
    <div class="acts"><span></span><span style="display:flex;gap:8px"><button type="button" class="pill-btn secondary" data-act="cancel">Cancel</button><button class="pill-btn" type="submit">${edit ? "Save" : "Make plan"}</button></span></div>
    <datalist id="ms-courses">${courses.map(c => `<option value="${esc(c)}">`).join("")}</datalist>
  </form>`;
  root.appendChild(back);
  const f = back.querySelector("form");
  const close = () => back.remove();
  back.addEventListener("click", e => { if (e.target === back) close(); });
  f.querySelector('[data-act="cancel"]').onclick = close;

  // a big exam (more than 5 units): sessions, chapters or lessons; null = what groupFor picks
  let sheetGroup = edit && edit.group || null;
  const drawGroup = () => {
    const l = f.querySelector("#ms-group-l"), units = template === "exam" ? unitList(f.querySelector("#ms-extra")?.value || "") : [];
    l.hidden = units.length <= 5;
    if (l.hidden) return;
    const hasCh = units.some(u => u.chapter);
    let pick = groupFor(units.length, { group: sheetGroup });
    if (pick === "chapters" && !hasCh) pick = "sessions";
    f.querySelector("#ms-group").innerHTML = groupBtns(pick, hasCh);
  };
  f.querySelector("#ms-group").addEventListener("click", e => {
    const b = e.target.closest("[data-group]"); if (!b || b.disabled) return;
    e.preventDefault(); sheetGroup = b.dataset.group; preview();
  });
  const opts = () => {
    const extra = (f.querySelector("#ms-extra")?.value || "");
    const t = mineOf(template);
    return t ? { steps: t.steps } : template === "exam" ? { topics: unitList(extra), group: sheetGroup || undefined } : template === "custom" ? { lines: extra.split("\n") } : {};
  };
  // template picker: the built-in ones, then yours, then a button to make one
  const drawTpls = () => {
    const box = f.querySelector("#ms-tpls"); if (!box) return;
    if (template.startsWith("u:") && !mineOf(template) && template !== startTpl) template = "project";
    const btn = (k, label) => `<button type="button" data-tpl="${esc(k)}" aria-pressed="${k === template}">${esc(label)}</button>`;
    box.innerHTML = Object.entries(TEMPLATES).filter(([k]) => k !== "custom").map(([k, t]) => btn(k, t.label)).join("")
      + mine.map(t => btn(`u:${t.id}`, t.name)).join("")
      + btn("custom", "Quick list")
      + `<button type="button" class="ms-tpl-new" data-act="tpl-new">${svg("plus")}New template</button>`
      + (mineOf(template) ? `<button type="button" class="ms-tpl-new" data-act="tpl-edit">${svg("pencilLine")}Edit “${esc(mineOf(template).name)}”</button>` : "");
  };
  const afterTpl = () => { drawTpls(); showExtra(); preview(); };
  const creatorDone = async (pick) => { mine = await loadTemplates(); if (pick) template = pick; afterTpl(); };
  f.querySelector("#ms-tpls")?.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.act === "tpl-new") return openCreator(root, { toast: ctx0.toast, onSave: t => creatorDone(`u:${t.id}`) });
    if (b.dataset.act === "tpl-edit") return openCreator(root, { edit: mineOf(template), toast: ctx0.toast, onSave: () => creatorDone(), onDelete: () => creatorDone("project") });
    if (b.dataset.tpl) { template = b.dataset.tpl; afterTpl(); }
  });
  drawTpls();
  const dueMs = () => f.due.value ? new Date(f.due.value).getTime() : null;
  const swapping = () => !!edit && template !== startTpl;
  const preview = () => {
    const box = f.querySelector("#ms-preview"); if (!box) return;
    drawGroup();
    if (edit) {
      const sw = swapping();
      f.querySelector("#ms-preview-l").hidden = !sw;
      f.querySelector("#ms-edit-note").textContent = sw
        ? `Switching the template replaces the ${openCount} step${openCount === 1 ? "" : "s"} you haven't done. Finished steps stay.`
        : "Changing the due date or skipped days re-plans the unfinished steps.";
      if (!sw) return;
    }
    const due = dueMs();
    if (!due) { box.innerHTML = `<div>Pick a due date to see the plan.</div>`; return; }
    if (due < Date.now()) { box.innerHTML = `<div>That due date has already passed.</div>`; return; }
    const steps = plan(template, Date.now(), due, blocked, opts());
    box.innerHTML = steps.length ? planRows(steps)
      : `<div>Write your steps above, one per line.</div>`;
  };
  const showExtra = () => {
    const l = f.querySelector("#ms-extra-l"); if (!l) return;
    l.hidden = !(template === "exam" || template === "custom");
    f.querySelector("#ms-extra-h").innerHTML = template === "exam" ? `Units (optional, one per line, “# Chapter” starts a chapter)<button type="button" class="ms-syl" data-syl hidden></button><button type="button" class="ms-syl" data-ai>Get them from your AI</button>` : "Your steps (one per line)";
    f.querySelector("#ms-extra").placeholder = template === "exam" ? "Functions\nRate of change\nDerivatives (heavy)" : "Email the professor\nFirst draft\nFinal version";
    if (template === "exam") sylCheck();
  };
  // "From the syllabus": units the Syllabus Scanner found for this class, between its last exam and this one
  let sylUnits = [];
  const sylCheck = async () => {
    const b = f.querySelector("[data-syl]"); if (!b) return;
    sylUnits = await syllabusUnits(f.course.value.trim(), dueMs());
    b.hidden = !sylUnits.length; b.textContent = `From the syllabus (${sylUnits.length})`;
  };
  f.addEventListener("click", e => { if (e.target.closest("[data-syl]")) { e.preventDefault(); f.querySelector("#ms-extra").value = sylUnits.join("\n"); preview(); } });
  f.course.addEventListener("change", () => template === "exam" && sylCheck());
  f.querySelectorAll("[data-day]").forEach(b => b.onclick = () => {
    const d = +b.dataset.day; blocked = blocked.includes(d) ? blocked.filter(x => x !== d) : [...blocked, d];
    b.setAttribute("aria-pressed", blocked.includes(d)); preview();
  });
  f.due.addEventListener("input", () => { preview(); if (template === "exam") sylCheck(); });
  f.querySelector("#ms-extra")?.addEventListener("input", preview);
  wireUnitsBox(f, f.querySelector("#ms-extra"), preview, () => ({ title: f.title.value.trim(), course: f.course.value.trim(), due: dueMs() }));
  showExtra(); preview();

  // an exam keeps the units it was made with (and their chapters) for the lesson map
  const examBits = () => {
    if (template !== "exam") return {};
    const lines = (f.querySelector("#ms-extra")?.value || "").split("\n").map(l => l.trim()).filter(Boolean);
    return { ...(lines.length ? { units: lines } : {}), ...(sheetGroup ? { group: sheetGroup } : {}) };
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const err = f.querySelector("#ms-err"); err.textContent = "";
    const title = f.title.value.trim(), course = f.course.value.trim(), due = dueMs();
    if (!title || !due) return;
    if (edit) {
      if (due !== edit.due && due < Date.now()) { err.textContent = "That due date has already passed. Pick a later one."; return; }
      if (swapping()) {
        if (due < Date.now()) { err.textContent = "That due date has already passed. Pick a later one."; return; }
        const fresh = plan(template, Date.now(), due, blocked, opts());
        if (!fresh.length) { err.textContent = "Add at least one step."; return; }
        const own = mineOf(template), { templateName, ...rest } = edit;
        await save({ ...rest, title, course, due, blockedDays: blocked, template, ...(own ? { templateName: own.name } : {}), ...examBits(),
          steps: [...edit.steps.filter(s => s.done), ...fresh] });
        close(); renderDetail(edit.id); ctx0.toast(`Switched to ${own ? own.name : TEMPLATES[template]?.label || "your list"}: ${fresh.length} new step${fresh.length === 1 ? "" : "s"}.`); return;
      }
      const changed = due !== edit.due || blocked.join() !== (edit.blockedDays || []).join();
      const steps = changed ? fit(due, blocked, offBreaks(replan(edit.steps, Date.now(), due, blocked), Date.now(), due, breaks, blocked).steps) : edit.steps;
      await save({ ...edit, title, course, due, blockedDays: blocked, steps });
      close(); renderDetail(edit.id); return;
    }
    if (due < Date.now()) { err.textContent = "That due date has already passed. Pick a later one."; return; }
    const steps = plan(template, Date.now(), due, blocked, opts());
    if (!steps.length) { err.textContent = "Add at least one step."; return; }
    const id = "m-" + uid();
    const own = mineOf(template);
    await save({ id, title, course, due, template, ...(own ? { templateName: own.name } : {}), blockedDays: blocked, steps, deadlineKey: m.deadlineKey || "", created: Date.now(), ...examBits() });
    close();
    go(id);
    ctx0.toast(`Planned ${steps.length} steps for “${title}”`);
  };
  setTimeout(() => (m.title ? f.due : f.title).focus(), 50);
}

/* ---------- adding files: the File button, drag and drop (files or folders), and paste ---------- */
let adding = false;
/** "guide" or "questions" when the file name says so. */
function kindFromName(name) {
  const n = String(name).replace(/\.[^.]+$/, "");
  if (/study[\s_.-]*guide/i.test(n)) return "guide";
  if (/practice[\s_.-]*(questions?|problems?|qs|test|exam|quiz)/i.test(n)) return "questions";
  return "";
}
const isTextDoc = f => /\.(md|markdown|txt)$/i.test(f.name) || /^text\/(markdown|plain)$/.test(f.type || "");
const titleFrom = name => String(name).replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
/** Attach files to the open milestone: to step `sid`, or to the whole plan (a rubric then goes to the submit step). */
async function addFiles(list, sid) {
  const id = current; if (!id || !list.length || !ws) return;
  if (adding) { ctx0.toast("Still adding the last batch. Try again in a moment."); return; }
  adding = true;
  const m = ws.m, step = sid ? m.steps.find(s => s.id === sid) : null;
  let ok = 0; const failed = [];
  try {
    for (const [i, file] of list.entries()) {
      if (list.length > 1) ctx0.toast(`Adding ${i + 1} of ${list.length}…`);
      const to = step || (/rubric/i.test(file.name) ? submitStep(m) : null);
      const owner = ownerOf(id, to && to.id), kind = kindFromName(file.name);
      try {
        if (kind && isTextDoc(file)) await saveDoc({ owner, kind, title: titleFrom(file.name), body: await file.text() });
        else { const rec = await files.add(file, { scope: "milestone", owner }); if (kind) await files.update(rec.id, { kind }); }
        ok++;
      }
      catch (err) { failed.push(`${file.name}: ${files.errorText(err)}`); }
    }
  } finally { adding = false; }
  if (current === id) await renderDetail(id);
  const where = step ? ` to “${step.title}”` : "";
  if (failed.length) ctx0.toast(ok ? `Added ${ok}${where}. ${failed.length} didn't: ${failed[0]}` : failed[0]);
  else ctx0.toast(ok === 1 ? `Added ${list[0].name}${where}.` : `Added ${ok} files${where}.`);
}
/** Everything in a drop, opening folders (and folders inside them). */
async function droppedFiles(dt) {
  const items = [...(dt.items || [])].filter(it => it.kind === "file");
  const entries = items.map(it => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
  if (!entries.length) return [...(dt.files || [])];
  const out = [];
  const walk = async entry => {
    if (entry.isFile) { out.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) if (!e.name.startsWith(".")) await walk(e);
    }
  };
  for (const e of entries) await walk(e).catch(() => {});
  return out;
}
function wireDrop() {
  const main = $("#ms-main");
  let depth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
  const target = e => {
    const row = e.target.closest(".ms-step");
    if (row) return { el: row, sid: row.dataset.sid };
    if (e.target.closest("#ms-ws")) return { el: $("#ms-ws"), sid: sel };
    return { el: $(".ms-page"), sid: sel };
  };
  const clear = () => main.querySelectorAll(".drop-on").forEach(x => x.classList.remove("drop-on"));
  main.addEventListener("dragenter", e => { if (!current || !hasFiles(e)) return; depth++; main.classList.add("dropping"); });
  main.addEventListener("dragover", e => {
    if (!current || !hasFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "copy";
    const t = target(e); clear(); t.el?.classList.add("drop-on");
    const name = t.sid ? ws?.m.steps.find(s => s.id === t.sid)?.title : null;
    const hint = $("#ms-drophint"); if (hint) hint.textContent = name ? `Drop to add to “${name}”` : `Drop to add to the whole ${ws?.m.template === "exam" ? "exam" : "project"}`;
  });
  main.addEventListener("dragleave", e => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; main.classList.remove("dropping"); clear(); } });
  main.addEventListener("drop", async e => {
    if (!current || !hasFiles(e)) return;
    e.preventDefault(); depth = 0; main.classList.remove("dropping");
    const t = target(e); clear();
    addFiles(await droppedFiles(e.dataTransfer), t.sid || null);
  });
  // paste: screenshots and copied files go into the open workspace
  document.addEventListener("paste", e => {
    const t = e.target instanceof Element ? e.target : null;
    if (!current || !ctx0.isActive() || (t && t.closest("input,textarea,[contenteditable]"))) return;
    const list = [...(e.clipboardData?.files || [])];
    if (!list.length) return;
    e.preventDefault();
    const d = new Date(), pad = n => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
    addFiles(list.map(f => f.name && f.name !== "image.png" ? f : new File([f], `Pasted ${stamp}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })), sel);
  });
}

/** Switch between the list and one milestone without adding history entries (so Home still goes home). */
function go(id) {
  history.replaceState(null, "", id ? `#${APP}/${id}` : `#${APP}`);
  return id ? renderDetail(id) : renderList();
}

/* ---------- markup ---------- */
const MARKUP = () => `
  ${appBar({ id: "milestones", name: "Milestones", statusId: "ms-status" }).replace('<span class="ak-ic"', `<button class="ap-home ak-back" id="ms-back" hidden>${svg("chevronLeft")}<span>Milestones</span></button><span class="ak-ic"`)}
  <div class="ap-scroll"><div class="ms-shell"><aside class="ms-side" id="ms-side" aria-label="Your milestones"></aside><div class="ms-mainc" id="ms-main"></div></div></div>`;

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./milestones.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("ms");
  el.innerHTML = MARKUP();
  $("#ms-side").addEventListener("click", e => {
    if (e.target.closest('[data-act="new"]')) return openSheet();
    const c = e.target.closest(".ms-card"); if (c) go(c.dataset.id);
  });
  $("#ms-back").onclick = () => go("");

  const closeMenu = () => { const m = root.querySelector(".ms-menu"); if (m && !m.hidden) { m.hidden = true; root.querySelector('[data-act="more"]')?.setAttribute("aria-expanded", "false"); } };
  document.addEventListener("click", e => { if (!(e.target instanceof Element && e.target.closest(".ms-more"))) closeMenu(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
  $("#ms-main").addEventListener("click", async e => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    const cardEl = e.target.closest(".ms-card");
    if (!act && cardEl) { go(cardEl.dataset.id); return; }
    if (act === "new") return openSheet();
    if (!current) return;
    const id = current;
    const menu = $(".ms-menu");
    if (act === "more") {
      menu.hidden = !menu.hidden;
      e.target.closest("[data-act]").setAttribute("aria-expanded", String(!menu.hidden));
      return;
    }
    if (menu && !menu.hidden) { menu.hidden = true; $('[data-act="more"]')?.setAttribute("aria-expanded", "false"); }
    if (act === "file") { openAttachment(e.target.closest("[data-fid]").dataset.fid); return; }
    if (act === "fdel") {
      const fid = e.target.closest("[data-fid]").dataset.fid, f = await files.get(fid);
      if (f && await ask(`Remove ${f.name}?`, "It's deleted from all your devices.", "Remove")) { await files.remove(fid); renderDetail(id); }
      return;
    }
    if (act === "fstep") return;
    const sid = e.target.closest("[data-sid]")?.dataset.sid;
    const did = e.target.closest("[data-did]")?.dataset.did;
    const doc = did && ws ? ws.docs.find(d => d.id === did) : null;
    if (!act) {
      // tap a step row (not one of its buttons) to open its workspace; tap again for the whole project
      if (sid && !e.target.closest("input,select,label")) selectStep(sel === sid ? null : sid);
      return;
    }
    if (act === "ws-all") { openDoc = null; selectStep(null); return; }
    if (act === "ws-step") { const nx = sel || nextStep(ws.m)?.id || ws.m.steps[0]?.id; if (nx) selectStep(nx); return; }
    if (act === "dl-done" && ws && ws.m.deadlineKey) {
      e.target.closest("button").disabled = true;
      await (await import("../deadlines/deadlines.js")).complete(ws.m.deadlineKey);
      ctx0.toast("Deadline marked done"); renderDetail(id); return;
    }
    if (act === "pick-doc") { openDoc = did; selectStep(sid); return; }
    if (act === "ws-open" && doc) { readDoc(id, doc); return; }
    if (act === "ws-practice" && doc) { practice(id, doc); return; }
    if (act === "ws-practice-shaky" && doc) { practice(id, doc, { only: marksShakyKeys(doc) }); return; }
    if (act === "more-steps") { expanded = !expanded; renderDetail(id); return; }
    if (act === "view-tiles" || act === "view-list") { localStorage.setItem("ms-view", act === "view-list" ? "list" : "tiles"); renderDetail(id); return; }
    if (act === "tile-add") { localStorage.setItem("ms-view", "list"); addOpen = true; renderDetail(id); return; }
    if (act === "pick-step" && sid) { selectStep(sid); return; }
    if (act === "rb-toggle" || act === "rb-rm" || act === "src-rm") {
      const rid = e.target.closest("[data-rid]")?.dataset.rid; if (!rid) return;
      await update(id, m => act === "src-rm" ? { ...m, sources: { ...m.sources, list: (m.sources?.list || []).filter(x => x.id !== rid) } }
        : { ...m, checklist: act === "rb-rm" ? (m.checklist || []).filter(x => x.id !== rid) : (m.checklist || []).map(x => x.id === rid ? { ...x, done: !x.done } : x) });
      renderDetail(id); return;
    }
    if (act === "add-open") { addOpen = true; renderDetail(id); return; }
    if (act === "fmore") { e.target.closest(".ms-frow").classList.toggle("tools-on"); return; }
    if (act === "ws-note") {
      openDocEditor(root, { owner: ownerOf(id, sel), kind: "note" }, { toast: ctx0.toast, prompt: promptFor(sel), onSave: nid => { openDoc = nid; renderDetail(id); } });
      return;
    }
    if (act === "ws-edit" && doc) {
      openDocEditor(root, doc, { toast: ctx0.toast, prompt: promptFor(String(doc.owner).split(":")[2] || null), onSave: () => renderDetail(id), onDelete: () => { openDoc = null; renderDetail(id); } });
      return;
    }
    if (act === "ws-copydoc" && doc) { ctx0.toast(await copyText(doc.body || "") ? "Copied" : "Couldn't copy. Select the text instead."); return; }
    if (act === "ws-copy" && ws) {
      const step = sel ? ws.m.steps.find(s => s.id === sel) : null, owner = ownerOf(id, sel);
      openPrompts(root, { m: ws.m, step, docs: ws.docs, att: ws.att, toast: ctx0.toast,
        save: doc => saveDoc({ ...doc, owner }), onSaved: nid => { openDoc = nid; renderDetail(id); } });
      return;
    }
    if (act && act.startsWith("lsn-") && ws) { await lessonAct(act, e.target.closest("[data-act]"), id, sid); return; }
    if (act === "toggle") {
      const m = await update(id, m => ({ ...m, steps: m.steps.map(s => s.id === sid ? { ...s, done: !s.done } : s) }));
      if (m && !m.steps.some(s => !s.done)) ctx0.toast(`All steps done for “${m.title}”. Nice work.`);
      renderDetail(id);
    } else if (act === "rate-clear") {
      await update(id, m => ({ ...m, steps: m.steps.map(x => x.id === sid ? { ...x, rating: null } : x) }));
      renderDetail(id);
    } else if (act === "rate-good" || act === "rate-shaky") {
      const shaky = act === "rate-shaky";
      const m = await update(id, m => ({ ...m, steps: m.steps.map(x => x.id === sid ? { ...x, rating: shaky ? "shaky" : "good" } : x) }));
      const s = m && m.steps.find(x => x.id === sid);
      if (shaky && s) {
        const r = await addReview(id, { topic: s.units && s.units.length ? unitNames(s.units).join(", ") : s.topic || s.title.replace(/^(Quiz yourself|Study):\s*/, ""), ref: `step:${s.id}` });
        if (r) reviewToast(id, [r]);
      }
      renderDetail(id);
    } else if (act === "rmstep") {
      await update(id, m => ({ ...m, steps: m.steps.filter(s => s.id !== sid) }));
      // the step's notes and files move to the whole project
      await moveDocs(ownerOf(id, sid), ownerOf(id)).catch(() => {});
      for (const f of await files.list({ owner: ownerOf(id, sid) }).catch(() => [])) await files.update(f.id, { owner: ownerOf(id) });
      if (sel === sid) sel = null;
      renderDetail(id);
    } else if (act === "date") {
      const row = e.target.closest(".ms-step"), btn = row.querySelector(".ms-when") || e.target.closest("[data-act]"), raw = await store.get(APP, id), s = raw.steps.find(x => x.id === sid);
      const inp = document.createElement("input"); inp.type = "datetime-local"; inp.value = toLocalInput(s.date);
      inp.min = toLocalInput(Math.min(Date.now(), s.date)); inp.max = toLocalInput(raw.due);
      btn.replaceWith(inp); inp.focus();
      let saved = false;
      const done = async () => {
        if (saved) return; saved = true;
        const t = inp.value ? new Date(inp.value).getTime() : s.date;
        // a date you pick yourself stays put, even on a break
        if (t !== s.date) await update(id, m => ({ ...m, steps: m.steps.map(x => { if (x.id !== sid) return x; const { offBreak, ...rest } = x; return { ...rest, date: Math.min(t, m.due), pinned: true }; }) }));
        renderDetail(id);
      };
      inp.addEventListener("change", done); inp.addEventListener("blur", done);
    } else if (act === "rename") {
      const btn = e.target.closest(".ms-step").querySelector(".ms-ttl"), raw = await store.get(APP, id), s = raw.steps.find(x => x.id === sid);
      const inp = document.createElement("input"); inp.className = "field ms-rename-in"; inp.value = s.title; inp.setAttribute("aria-label", "Step name");
      btn.replaceWith(inp); inp.focus(); inp.select();
      let saved = false;
      const done = async keep => {
        if (saved) return; saved = true;
        const title = inp.value.trim();
        if (keep && title && title !== s.title) await update(id, m => ({ ...m, steps: m.steps.map(x => x.id === sid ? { ...x, title } : x) }));
        renderDetail(id);
      };
      inp.addEventListener("keydown", k => { if (k.key === "Enter") { k.preventDefault(); done(true); } else if (k.key === "Escape") done(false); });
      inp.addEventListener("blur", () => done(true));
    } else if (act === "est") {
      const btn = e.target.closest("[data-act]"), raw = await store.get(APP, id), s = raw.steps.find(x => x.id === sid);
      const cur = s.estMin || 45, opts = [...new Set([15, 30, 45, 60, 90, 120, 180, 240, cur])].sort((a, b) => a - b);
      const sel = document.createElement("select"); sel.className = "field ms-est-in"; sel.setAttribute("aria-label", "How long it takes");
      sel.innerHTML = opts.map(v => `<option value="${v}" ${v === cur ? "selected" : ""}>${fmtDur(v)}</option>`).join("");
      btn.replaceWith(sel); sel.focus();
      let saved = false;
      const done = async () => {
        if (saved) return; saved = true;
        const v = +sel.value;
        if (v !== cur) await update(id, m => ({ ...m, steps: m.steps.map(x => x.id === sid ? { ...x, estMin: v } : x) }));
        renderDetail(id);
      };
      sel.addEventListener("change", done); sel.addEventListener("blur", done);
    } else if (act === "finish") {
      await update(id, m => ({ ...m, steps: m.steps.map(s => ({ ...s, done: true })) }));
      ctx0.toast("Marked every step done."); renderDetail(id);
    } else if (act === "replan") {
      const space = await spacing();
      await update(id, m => ({ ...m, steps: respace(m, space.all, Date.now(), space.ctx, { mode: "spread", force: m.steps.filter(s => s.pinned).map(s => s.id) }).steps }));
      ctx0.toast("Spread out from today, around your other milestones."); renderDetail(id);
    } else if (act === "save-tpl") {
      const raw = await store.get(APP, id);
      openCreator(root, { prefill: { name: tplLabel(raw) === "Custom" ? raw.title : `My ${tplLabel(raw).toLowerCase()}`, steps: stepsFromPlan({ id, ...raw }) }, toast: ctx0.toast });
    } else if (act === "units") {
      const raw = await store.get(APP, id); if (raw) openUnits({ id, ...raw });
    } else if (act === "group") {
      const raw = await store.get(APP, id); if (raw) openGroups({ id, ...raw });
    } else if (act === "edit") {
      const raw = await store.get(APP, id); openSheet({ edit: { id, ...raw } });
    } else if (act === "del") {
      const wrap = $("#ms-del-wrap"), raw = await store.get(APP, id);
      wrap.innerHTML = `<span class="confirm">Delete “${esc(raw.title)}” and its steps? <button class="pill-btn danger" data-act="del-yes">Delete</button><button class="pill-btn secondary" data-act="del-no">Cancel</button></span>`;
    } else if (act === "del-yes") {
      const raw = await store.get(APP, id); await store.remove(APP, id);
      for (const f of await files.list({ owner: ownerOf(id) }).catch(() => [])) await files.remove(f.id);
      for (const d of await listDocs(ownerOf(id)).catch(() => [])) await removeDoc(d.id);
      ctx0.toast(`Deleted “${raw ? raw.title : "milestone"}”`); go("");
    } else if (act === "del-no") renderDetail(id);
  });
  $("#ms-main").addEventListener("change", async e => {
    if (!current) return;
    const id = current;
    if (e.target.classList.contains("ws-fpick2")) { const list = [...e.target.files]; e.target.value = ""; addFiles(list, sel); return; }
    if (e.target.id === "ms-fpick") {
      const list = [...e.target.files]; e.target.value = "";
      addFiles(list, sel);
    } else if (e.target.dataset.field === "src-need") {
      const need = Math.max(0, Math.min(50, Math.round(+e.target.value || 0)));
      await update(id, m => ({ ...m, sources: { list: [], ...(m.sources || {}), need } })); renderDetail(id);
    } else if (e.target.dataset.act === "fstep") {
      await files.update(e.target.closest("[data-fid]").dataset.fid, { owner: ownerOf(id, e.target.value) }); renderDetail(id);
    }
  });
  wireDrop();
  $("#ms-main").addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.classList.contains("ws-file")) { e.preventDefault(); e.target.querySelector("input").click(); }
    // Enter adds a checklist line; Shift+Enter (or pasting) puts several in at once
    if (e.key === "Enter" && !e.shiftKey && e.target.matches(".mc-form textarea")) { e.preventDefault(); e.target.form.requestSubmit(); }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches(".mc-tile[data-sid]")) { e.preventDefault(); const sid = e.target.dataset.sid; selectStep(sel === sid ? null : sid); }
  });
  $("#ms-main").addEventListener("submit", async e => {
    const form = e.target.dataset.form;
    if (form && current) {
      e.preventDefault();
      // clear the box right away, so anything typed while it saves starts a new line
      const field = e.target.querySelector("input,textarea"), value = field.value, id = current;
      field.value = "";
      // one save at a time, so two quick Enters don't overwrite each other
      formQ = formQ.then(async () => {
        const raw = await store.get(APP, id); if (!raw) return;
        const next = applyForm({ id, ...raw }, form, value);
        if (!next) { field.focus(); return; }
        await save(next); await renderDetail(id);
        const typing = field.isConnected ? "" : field.value;   // typed into the old box while it saved
        const box = root.querySelector(`[data-form="${form === "words-goal" ? "words" : form}"] :is(input,textarea)`);
        if (box && !box.value) { box.value = typing; box.focus({ preventScroll: true }); }
      }).catch(() => {});
      return;
    }
    if (e.target.id !== "ms-addstep" || !current) return;
    e.preventDefault();
    const inp = e.target.querySelector("input"), title = inp.value.trim(); if (!title) return;
    const id = current;
    let when = null, moved = 0;
    const space = await spacing();
    await update(id, m => {
      const step = { id: "s" + uid(), title, date: m.due, estMin: 45, done: false };
      if (m.due < Date.now() + 3600e3) { when = step.date = Math.max(Date.now(), m.due - 3600e3); return { ...m, steps: [...m.steps, step] }; }
      // the new step goes last, and the open steps spread out to make room for it
      const r = respace({ ...m, steps: [...m.steps, step] }, space.all, Date.now(), space.ctx, { mode: "spread" });
      when = r.steps.find(s => s.id === step.id).date; moved = r.moved - 1;
      return { ...m, steps: r.steps };
    });
    addOpen = true; renderDetail(id);
    if (when) ctx0.toast(`Added for ${dueLabel(when)}${moved > 0 ? `, with the other steps spaced out around it` : ""}.`);
  });
  const refreshFileLines = async () => {
    if (!current || !ws) return;
    for (const row of root.querySelectorAll(".ms-frow[data-fid]")) {
      const f = await files.get(row.dataset.fid); const line = row.querySelector(".ms-fopen .s");
      if (f && line) line.textContent = [KINDS[f.kind], files.sizeText(f.size), files.statusText(f)].filter(Boolean).join(" · ");
    }
  };
  store.onChange(ch => { if (ch.app === "files" && current) refreshFileLines(); });
  sync.onStatus(() => refreshFileLines());
  store.onChange(ch => { if ((ch.app === APP || (ch.app === "docs" && current)) && ctx0.isActive() && ch.source === "remote") (current ? renderDetail(current) : renderList()); });
}

/** show("") list · show("<id>") one milestone · show("new?deadline=<id>") new plan from a deadline */
async function show(arg) {
  const a = typeof arg === "string" ? arg : "";
  if (a.startsWith("new")) {
    await renderList();
    const q = new URLSearchParams(a.split("?")[1] || "");
    const did = q.get("deadline");
    let prefill = {};
    if (did) {
      const have = await planFor(did);
      if (have) { history.replaceState(null, "", `#${APP}/${have.id}`); ctx0.toast("You already have a plan for this deadline."); return renderDetail(have.id); }
      const d = await store.get("deadlines", did);
      if (d) prefill = { title: d.title, course: d.course || "", due: d.due && d.due > Date.now() ? d.due : null, template: guessTemplate(d.title), deadlineKey: `deadlines:${did}` };
    }
    history.replaceState(null, "", `#${APP}`);
    openSheet({ prefill });
    return;
  }
  if (a) {
    // "#milestones/<id>?doc=<docId>" opens the plan with that doc already open (used by Prompts).
    const [path, qs] = a.split("?"), id = decodeURIComponent(path);
    const did = new URLSearchParams(qs || "").get("doc");
    await renderDetail(id);
    if (did) {
      history.replaceState(null, "", `#${APP}/${path}`);
      const doc = ws && ws.id === id ? ws.docs.find(d => d.id === did) : null;
      if (doc) readDoc(id, doc);
    }
    return;
  }
  return renderList();
}

function readDoc(id, doc) {
  openReader(doc, { onEdit: () => openDocEditor(root, doc, { toast: ctx0.toast, prompt: promptFor(String(doc.owner).split(":")[2] || null), onSave: () => renderDetail(id), onDelete: () => renderDetail(id) }),
    onPractice: () => practice(id, doc) });
}

export default { id: APP, name: "Milestones", icon: "milestone", tint: "blue", mount, show, agenda, complete };
