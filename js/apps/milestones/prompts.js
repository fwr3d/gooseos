// Prompts for Claude: a library of ready-made prompts for whatever a milestone needs, each
// one written so the answer can go straight into the workspace as a doc GooseOS can use:
//   guide      shows as a study guide (preview on the step, Notes panel on the Whiteboard and PDFs)
//   questions  numbered questions + "## Answers", so Practice can quiz you and track Shaky marks
//   note       anything else worth keeping next to the work (plans, feedback, drafts)
// Every prompt carries what GooseOS already knows (class, what it is, when it's due, the step,
// the exam's topics, the questions you marked shaky, the files you attached), so the answer
// fits this exact assignment instead of being generic.
//
//   openPrompts(root, { m, step, docs, att, toast, save(doc) → id, onSaved(id) })
import { svg } from "../../icons.js";
import * as store from "../../store.js";
import { parseQuestions, copyText } from "./workspace.js";
import { openOutside } from "../kit.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const list = xs => xs.map(x => `- ${x}`).join("\n");
const andList = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
export const OUT = { guide: "Study guide", questions: "Practice questions", note: "Note" };
const OUT_TIP = { guide: "Saves as a study guide", questions: "Saves as practice questions you can quiz yourself on", note: "Saves as a note" };

/* ---------- what GooseOS knows ---------- */
const MATH = /\b(calc|algebra|derivative|integral|limit|function|equation|matri|vector|probab|statistic|trig|polynomial|logarithm|exponent|domain|range|piecewise|graph)/i;
const CODE = /\b(code|coding|program|python|java|javascript|c\+\+|sql|pandas|recursion|algorithm|data structure|linked list|debug|repo|api|function call)/i;
/** Everything a prompt might mention, from a milestone, the selected step, and its docs and files. */
export function promptContext(m, step, docs = [], att = []) {
  const days = Math.max(0, Math.ceil((m.due - Date.now()) / 864e5));
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  const course = String(m.course || "").trim();
  const what = `${m.title}${course ? ` (${course})` : ""}`;
  const clean = t => String(t || "").replace(/^(study|review)\s*(\(\d+ of \d+\))?\s*:\s*/i, "").trim();
  const topical = s => !["review", "night", "again"].includes(s.kind) && (!!s.topic || !/^(study|final review|full review|review \d+ shaky)/i.test(s.title || ""));
  const topics = [...new Set(m.steps.filter(topical).map(s => clean(s.topic || s.title)).filter(Boolean))];
  const topic = step ? clean(step.topic || step.title) || m.title : m.title;
  // questions marked shaky in practice, as their text
  const shaky = [];
  for (const d of docs.filter(d => d.kind === "questions" && d.marks)) {
    for (const q of parseQuestions(d.body)) if (d.marks[q.key] === "shaky") shaky.push(q.q.replace(/\s+/g, " ").slice(0, 300));
  }
  const mine = x => !step || x.owner === `milestones:${m.id}` || x.owner === `milestones:${m.id}:${step.id}`;
  const files = att.filter(mine).map(f => f.name).slice(0, 10);
  const open = [...m.steps].filter(s => !s.done).sort((a, b) => a.date - b.date)
    .map(s => `${new Date(s.date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${s.title}${s.estMin ? ` (${s.estMin} min)` : ""}`);
  const hay = [course, m.title, ...topics].join(" ");
  const math = /^(MA|MATH|STAT|STATS?)\s*\d/i.test(course) || MATH.test(hay);
  const code = /^(CS|CSCI|CIS|CNIT|ECE|INFO|DS)\s*\d/i.test(course) || m.template === "project" || CODE.test(hay);
  return { m, step, kind: m.template || "custom", course, what, when, topic, topics, shaky: shaky.slice(0, 15), files, open, math, code, exam: m.template === "exam" };
}

/* ---------- options ----------
   A prompt lists the options it takes in `opts`, with its defaults: { count: 10, level: "mixed", ... }.
   The sheet shows them as buttons and remembers your last pick per prompt on this device. */
export const OPTS = {
  count: { label: "How many", values: [3, 5, 8, 10, 15, 20, 30] },
  level: { label: "Difficulty", values: [["easy", "Easier"], ["mixed", "Easy to hard"], ["hard", "Harder"]] },
  qtype: { label: "Type", values: [["mixed", "Mixed"], ["mc", "Multiple choice"], ["short", "Short answer"], ["problems", "Problems"]] },
  length: { label: "Length", values: [["short", "Short"], ["normal", "Normal"], ["long", "Detailed"]] },
  units: { label: "Units" },
};
const LEVEL = { easy: "Keep it on the easier side: the basics, checked well.", mixed: "Go from easy to hard.", hard: "Make it hard, like the toughest questions that show up on the exam." };
const QTYPE = { mixed: "", mc: "Make every question multiple choice with 4 options (A to D), and give the letter in the answer.", short: "Make every question short answer: one or two lines to answer.", problems: "Make every question a problem to work out, and show the full working in the answer." };
const LENGTH = { short: "Keep it short: only what matters most.", normal: "", long: "Go deep: cover the details and the edge cases too." };
const OPTS_KEY = "prompt-opts";
const savedAll = () => { try { return JSON.parse(localStorage.getItem(OPTS_KEY) || "{}"); } catch (e) { return {}; } };
/** The options for prompt p: its defaults, then what you picked last time. Units start as every topic. */
export function optionsFor(p, c) {
  const def = p.opts || {}, last = savedAll()[p.id] || {}, o = {};
  for (const k of Object.keys(def)) if (k !== "units") o[k] = OPTS[k].values.some(v => (Array.isArray(v) ? v[0] : v) === last[k]) ? last[k] : def[k];
  if (def.units && c.topics.length > 1 && !c.step) o.units = [...c.topics];
  return o;
}
export function rememberOptions(p, o) {
  try { const all = savedAll(); const { units, ...rest } = o; all[p.id] = rest; localStorage.setItem(OPTS_KEY, JSON.stringify(all)); } catch (e) { /* only a convenience */ }
}
/** The option buttons for prompt p (empty when it has none). */
export function optionsHtml(p, o, c) {
  const rows = [];
  for (const k of Object.keys(p.opts || {})) {
    if (k === "units") {
      if (!o.units) continue;
      rows.push(`<div class="po-row"><span class="po-lab">${OPTS.units.label}</span><div class="ak-tabs po-tabs">${c.topics.map(t => `<button data-unit="${esc(t)}" aria-pressed="${o.units.includes(t)}">${esc(t)}</button>`).join("")}</div></div>`);
      continue;
    }
    const vals = OPTS[k].values.map(v => Array.isArray(v) ? v : [v, String(v)]);
    rows.push(`<div class="po-row"><span class="po-lab">${OPTS[k].label}</span><div class="ak-tabs po-tabs">${vals.map(([v, l]) => `<button data-opt="${k}" data-v="${v}" aria-pressed="${o[k] === v}">${esc(l)}</button>`).join("")}</div></div>`);
  }
  return rows.length ? `<div class="po-opts">${rows.join("")}</div>` : "";
}
/** Apply a click on an option button to o. Returns true when something changed. */
export function pickOption(o, btn) {
  if (btn.dataset.unit != null) {
    const t = btn.dataset.unit, on = o.units.includes(t);
    if (on && o.units.length === 1) return false;      // keep at least one unit
    o.units = on ? o.units.filter(x => x !== t) : [...o.units, t];
    return true;
  }
  const k = btn.dataset.opt, raw = btn.dataset.v, v = typeof OPTS[k].values[0] === "number" ? +raw : raw;
  if (o[k] === v) return false;
  o[k] = v; return true;
}

/* ---------- the prompts ----------
   Each: { id, label, out, desc, mat (uses your class materials), opts (options and their defaults),
           needs(c) → reason it can't run yet, body(c, o) → lines } */
const scope = (c, o = {}) => o.units && o.units.length ? o.units.join("; ") : c.step ? c.topic : c.exam && c.topics.length ? c.topics.join("; ") : c.topic;
const extra = (...xs) => xs.filter(Boolean).join(" ");
export const GROUPS = [
  { id: "exam", label: "Test or quiz", prompts: [
    { id: "guide", label: "Study guide", out: "guide", mat: true, desc: "Key ideas in order, every definition and formula, one worked example each", opts: { length: "normal", units: true },
      body: (c, o) => [`Make me a study guide on ${scope(c, o)}.`, extra("Go through the key ideas in the order I should learn them. For each one: the definition or formula, what it means in plain words, one short worked example, and the mistake students usually make with it.", LENGTH[o.length])] },
    { id: "practice", label: "Practice questions", out: "questions", desc: "Exam-style questions with answers", opts: { count: 10, level: "mixed", qtype: "mixed", units: true },
      body: (c, o) => [`Write ${o.count} practice questions on ${scope(c, o)}, in the style that shows up on a college exam.`, extra(LEVEL[o.level], QTYPE[o.qtype] || "Mix quick checks of the basics with multi-step problems like the ones worth the most points.")] },
    { id: "mock", label: "Mock exam", out: "questions", desc: "A full practice exam over every topic, with point values", opts: { count: 15, level: "hard", qtype: "mixed", units: true },
      body: (c, o) => [`Write a full mock exam for ${c.what} covering ${scope(c, o)}.`, extra(`${o.count} questions, weighted toward what usually carries the most points, with the point value in brackets after each question.`, LEVEL[o.level], QTYPE[o.qtype])] },
    { id: "shaky", label: "Fix what I got wrong", out: "guide", desc: "Re-teaches every question you marked Shaky, then checks you again",
      needs: c => c.shaky.length ? "" : "Mark some practice questions Shaky first.",
      body: c => ["I got these practice questions wrong or wasn't sure about them:", list(c.shaky), "For each one: explain the idea behind it from scratch, solve it step by step saying why each step is taken, and name the mistake I probably made. Then give me one new question like it, with its answer right after, so I can check myself."] },
    { id: "cheat", label: "One-page review sheet", out: "guide", mat: true, desc: "Every formula, rule and definition on one dense page", opts: { units: true },
      body: (c, o) => [`Make a dense one-page review sheet for ${scope(c, o)}: every formula, definition and rule, grouped by topic, plus a short "which method do I use when" section.`, "One line per item, no long explanations. It should be what I read in the last 15 minutes before the exam."] },
    { id: "worked", label: "Worked examples", out: "guide", desc: "Problems solved step by step, from textbook to tricky", opts: { count: 4, level: "mixed", units: true },
      body: (c, o) => [`Show me ${o.count} worked examples on ${scope(c, o)}.`, extra(LEVEL[o.level], "Show every step and say why it's taken. After each, one line on how to recognize this type of problem.")] },
    { id: "flash", label: "Flashcards", out: "questions", desc: "Quick recall cards you can flip through in Practice", opts: { count: 20, units: true },
      body: (c, o) => [`Make ${o.count} flashcards for ${scope(c, o)}.`, "Each question is one thing to recall: a term, a formula, a rule or when to use something. Each answer is one or two lines."] },
  ] },
  { id: "paper", label: "Paper or essay", prompts: [
    { id: "thesis", label: "Thesis ideas", out: "note", mat: true, desc: "Arguable thesis statements and how you'd back each one", opts: { count: 5 },
      body: (c, o) => [`Give me ${o.count} possible thesis statements for ${c.what}. Each should be specific and arguable, not a fact.`, "For each: one line on the evidence that would support it and the strongest objection to it. Then say which one you'd pick and why.", "The assignment prompt: [paste it here, or attach it]"] },
    { id: "outline", label: "Outline", out: "guide", mat: true, desc: "Thesis, sections, the evidence each one needs", opts: { length: "normal" },
      body: (c, o) => [`Build a detailed outline for ${c.what}.`, extra("Start with a working thesis. Then each section: its main claim, the kind of evidence it needs, how it ties back to the thesis, and the strongest objection it should answer. End with what the conclusion should do.", LENGTH[o.length]), "My topic or thesis so far: [write it here]"] },
    { id: "rubric", label: "Grade my draft", out: "note", mat: true, desc: "Checks your draft against the rubric, biggest fixes first",
      body: c => [`Grade my draft of ${c.what} against the rubric, point by point.`, "Quote the parts that are weakest and say exactly what to change. List the fixes in order of how many points they're likely worth. Don't rewrite the paper for me.", "Rubric: [paste or attach]", "My draft: [paste or attach]"] },
    { id: "cite", label: "Fix my citations", out: "note", desc: "Puts your works cited in the right format",
      body: () => ["Fix these citations so they follow [MLA / APA / Chicago] exactly, and point out any that are missing information.", "[paste your works cited]"] },
  ] },
  { id: "project", label: "Project or assignment", prompts: [
    { id: "spec", label: "Spec to checklist", out: "guide", mat: true, desc: "Every requirement, including the easy-to-miss ones",
      body: c => [`Turn the assignment spec for ${c.what} into a checklist of every requirement, including the easy-to-miss ones: file names, formats, edge cases, style rules and what's graded.`, "Then list anything that's unclear that I should ask the professor or TA about.", "The spec: [paste or attach]"] },
    { id: "tasks", label: "Break it into tasks", out: "guide", mat: true, desc: "30–60 minute tasks in order, as a checklist",
      body: c => [`Break ${c.step ? `this part of ${c.what}: ${c.topic}` : c.what} into small tasks I can each finish in 30 to 60 minutes, in order, as a checklist.`, "Flag the task most likely to take longer than it looks."] },
    { id: "concept", label: "Teach me the concept", out: "guide", desc: "What you need to know for this step, with a small example", opts: { length: "normal" },
      body: (c, o) => [`Teach me what I need to know for ${c.topic}${c.step ? ` (part of ${c.what})` : ""}: what it is, a minimal example${c.code ? " in code" : ""}, and how it applies here.`, extra(LENGTH[o.length], "Don't solve the assignment for me.")] },
    { id: "tests", label: "Test cases", out: "note", desc: "Normal, edge and error cases with expected results", opts: { count: 10 },
      body: (c, o) => [`List the ${o.count} test cases I most need to check for ${c.what}: normal cases, edge cases and error cases.`, "For each: the input and the expected result. Start with the ones graders usually test."] },
    { id: "debug", label: "Help me debug", out: "note", desc: "What's causing the error and how to find it yourself",
      body: c => [`I'm stuck on ${c.topic}. Explain what's causing this, how to fix it, and how I could have found it myself.`, "My code: [paste the relevant part]", "The full error or what goes wrong: [paste it]"] },
    { id: "review", label: "Review my work", out: "note", desc: "Bugs, missing requirements, what a grader would mark down",
      body: c => [`Review my work on ${c.topic}. Point out bugs, missing requirements and anything a grader would take points off for.`, "Tell me what to change instead of rewriting it.", "My work: [paste or attach]"] },
  ] },
  { id: "presentation", label: "Presentation", prompts: [
    { id: "slides", label: "Slide outline", out: "guide", mat: true, desc: "Slide by slide: title, bullets, what to say", opts: { count: 10 },
      body: (c, o) => [`Plan a presentation for ${c.what} with about ${o.count} slides.`, "Give me a slide-by-slide outline: a title and 2 or 3 bullets per slide, plus one or two sentences of what to say out loud. Keep the text on slides short."] },
    { id: "qa", label: "Questions they'll ask", out: "questions", desc: "Likely audience questions with answers, to practice out loud", opts: { count: 10, level: "mixed" },
      body: (c, o) => [`Write the ${o.count} questions my audience or professor is most likely to ask after ${c.what}.`, extra(LEVEL[o.level], "Answer each the way I should say it out loud: short and confident.")] },
  ] },
  { id: "application", label: "Job or internship", prompts: [
    { id: "resume", label: "Tailor my resume", out: "note", desc: "Bullets rewritten for this posting, nothing invented",
      body: c => [`Rewrite my resume bullet points to fit ${c.m.title}, using the posting's keywords where they're true for me. Don't invent experience.`, "The job posting: [paste it]", "My resume: [paste or attach]"] },
    { id: "interview", label: "Interview practice", out: "questions", desc: "Behavioral and technical questions with strong answers", opts: { count: 12, level: "mixed" },
      body: (c, o) => [`Write ${o.count} interview questions I'm likely to get for ${c.m.title}: behavioral, technical and about the company.`, extra(LEVEL[o.level], "For each answer, give a strong example answer I can adapt, using the STAR format for the behavioral ones.")] },
    { id: "oa", label: "Assessment practice", out: "questions", desc: "Problems like the online assessment, with solutions", opts: { count: 8, level: "mixed" },
      body: (c, o) => [`Write ${o.count} practice problems like the online assessment for ${c.m.title} usually has.`, extra(LEVEL[o.level], "Answers should explain the approach and its time complexity, not just the result.")] },
    { id: "cover", label: "Cover letter draft", out: "note", desc: "A short draft in your voice to edit",
      body: c => [`Draft a short cover letter for ${c.m.title}: 3 paragraphs, specific about why this company and what I bring. Use only what's in my resume.`, "The job posting: [paste it]", "My resume: [paste or attach]"] },
  ] },
  { id: "any", label: "For anything", prompts: [
    { id: "explain", label: "Explain it simply", out: "guide", desc: "Intuition first, then the real version, then a check", opts: { length: "normal" },
      body: (c, o) => [`Explain ${c.topic} like a good tutor would to someone who's lost: the intuition first, then the formal version, then a small example.`, extra(LENGTH[o.length], "End with 3 questions I should be able to answer if I really get it, with answers.")] },
    { id: "clean", label: "Clean up my notes", out: "guide", desc: "Messy notes into a clean doc, with gaps filled",
      body: c => [`Turn my notes for ${c.what} into a clean, organized doc: fix mistakes, fill gaps, add headings. Mark anything you added that wasn't in my notes with (added).`, "My notes: [paste them]"] },
  ] },
];
const GUESS = [["exam", /\b(exam|midterm|final|quiz|test)\b/i], ["paper", /\b(paper|essay|report|writing|reflection)\b/i], ["presentation", /\b(presentation|slides|pitch|speech)\b/i],
  ["application", /\b(intern|internship|job|application|interview|resume)\b/i], ["project", /\b(project|lab|assignment|homework|hw|program)\b/i]];
/** The group that fits this milestone best. */
export function homeGroup(c) {
  if (GROUPS.some(g => g.id === c.kind)) return c.kind;
  const hit = GUESS.find(([, re]) => re.test(c.m.title)); return hit ? hit[0] : "any";
}

/* ---------- putting a prompt together ---------- */
// docs draw LaTeX, tables, callouts, steps and plot graphs (js/md.js), so ask for them
const LATEX = "Write any math in LaTeX: $x^2$ inline, $$ ... $$ on its own line.";
const RICH = LATEX + ' Use tables where they help, and "> [!tip]" or "> [!warning]" lines for callouts. For a worked example, use a ```steps block with one numbered step per line. To show a function, use a ```plot block with lines like "y = a*x^2", "a = 1 from -3 to 3" (a slider) and "tangent at 1".';
const FORMAT = {
  guide: "Format it in markdown: # headings, - bullets, **bold** for key terms. " + RICH,
  note: "Format it in markdown: # headings, - bullets, **bold** for anything important. " + LATEX,
  questions: 'Number every question (1. 2. 3.). After the last question, put a heading "## Answers" and answer each one with the same number, with a one-line reason. ' + LATEX,
};
/** The full text of prompt p for context c. With file, Claude is asked for a file by that name (the Prompts app files it when it comes back).
    opts: the picked options (see optionsFor); left out, the prompt's defaults. */
export function buildPrompt(p, c, { file = "", opts = null } = {}) {
  const o = opts || optionsFor(p, c);
  const intro = c.exam ? `I'm a college student studying for ${c.what}, which is ${c.when}.` : `I'm a college student working on ${c.what}, due ${c.when}.`;
  const lines = [intro];
  if (c.step && p.id !== "shaky") lines.push(`Right now I'm on this step: ${c.step.title}.`);
  if (c.exam && c.topics.length && p.id !== "shaky" && !c.step && !o.units) lines.push(`Topics on the exam: ${c.topics.join("; ")}.`);
  if (c.step && c.step.rating === "shaky") lines.push(`I rated ${c.topic} as shaky, so don't skip the basics.`);
  if (p.mat && c.files.length) lines.push(`I'm attaching my class materials (${andList(c.files)}). Base your answer on them and match how my class does things.`);
  else if (p.mat) lines.push("If I attach slides, notes or the assignment, base your answer on them and match how my class does things.");
  lines.push("", ...p.body(c, o), "", FORMAT[p.out]);
  if (c.code) lines.push("Put code in ``` blocks.");
  lines.push(file
    ? `Give it to me as a downloadable markdown file named ${file}. Put only the document itself in the file, no intro or sign-off.`
    : "Reply with only the document itself, no intro or sign-off, so I can save it straight into my notes.");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}
/** The default prompt for a doc kind (the doc editor's "Copy a prompt" link). */
export function defaultPrompt(c, kind) {
  const home = homeGroup(c), g = GROUPS.find(x => x.id === home) || GROUPS[0];
  const p = g.prompts.find(x => x.out === kind && !(x.needs && x.needs(c))) || GROUPS.flatMap(x => x.prompts).find(x => x.out === kind && !(x.needs && x.needs(c)));
  return buildPrompt(p, c);
}
const titleFor = (p, c) => `${p.label}: ${c.step ? c.topic : c.m.title}`.slice(0, 80);
// claude.ai can open a new chat with the prompt already typed in; very long prompts are just copied
export const claudeUrl = text => text.length > 6000 ? "https://claude.ai/new" : `https://claude.ai/new?q=${encodeURIComponent(text)}`;

/* ---------- the sheet ----------
   Pick a prompt, "Make it in Claude" opens a chat with it typed in and asks for a file
   (gooseos-….md). Drop that file on the sheet and it's saved here. The Prompts app sees the
   same run (app "prompts", "r-…") while it waits, so it can be dropped there too. */
const fileFor = (p, c) => `gooseos-${slugOf(c.step ? c.topic : c.m.title) || "plan"}-${slugOf(p.label) || "doc"}.md`;
const slugOf = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28).replace(/-$/, "");
const runKey = () => "r-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const baseName = n => String(n || "").toLowerCase().replace(/\s*\(\d+\)(?=\.[a-z0-9]+$)/, "").trim();
export function openPrompts(root, { m, step, docs, att, toast, save, onSaved }) {
  const c = promptContext(m, step, docs, att), home = homeGroup(c);
  const groups = [...GROUPS.filter(g => g.id === home), ...GROUPS.filter(g => g.id === "any" && home !== "any"), ...GROUPS.filter(g => g.id !== home && g.id !== "any")];
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<div class="ap-sheet ms-sheet pr-sheet" role="dialog" aria-modal="true" aria-label="Prompts for Claude"></div>`;
  root.appendChild(back);
  const sheet = back.querySelector(".pr-sheet");
  const onKey = e => { if (e.key === "Escape") close(); };
  const close = () => { back.remove(); removeEventListener("keydown", onKey); };
  back.addEventListener("click", e => { if (e.target === back) close(); });
  addEventListener("keydown", onKey);
  let cur = null, run = null;

  const tileOf = out => `<span class="pr-file${out === "questions" ? " q" : ""}">MD</span>`;
  const row = p => {
    const why = p.needs ? p.needs(c) : "";
    return `<button class="pr-row" data-p="${p.id}" ${why ? "disabled" : ""}>${tileOf(p.out)}
      <span class="grow"><b>${esc(p.label)}</b><span>${esc(why || p.desc)}</span></span><span class="pr-out">${esc(OUT[p.out])}</span></button>`;
  };
  const knows = [c.course, `due ${c.when}`, c.exam && c.topics.length && !c.step ? `${c.topics.length} topics` : "", c.shaky.length ? `${c.shaky.length} Shaky` : "", c.files.length ? `${c.files.length} file${c.files.length === 1 ? "" : "s"}` : ""].filter(Boolean);
  function drawList() {
    cur = null;
    sheet.innerHTML = `<div class="pr-h"><h2>Prompts for Claude</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
      <div class="pr-knows"><span>Fills in</span><b>${esc(c.step ? c.topic : c.m.title)}</b>${knows.map(k => `<i>${esc(k)}</i>`).join("")}</div>
      ${groups.map((g, i) => i === 0 || g.id === "any"
        ? `<section class="pr-g"><h5>${esc(g.label)}</h5><div class="pr-list">${g.prompts.map(row).join("")}</div></section>`
        : `<details class="pr-g"><summary>${esc(g.label)}<span>${g.prompts.length}</span></summary><div class="pr-list">${g.prompts.map(row).join("")}</div></details>`).join("")}
      <a class="pr-all" href="#prompts">${svg("sparkles")}All prompts and your own in the Prompts app</a>`;
  }
  let o = {};
  function drawOne(p) {
    cur = p; run = null; o = optionsFor(p, c);
    const file = fileFor(p, c), text = buildPrompt(p, c, { file, opts: o }), blanks = (text.match(/\[[^\]]+\]/g) || []).length;
    sheet.innerHTML = `<div class="pr-h"><button class="icon-btn" data-back aria-label="All prompts">${svg("chevronLeft")}</button><h2>${esc(p.label)}</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
      <span class="pr-hint">For ${esc(c.step ? `${c.topic} · ${c.m.title}` : c.m.title)}${blanks ? `. Fill in the part${blanks === 1 ? "" : "s"} in [brackets] in Claude` : ""}${p.mat && c.files.length ? `, and attach ${esc(andList(c.files))}` : ""}.</span>
      ${optionsHtml(p, o, c)}
      <textarea class="field pr-text" aria-label="Prompt" spellcheck="false">${esc(text)}</textarea>
      <div class="pr-acts"><button class="pill-btn secondary" data-copy>${svg("copy")}Copy</button><button class="pill-btn" data-go>${svg("sparkles")}Make it in Claude</button></div>
      <button class="pr-drop" data-pick><span class="pr-file${p.out === "questions" ? " q" : ""}">MD</span><span class="grow"><b>Drop ${esc(file)} here</b><span>Claude makes it, you drop it here, it's saved as ${esc(p.out === "questions" ? "practice questions" : `a ${OUT[p.out].toLowerCase()}`)}</span></span>${svg("fileUp")}</button>
      <details class="pr-paste"><summary>Claude answered in the chat instead?</summary>
        <textarea class="field pr-ans" placeholder="Paste the answer here" aria-label="Claude's answer"></textarea>
        <div class="pr-acts"><span class="ap-err" data-err></span><button class="pill-btn" data-save>Save ${esc(OUT[p.out].toLowerCase())}</button></div></details>`;
  }
  async function keep(body, name = "") {
    let p = cur, out = p.out;
    if (!body.trim()) { toast && toast("That's empty."); return; }
    if (out === "questions" && !parseQuestions(body).length) out = "note";
    const id = await save({ kind: out, title: titleFor(p, c), body: body.trim() });
    const file = fileFor(p, c);
    try {
      const rows = await store.list("prompts");
      const r = run || rows.map(x => ({ id: x.id, ...x.data })).find(x => x.status === "waiting" && baseName(x.file) === baseName(name || file));
      if (r) { const { id: rid, ...rest } = r; await store.put("prompts", rid, { ...rest, status: "back", back: Date.now(), out, docId: id }); }
    } catch (e) { /* the doc is saved; the run list is extra */ }
    close();
    if (toast) toast(out !== p.out ? "Saved as a note (no numbered questions found)" : `${OUT[out]} saved`);
    if (onSaved) onSaved(id);
  }
  const takeFile = async f => {
    if (!f) return;
    if (!/\.(md|markdown|txt)$/i.test(f.name) && !/^text\//.test(f.type || "")) { toast && toast("That isn't a text file. Add it with File on the workspace instead."); return; }
    await keep(await f.text(), f.name);
  };
  sheet.addEventListener("click", async e => {
    if (e.target.closest("[data-x]")) { close(); return; }
    if (e.target.closest("[data-back]")) { drawList(); return; }
    const b = e.target.closest("[data-p]");
    if (b) { drawOne(GROUPS.flatMap(g => g.prompts).find(p => p.id === b.dataset.p)); return; }
    const ta = sheet.querySelector(".pr-text");
    const ob = e.target.closest("[data-opt], [data-unit]");
    if (ob && cur) {
      if (!pickOption(o, ob)) return;
      rememberOptions(cur, o);
      for (const x of ob.parentElement.children) x.setAttribute("aria-pressed", String(x.dataset.unit != null ? o.units.includes(x.dataset.unit) : o[x.dataset.opt] === (typeof o[x.dataset.opt] === "number" ? +x.dataset.v : x.dataset.v)));
      ta.value = buildPrompt(cur, c, { file: fileFor(cur, c), opts: o });
      return;
    }
    if (e.target.closest("[data-copy]")) { const ok = await copyText(ta.value); if (toast) toast(ok ? "Prompt copied" : "Couldn't copy. Select the text instead."); return; }
    if (e.target.closest("[data-go]")) {
      await copyText(ta.value);
      openOutside(claudeUrl(ta.value));
      const file = fileFor(cur, c);
      run = { id: runKey(), label: cur.label, mid: c.m.id, ...(c.step ? { sid: c.step.id } : {}), out: cur.out, file, status: "waiting", created: Date.now() };
      try { const { id, ...data } = run; await store.put("prompts", id, data); } catch (err) { /* still works without the run */ }
      if (toast) toast(ta.value.length > 6000 ? "Prompt copied. Paste it into the new chat." : "Opened in Claude. Drop the file here when it's made.");
      return;
    }
    if (e.target.closest("[data-pick]")) {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".md,.markdown,.txt,text/*";
      inp.onchange = () => takeFile(inp.files[0]); inp.click(); return;
    }
    if (e.target.closest("[data-save]")) {
      const body = sheet.querySelector(".pr-ans").value;
      if (!body.trim()) { sheet.querySelector("[data-err]").textContent = "Paste Claude's answer first."; return; }
      await keep(body);
    }
  });
  sheet.addEventListener("dragover", e => { if (cur && [...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); sheet.classList.add("dragging"); } });
  sheet.addEventListener("dragleave", e => { if (!sheet.contains(e.relatedTarget)) sheet.classList.remove("dragging"); });
  sheet.addEventListener("drop", e => { if (!cur) return; e.preventDefault(); e.stopPropagation(); sheet.classList.remove("dragging"); takeFile(e.dataTransfer.files[0]); });
  drawList();
}
