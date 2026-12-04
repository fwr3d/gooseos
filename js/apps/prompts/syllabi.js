// Class syllabi for Claude: one per class, added in the Prompts app (Syllabi tab), kept as text
// so every prompt for that class can carry it. Separate from Syllabus Scanner, which imports
// due dates; this only feeds prompts.
//
// Saved through the shared store as items of app "syllabi", one per class
// (id: the course code, lowercase, no spaces):
//   { course, name (the file's name, or "Pasted text"), text, at }
import * as store from "../../store.js";

const APP = "syllabi";
export const MAX_CHARS = 40000;   // a long syllabus is ~15k; past this it's cut so the prompt still fits
export const keyOf = course => String(course || "").replace(/\s+/g, "").toLowerCase();

// Prompts are put together synchronously, so the syllabi are read ahead into this cache.
const cache = new Map();
export async function loadSyllabi() {
  cache.clear();
  for (const r of await store.list(APP).catch(() => [])) if (r.data && r.data.text) cache.set(r.id, r.data);
  return [...cache.values()];
}
/** The saved syllabus for a class (after loadSyllabi), or null. */
export const syllabusOf = course => (keyOf(course) && cache.get(keyOf(course))) || null;

export async function saveSyllabus(course, { name, text }) {
  const data = { course: String(course).trim(), name: name || "Pasted text", text: String(text).trim().slice(0, MAX_CHARS), at: Date.now() };
  await store.put(APP, keyOf(course), data);
  cache.set(keyOf(course), data);
  return data;
}
export async function removeSyllabus(course) {
  await store.remove(APP, keyOf(course));
  cache.delete(keyOf(course));
}

/** The text of a dropped or picked file: PDFs are read on the device (the PDF reader Syllabus Scanner
 *  uses too), text files as they are. */
export async function fileText(file) {
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    const { pdfToText } = await import("../syllabus/pdftext.js");
    return pdfToText(file);
  }
  return file.text();
}

/** The lines a prompt ends with: the syllabus itself, marked off so Claude knows where it starts and stops. */
export function syllabusBlock(s) {
  return ["", `My ${s.course} syllabus:`, "", "<syllabus>", s.text, "</syllabus>"];
}

// read them in now and whenever one changes (here or synced from another PC)
loadSyllabi();
store.onChange(ch => { if (ch.app === APP) loadSyllabi(); });
