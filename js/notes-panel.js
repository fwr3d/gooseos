// Notes panel: a study guide or practice questions from a milestone's workspace,
// shown beside your work (Whiteboard, PDF editor). On a phone it's a sheet at the
// bottom you can drag taller or shorter. An open doc reads like paper: a doc with two
// or more headings gets a Contents bar that jumps to any part, and practice questions
// show as a test with each answer covered until you tap it (marks save to the doc).
//
// Each board or PDF keeps its own state, passed in through get()/set():
//   { doc: the doc id it was showing, ref: true while the panel is open }
// The docs are store app "docs" items owned by "milestones:<mid>[:<step id>]", plus
// markdown and text files attached to a milestone (id "file:<file id>", kind "file").
import * as store from "./store.js";
import * as files from "./files.js";
import { svg, appIcon } from "./icons.js";
import { renderMd, KINDS, parseQuestions, saveMarks } from "./apps/milestones/workspace.js";

const NOTE_FILE = /\.(md|markdown|txt)$/i;
const isNoteFile = f => /markdown|^text\/plain/i.test(f.type || "") || NOTE_FILE.test(f.name || "");
/** "b1_t2_domain_range.md" → "Domain range" (short codes like b1, t2, 03 up front are dropped) */
const fileTitle = n => {
  const base = String(n || "").replace(NOTE_FILE, "").replace(/[_-]+/g, " ").trim();
  const t = base.replace(/^(?:[a-z]?\d+[a-z]?\s+)+/i, "") || base;
  return t ? t[0].toUpperCase() + t.slice(1) : "Untitled";
};
/** Docs newest first, then files in name order (so t1, t2, … stay in sequence). */
const byOrder = (a, b) => (a.kind === "file") - (b.kind === "file")
  || (a.kind === "file" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : (b.updated || 0) - (a.updated || 0));
const textCache = new Map();
async function fileBody(d) {
  if (!textCache.has(d.fileId)) textCache.set(d.fileId, files.blob(d.fileId).then(b => b.text()).catch(e => { textCache.delete(d.fileId); throw e; }));
  return textCache.get(d.fileId);
}

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortDate = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const ICON = { note: "fileText", guide: "notebook", questions: "circleHelp" };
const PHONE = "(max-width: 899px)";

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./notes-panel.css", import.meta.url).href;
  document.head.appendChild(link);
}

/** Every milestone doc, with its milestone and step title. */
export async function loadNotes() {
  const [d, m, f] = await Promise.all([store.list("docs").catch(() => []), store.list("milestones").catch(() => []), files.list({ owner: "milestones" }).catch(() => [])]);
  const ms = new Map(m.filter(r => r.data && r.data.title).map(r => [r.id, r.data]));
  const place = owner => {
    const [, mid, sid] = String(owner).split(":"), mm = ms.get(mid);
    const step = mm && sid && (mm.steps || []).find(x => x.id === sid);
    return { ms: mm, mid, step: step ? step.title : "" };
  };
  const docs = [
    ...d.filter(r => r.data && String(r.data.owner || "").startsWith("milestones:")).map(r => ({ id: r.id, ...r.data, ...place(r.data.owner) })),
    ...f.filter(isNoteFile).map(x => ({ id: "file:" + x.id, fileId: x.id, kind: "file", title: fileTitle(x.name), name: x.name, updated: x.created, ...place(x.owner) })),
  ].filter(x => x.ms);
  return { docs, ms };
}

/**
 * host: the app's root element (gets class "np-open" while open, and the phone sheet height)
 * panel: an empty <aside> for the panel · button: the toggle button (aria-pressed)
 * get(): this board/PDF's { doc, ref } · set(patch): save changes to it
 * key: localStorage key for the phone sheet height
 * course(): the class code this board/PDF belongs to, if any. The list then shows only
 *   that class's milestones, with a button to see every class.
 */
const sameCourse = (a, b) => String(a || "").toUpperCase().replace(/\s+/g, "") === String(b || "").toUpperCase().replace(/\s+/g, "");
export function notesPanel({ host, panel, button, get, set, key, course }) {
  loadCss();
  let notes = null, list = false, all = false, lastFor = null;
  // the open doc: its id, which answers you've uncovered, whether all answers show, its parts
  let shownDoc = null, revealed = new Set(), showAll = false, parts = [];
  panel.classList.add("np"); panel.hidden = true; panel.setAttribute("aria-label", "Notes");

  /* ---------- practice questions as a paper test: answers covered until you tap ---------- */
  function exam(doc, qs) {
    const marks = doc.marks || {};
    return qs.map(q => {
      const open = showAll || revealed.has(q.key), m = marks[q.key];
      return `<section class="np-q1"><b class="np-qn1">${q.n}.</b><div class="np-qb">
        <div class="np-qt">${renderMd(q.q) || `<p>${esc(q.q)}</p>`}</div>
        ${open ? `<div class="np-qa">${q.a ? renderMd(q.a) : `<p class="np-dim">No answer written for this one. Check it yourself.</p>`}</div>
          <div class="np-qm" role="group" aria-label="How did you do on question ${q.n}?"><button class="np-mk good" data-mark="good" data-key="${esc(q.key)}" aria-pressed="${m === "good"}">Got it</button><button class="np-mk shaky" data-mark="shaky" data-key="${esc(q.key)}" aria-pressed="${m === "shaky"}">Shaky</button></div>`
        : `<button class="np-cover" data-reveal="${esc(q.key)}" aria-label="Show the answer to question ${q.n}"></button>`}
      </div></section>`;
    }).join("");
  }
  function examFoot(doc, qs) {
    const marks = doc.marks || {}, good = qs.filter(q => marks[q.key] === "good").length, shaky = qs.filter(q => marks[q.key] === "shaky").length;
    return `<div class="np-f"><span>${qs.length} questions${good ? ` · ${good} got it` : ""}${shaky ? ` · ${shaky} shaky` : ""}</span>
      <button class="np-fb" data-np="answers">${showAll ? "Cover answers" : "Show answers"}</button><button class="np-fb main" data-np="practice">One at a time</button></div>`;
  }

  /* ---------- contents: a doc with two or more headings gets a jump list ---------- */
  function buildContents(art) {
    const h2 = art.querySelectorAll("h2").length, h3 = art.querySelectorAll("h3").length;
    const top = h2 >= 2 ? "H2" : h3 >= 2 ? "H3" : "";
    parts = [];
    if (!top) return;
    const heads = [...art.querySelectorAll(top === "H2" ? "h2,h3" : "h3,h4")];
    heads.forEach((h, i) => {
      h.id = "np-s" + i;
      if (h.tagName === top) parts.push({ h, subs: [], words: 0 }); else if (parts.length) parts.at(-1).subs.push(h);
    });
    // reading time: words from each part's heading to the next part's
    let cur = -1;
    for (const el of art.querySelectorAll("p,li,pre,td,h2,h3,h4,h5")) {
      const i = parts.findIndex(p => p.h === el); if (i >= 0) { cur = i; continue; }
      if (cur >= 0 && !el.closest("li li")) parts[cur].words += (el.textContent.match(/\S+/g) || []).length;
    }
    const bar = panel.querySelector(".np-cbar"); bar.hidden = false;
    markCurrent();
  }
  const here = () => {
    const b = panel.querySelector(".np-b"); if (!b || !parts.length) return 0;
    const top = b.getBoundingClientRect().top + 24;
    let k = 0; parts.forEach((p, i) => { if (p.h.getBoundingClientRect().top <= top) k = i; });
    return k;
  };
  const partName = h => h.textContent.trim();
  function markCurrent() {
    const bar = panel.querySelector(".np-cbar"); if (!bar || !parts.length) return;
    const k = here();
    if (bar.dataset.k === String(k)) return; bar.dataset.k = k;
    bar.innerHTML = `${svg("list")}<span class="np-cl">Contents</span><b>${esc(partName(parts[k].h))}</b><span class="np-cn">${k + 1}/${parts.length}</span>${svg("chevronDown")}`;
  }
  function drawToc(open) {
    const nav = panel.querySelector(".np-toc"), bar = panel.querySelector(".np-cbar"); if (!nav) return;
    nav.hidden = !open; bar.setAttribute("aria-expanded", String(open)); bar.classList.toggle("on", open);
    if (!open) return;
    const k = here(), mins = w => Math.max(1, Math.round(w / 200));
    nav.innerHTML = `<div class="np-tl">Jump to</div>` + parts.map((p, i) => `<button class="np-tr ${i === k ? "on" : ""}" data-jump="${p.h.id}"><span class="np-tn">${i + 1}</span><span class="np-tt"><b>${esc(partName(p.h))}</b><small>${mins(p.words)} min read${p.subs.length ? ` · ${p.subs.length} part${p.subs.length > 1 ? "s" : ""}` : ""}</small></span>${i === k ? `<span class="np-th">You're here</span>` : ""}</button>`
      + (i === k ? p.subs.map(s => `<button class="np-ts" data-jump="${s.id}">${esc(partName(s))}</button>`).join("") : "")).join("");
    const on = nav.querySelector(".np-tr.on"); if (on) on.scrollIntoView({ block: "nearest" });
  }
  function jump(id) {
    const b = panel.querySelector(".np-b"), h = panel.querySelector("#" + CSS.escape(id)); if (!b || !h) return;
    drawToc(false);
    b.scrollTo({ top: b.scrollTop + h.getBoundingClientRect().top - b.getBoundingClientRect().top - 10, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true });
  }
  panel.addEventListener("scroll", e => { if (e.target.classList && e.target.classList.contains("np-b")) markCurrent(); }, true);
  panel.addEventListener("keydown", e => {
    const nav = panel.querySelector(".np-toc");
    if (e.key === "Escape" && nav && !nav.hidden) { e.stopPropagation(); drawToc(false); panel.querySelector(".np-cbar").focus(); }
  });
  try { const h = localStorage.getItem(key); if (h) host.style.setProperty("--np-h", h); } catch (_) { /* ignore */ }

  async function paint() {
    const st = get() || {}, open = !!st.ref;
    if (st !== lastFor) { lastFor = st; all = false; }   // another board or PDF: back to its own class
    host.classList.toggle("np-open", open); panel.hidden = !open;
    if (button) button.setAttribute("aria-pressed", String(open));
    if (!open) return;
    if (!notes) notes = await loadNotes();
    const doc = !list && st.doc && notes.docs.find(d => d.id === st.doc);
    const close = `<button class="icon-btn" data-np="close" aria-label="Close notes" title="Close">${svg("x")}</button>`;
    const grab = `<div class="np-grab" data-np="grab" aria-hidden="true"></div>`;
    panel.classList.toggle("np-paper", !!doc);
    if (doc) {
      const sub = [doc.kind === "file" ? "File" : KINDS[doc.kind] || "Note", doc.ms.title, doc.step].filter(Boolean).join(" · ");
      const isFile = doc.kind === "file";
      // repainting the same doc (marks saved, data synced) keeps your place in it
      const old = panel.querySelector(".np-b"), keep = shownDoc === doc.id && old ? old.scrollTop : 0;
      if (shownDoc !== doc.id) { shownDoc = doc.id; revealed = new Set(); showAll = false; }
      const qs = doc.kind === "questions" ? parseQuestions(doc.body) : [];
      panel.innerHTML = `${grab}<div class="np-h"><button class="icon-btn" data-np="list" aria-label="All notes" title="All notes">${svg("chevronLeft")}</button>
        <div class="np-t"><b>${esc(doc.title)}</b><span>${esc(sub)}</span></div>${close}</div>
        <button class="np-cbar" data-np="toc" aria-expanded="false" hidden></button>
        <div class="np-bw"><nav class="np-toc" aria-label="Contents" hidden></nav>
        <div class="np-b"><article class="fv-doc ws-md np-doc">${isFile ? `<p class="np-dim">Loading…</p>` : qs.length ? exam(doc, qs) : renderMd(doc.body || "") || `<p class="np-dim">Nothing written yet.</p>`}</article></div></div>
        ${qs.length ? examFoot(doc, qs) : ""}`;
      const art = panel.querySelector(".np-doc");
      if (isFile) {
        const want = doc.id;
        let html;
        try {
          const text = await fileBody(doc);
          html = /\.txt$/i.test(doc.name) ? `<pre class="np-pre">${esc(text)}</pre>` : renderMd(text) || `<p class="np-dim">This file is empty.</p>`;
        } catch (e) { html = `<p class="np-dim">Couldn't open this file. ${esc(files.errorText(e))}</p>`; }
        if (!art.isConnected || (get() || {}).doc !== want) return;
        art.innerHTML = html;
      }
      if (!qs.length) buildContents(art);
      panel.querySelector(".np-b").scrollTop = keep;
      return;
    }
    shownDoc = null;
    // every milestone that has docs, upcoming first, then the rest newest first
    const day = new Date().setHours(0, 0, 0, 0), groups = new Map();
    const cls = course ? course() : "", only = cls && !all;
    const others = cls ? notes.docs.filter(d => !sameCourse(d.ms.course, cls)).length : 0;
    for (const d of notes.docs) {
      if (only && !sameCourse(d.ms.course, cls)) continue;
      if (!groups.has(d.mid)) groups.set(d.mid, []); groups.get(d.mid).push(d);
    }
    const order = [...groups.keys()].sort((a, b) => {
      const A = notes.ms.get(a).due || 0, B = notes.ms.get(b).due || 0, ua = A >= day, ub = B >= day;
      return ua !== ub ? (ua ? -1 : 1) : ua ? A - B : B - A;
    });
    const row = d => `<button class="np-row ${d.id === st.doc ? "on" : ""}" data-doc="${esc(d.id)}"><span class="np-ric">${svg(ICON[d.kind] || "fileText")}</span>
      <span class="np-t"><b>${esc(d.title)}</b><span>${esc([d.kind === "file" ? "File" : KINDS[d.kind] || "Note", d.step].filter(Boolean).join(" · "))}</span></span></button>`;
    const empty = only ? `No notes for ${esc(cls)} yet. Add a study guide, practice questions or note files to a ${esc(cls)} milestone and they'll show up here.`
      : "No notes yet. Add a study guide or practice questions in a milestone's workspace and they'll show up here.";
    // quick notes typed during class (Schedule, Today) for this board's class, today
    let quick = "";
    if (cls) {
      try {
        const cl = await import("./apps/schedule/class.js");
        const qn = await cl.listNotes(cls, cl.dayKey());
        if (qn.length) quick = `<div class="np-q"><div class="np-ql"><span>From class today</span></div>${qn.map(n => `<div class="np-qn"><span class="np-qic">${appIcon("schedule")}</span><span>${esc(n.text)}<small>${new Date(n.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · quick note in Schedule</small></span></div>`).join("")}</div>`;
      } catch (e) { /* no schedule notes */ }
    }
    const swap = !cls ? "" : only ? (others ? `<button class="np-all" data-np="all">Show every class</button>` : "") : `<button class="np-all" data-np="mine">Only ${esc(cls)}</button>`;
    panel.innerHTML = `${grab}<div class="np-h"><div class="np-t"><b>${only ? `${esc(cls)} notes` : "Notes"}</b><span>${only ? "Study materials for this board's class" : "Study guides, questions and notes from your milestones"}</span></div>${close}</div>
      <div class="np-b">${order.length ? order.map(mid => {
        const m = notes.ms.get(mid), l = groups.get(mid).sort(byOrder);
        const steps = m.steps || [], ring = steps.length ? steps.filter(s => s.done).length / steps.length : null;
        return `<div class="np-g"><h5><span class="np-gic">${appIcon("milestones", { ring })}</span><span class="np-gt">${esc(m.title)}</span><small>${esc([only ? "" : m.course, m.due ? shortDate(m.due) : ""].filter(Boolean).join(" · "))}</small></h5>${l.map(row).join("")}</div>`;
      }).join("") : `<p class="np-empty">${empty}</p>`}${quick}${swap}</div>`;
  }
  async function toggle() { await set({ ref: !(get() || {}).ref }); paint(); }
  panel.addEventListener("click", async e => {
    const d = e.target.closest("[data-doc]"), a = e.target.closest("[data-np]");
    const j = e.target.closest("[data-jump]"); if (j) { jump(j.dataset.jump); return; }
    const r = e.target.closest("[data-reveal]");
    if (r) { revealed.add(r.dataset.reveal); paint(); return; }
    const mk = e.target.closest("[data-mark]");
    if (mk) {
      const doc = notes && notes.docs.find(x => x.id === shownDoc); if (!doc) return;
      const marks = { ...(doc.marks || {}) };
      if (marks[mk.dataset.key] === mk.dataset.mark) delete marks[mk.dataset.key]; else marks[mk.dataset.key] = mk.dataset.mark;
      doc.marks = marks; await saveMarks(doc.id, marks); paint(); return;
    }
    if (a && a.dataset.np === "toc") { const nav = panel.querySelector(".np-toc"); drawToc(nav.hidden); return; }
    if (a && a.dataset.np === "answers") { showAll = !showAll; if (!showAll) revealed = new Set(); paint(); return; }
    if (a && a.dataset.np === "practice") {
      const doc = notes && notes.docs.find(x => x.id === shownDoc);
      if (doc) { const { openPractice } = await import("./apps/milestones/practice.js"); openPractice(doc, { onClose: () => { notes = null; paint(); } }); }
      return;
    }
    if (d) { list = false; await set({ doc: d.dataset.doc }); await paint(); const b = panel.querySelector(".np-b"); if (b) b.scrollTop = 0; return; }
    if (!a) return;
    if (a.dataset.np === "list") { list = true; paint(); }
    if (a.dataset.np === "all" || a.dataset.np === "mine") { all = a.dataset.np === "all"; paint(); }
    if (a.dataset.np === "close") { await set({ ref: false }); paint(); }
  });
  // on a phone, drag the handle (or the header) to make the sheet taller or shorter
  panel.addEventListener("pointerdown", e => {
    if (!e.target.closest('[data-np="grab"]') && !(e.target.closest(".np-h") && !e.target.closest("button"))) return;
    if (!matchMedia(PHONE).matches) return;
    const y0 = e.clientY, h0 = panel.offsetHeight;
    const move = ev => host.style.setProperty("--np-h", Math.min(innerHeight * 0.9, Math.max(140, h0 + y0 - ev.clientY)) + "px");
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); try { localStorage.setItem(key, host.style.getPropertyValue("--np-h")); } catch (_) { /* ignore */ } };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
    e.preventDefault();
  });
  store.onChange(ch => {
    if ((ch.app === "docs" || ch.app === "milestones" || ch.app === "files") && notes) { notes = null; if (!panel.hidden) paint(); }
    else if (ch.app === "class-notes" && !panel.hidden) paint();
  });
  return {
    paint,
    toggle,
    /** Notes may have changed elsewhere: reload them next time. */
    refresh() { notes = null; list = false; return paint(); },
  };
}

/** The toggle button's inside, for a toolbar. */
export const notesButton = (cls = "") => `<button class="np-btn ${cls}" aria-pressed="false" title="Study guides, questions and notes from your milestones">${svg("notebook")}<span>Notes</span></button>`;
