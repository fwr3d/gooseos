// Syllabus Scanner: paste a syllabus (or drop in its PDF), review what it found,
// and import the deadlines into Deadline Hub (source "syllabus"). No-class days
// go to Schedule's semester breaks, and grading weights go on the course. After import,
// your AI can read the whole syllabus and send back each exam's units (units.js).
// The scan itself runs on the device.
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel } from "../kit.js";
import { loadDeadlines, knownCourses, courseColor } from "../deadlines/deadlines.js";
import { scanSyllabus, similar, ymd } from "./scan.js";

const APP = "syllabus";
const TYPE_LABELS = { exam: "Exam", quiz: "Quiz", project: "Project", homework: "Homework", lab: "Lab", paper: "Paper", presentation: "Presentation" };
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortDay = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

// Schedule is optional: use its courses and semester dates when it's there.
async function schedule() {
  try { const m = await import("../schedule/schedule.js"); return { courses: await m.loadCourses(), semester: await m.loadSemester() }; }
  catch (e) { return { courses: [], semester: { breaks: [] } }; }
}

let ctx0, root;
const $ = s => root.querySelector(s);
let state = { course: "", text: "", fileName: "", pages: 0, semStart: null, result: null, sel: 0 };
const pad2 = n => String(n).padStart(2, "0");
const hm = t => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/* ---------- the header: steps, Start over, Import ---------- */
function setStep(n) {
  root.querySelectorAll(".sy-step").forEach((s, i) => {
    const k = i + 1;
    s.classList.toggle("on", k === n); s.classList.toggle("done", k < n || n === 4);
    s.querySelector("i").innerHTML = k < n || n === 4 ? svg("check") : String(k);
    if (k === n) s.setAttribute("aria-current", "step"); else s.removeAttribute("aria-current");
  });
  $("#sy-over").hidden = n !== 2; $("#sy-import").hidden = n !== 2;
}

/* ---------- step 1: paste or drop ---------- */
async function renderStart() {
  setStep(1);
  const { courses, semester } = await schedule();
  const names = [...new Set([...courses.map(c => c.code), ...(await knownCourses())])];
  if (!state.semStart && semester.start) state.semStart = semester.start;
  $("#sy-main").innerHTML = `<div class="sy-start">
    <div class="sy-in">
      <label class="sy-drop" id="sy-drop" for="sy-file">
        <span class="sy-drop-ic">${svg("fileUp")}</span><b>Drop a PDF or text file here</b><span>or tap to choose one</span>
        <span id="sy-file-status" class="ap-hint"></span>
        <input type="file" id="sy-file" accept=".pdf,.txt,.md,text/plain,application/pdf" hidden>
      </label>
      <div class="sy-or">or paste</div>
      <textarea class="sy-paste" id="sy-text" placeholder="Week 1  Jan 11  Introduction&#10;PA1 due Feb 3 at 11:59 PM&#10;Midterm 1: Wed Feb 24 (in class)&#10;Spring Break Mar 15–19, no classes">${esc(state.text)}</textarea>
      <span class="ap-err" id="sy-err"></span>
      <button class="ak-solid" id="sy-scan">${svg("scanText")}Scan</button>
    </div>
    <aside class="sy-side">
      <section class="ak-card">
        ${kLabel("Which class")}
        <label class="sy-field">Course<input class="field" id="sy-course" list="sy-courses" placeholder="CS 25100" value="${esc(state.course)}"></label>
        <label class="sy-field">First day of classes<input class="field" type="date" id="sy-start" value="${state.semStart ? ymd(state.semStart) : ""}"></label>
        <span class="ap-hint">The first day is only needed for syllabi that say “Week 5” instead of a date.${semester.start ? " Filled in from Schedule." : ""}</span>
        <datalist id="sy-courses">${names.map(c => `<option value="${esc(c)}">`).join("")}</datalist>
      </section>
      <section class="ak-card">
        ${kLabel("What it looks for")}
        <div class="sy-finds">
          <span><i class="dl"></i><b>Deadlines</b>go to Deadlines, projects show up in Milestones</span>
          <span><i class="nc"></i><b>No-class days</b>go to Schedule as breaks</span>
          <span><i class="gw"></i><b>Grading weights</b>go to Grades</span>
        </div>
        <span class="sy-dev">${svg("cloudOff")}You check everything first. Nothing leaves your device.</span>
      </section>
    </aside>
  </div>`;

  const drop = $("#sy-drop"), fileIn = $("#sy-file");
  ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  fileIn.onchange = () => { if (fileIn.files[0]) readFile(fileIn.files[0]); };
  $("#sy-scan").onclick = scan;
}

async function readFile(file) {
  const status = $("#sy-file-status"), err = $("#sy-err");
  err.textContent = "";
  try {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      status.textContent = `Reading ${file.name}…`;
      const { pdfToText } = await import("./pdftext.js");
      let pages = 0;
      const text = await pdfToText(file, (p, n) => { pages = n; status.textContent = `Reading ${file.name}… page ${p} of ${n}`; });
      if (!text.trim()) { err.textContent = "That PDF has no readable text. It might be a scan or photo. Copy the dates by hand, or paste them from the course website."; status.textContent = ""; return; }
      $("#sy-text").value = text;
      state.pages = pages;
    } else {
      $("#sy-text").value = await file.text();
      state.pages = 0;
    }
    state.fileName = file.name;
    status.textContent = `Loaded ${file.name}. Check the text below, then tap Scan.`;
  } catch (e) {
    console.error(e);
    status.textContent = "";
    err.textContent = navigator.onLine ? "Couldn't read that file. Try pasting the text instead." : "PDF reading needs to load once while you're online. Paste the text for now.";
  }
}

async function scan() {
  state.course = $("#sy-course").value.trim();
  const text = $("#sy-text").value;
  if (text !== state.text && !state.fileName) state.pages = 0;
  state.text = text;
  const sd = $("#sy-start").value; state.semStart = sd ? +new Date(sd + "T00:00") : null;
  const err = $("#sy-err"); err.textContent = "";
  if (!state.text.trim()) { err.textContent = "Paste the syllabus text or drop in a file first."; return; }
  const { courses } = await schedule();
  const course = courses.find(c => c.code.toLowerCase() === state.course.toLowerCase());
  const meetings = course ? course.meetings || [] : [];
  const r = scanSyllabus(state.text, { now: Date.now(), semesterStart: state.semStart, meetings });
  if (!r.items.length && !r.breaks.length && !r.weights.length) {
    err.textContent = /week\s*\d/i.test(state.text) && !state.semStart
      ? "Nothing with a date found. This syllabus uses week numbers, so add the first day of classes and scan again."
      : "Nothing with a date found. Paste the part of the syllabus with the schedule or due dates.";
    return;
  }
  // flag things already in Deadline Hub (same course, same day, similar title)
  const existing = await loadDeadlines();
  for (const it of r.items) {
    it.dup = existing.some(d => d.due && ymd(d.due) === ymd(it.due) && (!state.course || !d.course || d.course.toLowerCase() === state.course.toLowerCase()) && similar(d.title, it.title));
    it.on = !it.dup && !it.tentative;
  }
  for (const b of r.breaks) b.on = true;
  state.result = r;
  state.sel = Math.max(0, r.items.findIndex(i => i.on && !i.timeKnown));
  if (!r.items[state.sel] || (r.items[state.sel].on && r.items[state.sel].timeKnown)) state.sel = r.items.findIndex(i => !i.timeKnown || i.fromWeek);
  if (state.sel < 0) state.sel = 0;
  renderReview(course);
}

/* ---------- step 2: review ---------- */
/** The text it read, each line marked by what it became. */
function scannedText() {
  const r = state.result;
  const raw = String(state.text || "").replace(/\r/g, "").split("\n").map(l => l.trim());
  const kindOf = l => {
    if (!l) return null;
    const its = r.items.map((it, i) => ({ it, i })).filter(({ it }) => l.includes(it.line));
    if (its.length) return { k: its.some(x => x.it.on) ? "dl" : "off", i: its[0].i };
    const bs = r.breaks.filter(b => l.includes(b.line));
    if (bs.length) return { k: bs.some(b => b.on) ? "nc" : "off" };
    if (r.weights.some(w => w.line && l.includes(w.line))) return { k: "gw" };
    if (l.length <= 40 && /[A-Z]/.test(l) && l === l.toUpperCase() && !/\d{1,2}[/:]/.test(l)) return { k: "h" };
    return { k: "" };
  };
  const rows = raw.map(l => ({ l, m: kindOf(l) }));
  // long syllabi: keep the lines it used, the headings, and a line of context around them
  let keep = rows.map(() => true);
  if (rows.length > 90) {
    keep = rows.map((x, i) => !!x.m && (x.m.k && x.m.k !== "" || [i - 1, i + 1].some(j => rows[j] && rows[j].m && rows[j].m.k && rows[j].m.k !== "h")));
  }
  let out = "", gap = false;
  rows.forEach((x, i) => {
    if (!keep[i]) { gap = true; return; }
    if (gap && out) out += `<span class="sy-ln gap">⋯</span>`; gap = false;
    if (!x.m) { out += `<span class="sy-ln sp"></span>`; return; }
    const tag = x.m.i != null ? `button type="button" data-line="${x.m.i}"` : "span";
    out += `<${tag} class="sy-ln ${x.m.k}">${esc(x.l)}</${tag.split(" ")[0]}>`;
  });
  return out.replace(/(<span class="sy-ln sp"><\/span>)+/g, `<span class="sy-ln sp"></span>`);
}

const TIME_GUESS = it => it.type === "exam" || it.type === "quiz" ? "class time, or 9:00 AM" : "11:59 PM";
function whyNote(it) {
  if (!it) return "";
  const bits = [];
  if (it.dup) bits.push("It's already in Deadlines, so it's left unticked.");
  if (it.tentative) bits.push("The syllabus says the date isn't final, so it's left unticked.");
  if (it.fromWeek) bits.push("The date comes from the week number and your first day of classes.");
  if (!it.timeKnown && !it.tentative) bits.push(`No time given, so it guessed ${clock(it.due)}.`);
  return `Read from <q>${esc(it.line)}</q>. ${bits.join(" ")}`;
}

function itemRow(it, i) {
  const flags = [
    it.tentative ? `<span class="sy-flag warn">Date not final</span>` : !it.timeKnown ? `<span class="sy-flag warn">Check the time</span>` : "",
    it.fromWeek ? `<span class="sy-flag warn">From week number</span>` : "",
    it.dup ? `<span class="sy-flag dup">Already in Deadlines</span>` : "",
  ].join("");
  return `<div class="sy-item ${it.on ? "" : "off"} ${state.sel === i ? "sel" : ""}" data-i="${i}">
    <input type="checkbox" class="sy-cb" data-f="on" ${it.on ? "checked" : ""} aria-label="Import ${esc(it.title)}">
    <span class="sy-tt"><input class="sy-title" type="text" data-f="title" value="${esc(it.title)}" aria-label="Title">${flags ? `<span class="sy-flags">${flags}</span>` : ""}</span>
    <select class="field sy-type" data-f="type" aria-label="Type">${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${k === it.type ? "selected" : ""}>${v}</option>`).join("")}</select>
    <input class="field sy-date" type="date" data-f="date" value="${ymd(it.due)}" aria-label="Day">
    <input class="field sy-time" type="time" data-f="time" value="${hm(it.due)}" aria-label="Time">
  </div>`;
}

function renderReview(course) {
  setStep(2);
  const r = state.result;
  const counts = {}; for (const it of r.items) counts[it.type] = (counts[it.type] || 0) + 1;
  const col = state.course ? (course ? (course.color || courseColor(course.code)) : courseColor(state.course)) : "";
  const maxW = Math.max(...r.weights.map(w => w.pct), 1);
  const lines = state.text.split("\n").length;
  $("#sy-main").innerHTML = `<div class="sy-cols">
    <section class="ak-card sy-textcol">
      <div class="sy-file"><span class="sy-file-ic">${svg(state.fileName ? "file" : "fileText")}</span>
        <span class="grow"><b>${esc(state.fileName || "Pasted text")}</b><span>${state.pages ? `${state.pages} page${state.pages === 1 ? "" : "s"} · ` : ""}${lines > 90 ? "showing the parts it read" : `${lines} line${lines === 1 ? "" : "s"}`}</span></span>
        ${state.course ? `<span class="ak-chip sm"><i class="sy-cdot" style="background:${col}"></i>${esc(state.course)}</span>` : ""}</div>
      <div class="sy-text" id="sy-scanned">${scannedText()}</div>
      <div class="sy-legend"><span><i class="dl"></i>Deadline</span><span><i class="nc"></i>No class</span><span><i class="gw"></i>Grading</span><span class="off">left out</span></div>
    </section>
    <div class="sy-rest">
      ${r.items.length ? `<section class="ak-card sy-list">
        ${kLabel(`Deadlines · ${r.items.filter(i => i.on).length} of ${r.items.length} picked`, "going to Deadlines")}
        <div class="sy-sum">${Object.entries(counts).map(([k, n]) => `<span class="ak-chip sm">${n} ${(TYPE_LABELS[k] || k).toLowerCase()}${n === 1 ? "" : "s"}</span>`).join("")}<span class="ap-hint">Untick anything you don't want, and fix titles or times.</span></div>
        <div id="sy-items">${r.items.map(itemRow).join("")}</div>
        <div class="sy-why" id="sy-why">${whyNote(r.items[state.sel])}</div>
        <span class="sy-fill"></span>
        ${r.items.some(i => i.type === "project") ? `<span class="ap-hint sy-foot-hint">Projects also show up in Milestones once imported, so you can split them into steps.</span>` : ""}
      </section>` : ""}
      <aside class="sy-aside">
        ${r.breaks.length ? `<section class="ak-card sy-breaks">
          ${kLabel(`No class · ${r.breaks.length}`, "going to Schedule")}
          ${r.breaks.map((b, i) => `<label class="sy-brow"><input type="checkbox" class="sy-cb" data-break="${i}" ${b.on ? "checked" : ""}><span class="grow"><b>${esc(b.label)}</b><span>${esc(shortDay(b.from))}${b.to && b.to !== b.from ? ` – ${esc(shortDay(b.to))}` : ""}</span></span></label>`).join("")}
          <span class="sy-note"><span class="ak-dot">${appIcon("schedule")}</span><span>Reminders and the class widget skip these days.</span></span>
        </section>` : ""}
        ${r.weights.length ? `<section class="ak-card sy-grading">
          ${kLabel(`Grading · ${r.weights.length}`, "going to Grades")}
          <div class="sy-wbar" role="img" aria-label="${esc(r.weights.map(w => `${w.label} ${w.pct}`).join(", "))}">${r.weights.map(w => `<i style="flex:${w.pct};opacity:${(0.45 + 0.55 * w.pct / maxW).toFixed(2)}"></i>`).join("")}</div>
          <div class="sy-wrows">${r.weights.map(w => `<span><span>${esc(w.label)}</span><b>${w.pct}%</b></span>`).join("")}</div>
          <span class="sy-note"><span class="ak-dot">${appIcon("grades")}</span><span>${course ? `Saved on ${esc(course.code)} when you import.` : `Add ${esc(state.course || "this course")} in Schedule to keep these weights.`}</span></span>
        </section>` : ""}
      </aside>
    </div>
  </div>`;
  $("#sy-import").onclick = () => doImport(course);
  updateCount();
}

function pick(i) {
  const r = state.result; if (!r || !r.items[i]) return;
  state.sel = i;
  root.querySelectorAll(".sy-item").forEach(x => x.classList.toggle("sel", +x.dataset.i === i));
  const w = $("#sy-why"); if (w) w.innerHTML = whyNote(r.items[i]);
}

function updateCount() {
  const r = state.result; if (!r) return;
  const n = r.items.filter(i => i.on).length, b = r.breaks.filter(x => x.on).length;
  const lab = root.querySelector(".sy-list .ak-label > span"); if (lab) lab.textContent = `Deadlines · ${n} of ${r.items.length} picked`;
  const btn = $("#sy-import");
  const parts = [n ? `${n} deadline${n === 1 ? "" : "s"}` : "", b ? `${b} break${b === 1 ? "" : "s"}` : ""].filter(Boolean);
  const lg = parts.length ? `Import ${parts.join(" + ")}` : r.weights.length ? "Save grading weights" : "Nothing selected";
  const sm = parts.length ? `Import ${n + b}` : r.weights.length ? "Save weights" : "Nothing";
  btn.innerHTML = `${svg("check")}<span class="lg">${lg}</span><span class="sm">${sm}</span>`;
  btn.setAttribute("aria-label", lg);
  btn.disabled = !parts.length && !r.weights.length;
  const t = $("#sy-scanned"); if (t) t.innerHTML = scannedText();
}

async function doImport(course) {
  const r = state.result, btn = $("#sy-import");
  btn.disabled = true; btn.textContent = "Importing…";
  const now = Date.now();
  const picked = r.items.filter(i => i.on && i.title.trim() && i.due);
  for (const it of picked) {
    await store.put("deadlines", "d-" + uid(), { title: it.title.trim(), course: state.course, due: it.due, source: "syllabus", type: it.type, done: false, created: now });
  }
  // breaks → Schedule's semester (skip ones already there)
  const brk = r.breaks.filter(b => b.on);
  if (brk.length) {
    const sem = (await store.get("schedule", "semester")) || { start: null, end: null, breaks: [] };
    const have = new Set((sem.breaks || []).map(b => ymd(b.from)));
    const add = brk.filter(b => !have.has(ymd(b.from))).map(b => ({ id: uid(), label: b.label, from: b.from, to: b.to || b.from }));
    if (add.length) await store.put("schedule", "semester", { ...sem, breaks: [...(sem.breaks || []), ...add] });
  }
  // weights and topics → the course in Schedule (topics become exam units in Milestones)
  const topics = r.topics || [];
  if (course && (r.weights.length || topics.length)) {
    const raw = await store.get("courses", course.id);
    if (raw) await store.put("courses", course.id, { ...raw,
      ...(r.weights.length ? { weights: r.weights.map(w => ({ label: w.label, pct: w.pct })), weightsFrom: { by: "syllabus", at: Date.now() } } : {}),
      ...(topics.length ? { topics: topics.map(t => ({ title: t.title, date: t.date })) } : {}) });
  }
  setStep(4);
  const saved = course && r.weights.length;
  $("#sy-main").innerHTML = `<div class="ak-card sy-done"><span class="ak-dot">${appIcon("deadlines")}</span>
    <b>Imported ${picked.length} deadline${picked.length === 1 ? "" : "s"}${brk.length ? ` and ${brk.length} break${brk.length === 1 ? "" : "s"}` : ""}</b>
    <span class="ap-hint">They're in Deadlines, tagged “Syllabus”, and reminders will pick them up.${saved ? ` Grading weights are saved on ${esc(course.code)}.` : ""}${course && topics.length ? ` ${topics.length} class topic${topics.length === 1 ? "" : "s"} are ready as exam units in Milestones.` : ""}</span>
    <div class="sy-done-acts"><a class="ak-solid" href="#deadlines">Open Deadlines</a>${saved ? `<a class="ak-ghost" href="#grades/${encodeURIComponent(course.id)}">Open Grades</a>` : ""}<button class="ak-ghost" id="sy-another">Scan another</button></div></div>
    ${unitsCard()}`;
  wireUnits(state.text, state.course, r.items.filter(i => i.on && i.type === "exam" && i.due));
  $("#sy-another").onclick = () => { state = { course: "", text: "", fileName: "", pages: 0, semStart: state.semStart, result: null, sel: 0 }; renderStart(); };
  ctx0.toast(`Imported ${picked.length} from the syllabus`);
}

/* ---------- step 4: exact exam units from your AI (units.js) ---------- */
function unitsCard() {
  return `<div class="ak-card sy-units" id="sy-units">
    <b>Get exact exam units</b>
    <span class="ap-hint">The scanner guesses each exam's units from dates. For the real list, let Claude read the whole syllabus. Every exam's review steps in Milestones then follow it, like “Review Tuples”.</span>
    <ol class="sy-units-steps">
      <li><span>Copy the prompt. It has your syllabus in it.</span><button class="ak-ghost" id="sy-u-go">${svg("copy")}Copy and open Claude</button></li>
      <li><span>Paste Claude's answer here. It starts with GOOSEOS UNITS.</span></li>
    </ol>
    <textarea class="field sy-u-paste" id="sy-u-text" placeholder="GOOSEOS UNITS&#10;course: CS 18000&#10;exam: Midterm 1 | 2026-02-24&#10;Lists&#10;Tuples (heavy)"></textarea>
    <span class="ap-err" id="sy-u-err"></span>
    <div class="sy-done-acts"><button class="ak-solid" id="sy-u-save">${svg("check")}Save units</button></div>
  </div>`;
}
function wireUnits(text, course, exams) {
  const err = $("#sy-u-err");
  $("#sy-u-go").onclick = async () => {
    const [{ unitsPrompt }, { copyText }, { claudeUrl }, { openOutside }] = await Promise.all([
      import("./units.js"), import("../milestones/workspace.js"), import("../milestones/prompts.js"), import("../kit.js")]);
    const prompt = unitsPrompt({ course, text, exams });
    const ok = await copyText(prompt);
    openOutside(claudeUrl(prompt));
    ctx0.toast(ok ? "Prompt copied. If it isn't typed in already, paste it into Claude." : "Couldn't copy the prompt.");
    $("#sy-u-text").focus();
  };
  $("#sy-u-save").onclick = async () => {
    const { parseUnits, saveUnits } = await import("./units.js");
    const got = parseUnits($("#sy-u-text").value, course);
    err.textContent = "";
    if (!got.exams.length) { err.textContent = "No exams in that. Paste Claude's whole answer, from GOOSEOS UNITS down."; return; }
    if (!got.course) { err.textContent = "Which class is this? Add a line like “course: CS 18000” at the top."; return; }
    await saveUnits(got);
    const real = e => e.units.filter(u => !/^s*#/.test(u)).length;   // chapter headings aren't units
    const n = got.exams.reduce((k, e) => k + real(e), 0);
    $("#sy-units").innerHTML = `<b>Units saved</b><span class="ap-hint">${n} unit${n === 1 ? "" : "s"} across ${got.exams.length} exam${got.exams.length === 1 ? "" : "s"} for ${esc(got.course)}:
      ${got.exams.map(e => `${esc(e.title)} (${esc(real(e))})`).join(", ")}. Exam plans in Milestones use them now, unless you've already started one or changed its units.</span>
      <div class="sy-done-acts"><a class="ak-ghost" href="#milestones">Open Milestones</a></div>`;
    ctx0.toast("Exam units saved");
  };
}

/* ---------- app ---------- */
let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./syllabus.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("sy");
  el.innerHTML = `${appBar({ id: "syllabus", name: "Syllabus",
    right: `<span class="sy-device">${svg("cloudOff")}Scanned on this device</span>
      <button class="ak-ghost" id="sy-over" hidden>${svg("refreshCw")}<span>Start over</span></button>
      <button class="ak-solid" id="sy-import" hidden>Import</button>` })}
    <div class="ap-scroll"><div class="ap-body" id="sy-main"></div></div>`;
  el.querySelector(".ak-title").insertAdjacentHTML("afterend", `<span class="sy-vsep"></span><ol class="sy-steps" aria-label="Steps">
    ${["Add", "Review", "Import"].map((s, i) => `<li class="sy-step"><i>${i + 1}</i><span>${s}</span></li>`).join(`<li class="sy-dash" aria-hidden="true"></li>`)}</ol>`);
  $("#sy-over").onclick = () => renderStart();
  // edits in the review list
  $("#sy-main").addEventListener("input", e => {
    const row = e.target.closest(".sy-item"), r = state.result; if (!row || !r) return;
    const it = r.items[+row.dataset.i], f = e.target.dataset.f;
    if (f === "title") it.title = e.target.value;
    if (f === "type") it.type = e.target.value;
    if ((f === "date" || f === "time") && e.target.value) {
      const d = row.querySelector('[data-f="date"]').value, t = row.querySelector('[data-f="time"]').value || hm(it.due);
      if (d) { it.due = new Date(`${d}T${t}`).getTime(); if (f === "time") it.timeKnown = true; }
    }
  });
  $("#sy-main").addEventListener("change", e => {
    const r = state.result; if (!r) return;
    if (e.target.dataset.f === "on") { const row = e.target.closest(".sy-item"); r.items[+row.dataset.i].on = e.target.checked; row.classList.toggle("off", !e.target.checked); updateCount(); }
    if (e.target.dataset.break != null) { r.breaks[+e.target.dataset.break].on = e.target.checked; updateCount(); }
  });
  $("#sy-main").addEventListener("focusin", e => { const row = e.target.closest(".sy-item"); if (row) pick(+row.dataset.i); });
  $("#sy-main").addEventListener("click", e => {
    const row = e.target.closest(".sy-item"); if (row) { pick(+row.dataset.i); return; }
    const ln = e.target.closest("[data-line]"); if (!ln) return;
    const i = +ln.dataset.line; pick(i);
    const it = root.querySelector(`.sy-item[data-i="${i}"]`); if (it) { it.scrollIntoView({ block: "nearest", behavior: "smooth" }); it.querySelector(".sy-title").focus({ preventScroll: true }); }
  });
  // Enter in a title jumps to the next title
  $("#sy-main").addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.target.dataset.f !== "title") return;
    e.preventDefault();
    const next = e.target.closest(".sy-item").nextElementSibling;
    if (next && next.classList.contains("sy-item")) next.querySelector('[data-f="title"]').focus();
  });
  await renderStart();
}

/** #syllabus/<file id>: a PDF sent from Transfer (or attached anywhere) gets read straight in. */
async function show(arg) {
  if (arg) {
    const id = decodeURIComponent(arg);
    history.replaceState(null, "", `${location.pathname}${location.search}#syllabus`);
    state = { course: "", text: "", fileName: "", pages: 0, semStart: state.semStart, result: null, sel: 0 };
    await renderStart();
    const files = await import("../../files.js");
    try {
      const meta = await files.get(id); if (!meta) return;
      const b = await files.blob(id);
      await readFile(new File([b], meta.name, { type: meta.type || b.type }));
    } catch (e) { const err = $("#sy-err"); if (err) err.textContent = files.errorText(e); }
    return;
  }
  if (!state.result && root && !$("#sy-text")) renderStart();
}

export default { id: APP, name: "Syllabus", icon: "scanText", tint: "violet", mount, show };
