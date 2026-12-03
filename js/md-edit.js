// Block editor for docs. The text is still plain markdown (what js/md.js draws); the editor
// shows it drawn, block by block, and turns a block back into text when you click it.
// Blocks are split by blank lines; code fences, graphs and $$ formulas stay one block.
//   const ed = mountEditor(host, text, { onChange })   ed.value() → markdown   ed.focus()
// Click a formula to edit it visually (MathLive, loaded only here). "/" on an empty block
// opens a menu of block kinds; Ctrl+M drops a formula in where you're typing.
import { renderMd, tex } from "./md.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let cssDone = false;
function addCss() {
  if (cssDone) return; cssDone = true;
  const l = document.createElement("link"); l.rel = "stylesheet"; l.href = new URL("./md-edit.css", import.meta.url).href;
  document.head.appendChild(l);
}

/* ---------- splitting text into blocks ---------- */
export function splitBlocks(src) {
  const lines = String(src ?? "").replace(/\r/g, "").split("\n"), out = [];
  let cur = [], fence = null, dollars = false;
  const push = () => { if (cur.length) { out.push(cur.join("\n")); cur = []; } };
  for (const l of lines) {
    if (fence) { cur.push(l); if (l.trim().startsWith(fence)) fence = null; continue; }
    if (dollars) { cur.push(l); if (/\$\$|\\\]/.test(l)) dollars = false; continue; }
    const f = l.match(/^\s*(`{3,}|~{3,})/);
    if (f) { cur.push(l); fence = f[1]; continue; }
    const d = l.match(/^\s*(\$\$|\\\[)(.*)$/);
    if (d) { cur.push(l); if (!d[2].includes(d[1] === "$$" ? "$$" : "\\]")) dollars = true; continue; }
    if (!l.trim()) { push(); continue; }
    cur.push(l);
  }
  push();
  return out;
}

/* ---------- where each formula sits in a block's text ---------- */
// Same delimiters md.js reads; code spans are skipped so a `$` in code isn't math.
const MATH = /(`+)[\s\S]*?\1|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?=[^\s$])([^$\n]+?)\$(?!\d)/g;
function mathSpans(src) {
  const fm = src.match(/^(\s*(`{3,}|~{3,})\s*(math|latex|tex)\b[^\n]*\n)([\s\S]*?)(\n\s*\2\s*)?$/i);
  if (fm) return [{ start: fm[1].length, end: fm[1].length + fm[4].length, tex: fm[4], wrap: ["", ""] }];
  // inside a steps block the formulas count too; other fences have none
  let base = 0, text = src;
  const fl = src.match(/^\s*(`{3,}|~{3,})\s*([\w-]*)[^\n]*\n?/);
  if (fl) { if (fl[2].toLowerCase() !== "steps") return []; base = fl[0].length; text = src.slice(base).replace(/\n?\s*(`{3,}|~{3,})\s*$/, ""); }
  const out = []; let m;
  MATH.lastIndex = 0;
  while ((m = MATH.exec(text))) {
    if (m[1]) continue;
    const k = m[2] != null ? 2 : m[3] != null ? 3 : m[4] != null ? 4 : 5;
    const open = ["", "", "$$", "\\[", "\\(", "$"][k], close = ["", "", "$$", "\\]", "\\)", "$"][k];
    out.push({ start: base + m.index, end: base + m.index + m[0].length, tex: m[k], wrap: [open, close] });
  }
  return out;
}

/* ---------- MathLive ---------- */
let mlP = null;
function loadMathLive() {
  if (!mlP) mlP = import("./vendor/mathlive/mathlive.min.mjs").then(m => {
    const MF = m.MathfieldElement || customElements.get("math-field");
    MF.fontsDirectory = new URL("./vendor/mathlive/fonts/", import.meta.url).href;
    MF.soundsDirectory = null;
    return m;
  }).catch(() => { mlP = null; return null; });
  return mlP;
}

// [shown, inserted]. #0 is where the selection goes, #? the next empty slot.
const TABS = {
  Basics: [["\\frac{a}{b}", "\\frac{#0}{#?}"], ["x^{n}", "#@^{#?}"], ["x_{i}", "#@_{#?}"], ["\\sqrt{x}", "\\sqrt{#0}"], ["\\sqrt[n]{x}", "\\sqrt[#?]{#0}"],
    ["|x|", "\\left|#0\\right|"], ["(x)", "\\left(#0\\right)"], ["\\pm", "\\pm"], ["\\times", "\\times"], ["\\div", "\\div"], ["\\cdot", "\\cdot"],
    ["\\le", "\\le"], ["\\ge", "\\ge"], ["\\ne", "\\ne"], ["\\approx", "\\approx"], ["\\infty", "\\infty"], ["\\pi", "\\pi"], ["\\degree", "^{\\circ}"]],
  Greek: ["alpha", "beta", "gamma", "delta", "epsilon", "theta", "lambda", "mu", "rho", "sigma", "tau", "phi", "omega", "Delta", "Sigma", "Phi", "Omega", "Theta"].map(g => [`\\${g}`, `\\${g}`]),
  Calculus: [["\\int_a^b", "\\int_{#?}^{#?}#0\\,dx"], ["\\int", "\\int #0\\,dx"], ["\\frac{d}{dx}", "\\frac{d}{dx}\\left(#0\\right)"], ["\\frac{dy}{dx}", "\\frac{dy}{dx}"],
    ["\\frac{\\partial}{\\partial x}", "\\frac{\\partial #0}{\\partial #?}"], ["\\lim", "\\lim_{#?\\to #?}#0"], ["\\sum", "\\sum_{#?}^{#?}#0"], ["\\prod", "\\prod_{#?}^{#?}#0"],
    ["f'(x)", "f'(x)"], ["\\to", "\\to"], ["e^{x}", "e^{#0}"], ["\\ln", "\\ln\\left(#0\\right)"], ["\\log_b", "\\log_{#?}\\left(#0\\right)"], ["\\sin", "\\sin"], ["\\cos", "\\cos"], ["\\tan", "\\tan"]],
  Sets: [["\\in", "\\in"], ["\\notin", "\\notin"], ["\\subseteq", "\\subseteq"], ["\\subset", "\\subset"], ["\\cup", "\\cup"], ["\\cap", "\\cap"], ["\\emptyset", "\\emptyset"],
    ["\\mathbb{R}", "\\mathbb{R}"], ["\\mathbb{Z}", "\\mathbb{Z}"], ["\\mathbb{N}", "\\mathbb{N}"], ["\\forall", "\\forall"], ["\\exists", "\\exists"], ["\\neg", "\\neg"],
    ["\\land", "\\land"], ["\\lor", "\\lor"], ["\\implies", "\\implies"], ["\\iff", "\\iff"], ["\\{x\\}", "\\left\\{#0\\right\\}"]],
  Matrix: [["\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}", "\\begin{pmatrix}#0&#?\\\\#?&#?\\end{pmatrix}"],
    ["\\begin{pmatrix}a&b&c\\\\d&e&f\\\\g&h&i\\end{pmatrix}", "\\begin{pmatrix}#0&#?&#?\\\\#?&#?&#?\\\\#?&#?&#?\\end{pmatrix}"],
    ["\\begin{pmatrix}x\\\\y\\end{pmatrix}", "\\begin{pmatrix}#0\\\\#?\\end{pmatrix}"], ["\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}", "\\begin{vmatrix}#0&#?\\\\#?&#?\\end{vmatrix}"],
    ["\\begin{cases}a\\\\b\\end{cases}", "\\begin{cases}#0 & #?\\\\#? & #?\\end{cases}"], ["\\vec{v}", "\\vec{#0}"], ["\\hat{x}", "\\hat{#0}"], ["\\bar{x}", "\\bar{#0}"], ["A^{T}", "#@^{T}"], ["A^{-1}", "#@^{-1}"]],
};

/** The formula editor, put in the page right after `after`. done(tex) or done(null) to remove; cancel() leaves it. */
function openMath(after, texSrc, { display, onDone, onCancel, onDelete }) {
  document.querySelectorAll(".me-math").forEach(p => p._cancel && p._cancel());
  const box = document.createElement("div"); box.className = "me-math";
  box.innerHTML = `<div class="me-math-tabs" role="tablist">${Object.keys(TABS).map((t, i) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${!i}">${t}</button>`).join("")}</div>
    <div class="me-math-keys ws-md"></div>
    <div class="me-math-field"><span class="me-math-wait">Loading the equation editor…</span></div>
    <div class="me-math-src"><span>LaTeX</span><input spellcheck="false" autocomplete="off" aria-label="LaTeX" value="${esc(texSrc)}"></div>
    <div class="me-math-acts">${onDelete ? `<button type="button" class="me-del" data-a="del">Delete</button>` : ""}<span></span>
      <button type="button" class="pill-btn secondary" data-a="cancel">Cancel</button><button type="button" class="pill-btn" data-a="done">Done</button></div>`;
  after.after(box);
  const keys = box.querySelector(".me-math-keys"), src = box.querySelector(".me-math-src input"), fieldBox = box.querySelector(".me-math-field");
  let mf = null, preview = null;
  const value = () => (mf ? mf.value : src.value).trim();
  const drawKeys = t => { keys.innerHTML = TABS[t].map(([show, ins], i) => `<button type="button" data-k="${i}" title="${esc(ins.replace(/#[0?@]/g, "□"))}">${tex(show)}</button>`).join(""); keys.dataset.tab = t; };
  drawKeys("Basics");
  box.querySelector(".me-math-tabs").addEventListener("click", e => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    box.querySelectorAll("[data-tab]").forEach(x => x.setAttribute("aria-selected", x === b)); drawKeys(b.dataset.tab);
  });
  keys.addEventListener("mousedown", e => e.preventDefault());   // keep the caret in the field
  keys.addEventListener("click", e => {
    const b = e.target.closest("[data-k]"); if (!b) return;
    const ins = TABS[keys.dataset.tab][+b.dataset.k][1];
    if (mf) { mf.executeCommand(["insert", ins, { selectionMode: "placeholder" }]); mf.focus(); src.value = mf.value; }
    else { const at = src.selectionStart ?? src.value.length; src.value = src.value.slice(0, at) + ins.replace(/#@/g, "").replace(/#[0?]/g, "") + src.value.slice(src.selectionEnd ?? at); src.focus(); drawPreview(); }
  });
  const drawPreview = () => { if (preview) preview.innerHTML = src.value.trim() ? tex(src.value, true) : `<span class="me-math-wait">Type LaTeX below</span>`; };
  src.addEventListener("input", () => { if (mf) mf.value = src.value; else drawPreview(); });
  loadMathLive().then(m => {
    if (!box.isConnected) return;
    if (!m) { fieldBox.innerHTML = `<div class="me-math-prev ws-md"></div>`; preview = fieldBox.firstChild; drawPreview(); src.focus(); return; }
    mf = document.createElement("math-field");
    mf.setAttribute("math-virtual-keyboard-policy", "auto");
    fieldBox.innerHTML = ""; fieldBox.appendChild(mf);
    mf.value = texSrc;
    mf.addEventListener("input", () => { src.value = mf.value; });
    mf.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish("done"); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish("cancel"); }
    });
    requestAnimationFrame(() => mf.focus());
  });
  src.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); finish("done"); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish("cancel"); }
  });
  const finish = a => {
    if (!box.isConnected) return;
    const v = value(); box.remove();
    if (a === "done") onDone(v);
    else if (a === "del") onDelete();
    else onCancel && onCancel();
  };
  box._cancel = () => finish("cancel");
  box.querySelector(".me-math-acts").addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (b) finish(b.dataset.a); });
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  return box;
}

/* ---------- the / menu ---------- */
const KINDS = [
  { k: "eq", label: "Equation", hint: "A formula on its own line", text: "$$\n$$" },
  { k: "plot", label: "Graph", hint: "Functions with sliders", text: "```plot\ny = a*sin(x)\na = 1 from 0 to 3\nx from -2pi to 2pi\n```" },
  { k: "table", label: "Table", hint: "Rows and columns", text: "| Term | Meaning |\n|---|---|\n|  |  |" },
  { k: "steps", label: "Steps", hint: "A worked example, one step at a time", text: "```steps\n1. First step\n2. Next step\n3. Answer\n```" },
  { k: "check", label: "Checklist", hint: "Things to tick off", text: "- [ ] " },
  { k: "tip", label: "Callout", hint: "A tip or a warning", text: "> [!tip]\n> " },
  { k: "h", label: "Heading", hint: "A section title", text: "## " },
  { k: "code", label: "Code", hint: "With a copy button", text: "```\n\n```" },
];

/* ---------- the editor ---------- */
export function mountEditor(host, text, { onChange, placeholder = "Type, paste, or press / for a formula, graph or table." } = {}) {
  addCss();
  let blocks = splitBlocks(text);
  host.classList.add("me");
  host.innerHTML = `<div class="me-doc ws-md"></div>
    <button type="button" class="me-add" data-add>${placeholder}</button>
    <p class="me-cheat"><b>Just type:</b> <code>x^2</code> <code>x_1</code> <code>sqrt(x)</code> <code>-&gt;</code> <code>&lt;=</code> · <code>$…$</code> for a formula · <code>/</code> for blocks · <kbd>Ctrl</kbd>+<kbd>M</kbd> formula · click a formula to edit it</p>`;
  const doc = host.querySelector(".me-doc");
  let editing = -1, ta = null, menu = null;
  const changed = () => onChange && onChange(value());
  const value = () => { if (ta) blocks[editing] = ta.value; return blocks.map(b => b.replace(/\s+$/, "")).filter(b => b.trim()).join("\n\n"); };

  const draw = () => {
    doc.innerHTML = blocks.map((b, i) => `<div class="me-b${b.trim() ? "" : " empty"}" data-i="${i}"><button type="button" class="me-edit" data-edit aria-label="Edit as text" title="Edit as text">Edit</button>${renderMd(b, { checks: true }) || `<p class="me-ph">Empty</p>`}</div>`).join("");
    host.querySelector(".me-add").hidden = false;
  };
  const blockEl = i => doc.querySelector(`.me-b[data-i="${i}"]`);
  const size = () => { if (ta) { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; } };

  // turn block i into text; caret at "start", "end" or a number
  function edit(i, caret = "end") {
    if (editing >= 0) commit();
    if (i < 0 || i >= blocks.length) return;
    editing = i;
    const el = blockEl(i);
    el.className = "me-b on"; el.innerHTML = "";
    ta = document.createElement("textarea"); ta.className = "me-ta"; ta.spellcheck = true; ta.value = blocks[i];
    ta.setAttribute("aria-label", "Block text");
    el.appendChild(ta);
    size();
    ta.focus();
    const at = caret === "start" ? 0 : caret === "end" ? ta.value.length : caret;
    ta.setSelectionRange(at, at);
    ta.addEventListener("input", onInput);
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("blur", () => setTimeout(() => {
      if (!ta || document.activeElement === ta || host.querySelector(".me-math") || (menu && menu.contains(document.activeElement))) return;
      commit();
    }, 120));
  }
  // back to drawn; pasted text with blank lines becomes several blocks
  function commit() {
    if (editing < 0 || !ta) return;
    const i = editing, parts = splitBlocks(ta.value);
    blocks.splice(i, 1, ...parts);
    editing = -1; ta = null; closeMenu();
    draw(); changed();
  }
  function onInput() {
    size();
    if (ta.value === "/") openMenu(); else if (menu && !ta.value.startsWith("/")) closeMenu();
    else if (menu) filterMenu(ta.value.slice(1));
  }
  function onKey(e) {
    const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
    if (menu) {
      const items = [...menu.querySelectorAll("button:not([hidden])")], cur = items.indexOf(menu.querySelector(".on"));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = items[(cur + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]; items.forEach(x => x.classList.toggle("on", x === n)); return; }
      if (e.key === "Enter" && items.length) { e.preventDefault(); pick((items[cur] || items[0]).dataset.k); return; }
      if (e.key === "Escape") { e.preventDefault(); closeMenu(); return; }
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === "m" || e.key === "M")) { e.preventDefault(); inlineMath(); return; }
    if (e.key === "Escape") { e.preventDefault(); commit(); return; }
    if (e.key === "ArrowUp" && s === 0 && en === 0 && editing > 0) { e.preventDefault(); edit(editing - 1, "end"); return; }
    if (e.key === "ArrowDown" && s === v.length && editing < blocks.length - 1) { e.preventDefault(); edit(editing + 1, "start"); return; }
    if (e.key === "Backspace" && !v && blocks.length > 1) {
      e.preventDefault(); const i = editing; ta = null; editing = -1; blocks.splice(i, 1); draw(); changed();
      edit(Math.max(0, i - 1), "end"); return;
    }
    // Enter on an empty last line ends the block (not inside a fence or a $$ formula)
    if (e.key === "Enter" && !e.shiftKey && s === en && s === v.length && /\n$/.test(v) && !openFence(v)) {
      e.preventDefault(); ta.value = v.replace(/\n+$/, ""); newBlockAfter(editing); return;
    }
  }
  const openFence = v => { const f = v.match(/^\s*(`{3,}|~{3,}|\$\$)/); if (!f) return false; const rest = v.slice(v.indexOf(f[1]) + f[1].length); return !rest.includes(f[1]); };
  function newBlockAfter(i, textIn = "") {
    if (ta) blocks[editing] = ta.value;
    const at = i + 1; blocks.splice(at, 0, textIn);
    editing = -1; ta = null; draw(); edit(at, "end");
  }

  // / menu
  function openMenu() {
    closeMenu();
    menu = document.createElement("div"); menu.className = "me-menu"; menu.setAttribute("role", "menu");
    menu.innerHTML = KINDS.map((k, i) => `<button type="button" role="menuitem" data-k="${k.k}" class="${i ? "" : "on"}"><b>${k.label}</b><span>${k.hint}</span></button>`).join("");
    menu.addEventListener("mousedown", e => e.preventDefault());
    menu.addEventListener("click", e => { const b = e.target.closest("[data-k]"); if (b) pick(b.dataset.k); });
    blockEl(editing).appendChild(menu);
  }
  function filterMenu(q) {
    q = q.toLowerCase(); let first = null;
    menu.querySelectorAll("button").forEach(b => { const hit = !q || b.textContent.toLowerCase().includes(q); b.hidden = !hit; b.classList.remove("on"); if (hit && !first) first = b; });
    if (first) first.classList.add("on");
  }
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function pick(k) {
    const kind = KINDS.find(x => x.k === k); if (!kind || !ta) return;
    closeMenu();
    const i = editing;
    if (k === "eq") {
      blocks[i] = ""; ta.value = "";
      const el = blockEl(i); el.style.display = "none";
      openMath(el, "", {
        display: true,
        onDone: v => { ta = null; editing = -1; if (v) blocks[i] = `$$\n${v}\n$$`; else blocks.splice(i, 1); if (!blocks.length) blocks.push(""); draw(); changed(); },
        onCancel: () => { ta = null; editing = -1; blocks.splice(i, 1); if (!blocks.length) blocks.push(""); draw(); },
      });
      return;
    }
    ta.value = kind.text; size(); ta.focus();
    // put the caret where you'd type next
    const at = k === "code" ? 4 : k === "plot" ? 8 : k === "steps" ? 12 : kind.text.length;
    ta.setSelectionRange(at, k === "plot" ? 20 : k === "steps" ? 22 : at);
  }
  // Ctrl+M: a formula where the caret is
  function inlineMath() {
    const i = editing, s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en), keep = ta.value;
    const el = blockEl(i);
    openMath(el, sel, {
      onDone: v => {
        if (!v) { edit(i, s); return; }
        const pre = s && /\S/.test(keep[s - 1]) ? " " : "", ins = `${pre}$${v}$`;
        ta = null; editing = -1; blocks[i] = keep.slice(0, s) + ins + keep.slice(en); draw(); edit(i, s + ins.length); changed();
      },
      onCancel: () => { if (ta) ta.focus(); },
    });
  }

  // click a drawn formula: edit it visually
  function editFormula(i, k) {
    const src = blocks[i], spans = mathSpans(src), sp = spans[k]; if (!sp) return edit(i);
    const el = blockEl(i);
    el.classList.add("me-sel");
    const done = () => el.classList.remove("me-sel");
    openMath(el, sp.tex.trim(), {
      display: sp.wrap[0] === "$$" || sp.wrap[0] === "\\[" || sp.wrap[0] === "",
      onDone: v => { done(); if (!v) return; blocks[i] = src.slice(0, sp.start) + sp.wrap[0] + (sp.wrap[0] === "$$" && /\n/.test(src.slice(sp.start, sp.end)) ? `\n${v}\n` : v) + sp.wrap[1] + src.slice(sp.end); draw(); changed(); },
      onCancel: done,
      onDelete: () => { blocks[i] = (src.slice(0, sp.start) + src.slice(sp.end)).replace(/[ \t]{2,}/g, " "); if (!blocks[i].trim()) blocks.splice(i, 1); if (!blocks.length) blocks.push(""); draw(); changed(); },
    });
  }

  doc.addEventListener("click", e => {
    const b = e.target.closest(".me-b"); if (!b || b.classList.contains("on")) return;
    let i = +b.dataset.i;
    const wantEdit = !!e.target.closest("[data-edit]"), f = !wantEdit && !e.target.closest(".md-plot") && e.target.closest("[data-tex]");
    const k = f ? [...b.querySelectorAll("[data-tex]")].filter(x => !x.closest(".md-plot")).indexOf(f) : -1;
    if (!wantEdit && !f) {
      // things that work in place: graphs, step buttons, copy, links, checkboxes
      if (e.target.closest(".md-plot,.md-step-more,[data-copy],a,input,label")) return;
      if (String(getSelection()).length) return;   // selecting text to copy
    }
    // finish the block being typed in first; it may have become several blocks
    if (editing >= 0) { const before = blocks.length, was = editing; commit(); if (was < i) i += blocks.length - before; }
    if (f && k >= 0) editFormula(i, k); else edit(i);
  });
  // ticking a box in a drawn checklist
  doc.addEventListener("change", e => {
    const box = e.target.closest("input[data-ln]"); if (!box) return;
    const i = +box.closest(".me-b").dataset.i, lines = blocks[i].split("\n"), n = +box.dataset.ln;
    if (lines[n] == null) return;
    lines[n] = lines[n].replace(/\[([ xX])\]/, box.checked ? "[x]" : "[ ]");
    blocks[i] = lines.join("\n"); box.closest("li").classList.toggle("done", box.checked); changed();
  });
  host.querySelector(".me-add").addEventListener("click", () => {
    if (blocks.length && !blocks[blocks.length - 1].trim()) return edit(blocks.length - 1);
    newBlockAfter(blocks.length - 1);
  });

  if (!blocks.length) blocks.push("");
  draw();
  return {
    value,
    focus() { edit(blocks.length - 1, "end"); },
    set(t) { editing = -1; ta = null; blocks = splitBlocks(t); if (!blocks.length) blocks.push(""); draw(); },
  };
}
