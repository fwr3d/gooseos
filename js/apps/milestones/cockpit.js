// Milestones cockpit: the top of a project, paper, presentation or application plan.
// It shows how long is left and whether you're on pace, the next step, the steps as tiles,
// and three things you keep up yourself. Saved on the milestone (see milestones.js):
//   checklist: [{ id, t, done }]   rubric lines or requirements you tick off
//   words: { goal, log: [{ t (ms), n }] }   word count, one entry per day (papers)
//   sources: { need, list: [{ id, t }] }    sources you've found (papers)
import { svg } from "../../icons.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAY = 864e5;
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const shortDay = t => new Date(t).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
const dur = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
const num = n => Number(n || 0).toLocaleString();
export const uid = () => Math.random().toString(36).slice(2, 10);

/** Which plans get a cockpit: everything but exams, which have their own study view. */
export const hasCockpit = m => m.template !== "exam";
/** Word count and sources make sense for papers, or anything you started tracking words on. */
const isPaper = m => m.template === "paper" || !!m.words?.goal;

/** "in 9 days", "in 5 hours", "late" */
function left(due, now) {
  const ms = due - now;
  if (ms < 0) return { big: "Late", small: `was due ${shortDay(due)}` };
  if (ms < DAY) { const h = Math.max(1, Math.round(ms / 36e5)); return { big: `${h} hour${h === 1 ? "" : "s"}`, small: "due today" }; }
  const d = Math.round((startOfDay(due) - startOfDay(now)) / DAY);
  return { big: `${d} day${d === 1 ? "" : "s"}`, small: shortDay(due) };
}
/** Steps whose day has passed and aren't done. */
const behindBy = (m, now) => m.steps.filter(s => !s.done && s.date < startOfDay(now)).length;
const whenWord = (t, now) => {
  const d = Math.round((startOfDay(t) - startOfDay(now)) / DAY);
  return d < 0 ? "Late" : d === 0 ? "Today" : d === 1 ? "Tomorrow" : shortDay(t);
};

/** The dark countdown and the next-step card. */
export function topRow(m, now, next) {
  const l = left(m.due, now), behind = behindBy(m, now), done = m.steps.filter(s => s.done).length;
  const pace = behind ? `${behind} step${behind === 1 ? "" : "s"} behind` : done === m.steps.length ? "all steps done" : "on pace";
  const wordsBit = isPaper(m) && m.words?.goal ? ` · ${num(lastWords(m))} of ${num(m.words.goal)} words` : "";
  return `<div class="mc-top">
    <section class="mc-count${behind ? " behind" : ""}"><span class="mc-k">Due in</span><b>${esc(l.big)}</b><span>${done} of ${m.steps.length} steps · ${esc(pace)}${esc(wordsBit)}</span></section>
    ${next ? `<section class="ak-card mc-next" data-sid="${esc(next.id)}">
      <span class="mc-k">${esc(whenWord(next.date, now))}${next.date < startOfDay(now) ? ` · was ${esc(shortDay(next.date))}` : ""}</span>
      <b>${esc(next.title)}</b>
      <span class="mc-sub">About ${esc(dur(next.estMin || 45))}</span>
      <span class="mc-btns"><button class="ak-solid" data-act="toggle">${svg("check")}Done</button><button class="ak-ghost" data-act="pick-step">${svg("fileText")}Notes and files</button></span>
    </section>` : `<section class="ak-card mc-next"><span class="mc-k">Next</span><b>Nothing left</b><span class="mc-sub">Every step is checked off.</span></section>`}
  </div>`;
}

/** Steps as tiles, in date order. Tap one to open its notes; the circle checks it off. */
export function tiles(steps, now, next, sel) {
  const tile = s => {
    const late = !s.done && s.date < startOfDay(now), today = !s.done && !late && startOfDay(s.date) === startOfDay(now);
    const st = s.done ? ["done", "Done"] : late ? ["late", "Late"] : today ? ["today", "Today"] : ["todo", shortDay(s.date)];
    return `<div class="mc-tile ${st[0]}${next && s.id === next.id ? " next" : ""}${s.id === sel ? " sel" : ""}" data-sid="${esc(s.id)}" role="button" tabindex="0">
      <span class="mc-th"><button class="mc-chk" data-act="toggle" aria-label="${s.done ? "Mark not done" : "Mark done"}">${s.done ? svg("check") : ""}</button><em>${esc(st[1])}</em></span>
      <b>${esc(s.title)}</b><span class="mc-sub">${s.done ? shortDay(s.date) : esc(dur(s.estMin || 45))}</span>
    </div>`;
  };
  return `<div class="mc-tiles">${steps.map(tile).join("")}<button class="mc-tile mc-add" data-act="tile-add">${svg("plus")}Add a step</button></div>`;
}

/** The latest word count. */
const lastWords = m => (m.words?.log || []).reduce((a, e) => e.t > (a?.t || 0) ? e : a, null)?.n || 0;

/** Word count with a line for where you'd be at an even pace. */
function wordsCard(m, now) {
  const w = m.words || {}, goal = +w.goal || 0, log = [...(w.log || [])].sort((a, b) => a.t - b.t), n = lastWords(m);
  if (!goal) return `<section class="ak-card mc-card"><span class="mc-k">Words</span>
    <form class="mc-form" data-form="words-goal" autocomplete="off"><input class="field" type="number" min="50" step="50" inputmode="numeric" placeholder="Word goal, like 2000" aria-label="Word goal"><button class="ak-ghost" type="submit">Set goal</button></form>
    <span class="mc-sub">Then log how many you have each time you write, and see if you're on pace.</span></section>`;
  const start = Math.min(m.created || now, ...log.map(e => e.t), now), end = Math.max(m.due, start + DAY);
  const pace = Math.round(goal * Math.max(0, Math.min(1, (now - start) / (end - start))));
  const W = 320, H = 110, X = t => ((t - start) / (end - start)) * W, Y = v => H - (Math.min(v, goal * 1.1) / (goal * 1.1)) * H;
  const pts = [[start, 0], ...log.map(e => [e.t, e.n])];
  const line = pts.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
  const diff = n - pace;
  return `<section class="ak-card mc-card">
    <div class="mc-row"><span class="mc-k grow">Words</span><b class="mc-big">${num(n)}</b><span class="mc-sub">of ${num(goal)}</span></div>
    <svg class="mc-chart" viewBox="0 0 ${W} ${H + 4}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" y1="${Y(goal)}" x2="${W}" y2="${Y(goal)}" class="mc-goal"></line>
      <line x1="0" y1="${Y(0)}" x2="${W}" y2="${Y(goal)}" class="mc-pace"></line>
      <line x1="${X(now)}" y1="0" x2="${X(now)}" y2="${H}" class="mc-now"></line>
      <path d="${line}" class="mc-line"></path>
      <circle cx="${X(pts[pts.length - 1][0])}" cy="${Y(pts[pts.length - 1][1])}" r="4" class="mc-dot"></circle>
    </svg>
    <span class="mc-sub">${n >= goal ? "You hit your goal." : diff >= 0 ? `On pace: ${num(diff)} ahead of an even pace.` : `About ${num(-diff)} words behind an even pace.`}</span>
    <form class="mc-form" data-form="words" autocomplete="off"><input class="field" type="number" min="0" inputmode="numeric" placeholder="Words so far" aria-label="Words so far"><button class="ak-ghost" type="submit">Log</button></form>
  </section>`;
}

/** A checklist you paste rubric lines or requirements into. */
function checkCard(m) {
  const list = m.checklist || [], done = list.filter(x => x.done).length;
  return `<section class="ak-card mc-card">
    <div class="mc-row"><span class="mc-k grow">Rubric and requirements</span>${list.length ? `<span class="mc-sub">${done} of ${list.length}</span>` : ""}</div>
    ${list.length ? `<div class="mc-list">${list.map(x => `<div class="mc-li${x.done ? " done" : ""}" data-rid="${esc(x.id)}"><button class="mc-chk" data-act="rb-toggle" aria-label="${x.done ? "Uncheck" : "Check off"}">${x.done ? svg("check") : ""}</button><span class="grow">${esc(x.t)}</span><button class="mc-x" data-act="rb-rm" aria-label="Remove">${svg("x")}</button></div>`).join("")}</div>` : `<span class="mc-sub">Paste the rubric or the requirements, one per line, and tick them off as your draft covers them.</span>`}
    <form class="mc-form" data-form="check" autocomplete="off"><textarea class="field" rows="1" placeholder="Add a line, or paste several" aria-label="Add rubric lines"></textarea><button class="ak-ghost" type="submit">Add</button></form>
  </section>`;
}

/** Sources you've found, against how many the assignment asks for. */
function sourcesCard(m) {
  const s = m.sources || {}, list = s.list || [], need = +s.need || 0;
  return `<section class="ak-card mc-card">
    <div class="mc-row"><span class="mc-k grow">Sources</span><span class="mc-sub">${list.length}${need ? ` of` : ""}</span>
      <input class="field mc-need" data-field="src-need" type="number" min="0" max="50" inputmode="numeric" value="${need || ""}" placeholder="need" aria-label="How many sources you need"></div>
    ${list.length ? `<div class="mc-list">${list.map(x => `<div class="mc-li" data-rid="${esc(x.id)}">${svg("fileText")}<span class="grow">${esc(x.t)}</span><button class="mc-x" data-act="src-rm" aria-label="Remove">${svg("x")}</button></div>`).join("")}` + (need > list.length ? `<div class="mc-li mc-want">${svg("plus")}<span class="grow">${need - list.length} more to find</span></div>` : "") + `</div>` : ""}
    <form class="mc-form" data-form="src" autocomplete="off"><input class="field" placeholder="Author, title, year" aria-label="Add a source"><button class="ak-ghost" type="submit">Add</button></form>
  </section>`;
}

/** Everything under the steps. */
export function cards(m, now) {
  return `<div class="mc-cards">${isPaper(m) ? wordsCard(m, now) : ""}${checkCard(m)}${isPaper(m) ? sourcesCard(m) : ""}</div>`;
}

/** Apply one of the cockpit's forms to a milestone. Returns the new milestone, or null if nothing changed. */
export function applyForm(m, form, value, now = Date.now()) {
  const v = String(value || "").trim(); if (!v) return null;
  if (form === "words-goal" || form === "words") {
    const n = Math.max(0, Math.round(+v)); if (!isFinite(n)) return null;
    const w = { goal: 0, log: [], ...(m.words || {}) };
    if (form === "words-goal") return n ? { ...m, words: { ...w, goal: n } } : null;
    const today = startOfDay(now), log = (w.log || []).filter(e => startOfDay(e.t) !== today);
    return { ...m, words: { ...w, log: [...log, { t: now, n }] } };
  }
  if (form === "check") {
    const lines = v.split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ x]\])\s*/i, "").trim()).filter(Boolean);
    return { ...m, checklist: [...(m.checklist || []), ...lines.map(t => ({ id: "c" + uid(), t, done: false }))] };
  }
  if (form === "src") return { ...m, sources: { need: 0, ...(m.sources || {}), list: [...(m.sources?.list || []), { id: "r" + uid(), t: v }] } };
  return null;
}
