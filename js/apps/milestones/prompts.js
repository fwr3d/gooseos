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
import { parseQuestions, copyText } from "./workspace.js";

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
  const topical = s => !["review", "night", "again"].includes(s.kind) && !/^(study|final review|full review|review \d+ shaky)/i.test(s.title || "");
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

/* ---------- the prompts ----------
   Each: { id, label, out, desc, mat (uses your class materials), needs(c) → reason it can't run yet, body(c) → lines } */
const scope = c => c.step ? c.topic : c.exam && c.topics.length ? c.topics.join("; ") : c.topic;
export const GROUPS = [
  { id: "exam", label: "Test or quiz", prompts: [
    { id: "guide", label: "Study guide", out: "guide", mat: true, desc: "Key ideas in order, every definition and formula, one worked example each",
      body: c => [`Make me a study guide on ${scope(c)}.`, "Go through the key ideas in the order I should learn them. For each one: the definition or formula, what it means in plain words, one short worked example, and the mistake students usually make with it."] },
    { id: "practice", label: "Practice questions", out: "questions", desc: "10 exam-style questions, easy to hard, with answers",
      body: c => [`Write 10 practice questions on ${scope(c)}, from easy to hard, in the style that shows up on a college exam.`, "Mix quick checks of the basics with multi-step problems like the ones that are worth the most points."] },
    { id: "mock", label: "Mock exam", out: "questions", desc: "A full practice exam over every topic, with point values",
      body: c => [`Write a full mock exam for ${c.what}${c.topics.length ? ` covering ${c.topics.join("; ")}` : ""}.`, "15 questions, weighted toward what usually carries the most points, with the point value in brackets after each question. Make it a little harder than the real thing."] },
    { id: "shaky", label: "Fix what I got wrong", out: "guide", desc: "Re-teaches every question you marked Shaky, then checks you again",
      needs: c => c.shaky.length ? "" : "Mark some practice questions Shaky first.",
      body: c => ["I got these practice questions wrong or wasn't sure about them:", list(c.shaky), "For each one: explain the idea behind it from scratch, solve it step by step saying why each step is taken, and name the mistake I probably made. Then give me one new question like it, with its answer right after, so I can check myself."] },
    { id: "cheat", label: "One-page review sheet", out: "guide", mat: true, desc: "Every formula, rule and definition on one dense page",
      body: c => [`Make a dense one-page review sheet for ${scope(c)}: every formula, definition and rule, grouped by topic, plus a short "which method do I use when" section.`, "One line per item, no long explanations. It should be what I read in the last 15 minutes before the exam."] },
    { id: "worked", label: "Worked examples", out: "guide", desc: "4 problems solved step by step, from textbook to tricky",
      body: c => [`Show me 4 worked examples on ${scope(c)}, from a standard textbook problem up to a tricky exam-style one.`, "Show every step and say why it's taken. After each, one line on how to recognize this type of problem."] },
    { id: "flash", label: "Flashcards", out: "questions", desc: "20 quick recall cards you can flip through in Practice",
      body: c => [`Make 20 flashcards for ${scope(c)}.`, "Each question is one thing to recall: a term, a formula, a rule or when to use something. Each answer is one or two lines."] },
    { id: "plan", label: "Plan my study sessions", out: "note", desc: "What to cover in each session you have left",
      needs: c => c.open.length ? "" : "There are no steps left to plan.",
      body: c => [`These are the study sessions I have left before the exam:`, list(c.open), `Tell me what to cover in each one and roughly how to split the time, putting the most effort where exams${c.course ? ` in ${c.course}` : ""} usually put the most points.${c.shaky.length ? ` I still have ${c.shaky.length} practice question${c.shaky.length === 1 ? "" : "s"} marked shaky, so leave time to redo them.` : ""}`] },
  ] },
  { id: "paper", label: "Paper or essay", prompts: [
    { id: "thesis", label: "Thesis ideas", out: "note", mat: true, desc: "5 arguable thesis statements and how you'd back each one",
      body: c => [`Give me 5 possible thesis statements for ${c.what}. Each should be specific and arguable, not a fact.`, "For each: one line on the evidence that would support it and the strongest objection to it. Then say which one you'd pick and why.", "The assignment prompt: [paste it here, or attach it]"] },
    { id: "outline", label: "Outline", out: "guide", mat: true, desc: "Thesis, sections, the evidence each one needs",
      body: c => [`Build a detailed outline for ${c.what}.`, "Start with a working thesis. Then each section: its main claim, the kind of evidence it needs, and how it ties back to the thesis. End with what the conclusion should do.", "My topic or thesis so far: [write it here]"] },
    { id: "research", label: "Research plan", out: "note", desc: "Questions to answer and what to search for",
      body: c => [`Give me a research plan for ${c.what}: the questions I need to answer, search terms for my library database and Google Scholar, and the kinds of sources that would be strongest.`, "Don't name specific books or articles. I'll find real ones myself.", "My topic: [write it here]"] },
    { id: "rubric", label: "Grade my draft", out: "note", mat: true, desc: "Checks your draft against the rubric, biggest fixes first",
      body: c => [`Grade my draft of ${c.what} against the rubric, point by point.`, "Quote the parts that are weakest and say exactly what to change. List the fixes in order of how many points they're likely worth. Don't rewrite the paper for me.", "Rubric: [paste or attach]", "My draft: [paste or attach]"] },
    { id: "counter", label: "Counterarguments", out: "note", desc: "The strongest objections and how to answer them",
      body: c => [`List the 4 strongest objections to my argument in ${c.what}, and for each one, how I could answer it in the paper.`, "My thesis: [write it here]"] },
    { id: "revise", label: "Revision checklist", out: "guide", desc: "Quick checks for argument, structure, sentences, citations",
      body: c => [`Make a revision checklist for ${c.what}: argument, structure, paragraphs, sentences, citations and formatting.`, "Each item should be something I can check in under 5 minutes."] },
    { id: "cite", label: "Fix my citations", out: "note", desc: "Puts your works cited in the right format",
      body: () => ["Fix these citations so they follow [MLA / APA / Chicago] exactly, and point out any that are missing information.", "[paste your works cited]"] },
  ] },
  { id: "project", label: "Project or assignment", prompts: [
    { id: "spec", label: "Spec to checklist", out: "guide", mat: true, desc: "Every requirement, including the easy-to-miss ones",
      body: c => [`Turn the assignment spec for ${c.what} into a checklist of every requirement, including the easy-to-miss ones: file names, formats, edge cases, style rules and what's graded.`, "Then list anything that's unclear that I should ask the professor or TA about.", "The spec: [paste or attach]"] },
    { id: "tasks", label: "Break it into tasks", out: "guide", mat: true, desc: "30–60 minute tasks in order, as a checklist",
      body: c => [`Break ${c.step ? `this part of ${c.what}: ${c.topic}` : c.what} into small tasks I can each finish in 30 to 60 minutes, in order, as a checklist.`, "Flag the task most likely to take longer than it looks."] },
    { id: "concept", label: "Teach me the concept", out: "guide", desc: "What you need to know for this step, with a small example",
      body: c => [`Teach me what I need to know for ${c.topic}${c.step ? ` (part of ${c.what})` : ""}: what it is, a minimal example${c.code ? " in code" : ""}, and how it applies here.`, "Don't solve the assignment for me."] },
    { id: "tests", label: "Test cases", out: "note", desc: "Normal, edge and error cases with expected results",
      body: c => [`List the test cases I should check for ${c.what}: normal cases, edge cases and error cases.`, "For each: the input and the expected result. Start with the ones graders usually test."] },
    { id: "debug", label: "Help me debug", out: "note", desc: "What's causing the error and how to find it yourself",
      body: c => [`I'm stuck on ${c.topic}. Explain what's causing this, how to fix it, and how I could have found it myself.`, "My code: [paste the relevant part]", "The full error or what goes wrong: [paste it]"] },
    { id: "review", label: "Review my work", out: "note", desc: "Bugs, missing requirements, what a grader would mark down",
      body: c => [`Review my work on ${c.topic}. Point out bugs, missing requirements and anything a grader would take points off for.`, "Tell me what to change instead of rewriting it.", "My work: [paste or attach]"] },
  ] },
  { id: "presentation", label: "Presentation", prompts: [
    { id: "slides", label: "Slide outline", out: "guide", mat: true, desc: "Slide by slide: title, bullets, what to say",
      body: c => [`Plan a [length]-minute presentation for ${c.what}.`, "Give me a slide-by-slide outline: a title and 2 or 3 bullets per slide, plus one sentence of what to say out loud. Keep the text on slides short."] },
    { id: "notes", label: "Speaker notes", out: "note", mat: true, desc: "What to say on each slide, about a minute each",
      body: c => [`Write speaker notes for my slides for ${c.what}: short, natural sentences I'd actually say, about a minute per slide, with a transition into the next slide.`, "My slides: [attach them or paste the text]"] },
    { id: "qa", label: "Questions they'll ask", out: "questions", desc: "Likely audience questions with answers, to practice out loud",
      body: c => [`Write the 10 questions my audience or professor is most likely to ask after ${c.what}, including the hard ones.`, "Answer each the way I should say it out loud: short and confident."] },
    { id: "rehearse", label: "Rehearsal checklist", out: "guide", desc: "Timing checkpoints and what to watch in delivery",
      body: c => [`Give me a rehearsal checklist for ${c.what}: timing checkpoints, what to watch in my delivery, and what to have ready on the day.`] },
  ] },
  { id: "application", label: "Job or internship", prompts: [
    { id: "resume", label: "Tailor my resume", out: "note", desc: "Bullets rewritten for this posting, nothing invented",
      body: c => [`Rewrite my resume bullet points to fit ${c.m.title}, using the posting's keywords where they're true for me. Don't invent experience.`, "The job posting: [paste it]", "My resume: [paste or attach]"] },
    { id: "interview", label: "Interview practice", out: "questions", desc: "Behavioral and technical questions with strong answers",
      body: c => [`Write 12 interview questions I'm likely to get for ${c.m.title}: behavioral, technical and about the company.`, "For each answer, give a strong example answer I can adapt, using the STAR format for the behavioral ones."] },
    { id: "oa", label: "Assessment practice", out: "questions", desc: "Problems like the online assessment, with solutions",
      body: c => [`Write 8 practice problems like the online assessment for ${c.m.title} usually has, easy to hard.`, "Answers should explain the approach and its time complexity, not just the result."] },
    { id: "cover", label: "Cover letter draft", out: "note", desc: "A short draft in your voice to edit",
      body: c => [`Draft a short cover letter for ${c.m.title}: 3 paragraphs, specific about why this company and what I bring. Use only what's in my resume.`, "The job posting: [paste it]", "My resume: [paste or attach]"] },
  ] },
  { id: "any", label: "For anything", prompts: [
    { id: "summary", label: "Summarize my material", out: "guide", mat: true, desc: "Main ideas and what's likely to be graded",
      body: c => [`Summarize my material for ${c.what}: the main ideas, the details that matter, and anything that looks like it'll be tested or graded.`] },
    { id: "clean", label: "Clean up my notes", out: "guide", desc: "Messy notes into a clean doc, with gaps filled",
      body: c => [`Turn my notes for ${c.what} into a clean, organized doc: fix mistakes, fill gaps, add headings. Mark anything you added that wasn't in my notes with (added).`, "My notes: [paste them]"] },
    { id: "explain", label: "Explain it simply", out: "guide", desc: "Intuition first, then the real version, then a check",
      body: c => [`Explain ${c.topic} like a good tutor would to someone who's lost: the intuition first, then the formal version, then a small example.`, "End with 3 questions I should be able to answer if I really get it, with answers."] },
    { id: "step", label: "Plan this step", out: "guide", desc: "A checklist to get this step done",
      body: c => [`Help me get this done: ${c.step ? c.step.title : c.m.title}${c.step ? ` (part of ${c.what})` : ""}. Make it a short checklist, say what a good result looks like, and list the common mistakes.`] },
    { id: "missing", label: "What am I missing?", out: "note", desc: "What you're likely forgetting, and what to do first",
      body: c => [`I'm working on ${c.what}, due ${c.when}. Here's where I am: [what you've done so far].`, "What am I most likely forgetting, and what should I do first with the time I have?"] },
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
const FORMAT = {
  guide: "Format it in markdown: # headings, - bullets, numbered steps, **bold** for key terms.",
  note: "Format it in markdown: # headings, - bullets, **bold** for anything important.",
  questions: 'Number every question (1. 2. 3.). After the last question, put a heading "## Answers" and answer each one with the same number, with a one-line reason.',
};
/** The full text of prompt p for context c. With file, Claude is asked for a file by that name (the Prompts app files it when it comes back). */
export function buildPrompt(p, c, { file = "" } = {}) {
  const intro = c.exam ? `I'm a college student studying for ${c.what}, which is ${c.when}.` : `I'm a college student working on ${c.what}, due ${c.when}.`;
  const lines = [intro];
  if (c.step && !["shaky", "plan"].includes(p.id)) lines.push(`Right now I'm on this step: ${c.step.title}.`);
  if (c.exam && c.topics.length && !["shaky"].includes(p.id) && !c.step) lines.push(`Topics on the exam: ${c.topics.join("; ")}.`);
  if (c.step && c.step.rating === "shaky") lines.push(`I rated ${c.topic} as shaky, so don't skip the basics.`);
  if (p.mat && c.files.length) lines.push(`I'm attaching my class materials (${andList(c.files)}). Base your answer on them and match how my class does things.`);
  else if (p.mat) lines.push("If I attach slides, notes or the assignment, base your answer on them and match how my class does things.");
  lines.push("", ...p.body(c), "", FORMAT[p.out]);
  lines.push(`No tables.${c.math ? " Write math as plain text (x^2, sqrt(x), (a+b)/c, f(g(x))), not LaTeX." : ""}${c.code && p.out !== "questions" ? " Put code in ``` blocks." : ""}`);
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

/* ---------- the sheet ---------- */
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

  const row = p => {
    const why = p.needs ? p.needs(c) : "";
    return `<button class="pr-row" data-p="${p.id}" ${why ? "disabled" : ""}><span class="pr-ic ${p.out}">${svg(p.out === "questions" ? "circleHelp" : p.out === "guide" ? "notebook" : "fileText")}</span>
      <span class="grow"><b>${esc(p.label)}</b><span>${esc(why || p.desc)}</span></span><span class="pr-out">${esc(OUT[p.out])}</span></button>`;
  };
  function drawList() {
    sheet.innerHTML = `<div class="pr-h"><h2>Prompts for Claude</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
      <p class="note pr-lede">Each one already fills in ${esc(c.step ? `${c.topic} (${c.m.title})` : c.m.title)}${c.course ? ` for ${esc(c.course)}` : ""}, when it's due${c.exam && c.topics.length && !c.step ? `, its ${c.topics.length} topics` : ""}${c.shaky.length ? `, your ${c.shaky.length} shaky question${c.shaky.length === 1 ? "" : "s"}` : ""}${c.files.length ? ` and your ${c.files.length} file${c.files.length === 1 ? "" : "s"}` : ""}. Send it to Claude, then paste the answer back here and it's saved to this ${c.step ? "step" : "milestone"}.</p>
      ${groups.map((g, i) => i === 0 || g.id === "any"
        ? `<section class="pr-g"><h5>${esc(g.label)}</h5>${g.prompts.map(row).join("")}</section>`
        : `<details class="pr-g"><summary>${esc(g.label)}</summary>${g.prompts.map(row).join("")}</details>`).join("")}`;
  }
  function drawOne(p) {
    const text = buildPrompt(p, c), blanks = (text.match(/\[[^\]]+\]/g) || []).length;
    sheet.innerHTML = `<div class="pr-h"><button class="icon-btn" data-back aria-label="All prompts">${svg("chevronLeft")}</button><h2>${esc(p.label)}</h2><button class="icon-btn" data-x aria-label="Close">${svg("x")}</button></div>
      <div class="pr-step"><span class="pr-n">1</span><span>Send this to Claude${blanks ? `. Fill in the part${blanks === 1 ? "" : "s"} in [brackets] there` : ""}${p.mat && c.files.length ? ", and attach the files it names" : ""}.</span></div>
      <textarea class="field pr-text" aria-label="Prompt" spellcheck="false">${esc(text)}</textarea>
      <div class="pr-acts"><a class="pill-btn" data-claude href="${esc(claudeUrl(text))}" target="_blank" rel="noopener">${svg("sparkles")}Open in Claude</a><button class="pill-btn secondary" data-copy>${svg("copy")}Copy</button></div>
      <div class="pr-step"><span class="pr-n">2</span><span>Paste Claude's answer. It's saved as ${p.out === "questions" ? "practice questions" : `a ${OUT[p.out].toLowerCase()}`}${p.out === "questions" ? " you can practice with" : ""}.</span></div>
      <label>Title<input class="field" data-title value="${esc(titleFor(p, c))}"></label>
      <textarea class="field pr-ans" placeholder="Paste the answer here" aria-label="Claude's answer"></textarea>
      <span class="ap-err" data-err></span>
      <div class="acts"><span></span><button class="pill-btn" data-save>Save ${esc(OUT[p.out].toLowerCase())}</button></div>`;
    const ta = sheet.querySelector(".pr-text"), link = sheet.querySelector("[data-claude]");
    ta.addEventListener("input", () => { link.href = claudeUrl(ta.value); });
    link.addEventListener("click", async () => { await copyText(ta.value); if (toast) toast(ta.value.length > 6000 ? "Prompt copied. Paste it into the new chat." : "Opened in Claude. It's copied too."); });
    sheet.querySelector("[data-copy]").onclick = async () => { const ok = await copyText(ta.value); if (toast) toast(ok ? "Prompt copied" : "Couldn't copy. Select the text instead."); };
    sheet.querySelector("[data-save]").onclick = async () => {
      const body = sheet.querySelector(".pr-ans").value.trim(), err = sheet.querySelector("[data-err]");
      if (!body) { err.textContent = "Paste Claude's answer first."; sheet.querySelector(".pr-ans").focus(); return; }
      if (p.out === "questions" && !parseQuestions(body).length) { err.textContent = "No numbered questions found. Save it anyway as a note, or ask Claude to number them."; p = { ...p, out: "note" }; sheet.querySelector("[data-save]").textContent = "Save as a note"; return; }
      const id = await save({ kind: p.out, title: sheet.querySelector("[data-title]").value.trim() || titleFor(p, c), body });
      close();
      if (toast) toast(`${OUT[p.out]} saved`);
      if (onSaved) onSaved(id);
    };
  }
  sheet.addEventListener("click", e => {
    if (e.target.closest("[data-x]")) { close(); return; }
    if (e.target.closest("[data-back]")) { drawList(); return; }
    const b = e.target.closest("[data-p]");
    if (b) drawOne(GROUPS.flatMap(g => g.prompts).find(p => p.id === b.dataset.p));
  });
  drawList();
}
