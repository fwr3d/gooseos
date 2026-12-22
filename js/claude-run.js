// Run with Claude: in the Windows app, a prompt can go straight to the Claude Code installed on
// this PC (it uses your own Claude plan) and the answer comes back as text, ready to save.
// The app's side is desktop/src-tauri/src/claude.rs. On the web, and in Windows app versions
// from before 1.2, canRun() is false and the sheets only show "Make it in Claude".
//
//   wireRun({ box, prompt() → { text, missing }, busy(on), save(answer) }) → start()
// box is an empty .cr element on the sheet: it shows what's missing, the running time with
// Cancel, and what went wrong. Its styles are in js/apps/kit.css.
import { copyText } from "./apps/milestones/workspace.js";
import { withoutFiles, attachedIn, forRun } from "./apps/milestones/prompts.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
export const canRun = () => !!(window.__GOOSE_CLAUDE__ && window.__TAURI_INTERNALS__);

// a run left over from before a reload has nowhere to land, so stop it
if (canRun()) invoke("cancel_claude").catch(() => {});

const SAY = {
  missing: "Claude Code isn't installed on this PC. Install it from claude.com/claude-code, sign in, then try again.",
  login: "Claude Code isn't signed in. Paste this into PowerShell, then try again:",
  old: "Your Claude Code is too old for this. Paste this into PowerShell, then try again:",
  timeout: "Claude took longer than 5 minutes, so it was stopped. Try fewer questions or units.",
  empty: "Claude sent back an empty answer. Try again.",
  busy: "Claude is still working on your last prompt. Try again when it's done.",
  long: "This prompt is too long to run here. Use Make it in Claude instead.",
};
function explain(e) {
  const s = String((e && e.message) || e || ""), at = s.indexOf(":"), code = at < 0 ? s : s.slice(0, at), more = at < 0 ? "" : s.slice(at + 1).trim();
  if (code === "limit") return `You've reached your Claude usage limit. Try again after it resets.${more ? ` Claude said: "${more}"` : ""}`;
  return SAY[code] || `Claude couldn't finish this one.${more ? ` It said: "${more}"` : ""}`;
}
/** The PowerShell command that fixes it, for "login:<path>" and "old:<path>". */
function fixFor(e) {
  const [, code, exe] = String(e).match(/^(login|old):(.+)$/) || [];
  return code ? `& "${exe}" ${code === "login" ? "auth login" : "update"}` : "";
}
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export function wireRun({ box, prompt, busy, save }) {
  let running = false, timer = 0;
  const show = (html, bad = false) => { box.innerHTML = html ? `<div class="cr-in${bad ? " bad" : ""}" ${bad ? 'role="alert"' : 'role="status"'}>${html}</div>` : ""; };
  const end = () => { running = false; clearInterval(timer); busy(false); };

  function fail(e) {
    if (String(e) === "cancelled") { show(""); return; }
    const fix = fixFor(e);
    show(`<span class="cr-t">${esc(explain(e))}${fix ? `<code>${esc(fix)}</code>` : ""}</span>${fix ? copyBtn("Copy command") : ""}`, true);
    if (fix) wireCopy(fix);
  }
  const copyBtn = label => `<button type="button" class="pill-btn secondary" data-cr="copy">${label}</button>`;
  const wireCopy = text => { box.querySelector("[data-cr=copy]").onclick = async ev => { ev.target.textContent = await copyText(text) ? "Copied" : "Couldn't copy"; }; };

  async function go(text) {
    running = true; busy(true);
    const t0 = Date.now();
    show(`<span class="cr-t"><b>Claude is working on it</b><span>Usually 30 seconds to 2 minutes</span></span><span class="cr-time" aria-hidden="true">0:00</span><button type="button" class="pill-btn secondary" data-cr="cancel">Cancel</button>`);
    timer = setInterval(() => { const t = box.querySelector(".cr-time"); if (t) t.textContent = clock(Date.now() - t0); }, 500);
    box.querySelector("[data-cr=cancel]").focus();
    let answer;
    try { answer = await invoke("run_claude", { prompt: text }); }
    catch (e) { end(); fail(e); return; }
    end(); show("");
    try { await save(answer); }
    catch (e) {
      show(`<span class="cr-t">Claude answered, but it couldn't be saved.</span>${copyBtn("Copy the answer")}`, true);
      wireCopy(answer);
    }
  }
  function start(skipFiles = false) {
    if (running) return;
    const { text, missing } = prompt(), files = attachedIn(text);
    if (!text.trim()) { show(`<span class="cr-t">The prompt is empty.</span>`, true); return; }
    if (missing.length) { show(`<span class="cr-t"><b>Fill this in first</b><span>${missing.map(esc).join("<br>")}</span></span>`, true); return; }
    if (files && !skipFiles) {
      show(`<span class="cr-t"><b>Your files can't be sent from here</b><span>This prompt uses ${esc(files)}. Use Make it in Claude and attach them there, or run it without them.</span></span><button type="button" class="pill-btn secondary" data-cr="nofiles">Run without files</button>`);
      return;
    }
    go(forRun(files ? withoutFiles(text) : text));
  }
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-cr]"); if (!b) return;
    if (b.dataset.cr === "nofiles") start(true);
    if (b.dataset.cr === "cancel") { b.disabled = true; b.textContent = "Stopping"; invoke("cancel_claude").catch(() => {}); }
  });
  return { start: () => start(), clear: () => { if (!running) show(""); } };
}
