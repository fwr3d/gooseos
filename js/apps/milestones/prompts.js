// Prompts for Claude: a library of ready-made prompts for whatever a milestone needs, each
// one written so the answer can go straight into the workspace as a doc GooseOS can use:
//   guide      shows as a study guide (preview on the step, Notes panel on the Whiteboard and PDFs)
//   questions  numbered questions + "## Answers", so Practice can quiz you and track Shaky marks
//   note       anything else worth keeping next to the work (plans, feedback, drafts)
// Every prompt carries what GooseOS already knows (class, what it is, when it's due, the step,
// the exam's topics, the questions you marked shaky, the files you attached, the class syllabus
// from the Prompts app's Syllabi tab), so the answer
// fits this exact assignment instead of being generic.
//
//   openPrompts(root, { m, step, docs, att, toast, save(doc) → id, onSaved(id) })
import { svg } from "../../icons.js";
import * as store from "../../store.js";
import { parseQuestions, copyText } from "./workspace.js";
import { openOutside } from "../kit.js";
import { syllabusOf, syllabusBlock } from "../prompts/syllabi.js";
import { unitNames } from "./plan.js";
import { canRun, wireRun } from "../../claude-run.js";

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
  const topical = s => !s.units && !["review", "night", "again"].includes(s.kind) && (!!s.topic || !/^(study|final review|full review|review \d+ shaky)/i.test(s.title || ""));
  // a simple plan's review sessions list their units (plan.js); a plan made from units remembers them too
  const fromUnits = [...m.steps.flatMap(s => unitNames(s.units)), ...unitNames(m.units || m.autoUnits)];
  const topics = [...new Set([...fromUnits, ...m.steps.filter(topical).map(s => clean(s.topic || s.title))].filter(Boolean))];
  const own = step ? unitNames(step.units) : [];
  // a step that isn't about one unit (a review session, the final review, "Study (1 of 3)") can focus on any of its units
  const broad = !!step && m.template === "exam" && !step.topic && own.length !== 1 && ["study", "review"].includes(step.kind);
  const topic = !step ? m.title : own.length === 1 ? own[0] : own.length ? own.join(", ") : broad ? m.title : clean(step.topic || step.title) || m.title;
  // the units you can pick from to focus the prompt on
  const pool = !step ? topics : own.length > 1 ? own : broad ? topics : [];
  // questions marked Shaky or No idea in practice, as their text (No idea ones say so)
  const shaky = [];
  for (const d of docs.filter(d => d.kind === "questions" && d.marks)) {
    for (const q of parseQuestions(d.body)) {
      const mk = d.marks[q.key];
      if (mk === "shaky" || mk === "noidea") shaky.push((mk === "noidea" ? "(no idea at all) " : "") + q.q.replace(/\s+/g, " ").slice(0, 300));
    }
  }
  const mine = x => !step || x.owner === `milestones:${m.id}` || x.owner === `milestones:${m.id}:${step.id}`;
  const files = att.filter(mine).map(f => f.name).slice(0, 10);
  const open = [...m.steps].filter(s => !s.done).sort((a, b) => a.date - b.date)
    .map(s => `${new Date(s.date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${s.title}${s.estMin ? ` (${s.estMin} min)` : ""}`);
  const hay = [course, m.title, ...topics, ...files].join(" ");
  const math = /^(MA|MATH|STAT|STATS?)\s*\d/i.test(course) || MATH.test(hay);
  const code = /^(CS|CSCI|CIS|CNIT|ECE|INFO|DS)\s*\d/i.test(course) || m.template === "project" || CODE.test(hay);
  // how you rated the topics you've studied: Got it and Shaky
  // (a big exam marks its lessons one by one: m.marks, see lessons.js)
  const marked = r => Object.entries(m.marks || {}).filter(([, v]) => v === r).map(([k]) => topics.find(t => t.toLowerCase() === k) || k);
  const rated = r => [...new Set([...m.steps.filter(s => s.rating === r && s.topic).map(s => clean(s.topic)), ...marked(r)])];
  // questions you already have, so new ones don't repeat them
  const have = docs.filter(d => d.kind === "questions").flatMap(d => parseQuestions(d.body).map(q => q.q.replace(/\s+/g, " ").slice(0, 120))).slice(0, 25);
  const mins = m.steps.filter(s => !s.done).reduce((n, s) => n + (s.estMin || 0), 0);
  return { m, step, kind: m.template || "custom", course, what, when, topic, topics, pool, shaky: shaky.slice(0, 15), files, open, math, code,
    exam: m.template === "exam", solid: rated("good"), weak: rated("shaky"), have, mins, lang: langOf(hay), syllabus: syllabusOf(course) };
}
/** The programming language a class uses, when its name, topics or files say so. */
function langOf(hay) {
  const L = [["Python", /\bpython|\.py\b|pandas|numpy/i], ["Java", /\bjava\b(?!script)|\.java\b/i], ["C++", /c\+\+|\.cpp\b/i], ["C#", /c#/i],
    ["JavaScript", /javascript|\.js\b|\bnode\b|react/i], ["SQL", /\bsql\b/i], ["C", /\bin c\b|\.c\b|\bpointers?\b|malloc/i]];
  const hit = L.find(([, re]) => re.test(hay)); return hit ? hit[0] : "";
}
/** Which kind of class this is, for prompts made for one: code, math or everything else (reading and writing). */
export const subjectOf = c => c.code ? "code" : c.math ? "math" : "text";
/** Whether prompt p is for this class (prompts without a subject are for every class). */
export const fits = (p, c) => !p.for || p.for.includes(subjectOf(c));

/* ---------- options ----------
   A prompt lists the options it takes in `opts`, with its defaults: { count: 10, level: "mixed", ... }.
   The sheet shows them as buttons and remembers your last pick per prompt on this device. */
export const OPTS = {
  count: { label: "How many", values: [3, 4, 5, 6, 8, 10, 12, 15, 20, 30] },
  level: { label: "Difficulty", values: [["easy", "Easier"], ["mixed", "Easy to hard"], ["hard", "Harder"]] },
  qtype: { label: "Type", values: [["mixed", "Mixed"], ["mc", "Multiple choice"], ["short", "Short answer"]] },
  lang: { label: "Language", values: [["auto", "My class's"], ["Python", "Python"], ["Java", "Java"], ["C", "C"], ["C++", "C++"], ["JavaScript", "JavaScript"]] },
  length: { label: "Length", values: [["short", "Short"], ["normal", "Normal"], ["long", "Detailed"]] },
  units: { label: "Units" },
};
const LEVEL = { easy: "Keep it on the easier side: the basics, checked well.", mixed: "Go from easy to hard.", hard: "Make it hard, like the toughest questions that show up on the exam." };
const QTYPE = { mixed: "", mc: "Make every question multiple choice with 4 options, (A) to (D), each on its own line, and give the letter in the answer.", short: "Make every question short answer: one or two lines to answer." };
const LENGTH = { short: "Keep it short: only what matters most.", normal: "", long: "Go deep: cover the details and the edge cases too." };
const OPTS_KEY = "prompt-opts";
const savedAll = () => { try { return JSON.parse(localStorage.getItem(OPTS_KEY) || "{}"); } catch (e) { return {}; } };
/** The options for prompt p: its defaults, then what you picked last time. Units start as every topic. */
export function optionsFor(p, c) {
  const def = p.opts || {}, last = savedAll()[p.id] || {}, o = {};
  for (const k of Object.keys(def)) if (k !== "units") o[k] = OPTS[k].values.some(v => (Array.isArray(v) ? v[0] : v) === last[k]) ? last[k] : def[k];
  // the language starts as the one the class uses, when GooseOS can tell
  if (def.lang && o.lang === "auto" && c.lang && OPTS.lang.values.some(([v]) => v === c.lang)) o.lang = c.lang;
  if (def.units && c.pool.length > 1) o.units = [...c.pool];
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
      const all = o.units.length === c.pool.length;
      rows.push(`<div class="po-row"><span class="po-lab" title="Tap a unit to make this prompt about just that one">Focus on</span><div class="ak-tabs po-tabs"><button data-unit-all aria-pressed="${all}">All ${c.pool.length}</button>${c.pool.map(t => `<button data-unit="${esc(t)}" aria-pressed="${!all && o.units.includes(t)}">${esc(t)}</button>`).join("")}</div></div>`);
      continue;
    }
    const vals = OPTS[k].values.map(v => Array.isArray(v) ? v : [v, String(v)]);
    rows.push(`<div class="po-row"><span class="po-lab">${OPTS[k].label}</span><div class="ak-tabs po-tabs">${vals.map(([v, l]) => `<button data-opt="${k}" data-v="${v}" aria-pressed="${o[k] === v}">${esc(l)}</button>`).join("")}</div></div>`);
  }
  return rows.length ? `<div class="po-opts">${rows.join("")}</div>` : "";
}
/** Show the picked options on the buttons inside box. */
export function syncOptions(box, o, c) {
  const all = o.units && c && o.units.length === c.pool.length;
  for (const x of box.querySelectorAll("[data-opt], [data-unit], [data-unit-all]")) x.setAttribute("aria-pressed", String(
    x.dataset.unitAll != null ? !!all : x.dataset.unit != null ? !all && o.units.includes(x.dataset.unit) : String(o[x.dataset.opt]) === x.dataset.v));
}
/** What a prompt is about, for its file and doc names: the units you focused on, the step, or the whole plan. */
const focusOf = (c, o) => o && o.units && o.units.length < c.pool.length ? o.units.join(", ") : c.step ? c.topic : c.m.title;
/** Apply a click on an option button to o (c: the prompt context, for its units). Returns true when something changed.
    Units work as a focus: with All on, a unit makes the prompt about just that one; more can be added after. */
export function pickOption(o, btn, c) {
  if (btn.dataset.unitAll != null) {
    if (!c || o.units.length === c.pool.length) return false;
    o.units = [...c.pool]; return true;
  }
  if (btn.dataset.unit != null) {
    const t = btn.dataset.unit, on = o.units.includes(t), all = c && o.units.length === c.pool.length;
    if (all) { o.units = [t]; return true; }
    if (on && o.units.length === 1) { if (!c) return false; o.units = [...c.pool]; return true; }   // the last one off: back to all
    const next = on ? o.units.filter(x => x !== t) : [...o.units, t];
    o.units = c ? c.pool.filter(x => next.includes(x)) : next;      // keep the taught order
    return true;
  }
  const k = btn.dataset.opt, raw = btn.dataset.v, v = typeof OPTS[k].values[0] === "number" ? +raw : raw;
  if (o[k] === v) return false;
  o[k] = v; return true;
}

/* ---------- the prompts ----------
   Each: { id, label, out, desc, mat (uses your class materials), opts (options and their defaults),
           needs(c) → reason it can't run yet, body(c, o) → lines } */
const scope = (c, o = {}) => o.units && o.units.length ? o.units.join("; ") : c.step ? c.topic : c.exam && c.topics.length ? c.topics.join("; ") : c.exam ? `the material for ${c.what}` : c.topic;
const extra = (...xs) => xs.filter(Boolean).join(" ");
const langName = o => !o.lang || o.lang === "auto" ? "the language my class uses" : o.lang;
const GUIDE = {
  code: "For each idea: what it does in plain words, the syntax, a short code example with its output, and the bug students usually write with it.",
  math: "For each idea: the definition or formula, what it means in plain words, one worked example as a ```steps block, and the mistake students usually make.",
  text: "For each idea: what it is in plain words, why it matters and how it connects to the others, one concrete example, and how an exam would ask about it.",
};
const MOCK = {
  code: "mixed like a real CS exam: some multiple choice, two or three code tracing questions, one find-the-bug question, and two or three write-the-code questions worth the most points.",
  math: "mixed like a real exam: a few short computations, then multi-part problems with (a), (b), (c) worth the most points.",
  text: "mixed like a real exam: multiple choice, short answer (2 to 4 sentences) and one essay question.",
};
export const GROUPS = [
  { id: "exam", label: "Test or quiz", prompts: [
    // ---- what the exam really asks: one set per kind of class ----
    { id: "frq", for: ["code"], label: "Coding FRQs", out: "questions", full: true, desc: "Write-the-code questions like the exam, with full solutions and how they're graded", opts: { count: 4, level: "mixed", lang: "auto", units: true },
      body: (c, o) => [`Write ${o.count} free-response coding questions on ${scope(c, o)}, like the "write the code" questions on a written CS exam, in ${langName(o)}.`,
        extra(LEVEL[o.level], "Each question: a short scenario, the exact function or method header to write, what it must do, two examples of input and output, and any limits (what it may not use). Bigger questions build in parts (a), (b), (c). Put the points in brackets after each question."),
        "Each answer: a complete solution in a code block, written the way my class would (no shortcuts or libraries a student wouldn't be allowed), then \"Scoring:\" with 3 to 5 bullets for what earns points and what usually loses them, then the edge case most students miss."] },
    { id: "trace", for: ["code"], label: "Code tracing", out: "questions", full: true, desc: "\"What does this print?\" with a trace table for each answer", opts: { count: 6, level: "mixed", lang: "auto", units: true },
      body: (c, o) => [`Write ${o.count} code tracing questions on ${scope(c, o)} in ${langName(o)}, like the ones on a written exam.`,
        extra(LEVEL[o.level], "Each question is a short program (5 to 20 lines) and asks what it prints, or the value of a variable at a point. Use the traps exams use: loops that run one time more or less than you'd think, nested calls or recursion, two names for the same object, integer division, and changing a list while going through it."),
        "Each answer: the exact output, then a table of how the variables change step by step, then the one line that trips people up."] },
    { id: "bugs", for: ["code"], label: "Find the bug", out: "questions", full: true, desc: "Code with one bug each: find it, explain it, fix it", opts: { count: 6, level: "mixed", lang: "auto", units: true },
      body: (c, o) => [`Write ${o.count} "find the bug" questions on ${scope(c, o)} in ${langName(o)}.`,
        extra(LEVEL[o.level], "Each question: what a function is supposed to do, then code (8 to 25 lines) with exactly one realistic bug: off by one, a missed edge case (empty, one item, negative), a wrong condition, changing something it shouldn't, or a missing return. Ask which line is wrong and why."),
        "Each answer: the line, an input that makes it fail and what it gives instead, and the fixed code."] },
    { id: "problems", for: ["math"], label: "Exam problems", out: "questions", full: true, desc: "Multi-part problems like the exam, solved step by step", opts: { count: 6, level: "mixed", units: true },
      body: (c, o) => [`Write ${o.count} exam problems on ${scope(c, o)}, like the free-response problems on a college exam.`,
        extra(LEVEL[o.level], "Most should have parts (a), (b), (c) that build: set it up, work it out, then say what the answer means. Include one word problem and one that asks why a method works or when it doesn't. Put the points in brackets after each problem."),
        "Each answer: the full working as a ```steps block (one step per line, saying why), the final answer in bold, and the step students most often get wrong."] },
    { id: "written", for: ["text"], label: "Short answer and essay", out: "questions", full: true, desc: "Written questions with model answers and what graders look for", opts: { count: 6, level: "mixed", units: true },
      body: (c, o) => [`Write ${o.count} written exam questions on ${scope(c, o)}: mostly short answer (answered in 2 to 4 sentences), plus one or two essay questions.`,
        extra(LEVEL[o.level], "Ask for explaining, comparing, applying an idea to a new example and giving evidence, not just recalling a definition. Put the points in brackets after each question."),
        "Each answer: a model answer at the length I'd have time to write, then \"Graders look for:\" with the key terms, examples and connections that earn the points, then what a weak answer usually misses."] },
    // ---- for every class ----
    { id: "guide", label: "Study guide", out: "guide", mat: true, desc: "Key ideas in the order to learn them, each with an example and the usual mistake", opts: { length: "normal", units: true },
      body: (c, o) => [`Make me a study guide on ${scope(c, o)}.`, extra(GUIDE[subjectOf(c)], "Start with the ideas everything else depends on.", LENGTH[o.length])] },
    { id: "practice", label: "Quick checks", out: "questions", desc: "Multiple choice and short answer to check the basics fast", opts: { count: 10, level: "mixed", qtype: "mixed", units: true },
      body: (c, o) => [`Write ${o.count} quick-check questions on ${scope(c, o)}, like the multiple choice and short answer part of a college exam.`, extra(LEVEL[o.level], QTYPE[o.qtype] || "Mix multiple choice (4 options, (A) to (D), each on its own line) with one-line short answers.", "Make the wrong options the mistakes students really make.")] },
    { id: "mock", label: "Mock exam", out: "questions", full: true, desc: "A full practice exam over every topic, in the exam's usual mix, with points", opts: { count: 12, level: "hard", units: true },
      body: (c, o) => [`Write a full mock exam for ${c.what} covering ${scope(c, o)}.`, extra(`${o.count} questions, about the length of a 75-minute exam, ${MOCK[subjectOf(c)]}`, "Weight the topics the way an exam would, put the points in brackets after each question, and make them add up to 100.", LEVEL[o.level])] },
    { id: "shaky", label: "Fix what I got wrong", out: "guide", desc: "Re-teaches every question you marked Shaky, then checks you again",
      needs: c => c.shaky.length ? "" : "Mark some practice questions Shaky or No idea first.",
      body: c => ["I got these practice questions wrong or wasn't sure about them:", list(c.shaky), "For each one: explain the idea behind it from scratch, solve it step by step saying why each step is taken, and name the mistake I probably made. Then give me one new question like it, with its answer right after, so I can check myself."] },
    { id: "live", label: "Quiz me live", out: "questions", live: true, desc: "Claude asks one question at a time and adapts, then sends back what you missed", opts: { count: 10, units: true },
      body: (c, o) => [`Quiz me on ${scope(c, o)}, one question at a time, like a tutor before the exam.`,
        `Ask a question, then wait for my answer. Tell me if it's right, and if it isn't, explain in two or three lines and give me a similar one. Start easy and get harder as I get them right. Use the kinds of questions the exam will have${c.code ? ", including writing and tracing code" : c.math ? ", including problems I have to work out" : ", including short written answers"}.`,
        `Stop after ${o.count} questions or when I say "done".`] },
    { id: "cheat", label: "One-page review sheet", out: "guide", mat: true, desc: "Every formula, rule and definition on one dense page", opts: { units: true },
      body: (c, o) => [`Make a dense one-page review sheet for ${scope(c, o)}: ${c.code ? "the syntax, patterns and rules I need, with tiny code snippets" : c.math ? "every formula, definition and rule" : "every key term, date, name and idea"}, grouped by topic, plus a short "which ${c.code ? "approach" : c.math ? "method" : "idea"} do I use when" section.`, "One line per item, no long explanations. It should be what I read in the last 15 minutes before the exam."] },
    { id: "flash", label: "Flashcards", out: "questions", desc: "Quick recall cards you can flip through in Practice", opts: { count: 20, units: true },
      body: (c, o) => [`Make ${o.count} flashcards for ${scope(c, o)}.`, `Each question is one thing to recall: ${c.code ? "what a piece of syntax does, a method's name, a rule or when to use something" : c.math ? "a formula, a definition, a rule or when to use something" : "a term, a name, a date, a cause or an effect"}. Each answer is one or two lines.`] },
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
// Docs draw LaTeX, tables, callouts, steps and plot graphs (js/md.js). Each prompt asks only for
// what fits the class, so the format rules stay short and the request itself stays on top.
function formatFor(p, c, o) {
  const code = c.code ? `Put code in \`\`\` blocks with the language name${o.lang && o.lang !== "auto" ? ` (\`\`\`${o.lang.toLowerCase().replace("++", "pp").replace("#", "sharp")})` : ""}.` : "";
  const math = c.math ? "Write math in LaTeX: $x^2$ in a sentence, $$ ... $$ on its own line." : "";
  if (p.out === "questions") {
    const short = p.live || !p.full && (o.qtype === "mc" || o.qtype === "short" || p.id === "flash" || p.id === "practice");
    return extra('Number the questions 1. 2. 3., each number at the start of a line. Write parts as (a), (b), (c) and never start any other line with a number and a period, so each question stays in one piece.',
      `After the last question, put the heading "## Answers" and answer each one under the same number, ${short ? "with a one-line reason" : "in full as described above"}.`, math, code);
  }
  if (p.out === "guide") {
    const plot = c.math ? ' To show how a function behaves, use a ```plot block with lines like "y = a*x^2", "a = 1 from -3 to 3" (a slider) and "tangent at 1".' : "";
    return extra("Use markdown: # headings, - bullets, **bold** for key terms, tables to compare things, and \"> [!tip]\" or \"> [!warning]\" lines for tips and common mistakes.",
      c.math || c.code ? "Write each worked example as a ```steps block, one numbered step per line." : "", math + plot, code);
  }
  return extra("Use markdown: # headings, - bullets, **bold** for anything important.", math, code);
}
// The lines that only make sense in a chat, where you can attach files and get one back.
const REPLY_LINE = "Reply with only the document itself, no intro or sign-off, so I can save it straight into my notes.";
const FILE_LINE = /^Give it to me as a downloadable markdown file named \S+\. Put only the document itself in the file, no intro or sign-off\.$/m;
const ATTACH_LINE = /^I'm attaching my class materials \((.+)\)\. Base your answer on them.*\n?/m;
/** A prompt from the sheet (maybe edited) as it runs in the Windows app: the same text buildPrompt gives without a file. */
export const forRun = text => text.replace(FILE_LINE, () => REPLY_LINE);
/** The class files a prompt says are attached, as text ("" when it doesn't). */
export const attachedIn = text => (text.match(ATTACH_LINE) || [])[1] || "";
export const withoutFiles = text => text.replace(ATTACH_LINE, "");
/** The lines of a prompt that still have a [blank] to fill in. The syllabus and the format rules
    have brackets of their own ("[!tip]"), so only the prompt's own blanks count. */
export function blanksIn(text, p, c, o) {
  const own = p.mine ? (p.body(c, o).join("\n").match(/(?<!\w)\[(?=[^\]\n]*[a-z])[^\]\n]{3,}\](?!\()/gi) || []) : null;
  const blank = own ? l => own.some(b => l.includes(b)) : l => /\[(paste|write it|MLA \/)[^\]]*\]/i.test(l);
  return text.split("\n").filter(blank).map(l => l.trim().slice(0, 120));
}
/** The full text of prompt p for context c. With file, Claude is asked for a file by that name (the Prompts app files it when it comes back).
    opts: the picked options (see optionsFor); left out, the prompt's defaults. */
export function buildPrompt(p, c, { file = "", opts = null } = {}) {
  const o = opts || optionsFor(p, c);
  const hrs = c.mins >= 90 ? `about ${Math.round(c.mins / 30) / 2} hours` : c.mins ? `about ${c.mins} minutes` : "";
  const intro = c.exam ? `I'm a college student studying for ${c.what}, which is ${c.when}${hrs ? `, and I have ${hrs} of studying planned before it` : ""}.` : `I'm a college student working on ${c.what}, due ${c.when}.`;
  const lines = [intro];
  const fresh = p.out === "questions" || p.live;
  if (c.step && p.id !== "shaky") lines.push(`Right now I'm on this step: ${c.step.title}.`);
  if (c.exam && c.topics.length && p.id !== "shaky" && !c.step && !o.units) lines.push(`Topics on the exam: ${c.topics.join("; ")}.`);
  if (c.exam && p.id !== "shaky") {
    // only the units this prompt is about; a long "got it" list (a big exam's lessons) is left out
    const about = t => !o.units || o.units.some(u => u.toLowerCase() === t.toLowerCase());
    const weak = c.weak.filter(t => (t !== c.topic || !c.step) && about(t)), solid = c.solid.filter(t => !weak.includes(t) && about(t));
    if (weak.length) lines.push(`I'm shaky on ${andList(weak)}, so spend more time there${solid.length && solid.length <= 8 ? ` and less on ${andList(solid)}, which I've got` : ""}.`);
    else if (solid.length) lines.push(`I'm already solid on ${andList(solid)}, so go lighter there.`);
  }
  if (c.step && c.step.rating === "shaky") lines.push(`I rated ${c.topic} as shaky, so don't skip the basics.`);
  if (p.mat && c.files.length) lines.push(`I'm attaching my class materials (${andList(c.files)}). Base your answer on them and match how my class does things.`);
  else if (p.mat) lines.push("If I attach slides, notes or the assignment, base your answer on them and match how my class does things.");
  if (c.syllabus) lines.push(`My ${c.course} syllabus is at the end of this message. Use it for what the class covers, when, and how it's graded.`);
  // no topics and nothing to go on: make the guesses visible instead of quietly generic
  if (c.exam && !c.topics.length && !c.step && c.syllabus && p.id !== "shaky") lines.push("I haven't listed the topics, so take them from the syllabus: what it says this exam covers.");
  else if (c.exam && !c.topics.length && !c.step && !c.files.length && p.id !== "shaky")
    lines.push(`I haven't listed the topics. Use what a ${c.course || "college"} course usually covers by this point${p.live ? ", and ask me what's on the exam before the first question" : ', and start with a short "> [!note]" listing the topics you assumed, so I can check them'}.`);
  if (fresh && c.have.length && p.id !== "shaky") lines.push("I already have these questions, so don't repeat them:", list(c.have));
  lines.push("", ...p.body(c, o), "");
  if (p.live) {
    // a live quiz happens in the chat; what you missed comes back as practice questions
    lines.push(`When we're done, ${file ? `give me a downloadable markdown file named ${file} with` : "write out"} every question I missed or wasn't sure about, with the right answers. ${formatFor(p, c, o)} Put only the questions and answers in it, no intro or sign-off.`);
    if (c.syllabus) lines.push(...syllabusBlock(c.syllabus));
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }
  lines.push(formatFor(p, c, o));
  lines.push(file
    ? `Give it to me as a downloadable markdown file named ${file}. Put only the document itself in the file, no intro or sign-off.`
    : REPLY_LINE);
  if (c.syllabus) lines.push(...syllabusBlock(c.syllabus));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}
/** The default prompt for a doc kind (the doc editor's "Copy a prompt" link). */
export function defaultPrompt(c, kind) {
  const home = homeGroup(c), g = GROUPS.find(x => x.id === home) || GROUPS[0];
  const ok = x => x.out === kind && fits(x, c) && !x.live && !(x.needs && x.needs(c));
  const p = g.prompts.find(ok) || GROUPS.flatMap(x => x.prompts).find(ok);
  return buildPrompt(p, c);
}
const titleFor = (p, c, o) => `${p.label}: ${focusOf(c, o)}`.slice(0, 80);
// claude.ai can open a new chat with the prompt already typed in; very long prompts are just copied
export const claudeUrl = text => text.length > 6000 ? "https://claude.ai/new" : `https://claude.ai/new?q=${encodeURIComponent(text)}`;

/* ---------- the sheet ----------
   Pick a prompt, "Make it in Claude" opens a chat with it typed in and asks for a file
   (gooseos-….md). Drop that file on the sheet and it's saved here. The Prompts app sees the
   same run (app "prompts", "r-…") while it waits, so it can be dropped there too.
   In the Windows app, "Run with Claude" does it without leaving (js/claude-run.js): the answer
   is saved the same way, and its run is stored as "back" straight away. */
const fileFor = (p, c, o) => `gooseos-${slugOf(focusOf(c, o)) || "plan"}-${slugOf(p.label) || "doc"}.md`;
const slugOf = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28).replace(/-$/, "");
const runKey = () => "r-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const baseName = n => String(n || "").toLowerCase().replace(/\s*\(\d+\)(?=\.[a-z0-9]+$)/, "").trim();
/** The prompt sheet. focus: unit titles to start the prompt on (lessons.js "Practice these"); start: a prompt id to open straight away. */
export function openPrompts(root, { m, step, docs, att, toast, save, onSaved, focus, start }) {
  const c = promptContext(m, step, docs, att), home = homeGroup(c);
  const groups = [...GROUPS.filter(g => g.id === home), ...GROUPS.filter(g => g.id === "any" && home !== "any"), ...GROUPS.filter(g => g.id !== home && g.id !== "any")];
  const back = document.createElement("div"); back.className = "ap-back";
  back.innerHTML = `<div class="ap-sheet ms-sheet pr-sheet" role="dialog" aria-modal="true" aria-label="Prompts for Claude"></div>`;
  root.appendChild(back);
  const sheet = back.querySelector(".pr-sheet");
  let busy = false, runner = null;   // busy: a prompt is running, so the sheet stays open (Cancel stops it)
  const onKey = e => { if (e.key === "Escape" && !busy) close(); };
  const close = () => { back.remove(); removeEventListener("keydown", onKey); };
  back.addEventListener("click", e => { if (e.target === back && !busy) close(); });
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
        ? `<section class="pr-g"><h5>${esc(g.label)}</h5><div class="pr-list">${g.prompts.filter(p => fits(p, c)).map(row).join("")}</div></section>`
        : `<details class="pr-g"><summary>${esc(g.label)}<span>${g.prompts.filter(p => fits(p, c)).length}</span></summary><div class="pr-list">${g.prompts.filter(p => fits(p, c)).map(row).join("")}</div></details>`).join("")}
      <a class="pr-all" href="#prompts">${svg("sparkles")}All prompts and your own in the Prompts app</a>`;
  }
  let o = {};
  function drawOne(p) {
    cur = p; run = null; o = optionsFor(p, c);
    if (focus && o.units) { const k = new Set(focus.map(t => String(t).toLowerCase())), f = c.pool.filter(t => k.has(t.toLowerCase())); if (f.length) o.units = f; }
    const file = fileFor(p, c, o), text = buildPrompt(p, c, { file, opts: o }), blanks = blanksIn(text, p, c, o).length, runs = canRun() && !p.live;
    sheet.innerHTML = `<div class="pr-h"><button class="icon-btn" data-back aria-label="All prompts">${svg("chevronLeft")}</button><h2>${esc(p.label)}</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
      <span class="pr-hint">For ${esc(c.step ? `${c.topic} · ${c.m.title}` : c.m.title)}${blanks ? `. Fill in the part${blanks === 1 ? "" : "s"} in [brackets] in Claude` : ""}${p.mat && c.files.length ? `, and attach ${esc(andList(c.files))}` : ""}.${c.syllabus ? ` Your ${esc(c.course)} syllabus is added at the end.` : ""}</span>
      ${optionsHtml(p, o, c)}
      <textarea class="field pr-text" aria-label="Prompt" spellcheck="false">${esc(text)}</textarea>
      <div class="pr-acts"><button class="pill-btn secondary" data-copy>${svg("copy")}Copy</button><button class="pill-btn${runs ? " secondary" : ""}" data-go>${svg("sparkles")}Make it in Claude</button>${runs ? `<button class="pill-btn" data-run>${svg("play")}Run with Claude</button>` : ""}</div>
      <div class="cr" data-cr-box></div>
      <button class="pr-drop" data-pick><span class="pr-file${p.out === "questions" ? " q" : ""}">MD</span><span class="grow"><b>Drop ${esc(file)} here</b><span>Claude makes it, you drop it here, it's saved as ${esc(p.out === "questions" ? "practice questions" : `a ${OUT[p.out].toLowerCase()}`)}</span></span>${svg("fileUp")}</button>
      <details class="pr-paste"><summary>Claude answered in the chat instead?</summary>
        <textarea class="field pr-ans" placeholder="Paste the answer here" aria-label="Claude's answer"></textarea>
        <div class="pr-acts"><span class="ap-err" data-err></span><button class="pill-btn" data-save>Save ${esc(OUT[p.out].toLowerCase())}</button></div></details>`;
    const ta = sheet.querySelector(".pr-text");
    runner = !runs ? null : wireRun({
      box: sheet.querySelector("[data-cr-box]"),
      prompt: () => ({ text: ta.value, missing: blanksIn(ta.value, p, c, o) }),
      busy: on => { busy = on; ta.readOnly = on; for (const b of sheet.querySelectorAll("button:not([data-cr])")) b.disabled = on; },
      save: answer => {
        run = run || { id: runKey(), label: p.label, mid: c.m.id, ...(c.step ? { sid: c.step.id } : {}), out: p.out, file: fileFor(p, c, o), created: Date.now() };
        return keep(answer);
      },
    });
  }
  async function keep(body, name = "") {
    let p = cur, out = p.out;
    if (!body.trim()) { toast && toast("That's empty."); return; }
    if (out === "questions" && !parseQuestions(body).length) out = "note";
    const here = back.isConnected;     // you may have left the screen while Claude was working
    const id = await save({ kind: out, title: titleFor(p, c, o), body: body.trim() });
    const file = fileFor(p, c, o);
    try {
      const rows = await store.list("prompts");
      const r = run || rows.map(x => ({ id: x.id, ...x.data })).find(x => x.status === "waiting" && baseName(x.file) === baseName(name || file));
      if (r) { const { id: rid, ...rest } = r; await store.put("prompts", rid, { ...rest, status: "back", back: Date.now(), out, docId: id }); }
    } catch (e) { /* the doc is saved; the run list is extra */ }
    close();
    if (toast) toast(out !== p.out ? "Saved as a note (no numbered questions found)" : `${OUT[out]} saved`);
    if (onSaved && here) onSaved(id);
  }
  const takeFile = async f => {
    if (!f) return;
    if (!/\.(md|markdown|txt)$/i.test(f.name) && !/^text\//.test(f.type || "")) { toast && toast("That isn't a text file. Add it with File on the workspace instead."); return; }
    await keep(await f.text(), f.name);
  };
  sheet.addEventListener("click", async e => {
    if (busy) return;
    if (e.target.closest("[data-x]")) { close(); return; }
    if (e.target.closest("[data-back]")) { drawList(); return; }
    const b = e.target.closest("[data-p]");
    if (b) { drawOne(GROUPS.flatMap(g => g.prompts).find(p => p.id === b.dataset.p)); return; }
    const ta = sheet.querySelector(".pr-text");
    const ob = e.target.closest("[data-opt], [data-unit], [data-unit-all]");
    if (ob && cur) {
      if (!pickOption(o, ob, c)) return;
      rememberOptions(cur, o);
      syncOptions(sheet, o, c);
      const drop = sheet.querySelector(".pr-drop b"); if (drop) drop.textContent = `Drop ${fileFor(cur, c, o)} here`;
      ta.value = buildPrompt(cur, c, { file: fileFor(cur, c, o), opts: o });
      if (runner) runner.clear();
      return;
    }
    if (e.target.closest("[data-copy]")) { const ok = await copyText(ta.value); if (toast) toast(ok ? "Prompt copied" : "Couldn't copy. Select the text instead."); return; }
    if (e.target.closest("[data-run]")) { runner.start(); return; }
    if (e.target.closest("[data-go]")) {
      await copyText(ta.value);
      openOutside(claudeUrl(ta.value));
      const file = fileFor(cur, c, o);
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
  sheet.addEventListener("dragover", e => { if (cur && !busy && [...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); sheet.classList.add("dragging"); } });
  sheet.addEventListener("dragleave", e => { if (!sheet.contains(e.relatedTarget)) sheet.classList.remove("dragging"); });
  sheet.addEventListener("drop", e => { if (!cur) return; e.preventDefault(); e.stopPropagation(); sheet.classList.remove("dragging"); if (!busy) takeFile(e.dataTransfer.files[0]); });
  drawList();
  const first = start && GROUPS.flatMap(g => g.prompts).find(p => p.id === start);
  if (first) drawOne(first);
}
