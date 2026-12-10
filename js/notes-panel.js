// Notes panel: a study guide or practice questions from a milestone's workspace,
// shown beside your work (Whiteboard, PDF editor). On a phone it's a sheet at the
// bottom you can drag taller or shorter. An open doc reads like paper: a doc with two
// or more headings gets a Contents bar that jumps to any part, and practice questions
// show as a test with each answer covered until you tap it (marks save to the doc).
// In the Whiteboard on a wide screen it can also dock left or right, take half, float,
// shrink to its header or fill the board (see "window" below).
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
export function notesPanel({ host, panel, button, get, set, key, course, area }) {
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
          <div class="np-qm" role="group" aria-label="How did you do on question ${q.n}?"><button class="np-mk good" data-mark="good" data-key="${esc(q.key)}" aria-pressed="${m === "good"}">Got it</button><button class="np-mk shaky" data-mark="shaky" data-key="${esc(q.key)}" aria-pressed="${m === "shaky"}">Shaky</button><button class="np-mk noidea" data-mark="noidea" data-key="${esc(q.key)}" aria-pressed="${m === "noidea"}">No idea</button></div>`
        : `<button class="np-cover" data-reveal="${esc(q.key)}" aria-label="Show the answer to question ${q.n}"></button>`}
      </div></section>`;
    }).join("");
  }
  function examFoot(doc, qs) {
    const marks = doc.marks || {}, good = qs.filter(q => marks[q.key] === "good").length, shaky = qs.filter(q => marks[q.key] === "shaky").length, lost = qs.filter(q => marks[q.key] === "noidea").length;
    return `<div class="np-f"><span>${qs.length} questions${good ? ` · ${good} got it` : ""}${shaky ? ` · ${shaky} shaky` : ""}${lost ? ` · ${lost} no idea` : ""}</span>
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
    if (isMax()) drawToc(true);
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
    if (!isMax()) drawToc(false);
    b.scrollTo({ top: b.scrollTop + h.getBoundingClientRect().top - b.getBoundingClientRect().top - 10, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true });
  }
  panel.addEventListener("scroll", e => { if (e.target.classList && e.target.classList.contains("np-b")) markCurrent(); }, true);
  panel.addEventListener("keydown", e => {
    const nav = panel.querySelector(".np-toc");
    if (e.key === "Escape" && nav && !nav.hidden) { e.stopPropagation(); drawToc(false); panel.querySelector(".np-cbar").focus(); }
  });
  try { const h = localStorage.getItem(key); if (h) host.style.setProperty("--np-h", h); } catch (_) { /* ignore */ }

  /* ---------- window: on a wide screen (when the host passes area(), the board), the panel can dock
     right or left, take half, float anywhere, shrink to a one-line bar or fill the board. Every size
     and spot is measured from the board, so it never runs off it, and a docked panel stops above the
     drawing tools when they'd overlap. Saved per app in localStorage under key + "-win":
     { mode: "right" | "left" | "half" | "float" | "max", min: true while shrunk, prev: the mode to go
       back to from max, dw: docked width, x, y, w, h: the float box (board pixels) } ---------- */
  const WKEY = key + "-win", M = 14, MINW = 320, MINH = 220;
  let win = { mode: "right" }, geo = null, watched = null;
  try { win = { mode: "right", ...JSON.parse(localStorage.getItem(WKEY) || "{}") }; } catch (_) { /* ignore */ }
  const saveWin = () => { try { localStorage.setItem(WKEY, JSON.stringify(win)); } catch (_) { /* ignore */ } };
  const wide = () => !!area && !matchMedia(PHONE).matches;
  const isMax = () => wide() && win.mode === "max";
  function winButtons() {
    if (!area) return "";
    const b = (w, icon, label, on) => `<button class="icon-btn np-wb" data-win="${w}" aria-label="${label}" title="${label}"${on === undefined ? "" : ` aria-pressed="${on}"`}>${svg(icon)}</button>`;
    return `<span class="np-wc" role="group" aria-label="Panel size">${b("min", win.min ? "chevronDown" : "minus", win.min ? "Open it back up (Ctrl+.)" : "Minimize (Ctrl+.)")}${win.mode === "float" ? b("dock", "panelRight", "Dock to the side") : b("float", "popOut", "Float it: drag the top bar to move it")}${win.mode === "max" ? b("restore", "minimize2", "Back to the side", true) : b("max", "maximize2", "Maximize")}</span>`;
  }
  /** Where the panel goes, in board pixels: { x, y, w, h } (h null when shrunk to a bar). */
  function place(a) {
    const W = a.clientWidth, H = a.clientHeight, ar = a.getBoundingClientRect();
    const tools = a.querySelector(".wb-dock"), tr = tools && tools.getBoundingClientRect();
    // the lowest the panel's bottom can go without covering the tools, if it's above them
    const floor = (x, w) => tr && tr.width && x < tr.right - ar.left && x + w > tr.left - ar.left && tr.top - ar.top - 12 - M > 300 ? tr.top - ar.top - 12 : H - M;
    const m = win.mode, dw = Math.round(Math.min(Math.max(win.dw || Math.min(Math.max(innerWidth * 0.32, 380), 500), MINW), W * 0.65));
    if (m === "max") return { x: M, y: M, w: W - 2 * M, h: H - 2 * M };
    if (m === "float") {
      win.w = Math.round(Math.min(Math.max(win.w || 420, MINW), W - 2 * M));
      win.h = Math.round(Math.min(Math.max(win.h || 560, MINH), H - 2 * M));
      win.x = Math.round(Math.min(Math.max(win.x ?? W - win.w - 3 * M, 0), W - win.w));
      win.y = Math.round(Math.min(Math.max(win.y ?? M, 0), H - (win.min ? 56 : win.h)));
      // above the drawing tools it stops short of them instead of covering them
      const fl = floor(win.x, win.w), h = win.y + MINH <= fl - M ? Math.min(win.h, fl - win.y) : win.h;
      return { x: win.x, y: win.y, w: win.min ? Math.min(win.w, 340) : win.w, h: win.min ? null : h };
    }
    const w = win.min ? Math.min(340, dw) : m === "half" ? Math.round((W - 3 * M) / 2) : dw;
    const x = m === "left" ? M : W - M - w;
    return { x, y: M, w, h: win.min ? null : floor(x, w) - M };
  }
  function applyWin() {
    if (!area) return;
    const a = area(), on = wide() && !!a && !panel.hidden;
    if (a && watched !== a && "ResizeObserver" in window) { watched = a; new ResizeObserver(() => { if (!panel.hidden) applyWin(); }).observe(a); }
    const m = on ? win.mode : "";
    panel.dataset.win = m;
    panel.classList.toggle("np-max", m === "max");
    panel.classList.toggle("np-min", on && !!win.min && m !== "max");
    const st = panel.style;
    for (const p of ["left", "top", "width", "height"]) st[p] = "";
    for (const v of ["--wb-npr", "--wb-hintx", "--wb-hintw"]) host.style.removeProperty(v);
    geo = null;
    if (!on) return;
    const g = place(a); geo = g;
    st.left = a.offsetLeft + g.x + "px"; st.top = a.offsetTop + g.y + "px"; st.width = g.w + "px"; if (g.h != null) st.height = g.h + "px";
    // zoom, page arrows and the empty-board hint move to the open part of the board
    const W = a.clientWidth;
    if (m === "right" || m === "half") { host.style.setProperty("--wb-npr", W - g.x + 12 + "px"); host.style.setProperty("--wb-hintx", g.x / 2 + "px"); host.style.setProperty("--wb-hintw", g.x * 0.9 + "px"); }
    if (m === "left" && !win.min) { host.style.setProperty("--wb-hintx", (g.x + g.w + W) / 2 + "px"); host.style.setProperty("--wb-hintw", (W - g.x - g.w) * 0.9 + "px"); }
  }
  function setWin(patch) { Object.assign(win, patch); saveWin(); paint(); }
  addEventListener("resize", () => { if (panel.isConnected && !panel.hidden) applyWin(); });
  addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== "." || !panel.isConnected || panel.hidden || !wide() || isMax()) return;
    e.preventDefault(); setWin({ min: !win.min });
  });
  panel.addEventListener("click", e => {
    // tapping the title of the shrunk bar opens it back up
    if (win.min && wide() && e.target.closest(".np-h .np-t")) { e.stopPropagation(); setWin({ min: false }); return; }
    // only the size buttons: the panel itself also carries data-win (its mode)
    const w = e.target.closest("button[data-win]"); if (!w) return;
    e.stopPropagation();
    const a = area && area(); if (!a) return;
    if (w.dataset.win === "min") setWin({ min: !win.min });
    if (w.dataset.win === "float") { const W = a.clientWidth, H = a.clientHeight, h = Math.min(560, H - 2 * M - 40); setWin({ mode: "float", min: false, w: 420, h, x: W - 420 - 5 * M, y: M + 30 }); }
    if (w.dataset.win === "dock") setWin({ mode: "right", min: false });
    if (w.dataset.win === "max") setWin({ mode: "max", prev: win.mode, min: false });
    if (w.dataset.win === "restore") setWin({ mode: win.prev && win.prev !== "max" ? win.prev : "right" });
  }, true);

  // drag the top bar to move it. Push it against the left, right or top edge of the board to dock it
  // there (left, right, half); let go anywhere else and it floats. Edges resize it.
  const EDGE = 44;
  panel.addEventListener("pointerdown", e => {
    if (!wide() || e.button !== 0) return;
    const a = area(); if (!a || !geo) return;
    const edge = e.target.closest(".np-e");
    if (edge) { resize(e, a, edge.dataset.e); return; }
    if (!e.target.closest(".np-h") || e.target.closest("button,a,input") || isMax()) return;
    const ar = a.getBoundingClientRect(), r = panel.getBoundingClientRect();
    const fw = win.mode === "float" ? win.w : Math.min(420, geo.w), fh = win.mode === "float" ? win.h : Math.min(560, a.clientHeight - 2 * M - 40);
    const gx = Math.min(e.clientX - r.left, fw - 80), gy = e.clientY - r.top;
    const was = { ...win };
    let moved = false, zones = null, zone = null;
    const move = ev => {
      if (!moved) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
        moved = true; panel.classList.add("np-dragging");
        zones = document.createElement("div"); zones.className = "np-zones";
        zones.style.cssText = `left:${a.offsetLeft}px;top:${a.offsetTop}px;width:${a.clientWidth}px;height:${a.clientHeight}px`;
        zones.innerHTML = `<div data-z="left"><span>Dock left</span></div><div data-z="half"><span>Half and half</span></div><div data-z="right"><span>Dock right</span></div><p>Push it to an edge to dock it. Let go anywhere else and it floats.</p>`;
        panel.parentElement.appendChild(zones);
        Object.assign(win, { mode: "float", w: fw, h: fh });
      }
      const px = ev.clientX - ar.left, py = ev.clientY - ar.top;
      zone = px < EDGE ? "left" : px > a.clientWidth - EDGE ? "right" : py < EDGE ? "half" : null;
      for (const z of zones.querySelectorAll("[data-z]")) z.classList.toggle("on", z.dataset.z === zone);
      zones.classList.toggle("near", !!zone);
      win.x = px - gx; win.y = py - gy;
      applyWin();
    };
    const up = ev => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      if (!moved) return;
      panel.classList.remove("np-dragging"); zones.remove();
      if (ev.type === "pointercancel") { win = was; applyWin(); return; }
      setWin(zone ? { mode: zone } : { mode: "float" });
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    e.preventDefault();
  });
  function resize(e, a, edge) {
    const g0 = { ...geo }, m = win.mode;
    if (m === "float") Object.assign(win, { x: g0.x, y: g0.y, w: g0.w, h: g0.h });
    panel.classList.add("np-sizing");
    const move = ev => {
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (m === "float") {
        if (edge.includes("e")) win.w = g0.w + dx;
        if (edge.includes("w")) { const w = Math.max(MINW, g0.w - dx); win.x = g0.x + g0.w - w; win.w = w; }
        if (edge.includes("s")) win.h = g0.h + dy;
      } else if (m === "left") win.dw = g0.w + dx;
      else { win.dw = g0.w - dx; win.mode = "right"; }
      applyWin();
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      panel.classList.remove("np-sizing");
      if (geo && win.mode !== "float") win.dw = geo.w;
      saveWin(); paint();
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    e.preventDefault();
  }

  async function paint() {
    const st = get() || {}, open = !!st.ref;
    if (st !== lastFor) { lastFor = st; all = false; }   // another board or PDF: back to its own class
    host.classList.toggle("np-open", open); panel.hidden = !open;
    if (button) button.setAttribute("aria-pressed", String(open));
    if (!open) return;
    if (!notes) notes = await loadNotes();
    const doc = !list && st.doc && notes.docs.find(d => d.id === st.doc);
    const close = winButtons() + `<button class="icon-btn" data-np="close" aria-label="Close notes" title="Close">${svg("x")}</button>`;
    const grab = `<div class="np-grab" data-np="grab" aria-hidden="true"></div>`, grip = area ? `<span class="np-grip" aria-hidden="true"></span>` : "";
    const rz = area ? ["w", "e", "s", "sw", "se"].map(k => `<span class="np-e np-e-${k}" data-e="${k}" aria-hidden="true"></span>`).join("") : "";
    applyWin();
    panel.classList.toggle("np-paper", !!doc);
    if (doc) {
      const sub = [doc.kind === "file" ? "File" : KINDS[doc.kind] || "Note", doc.ms.title, doc.step].filter(Boolean).join(" · ");
      const isFile = doc.kind === "file";
      // repainting the same doc (marks saved, data synced) keeps your place in it
      const old = panel.querySelector(".np-b"), keep = shownDoc === doc.id && old ? old.scrollTop : 0;
      if (shownDoc !== doc.id) { shownDoc = doc.id; revealed = new Set(); showAll = false; }
      const qs = doc.kind === "questions" ? parseQuestions(doc.body) : [];
      panel.innerHTML = `${grab}<div class="np-h">${grip}<button class="icon-btn" data-np="list" aria-label="All notes" title="All notes">${svg("chevronLeft")}</button>
        <div class="np-t"><b>${esc(doc.title)}</b><span>${esc(sub)}</span></div>${close}</div>
        <button class="np-cbar" data-np="toc" aria-expanded="false" hidden></button>
        <div class="np-bw"><nav class="np-toc" aria-label="Contents" hidden></nav>
        <div class="np-b"><article class="fv-doc ws-md np-doc">${isFile ? `<p class="np-dim">Loading…</p>` : qs.length ? exam(doc, qs) : renderMd(doc.body || "") || `<p class="np-dim">Nothing written yet.</p>`}</article></div></div>
        ${qs.length ? examFoot(doc, qs) : ""}${rz}`;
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
      if (isMax() && parts.length) drawToc(true);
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
    panel.innerHTML = `${grab}<div class="np-h">${grip}<div class="np-t"><b>${only ? `${esc(cls)} notes` : "Notes"}</b><span>${only ? "Study materials for this board's class" : "Study guides, questions and notes from your milestones"}</span></div>${close}</div>
      <div class="np-b">${order.length ? order.map(mid => {
        const m = notes.ms.get(mid), l = groups.get(mid).sort(byOrder);
        const steps = m.steps || [], ring = steps.length ? steps.filter(s => s.done).length / steps.length : null;
        return `<div class="np-g"><h5><span class="np-gic">${appIcon("milestones", { ring })}</span><span class="np-gt">${esc(m.title)}</span><small>${esc([only ? "" : m.course, m.due ? shortDate(m.due) : ""].filter(Boolean).join(" · "))}</small></h5>${l.map(row).join("")}</div>`;
      }).join("") : `<p class="np-empty">${empty}</p>`}${quick}${swap}</div>${rz}`;
  }
  // shaky or no-idea marks keep the milestone's "Review N questions you missed" step in step, the way practice in Milestones does
  const reviewStep = doc => import("./apps/milestones/milestones.js").then(m => m.questionsMarked(doc)).catch(e => console.error(e));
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
      doc.marks = marks; await saveMarks(doc.id, marks); paint();
      reviewStep(doc); return;
    }
    if (a && a.dataset.np === "toc") { const nav = panel.querySelector(".np-toc"); drawToc(nav.hidden); return; }
    if (a && a.dataset.np === "answers") { showAll = !showAll; if (!showAll) revealed = new Set(); paint(); return; }
    if (a && a.dataset.np === "practice") {
      const doc = notes && notes.docs.find(x => x.id === shownDoc);
      if (doc) { const { openPractice } = await import("./apps/milestones/practice.js"); openPractice(doc, { onClose: () => { notes = null; paint(); reviewStep(doc); } }); }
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
