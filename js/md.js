// Markdown for docs: study guides, notes, and the files that come back from the Prompts app.
// Headings, lists (nested), checklists, tables, quotes and callouts (> [!tip]), code,
// math ($…$, $$…$$, \(…\), \[…\]) drawn by KaTeX as MathML, plain-typed math
// (x^2, x_1, ->, <=, sqrt(x)), ```plot graphs (js/plot.js) and ```steps you reveal one at a time.
// Everything is escaped first; only these tags are added back.
//
// renderMd(src, { checks }) returns HTML. With checks, checklist boxes can be ticked:
// wireChecks(el, src, save) saves the ticked text back.
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- math ---------- */
let katex = null, katexP = null;
/** KaTeX loads on its own the first time a doc has math (and once at start, when the app is idle). */
export function loadKatex() {
  if (!katexP) katexP = import("./vendor/katex/katex.mjs").then(m => { katex = m.default; hydrate(document); return katex; }).catch(() => { katexP = null; return null; });
  return katexP;
}
/** One formula as MathML. Until KaTeX is here, a placeholder that fills in when it is. */
export function tex(src, display = false) {
  src = String(src).trim();
  const wrap = h => display ? `<div class="md-eq" data-tex="${esc(src)}">${h}</div>` : `<span class="md-m" data-tex="${esc(src)}">${h}</span>`;
  if (katex) {
    try {
      const h = katex.renderToString(src, { displayMode: display, output: "mathml", throwOnError: false, strict: "ignore", trust: false, maxExpand: 300, maxSize: 20 });
      // f' comes out as a superscript prime, which browsers lift twice; the prime glyph already sits high
      const primes = h.replace(/<msup>(<mi[^>]*>[^<]*<\/mi>)(?:<mrow>)?((?:<mo[^>]*>[′″‴]+<\/mo>)+)(?:<\/mrow>)?<\/msup>/g,
        (_, base, ps) => base + `<mo lspace="0em" rspace="0em">${ps.replace(/<[^>]+>/g, "")}</mo>`);
      return wrap(primes);
    }
    catch (e) { return wrap(`<code>${esc(src)}</code>`); }
  }
  loadKatex();
  return wrap(`<span class="md-tex">${esc(src)}</span>`);
}
/** Fill in formulas drawn before KaTeX arrived, and graphs not started yet. */
export function hydrate(root) {
  if (!root || !root.querySelectorAll) return;
  if (katex) root.querySelectorAll(".md-tex").forEach(el => {
    const box = el.closest("[data-tex]"); if (!box) return;
    box.outerHTML = tex(box.dataset.tex, box.classList.contains("md-eq"));
  });
  const plots = root.querySelectorAll(".md-plot:not([data-on])");
  if (plots.length) import("./plot.js").then(m => plots.forEach(el => m.mountPlot(el)));
}
// docs are put on the page as HTML strings in many places, so watch for them arriving
if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
  let q = null;
  new MutationObserver(list => {
    for (const r of list) for (const n of r.addedNodes) if (n.nodeType === 1 && (n.matches(".md-plot,.md-tex") || n.querySelector(".md-plot:not([data-on]),.md-tex"))) {
      clearTimeout(q); q = setTimeout(() => hydrate(document), 0); return;
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
}

/* ---------- inline ---------- */
const PAIRS = [[/-&gt;/g, "→"], [/&lt;-(?!-)/g, "←"], [/=&gt;/g, "⇒"], [/&lt;=/g, "≤"], [/&gt;=/g, "≥"], [/!=/g, "≠"], [/\+\/-/g, "±"]];
/** Math typed as plain text: x^2, e^(x+1), x^{n+1}, x_1, ->, sqrt(x). Runs on escaped text. */
function plainMath(s) {
  s = s.replace(/([\w)\]])\^(\{([^{}]+)\}|\(([^()]+)\)|-?[\w.]+)/g, (m, b, all, br, pa) => `${b}<sup>${br ?? pa ?? all}</sup>`);
  s = s.replace(/\b([A-Za-z])_(\{([^{}]+)\}|\d+|[a-z]\b)/g, (m, b, all, br) => `${b}<sub>${br ?? all}</sub>`);
  s = s.replace(/\bsqrt\(([^()]+)\)/g, "√<span class=\"md-rad\">$1</span>");
  for (const [re, to] of PAIRS) s = s.replace(re, to);
  return s;
}
/** One line of text: code, math, links, bold, italics, strikethrough, plain-typed math. */
export function inline(raw) {
  const keep = [], put = h => `\u0000${keep.push(h) - 1}\u0000`;
  let s = String(raw)
    .replace(/`([^`]+)`/g, (m, c) => put(`<code>${esc(c)}</code>`))
    .replace(/\\\[(.+?)\\\]/g, (m, t) => put(tex(t, true)))
    .replace(/\\\((.+?)\\\)/g, (m, t) => put(tex(t)))
    .replace(/\$\$(.+?)\$\$/g, (m, t) => put(tex(t, true)))
    .replace(/(^|[^\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?!\d)/g, (m, pre, t) => pre + put(tex(t)))
    .replace(/\\\$/g, "$");
  s = esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (m, t, u) => put(`<a href="${u}" target="_blank" rel="noopener">${t}</a>`))
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/__([^_]+)__/g, "<b>$1</b>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>");
  s = plainMath(s);
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
}

/* ---------- blocks ---------- */
const CALLOUTS = { note: "Note", tip: "Tip", important: "Key idea", warning: "Watch out", caution: "Watch out", example: "Example" };
const HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/, ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/, CHECK = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));

export function renderMd(src, opts = {}) {
  return blocks(String(src ?? "").replace(/\r/g, "").split("\n"), 0, opts);
}
function blocks(lines, base, opts) {
  let out = "", para = [], i = 0;
  const flush = () => { if (para.length) { out += `<p>${para.map(inline).join("<br>")}</p>`; para = []; } };
  // a paragraph keeps single line breaks as spaces, except where a line ends in two spaces
  const addPara = l => { if (para.length && !/ {2,}$/.test(para[para.length - 1])) para[para.length - 1] += " " + l.trim(); else para.push(l.trim()); };
  while (i < lines.length) {
    const line = lines[i];
    let m;
    // code fences, graphs and steps
    if ((m = line.match(/^\s*(`{3,}|~{3,})\s*([\w-]*)/))) {
      flush();
      const fence = m[1], lang = m[2].toLowerCase(), body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
      i++;
      out += fenced(lang, body, opts);
      continue;
    }
    // a formula on its own lines: $$ … $$ or \[ … \]
    if ((m = line.match(/^\s*(\$\$|\\\[)(.*)$/))) {
      const close = m[1] === "$$" ? "$$" : "\\]", rest = m[2];
      const oneLine = rest.trim().endsWith(close) && rest.trim().length > close.length - 0;
      if (oneLine && rest.trim() !== close) { flush(); out += tex(rest.trim().slice(0, -close.length), true); i++; continue; }
      if (!rest.trim() || !rest.includes(close)) {
        let j = i + 1; const body = rest.trim() ? [rest] : [];
        while (j < lines.length && !lines[j].includes(close)) body.push(lines[j++]);
        if (j < lines.length) {
          flush();
          const last = lines[j].slice(0, lines[j].indexOf(close));
          if (last.trim()) body.push(last);
          out += tex(body.join("\n"), true); i = j + 1; continue;
        }
      }
    }
    if (!line.trim()) { flush(); i++; continue; }
    if ((m = line.match(HEAD))) { flush(); const n = Math.min(6, m[1].length + 1); out += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out += "<hr>"; i++; continue; }
    // quote or callout: > [!tip] …
    if (/^\s*>/.test(line)) {
      flush();
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      let kind = null, title = "";
      const first = body[0] || "";
      if ((m = first.match(/^\[!(\w+)\][-+]?\s*(.*)$/))) { kind = m[1].toLowerCase(); title = m[2]; body.shift(); }
      else if ((m = first.match(/^\*\*(note|tip|important|warning|careful|watch out|key idea|remember|example)\s*:?\*\*\s*:?\s*(.*)$/i))) { kind = /warn|careful|watch/i.test(m[1]) ? "warning" : /key|important|remember/i.test(m[1]) ? "important" : m[1].toLowerCase(); title = ""; body[0] = m[2]; }
      if (kind) {
        const k = CALLOUTS[kind] ? kind : "note";
        out += `<div class="md-call md-${k}"><b class="md-call-t">${title ? inline(title) : CALLOUTS[k]}</b>${blocks(body, 0, {})}</div>`;
      } else out += `<blockquote>${blocks(body, 0, {})}</blockquote>`;
      continue;
    }
    // table: a row of | cells | and a --- line under it
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flush();
      const head = cells(line), al = cells(lines[i + 1]).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      const td = (tag, c, k) => `<${tag}${al[k] ? ` style="text-align:${al[k]}"` : ""}>${inline(c)}</${tag}>`;
      out += `<div class="md-table"><table><thead><tr>${head.map((c, k) => td("th", c, k)).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => td("td", r[k] ?? "", k)).join("")}</tr>`).join("")}</tbody></table></div>`;
      continue;
    }
    // lists, nested by indent
    if (ITEM.test(line)) {
      flush();
      const start = i;
      while (i < lines.length && (ITEM.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && i > start) || (!lines[i].trim() && i + 1 < lines.length && /^\s+([-*+]|\d+[.)])\s/.test(lines[i + 1])))) i++;
      out += list(lines.slice(start, i), base + start, opts);
      continue;
    }
    addPara(line); i++;
  }
  flush();
  return out;
}
function list(lines, base, opts) {
  let out = "";
  const stack = [];   // [{ tag, indent }]
  const close = () => { const t = stack.pop(); out += `</li></${t.tag}>`; };
  lines.forEach((line, k) => {
    const m = line.match(ITEM);
    if (!m) { if (line.trim() && stack.length) out += " " + inline(line.trim()); return; }
    const ind = m[1].replace(/\t/g, "  ").length, tag = /\d/.test(m[2]) ? "ol" : "ul";
    while (stack.length && ind < stack[stack.length - 1].indent) close();
    const top = stack[stack.length - 1];
    if (!top || ind > top.indent) {
      const n = tag === "ol" ? parseInt(m[2], 10) : 1;
      out += `<${tag}${n > 1 ? ` start="${n}"` : ""}>`; stack.push({ tag, indent: ind });
    } else if (top.tag !== tag) { close(); out += `<${tag}>`; stack.push({ tag, indent: ind }); }
    else out += "</li>";
    const c = m[3].match(CHECK);
    if (c) {
      const on = c[1] !== " ";
      out += `<li class="md-check${on ? " done" : ""}"><input type="checkbox" data-ln="${base + k}"${on ? " checked" : ""}${opts.checks ? "" : " disabled"} aria-label="Done"><span>${inline(c[2])}</span>`;
    } else out += `<li>${inline(m[3])}`;
  });
  while (stack.length) close();
  return out;
}
function fenced(lang, body, opts) {
  const text = body.join("\n");
  if (lang === "plot" || lang === "graph") return `<div class="md-plot" data-plot="${esc(text)}"><pre class="md-plot-src">${esc(text)}</pre></div>`;
  if (lang === "math" || lang === "latex" || lang === "tex") return tex(text, true);
  if (lang === "steps") {
    // steps are split by blank lines, or by lines that start a new number ("1.", "Step 2:")
    const steps = []; let cur = [];
    for (const l of body) {
      if (!l.trim()) { if (cur.length) { steps.push(cur); cur = []; } continue; }
      if (/^\s*(\d+[.)]|step\s+\d+\s*[:.)-])\s*/i.test(l) && cur.length) { steps.push(cur); cur = []; }
      cur.push(l.replace(/^\s*(\d+[.)]|step\s+\d+\s*[:.)-])\s*/i, ""));
    }
    if (cur.length) steps.push(cur);
    if (!steps.length) return "";
    return `<div class="md-steps" data-shown="1">${steps.map((s, k) => `<div class="md-step"${k ? " hidden" : ""}><span class="md-step-n">${k + 1}</span><div class="md-step-b">${blocks(s, 0, {})}</div></div>`).join("")}
      ${steps.length > 1 ? `<div class="md-step-more"><span>Try it first, then</span><button type="button" class="md-step-btn" data-step>Show step 2</button><button type="button" class="md-step-all" data-step-all>Show all</button></div>` : ""}</div>`;
  }
  return `<div class="md-code"><button type="button" class="md-copy" data-copy aria-label="Copy code">Copy</button><pre><code${lang ? ` class="lang-${esc(lang)}"` : ""}>${esc(text)}</code></pre></div>`;
}

/* ---------- steps, copy buttons ---------- */
if (typeof document !== "undefined") document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("[data-step],[data-step-all],[data-copy]"); if (!b) return;
  if (b.matches("[data-copy]")) {
    const code = b.parentElement.querySelector("code"); if (!code) return;
    navigator.clipboard?.writeText(code.textContent).then(() => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1400); }).catch(() => {});
    return;
  }
  const box = b.closest(".md-steps"); if (!box) return;
  const all = [...box.querySelectorAll(":scope > .md-step")];
  const shown = b.matches("[data-step-all]") ? all.length : Math.min(all.length, +box.dataset.shown + 1);
  box.dataset.shown = shown;
  all.forEach((s, k) => { s.hidden = k >= shown; });
  const more = box.querySelector(".md-step-more");
  if (shown >= all.length) more.remove(); else more.querySelector("[data-step]").textContent = `Show step ${shown + 1}`;
});

/** Ticking a checklist box saves the doc: save(newText) gets the text with that line changed. */
export function wireChecks(el, getSrc, save) {
  el.addEventListener("change", e => {
    const box = e.target.closest && e.target.closest("input[data-ln]"); if (!box) return;
    const lines = String(getSrc() || "").split("\n"), n = +box.dataset.ln;
    if (lines[n] == null) return;
    lines[n] = lines[n].replace(/\[([ xX])\]/, box.checked ? "[x]" : "[ ]");
    box.closest("li").classList.toggle("done", box.checked);
    save(lines.join("\n"));
  });
}

// get KaTeX ready while nothing else is happening, so the first doc opens with its math drawn
if (typeof window !== "undefined") (window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => loadKatex());
