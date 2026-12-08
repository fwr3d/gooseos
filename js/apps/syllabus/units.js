// Exam units from your AI: Syllabus Scanner copies a prompt with the whole syllabus, the AI
// reads it and answers with a short block, and you paste that block back in. Each exam's
// units then become its review steps in Milestones ("Review Tuples").
//
// The block the AI sends back:
//   GOOSEOS UNITS
//   course: CS 18000
//   exam: Midterm 1 | 2026-02-24
//   Lists
//   Tuples (heavy)
//
// Saved through the shared store as items of app "exam-units", one per class (id: the course code,
// lowercase, no spaces):
//   { course, exams: [{ title, date (ms, noon that day), units: ["Lists", "Tuples (heavy)"] }], at }
import * as store from "../../store.js";

const APP = "exam-units";
const keyOf = course => String(course || "").replace(/\s+/g, "").toLowerCase();
const day = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** The prompt: the syllabus, the exams the scanner found (so the dates line up), and the exact answer format. */
export function unitsPrompt({ course, text, exams = [] }) {
  const found = exams.length ? ["", "These are the exams I already have, so use the same dates:", ...exams.map(e => `- ${e.title}: ${day(e.due)}`)] : [];
  return [
    `Here is the syllabus for ${course || "my class"}. Find every exam in it (midterms, finals and tests, not quizzes) and the units or topics each one covers, in the order they're taught.`,
    ...found,
    "",
    "Answer with only this block, in a code block, and nothing else:",
    "",
    "GOOSEOS UNITS",
    `course: ${course || "<course code>"}`,
    "exam: <exam name> | <YYYY-MM-DD>",
    "<unit>",
    "<unit>",
    "exam: <next exam name> | <YYYY-MM-DD>",
    "<unit>",
    "",
    "Rules:",
    "- One unit per line, 2 to 5 words each, named the way the class names it. No numbers or bullets.",
    "- Each exam gets the units taught since the exam before it. If a final covers everything, list the main units of the whole course, 10 at most.",
    '- After a unit that is big or hard, add " (heavy)". After a small or easy one, add " (light)".',
    "- If an exam covers several chapters or modules, put a line like \"# Chapter name\" before each chapter's units.",
    "- If you can't tell what an exam covers, give your best guess from the schedule.",
    "",
    "The syllabus:",
    "",
    String(text || "").trim(),
  ].join("\n");
}

/** Read a pasted answer. Fences, bullets and blank lines are fine. → { course, exams: [{ title, date, units }] } */
export function parseUnits(text, course = "") {
  const exams = [];
  let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || /^`{3}/.test(l) || /^gooseos units$/i.test(l)) continue;
    let m;
    if ((m = l.match(/^course\s*:\s*(.+)$/i))) { if (!/^</.test(m[1])) course = m[1].trim(); continue; }
    if ((m = l.match(/^exam\s*:\s*(.+?)\s*\|\s*(\d{4})-(\d{1,2})-(\d{1,2})/i))) {
      cur = { title: m[1].trim(), date: +new Date(+m[2], +m[3] - 1, +m[4], 12), units: [] };
      exams.push(cur); continue;
    }
    const u = l.replace(/^[-•*\d.)\s]+/, "").trim();
    if (cur && u && !cur.units.some(x => x.toLowerCase() === u.toLowerCase())) cur.units.push(u);
  }
  return { course, exams: exams.filter(e => e.units.length) };
}

export async function saveUnits({ course, exams }) {
  if (!keyOf(course) || !exams.length) return false;
  await store.put(APP, keyOf(course), { course, exams, at: Date.now() });
  return true;
}

/** Units your AI gave for the exam on this class closest to `due` (within 3 days), as unit lines, or null. */
export async function aiUnitsFor(course, due) {
  if (!keyOf(course) || !due) return null;
  const row = await store.get(APP, keyOf(course)).catch(() => null);
  const near = (row && row.exams || []).filter(e => Math.abs(e.date - due) <= 3 * 864e5)
    .sort((a, b) => Math.abs(a.date - due) - Math.abs(b.date - due))[0];
  return near ? near.units : null;
}
