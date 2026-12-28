// Deadline panel: tap a deadline and this slides in next to the list (on a phone, a sheet
// from the bottom). It's the place you work from for that one thing:
//   Open assignment  its link (Brightspace's, or one you paste here once)
//   Notes            a box you type in, saved on the deadline itself as `notes`
//   Help             a few prompts that fit the work; each opens Claude with your notes in it
//   Mark done        same as the check in the list
// Things that aren't for a class (frat dues, rent, errands) only get Notes and Mark done,
// plus their link if they have one.
//
//   openPanel(host, d, { slot, listId, onDone(d), onEdit(d), onClose(), toast })  → { id, update(d), close(), flush() }
// slot: where it sits on a wide screen (Deadlines puts it where the side column is).
import * as store from "../../store.js";
import { svg } from "../../icons.js";
import { openOutside } from "../kit.js";
import { dueLabel } from "./parse.js";

const APP = "deadlines";
/** "Tomorrow 9 PM" reads "due tomorrow 9 PM" in a sentence; dates stay as they are. */
const dueText = t => dueLabel(t).replace(/^(Today|Tomorrow|Tonight|Yesterday)\b/, w => w.toLowerCase());
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** What kind of work this is, from its title: "test" (exams, quizzes), "write" (papers, posts) or "work". */
export function kindOf(d) {
  const t = String((d && d.title) || "");
  if (d && d.type === "exam") return "test";
  if (/\b(exam|midterm|final|quiz|test)\b/i.test(t) && !/\bfinal\s+(project|paper|presentation|report|essay)\b/i.test(t)) return "test";
  if (/\b(essay|paper|report|reflection|discussion|post|response|draft|write|writing|journal|memo)\b/i.test(t)) return "write";
  return "work";
}

/** Is it schoolwork? A class on it, or in the School list. */
export const isSchool = (d, listId) => !!(d && d.course) || listId === "school";

const HELP = {
  test: [
    { id: "quiz", label: "Quiz me", icon: "circleHelp", ask: "Quiz me on what this covers, one question at a time. Wait for my answer before the next one, and tell me what I got wrong and why." },
    { id: "guide", label: "Make a study guide", icon: "notebook", ask: "Make me a short study guide for this: the main ideas, the formulas or terms I need, and the mistakes people usually make." },
  ],
  write: [
    { id: "outline", label: "Help me outline", icon: "listChecks", ask: "Help me outline this. Ask me a couple of questions about what I want to say first, then give me a simple outline I can write from." },
    { id: "draft", label: "Check my draft", icon: "fileText", ask: "I'll paste my draft next. Tell me the three biggest things to fix first, and don't rewrite it for me." },
  ],
  work: [
    { id: "stuck", label: "I'm stuck on something", icon: "circleHelp", ask: "I'm stuck. I'll tell you where in my next message. Help me get unstuck one step at a time, and don't give me the whole answer." },
    { id: "explain", label: "Explain the idea", icon: "sparkles", ask: "Explain the main idea behind this assignment simply, with one small example." },
  ],
};
export const helpFor = d => HELP[kindOf(d)];

/** The prompt Claude gets: what it is, when it's due, the link, your notes, the ask, and the class syllabus if you added one. */
export function helpPrompt(d, help, syllabus = null) {
  const lines = [`I'm working on "${d.title}"${d.course ? ` for ${d.course}` : ""}.${d.due ? ` It's due ${dueText(d.due)}.` : ""}`];
  if (d.url) lines.push(`Assignment link: ${d.url}`);
  if (d.notes && d.notes.trim()) lines.push("", "My notes so far:", d.notes.trim());
  lines.push("", help.ask);
  if (syllabus && syllabus.text) lines.push("", `My ${syllabus.course} syllabus:`, "", "<syllabus>", syllabus.text, "</syllabus>");
  return lines.join("\n");
}

const okUrl = s => { try { const u = new URL(String(s).trim()); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch (e) { return ""; } };

export function openPanel(host, d, { slot = null, listId = "", onDone, onEdit, onClose, toast }) {
  let cur = d, saveT = 0, closed = false;
  const phone = matchMedia("(max-width: 899px)").matches;
  const back = phone ? document.createElement("div") : null;
  const el = document.createElement("aside");
  el.className = "dl-panel"; el.setAttribute("aria-label", "Deadline");
  if (back) { back.className = "dl-pback"; back.appendChild(el); host.appendChild(back); back.addEventListener("click", e => { if (e.target === back) close(); }); }
  else (slot || host).appendChild(el);

  async function saveNotes() {
    clearTimeout(saveT); saveT = 0;
    const ta = el.querySelector(".dl-pnotes"); if (!ta) return;
    const notes = ta.value;
    const now = await store.get(APP, cur.id); if (!now) return;
    if ((now.notes || "") === notes) return;
    const next = { ...now }; if (notes.trim()) next.notes = notes; else delete next.notes;
    await store.put(APP, cur.id, next);
    cur = { id: cur.id, ...next };
    const hint = el.querySelector(".dl-psaved"); if (hint) hint.textContent = "Saved";
  }

  function paint() {
    const school = isSchool(cur, listId), helps = school ? helpFor(cur) : [];
    el.innerHTML = `
      <div class="dl-phead">
        <div class="dl-ptitle"><b>${esc(cur.title)}</b><span>${esc([cur.course, cur.due ? dueLabel(cur.due) : "No date"].filter(Boolean).join(" · "))}</span></div>
        <button class="icon-btn" data-p="edit" aria-label="Edit details" title="Edit details">${svg("pencil")}</button>
        <button class="icon-btn" data-p="close" aria-label="Close" title="Close">${svg("x")}</button>
      </div>
      ${cur.url ? `<button class="pill-btn dl-popen" data-p="open">${svg("externalLink")}${school ? "Open assignment" : "Open link"}</button>`
        : school ? `<form class="dl-plink" data-p="link"><input class="field" type="url" inputmode="url" placeholder="Paste the assignment link once" aria-label="Assignment link"><button class="pill-btn secondary" type="submit">Save</button></form>` : ""}
      <label class="dl-plabel">Notes<span class="dl-psaved"></span></label>
      <textarea class="field dl-pnotes" rows="6" placeholder="${school ? "What's left, what the prof said, where you got stuck…" : "Anything to remember"}">${esc(cur.notes || "")}</textarea>
      ${helps.length ? `<div class="dl-plabel">Help</div><div class="dl-phelp">${helps.map(h => `<button class="ak-ghost" data-help="${h.id}">${svg(h.icon)}<span>${esc(h.label)}</span></button>`).join("")}</div>` : ""}
      <button class="pill-btn ${cur.done ? "secondary" : ""} dl-pdone" data-p="done">${svg("check")}${cur.done ? "Mark not done" : "Mark done"}</button>`;
    const ta = el.querySelector(".dl-pnotes");
    ta.addEventListener("input", () => { el.querySelector(".dl-psaved").textContent = ""; clearTimeout(saveT); saveT = setTimeout(saveNotes, 500); });
    ta.addEventListener("blur", () => { if (saveT) saveNotes(); });
    const link = el.querySelector('[data-p="link"]');
    if (link) link.onsubmit = async e => {
      e.preventDefault();
      const url = okUrl(link.querySelector("input").value);
      if (!url) { toast && toast("That doesn't look like a link. Copy the whole address."); return; }
      const now = await store.get(APP, cur.id); if (!now) return;
      await store.put(APP, cur.id, { ...now, url });
      cur = { id: cur.id, ...now, url }; paint();
    };
  }

  el.addEventListener("click", async e => {
    const p = e.target.closest("[data-p]")?.dataset.p;
    if (p === "close") return close();
    if (p === "edit") { await saveNotes(); const d0 = cur; close(); return onEdit && onEdit(d0); }
    if (p === "open") return openOutside(cur.url);
    if (p === "done") { await saveNotes(); const d0 = cur; close(); return onDone && onDone(d0); }
    const h = e.target.closest("[data-help]");
    if (h) {
      await saveNotes();
      const help = helpFor(cur).find(x => x.id === h.dataset.help); if (!help) return;
      let syl = null;
      if (cur.course) try { const s = await import("../prompts/syllabi.js"); await s.loadSyllabi(); syl = s.syllabusOf(cur.course); } catch (err) { /* no syllabus */ }
      const { claudeUrl } = await import("../milestones/prompts.js");
      const text = helpPrompt(cur, help, syl), url = claudeUrl(text);
      if (url === "https://claude.ai/new") {   // too long for a link: copy it instead
        try { const { copyText } = await import("../milestones/workspace.js"); await copyText(text); toast && toast("Prompt copied. Paste it into the new chat."); } catch (err) { /* ignore */ }
      }
      openOutside(url);
    }
  });
  const onKey = e => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".dl-back")) close(); };
  document.addEventListener("keydown", onKey);

  function close() {
    if (closed) return; closed = true;
    if (saveT) saveNotes();
    document.removeEventListener("keydown", onKey);
    (back || el).remove();
    host.classList.remove("dl-panel-open");
    onClose && onClose();
  }
  /** A newer copy came in (sync, or a change from another app). Notes you're typing stay as they are. */
  function update(d2) {
    if (closed) return;
    if (!d2) return close();
    const a = document.activeElement, typing = el.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName);
    cur = { ...d2, ...(typing ? { notes: el.querySelector(".dl-pnotes").value } : {}) };
    if (!typing) paint();
  }

  host.classList.add("dl-panel-open");
  paint();
  if (!phone) setTimeout(() => el.querySelector(".dl-popen, .dl-plink input, .dl-pnotes")?.focus({ preventScroll: true }), 30);
  return { get id() { return cur.id; }, update, close, flush: saveNotes };
}
