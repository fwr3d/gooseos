// Prompts: good prompts for Claude that already know what you're working on, and a place for
// the files Claude makes to come back. Pick a milestone, pick a prompt, "Make it in Claude"
// opens a new chat with the prompt typed in. The prompt asks Claude for a file with a set name
// (gooseos-….md); drop that file anywhere on this app and it's filed on the milestone's
// workspace as a study guide, practice questions or a note. Nothing to copy and paste back.
// In the Windows app, "Run with Claude" gets the answer without leaving (js/claude-run.js).
//   Working on: your open milestones, the best prompts for the one you pick, and what's
//               waiting on Claude or just came back
//   Library:    every built-in prompt (the same ones Milestones uses), by kind of work
//   Yours:      prompts you write yourself, with blanks GooseOS fills in ({topic}, {class}…)
//   Syllabi:    one syllabus per class (syllabi.js), sent along with every prompt for that class
//
// Saved items (app "prompts"):
//   "u-…": a prompt of yours { name, text, out ("guide" | "questions" | "note"), uses, created, updated }
//   "r-…": a run, one prompt sent to Claude { label, mid, sid?, out, file (the name Claude was
//          asked to use), status ("waiting" | "back"), docId?, created, back? }
// What comes back is saved where Milestones keeps docs (app "docs", see milestones/workspace.js),
// or as a file on the milestone when it isn't text.
import * as store from "../../store.js";
import * as files from "../../files.js";
import { svg } from "../../icons.js";
import { kit, appBar, appDot, label, openOutside, ask } from "../kit.js";
import { courseColor, knownCourses } from "../deadlines/deadlines.js";
import { loadSyllabi, saveSyllabus, removeSyllabus, fileText, keyOf } from "./syllabi.js";
import { loadMilestones } from "../milestones/milestones.js";
import { listDocs, saveDoc, parseQuestions, copyText } from "../milestones/workspace.js";
import { GROUPS, OUT, homeGroup, fits, promptContext, buildPrompt, claudeUrl, optionsFor, optionsHtml, pickOption, rememberOptions, syncOptions, blanksIn } from "../milestones/prompts.js";
import { canRun, wireRun } from "../../claude-run.js";

const APP = "prompts", D = 864e5;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28).replace(/-$/, "");
const md = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
function dueText(t, now = Date.now()) {
  if (!t) return "no date";
  const days = Math.ceil((t - now) / D);
  if (t < now) return "late";
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : days < 7 ? new Date(t).toLocaleDateString(undefined, { weekday: "short" }) : md(t);
}
function ago(t) { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; }
const EXT = { guide: "MD", questions: "MD", note: "MD" };
const ownerOf = r => `milestones:${r.mid}${r.sid ? `:${r.sid}` : ""}`;

/* ---------- your prompts: blanks GooseOS fills in ---------- */
export const BLANKS = [
  ["topic", "the topic", c => c.topic],
  ["class", "class", c => c.course || "my class"],
  ["what", "what it is", c => c.what],
  ["due", "when it's due", c => c.when],
  ["topics", "all its topics", c => c.topics.join("; ") || c.topic],
  ["steps", "steps left", c => c.open.length ? "\n" + c.open.map(x => `- ${x}`).join("\n") + "\n" : "(no steps left)"],
  ["shaky", "Shaky questions", c => c.shaky.length ? "\n" + c.shaky.map(x => `- ${x}`).join("\n") + "\n" : "(none marked shaky yet)"],
  ["files", "attached files", c => c.files.length ? c.files.join(", ") : "(no files attached)"],
];
const fillBlanks = (text, c) => String(text || "").replace(/\{(\w+)\}/g, (all, k) => { const b = BLANKS.find(x => x[0] === k); return b ? b[2](c) : all; });
/** A prompt of yours, shaped like a built-in one so buildPrompt adds the same intro and format rules. */
const asPrompt = u => ({ id: u.id, label: u.name || "Untitled prompt", out: u.out || "note", desc: "Yours", mine: true, mat: /\{files\}/.test(u.text || ""), body: c => [fillBlanks(u.text, c)] });

/* ---------- data ---------- */
async function rows() { return (await store.list(APP)).filter(r => r.data).map(r => ({ id: r.id, ...r.data })); }
export async function loadRuns() { return (await rows()).filter(r => r.id.startsWith("r-")).sort((a, b) => (b.back || b.created) - (a.back || a.created)); }
export async function loadMine() { return (await rows()).filter(r => r.id.startsWith("u-")).sort((a, b) => (b.uses || 0) - (a.uses || 0) || (b.updated || 0) - (a.updated || 0)); }
const saveRow = ({ id, ...data }) => store.put(APP, id, data);

/** The line under the home icon: what's waiting on Claude, or what just came back. */
export async function status(now = Date.now()) {
  const runs = await loadRuns().catch(() => []);
  const waiting = runs.filter(r => r.status === "waiting").length;
  const fresh = runs.filter(r => r.status === "back" && now - r.back < 3 * D).length;
  return { waiting, fresh, data: waiting ? `${waiting} waiting on Claude` : fresh ? `${fresh} new from Claude` : "Make a file" };
}

/* ---------- state ---------- */
let root = null, ctx0 = null, tab = "work", sel = null, editing = null, query = "", alsoAll = false, libSel = null;
let fileCount = new Map();   // plan id -> files attached to it
let ms = [], runs = [], mine = [], docsByM = new Map(), attByM = new Map();
const $ = s => root.querySelector(s);
const active = () => ms.filter(m => !m.deadlineDone && m.steps.some(s => !s.done)).sort((a, b) => (a.due || Infinity) - (b.due || Infinity));
const current = () => ms.find(m => m.id === sel) || active()[0] || null;
async function ctxFor(m) {
  if (!docsByM.has(m.id)) docsByM.set(m.id, await listDocs(`milestones:${m.id}`).catch(() => []));
  if (!attByM.has(m.id)) attByM.set(m.id, await files.list({ owner: `milestones:${m.id}` }).catch(() => []));
  return promptContext(m, null, docsByM.get(m.id), attByM.get(m.id));
}
async function load() {
  let att = [];
  [ms, runs, mine, att] = await Promise.all([loadMilestones().catch(() => []), loadRuns(), loadMine(), files.list({ scope: "milestone" }).catch(() => []), loadSyllabi()]);
  fileCount = new Map();
  for (const f of att) { const id = String(f.owner || "").split(":")[1]; if (id) fileCount.set(id, (fileCount.get(id) || 0) + 1); }
  docsByM.clear(); attByM.clear();
  if (sel && !ms.some(m => m.id === sel)) sel = null;
}

/* ---------- drawing ---------- */
const tile = (ext, out = "") => `<span class="pa-file${out ? " " + out : ""}">${esc(ext)}</span>`;
/* ---------- Working on: the plans you have going, as cards ---------- */
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const dot = code => code ? `<i class="pa-dot" style="background:${courseColor(code)}"></i>` : "";
function dueLong(t, now = Date.now()) {
  if (!t) return "any time";
  const days = Math.ceil((dayStartOf(t) - dayStartOf(now)) / D);
  if (t < now) { const l = Math.max(1, Math.floor((now - t) / D)); return `late · ${plural(l, "day")}`; }
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  const wd = new Date(t).toLocaleDateString(undefined, { weekday: "short" });
  return days < 7 ? `${wd} · in ${days} days` : md(t);
}
const dayStartOf = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const promptsFor = m => { const h = homeGroup({ kind: m.template || "custom", m }); const g = GROUPS.find(x => x.id === h) || GROUPS[0]; return g.prompts.length + (h === "any" ? 0 : GROUPS.find(x => x.id === "any").prompts.length); };
function msCard(m) {
  const on = current() && current().id === m.id, total = m.steps.length, done = m.steps.filter(s => s.done).length;
  const late = m.due && m.due < Date.now(), waiting = runs.filter(r => r.mid === m.id && r.status === "waiting").length;
  const nf = fileCount.get(m.id) || 0;
  return `<button class="pa-mc${on ? " on" : ""}" data-m="${esc(m.id)}" aria-pressed="${on}">
    <span class="pa-mc-top">${appDot("milestones", total ? done / total : 0)}<span class="pa-when${late ? " late" : ""}">${esc(dueLong(m.due))}</span></span>
    <b>${esc(m.title)}</b>
    <span class="pa-course">${m.course ? `${dot(m.course)}${esc(m.course)}` : "&nbsp;"}</span>
    <small>${esc([plural(nf, "file"), waiting ? `${waiting} waiting on Claude` : plural(promptsFor(m), "prompt")].join(" · "))}</small></button>`;
}
/* where a prompt's answer will come from, as little chips */
function sourcesOf(p, c) {
  if (p.id === "shaky") return c.shaky.length ? [plural(c.shaky.length, "Shaky question")] : [];
  const out = [];
  if (p.mat && c.files.length) out.push(...c.files.slice(0, 2), ...(c.files.length > 2 ? [`+${c.files.length - 2} more`] : []));
  if (c.exam && c.topics.length && !c.step && /guide|mock|cheat|practice|flash|plan/.test(p.id)) out.push(plural(c.topics.length, "topic"));
  return out.slice(0, 3);
}
function reasonOf(p, c) {
  if (p.id === "shaky") return `you marked ${c.shaky.length} Shaky`;
  if (p.mat && c.files.length) return "built from your class files";
  return c.exam ? `exam is ${c.when}` : `due ${c.when}`;
}
function bestCard(p, c, first) {
  const chips = sourcesOf(p, c).map(s => `<span class="pa-src">${svg("file")}${esc(s)}</span>`).join("");
  return `<div class="pa-bc">
    <div class="pa-bc-h">${tile("MD", p.out)}<span class="grow"><b>${esc(p.label)}</b><span>${esc(p.desc)}</span></span></div>
    ${chips ? `<div class="pa-srcs">${chips}</div>` : ""}
    <div class="pa-bc-f"><span class="pa-why">${esc(reasonOf(p, c))}</span><button class="${first ? "ak-solid" : "ak-ghost"} sm" data-p="${esc(p.id)}">${svg("externalLink")}Make it</button></div></div>`;
}
const mini = (p, c, right = "") => {
  const why = p.needs ? p.needs(c) : "";
  return `<button class="pa-mini" data-p="${esc(p.id)}" ${why ? "disabled" : ""}>${tile("MD", p.out)}<span class="grow"><b>${esc(p.label)}</b><span>${esc(why || p.desc)}</span></span>${right || svg("externalLink")}</button>`;
};
function runRow(r) {
  const m = ms.find(x => x.id === r.mid), where = m ? m.title : "a deleted plan";
  if (r.status === "waiting") return `<div class="pa-run" data-run="${esc(r.id)}">${tile("MD", r.out)}
    <span class="grow"><b class="mono">${esc(r.file)}</b><span>${dot(m && m.course)}${esc(where)} · asked ${esc(ago(r.created))}</span>
      <span class="pa-run-acts"><button class="ak-ghost sm" data-add="${esc(r.id)}">${svg("fileUp")}Add file</button><button class="pa-link" data-paste="${esc(r.id)}">Paste instead</button><button class="pa-link" data-drop="${esc(r.id)}">Stop waiting</button></span></span>
    <span class="pa-wait">waiting</span></div>`;
  return `<button class="pa-run back" data-ms="${esc(r.mid)}" data-doc="${esc(r.docId || "")}">${tile("MD", r.out)}
    <span class="grow"><b class="mono">${esc(r.file)}</b><span>${dot(m && m.course)}${esc(where)} · ${esc(OUT[r.out] || "Note")}</span></span>
    <span class="pa-when">${esc(dayWord(r.back))}</span></button>`;
}
const dayWord = t => dayStartOf(t) === dayStartOf(Date.now()) ? "Today" : new Date(t).toLocaleDateString(undefined, { weekday: "short" });
function emptyMs() {
  return `<div class="ak-card pa-empty"><b>Nothing to work on yet</b><span class="ap-hint">Prompts fill themselves in from a plan in Milestones: the class, the due date, the topics, what you marked Shaky and the files you attached.</span>
    <a class="pill-btn" href="#milestones/new">${svg("plus")}Make a plan</a></div>`;
}
function drawTabs() {
  const waiting = runs.filter(r => r.status === "waiting").length;
  const week = runs.filter(r => r.status === "back" && Date.now() - r.back < 7 * D).length;
  const st = $("#pa-status");
  st.textContent = waiting ? `${waiting} waiting on Claude` : week ? `${plural(week, "file")} from Claude this week` : "";
  st.hidden = !st.textContent;
  for (const b of root.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
}
async function drawWork() {
  const list = active(), m = current();
  if (!m) { $("#pa-main").innerHTML = `<div class="pa-work"><div class="pa-col">${emptyMs()}</div>${inbox()}</div>`; return; }
  const c = await ctxFor(m), home = homeGroup(c);
  const g = GROUPS.find(x => x.id === home) || GROUPS[0];
  const ready = g.prompts.filter(p => fits(p, c) && !(p.needs && p.needs(c)));
  const best = (c.shaky.length ? [g.prompts.find(p => p.id === "shaky"), ...ready] : ready).filter(Boolean).filter((p, i, a) => a.indexOf(p) === i).slice(0, 3);
  const rest = [...g.prompts.filter(p => fits(p, c) && !best.includes(p)), ...(home === "any" ? [] : GROUPS.find(x => x.id === "any").prompts)];
  const shown = alsoAll ? rest : rest.slice(0, 6);
  $("#pa-main").innerHTML = `<div class="pa-work"><div class="pa-col">
    ${label("Working on", "from Milestones")}
    <div class="pa-mcs">${list.map(msCard).join("")}</div>
    <div class="pa-sec">${label(`Best next for ${m.title}`, `<a href="#milestones/${encodeURIComponent(m.id)}">Open the plan ›</a>`)}
      <div class="pa-best">${best.map((p, i) => bestCard(p, c, i === 0)).join("")}</div></div>
    <div class="ak-card">${label(`Also for ${m.title}`, rest.length > 6 ? `<button class="pa-link" data-also>${alsoAll ? "Fewer" : `${rest.length - 6} more`}</button>` : "")}
      <div class="pa-grid">${shown.map(p => mini(p, c)).join("")}</div></div>
    <div class="ak-card">${label("Your prompts", mine.length ? String(mine.length) : "")}
      ${mine.length ? `<div class="pa-grid">${mine.slice(0, 6).map(u => mini(asPrompt(u), c, `<span class="pa-used">${u.uses ? `used ${u.uses}×` : "new"}</span>`)).join("")}</div>`
        : `<span class="ap-hint">Write a prompt once and GooseOS fills in the blanks every time. <button class="pa-link" data-tab="yours">Write one</button></span>`}</div>
  </div>${inbox()}</div>`;
}
function inbox() {
  const waiting = runs.filter(r => r.status === "waiting"), back = runs.filter(r => r.status === "back").slice(0, 8);
  return `<aside class="ak-card pa-inbox">${label("Made by Claude", back.length ? "newest first" : "")}
    ${waiting.length || back.length ? `<div class="pa-runs">${waiting.map(runRow).join("")}${back.map(runRow).join("")}</div>`
      : `<span class="ap-hint">Files Claude makes for you show up here, filed on the plan they belong to.</span>`}
    <span class="ap-spacer"></span>
    <button class="pa-drop" id="pa-drop">${svg("download")}<b>Drop the file Claude made</b><span>gooseos- files go to the right plan by themselves</span></button></aside>`;
}
function targetPicker() {
  const list = active(), m = current();
  if (!m) return "";
  return `<label class="pa-target">Fills in<select class="field" id="pa-target">${list.map(x => `<option value="${esc(x.id)}"${x.id === m.id ? " selected" : ""}>${esc(x.title)}${x.course ? ` · ${esc(x.course)}` : ""}</option>`).join("")}</select></label>`;
}
const OPT_WORDS = { count: "how many", level: "the difficulty", qtype: "the question type", length: "the length", units: "which units" };
const andWords = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
async function drawLibrary() {
  const m = current();
  if (!m) { $("#pa-main").innerHTML = emptyMs(); return; }
  const c = await ctxFor(m), all = GROUPS.reduce((n, g) => n + g.prompts.length, 0), q = query.trim().toLowerCase();
  const hit = p => !q || `${p.label} ${p.desc} ${OUT[p.out]}`.toLowerCase().includes(q);
  const shelves = [...GROUPS.map(g => ({ label: g.label, ps: g.prompts.filter(hit) })), { label: "Yours", ps: mine.map(asPrompt).filter(hit) }].filter(x => x.ps.length);
  const flat = shelves.flatMap(x => x.ps);
  const p = flat.find(x => x.id === libSel) || flat.find(x => !(x.needs && x.needs(c))) || flat[0];
  const top = `<div class="pa-libtop">${targetPicker()}<span class="ap-hint">${q ? `${flat.length} match “${esc(query.trim())}”` : `${all} prompts · ${mine.length} yours`}</span></div>`;
  if (!p) { $("#pa-main").innerHTML = `${top}<div class="ak-card pa-empty"><b>No prompt matches “${esc(query.trim())}”</b><span class="ap-hint">Write your own in Yours and it will.</span></div>`; return; }
  const why = p.needs ? p.needs(c) : "";
  const row = x => `<button class="pa-li" data-lp="${esc(x.id)}" aria-current="${x === p}">${tile("MD", x.out)}<span class="grow"><b>${esc(x.label)}</b><span>${esc(x.mine ? "Yours" : x.desc)}</span></span></button>`;
  $("#pa-main").innerHTML = `${top}<div class="pa-lib">
    <div class="ak-card pa-libl">${shelves.map(x => `<section class="pa-shelf"><h5>${esc(x.label)}<span>${x.ps.length}</span></h5>${x.ps.map(row).join("")}</section>`).join("")}</div>
    <aside class="ak-card pa-libr">
      <div class="pa-lr-h">${tile("MD", p.out)}<span class="grow"><b>${esc(p.label)}</b><span>${esc(OUT[p.out])}${p.mat ? " · uses your class files" : ""}</span></span></div>
      <p class="pa-lr-d">${esc(why || (p.mine ? "A prompt you wrote. GooseOS fills in the blanks." : p.desc))}</p>
      ${label("What Claude gets", `for ${esc(m.title)}`)}
      <pre class="pa-pre">${esc(buildPrompt(p, c, { file: fileName(m, p.label) }))}</pre>
      <div class="pa-lr-f"><span class="ap-hint">${p.opts ? `You can pick ${andWords(Object.keys(p.opts).map(k => OPT_WORDS[k]))} before it opens.` : ""}</span><button class="ak-solid" data-p="${esc(p.id)}" ${why ? "disabled" : ""}>${svg("externalLink")}Make it</button></div>
    </aside></div>`;
}
async function drawYours() {
  const m = current(), c = m ? await ctxFor(m) : null;
  const u = editing ? mine.find(x => x.id === editing) || editing === "new" && { id: "new", name: "", text: "", out: "guide" } : null;
  const list = `<section class="pa-side">${label("Your prompts", String(mine.length))}<div class="pa-ms">${mine.map(x => `<button class="pa-m${u && u.id === x.id ? " on" : ""}" data-edit="${esc(x.id)}">
      <span class="grow"><b>${esc(x.name || "Untitled prompt")}</b><span>${esc(OUT[x.out] || "Note")}</span></span><span class="pa-when">${x.uses ? `${x.uses}×` : "new"}</span></button>`).join("")}</div>
    <button class="ak-ghost" data-new>${svg("plus")}New prompt</button></section>`;
  if (!u) {
    $("#pa-main").innerHTML = `<div class="pa-cols two">${list}<section class="pa-mid"><div class="ak-card pa-empty"><b>Write your own</b>
      <span class="ap-hint">Write a prompt once and GooseOS fills in the blanks every time: the topic, the class, what you marked Shaky, your steps left. It shows up next to the built-in ones.</span>
      <button class="pill-btn" data-new>${svg("plus")}New prompt</button></div></section></div>`;
    return;
  }
  $("#pa-main").innerHTML = `<div class="pa-cols">${list}
    <section class="pa-mid"><div class="ak-card pa-editor">
      <label>Name<input class="field" id="pa-name" value="${esc(u.name)}" placeholder="Explain it like my TA"></label>
      <div class="pa-lab">Claude makes</div>
      <div class="ak-tabs" id="pa-outs">${Object.entries(OUT).map(([k, v]) => `<button data-out="${k}" aria-pressed="${u.out === k}">${esc(v)}</button>`).join("")}</div>
      <label>The prompt<textarea class="field pa-text" id="pa-text" placeholder="Explain {topic} the way my TA in {class} would…">${esc(u.text)}</textarea></label>
      <div class="pa-lab">Add what GooseOS knows</div>
      <div class="pa-blanks">${BLANKS.map(([k, n]) => `<button class="pa-blank" data-blank="${k}">${svg("plus")}${esc(n)}</button>`).join("")}</div>
      <div class="pa-foot"><span class="ap-hint">The intro, the file name and the format rules are added for you.</span><span class="ap-spacer"></span>
        ${u.id !== "new" ? `<button class="pill-btn danger" data-del>Delete</button>` : ""}<button class="pill-btn" data-save>Save</button></div>
    </div></section>
    <section class="pa-right"><div class="ak-card">${label("Try it on")}${m ? `${targetPicker()}<pre class="pa-pre" id="pa-preview"></pre>` : `<span class="ap-hint">Make a plan in Milestones to see it filled in.</span>`}</div></section></div>`;
  const preview = () => {
    const pre = $("#pa-preview"); if (!pre || !c) return;
    const out = (root.querySelector("#pa-outs [aria-pressed=true]") || {}).dataset?.out || "note";
    pre.textContent = buildPrompt(asPrompt({ id: "x", name: $("#pa-name").value, text: $("#pa-text").value, out }), c, { file: fileName(m, $("#pa-name").value || "prompt") });
  };
  $("#pa-text").addEventListener("input", preview); $("#pa-name").addEventListener("input", preview);
  root.querySelector("#pa-outs").addEventListener("click", e => { const b = e.target.closest("[data-out]"); if (!b) return; for (const x of root.querySelectorAll("#pa-outs button")) x.setAttribute("aria-pressed", String(x === b)); preview(); });
  preview();
}
async function draw() {
  if (!root) return;
  drawTabs();
  if (tab === "work") await drawWork();
  else if (tab === "lib") await drawLibrary();
  else if (tab === "syl") await drawSyllabi();
  else await drawYours();
}

/* ---------- Syllabi: one per class, sent with every prompt for it (syllabi.js) ---------- */
let sylExtra = [], sylPasting = "";
async function drawSyllabi() {
  const [list, known] = await Promise.all([loadSyllabi(), knownCourses().catch(() => [])]);
  const have = new Map(list.map(x => [keyOf(x.course), x]));
  const classes = [...new Map([...known, ...list.map(x => x.course), ...sylExtra].map(c => [keyOf(c), c])).values()].sort((a, b) => a.localeCompare(b));
  const card = code => {
    const x = have.get(keyOf(code)), words = x ? x.text.split(/\s+/).filter(Boolean).length : 0;
    const body = sylPasting === keyOf(code)
      ? `<textarea class="field pa-syl-ta" placeholder="Paste the whole syllabus here" aria-label="${esc(code)} syllabus">${esc(x && x.name === "Pasted text" ? x.text : "")}</textarea>
        <div class="pa-syl-acts"><button class="ak-solid sm" data-syl-savepaste>Save</button><button class="ak-ghost sm" data-syl-cancel>Cancel</button></div>`
      : `${x ? `<div class="pa-syl-f">${tile(/\.pdf$/i.test(x.name) ? "PDF" : "TXT")}<span class="grow"><b>${esc(x.name)}</b><span>${words.toLocaleString()} words · added ${ago(x.at)}</span></span></div>`
          : `<span class="ap-hint">No syllabus yet. Drop the PDF on this card.</span>`}
        <div class="pa-syl-acts"><button class="ak-ghost sm" data-syl-pick>${svg("fileUp")}${x ? "Replace" : "Add file"}</button><button class="ak-ghost sm" data-syl-paste>Paste text</button>${x ? `<button class="ak-ghost sm" data-syl-del>Remove</button>` : ""}</div>`;
    return `<div class="ak-card pa-syl${x ? " has" : ""}" data-syl="${esc(code)}"><div class="pa-syl-h">${dot(code)}<b>${esc(code)}</b>${x ? `<span class="pa-syl-on">${svg("check")}Sent with prompts</span>` : ""}</div>${body}</div>`;
  };
  $("#pa-main").innerHTML = `<div class="pa-sylwrap">
    <div class="pa-sylintro"><b>Class syllabi</b><span class="ap-hint">Add each class's syllabus once. Every prompt for that class sends it to Claude with the message, so the answers follow what your class actually covers and when.</span></div>
    <div class="pa-syls">${classes.map(card).join("")}
      <form class="ak-card pa-syl add" data-syl-new autocomplete="off"><div class="pa-syl-h"><b>Another class</b></div><input class="field" name="code" placeholder="CS 18000" aria-label="Class">
        <div class="pa-syl-acts"><button class="ak-ghost sm" type="submit">${svg("plus")}Add class</button></div></form>
    </div></div>`;
}
async function takeSyllabus(code, file) {
  if (!file) return;
  if (!/\.(pdf|txt|md|markdown)$/i.test(file.name) && !/^text\//.test(file.type || "") && file.type !== "application/pdf") { ctx0.toast("Add a PDF or a text file."); return; }
  ctx0.toast(`Reading ${file.name}…`);
  let text = "";
  try { text = await fileText(file); } catch (e) { ctx0.toast("Couldn't read that file. Try Paste text instead."); return; }
  if (!text.trim()) { ctx0.toast("No text in that file (it may be scanned images). Try Paste text instead."); return; }
  await saveSyllabus(code, { name: file.name, text });
  ctx0.toast(`${code} syllabus saved`); draw();
}

/* ---------- making it in Claude ---------- */
const fileName = (m, label) => `gooseos-${slug(m.title) || "plan"}-${slug(label) || "doc"}.md`;
function findPrompt(id) { return GROUPS.flatMap(g => g.prompts).find(p => p.id === id) || (mine.find(u => u.id === id) && asPrompt(mine.find(u => u.id === id))); }
async function openPrompt(p) {
  const m = current(); if (!m || !p) return;
  const c = await ctxFor(m), file = fileName(m, p.label), o = optionsFor(p, c), text = buildPrompt(p, c, { file, opts: o });
  const blanks = blanksIn(text, p, c, o).length, runnable = canRun() && !p.live;
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<div class="ap-sheet pa-sheet" role="dialog" aria-modal="true" aria-label="${esc(p.label)}">
    <div class="pa-sh"><h2>${esc(p.label)}</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
    <span class="ap-hint">For ${esc(m.title)}${m.course ? ` · ${esc(m.course)}` : ""}${blanks ? `. Fill in the part${blanks === 1 ? "" : "s"} in [brackets] in Claude` : ""}${p.mat && c.files.length ? `, and attach ${esc(c.files.join(", "))}` : ""}.${c.syllabus ? ` Your ${esc(c.course)} syllabus is added at the end.` : ""}</span>
    ${optionsHtml(p, o, c)}
    <textarea class="field pa-text" aria-label="Prompt" spellcheck="false">${esc(text)}</textarea>
    <div class="pa-lands">${tile("MD", p.out)}<span class="grow"><b class="mono">${esc(file)}</b><span>Comes back as ${esc(OUT[p.out].toLowerCase())} on ${esc(m.title)}</span></span></div>
    <div class="pa-acts"><button class="pill-btn secondary" data-copy>${svg("copy")}Copy</button><button class="pill-btn${runnable ? " secondary" : ""}" data-go>${svg("sparkles")}Make it in Claude</button>${runnable ? `<button class="pill-btn" data-run>${svg("play")}Run with Claude</button>` : ""}</div>
    <div class="cr" data-cr-box></div></div>`;
  root.appendChild(back);
  const ta = back.querySelector("textarea");
  let busy = false;                    // a prompt is running, so the sheet stays open (Cancel stops it)
  const close = () => { back.remove(); removeEventListener("keydown", onKey); };
  const onKey = e => { if (e.key === "Escape" && !busy) close(); };
  const countUse = async () => { const u = p.mine && mine.find(x => x.id === p.id); if (u) await saveRow({ ...u, uses: (u.uses || 0) + 1 }); };
  const runner = !runnable ? null : wireRun({
    box: back.querySelector("[data-cr-box]"),
    prompt: () => ({ text: ta.value, missing: blanksIn(ta.value, p, c, o) }),
    busy: on => { busy = on; ta.readOnly = on; for (const b of back.querySelectorAll("button:not([data-cr])")) b.disabled = on; },
    save: async answer => {
      const prev = runs.find(r => r.status === "waiting" && r.file === file);
      await countUse();
      await takeBack(new File([answer], file, { type: "text/markdown" }), { id: prev ? prev.id : "r-" + uid(), label: p.label, mid: m.id, out: p.out, file, created: Date.now() });
      close();
    },
  });
  addEventListener("keydown", onKey);
  back.addEventListener("click", async e => {
    if (busy) return;
    if (e.target === back || e.target.closest("[data-x]")) { close(); return; }
    const ob = e.target.closest("[data-opt], [data-unit], [data-unit-all]");
    if (ob) {
      if (!pickOption(o, ob, c)) return;
      rememberOptions(p, o);
      syncOptions(back, o, c);
      ta.value = buildPrompt(p, c, { file, opts: o });
      if (runner) runner.clear();
      return;
    }
    if (e.target.closest("[data-copy]")) { const ok = await copyText(ta.value); ctx0.toast(ok ? "Prompt copied" : "Couldn't copy. Select the text instead."); return; }
    if (e.target.closest("[data-run]")) { runner.start(); return; }
    if (e.target.closest("[data-go]")) {
      await copyText(ta.value);
      openOutside(claudeUrl(ta.value));
      const prev = runs.find(r => r.status === "waiting" && r.file === file);
      await saveRow({ id: prev ? prev.id : "r-" + uid(), label: p.label, mid: m.id, out: p.out, file, status: "waiting", created: Date.now() });
      await countUse();
      close();
      ctx0.toast(ta.value.length > 6000 ? "Prompt copied. Paste it into the new chat." : "Opened in Claude. Drop the file here when it's made.");
      tab = "work"; await load(); draw();
    }
  });
}

/* ---------- files coming back ---------- */
const baseName = n => String(n || "").toLowerCase().replace(/\s*\(\d+\)(?=\.[a-z0-9]+$)/, "").trim();
const isText = f => /^text\//.test(f.type || "") || /\.(md|markdown|txt|csv)$/i.test(f.name || "");
const titleFrom = (r, name) => r ? `${r.label}: ${(ms.find(m => m.id === r.mid) || {}).title || ""}`.replace(/: $/, "").slice(0, 80) : String(name).replace(/\.[a-z0-9]+$/i, "").replace(/^gooseos-/, "").replace(/-/g, " ");
/** File what came back: onto the run it answers (by name, or the one given), else onto the milestone you're looking at. */
async function takeBack(file, run = null) {
  if (!run) run = runs.find(r => r.status === "waiting" && baseName(r.file) === baseName(file.name)) || null;
  const m = run ? ms.find(x => x.id === run.mid) : current();
  if (!m) { ctx0.toast("Make a plan in Milestones first, so the file has somewhere to go."); return; }
  const owner = run ? ownerOf(run) : `milestones:${m.id}`;
  let docId = null, out = run ? run.out : "note";
  if (isText(file)) {
    const body = (await file.text()).trim();
    if (!body) { ctx0.toast("That file is empty."); return; }
    if (out === "questions" && !parseQuestions(body).length) out = "note";
    docId = await saveDoc({ owner, kind: out, title: titleFrom(run, file.name), body });
  } else {
    if (file.size > files.MAX_BYTES) { ctx0.toast("That file is over 50 MB."); return; }
    await files.add(file, { scope: "milestone", owner });
  }
  if (run) await saveRow({ ...run, status: "back", back: Date.now(), out, docId, file: run.file });
  else await saveRow({ id: "r-" + uid(), label: titleFrom(null, file.name), mid: m.id, out, file: file.name, status: "back", created: Date.now(), back: Date.now(), docId });
  ctx0.toast(`Saved on ${m.title}${run && out !== run.out ? " as a note (no numbered questions found)" : ""}`);
  await load(); draw();
}
function pickFile(run) {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".md,.markdown,.txt,.csv,.pdf,text/*";
  inp.onchange = () => { if (inp.files[0]) takeBack(inp.files[0], run); };
  inp.click();
}
function pasteInstead(run) {
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<div class="ap-sheet pa-sheet" role="dialog" aria-modal="true" aria-label="Paste the answer">
    <div class="pa-sh"><h2>Paste the answer</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
    <span class="ap-hint">If Claude answered in the chat instead of making ${esc(run.file)}, paste it here.</span>
    <textarea class="field pa-text" placeholder="Paste Claude's answer"></textarea>
    <div class="pa-acts"><button class="pill-btn" data-ok>Save</button></div></div>`;
  root.appendChild(back);
  const close = () => back.remove();
  back.addEventListener("click", async e => {
    if (e.target === back || e.target.closest("[data-x]")) { close(); return; }
    if (e.target.closest("[data-ok]")) {
      const t = back.querySelector("textarea").value.trim(); if (!t) return;
      close(); await takeBack(new File([t], run.file, { type: "text/markdown" }), run);
    }
  });
  back.querySelector("textarea").focus();
}

/* ---------- the app ---------- */
async function mount(el, ctx) {
  ctx0 = ctx; root = el;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./prompts.css", import.meta.url).href;
  document.head.appendChild(link);
  kit(el); el.classList.add("pa");
  el.innerHTML = `${appBar({ id: APP, name: "Prompts", statusId: "pa-status", right: `<label class="pa-search">${svg("scanText")}<input id="pa-q" placeholder="Search ${GROUPS.reduce((n, g) => n + g.prompts.length, 0)} prompts" aria-label="Search prompts"></label>` })}
    <div class="ap-scroll"><div class="ap-body"><div id="pa-main"></div></div></div>`;
  el.querySelector(".ak-title").insertAdjacentHTML("afterend", `<span class="pa-seg" role="tablist"><button data-tab="work">Working on</button><button data-tab="lib">Library</button><button data-tab="yours">Yours</button><button data-tab="syl">Syllabi</button></span>`);
  el.querySelector("#pa-q").addEventListener("input", e => { query = e.target.value; if (query.trim() && tab !== "lib") tab = "lib"; draw(); });
  el.addEventListener("click", async e => {
    const sc = e.target.closest("[data-syl]"), code = sc && sc.dataset.syl;
    if (sc && e.target.closest("[data-syl-pick]")) {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".pdf,.txt,.md,application/pdf,text/plain";
      inp.onchange = () => takeSyllabus(code, inp.files[0]); inp.click(); return;
    }
    if (sc && e.target.closest("[data-syl-paste]")) { sylPasting = keyOf(code); await draw(); root.querySelector(".pa-syl-ta")?.focus(); return; }
    if (sc && e.target.closest("[data-syl-cancel]")) { sylPasting = ""; draw(); return; }
    if (sc && e.target.closest("[data-syl-savepaste]")) {
      const text = sc.querySelector(".pa-syl-ta").value;
      if (!text.trim()) { ctx0.toast("Paste the syllabus first."); return; }
      await saveSyllabus(code, { name: "Pasted text", text }); sylPasting = ""; ctx0.toast(`${code} syllabus saved`); draw(); return;
    }
    if (sc && e.target.closest("[data-syl-del]")) {
      if (!(await ask(`Remove the ${code} syllabus?`, "Prompts for this class won't send it anymore.", "Remove"))) return;
      await removeSyllabus(code); draw(); return;
    }
    const t = e.target.closest("[data-tab]"); if (t) { tab = t.dataset.tab; if (tab !== "lib") { query = ""; el.querySelector("#pa-q").value = ""; } draw(); return; }
    if (e.target.closest("[data-also]")) { alsoAll = !alsoAll; draw(); return; }
    const mb = e.target.closest("[data-m]"); if (mb) { sel = mb.dataset.m; alsoAll = false; draw(); return; }
    const lp = e.target.closest("[data-lp]");
    if (lp) {   // Library: pick a prompt to preview; on a phone the preview is far below, so open it
      if (matchMedia("(max-width:720px)").matches) { const p = findPrompt(lp.dataset.lp); const why = p && p.needs && current() ? p.needs(await ctxFor(current())) : ""; if (why) ctx0.toast(why); else openPrompt(p); return; }
      libSel = lp.dataset.lp; draw(); return;
    }
    const pb = e.target.closest("[data-p]"); if (pb) { openPrompt(findPrompt(pb.dataset.p)); return; }
    const ab = e.target.closest("[data-add]"); if (ab) { pickFile(runs.find(r => r.id === ab.dataset.add)); return; }
    const pa = e.target.closest("[data-paste]"); if (pa) { pasteInstead(runs.find(r => r.id === pa.dataset.paste)); return; }
    const db = e.target.closest("[data-drop]"); if (db) { await store.remove(APP, db.dataset.drop); await load(); draw(); return; }
    const ob = e.target.closest("[data-ms]"); if (ob) { const d = ob.dataset.doc; location.hash = `milestones/${encodeURIComponent(ob.dataset.ms)}${d ? `?doc=${encodeURIComponent(d)}` : ""}`; return; }
    if (e.target.closest("#pa-drop")) { pickFile(null); return; }
    if (e.target.closest("[data-new]")) { editing = "new"; draw(); return; }
    const eb = e.target.closest("[data-edit]"); if (eb) { editing = eb.dataset.edit; draw(); return; }
    const bl = e.target.closest("[data-blank]");
    if (bl) {
      const ta = $("#pa-text"), ins = `{${bl.dataset.blank}}`, a = ta.selectionStart ?? ta.value.length;
      ta.value = ta.value.slice(0, a) + ins + ta.value.slice(ta.selectionEnd ?? a);
      ta.focus(); ta.selectionStart = ta.selectionEnd = a + ins.length; ta.dispatchEvent(new Event("input"));
      return;
    }
    if (e.target.closest("[data-save]")) {
      const name = $("#pa-name").value.trim(), text = $("#pa-text").value.trim();
      const out = (root.querySelector("#pa-outs [aria-pressed=true]") || {}).dataset?.out || "note";
      if (!text) { ctx0.toast("Write the prompt first."); $("#pa-text").focus(); return; }
      const old = mine.find(x => x.id === editing), id = old ? old.id : "u-" + uid();
      await saveRow({ ...(old || { uses: 0, created: Date.now() }), id, name: name || "Untitled prompt", text, out, updated: Date.now() });
      editing = id; ctx0.toast("Saved"); await load(); draw(); return;
    }
    if (e.target.closest("[data-del]")) {
      if (!(await ask("Delete this prompt?"))) return;
      await store.remove(APP, editing); editing = null; await load(); draw();
    }
  });
  el.addEventListener("submit", e => {
    const fm = e.target.closest("[data-syl-new]"); if (!fm) return;
    e.preventDefault();
    const code = fm.code.value.trim().replace(/\s+/g, " ").toUpperCase();
    if (code && !sylExtra.some(c => keyOf(c) === keyOf(code))) sylExtra.push(code);
    draw();
  });
  el.addEventListener("change", e => { if (e.target.id === "pa-target") { sel = e.target.value; draw(); } });
  // drop a file anywhere on the app
  el.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); el.classList.add("dragging"); } });
  el.addEventListener("dragleave", e => { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove("dragging"); });
  el.addEventListener("drop", async e => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault(); el.classList.remove("dragging");
    // on the Syllabi tab, a file dropped on a class is its syllabus (anywhere else there, nothing)
    if (tab === "syl") { const sc = e.target.closest("[data-syl]"); if (sc && !sc.matches("form")) takeSyllabus(sc.dataset.syl, e.dataTransfer.files[0]); return; }
    for (const f of e.dataTransfer.files) await takeBack(f);
  });
  store.onChange(ch => { if ((ch.app === APP || ch.app === "milestones") && ch.source === "remote" && ctx0.isActive && ctx0.isActive()) load().then(draw); });
}
async function show() { await load(); draw(); }

export default { id: APP, name: "Prompts", icon: "sparkles", tint: "violet", mount, show };
