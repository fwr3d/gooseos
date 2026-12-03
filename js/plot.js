// Graphs in docs: a ```plot block, one thing per line.
//   y = x^2 - 3            a function of x (or f(x) = …, g(x) = …); up to 6
//   a = 1.5                a slider (any letter but x, y, e); range: a = 1.5 from 0 to 3
//   tangent at a           the tangent to the first function there (or: tangent at x = 2)
//   point (1, 2)           a dot
//   x from -4 to 4         the window (y from … too)
// Math is parsed here (no eval): + - * / ^, sin cos tan asin acos atan sqrt abs ln log exp
// floor ceil, pi, e, and 2x, 3(x+1), x sin x written without the *.
import { inline } from "./md.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const COLORS = ["#2f62e8", "#e8582a", "#23915a", "#7d55d0", "#0ea5b7", "#ec4899"];
const FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp, floor: Math.floor, ceil: Math.ceil,
  sec: x => 1 / Math.cos(x), csc: x => 1 / Math.sin(x), cot: x => 1 / Math.tan(x) };

/* ---------- reading the math ---------- */
/** LaTeX-ish and unicode bits into plain math: \frac{a}{b}, \cdot, ², π, √. */
function tidy(s) {
  let t = String(s).replace(/\\left|\\right/g, "").replace(/\\(cdot|times)/g, "*").replace(/÷/g, "/").replace(/·|×/g, "*").replace(/−/g, "-")
    .replace(/\\pi|π/g, "pi").replace(/√/g, "sqrt").replace(/²/g, "^2").replace(/³/g, "^3");
  for (let k = 0; k < 6 && /\\frac/.test(t); k++) t = t.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))");
  t = t.replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt($1)").replace(/\\([a-z]+)/g, "$1").replace(/\{/g, "(").replace(/\}/g, ")");
  return t;
}
function tokens(s) {
  const out = []; let i = 0;
  const names = Object.keys(FN).sort((a, b) => b.length - a.length);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)/);
    if (num) { out.push({ t: "n", v: parseFloat(num[1]) }); i += num[1].length; continue; }
    if (/[a-zA-Z]/.test(c)) {
      const rest = s.slice(i), fn = names.find(n => rest.startsWith(n));
      if (fn) { out.push({ t: "f", v: fn }); i += fn.length; continue; }
      if (rest.startsWith("pi")) { out.push({ t: "n", v: Math.PI }); i += 2; continue; }
      out.push(c === "e" ? { t: "n", v: Math.E } : { t: "v", v: c }); i++; continue;
    }
    if ("+-*/^(),".includes(c)) { out.push({ t: c }); i++; continue; }
    if (c === "[") { out.push({ t: "(" }); i++; continue; }
    if (c === "]") { out.push({ t: ")" }); i++; continue; }
    throw new Error("Unknown " + c);
  }
  // put back the * people leave out: 2x, 3(x+1), x(x+1), (x+1)(x-1), x sin x
  const res = [];
  out.forEach((tk, k) => {
    const prev = res[res.length - 1];
    const endsValue = prev && (prev.t === "n" || prev.t === "v" || prev.t === ")");
    const startsValue = tk.t === "n" || tk.t === "v" || tk.t === "f" || tk.t === "(";
    const fnPower = res.length >= 3 && res[res.length - 2].t === "^" && res[res.length - 3].t === "f";   // sin^2 x
    if (endsValue && startsValue && !fnPower) res.push({ t: "*" });
    res.push(tk);
  });
  return res;
}
/** Compile to a function of a scope { x, a, … }. */
export function compile(src) {
  const tk = tokens(tidy(src)); let p = 0;
  const peek = () => tk[p], eat = t => { if (!tk[p] || tk[p].t !== t) throw new Error("Expected " + t); p++; };
  const vars = new Set();
  function expr() { let a = term(); while (peek() && (peek().t === "+" || peek().t === "-")) { const op = tk[p++].t, b = term(), l = a; a = op === "+" ? s => l(s) + b(s) : s => l(s) - b(s); } return a; }
  function term() { let a = unary(); while (peek() && (peek().t === "*" || peek().t === "/")) { const op = tk[p++].t, b = unary(), l = a; a = op === "*" ? s => l(s) * b(s) : s => l(s) / b(s); } return a; }
  function unary() { if (peek() && peek().t === "-") { p++; const a = unary(); return s => -a(s); } if (peek() && peek().t === "+") { p++; return unary(); } return power(); }
  function power() { const b = atom(); if (peek() && peek().t === "^") { p++; const e = unary(); return s => Math.pow(b(s), e(s)); } return b; }
  function atom() {
    const t = tk[p++]; if (!t) throw new Error("Unfinished");
    if (t.t === "n") { const v = t.v; return () => v; }
    if (t.t === "v") { vars.add(t.v); const k = t.v; return s => s[k]; }
    if (t.t === "(") { const a = expr(); eat(")"); return a; }
    if (t.t === "f") {
      const f = FN[t.v];
      // sin^2 x
      let pw = null; if (peek() && peek().t === "^") { p++; pw = atom(); }
      const arg = peek() && peek().t === "(" ? (p++, (() => { const a = expr(); eat(")"); return a; })()) : power();
      return pw ? s => Math.pow(f(arg(s)), pw(s)) : s => f(arg(s));
    }
    throw new Error("Unexpected " + t.t);
  }
  const fn = expr(); if (p < tk.length) throw new Error("Extra " + tk[p].t);
  return { fn, vars };
}

/* ---------- reading the block ---------- */
const range = s => { const m = String(s).match(/(-?[\d.]+(?:\s*\*?\s*pi)?)\s*(?:to|\.\.|,)\s*(-?[\d.]+(?:\s*\*?\s*pi)?)/i); if (!m) return null; const v = t => compile(t).fn({}); return [v(m[1]), v(m[2])]; };
export function parsePlot(src) {
  const spec = { fns: [], params: {}, points: [], tangent: null, x: null, y: null, errors: [] };
  for (let line of String(src).split("\n")) {
    line = line.replace(/#.*$/, "").replace(/\/\/.*$/, "").trim().replace(/^\$+|\$+$/g, "");
    if (!line) continue;
    let m;
    try {
      if ((m = line.match(/^x\s*(?:from|:|in|=)\s*(.*)$/i)) && range(m[1])) { spec.x = range(m[1]); continue; }
      if ((m = line.match(/^y\s*(?:from|:|in)\s*(.*)$/i)) && range(m[1])) { spec.y = range(m[1]); continue; }
      if ((m = line.match(/^tangent(?:\s+line)?\s*(?:at|@)?\s*(?:x\s*=\s*)?([a-df-wz]|-?[\d.]+)\s*(?:=\s*(-?[\d.]+))?/i))) {
        const k = m[1];
        if (/^[a-z]$/i.test(k)) { spec.tangent = k; if (m[2] != null && !spec.params[k]) spec.params[k] = { v: +m[2], lo: Math.min(-5, +m[2] - 3), hi: Math.max(5, +m[2] + 3) }; }
        else spec.tangent = +k;
        continue;
      }
      if ((m = line.match(/^point\s*\(?\s*([^,]+),\s*([^)]+)\)?\s*$/i))) { spec.points.push([compile(m[1]), compile(m[2])]); continue; }
      if ((m = line.match(/^([a-df-wz])\s*=\s*(-?[\d.]+)\s*(?:\(?\s*(?:from)?\s*(-?[\d.]+)\s*(?:to|\.\.|,)\s*(-?[\d.]+)\s*\)?)?$/i))) {
        const v = +m[2], lo = m[3] != null ? +m[3] : Math.min(-5, v - 3), hi = m[4] != null ? +m[4] : Math.max(5, v + 3);
        spec.params[m[1]] = { v, lo, hi }; continue;
      }
      if ((m = line.match(/^(?:(y|[a-hk-w])\s*(?:\(\s*x\s*\))?|y)\s*=\s*(.+)$/i)) && spec.fns.length < 6) {
        const name = m[1] && m[1] !== "y" ? `${m[1]}(x)` : "y", c = compile(m[2]);
        spec.fns.push({ label: line, name, expr: m[2], ...c, color: COLORS[spec.fns.length], on: true }); continue;
      }
      // a bare expression of x
      if (/x/.test(line) && spec.fns.length < 6) { const c = compile(line); spec.fns.push({ label: "y = " + line, name: "y", expr: line, ...c, color: COLORS[spec.fns.length], on: true }); continue; }
      spec.errors.push(line);
    } catch (e) { spec.errors.push(line); }
  }
  // letters used in the functions that weren't given a value get a slider at 1
  for (const f of spec.fns) for (const v of f.vars) if (v !== "x" && !spec.params[v]) spec.params[v] = { v: 1, lo: -5, hi: 5 };
  return spec;
}

/* ---------- drawing ---------- */
const nice = span => { const raw = span / 8, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };
const fmt = v => { const r = Math.round(v * 100) / 100; return (Object.is(r, -0) ? 0 : r).toString().replace("-", "−"); };
export function mountPlot(el) {
  if (el.dataset.on) return; el.dataset.on = "1";
  const spec = parsePlot(el.dataset.plot || "");
  if (!spec.fns.length) { el.classList.add("md-plot-bad"); el.insertAdjacentHTML("afterbegin", `<p class="md-plot-err">Couldn't draw this graph. Write one function per line, like <code>y = x^2 - 3</code>.</p>`); return; }
  const scope = { x: 0 }; for (const [k, p] of Object.entries(spec.params)) scope[k] = p.v;
  const tanX = () => spec.tangent == null ? null : typeof spec.tangent === "number" ? spec.tangent : scope[spec.tangent];
  const f0 = x => spec.fns[0].fn({ ...scope, x });
  const slope = x => (f0(x + 1e-4) - f0(x - 1e-4)) / 2e-4;
  // the window: given, or ±5 around the middle, with y fitted to what's drawn
  let vx = spec.x ? [...spec.x] : [-5, 5], vy = spec.y ? [...spec.y] : null;
  const fitY = () => {
    const ys = [];
    for (const f of spec.fns) for (let k = 0; k <= 200; k++) { const x = vx[0] + (vx[1] - vx[0]) * k / 200, y = f.fn({ ...scope, x }); if (isFinite(y)) ys.push(y); }
    if (!ys.length) return [-5, 5];
    ys.sort((a, b) => a - b);
    let lo = ys[Math.floor(ys.length * .03)], hi = ys[Math.ceil(ys.length * .97) - 1];
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * .12; return [Math.min(lo - pad, 0 < lo ? -pad : lo - pad), Math.max(hi + pad, hi < 0 ? pad : hi + pad)];
  };
  if (!vy) vy = fitY();
  const home = { vx: [...vx], vy: [...vy] };

  el.innerHTML = `<div class="md-plot-top"><div class="md-plot-leg">${spec.fns.map((f, k) => `<button type="button" class="md-plot-chip" data-fn="${k}" aria-pressed="true"><i style="background:${f.color}"></i><span>${inline(f.label.replace(/\*/g, "·"))}</span></button>`).join("")}${spec.tangent != null ? `<span class="md-plot-chip static"><i class="ink"></i><span>tangent</span></span>` : ""}</div>
    <div class="md-plot-tools"><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">−</button><button type="button" data-z="home" aria-label="Reset view">⟲</button></div></div>
    <div class="md-plot-box"><canvas></canvas><span class="md-plot-hover" hidden></span></div>
    ${Object.keys(spec.params).length ? `<div class="md-plot-params">${Object.entries(spec.params).map(([k, p]) => `<label class="md-plot-slider"><span><i>${esc(k)}</i> = <b data-pv="${esc(k)}">${fmt(p.v)}</b></span><input type="range" min="${p.lo}" max="${p.hi}" step="${(p.hi - p.lo) / 200}" value="${p.v}" data-p="${esc(k)}" aria-label="${esc(k)}"></label>`).join("")}</div>` : ""}
    ${spec.tangent != null ? `<div class="md-plot-read"></div>` : ""}`;
  const cv = el.querySelector("canvas"), c = cv.getContext("2d"), box = el.querySelector(".md-plot-box"), hov = el.querySelector(".md-plot-hover");
  let W = 0, H = 0, raf = 0, mouse = null;
  const X = x => (x - vx[0]) / (vx[1] - vx[0]) * W, Y = y => (vy[1] - y) / (vy[1] - vy[0]) * H;
  const inv = (sx, sy) => [vx[0] + sx / W * (vx[1] - vx[0]), vy[1] - sy / H * (vy[1] - vy[0])];
  function draw() {
    raf = 0;
    const r = box.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    if (!r.width) return;
    W = r.width; H = r.height;
    if (cv.width !== Math.round(W * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    c.setTransform(d, 0, 0, d, 0, 0);
    const ink = css("--ink") || "#121214", line = css("--line") || "#e2ded5", muted = css("--muted") || "#6b6862";
    c.fillStyle = css("--panel") || "#fff"; c.fillRect(0, 0, W, H);
    // grid and axes
    const sx = nice(vx[1] - vx[0]), sy = nice((vy[1] - vy[0]) * (W / H > 1.6 ? 1.4 : 1));
    c.lineWidth = 1; c.strokeStyle = line; c.beginPath();
    for (let x = Math.ceil(vx[0] / sx) * sx; x <= vx[1]; x += sx) { const p = Math.round(X(x)) + .5; c.moveTo(p, 0); c.lineTo(p, H); }
    for (let y = Math.ceil(vy[0] / sy) * sy; y <= vy[1]; y += sy) { const p = Math.round(Y(y)) + .5; c.moveTo(0, p); c.lineTo(W, p); }
    c.stroke();
    c.strokeStyle = muted; c.lineWidth = 1.3; c.beginPath();
    if (vx[0] < 0 && vx[1] > 0) { const p = Math.round(X(0)) + .5; c.moveTo(p, 0); c.lineTo(p, H); }
    if (vy[0] < 0 && vy[1] > 0) { const p = Math.round(Y(0)) + .5; c.moveTo(0, p); c.lineTo(W, p); }
    c.stroke();
    c.fillStyle = muted; c.font = `400 11px ${css("--f-ui") || "system-ui"}`;
    const ax = Math.min(H - 6, Math.max(14, Y(0) + 14)), ay = Math.min(W - 24, Math.max(6, X(0) + 6));
    c.textAlign = "center";
    for (let x = Math.ceil(vx[0] / sx) * sx; x <= vx[1]; x += sx) if (Math.abs(x) > sx / 2) c.fillText(fmt(x), X(x), ax);
    c.textAlign = "left";
    for (let y = Math.ceil(vy[0] / sy) * sy; y <= vy[1]; y += sy) if (Math.abs(y) > sy / 2) c.fillText(fmt(y), ay, Y(y) + 4);
    // the functions
    c.lineJoin = c.lineCap = "round";
    spec.fns.forEach((f, k) => {
      if (!f.on) return;
      c.strokeStyle = f.color; c.lineWidth = k ? 2.25 : 2.75; c.setLineDash(k === 1 && spec.tangent != null ? [7, 6] : []);
      c.beginPath(); let pen = false, py = null;
      for (let px = 0; px <= W; px += 1) {
        const x = inv(px, 0)[0], y = f.fn({ ...scope, x }), sy_ = Y(y);
        if (!isFinite(y) || (py != null && Math.abs(sy_ - py) > H * 2)) { pen = false; py = null; continue; }
        const cy = Math.max(-H, Math.min(2 * H, sy_));
        if (pen) c.lineTo(px, cy); else { c.moveTo(px, cy); pen = true; }
        py = sy_;
      }
      c.stroke(); c.setLineDash([]);
    });
    // the tangent
    const tx = tanX();
    if (tx != null && spec.fns[0].on && isFinite(f0(tx))) {
      const ty = f0(tx), m = slope(tx);
      c.strokeStyle = ink; c.lineWidth = 2; c.beginPath();
      const span = (vx[1] - vx[0]) * .3; c.moveTo(X(tx - span), Y(ty - m * span)); c.lineTo(X(tx + span), Y(ty + m * span)); c.stroke();
      c.setLineDash([3, 4]); c.strokeStyle = muted; c.lineWidth = 1.2; c.beginPath(); c.moveTo(X(tx), Y(0)); c.lineTo(X(tx), Y(ty)); c.stroke(); c.setLineDash([]);
      c.fillStyle = css("--panel") || "#fff"; c.strokeStyle = ink; c.lineWidth = 2.5; c.beginPath(); c.arc(X(tx), Y(ty), 6, 0, 7); c.fill(); c.stroke();
      const read = el.querySelector(".md-plot-read");
      if (read) read.innerHTML = `<span><small>${esc(spec.fns[0].name === "y" ? "y" : spec.fns[0].name.replace("x", fmt(tx)))}</small>${fmt(ty)}</span><span><small>slope</small>${fmt(m)}</span><span><small>tangent line</small>y = ${fmt(m)}x ${ty - m * tx < 0 ? "−" : "+"} ${fmt(Math.abs(ty - m * tx))}</span>`;
    }
    for (const [px_, py_] of spec.points) { const x = px_.fn(scope), y = py_.fn(scope); c.fillStyle = ink; c.beginPath(); c.arc(X(x), Y(y), 5, 0, 7); c.fill(); }
    // where the mouse is: a dot on each curve
    if (mouse && !drag) {
      const x = inv(mouse[0], 0)[0], hits = [];
      spec.fns.forEach(f => { if (!f.on) return; const y = f.fn({ ...scope, x }); if (!isFinite(y)) return; c.fillStyle = f.color; c.beginPath(); c.arc(X(x), Y(y), 4.5, 0, 7); c.fill(); hits.push(`<i style="background:${f.color}"></i>${fmt(y)}`); });
      hov.hidden = !hits.length; hov.innerHTML = `x = ${fmt(x)} · ${hits.join(" ")}`;
    } else hov.hidden = true;
  }
  const req = () => { if (!raf) raf = requestAnimationFrame(draw); };
  new ResizeObserver(req).observe(box);
  // move with a mouse or pen; on a phone, a finger scrolls the page and the buttons zoom
  let drag = null;
  cv.addEventListener("pointerdown", e => { if (e.pointerType === "touch") return; cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, vx: [...vx], vy: [...vy] }; });
  cv.addEventListener("pointermove", e => {
    const r = cv.getBoundingClientRect();
    mouse = [e.clientX - r.left, e.clientY - r.top];
    if (drag) {
      const dx = (e.clientX - drag.x) / W * (vx[1] - vx[0]), dy = (e.clientY - drag.y) / H * (vy[1] - vy[0]);
      vx = [drag.vx[0] - dx, drag.vx[1] - dx]; vy = [drag.vy[0] + dy, drag.vy[1] + dy];
    }
    req();
  });
  cv.addEventListener("pointerup", () => { drag = null; req(); });
  cv.addEventListener("pointerleave", () => { mouse = null; req(); });
  cv.addEventListener("wheel", e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(e.deltaY * .002), mouse); }, { passive: false });
  cv.addEventListener("dblclick", () => { vx = [...home.vx]; vy = [...home.vy]; req(); });
  function zoom(f, at) {
    const [cx, cy] = at ? inv(at[0], at[1]) : [(vx[0] + vx[1]) / 2, (vy[0] + vy[1]) / 2];
    vx = [cx + (vx[0] - cx) * f, cx + (vx[1] - cx) * f]; vy = [cy + (vy[0] - cy) * f, cy + (vy[1] - cy) * f]; req();
  }
  el.querySelector(".md-plot-tools").addEventListener("click", e => {
    const b = e.target.closest("[data-z]"); if (!b) return;
    if (b.dataset.z === "home") { vx = [...home.vx]; vy = [...home.vy]; req(); } else zoom(b.dataset.z === "in" ? .7 : 1.4);
  });
  el.querySelector(".md-plot-leg").addEventListener("click", e => {
    const b = e.target.closest("[data-fn]"); if (!b) return;
    const f = spec.fns[+b.dataset.fn]; f.on = !f.on; b.setAttribute("aria-pressed", f.on); req();
  });
  el.addEventListener("input", e => {
    const k = e.target.dataset && e.target.dataset.p; if (!k) return;
    scope[k] = +e.target.value; el.querySelector(`[data-pv="${k}"]`).textContent = fmt(scope[k]); req();
  });
  req();
}
