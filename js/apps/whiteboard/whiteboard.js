// Whiteboard app: pen, highlighter, eraser, shapes, text, multiple boards.
// Boards are saved through the shared store as items of app "whiteboard":
//   { name, bg, strokes, created, course? }
//   course: the class code (from Schedule) this board belongs to. A class's boards are its
//   pages, one per class meeting: while the class is on, opening Whiteboard goes to that
//   meeting's page (made the first time). day: when that meeting started (ms), so pages sort
//   by lecture and "L12" means the 12th page of the class. A class board without a day
//   (from before pages) is still one of its pages, sorted by when it was made.
//   doc, ref: the notes panel's doc and whether it's open (js/notes-panel.js).
// Each stroke is { t, c, w, p: [x, y, ...], s?, e?, d? } in board coordinates.
//   e: arrowheads on a line or arrow (0 none, 1 end, 2 start, 3 both); d: 1 dashed, 2 dotted.
//   a0, a1: a line or arrow end stuck to a block, { b: block id, k?: port } ("n" is a node's next
//   pointer, "0".."n" a bucket slot). The end follows the block when it moves.
// An image (a slide, screenshot or photo): { t: "img", f: file id (js/files.js, scope "whiteboard"),
//   p: [x0, y0, x1, y1], n?: label like "Slide 12", lock?: true }. Locked images sit under the ink
//   and can't be picked, erased or moved until unlocked. Images are always drawn under everything else.
// A block (diagram piece): { t: "blk", k: "node" | "tree" | "arr" | "frame" | "bucket" | "null",
//   id, c, p: [x, y] (top left), v: [cell texts] }. A frame's v is [title, name1, value1, name2, value2, ...].
// Pan/zoom position is kept per device only (localStorage), so it doesn't sync.
import { svg, appIcon } from "../../icons.js";
import { kit } from "../kit.js";
import { loadCourses, isInClass } from "../schedule/schedule.js";
import { notesPanel } from "../../notes-panel.js";
import * as files from "../../files.js";
import { loadPdfjs } from "../syllabus/pdftext.js";

const APP = "whiteboard";

const TOOLS = [["hand", "Move (Space)", "hand"], ["select", "Select and edit (S)", "mousePointer"], ["pen", "Pen (P)", "pencil"], ["hl", "Highlighter (H)", "highlighter"], ["eraser", "Eraser (E)", "eraser"], ["sep"],
  ["blk", "Blocks: lists, trees, arrays (B)", "blocks"], ["line", "Line (L)", "slash"], ["arrow", "Arrow (A)", "moveUpRight"], ["rect", "Rectangle (R)", "square"], ["ell", "Circle (O)", "circle"], ["text", "Text (T)", "type"]];
const KEYMAP = { v: "hand", s: "select", p: "pen", h: "hl", e: "eraser", b: "blk", l: "line", a: "arrow", r: "rect", o: "ell", t: "text" };
const KINDS = [["node", "Node"], ["tree", "Tree"], ["arr", "Array"], ["frame", "Frame"], ["bucket", "Bucket"], ["null", "null"]];
const MONO = "ui-monospace, Menlo, Consolas, monospace";
const COLORS = ["ink", "#2f5bea", "#e5484d", "#22a45d", "#f2a20c", "#8b5cf6", "#0ea5b7", "#ec4899"];
const HL_COLORS = ["#ffe45c", "#7ee08a", "#7cc8ff", "#ff9ec3", "#ffb35c"];
const SIZES = [2, 4, 8];
const BGS = [["dots", "Dots"], ["grid", "Grid"], ["lines", "Lined"], ["blank", "Blank"]];

const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rnd = v => Math.round(v * 10) / 10;
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const textSize = w => (w === 2 ? 22 : w === 4 ? 32 : 48);
const clampZ = z => Math.min(6, Math.max(0.15, z));
const measure = document.createElement("canvas").getContext("2d");

let ctx0;          // shell context: { store, toast, isActive }
let root;          // this app's container
const $ = s => root.querySelector(s);

let boards = [];   // [{ id, name, bg, strokes, created }]
let board = null;
let view = { x: 0, y: 0, z: 1 };
let undoStack = [], redoStack = [];
let tool = "pen", color = "ink", hlColor = "#ffe45c", size = 4;
let cv, cx, stage, W = 0, H = 0, dpr = 1;
let live = null, raf = 0, textBox = null;
let saveT = null;
let sel = null, editing = null, symBar = null;   // the selected stroke (when exactly one is), and the text being retyped
let picked = [];      // everything selected (Select tool): tap, Shift+tap, or drag a box around things
let marquee = null;   // the box being dragged, in board units: { x0, y0, x1, y1, base }
let clip = null, pastes = 0;   // Ctrl+C / Ctrl+V
const ends = { line: 0, arrow: 1 };
let dash = 0;
let notes = null;  // the notes panel
let blkKind = "node";   // which block the Blocks tool puts down
let cellEd = null;      // the block cell being typed in: { el, s, i, before }
const imgs = new Map(); // file id -> ImageBitmap, or "wait" / "bad"

/* ---------- boards ---------- */
function newBoard(name, extra = {}) {
  return { id: "b-" + uid(), name: name || "Board " + (boards.length + 1), bg: "dots", strokes: [], created: Date.now(), ...extra };
}
/* ---------- a class's pages ---------- */
const whenOf = b => b.day || b.created || 0;
/** Every page of a class, oldest first. */
const pagesOf = code => code ? boards.filter(b => b.course === code).sort((a, b) => whenOf(a) - whenOf(b)) : [];
const pageNo = b => pagesOf(b.course).indexOf(b) + 1;
/** Start a new page for a class (dated now unless a meeting start is given). */
async function newPage(code, day = Date.now()) {
  const n = pagesOf(code).length + 1;
  const prev = pagesOf(code).at(-1);
  const b = newBoard(`Lecture ${n}`, { course: code, day, bg: prev ? prev.bg : "dots" });
  boards.push(b); await ctx0.store.put(APP, b.id, dataOf(b));
  return b;
}
async function loadBoards() {
  const rows = await ctx0.store.list(APP);
  boards = rows.map(r => ({ id: r.id, ...r.data })).filter(b => Array.isArray(b.strokes))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
  if (!boards.length) { const b = newBoard("Board 1"); boards.push(b); await ctx0.store.put(APP, b.id, dataOf(b)); }
  const lastId = lsGet("wb-last");
  board = boards.find(b => b.id === (board && board.id)) || boards.find(b => b.id === lastId) || boards[0];
  loadView();
}
const dataOf = b => ({ name: b.name, bg: b.bg, strokes: b.strokes, created: b.created, ...(b.course ? { course: b.course } : {}), ...(b.day ? { day: b.day } : {}), ...(b.doc ? { doc: b.doc } : {}), ...(b.ref ? { ref: true } : {}) });
function save(now) {
  setStatus("saving");
  clearTimeout(saveT);
  const b = board;
  const go = () => { follow(b.strokes); ctx0.store.put(APP, b.id, dataOf(b)).then(() => setStatus("saved")).catch(() => setStatus("error")); };
  if (now) go(); else saveT = setTimeout(go, 400);
}
function setStatus(s) {
  const el = $("#wb-status"); if (!el) return;
  el.innerHTML = s === "error" ? `${svg("cloudOff")}<span>Not saved</span>` : s === "saving" ? `${svg("refreshCw")}<span>Saving</span>` : `${svg("check")}<span>Saved</span>`;
  el.classList.toggle("bad", s === "error");
  el.title = s === "error" ? "Couldn't save" : s === "saving" ? "Saving…" : "Saved";
}

function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
function loadView() {
  try { const v = JSON.parse(lsGet("wb-view-" + board.id) || "null"); view = v && v.z ? v : { x: 0, y: 0, z: 1 }; } catch (e) { view = { x: 0, y: 0, z: 1 }; }
  lsSet("wb-last", board.id);
}
let viewT = null;
function saveView() { clearTimeout(viewT); viewT = setTimeout(() => lsSet("wb-view-" + board.id, JSON.stringify(view)), 400); }

function renderBar() {
  $("#wb-board-name").textContent = board.name;
  const tag = $("#wb-cls"); tag.hidden = !board.course || board.course === board.name; tag.textContent = board.course || "";
  updateUndo(); updateZoom();
  if (notes) notes.paint();
  drawPages();
}
function switchTo(b) { commitCell(); commitText(); sel = null; picked = []; board = b; undoStack = []; redoStack = []; loadView(); renderBar(); redraw(); }

/* ---------- undo ---------- */
function snapshot() { undoStack.push(JSON.stringify(board.strokes)); if (undoStack.length > 60) undoStack.shift(); redoStack = []; updateUndo(); }
function undo() { commitCell(); if (!undoStack.length) return; commitText(); redoStack.push(JSON.stringify(board.strokes)); board.strokes = JSON.parse(undoStack.pop()); sel = null; picked = []; drawStyles(); redraw(); save(); updateUndo(); }
function redo() { commitCell(); if (!redoStack.length) return; undoStack.push(JSON.stringify(board.strokes)); board.strokes = JSON.parse(redoStack.pop()); sel = null; picked = []; drawStyles(); redraw(); save(); updateUndo(); }
function updateUndo() { $("#wb-undo").disabled = !undoStack.length; $("#wb-redo").disabled = !redoStack.length; }

/* ---------- drawing ---------- */
const toWorld = (sx, sy) => [(sx - view.x) / view.z, (sy - view.y) / view.z];
function resize() {
  const r = stage.getBoundingClientRect();
  if (!r.width || !r.height) return;
  dpr = window.devicePixelRatio || 1; W = r.width; H = r.height;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); redraw();
}
function drawBg(c, v, w, h, bgCol, dotCol, bg) {
  c.fillStyle = bgCol; c.fillRect(0, 0, w, h);
  if (bg === "blank") return;
  // graph paper: a stronger line (or dot) every 4 squares. Zoomed out, the squares merge 4 into 1
  // and the fine ones fade in and out instead of popping, so the board never goes bare.
  const major = css("--board-major") || dotCol;
  let step = 32 * v.z;
  while (step < 12) step *= 4;
  const fade = Math.min(1, (step - 12) / 18);   // 0 right as the fine squares would get too tight
  const big = step * 4;
  const mod = (a, n) => ((a % n) + n) % n;
  const ox = mod(v.x, step), oy = mod(v.y, step);
  const isMajor = (p, o) => Math.abs(mod(p - o, big)) < 0.5 || Math.abs(mod(p - o, big) - big) < 0.5;
  const lines = (vert, horiz) => {
    const minor = new Path2D(), maj = new Path2D();
    if (vert) for (let x = ox; x < w; x += step) { const p = isMajor(x, v.x) ? maj : minor, X = Math.round(x) + .5; p.moveTo(X, 0); p.lineTo(X, h); }
    if (horiz) for (let y = oy; y < h; y += step) { const p = isMajor(y, v.y) ? maj : minor, Y = Math.round(y) + .5; p.moveTo(0, Y); p.lineTo(w, Y); }
    c.lineWidth = 1;
    c.globalAlpha = fade; c.strokeStyle = dotCol; c.stroke(minor);
    c.globalAlpha = 1; c.strokeStyle = major; c.stroke(maj);
  };
  if (bg === "dots") {
    const r = Math.max(.9, Math.min(1.5, 1.1 * v.z));
    const fine = new Path2D(), heavy = new Path2D();
    for (let x = ox; x < w; x += step) for (let y = oy; y < h; y += step) {
      const hv = isMajor(x, v.x) && isMajor(y, v.y), p = hv ? heavy : fine, rr = hv ? r * 1.5 : r;
      p.moveTo(x + rr, y); p.arc(x, y, rr, 0, 7);
    }
    c.fillStyle = major;
    c.globalAlpha = .45 + .55 * fade; c.fill(fine);
    c.globalAlpha = 1; c.fill(heavy);
  } else if (bg === "grid") lines(true, true);
  else if (bg === "lines") lines(false, true);
  c.globalAlpha = 1;
}
const DASH = (d, w) => d === 1 ? [w * 3 + 4, w * 2.5 + 4] : d === 2 ? [0.01, w * 2.2 + 3] : [];
const endsOf = s => s.e ?? (s.t === "arrow" ? 1 : 0);
function head(c, x, y, a, L) { c.beginPath(); c.moveTo(x - L * Math.cos(a - .45), y - L * Math.sin(a - .45)); c.lineTo(x, y); c.lineTo(x - L * Math.cos(a + .45), y - L * Math.sin(a + .45)); c.stroke(); }
/* ---------- images ---------- */
// The picture itself lives in Files; the board keeps its id. Decoded once per device and kept here.
function imgOf(f) {
  const have = imgs.get(f);
  if (have) return typeof have === "string" ? null : have;
  imgs.set(f, "wait");
  files.blob(f).then(b => createImageBitmap(b)).then(bm => { imgs.set(f, bm); req(); thumbsSoon(); }).catch(() => imgs.set(f, "bad"));
  return null;
}
let thumbT = null;
const thumbsSoon = () => { clearTimeout(thumbT); thumbT = setTimeout(() => { if (root && !$("#wb-pages").hidden) drawPages(); }, 300); };
const boxOf = p => ({ x: Math.min(p[0], p[2]), y: Math.min(p[1], p[3]), w: Math.abs(p[2] - p[0]), h: Math.abs(p[3] - p[1]) });
function drawImg(c, s) {
  const b = boxOf(s.p), bm = imgOf(s.f);
  c.globalAlpha = 1; c.setLineDash([]);
  if (bm) c.drawImage(bm, b.x, b.y, b.w, b.h);
  else {   // still loading (or gone): a quiet placeholder the same size
    c.fillStyle = css("--board-dot") || "#ccc"; c.globalAlpha = .25; c.fillRect(b.x, b.y, b.w, b.h); c.globalAlpha = 1;
    c.strokeStyle = css("--board-dot") || "#ccc"; c.lineWidth = 1.5; c.strokeRect(b.x, b.y, b.w, b.h);
  }
}
/** Images first, so ink always sits on top of slides. */
const layered = list => { const im = list.filter(s => s.t === "img"); return im.length ? [...im, ...list.filter(s => s.t !== "img")] : list; };

/* ---------- blocks ---------- */
/** A block's box, the cells you can type in, and its ports (where an arrow can start). */
function blkBox(s) {
  const [x, y] = s.p, v = s.v || [];
  if (s.k === "node") return { x, y, w: 104, h: 52, cells: [{ x, y, w: 62, h: 52, i: 0 }], ports: [[x + 83, y + 26, "n"]] };
  if (s.k === "tree") return { x, y, w: 56, h: 56, round: true, cells: [{ x, y, w: 56, h: 56, i: 0 }], ports: [] };
  if (s.k === "arr") { const n = Math.max(1, v.length); return { x, y, w: n * 58, h: 52, cells: [...Array(n)].map((_, i) => ({ x: x + i * 58, y, w: 58, h: 52, i })), ports: [] }; }
  if (s.k === "bucket") { const n = Math.max(1, v.length); return { x, y, w: 96, h: n * 40, cells: [...Array(n)].map((_, i) => ({ x: x + 32, y: y + i * 40, w: 64, h: 40, i, tw: 46 })), ports: [...Array(n)].map((_, i) => [x + 86, y + i * 40 + 20, String(i)]) }; }
  if (s.k === "frame") {
    const rows = Math.max(1, Math.ceil((v.length - 1) / 2)), cells = [{ x, y, w: 190, h: 36, i: 0, left: true, mono: true }];
    for (let r = 0; r < rows; r++) { const yy = y + 36 + r * 34; cells.push({ x, y: yy, w: 95, h: 34, i: 1 + r * 2, left: true, mono: true }, { x: x + 95, y: yy, w: 95, h: 34, i: 2 + r * 2, right: true, mono: true }); }
    return { x, y, w: 190, h: 36 + rows * 34 + 6, cells, ports: [] };
  }
  return { x, y, w: 56, h: 36, cells: [], ports: [] };   // null
}
const BLK_START = { node: [""], tree: [""], arr: ["", "", "", ""], frame: ["", "", ""], bucket: ["", "", "", ""], null: [] };
function drawBlk(c, s, ink) {
  const bx = blkBox(s), col = !s.c || s.c === "ink" ? ink : s.c, muted = css("--muted") || "#888", font = css("--f-ui") || "system-ui", v = s.v || [];
  const { x, y, w, h } = bx;
  c.save(); c.globalAlpha = 1; c.setLineDash([]); c.lineWidth = 2.5; c.lineJoin = "round"; c.strokeStyle = col; c.fillStyle = css("--panel") || "#fff";
  const box = (bx_, by, bw, bh, r) => { c.beginPath(); if (c.roundRect) c.roundRect(bx_, by, bw, bh, r); else c.rect(bx_, by, bw, bh); c.fill(); c.stroke(); };
  const seg = (x1, y1, x2, y2, lw = 2.5) => { c.lineWidth = lw; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); c.lineWidth = 2.5; };
  const write = (t, cell, size, color = col, weight = 500) => {
    t = String(t ?? ""); if (!t || (cellEd && cellEd.s === s && cellEd.i === cell.i)) return;
    const fam = cell.mono ? MONO : font, room = (cell.tw || cell.w) - 12; let fs = size;
    c.font = `${weight} ${fs}px ${fam}`;
    while (fs > 10 && c.measureText(t).width > room) { fs--; c.font = `${weight} ${fs}px ${fam}`; }
    c.fillStyle = color; c.textBaseline = "middle";
    c.textAlign = cell.left ? "left" : cell.right ? "right" : "center";
    c.fillText(t, cell.left ? cell.x + 10 : cell.right ? cell.x + cell.w - 10 : cell.x + (cell.tw || cell.w) / 2, cell.y + cell.h / 2 + 1);
  };
  const dot = (px, py) => { c.beginPath(); c.arc(px, py, 4.5, 0, 7); c.fillStyle = col; c.fill(); };
  if (s.k === "node") { box(x, y, w, h, 8); seg(x + 62, y, x + 62, y + h); write(v[0], bx.cells[0], 22); dot(...bx.ports[0]); }
  else if (s.k === "tree") { c.beginPath(); c.arc(x + 28, y + 28, 28, 0, 7); c.fill(); c.stroke(); write(v[0], bx.cells[0], 22); }
  else if (s.k === "arr") {
    box(x, y, w, h, 4);
    bx.cells.forEach((cl, i) => { if (i) seg(cl.x, y, cl.x, y + h); write(v[i], cl, 22); write(String(i), { x: cl.x, y: y + h + 2, w: 58, h: 18 }, 12, muted, 400); });
  } else if (s.k === "bucket") {
    box(x, y, w, h, 6); seg(x + 32, y, x + 32, y + h, 1.5);
    bx.cells.forEach((cl, i) => { if (i) seg(x, cl.y, x + w, cl.y, 1.5); write(String(i), { x, y: cl.y, w: 32, h: 40 }, 13, muted, 400); write(v[i], cl, 18); dot(...bx.ports[i]); });
  } else if (s.k === "frame") {
    box(x, y, w, h, 8); seg(x, y + 36, x + w, y + 36, 1.5);
    bx.cells.forEach(cl => write(v[cl.i], cl, cl.i === 0 ? 16 : 15, cl.i === 0 || cl.right ? col : muted, cl.i === 0 ? 600 : 400));
  } else { box(x, y, w, h, 6); write("null", { x, y, w, h, mono: true }, 15, muted, 500); }
  c.restore();
}
/** Which cell of a block is under a point (null if none). */
function cellAt(s, x, y) { const c = blkBox(s).cells.find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h); return c ? c.i : null; }
const blkById = (list, id) => list.find(s => s.t === "blk" && s.id === id);
/** A block (or one of its ports) near a point, for sticking an arrow end to it. */
function snapAt(x, y, skip) {
  const r = 14 / view.z;
  for (let i = board.strokes.length - 1; i >= 0; i--) {
    const s = board.strokes[i]; if (s.t !== "blk" || s.id === skip) continue;
    const bx = blkBox(s);
    for (const [px, py, k] of bx.ports) if (Math.hypot(px - x, py - y) < r) return { b: s.id, k };
    if (x > bx.x - r && x < bx.x + bx.w + r && y > bx.y - r && y < bx.y + bx.h + r) return { b: s.id };
  }
  return null;
}
/** Where a stuck end sits: on the port, or on the block's edge facing the other end. */
function anchorOf(list, a, toward) {
  const s = blkById(list, a.b); if (!s) return null;
  const bx = blkBox(s);
  if (a.k != null) { const pt = bx.ports.find(p => p[2] === a.k); if (pt) return [pt[0], pt[1]]; }
  const cx = bx.x + bx.w / 2, cy = bx.y + bx.h / 2, dx = toward[0] - cx, dy = toward[1] - cy;
  if (Math.abs(dx) < .01 && Math.abs(dy) < .01) return [cx, cy];
  if (bx.round) { const d = Math.hypot(dx, dy), r = bx.w / 2 + 4; return [cx + dx / d * r, cy + dy / d * r]; }
  const t = Math.min((bx.w / 2 + 4) / (Math.abs(dx) || 1e-9), (bx.h / 2 + 4) / (Math.abs(dy) || 1e-9));
  return [cx + dx * t, cy + dy * t];
}
function refOf(list, a) {
  const s = blkById(list, a.b); if (!s) return null;
  const bx = blkBox(s), pt = a.k != null && bx.ports.find(p => p[2] === a.k);
  return pt ? [pt[0], pt[1]] : [bx.x + bx.w / 2, bx.y + bx.h / 2];
}
/** Put every stuck arrow end back on its block (blocks may have moved). */
function follow(list) {
  for (const s of list) {
    if ((s.t !== "line" && s.t !== "arrow") || !(s.a0 || s.a1)) continue;
    const r0 = (s.a0 && refOf(list, s.a0)) || [s.p[0], s.p[1]], r1 = (s.a1 && refOf(list, s.a1)) || [s.p[2], s.p[3]];
    const q0 = s.a0 && anchorOf(list, s.a0, r1), q1 = s.a1 && anchorOf(list, s.a1, r0);
    if (q0) { s.p[0] = rnd(q0[0]); s.p[1] = rnd(q0[1]); }
    if (q1) { s.p[2] = rnd(q1[0]); s.p[3] = rnd(q1[1]); }
  }
}

function drawStroke(c, s, ink) {
  if (s.t === "img") { drawImg(c, s); return; }
  if (s.t === "blk") { drawBlk(c, s, ink); return; }
  const p = s.p; c.lineCap = "round"; c.lineJoin = "round";
  c.globalAlpha = s.t === "hl" ? 0.38 : 1;
  c.strokeStyle = c.fillStyle = s.c === "ink" ? ink : s.c;
  c.lineWidth = s.t === "hl" ? s.w * 5 : s.w;
  if (s.d && s.t !== "hl" && s.t !== "text") c.setLineDash(DASH(s.d, s.w));
  if (s.t === "pen" || s.t === "hl") {
    c.beginPath(); c.moveTo(p[0], p[1]);
    if (p.length === 2) c.lineTo(p[0] + .01, p[1]);
    else { for (let i = 2; i < p.length - 2; i += 2) { const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2; c.quadraticCurveTo(p[i], p[i + 1], mx, my); } c.lineTo(p[p.length - 2], p[p.length - 1]); }
    c.stroke();
  } else if (s.t === "line" || s.t === "arrow") {
    c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[2], p[3]); c.stroke();
    const e = endsOf(s);
    if (e) {
      c.setLineDash([]);
      const a = Math.atan2(p[3] - p[1], p[2] - p[0]), L = Math.max(10, s.w * 3.5);
      if (e & 1) head(c, p[2], p[3], a, L);
      if (e & 2) head(c, p[0], p[1], a + Math.PI, L);
    }
  } else if (s.t === "rect") {
    const x = Math.min(p[0], p[2]), y = Math.min(p[1], p[3]), w = Math.abs(p[2] - p[0]), h = Math.abs(p[3] - p[1]);
    c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, 4); else c.rect(x, y, w, h); c.stroke();
  } else if (s.t === "ell") {
    c.beginPath(); c.ellipse((p[0] + p[2]) / 2, (p[1] + p[3]) / 2, Math.abs(p[2] - p[0]) / 2, Math.abs(p[3] - p[1]) / 2, 0, 0, 7); c.stroke();
  } else if (s.t === "text") {
    c.font = `500 ${textSize(s.w)}px ${css("--f-hand") || "cursive"}`; c.textBaseline = "top";
    String(s.s).split("\n").forEach((ln, i) => c.fillText(ln, p[0], p[1] + i * textSize(s.w) * 1.15));
  }
  c.globalAlpha = 1; c.setLineDash([]);
}
function redraw() {
  if (!W || !board) return;
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBg(cx, view, W, H, css("--board"), css("--board-dot"), board.bg);
  const ink = css("--ink");
  cx.setTransform(dpr * view.z, 0, 0, dpr * view.z, dpr * view.x, dpr * view.y);
  follow(live ? [...board.strokes, live] : board.strokes);
  for (const s of layered(board.strokes)) if (s !== editing) drawStroke(cx, s, ink);
  if (live) drawStroke(cx, live, ink);
  // a ring where an arrow end is sticking to a block
  const stuck = live || (mode === "handle" && sel) || null;
  if (stuck && (stuck.a0 || stuck.a1)) {
    cx.save(); cx.strokeStyle = cx.fillStyle = css("--accent") || "#2f5bea"; cx.lineWidth = 2 / view.z;
    [0, 1].forEach(j => { if (!stuck["a" + j]) return; const x = stuck.p[j * 2], y = stuck.p[j * 2 + 1]; cx.beginPath(); cx.arc(x, y, 9 / view.z, 0, 7); cx.stroke(); cx.globalAlpha = .14; cx.beginPath(); cx.arc(x, y, 14 / view.z, 0, 7); cx.fill(); cx.globalAlpha = 1; });
    cx.restore();
  }
  if (picks().length && !(sel && sel === editing)) drawSel(cx);
  if (marquee) drawMarquee(cx);
  placeCell();
  $("#wb-hint").hidden = board.strokes.length > 0 || !!live;
}
// selection: a dashed box, plus handles on the ends of a line or the corners of a shape
function handlesOf(s) {
  const p = s.p;
  if (s.t === "line" || s.t === "arrow") return [[p[0], p[1]], [p[2], p[3]]];
  if (s.t === "rect" || s.t === "ell") return [[p[0], p[1]], [p[2], p[1]], [p[2], p[3]], [p[0], p[3]]];
  return [];
}
function drawSel(c) {
  const list = picks(); if (!list.length) return;
  const bb = boundsOf(list); if (!bb) return;
  const px = 1 / view.z, pad = 6 * px, one = list.length === 1 ? list[0] : null;
  c.save(); c.strokeStyle = css("--accent") || "#2f5bea"; c.lineWidth = 1.5 * px; c.globalAlpha = 1;
  if (!one) {   // a group: each item lightly outlined inside the box
    c.globalAlpha = .35; c.lineWidth = px;
    for (const s of list) { const b = boundsOf([s]); if (b) c.strokeRect(b.x, b.y, b.w, b.h); }
    c.globalAlpha = 1; c.lineWidth = 1.5 * px;
  }
  if (!one || (one.t !== "line" && one.t !== "arrow")) { c.setLineDash([5 * px, 4 * px]); c.strokeRect(bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2); c.setLineDash([]); }
  c.fillStyle = css("--panel") || "#fff";
  if (one) for (const [x, y] of handlesOf(one)) { c.beginPath(); c.arc(x, y, 6 * px, 0, 7); c.fill(); c.stroke(); }
  const sh = scaleHandle();
  if (sh) { const r = 5.5 * px; c.beginPath(); c.rect(sh.x - r, sh.y - r, r * 2, r * 2); c.fill(); c.stroke(); }
  c.restore();
}
function drawMarquee(c) {
  const px = 1 / view.z, m = marquee, x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1), w = Math.abs(m.x1 - m.x0), h = Math.abs(m.y1 - m.y0);
  c.save(); c.fillStyle = c.strokeStyle = css("--accent") || "#2f5bea";
  c.globalAlpha = .08; c.fillRect(x, y, w, h);
  c.globalAlpha = .9; c.lineWidth = px; c.setLineDash([4 * px, 3 * px]); c.strokeRect(x, y, w, h);
  c.restore();
}
/* ---------- selection ---------- */
const onBoard = s => !!board && board.strokes.includes(s);
const locked = s => s.t === "img" && !!s.lock;
const picks = () => picked.filter(onBoard);
function pick(list) { picked = list.filter(onBoard); sel = picked.length === 1 ? picked[0] : null; drawStyles(); req(); }
/** The square corner handle that resizes the selection. Lines and shapes on their own use their own handles. */
function scaleHandle() {
  const l = picks(); if (!l.length || l.every(s => s.t === "text")) return null;
  if (l.length === 1 && l[0].t !== "pen" && l[0].t !== "hl" && l[0].t !== "img") return null;
  const bb = boundsOf(l), pad = 6 / view.z;
  return bb ? { x: bb.x + bb.w + pad, y: bb.y + bb.h + pad, bb } : null;
}
/** Everything the dragged box touches: inside it, or with a point inside it. */
function finishMarquee() {
  const m = marquee; marquee = null;
  const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1), y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
  if ((x1 - x0) * view.z < 4 && (y1 - y0) * view.z < 4) { pick(m.base); return; }
  const inside = s => {
    const b = boundsOf([s]); if (b && b.x >= x0 && b.y >= y0 && b.x + b.w <= x1 && b.y + b.h <= y1) return true;
    for (let i = 0; i < s.p.length; i += 2) if (s.p[i] >= x0 && s.p[i] <= x1 && s.p[i + 1] >= y0 && s.p[i + 1] <= y1) return true;
    return false;
  };
  pick([...new Set([...m.base, ...board.strokes.filter(s => !locked(s)).filter(inside)])]);
}
const shift = (list, dx, dy) => { for (const s of list) for (let i = 0; i < s.p.length; i += 2) { s.p[i] = rnd(s.p[i] + dx); s.p[i + 1] = rnd(s.p[i + 1] + dy); } };
function nudge(k, n) {
  const d = n / view.z, dx = k === "arrowleft" ? -d : k === "arrowright" ? d : 0, dy = k === "arrowup" ? -d : k === "arrowdown" ? d : 0;
  if (!dx && !dy) return;
  snapshot(); shift(picks(), dx, dy); save(); req();
}
/** Copied blocks get new ids; a copied arrow stays stuck only to blocks copied with it. */
function reId(l) {
  const ids = new Map();
  for (const s of l) if (s.t === "blk") { const n = "k" + uid(); ids.set(s.id, n); s.id = n; }
  for (const s of l) for (const j of ["a0", "a1"]) if (s[j]) { if (ids.has(s[j].b)) s[j].b = ids.get(s[j].b); else delete s[j]; }
}
/** Paste a copy, a little down and right of the last one, and select it. */
function pasteList(json) {
  pastes++;
  const l = JSON.parse(json), off = 16 * pastes / view.z;
  reId(l);
  shift(l, off, off);
  snapshot(); board.strokes.push(...l); save();
  if (tool !== "select") setTool("select");
  pick(l);
}
/** Ctrl/Cmd + A, C, X, V, D. True when handled. */
function editKeys(k, e) {
  const l = picks();
  if (k === "a") { e.preventDefault(); if (tool !== "select") setTool("select"); pick(board.strokes.filter(s => !locked(s))); return true; }
  if (k === "c" && l.length) { e.preventDefault(); clip = JSON.stringify(l); pastes = 0; clearClipboard(); ctx0.toast(l.length === 1 ? "Copied" : `Copied ${l.length}`); return true; }
  if (k === "x" && l.length) { e.preventDefault(); clip = JSON.stringify(l); pastes = 0; clearClipboard(); delSel(); return true; }
  if (k === "v") return true;   // the paste event does it: a copied picture, or else what you copied here
  if (k === "d" && l.length) { e.preventDefault(); pastes = 0; pasteList(JSON.stringify(l)); return true; }
  return false;
}
const req = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; redraw(); }); };

/* ---------- geometry ---------- */
function textBox_(s) { measure.font = `500 ${textSize(s.w)}px ${css("--f-hand")}`; const ls = String(s.s).split("\n"); return { w: Math.max(...ls.map(l => measure.measureText(l).width)), h: ls.length * textSize(s.w) * 1.15 }; }
function boundsOf(strokes) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const s of strokes) {
    const p = s.p; let ex = 0, ey = 0;
    if (s.t === "blk") { const bx = blkBox(s); a = Math.min(a, bx.x); b = Math.min(b, bx.y); c = Math.max(c, bx.x + bx.w); d = Math.max(d, bx.y + bx.h + (s.k === "arr" ? 18 : 0)); continue; }
    if (s.t === "text") { const bb = textBox_(s); ex = bb.w; ey = bb.h; }
    const pad = s.t === "hl" ? s.w * 2.5 : s.t === "img" ? 0 : s.w / 2;
    for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i] - pad); b = Math.min(b, p[i + 1] - pad); c = Math.max(c, p[i] + ex + pad); d = Math.max(d, p[i + 1] + ey + pad); }
  }
  return isFinite(a) ? { x: a, y: b, w: c - a, h: d - b } : null;
}
function segDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); }
function hits(s, x, y, r) {
  if (s.t === "img") { const b = boxOf(s.p); return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h; }
  if (s.t === "blk") { const b = blkBox(s); return x > b.x - r && x < b.x + b.w + r && y > b.y - r && y < b.y + b.h + r; }
  const p = s.p, pad = r + (s.t === "hl" ? s.w * 2.5 : s.w / 2);
  if (s.t === "pen" || s.t === "hl") { if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) < pad; for (let i = 0; i < p.length - 2; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < pad) return true; return false; }
  if (s.t === "line" || s.t === "arrow") return segDist(x, y, p[0], p[1], p[2], p[3]) < pad;
  if (s.t === "rect") { const [a, b, c, d] = p; return segDist(x, y, a, b, c, b) < pad || segDist(x, y, c, b, c, d) < pad || segDist(x, y, c, d, a, d) < pad || segDist(x, y, a, d, a, b) < pad; }
  if (s.t === "ell") {
    const ccx = (p[0] + p[2]) / 2, ccy = (p[1] + p[3]) / 2, rx = Math.abs(p[2] - p[0]) / 2 || 1, ry = Math.abs(p[3] - p[1]) / 2 || 1;
    for (let i = 0; i < 48; i++) { const a1 = i / 48 * Math.PI * 2, a2 = (i + 1) / 48 * Math.PI * 2; if (segDist(x, y, ccx + rx * Math.cos(a1), ccy + ry * Math.sin(a1), ccx + rx * Math.cos(a2), ccy + ry * Math.sin(a2)) < pad) return true; }
    return false;
  }
  if (s.t === "text") { const b = textBox_(s); return x > p[0] - r && x < p[0] + b.w + r && y > p[1] - r && y < p[1] + b.h + r; }
  return false;
}

/* ---------- pointer input ---------- */
const pointers = new Map();
let mode = null, start = null, pinch = null, erasedAny = false, spaceDown = false;
// Once a stylus is used, fingers move and zoom the board instead of drawing (so a resting palm can't scribble).
let penSeen = false;
// a quick tap with two fingers undoes, with three redoes: { t, max, moved }
let gest = null;
function local(e) { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
const coalesced = e => { const list = e.getCoalescedEvents ? e.getCoalescedEvents() : []; return list.length ? list : [e]; };
function onDown(e) {
  if (e.target.closest(".wb-dock,.wb-zoom,.wb-text-in,.wb-sym,.wb-cell-in,.wb-deck,.wb-classchip,.wb-pnav")) return;
  closeMenu();
  stage.setPointerCapture(e.pointerId);
  const [sx, sy] = local(e); pointers.set(e.pointerId, [sx, sy]);
  if (e.pointerType === "pen" && !penSeen && lsGet("wb-pen") !== "1") { penSeen = lsGet("wb-fingers") !== "1"; lsSet("wb-pen", "1"); }
  if (e.pointerType === "touch") {
    if (pointers.size === 1 || !gest) gest = { t: Date.now(), max: 0, moved: false };
    gest.max = Math.max(gest.max, pointers.size);
  }
  if (pointers.size === 2) {
    live = null; mode = "pinch";
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, v: { ...view } };
    req(); return;
  }
  if (pointers.size > 2) return;
  commitCell(); commitText();
  const [wx, wy] = toWorld(sx, sy);
  if (e.button === 1 || e.button === 2 || spaceDown || tool === "hand" || (penSeen && e.pointerType === "touch")) { mode = "pan"; start = { sx, sy, vx: view.x, vy: view.y }; stage.classList.add("panning"); e.preventDefault(); return; }
  if (e.pointerType === "pen" && (e.buttons & 32)) { mode = "erase"; erasedAny = false; eraseAt(wx, wy); return; }   // the pen's eraser end
  if (tool === "text") { const t = topHit(wx, wy, x => x.t === "text"); if (t) editText(t); else openText(sx, sy, wx, wy); mode = null; return; }
  if (tool === "select") { selDown(sx, sy, wx, wy, e); return; }
  if (tool === "blk") { blkDown(wx, wy); mode = null; return; }
  if (tool === "eraser") { mode = "erase"; erasedAny = false; eraseAt(wx, wy); return; }
  mode = "draw";
  if (tool === "pen" || tool === "hl") live = { t: tool, c: tool === "hl" ? hlColor : color, w: size, p: [rnd(wx), rnd(wy)] };
  else live = { t: tool, c: color, w: size, p: [rnd(wx), rnd(wy), rnd(wx), rnd(wy)] };
  if (tool === "line" || tool === "arrow") { live.e = ends[tool]; const sn = snapAt(wx, wy); if (sn) live.a0 = sn; }
  if (dash && tool !== "hl") live.d = dash;
  req();
}
function onMove(e) {
  if (!pointers.has(e.pointerId)) return;
  const [sx, sy] = local(e); pointers.set(e.pointerId, [sx, sy]);
  if (mode === "pinch" && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (gest && (Math.abs(d - pinch.d) > 10 || Math.hypot(mx - pinch.cx, my - pinch.cy) > 10)) gest.moved = true;
    const z = clampZ(pinch.v.z * d / pinch.d), wx = (pinch.cx - pinch.v.x) / pinch.v.z, wy = (pinch.cy - pinch.v.y) / pinch.v.z;
    view = { x: mx - wx * z, y: my - wy * z, z }; updateZoom(); req(); return;
  }
  if (mode === "pan") { view.x = start.vx + (sx - start.sx); view.y = start.vy + (sy - start.sy); req(); return; }
  if (mode === "erase") { for (const ce of coalesced(e)) { const [a, b] = local(ce); const [x, y] = toWorld(a, b); eraseAt(x, y); } return; }
  if ((mode === "move" || mode === "handle" || mode === "scale") && start) {
    if (!start.moved) { if (Math.hypot(sx - start.sx, sy - start.sy) < 3) return; snapshot(); start.moved = true; unstick(); }
    const [x, y] = toWorld(sx, sy);
    if (mode === "move") {
      const dx = x - start.wx, dy = y - start.wy;
      start.list.forEach((s, k) => { const o = start.origs[k]; for (let i = 0; i < s.p.length; i += 2) { s.p[i] = rnd(o[i] + dx); s.p[i + 1] = rnd(o[i + 1] + dy); } });
    } else if (mode === "scale") {   // grow or shrink from the top-left corner, same shape
      const b = start.bb, f = Math.max(0.05, ((x - b.x) + (y - b.y)) / ((start.wx - b.x) + (start.wy - b.y) || 1));
      start.list.forEach((s, k) => { const o = start.origs[k]; for (let i = 0; i < s.p.length; i += 2) { s.p[i] = rnd(b.x + (o[i] - b.x) * f); s.p[i + 1] = rnd(b.y + (o[i + 1] - b.y) * f); } });
    } else if (sel) {
      const p = sel.p;
      if (sel.t === "line" || sel.t === "arrow") {
        p[start.i * 2] = rnd(x); p[start.i * 2 + 1] = rnd(y);
        const other = sel["a" + (1 - start.i)], sn = snapAt(x, y, other && other.b);
        if (sn) sel["a" + start.i] = sn; else delete sel["a" + start.i];
      }
      else { const i = start.i; if (i === 0 || i === 3) p[0] = rnd(x); else p[2] = rnd(x); if (i < 2) p[1] = rnd(y); else p[3] = rnd(y); }
    }
    req(); return;
  }
  if (mode === "marquee" && marquee) { const [x, y] = toWorld(sx, sy); marquee.x1 = x; marquee.y1 = y; req(); return; }
  if (mode === "draw" && live) {
    if (live.t === "pen" || live.t === "hl") {
      for (const ce of coalesced(e)) { const [a, b] = local(ce); const [x, y] = toWorld(a, b); const p = live.p; if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) * view.z > 1.5) p.push(rnd(x), rnd(y)); }
    } else {
      let [x, y] = toWorld(sx, sy); const p = live.p;
      if (e.shiftKey) {
        if (live.t === "rect" || live.t === "ell") { const d = Math.max(Math.abs(x - p[0]), Math.abs(y - p[1])); x = p[0] + Math.sign(x - p[0] || 1) * d; y = p[1] + Math.sign(y - p[1] || 1) * d; }
        else { const a = Math.round(Math.atan2(y - p[1], x - p[0]) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(x - p[0], y - p[1]); x = p[0] + r * Math.cos(a); y = p[1] + r * Math.sin(a); }
      } else if (live.t === "line" || live.t === "arrow") {
        const a = Math.atan2(y - p[1], x - p[0]), a45 = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
        if (Math.abs(a - a45) < 0.07) { const r = Math.hypot(x - p[0], y - p[1]); x = p[0] + r * Math.cos(a45); y = p[1] + r * Math.sin(a45); }
      }
      p[2] = rnd(x); p[3] = rnd(y);
      if (live.t === "line" || live.t === "arrow") { const sn = snapAt(x, y, live.a0 && live.a0.b); if (sn) live.a1 = sn; else delete live.a1; }
    }
    req();
  }
}
function onUp(e) {
  if (!pointers.has(e.pointerId)) return; pointers.delete(e.pointerId);
  if (gest && e.pointerType === "touch" && pointers.size === 0) {
    const g = gest; gest = null;
    if (!g.moved && g.max >= 2 && Date.now() - g.t < 350) { mode = null; live = null; marquee = null; if (g.max === 2) undo(); else redo(); req(); return; }
  }
  if (mode === "pinch") { if (pointers.size === 0) { mode = null; saveView(); } return; }
  if (mode === "pan") { stage.classList.remove("panning"); mode = null; saveView(); return; }
  if (mode === "erase") { if (erasedAny) save(); mode = null; return; }
  if (mode === "marquee") { if (marquee) finishMarquee(); mode = null; return; }
  if (mode === "move" || mode === "handle" || mode === "scale") {
    if (start.moved) save();
    else if (mode === "move" && start.was && sel && sel.t === "text") editText(sel);   // tap a selected text again to retype it
    else if (mode === "move" && start.was && sel && sel.t === "blk") { const i = cellAt(sel, start.wx, start.wy); if (i != null) editCell(sel, i); }   // or a block cell to fill it
    mode = null; return;
  }
  if (mode === "draw" && live) {
    const p = live.p, tiny = (live.t !== "pen" && live.t !== "hl") && Math.hypot(p[2] - p[0], p[3] - p[1]) * view.z < 4 && !(live.a0 && live.a1);
    if (!tiny) { snapshot(); board.strokes.push(live); save(); }
    live = null; req();
  }
  mode = null;
}
function topHit(x, y, ok = () => true) {
  const r = 8 / view.z;
  for (let i = board.strokes.length - 1; i >= 0; i--) { const s = board.strokes[i]; if (ok(s) && !locked(s) && hits(s, x, y, r)) return s; }
  return null;
}
function selDown(sx, sy, wx, wy, e) {
  const list = picks(), r = 12 / view.z;
  if (sel) { const i = handlesOf(sel).findIndex(([x, y]) => Math.hypot(x - wx, y - wy) < r); if (i >= 0) { mode = "handle"; start = { i, sx, sy, moved: false }; return; } }
  const sh = scaleHandle();
  if (sh && Math.hypot(sh.x - wx, sh.y - wy) < r) { mode = "scale"; start = { sx, sy, wx: sh.x, wy: sh.y, bb: sh.bb, list, origs: list.map(s => s.p.slice()), moved: false }; return; }
  const hit = topHit(wx, wy);
  if (hit && e && e.shiftKey) { pick(list.includes(hit) ? list.filter(s => s !== hit) : [...list, hit]); mode = null; return; }
  if (hit) {
    const keep = list.includes(hit), group = keep ? list : [hit];
    if (!keep) pick(group);
    mode = "move"; start = { sx, sy, wx, wy, list: group, origs: group.map(s => s.p.slice()), moved: false, was: keep && group.length === 1 }; return;
  }
  // inside a group's box (between its items) still drags the group
  const bb = list.length > 1 ? boundsOf(list) : null;
  if (bb && wx >= bb.x && wx <= bb.x + bb.w && wy >= bb.y && wy <= bb.y + bb.h) { mode = "move"; start = { sx, sy, wx, wy, list, origs: list.map(s => s.p.slice()), moved: false, was: false }; return; }
  // empty space: drag a box to select what's inside (Shift adds to what's selected)
  if (!(e && e.shiftKey)) pick([]);
  const im = [...board.strokes].reverse().find(s => locked(s) && hits(s, wx, wy, 0));
  if (im) lockChip(im); else hideLockChip();
  mode = "marquee"; marquee = { x0: wx, y0: wy, x1: wx, y1: wy, base: e && e.shiftKey ? list : [] }; req();
}
function delSel() {
  const l = picks(); if (!l.length) return;
  snapshot(); board.strokes = board.strokes.filter(x => !l.includes(x)); save(); pick([]);
}
function eraseAt(x, y) {
  const r = 10 / view.z, before = board.strokes.length;
  const keep = board.strokes.filter(s => s.t === "img" || !hits(s, x, y, r));
  if (keep.length !== before) { if (!erasedAny) snapshot(); erasedAny = true; board.strokes = keep; req(); }
}
/** Arrows dragged away from their blocks come unstuck (unless their blocks move with them). */
function unstick() {
  if (mode !== "move") return;
  const ids = new Set(start.list.filter(s => s.t === "blk").map(s => s.id));
  for (const s of start.list) for (const j of ["a0", "a1"]) if (s[j] && !ids.has(s[j].b)) delete s[j];
}
const clearClipboard = () => { navigator.clipboard?.writeText("").catch(() => {}); };   // so Ctrl+V pastes these, not an older screenshot

/* ---------- blocks: placing and typing ---------- */
function blkDown(wx, wy) {
  const hit = topHit(wx, wy, x => x.t === "blk");
  if (hit) { const i = cellAt(hit, wx, wy); if (i != null) editCell(hit, i); return; }
  const s = { t: "blk", k: blkKind, id: "k" + uid(), c: color, p: [0, 0], v: BLK_START[blkKind].slice() };
  const bx = blkBox(s); s.p = [rnd(wx - bx.w / 2), rnd(wy - bx.h / 2)];
  snapshot(); board.strokes.push(s); save(); req();
  if (bx.cells.length) editCell(s, 0);
}
function editCell(s, i) {
  commitText();
  if (cellEd && cellEd.s === s) { moveCell(i); return; }
  commitCell();
  const inp = document.createElement("input"); inp.className = "wb-cell-in";
  inp.setAttribute("aria-label", "Type in the block"); inp.autocomplete = "off"; inp.spellcheck = false;
  stage.appendChild(inp);
  cellEd = { el: inp, s, i, before: JSON.stringify(board.strokes) };
  inp.addEventListener("input", () => { if (cellEd && cellEd.el === inp) { cellEd.s.v[cellEd.i] = inp.value; req(); } });
  inp.addEventListener("keydown", e => {
    if (!cellEd || cellEd.el !== inp) return;
    const { s: b, i: at } = cellEd;
    if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); commitCell(); return; }
    if (e.key === "Tab") { e.preventDefault(); stepCell(e.shiftKey ? -1 : 1); return; }
    if (e.key === "Backspace" && !inp.value) {   // backspace in an empty last cell takes it away
      if ((b.k === "arr" || b.k === "bucket") && b.v.length > 1 && at === b.v.length - 1) { e.preventDefault(); b.v.pop(); moveCell(at - 1); }
      else if (b.k === "frame" && at > 2 && at % 2 === 1 && !b.v[at + 1] && at + 1 >= b.v.length - 1) { e.preventDefault(); b.v.splice(at, 2); moveCell(at - 1); }
    }
  });
  inp.addEventListener("blur", () => setTimeout(() => { if (cellEd && cellEd.el === inp && document.activeElement !== inp) commitCell(); }, 0));
  moveCell(i);
}
function placeCell() {
  if (!cellEd) return;
  const { el, s, i } = cellEd, cl = blkBox(s).cells.find(c => c.i === i); if (!cl) return;
  const z = view.z, fs = s.k === "frame" ? 15 : s.k === "bucket" ? 18 : 22;
  Object.assign(el.style, { left: cl.x * z + view.x + "px", top: cl.y * z + view.y + "px", width: (cl.tw || cl.w) * z + "px", height: cl.h * z + "px",
    fontSize: fs * z + "px", fontFamily: cl.mono ? MONO : "", fontWeight: cl.i === 0 && s.k === "frame" ? "600" : "500",
    textAlign: cl.left ? "left" : cl.right ? "right" : "center", color: !s.c || s.c === "ink" ? "var(--ink)" : s.c,
    borderRadius: s.k === "tree" ? "50%" : "" });
}
function moveCell(i) {
  if (!cellEd) return;
  const { el, s } = cellEd;
  if (!blkBox(s).cells.some(c => c.i === i)) { commitCell(); return; }
  cellEd.i = i; el.value = s.v[i] ?? "";
  placeCell(); req();
  setTimeout(() => { if (cellEd && cellEd.el === el) { el.focus(); el.select(); } }, 0);
}
/** Tab: the next cell. Off the end of an array, bucket or frame adds a cell (or a row). */
function stepCell(d) {
  const { s, i } = cellEd, n = blkBox(s).cells.length;
  let j = i + d;
  if (j < 0) { commitCell(); return; }
  if (j >= n) {
    if (s.k === "arr" || s.k === "bucket") s.v.push("");
    else if (s.k === "frame") { while (s.v.length < n) s.v.push(""); s.v.push("", ""); j = n; }
    else { commitCell(); return; }
  }
  moveCell(j);
}
function commitCell() {
  if (!cellEd) return;
  const ce = cellEd; cellEd = null; ce.el.remove();
  ce.s.v = ce.s.v.map(x => String(x ?? "").trim());
  if (onBoard(ce.s) && JSON.stringify(board.strokes) !== ce.before) {
    undoStack.push(ce.before); if (undoStack.length > 60) undoStack.shift(); redoStack = []; updateUndo(); save();
  }
  req();
}

/* ---------- pictures: paste, drop, slides, phone ---------- */
let lockT = null;
function lockChip(im) {
  const chip = $("#wb-lockchip"); if (!chip) return;
  chip.innerHTML = `<span class="wb-cc-ic wb-lk">${svg("lock")}</span><span><b>${esc(im.n || "This picture")} is locked</b> under your ink</span><button class="wb-unlock" data-unlock>Unlock</button><button data-x aria-label="Dismiss">${svg("x")}</button>`;
  chip.hidden = false;
  chip.onclick = e => { if (e.target.closest("[data-x]")) hideLockChip(); else if (e.target.closest("[data-unlock]")) { hideLockChip(); unlockImg(im); } };
  clearTimeout(lockT); lockT = setTimeout(hideLockChip, 7000);
}
function hideLockChip() { const c = root && $("#wb-lockchip"); if (c) c.hidden = true; }
function unlockImg(im) {
  if (!onBoard(im)) return;
  snapshot(); delete im.lock; save();
  setTool("select"); pick([im]);
  ctx0.toast("Unlocked. Drag to move, the corner to resize.");
}
const MAX_SIDE = 2400;
/** Big photos are scaled down (and made JPEG) so boards stay quick to sync. */
async function prepImage(file) {
  const bm = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bm.width, bm.height));
  if (k === 1 && file.size < 1.5e6) return { file, bm };
  const c = document.createElement("canvas"); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
  c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", .88));
  return { file: new File([blob], String(file.name || "Picture").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }), bm: await createImageBitmap(blob) };
}
async function addImage(file, at, n) {
  if (!board) return null;
  const b0 = board;
  try {
    const { file: f, bm } = await prepImage(file);
    const name = f.name && !/^image\.\w+$/.test(f.name) ? f.name : `Pasted ${new Date().toLocaleString().replace(/[/:]/g, "-")}.png`;
    const rec = await files.add(f, { scope: "whiteboard", owner: "whiteboard:" + b0.id, name });
    imgs.set(rec.id, bm);
    if (board !== b0) return null;
    return placeImg(rec.id, bm.width, bm.height, at, n);
  } catch (e) {
    ctx0.toast(e && e.message === "too-big" ? "That file is too big." : "Couldn't add that picture.");
    return null;
  }
}
let lastPlaced = null;
/** Put a picture on the board: where it was dropped, below the last slide, or in the middle. */
function placeImg(f, iw, ih, at, n) {
  const vw = W / view.z, vh = H / view.z, k = Math.min(Math.min(vw * .7, 900) / iw, (vh * .65) / ih, 1);
  const w = iw * k, h = ih * k;
  let x, y;
  if (at === "below" && lastPlaced && onBoard(lastPlaced)) { const b = boxOf(lastPlaced.p); x = b.x; y = b.y + b.h + 32; }
  else { const [cx0, cy0] = Array.isArray(at) ? at : toWorld(W / 2, H / 2); x = cx0 - w / 2; y = cy0 - h / 2; }
  const s = { t: "img", f, p: [rnd(x), rnd(y), rnd(x + w), rnd(y + h)], lock: true, ...(n ? { n } : {}) };
  snapshot(); board.strokes.unshift(s); save(); lastPlaced = s;
  const top = y * view.z + view.y, bottom = (y + h) * view.z + view.y;
  if (top < 56 || bottom > H - 90) { view.x = W / 2 - (x + w / 2) * view.z; view.y = H / 2 - (y + h / 2) * view.z; saveView(); }
  req(); lockChip(s);
  return s;
}
function addFile(f, at) {
  if (files.isPdf(f)) openDeck(f, f.name || "Slides.pdf");
  else if (files.isImage(f)) addImage(f, at);
  else ctx0.toast("Only pictures and PDFs go on the board.");
}

/* ---------- a PDF's slides, beside the board ---------- */
let deck = null;   // { el, pdf, name, token, placed }
async function openDeck(blob, name) {
  closeDeck();
  const el = document.createElement("aside"); el.className = "wb-deck"; el.setAttribute("aria-label", "Slides");
  stage.appendChild(el); root.classList.add("wb-has-deck");
  const token = {}; deck = { el, token, name, placed: false };
  const top = n => `<div class="wb-dk-top"><span class="wb-dk-pdf">PDF</span><span class="grow"><b>${esc(name)}</b><small>${n}</small></span><button class="icon-btn" data-close aria-label="Close slides">${svg("x")}</button></div>`;
  el.innerHTML = top("Opening…");
  el.onclick = async e => {
    if (e.target.closest("[data-close]")) { closeDeck(); return; }
    const b = e.target.closest("[data-pg]"); if (!b || b.classList.contains("busy") || !deck || !deck.pdf) return;
    b.classList.add("busy");
    try { await addPage(+b.dataset.pg); b.classList.add("used"); } catch (err) { ctx0.toast("Couldn't add that slide."); }
    b.classList.remove("busy");
  };
  let pdf;
  try { const pdfjs = await loadPdfjs(); pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise; }
  catch (e) { if (deck && deck.token === token) { closeDeck(); ctx0.toast("Couldn't open that PDF."); } return; }
  if (!deck || deck.token !== token) { pdf.destroy(); return; }
  deck.pdf = pdf;
  const n = pdf.numPages;
  el.innerHTML = top(`${n} slide${n === 1 ? "" : "s"}`) + `<div class="wb-dk-lab">Click a slide to put it on the board</div>
    <div class="wb-dk-list">${[...Array(n)].map((_, i) => `<button class="wb-dk-s" data-pg="${i + 1}"><canvas></canvas><span>Slide ${i + 1}</span></button>`).join("")}</div>
    <p class="wb-dk-note">Your ink stays on the board, so the PDF stays clean.</p>`;
  const d = window.devicePixelRatio || 1;
  for (const c of el.querySelectorAll("canvas")) {   // thumbnails, one at a time
    if (!deck || deck.token !== token) return;
    try {
      const pg = await pdf.getPage(+c.parentElement.dataset.pg), vp = pg.getViewport({ scale: 216 * d / pg.getViewport({ scale: 1 }).width });
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    } catch (e) { /* leave it blank */ }
  }
}
async function addPage(n) {
  const dk = deck, pg = await dk.pdf.getPage(n), vp = pg.getViewport({ scale: Math.min(4, 1800 / pg.getViewport({ scale: 1 }).width) });
  const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: g, viewport: vp }).promise;
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", .9));
  const file = new File([blob], `${dk.name.replace(/\.pdf$/i, "")} slide ${n}.jpg`, { type: "image/jpeg" });
  const s = await addImage(file, dk.placed ? "below" : null, `Slide ${n}`);
  if (s) dk.placed = true;
}
function closeDeck() {
  if (!deck) return;
  deck.el.remove(); if (deck.pdf) deck.pdf.destroy(); deck = null;
  root.classList.remove("wb-has-deck");
}
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
async function addMenu(anchor) {
  const [all, ms] = await Promise.all([files.list().catch(() => []), ctx0.store.list("milestones").catch(() => [])]);
  const plans = new Map(ms.map(r => [r.id, r.data || {}]));
  const planOf = f => { const m = /^milestones:([^:]+)/.exec(f.owner || ""); return m ? plans.get(m[1]) : null; };
  const mine = f => !!board.course && (planOf(f) || {}).course === board.course;
  const pdfs = all.filter(f => files.isPdf(f)).sort((a, b) => (mine(b) - mine(a)) || (b.created - a.created)).slice(0, 4);
  const photos = all.filter(f => f.scope === "transfer" && files.isImage(f)).slice(0, 3);
  const row = (attrs, ico, title, sub) => `<button class="wb-mi wb-add-mi" ${attrs}>${ico}<span class="grow"><b>${title}</b><small>${sub}</small></span></button>`;
  const html = `<div class="wb-mlabel">Slides from your class files</div>` +
    (pdfs.length ? pdfs.map(f => row(`data-file="${f.id}"`, `<span class="wb-add-ic wb-add-pdf">PDF</span>`, esc(f.name), esc(planOf(f) ? `${planOf(f).course ? planOf(f).course + " · " : ""}${planOf(f).title || ""}` : ago(f.created)))).join("")
      : `<p class="wb-mnote">PDFs you add to a milestone show up here.</p>`) +
    `<div class="wb-mlabel">Photo from your phone</div>` +
    (photos.length ? photos.map(f => row(`data-file="${f.id}"`, `<span class="wb-add-ic">${appIcon("transfer")}</span>`, esc(f.name), esc(`${f.from || "Transfer"} · ${ago(f.created)}`))).join("")
      : `<p class="wb-mnote">Send a photo with Transfer on your phone and it shows up here.</p>`) +
    `<div class="wb-msep"></div>` +
    row(`data-act="paste"`, `<span class="wb-add-ic">${svg("copy")}</span>`, "Paste a screenshot", "Ctrl+V anywhere on the board") +
    row(`data-act="file"`, `<span class="wb-add-ic">${svg("fileUp")}</span>`, "Image or PDF file", "From this device");
  openMenu(anchor, html, m => {
    m.querySelectorAll("[data-file]").forEach(b => b.onclick = async () => {
      closeMenu();
      const f = all.find(x => x.id === b.dataset.file); if (!f) return;
      try { const bl = await files.blob(f.id); addFile(new File([bl], f.name, { type: f.type || bl.type }), null); }
      catch (e) { ctx0.toast("That file isn't on this device yet."); }
    });
    m.querySelector('[data-act="paste"]').onclick = async () => {
      closeMenu();
      try {
        for (const it of await navigator.clipboard.read()) { const t = it.types.find(x => x.startsWith("image/")); if (t) { addImage(new File([await it.getType(t)], "image.png", { type: t })); return; } }
        ctx0.toast("No picture copied. Take a screenshot, then press Ctrl+V on the board.");
      } catch (e) { ctx0.toast("Press Ctrl+V on the board to paste a screenshot."); }
    };
    m.querySelector('[data-act="file"]').onclick = () => { closeMenu(); $("#wb-file").click(); };
  });
}

/* ---------- zoom ---------- */
function zoomAt(sx, sy, f) { const z = clampZ(view.z * f), wx = (sx - view.x) / view.z, wy = (sy - view.y) / view.z; view = { x: sx - wx * z, y: sy - wy * z, z }; updateZoom(); req(); saveView(); }
function updateZoom() { const el = $("#wb-zlvl"); if (el) el.textContent = Math.round(view.z * 100) + "%"; }
function fit() {
  const bb = boundsOf(board.strokes), top = 64, bottom = 120;
  if (!bb) view = { x: 0, y: 0, z: 1 };
  else {
    const pad = 40, z = clampZ(Math.min((W - pad * 2) / Math.max(bb.w, 1), (H - top - bottom - pad) / Math.max(bb.h, 1), 2));
    view = { x: W / 2 - (bb.x + bb.w / 2) * z, y: top + (H - top - bottom) / 2 - (bb.y + bb.h / 2) * z, z };
  }
  updateZoom(); req(); saveView();
}

/* ---------- text ---------- */
// math: a short row of recent symbols next to the text box, a "more" grid sorted into tabs,
// and shortcuts that turn into symbols as you type
const SYM_TABS = [
  ["Math", ["²", "³", "ⁿ", "√", "∛", "π", "∞", "±", "×", "÷", "·", "°", "≈", "≠", "≤", "≥"]],
  ["Greek", ["α", "β", "γ", "δ", "Δ", "ε", "θ", "λ", "μ", "π", "ρ", "σ", "Σ", "φ", "ω", "Ω"]],
  ["Arrows", ["→", "←", "↔", "↑", "↓", "⇒", "⇐", "⇔", "∴", "∵"]],
  ["Calculus", ["∫", "∬", "∮", "∑", "∏", "∂", "∇", "Δ", "lim", "∞", "dx", "dy"]],
  ["Sets", ["∈", "∉", "⊂", "⊆", "∪", "∩", "∅", "∀", "∃", "¬", "∧", "∨", "ℝ", "ℕ", "ℤ", "ℚ"]],
];
const SYM_START = ["²", "√", "π", "θ", "≤", "≥", "≠", "→"];
const symRecent = () => { try { const r = JSON.parse(lsGet("wb-sym-recent")); if (Array.isArray(r) && r.length) return r.slice(0, 8); } catch (e) { /* fall through */ } return SYM_START; };
const symUsed = c => lsSet("wb-sym-recent", JSON.stringify([c, ...symRecent().filter(x => x !== c)].slice(0, 8)));
const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ" };
const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", i: "ᵢ", n: "ₙ", o: "ₒ", x: "ₓ" };
const PAIRS = [["←>", "↔"], ["<=", "≤"], [">=", "≥"], ["!=", "≠"], ["->", "→"], ["<-", "←"], ["=>", "⇒"], ["+-", "±"], ["~=", "≈"]];
const WORDS = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", theta: "θ", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", Sigma: "Σ", phi: "φ", omega: "ω", Omega: "Ω",
  sqrt: "√", inf: "∞", infty: "∞", int: "∫", sum: "∑", prod: "∏", partial: "∂", nabla: "∇", times: "×", div: "÷", pm: "±", approx: "≈", neq: "≠", leq: "≤", geq: "≥",
  in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", empty: "∅", forall: "∀", exists: "∃", deg: "°", therefore: "∴", to: "→", cdot: "·", R: "ℝ", N: "ℕ", Z: "ℤ" };
function autoSym(inp) {
  const pos = inp.selectionStart; if (pos !== inp.selectionEnd) return;
  const before = inp.value.slice(0, pos); let m, rep = null, len = 0;
  if ((m = before.match(/\^(.)$/)) && SUP[m[1]]) { rep = SUP[m[1]]; len = 2; }
  else if ((m = before.match(/_(.)$/)) && SUB[m[1]]) { rep = SUB[m[1]]; len = 2; }
  else if ((m = before.match(/\\([A-Za-z]+)([^A-Za-z])$/)) && WORDS[m[1]]) { rep = WORDS[m[1]] + (m[2] === " " ? "" : m[2]); len = m[0].length; }
  else for (const [a, b] of PAIRS) if (before.endsWith(a)) { rep = b; len = a.length; break; }
  if (rep !== null) inp.setRangeText(rep, pos - len, pos, "end");
}
const finishSym = v => v.replace(/\\([A-Za-z]+)$/, (w, k) => WORDS[k] || w);
function openSyms(inp, sx, sy, fontPx, grow) {
  const bar = document.createElement("div"); bar.className = "wb-sym surface";
  const btn = c => `<button type="button" data-s="${c}">${c}</button>`;
  let tab = Math.max(0, SYM_TABS.findIndex(t => t[0] === lsGet("wb-sym-tab")));
  const paintRow = () => { bar.querySelector(".wb-sym-row").innerHTML = symRecent().map(btn).join("") + `<button type="button" class="wb-sym-more" data-more aria-expanded="${!bar.querySelector(".wb-sym-pan").hidden}">more</button>`; };
  const paintPan = () => {
    bar.querySelector(".wb-sym-tabs").innerHTML = SYM_TABS.map(([n], i) => `<button type="button" data-tab="${i}" aria-pressed="${i === tab}">${n}</button>`).join("");
    bar.querySelector(".wb-sym-grid").innerHTML = SYM_TABS[tab][1].map(btn).join("");
  };
  bar.innerHTML = `<div class="wb-sym-row"></div><div class="wb-sym-pan" hidden><div class="wb-sym-tabs"></div><div class="wb-sym-grid"></div>
    <p class="wb-sym-tip">Or type them: ${[["^2", "²"], ["x_1", "x₁"], ["&lt;=", "≤"], ["-&gt;", "→"], ["\\pi", "π"]].map(([k, v]) => `<span><kbd>${k}</kbd> ${v}</span>`).join("")}</p></div>`;
  stage.appendChild(bar); paintRow(); paintPan();
  // sits just above the text box (or below it near the top); the grid opens away from the text
  const place = () => {
    const up = sy - bar.offsetHeight - 8 > 64;
    bar.classList.toggle("up", up);
    bar.style.left = Math.max(8, Math.min(sx, W - bar.offsetWidth - 8)) + "px";
    bar.style.top = (up ? sy - bar.offsetHeight - 8 : sy + fontPx * 1.2 + 10) + "px";
  };
  place();
  const keep = e => e.preventDefault();   // keep the text box focused
  bar.addEventListener("pointerdown", keep); bar.addEventListener("mousedown", keep);
  bar.addEventListener("click", e => {
    if (e.target.closest("[data-more]")) { const p = bar.querySelector(".wb-sym-pan"); p.hidden = !p.hidden; paintRow(); place(); return; }
    const t = e.target.closest("[data-tab]");
    if (t) { tab = +t.dataset.tab; lsSet("wb-sym-tab", SYM_TABS[tab][0]); paintPan(); place(); return; }
    const b = e.target.closest("[data-s]"); if (!b) return;
    inp.setRangeText(b.dataset.s, inp.selectionStart, inp.selectionEnd, "end"); grow(); inp.focus();
    if (b.closest(".wb-sym-grid")) { symUsed(b.dataset.s); paintRow(); }   // picks from the grid join the row; the row itself stays put under your finger
  });
  symBar = bar;
}
function editText(s) {
  commitText(); sel = s; picked = [s];
  openText(s.p[0] * view.z + view.x, s.p[1] * view.z + view.y, s.p[0], s.p[1], s);
}
function openText(sx, sy, wx, wy, old = null) {
  const w = old ? old.w : size, c = old ? old.c : color;
  const inp = document.createElement("textarea"); inp.className = "wb-text-in"; inp.rows = 1;
  inp.style.left = sx + "px"; inp.style.top = sy + "px"; inp.style.fontSize = textSize(w) * view.z + "px";
  inp.style.color = c === "ink" ? "var(--ink)" : c; inp.setAttribute("aria-label", old ? "Edit text" : "Type text");
  if (old) inp.value = old.s;
  stage.appendChild(inp);
  const grow = () => { inp.style.height = "auto"; inp.style.height = inp.scrollHeight + "px"; inp.style.width = "auto"; inp.style.width = Math.max(60, inp.scrollWidth + 8) + "px"; };
  inp.addEventListener("input", e => { if (e.inputType === "insertText") autoSym(inp); grow(); }); grow();
  inp.addEventListener("keydown", e => { if (e.key === "Escape") { inp.value = old ? old.s : ""; commitText(); } else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitText(); } });
  inp.addEventListener("blur", () => setTimeout(commitText, 0));
  textBox = { el: inp, wx, wy, c, w, old };
  if (old) { editing = old; req(); }
  openSyms(inp, sx, sy, textSize(w) * view.z, grow);
  setTimeout(() => { inp.focus(); if (old) inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
}
function commitText() {
  if (!textBox) return; const tb = textBox; textBox = null; editing = null;
  const v = finishSym(tb.el.value).replace(/\s+$/, ""); tb.el.remove();
  if (symBar) { symBar.remove(); symBar = null; }
  if (tb.old) {   // retyped an existing text: empty deletes it
    const o = tb.old;
    if (board.strokes.includes(o)) {
      if (!v) { snapshot(); board.strokes = board.strokes.filter(x => x !== o); if (sel === o) { sel = null; picked = []; } save(); }
      else if (v !== o.s) { snapshot(); o.s = v; save(); }
    }
    drawStyles(); req(); return;
  }
  if (v) { snapshot(); board.strokes.push({ t: "text", c: tb.c, w: tb.w, p: [rnd(tb.wx), rnd(tb.wy)], s: v }); save(); req(); }
}

/* ---------- tool dock ---------- */
// little pictures for the line options: plain, arrowheads, dashes
const lineIc = (start, end, dashed = "") => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16"${dashed}/>${end ? `<path d="M15 7l5 5-5 5"/>` : ""}${start ? `<path d="M9 7l-5 5 5 5"/>` : ""}</svg>`;
const ENDS = [[0, "No arrowheads", lineIc(0, 0)], [1, "Arrow at the end", lineIc(0, 1)], [2, "Arrow at the start", lineIc(1, 0)], [3, "Arrows at both ends", lineIc(1, 1)]];
const kindIc = k => {
  const o = `<svg viewBox="0 0 56 36" width="44" height="28" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">`;
  if (k === "node") return o + `<rect x="4" y="8" width="44" height="20" rx="4"/><path d="M30 8v20"/><circle cx="39" cy="18" r="2.5" fill="currentColor"/></svg>`;
  if (k === "tree") return o + `<path d="M28 10 16 26M28 10l12 16"/><circle cx="28" cy="9" r="6" fill="var(--panel)"/><circle cx="16" cy="27" r="5" fill="var(--panel)"/><circle cx="40" cy="27" r="5" fill="var(--panel)"/></svg>`;
  if (k === "arr") return o + `<path d="M4 10h48v16H4zM16 10v16M28 10v16M40 10v16"/></svg>`;
  if (k === "frame") return o + `<rect x="10" y="4" width="36" height="28" rx="3"/><path d="M10 12h36M15 19h14M15 26h20" stroke-width="1.6"/></svg>`;
  if (k === "bucket") return o + `<path d="M6 6h14v24H6zM6 14h14M6 22h14M20 10h10"/><rect x="30" y="5" width="20" height="10" rx="2"/></svg>`;
  return o + `<path d="M8 18h22M30 8v20M35 12v12M40 15.5v5"/></svg>`;   // a pointer to ground
};
const DASHES = [[0, "Solid", lineIc(0, 0)], [1, "Dashed", lineIc(0, 0, ` stroke-dasharray="4 3.5"`)], [2, "Dotted", lineIc(0, 0, ` stroke-dasharray="0.1 4"`)]];
function drawStyles() {
  const el = $("#wb-styles"); if (!el) return;
  const list = tool === "select" && board ? picks() : [], it = list[0] || null;
  if (tool === "hand" || tool === "eraser" || (tool === "select" && !it)) { el.hidden = true; return; }
  const sep0 = `<span class="wb-sep"></span>`;
  const acts = it ? sep0 + `<button class="wb-sz wb-opt" data-dup aria-label="Duplicate" title="Duplicate (Ctrl+D)">${svg("copy")}</button><button class="wb-sz wb-opt wb-del" data-del aria-label="${list.length > 1 ? `Delete ${list.length}` : "Delete"}" title="Delete (Del)">${svg("trash2")}</button>` : "";
  if (it && list.every(x => x.t === "img")) {   // pictures: lock them back under the ink
    el.innerHTML = `<button class="wb-lockb" data-lock title="Lock under your ink">${svg("lock")}<span>Lock under ink</span></button>` + acts; el.hidden = false; return;
  }
  if (it ? list.every(x => x.t === "blk") : tool === "blk") {   // blocks: which one to put down, and a color
    const cur = it ? (list.every(x => x.c === it.c) ? it.c : null) : color;
    el.innerHTML = (it ? "" : KINDS.map(([k, n]) => `<button class="wb-kind" data-kind="${k}" aria-pressed="${k === blkKind}" title="${n}">${kindIc(k)}<span>${n}</span></button>`).join("") + sep0) +
      COLORS.slice(0, 4).map(c => `<button class="wb-sw" data-color="${c}" aria-label="Color ${c === "ink" ? "black" : c}" aria-pressed="${c === cur}" style="background:${c === "ink" ? "var(--ink)" : c}"></button>`).join("") +
      (it ? acts : `<span class="wb-kind-tip">Click to place, type to fill, Tab for the next cell. Arrows stick to blocks.</span>`);
    el.hidden = false; return;
  }
  const same = f => list.every(x => f(x) === f(it)), types = new Set(list.map(x => x.t));
  const only = arr => [...types].every(x => arr.includes(x));
  const t = it ? (types.size === 1 ? it.t : only(["hl"]) ? "hl" : "pen") : tool;
  const cols = t === "hl" ? HL_COLORS : COLORS;
  const curC = it ? (same(x => x.c) ? it.c : null) : t === "hl" ? hlColor : color, curW = it ? (same(x => x.w) ? it.w : null) : size;
  const curE = it ? (same(endsOf) ? endsOf(it) : null) : ends[t], curD = it ? (same(x => x.d || 0) ? (it.d || 0) : null) : dash;
  const showEnds = it ? only(["line", "arrow"]) : t === "line" || t === "arrow";
  const showDash = it ? only(["pen", "line", "arrow", "rect", "ell"]) : ["pen", "line", "arrow", "rect", "ell"].includes(t);
  const sep = `<span class="wb-sep"></span>`;
  let h = cols.map(c => `<button class="wb-sw" data-color="${c}" aria-label="Color ${c === "ink" ? "black" : c}" aria-pressed="${c === curC}" style="background:${c === "ink" ? "var(--ink)" : c}"></button>`).join("") +
    sep + SIZES.map(s => `<button class="wb-sz" data-size="${s}" aria-label="Size ${s}" aria-pressed="${s === curW}"><i style="width:${s + 3}px;height:${s + 3}px"></i></button>`).join("");
  if (showEnds) h += sep + ENDS.map(([v, l, ic]) => `<button class="wb-sz wb-opt" data-ends="${v}" aria-label="${l}" title="${l}" aria-pressed="${v === curE}">${ic}</button>`).join("");
  if (showDash) h += sep + DASHES.map(([v, l, ic]) => `<button class="wb-sz wb-opt" data-dash="${v}" aria-label="${l}" title="${l}" aria-pressed="${v === curD}">${ic}</button>`).join("");
  if (it) h += sep + `<button class="wb-sz wb-opt" data-dup aria-label="Duplicate" title="Duplicate (Ctrl+D)">${svg("copy")}</button><button class="wb-sz wb-opt wb-del" data-del aria-label="${list.length > 1 ? `Delete ${list.length}` : "Delete"}" title="Delete (Del)">${svg("trash2")}</button>`;
  el.innerHTML = h; el.hidden = false;
}
function setTool(t) {
  commitCell(); commitText(); tool = t;
  if (t !== "select") { sel = null; picked = []; }
  root.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b.dataset.tool === t));
  stage.className = "wb-stage " + (t === "hand" ? "pan" : t === "eraser" ? "erase" : t === "text" ? "text" : t === "select" ? "select" : "draw");
  drawStyles(); req();
}

/* ---------- menus ---------- */
let menuEl = null;
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
function openMenu(anchor, html, wire) {
  closeMenu();
  const m = document.createElement("div"); m.className = "wb-menu"; m.setAttribute("role", "menu"); m.innerHTML = html;
  root.appendChild(m); menuEl = m;
  const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
  m.style.top = (r.bottom - rr.top + 6) + "px";
  const left = Math.min(Math.max(8, r.left - rr.left), rr.width - m.offsetWidth - 8);
  m.style.left = left + "px";
  wire(m);
}
function boardMenu(anchor) {
  const shown = boards.filter(b => !b.course || b === board || b === pagesOf(b.course).at(-1) && !(board.course === b.course));
  const html = `<div class="wb-mlabel">Boards</div>` +
    shown.map(b => `<button class="wb-mi ${b.id === board.id ? "on" : ""}" data-b="${b.id}">${svg(b.id === board.id ? "check" : "layers")}<span class="grow">${esc(b.name)}</span>${b.course && b.course !== b.name ? `<small class="wb-mtag">${esc(b.course)}${pagesOf(b.course).length > 1 ? ` · ${pagesOf(b.course).length} pages` : ""}</small>` : ""}</button>`).join("") +
    `<div class="wb-msep"></div>
     <button class="wb-mi" data-act="new">${svg("plus")}<span class="grow">New board</span></button>
     <button class="wb-mi" data-act="rename">${svg("pencilLine")}<span class="grow">Rename “${esc(board.name)}”</span></button>
     <button class="wb-mi" data-act="class">${svg("graduationCap")}<span class="grow">${board.course ? `Class: ${esc(board.course)}` : "Set the class"}</span></button>
     <button class="wb-mi danger" data-act="delete">${svg("trash2")}<span class="grow">Delete “${esc(board.name)}”</span></button>`;
  openMenu(anchor, html, m => {
    m.querySelectorAll("[data-b]").forEach(b => b.onclick = () => { closeMenu(); switchTo(boards.find(x => x.id === b.dataset.b)); });
    m.querySelector('[data-act="new"]').onclick = () => { closeMenu(); const b = newBoard(); boards.push(b); switchTo(b); save(true); ctx0.toast(`Made “${b.name}”`); };
    m.querySelector('[data-act="rename"]').onclick = () => {
      m.innerHTML = `<div class="wb-mlabel">Rename board</div><form class="wb-rename"><input value="${esc(board.name)}" maxlength="60" aria-label="Board name"></form>
        <div class="wb-ask-row"><button class="pill-btn secondary" data-no>Cancel</button><button class="pill-btn" data-yes>Save</button></div>`;
      const inp = m.querySelector("input"); inp.focus(); inp.select();
      const ok = () => { const v = inp.value.trim(); if (v) { board.name = v; save(true); renderBar(); } closeMenu(); };
      m.querySelector("form").onsubmit = e => { e.preventDefault(); ok(); };
      m.querySelector("[data-yes]").onclick = ok; m.querySelector("[data-no]").onclick = closeMenu;
    };
    m.querySelector('[data-act="class"]').onclick = async () => {
      const cs = await loadCourses().catch(() => []);
      const owner = () => null;   // a class can have many pages
      m.innerHTML = `<div class="wb-mlabel">Class for “${esc(board.name)}”</div>` +
        (cs.length ? cs.map(c => `<button class="wb-mi ${board.course === c.code ? "on" : ""}" data-c="${esc(c.code)}">${svg(board.course === c.code ? "check" : "graduationCap")}<span class="grow">${esc(c.code)}</span>${owner(c.code) ? `<small class="wb-mtag">on ${esc(owner(c.code).name)}</small>` : ""}</button>`).join("")
          : `<div class="wb-ask">Add your classes in Schedule first.</div>`) +
        `<div class="wb-msep"></div><button class="wb-mi ${board.course ? "" : "on"}" data-c="">${svg(board.course ? "x" : "check")}<span class="grow">No class</span></button>
        <p class="wb-mnote">While a class is on, Whiteboard starts a new page for it.</p>`;
      m.querySelectorAll("[data-c]").forEach(b => b.onclick = () => {
        const code = b.dataset.c;
        if (code) board.course = code; else { delete board.course; delete board.day; }
        save(true); renderBar(); closeMenu();
        ctx0.toast(code ? `“${board.name}” is a ${code} page now` : `“${board.name}” has no class now`);
      });
    };
    m.querySelector('[data-act="delete"]').onclick = () => {
      m.innerHTML = `<div class="wb-ask">Delete “${esc(board.name)}” on all your devices? This can't be undone.</div>
        <div class="wb-ask-row"><button class="pill-btn secondary" data-no>Cancel</button><button class="pill-btn danger" data-yes>Delete</button></div>`;
      m.querySelector("[data-no]").onclick = closeMenu;
      m.querySelector("[data-yes]").onclick = async () => {
        closeMenu();
        const gone = board; await ctx0.store.remove(APP, gone.id);
        files.list({ owner: "whiteboard:" + gone.id }).then(l => l.forEach(f => files.remove(f.id))).catch(() => {});   // its pictures go too
        boards = boards.filter(b => b !== gone);
        if (!boards.length) { const b = newBoard("Board 1"); boards.push(b); await ctx0.store.put(APP, b.id, dataOf(b)); }
        const sib = gone.course ? pagesOf(gone.course).filter(b => whenOf(b) <= whenOf(gone)).at(-1) || pagesOf(gone.course)[0] : null;
        switchTo(sib || boards[0]); ctx0.toast(`Deleted “${gone.name}”`);
      };
    };
  });
}
function moreMenu(anchor) {
  const html = `<div class="wb-mlabel">Background</div>
    <div class="wb-seg">${BGS.map(([v, l]) => `<button data-bg="${v}" aria-pressed="${board.bg === v}">${l}</button>`).join("")}</div>
    <div class="wb-msep"></div>
    <button class="wb-mi" data-act="fit">${svg("maximize2")}<span class="grow">Fit drawing to screen</span></button>
    <button class="wb-mi" data-act="export">${svg("imageDown")}<span class="grow">Save as image</span></button>
    ${lsGet("wb-pen") === "1" ? `<button class="wb-mi" data-act="pen">${svg("pencil")}<span class="grow">Fingers draw too</span>${svg("check").replace("<svg", `<svg style="visibility:${lsGet("wb-fingers") === "1" ? "visible" : "hidden"}"`)}</button>` : ""}
    <button class="wb-mi" data-act="keys">${svg("circleHelp")}<span class="grow">Shortcuts and gestures</span></button>
    <button class="wb-mi danger" data-act="clear">${svg("brushCleaning")}<span class="grow">Clear board</span></button>`;
  openMenu(anchor, html, m => {
    m.querySelectorAll("[data-bg]").forEach(b => b.onclick = () => {
      board.bg = b.dataset.bg; redraw(); save();
      m.querySelectorAll("[data-bg]").forEach(x => x.setAttribute("aria-pressed", x === b));
    });
    m.querySelector('[data-act="fit"]').onclick = () => { closeMenu(); fit(); };
    m.querySelector('[data-act="export"]').onclick = () => { closeMenu(); exportImage(); };
    const pb = m.querySelector('[data-act="pen"]');
    if (pb) pb.onclick = () => {
      const on = lsGet("wb-fingers") !== "1"; lsSet("wb-fingers", on ? "1" : "0"); penSeen = !on; if (!on) lsSet("wb-pen", "1");
      closeMenu(); ctx0.toast(on ? "Fingers draw now. Two fingers still move the board." : "Only the pen draws. Fingers move the board.");
    };
    m.querySelector('[data-act="keys"]').onclick = () => {
      const row = (k, v) => `<div class="wb-key"><span>${v}</span><kbd>${k}</kbd></div>`;
      const touchOnly = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
      m.innerHTML = `<div class="wb-mlabel">Touch and pen</div>
        ${row("2 fingers", "Move and zoom")}${row("2-finger tap", "Undo")}${row("3-finger tap", "Redo")}${row("Pen eraser end", "Erase")}
        <div class="wb-mlabel">Select tool</div>
        ${row("Drag empty space", "Select everything in a box")}${touchOnly ? "" : row("Shift + click", "Add or remove one")}${row("Square handle", "Resize")}${row("Tap text again", "Retype it")}
        ${touchOnly ? "" : `<div class="wb-mlabel">Keyboard</div>
        ${row("V S P H E", "Move, select, pen, highlight, erase")}${row("L A R O T", "Line, arrow, box, circle, text")}${row("B", "Blocks: type in a cell, Tab to the next")}${row("Ctrl V", "Paste a screenshot")}
        ${row("Ctrl Z / Ctrl Shift Z", "Undo / redo")}${row("Ctrl C X V D", "Copy, cut, paste, duplicate")}${row("Ctrl A", "Select all")}
        ${row("Arrows", "Nudge (Shift: farther)")}${row("Del", "Delete")}${row("Space + drag", "Move the board")}${row("0", "Fit drawing")}${row("Shift", "Straight lines, squares, circles")}`}`;
    };
    m.querySelector('[data-act="clear"]').onclick = () => {
      if (!board.strokes.length) { closeMenu(); ctx0.toast("This board is already empty."); return; }
      m.innerHTML = `<div class="wb-ask">Erase everything on “${esc(board.name)}”? Undo brings it back.</div>
        <div class="wb-ask-row"><button class="pill-btn secondary" data-no>Cancel</button><button class="pill-btn danger" data-yes>Clear</button></div>`;
      m.querySelector("[data-no]").onclick = closeMenu;
      m.querySelector("[data-yes]").onclick = () => { closeMenu(); snapshot(); board.strokes = []; redraw(); save(); ctx0.toast("Cleared. Undo brings it back."); };
    };
  });
}

/* ---------- save as image ---------- */
function renderTo(c, strokes, bg, w, h, pad) {
  const bb = boundsOf(strokes);
  const v = bb ? (() => { const z = Math.min((w - pad * 2) / Math.max(bb.w, 1), (h - pad * 2) / Math.max(bb.h, 1), 3); return { x: w / 2 - (bb.x + bb.w / 2) * z, y: h / 2 - (bb.y + bb.h / 2) * z, z }; })() : { x: 0, y: 0, z: 1 };
  c.setTransform(1, 0, 0, 1, 0, 0);
  drawBg(c, v, w, h, css("--board"), css("--board-dot"), bg);
  c.setTransform(v.z, 0, 0, v.z, v.x, v.y);
  const ink = css("--ink"); follow(strokes); for (const s of layered(strokes)) drawStroke(c, s, ink);
  c.setTransform(1, 0, 0, 1, 0, 0);
}
async function exportImage() {
  commitText(); const bb = boundsOf(board.strokes); if (!bb) { ctx0.toast("Draw something first."); return; }
  const scale = 2, w = Math.ceil((bb.w + 80) * scale), h = Math.ceil((bb.h + 80) * scale);
  if (w * h > 40e6) { ctx0.toast("This board is too big to save as one image."); return; }
  const oc = document.createElement("canvas"); oc.width = w; oc.height = h;
  renderTo(oc.getContext("2d"), board.strokes, board.bg, w, h, 40 * scale);
  const blob = await new Promise(r => oc.toBlob(r, "image/png"));
  if (!blob) { ctx0.toast("Couldn't make the image."); return; }
  const name = (board.name || "whiteboard").replace(/[^\w\- ]+/g, "").trim() + ".png";
  const file = new File([blob], name, { type: "image/png" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { /* closed the share sheet */ }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------- markup ---------- */
const MARKUP = () => `
  <div class="ap-bar ak-bar wb-bar">
    <button class="ap-home ak-back" data-home aria-label="Home">${svg("chevronLeft")}<span>Home</span></button>
    <span class="ak-ic" aria-hidden="true">${appIcon("whiteboard")}</span>
    <button class="wb-board" id="wb-board" aria-haspopup="menu" aria-label="Switch board"><span id="wb-board-name"></span><small class="wb-cls" id="wb-cls" hidden></small>${svg("chevronDown")}</button>
    <span class="wb-spacer"></span>
    <span class="wb-status" id="wb-status" aria-live="polite"></span>
    <button class="ak-solid wb-addbtn" id="wb-add" aria-haspopup="menu" title="Add slides, a screenshot or a photo">${svg("plus")}<span>Add</span></button>
    <span class="wb-bsep"></span>
    <button class="ak-circle wb-notes" id="wb-notes" aria-label="Notes" title="Notes: study guides and questions from your milestones" aria-pressed="false">${svg("notebook")}</button>
    <button class="ak-circle" id="wb-undo" aria-label="Undo" title="Undo (Ctrl+Z)">${svg("undo2")}</button>
    <button class="ak-circle" id="wb-redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${svg("redo2")}</button>
    <button class="ak-circle" id="wb-more" aria-label="More" aria-haspopup="menu">${svg("ellipsis")}</button>
  </div>
  <div class="wb-split">
  <aside class="wb-pages" id="wb-pages" hidden aria-label="Class pages"></aside>
  <div class="wb-stage draw" id="wb-stage">
    <div class="wb-pnav" id="wb-pnav" hidden><button class="icon-btn" id="wb-pprev" aria-label="Previous page">${svg("chevronLeft")}</button><span id="wb-pno"></span><button class="icon-btn" id="wb-pnext" aria-label="Next page">${svg("chevronRight")}</button></div>
    <canvas></canvas>
    <div class="wb-classchip" id="wb-classchip" hidden></div>
    <div class="wb-classchip wb-lockchip" id="wb-lockchip" hidden></div>
    <input type="file" id="wb-file" accept="image/*,application/pdf,.pdf" hidden>
    <div class="wb-hint" id="wb-hint">Draw anything<small id="wb-hint-s"></small></div>
    <div class="wb-zoom surface">
      <button class="icon-btn" id="wb-zout" aria-label="Zoom out">${svg("minus")}</button><span id="wb-zlvl">100%</span><button class="icon-btn" id="wb-zin" aria-label="Zoom in">${svg("plus")}</button>
    </div>
    <div class="wb-dock">
      <div class="wb-styles surface" id="wb-styles"></div>
      <div class="wb-tools surface" id="wb-tools">${TOOLS.map(([id, label, ic]) => id === "sep" ? `<span class="wb-sep"></span>` :
        `<button class="wb-tool" data-tool="${id}" aria-label="${label}" title="${label}" aria-pressed="${id === tool}">${svg(ic)}</button>`).join("")}</div>
    </div>
  </div>
  <aside id="wb-np"></aside>
  </div>`;

/* ---------- app interface ---------- */
let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./whiteboard.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("wb");
  el.innerHTML = MARKUP();
  $("#wb-classchip").addEventListener("click", e => { if (e.target.closest("[data-x]")) $("#wb-classchip").hidden = true; });
  stage = $("#wb-stage"); cv = stage.querySelector("canvas"); cx = cv.getContext("2d");
  penSeen = lsGet("wb-pen") === "1" && lsGet("wb-fingers") !== "1";
  $("#wb-hint-s").textContent = matchMedia("(pointer: coarse)").matches
    ? "Two fingers move and zoom · two-finger tap undoes"
    : "Ctrl + scroll to zoom · Space + drag to move · S to select";

  stage.addEventListener("pointerdown", onDown);
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);
  stage.addEventListener("contextmenu", e => e.preventDefault());
  stage.addEventListener("wheel", e => {
    e.preventDefault(); const [sx, sy] = local(e);
    if (e.ctrlKey || e.metaKey) zoomAt(sx, sy, Math.exp(-e.deltaY * 0.0025));
    else { view.x -= e.deltaX; view.y -= e.deltaY; req(); saveView(); }
  }, { passive: false });
  new ResizeObserver(() => { if (ctx0.isActive()) resize(); }).observe(stage);

  $("#wb-tools").addEventListener("click", e => { const b = e.target.closest("[data-tool]"); if (b) setTool(b.dataset.tool); });
  $("#wb-styles").addEventListener("click", e => {
    if (e.target.closest("[data-del]")) { delSel(); return; }
    const kd = e.target.closest("[data-kind]"); if (kd) { blkKind = kd.dataset.kind; drawStyles(); return; }
    if (e.target.closest("[data-lock]")) { snapshot(); picks().forEach(x => { if (x.t === "img") x.lock = true; }); save(); pick([]); ctx0.toast("Locked under your ink"); return; }
    if (e.target.closest("[data-dup]")) { const l = picks(); if (l.length) { pastes = 0; pasteList(JSON.stringify(l)); } return; }
    const c = e.target.closest("[data-color]"), s = e.target.closest("[data-size]"), en = e.target.closest("[data-ends]"), d = e.target.closest("[data-dash]");
    if (!c && !s && !en && !d) return;
    const list = tool === "select" ? picks() : [];
    if (list.length) {   // change everything selected
      snapshot();
      const hlPal = list.every(x => x.t === "hl");
      for (const it of list) {
        if (c && (it.t === "hl") === hlPal) it.c = c.dataset.color;
        if (s) it.w = +s.dataset.size;
        if (en && (it.t === "line" || it.t === "arrow")) it.e = +en.dataset.ends;
        if (d && it.t !== "hl" && it.t !== "text") { if (+d.dataset.dash) it.d = +d.dataset.dash; else delete it.d; }
      }
      save(); req(); drawStyles(); return;
    }
    if (c) { if (tool === "hl") hlColor = c.dataset.color; else color = c.dataset.color; }
    if (s) size = +s.dataset.size;
    if (en) ends[tool] = +en.dataset.ends;
    if (d) dash = +d.dataset.dash;
    drawStyles();
  });
  $("#wb-undo").onclick = undo; $("#wb-redo").onclick = redo;
  $("#wb-add").onclick = e => { e.stopPropagation(); menuEl ? closeMenu() : addMenu(e.currentTarget); };
  $("#wb-file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) addFile(f, null); };
  // drop a picture or a PDF on the board
  stage.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); stage.classList.add("wb-over"); } });
  stage.addEventListener("dragleave", e => { if (!stage.contains(e.relatedTarget)) stage.classList.remove("wb-over"); });
  stage.addEventListener("drop", e => {
    e.preventDefault(); stage.classList.remove("wb-over");
    const f = e.dataTransfer.files[0]; if (!f) return;
    const [sx, sy] = local(e); addFile(f, toWorld(sx, sy));
  });
  // Ctrl+V: a copied picture (a screenshot), or else what you copied on the board
  document.addEventListener("paste", e => {
    if (!ctx0.isActive() || /input|textarea/i.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable) return;
    const f = [...(e.clipboardData?.files || [])].find(x => /^image\//.test(x.type));
    if (f) { e.preventDefault(); addImage(f, null); return; }
    if (clip) { e.preventDefault(); pasteList(clip); }
  });
  const step = d => { const ps = pagesOf(board.course), i = ps.indexOf(board); if (ps[i + d]) switchTo(ps[i + d]); };
  $("#wb-pprev").onclick = () => step(-1); $("#wb-pnext").onclick = () => step(1);
  $("#wb-pages").addEventListener("click", async e => {
    const pg = e.target.closest("[data-page]"); if (pg) { const b = boards.find(x => x.id === pg.dataset.page); if (b && b !== board) switchTo(b); return; }
    if (e.target.closest("[data-newpage]")) { commitText(); switchTo(await newPage(board.course)); ctx0.toast(`New page: ${board.name}`); }
  });
  $("#wb-pages").addEventListener("input", e => { if (e.target.id === "wb-psearch") { pageQuery = e.target.value; drawPages(); } });
  notes = notesPanel({ host: root, panel: $("#wb-np"), button: $("#wb-notes"), key: "wb-np-h", area: () => stage, course: () => board && board.course,
    get: () => board, set: async patch => { Object.assign(board, patch); if (!board.ref) delete board.ref; await ctx0.store.put(APP, board.id, dataOf(board)); } });
  $("#wb-notes").onclick = () => notes.toggle();
  $("#wb-zin").onclick = () => zoomAt(W / 2, H / 2, 1.25);
  $("#wb-zout").onclick = () => zoomAt(W / 2, H / 2, 0.8);
  $("#wb-board").onclick = e => { e.stopPropagation(); menuEl ? closeMenu() : boardMenu(e.currentTarget); };
  $("#wb-more").onclick = e => { e.stopPropagation(); menuEl ? closeMenu() : moreMenu(e.currentTarget); };
  document.addEventListener("pointerdown", e => { if (menuEl && !menuEl.contains(e.target) && !e.target.closest("#wb-board,#wb-more,#wb-add")) closeMenu(); });

  document.addEventListener("keydown", e => {
    if (!ctx0.isActive() || e.target.matches("input,textarea,select")) return;
    const k = e.key.toLowerCase();
    if (k === "escape") { closeMenu(); if (picked.length) pick([]); return; }
    if ((k === "delete" || k === "backspace") && tool === "select" && picks().length) { e.preventDefault(); delSel(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && editKeys(k, e)) return;
    if (tool === "select" && picks().length && k.startsWith("arrow")) { e.preventDefault(); nudge(k, e.shiftKey ? 10 : 1); return; }
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); redo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "Space") { if (!spaceDown) { spaceDown = true; stage.classList.add("pan"); } e.preventDefault(); return; }
    if (KEYMAP[k]) setTool(KEYMAP[k]);
    if (k === "0") fit();
    if (k === "=" || k === "+") zoomAt(W / 2, H / 2, 1.25);
    if (k === "-") zoomAt(W / 2, H / 2, 0.8);
  });
  document.addEventListener("keyup", e => { if (e.code === "Space" && spaceDown) { spaceDown = false; setTool(tool); } });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => redraw());
  window.addEventListener("goose-mode", () => redraw());   // Light / Dark picked in Settings

  // boards changed on another device
  ctx.store.onChange(async ch => {
    if (ch.app !== APP || ch.source !== "remote") return;
    const curId = board && board.id, wasEditing = mode || textBox;
    const keepStrokes = wasEditing ? board.strokes : null;
    await loadBoards();
    if (board.id !== curId) { undoStack = []; redoStack = []; }
    else if (ch.ids.includes(curId)) { if (keepStrokes) board.strokes = keepStrokes; else { undoStack = []; redoStack = []; } }
    renderBar(); redraw();
  });

  await loadBoards();
  renderBar(); setTool("pen"); setStatus("saved");
  if (document.fonts) document.fonts.ready.then(() => redraw());
}

/* ---------- the strip of a class's pages ---------- */
let pageQuery = "";
const dayStartOf = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const pageDate = t => {
  const d0 = dayStartOf(Date.now()), d = dayStartOf(t);
  if (d === d0) return "Today";
  if (d === d0 - 864e5) return "Yesterday";
  return new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
};
function groupOf(t) {
  const now = new Date(), mon = dayStartOf(+now - ((now.getDay() + 6) % 7) * 864e5);
  return t >= mon ? "This week" : t >= mon - 7 * 864e5 ? "Last week" : "Earlier";
}
const textOf = b => b.strokes.map(x => x.t === "text" ? x.s : x.t === "blk" ? (x.v || []).join(" ") : x.t === "img" ? x.n || "" : "").filter(Boolean).join(" ");
function drawPages() {
  const el = $("#wb-pages"), nav = $("#wb-pnav"); if (!el || !board) return;
  const ps = pagesOf(board.course);
  root.classList.toggle("wb-has-pages", ps.length > 0);
  el.hidden = !ps.length; nav.hidden = ps.length < 2;
  if (!ps.length) return;
  const i = ps.indexOf(board);
  $("#wb-pno").textContent = `L${i + 1} of ${ps.length}`;
  $("#wb-pprev").disabled = i <= 0; $("#wb-pnext").disabled = i >= ps.length - 1;
  const q = pageQuery.trim().toLowerCase();
  const list = ps.map((b, k) => ({ b, n: k + 1 })).reverse().filter(({ b }) => !q || (b.name + " " + textOf(b)).toLowerCase().includes(q));
  let last = "";
  const rows = list.map(({ b, n }) => {
    const g = q ? "" : groupOf(whenOf(b)), head = g && g !== last ? `<div class="wb-pg-h">${g}</div>` : ""; last = g || last;
    return `${head}<button class="wb-pg${b === board ? " on" : ""}" data-page="${b.id}" aria-current="${b === board}"><canvas data-thumb="${b.id}"></canvas>
      <span class="grow"><b>${esc(b.name)}</b><small>${esc(pageDate(whenOf(b)))} · L${n}${b.day ? "" : " · before pages"}</small></span></button>`;
  }).join("");
  const focused = document.activeElement && document.activeElement.id === "wb-psearch";
  el.innerHTML = `<div class="wb-pg-top"><span>${esc(board.course)} pages</span><small>${ps.length}</small></div>
    <label class="wb-pg-search">${svg("scanText")}<input id="wb-psearch" placeholder="Search your writing" value="${esc(pageQuery)}" aria-label="Search pages"></label>
    <div class="wb-pg-list">${rows || `<p class="wb-pg-none">No page has “${esc(pageQuery)}”.</p>`}</div>
    <button class="wb-pg-new" data-newpage>${svg("plus")}New page</button>`;
  if (focused) { const inp = $("#wb-psearch"); inp.focus(); inp.selectionStart = inp.selectionEnd = inp.value.length; }
  requestAnimationFrame(() => el.querySelectorAll("canvas[data-thumb]").forEach(c => { const b = boards.find(x => x.id === c.dataset.thumb); if (b) drawThumb(c, b); }));
}

// a class going on right now: open its board (once per class meeting, so switching away sticks)
async function classBoard() {
  const now = await isInClass().catch(() => null); if (!now) return;
  const code = now.course.code, key = `${code}@${now.start}`;
  if (lsGet("wb-auto") === key) return;
  lsSet("wb-auto", key);
  let b = boards.find(x => x.course === code && x.day === now.start), made = false;
  if (!b) {
    // a page you started yourself earlier in this meeting counts as this meeting's page
    b = pagesOf(code).find(x => x.day && x.day >= now.start - 15 * 60e3 && x.day < now.end) || null;
    if (b) { b.day = now.start; await ctx0.store.put(APP, b.id, dataOf(b)); }
    else { b = await newPage(code, now.start); made = true; }
  }
  if (b !== board) {
    switchTo(b);
    const chip = $("#wb-classchip");
    chip.innerHTML = `<span class="wb-cc-ic">${appIcon("schedule")}</span><span><b>${esc(code)} started</b> · ${made ? "new page for" : "back to"} ${esc(b.name)}</span><button data-x aria-label="Dismiss">${svg("x")}</button>`;
    chip.hidden = false;
    clearTimeout(chipT); chipT = setTimeout(() => { chip.hidden = true; }, Math.max(60e3, now.end - Date.now()));
  }
}
let chipT = null;
function show() { requestAnimationFrame(resize); classBoard(); }
function hide() { commitCell(); commitText(); closeMenu(); }

/* ---------- home-screen widget: preview of the latest board ---------- */
async function widget(el, ctx) {
  loadCss();
  const rows = await ctx.store.list(APP);
  const latest = rows.filter(r => r.data && Array.isArray(r.data.strokes)).sort((a, b) => b.updated - a.updated)[0];
  const ago = latest ? timeAgo(latest.updated) : "";
  el.innerHTML = `<div class="w-k">${ctx.svg("presentation")}Whiteboard</div>
    <div class="w-thumb">${latest && latest.data.strokes.length ? "<canvas></canvas>" : `<div class="w-empty">Tap to draw</div>`}</div>
    <div class="w-title">${esc(latest ? latest.data.name : "Board 1")}</div>
    ${ago ? `<div class="w-sub">Edited ${ago}</div>` : ""}`;
  const c = el.querySelector("canvas");
  if (!c) return;
  // the widget may be built off-screen first, so wait (a few frames) until it is on the page and has a size
  let tries = 0;
  const paint = () => {
    const r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    if (!c.isConnected || !r.width) { if (++tries < 30) requestAnimationFrame(paint); return; }
    c.width = Math.round(r.width * d); c.height = Math.round(r.height * d);
    renderTo(c.getContext("2d"), latest.data.strokes, "blank", c.width, c.height, 10 * d);
  };
  requestAnimationFrame(paint);
}
/** Draw a board's strokes into a canvas, fitted, on that board's paper (home screen preview). */
export function drawThumb(c, b) {
  const r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  if (!r.width) return false;
  c.width = Math.round(r.width * d); c.height = Math.round(r.height * d);
  renderTo(c.getContext("2d"), b.strokes || [], b.bg || "dots", c.width, c.height, 14 * d);
  return true;
}
function timeAgo(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default { id: APP, name: "Whiteboard", icon: "presentation", tint: "teal", dock: true, mount, show, hide, widget };
