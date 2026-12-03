// Transfer: move files between your laptop and phone. Drop a file in (or paste,
// or tap to pick one) and it shows up on your other devices a few seconds later.
// Files clean themselves up after 7 days unless you pin them.
//
// The files and their records live in js/files.js (scope "transfer").
// Which files this device has already seen is kept per device (localStorage),
// so the red badge only counts what's new here.
//
// Each file can go where it belongs: onto a milestone step (it moves out of Transfer,
// so it no longer expires), into the PDF editor, or into Code as a new program.
import * as files from "../../files.js";
import * as sync from "../../sync.js";
import * as store from "../../store.js";
import { svg, appIcon } from "../../icons.js";
import { kit, appBar, label as kLabel, popMenu, ask } from "../kit.js";

const APP = "transfer", M = 60e3, H = 60 * M, D = 24 * H;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ago = t => { const m = Math.round((Date.now() - t) / M); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const iconFor = f => files.isPdf(f) ? "fileText" : files.isImage(f) ? "image" : "file";

function seen() { try { return new Set(JSON.parse(localStorage.getItem("transfer-seen") || "[]")); } catch (e) { return new Set(); } }
function markSeen(ids) { try { const s = seen(); ids.forEach(i => s.add(i)); localStorage.setItem("transfer-seen", JSON.stringify([...s].slice(-500))); } catch (e) { /* ignore */ } }
const fromHere = f => f.from === files.deviceName();
const uid = () => Math.random().toString(36).slice(2, 10);
// text and code files Code can take (Python becomes the program, anything else a data file next to it)
const isText = f => /^text\//i.test(f.type || "") || /\.(py|txt|csv|tsv|json|md|js|ts|java|c|cpp|h|html|css|r|sql|xml|ya?ml|ipynb)$/i.test(f.name || "");
const CODE_MAX = 2 * 1024 * 1024;

/* ---------- view ---------- */
let ctx0, root, poll = null, newIds = new Set(), filter = "all";
const $ = s => root.querySelector(s);

async function send(list) {
  const arr = [...list].filter(Boolean); if (!arr.length) return;
  let ok = 0;
  for (const f of arr) {
    try { await files.add(f, { scope: "transfer" }); ok++; }
    catch (e) { ctx0.toast(`${f.name}: ${files.errorText(e)}`); }
  }
  if (ok) ctx0.toast(sync.signedIn() ? `Sending ${ok} file${ok === 1 ? "" : "s"} to your other devices.` : `Saved ${ok} file${ok === 1 ? "" : "s"} here. Sign in to sync to send them.`);
  render();
}

const extOf = f => (String(f.name || "").match(/\.([a-z0-9]{1,5})$/i) || [, ""])[1].toUpperCase();
const toneOf = f => files.isPdf(f) ? "orange" : /^(CSV|TSV|XLSX?)$/.test(extOf(f)) ? "green" : isText(f) && !/^(TXT|MD)$/.test(extOf(f)) ? "blue" : "";
const goBtn = (act, app, text) => `<button class="tr-go-b" data-act="${act}"><span class="ak-dot">${appIcon(app)}</span>${text}</button>`;

function rowHtml(f) {
  const isNew = newIds.has(f.id);
  const left = f.expires && !f.pinned ? Math.max(0, Math.ceil((f.expires - Date.now()) / D)) : null;
  const meta = [fromHere(f) ? "From this device" : `From ${f.from}`, ago(f.created), files.sizeText(f.size), f.pinned ? "Pinned" : left !== null ? `deletes in ${left}d` : ""].filter(Boolean).join(" · ");
  const sending = !f.uploaded && !f.error && fromHere(f) && sync.signedIn();
  const waiting = !f.uploaded && !f.error && !fromHere(f);
  const local = !f.uploaded && !f.error && fromHere(f) && !sync.signedIn();
  const sub = f.error ? `<span class="s bad">${esc(files.errorText({ message: f.error }))}</span>`
    : sending ? `<span class="s">Uploading… · ${esc(files.sizeText(f.size))}</span>`
    : waiting ? `<span class="s">Waiting for ${esc(f.from)} to finish uploading</span>`
    : local ? `<span class="s">Only on this device · sign in to send · ${esc(files.sizeText(f.size))}</span>`
    : `<span class="s">${esc(meta)}</span>`;
  const ext = extOf(f);
  return `<div class="tr-row ${isNew ? "new" : ""}" data-id="${esc(f.id)}">
    <span class="tr-thumb" data-thumb="${files.isImage(f) ? esc(f.id) : ""}">${svg(iconFor(f))}${ext && !files.isImage(f) ? `<b class="${toneOf(f)}">${esc(ext)}</b>` : ""}</span>
    <div class="tr-main"><button class="tr-open" data-act="open"><span class="t"><span class="nm">${esc(f.name)}</span>${isNew ? `<span class="ak-chip green sm">new</span>` : ""}</span>${sub}</button>
      ${sending || waiting ? `<span class="tr-prog${waiting ? " wait" : ""}" role="progressbar" aria-label="${sending ? "Uploading" : "Waiting for the other device"}"><i></i></span>`
      : `<span class="tr-go">
        ${files.isPdf(f) ? goBtn("markup", "pdf", "Mark up") + goBtn("scan", "syllabus", "Scan syllabus") : ""}
        ${isText(f) && f.size <= CODE_MAX ? goBtn("code", "code", "Use in Code") : ""}
        ${goBtn("attach", "milestones", "Attach to a step")}
      </span>`}
    </div>
    ${sending ? `<button class="tr-ib" data-act="del" aria-label="Cancel upload" title="Cancel upload">${svg("x")}</button>`
    : `<button class="tr-ib" data-act="pin" aria-label="${f.pinned ? "Unpin" : "Pin, keep it"}" title="${f.pinned ? "Unpin" : "Pin: keep it past 7 days"}" aria-pressed="${!!f.pinned}">${svg("pin")}</button>
    <button class="tr-ib tr-dl" data-act="save" aria-label="Download" title="Download">${svg("download")}</button>
    <button class="tr-ib" data-act="del" aria-label="Delete" title="Delete">${svg("trash2")}</button>`}
  </div>`;
}

/** Devices this account has sent from, newest first, this one on top. */
function devicesOf(all) {
  const me = files.deviceName(), map = new Map([[me, { name: me, last: 0, n: 0 }]]);
  for (const f of all) { const d = map.get(f.from) || { name: f.from, last: 0, n: 0 }; d.last = Math.max(d.last, f.created || 0); d.n++; map.set(f.from, d); }
  return [...map.values()].sort((a, b) => (b.name === me) - (a.name === me) || b.last - a.last);
}
const devIcon = n => /iphone|android|phone/i.test(n) ? "phone" : /ipad|tablet/i.test(n) ? "tablet" : "laptop";

import { latest } from "../../latest.js";
const render = latest(renderNow);
async function renderNow() {
  const all = await files.list({ scope: "transfer" });
  const s = seen();
  // new = not seen on this device before this visit; stays tagged until you leave Transfer
  for (const f of all) if (!fromHere(f) && !s.has(f.id)) newIds.add(f.id);
  const signed = sync.signedIn(), me = files.deviceName();
  const devs = devicesOf(all), others = devs.filter(d => d.name !== me);

  // header chip
  const fresh = all.filter(f => newIds.has(f.id));
  const by = [...new Set(fresh.map(f => f.from))];
  const st = $("#tr-status");
  st.innerHTML = !sync.enabled ? `<i style="background:var(--k-faint)"></i>Only on this device`
    : !signed ? `<i style="background:var(--k-orange)"></i>Sign in to send files`
    : `<i style="background:var(--k-green)"></i>Synced${fresh.length ? ` · <b>${fresh.length} new from ${esc(by.length === 1 ? by[0] : "your devices")}</b>` : ""}`;

  const filters = [["all", "All"], ...others.map(d => ["from:" + d.name, `From ${d.name}`]), ...(others.length ? [["here", "From this device"]] : []), ["pinned", "Pinned"]];
  if (!filters.some(x => x[0] === filter)) filter = "all";
  const shown = all.filter(f => filter === "all" ? true : filter === "here" ? fromHere(f) : filter === "pinned" ? f.pinned : f.from === filter.slice(5));

  $("#tr-body").innerHTML = `<div class="tr-cols">
    <div class="tr-left">
      ${!sync.enabled ? `<div class="ak-card tr-warn"><b>Sync is off</b><span>Transfer needs sync to reach your other devices. Files you add stay on this device.</span></div>`
        : !signed ? `<div class="ak-card tr-warn"><b>You're signed out</b><span>Files you add stay on this device until you sign in. Files from your other devices listed here came in before you signed out; new ones arrive once you sign in again (same account on your phone and laptop).</span><button class="ak-ghost sm" data-open="settings">Sign in</button></div>` : ""}
      <section class="ap-card tr-dropcard"><label class="tr-drop" id="tr-drop" tabindex="0">
        <input type="file" id="tr-pick" multiple hidden>
        <span class="tr-drop-ic">${svg("upload")}</span>
        <b>Drop files here</b>
        <span class="tr-drop-s">${signed ? "They show up on your other devices a few seconds later." : "Saved on this device until you sign in."} Paste a screenshot with Ctrl+V.</span>
        <span class="ak-solid">Choose files</span>
        <span class="tr-drop-max">Up to 50 MB each</span>
      </label></section>
      <section class="ak-card tr-devs">
        ${kLabel("Your devices")}
        ${devs.map(d => `<div class="tr-dev"><span class="tr-dev-ic">${devSvg(devIcon(d.name))}</span><span class="grow"><b>${esc(d.name)}${d.name === me ? `<span> · this device</span>` : ""}</b>
          <span class="s">${d.name === me ? `<i class="${signed ? "on" : ""}"></i>${signed ? "Online" : sync.enabled ? "Signed out" : "Sync off"}` : `<i class="${Date.now() - d.last < 10 * M ? "on" : ""}"></i>Last sent a file ${ago(d.last)}`}</span></span></div>`).join("")}
        ${others.length ? "" : `<span class="tr-hint">Open GooseOS on your phone, signed in to the same account, and it shows up here.</span>`}
        <span class="tr-keep">${svg("clock")}<span>Files delete themselves after ${files.TRANSFER_DAYS} days. Pin one to keep it.</span></span>
      </section>
    </div>
    <section class="ap-card tr-files">
      <div class="tr-fhead"><span class="tr-flabel">Files · ${all.length}</span>
        <span class="tr-filters" role="group" aria-label="Show">${filters.map(([k, t]) => `<button data-filter="${esc(k)}" aria-pressed="${filter === k}">${esc(t)}</button>`).join("")}</span></div>
      ${shown.length ? `<div class="tr-list">${shown.map(rowHtml).join("")}</div>`
        : all.length ? `<div class="ap-empty"><b>Nothing here</b>No files match this filter.</div>`
        : `<div class="ap-empty"><b>Nothing here yet</b>Add a file on one device and it shows up on the other. Files delete themselves after ${files.TRANSFER_DAYS} days unless you pin them.</div>`}
    </section>
  </div>`;
  $("#tr-pick").onchange = e => { send(e.target.files); e.target.value = ""; };
  root.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => { filter = b.dataset.filter; render(); });
  loadThumbs();
  // seen once shown; the "new" tags stay until you leave
  markSeen([...newIds]);
}

// small device glyphs (kept here: they're only drawn in this card)
const DEV = {
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  tablet: '<rect x="4.5" y="2.5" width="15" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
};
const devSvg = k => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DEV[k]}</svg>`;

async function loadThumbs() {
  for (const el of root.querySelectorAll("[data-thumb]")) {
    const id = el.dataset.thumb; if (!id || !(await files.hasLocal(id))) continue;
    try { const b = await files.blob(id), url = URL.createObjectURL(b); el.innerHTML = `<img src="${url}" alt="">`; el.querySelector("img").onload = () => URL.revokeObjectURL(url); } catch (e) { /* keep the icon */ }
  }
}

async function openFile(f) {
  if (files.isPdf(f) && (await import("../index.js")).default.some(a => a.id === "pdf")) { location.hash = `pdf/${encodeURIComponent(f.id)}`; return; }
  try { await files.openInTab(f.id); } catch (e) { ctx0.toast(files.errorText(e)); }
}

/* ---------- send a file where it belongs ---------- */
/** A menu under "Attach to a step": each milestone with its progress ring, then its open steps. */
async function attachMenu(anchor, f) {
  root.querySelector(".tr-attach")?.remove();
  const day = new Date().setHours(0, 0, 0, 0);
  const ms = (await store.list("milestones").catch(() => [])).filter(r => r.data && r.data.title && !r.data.deadlineDone && (r.data.due || 0) >= day - 7 * D)
    .map(r => ({ id: r.id, ...r.data })).sort((a, b) => (a.due || 0) - (b.due || 0));
  const when = t => { const d = new Date(t).setHours(0, 0, 0, 0), n = Math.round((d - day) / D); return n === 0 ? "today" : n === 1 ? "tomorrow" : n > 1 && n < 7 ? new Date(t).toLocaleDateString(undefined, { weekday: "short" }) : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
  const m = document.createElement("div");
  m.className = "ak-menu tr-attach"; m.setAttribute("role", "menu"); m.setAttribute("aria-label", "Attach to a step");
  m.innerHTML = `<span class="tr-at-h">Attach to a step. It moves out of Transfer, so it won't expire.</span>
    ${ms.length ? ms.map((x, i) => {
      const steps = x.steps || [], done = steps.filter(s => s.done).length, open = steps.filter(s => !s.done).sort((a, b) => (a.date || 0) - (b.date || 0));
      return `<div class="tr-at-ms${i ? " sep" : ""}"><span class="ak-dot">${appIcon("milestones", { ring: steps.length ? done / steps.length : 0 })}</span><b>${esc(x.title)}</b><small>${esc([x.course, open.length ? `${open.length} step${open.length === 1 ? "" : "s"} left` : ""].filter(Boolean).join(" · "))}</small></div>
        ${open.slice(0, 4).map(s => `<button role="menuitem" data-owner="milestones:${esc(x.id)}:${esc(s.id)}"><span>${esc(s.title)}</span><small>${s.date ? when(s.date) : ""}</small></button>`).join("")}
        <button role="menuitem" class="whole" data-owner="milestones:${esc(x.id)}"><span>Whole ${x.template === "exam" ? "exam" : "project"}</span></button>`;
    }).join("") : `<span class="tr-at-empty">No milestones yet. Make one in Milestones, then attach files to its steps.</span>`}`;
  root.appendChild(m);
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  const below = r.bottom + 8 + h < window.innerHeight - 8;
  m.style.top = `${Math.round(below ? r.bottom + 8 : Math.max(8, r.top - 8 - h))}px`;
  m.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.left)))}px`;
  const close = () => { m.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key); };
  const out = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = e => { if (e.key === "Escape") { close(); anchor.focus(); } };
  setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key); });
  m.querySelector("button")?.focus();
  m.onclick = async e => {
    const b = e.target.closest("[data-owner]"); if (!b) return;
    close();
    const cur = await store.get("files", f.id); if (!cur) return;
    const { expires, ...rest } = cur;
    await store.put("files", f.id, { ...rest, scope: "milestone", owner: b.dataset.owner });
    render();
    ctx0.toast(`Attached to “${b.querySelector("span").textContent}”. It's in Milestones now.`);
  };
}
// a new Code program: a .py file is the program; anything else comes along as a data file
async function useInCode(f) {
  let text;
  try { text = await (await files.blob(f.id)).text(); } catch (e) { ctx0.toast(files.errorText(e)); return; }
  const id = "p-" + uid(), now = Date.now(), py = /\.py$/i.test(f.name);
  const name = (py ? f.name : f.name.replace(/\.[^.]*$/, "") + ".py").replace(/[\\:*?"<>|]/g, "").replace(/\s+/g, "_");
  const q = JSON.stringify(f.name);
  const starter = /\.(csv|tsv)$/i.test(f.name) ? `import pandas as pd\n\ndf = pd.read_csv(${q}${/\.tsv$/i.test(f.name) ? `, sep="\\t"` : ""})\ndf.head()\n`
    : /\.json$/i.test(f.name) ? `import json\n\nwith open(${q}) as f:\n    data = json.load(f)\nprint(data)\n`
    : `with open(${q}) as f:\n    text = f.read()\nprint(text)\n`;
  if (!py) {
    try { await files.add(new File([text], f.name, { type: f.type || "text/plain" }), { scope: "code", owner: `code:${id}` }); }
    catch (e) { ctx0.toast(files.errorText(e)); return; }
  }
  await store.put("code", id, { files: [{ name, text: py ? text : starter }], active: name, input: "", created: now, updated: now });
  location.hash = `code/${id}`;
}

let cssLoaded = false;
function loadCss() {
  if (cssLoaded) return; cssLoaded = true;
  const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./transfer.css", import.meta.url).href;
  document.head.appendChild(link);
}

async function mount(el, ctx) {
  ctx0 = ctx; root = el; loadCss();
  kit(el); el.classList.add("tr");
  el.innerHTML = `${appBar({ id: "transfer", name: "Transfer", statusId: "tr-status", moreId: "tr-more" })}
    <div class="ap-scroll"><div class="ap-body" id="tr-body"></div></div>`;
  $("#tr-status").hidden = false;
  $("#tr-more").onclick = e => popMenu(e.currentTarget, [
    { label: "Choose files to send", icon: "upload", run: () => $("#tr-pick")?.click() },
  ]);
  el.addEventListener("click", async e => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const id = b.closest("[data-id]").dataset.id, f = await files.get(id); if (!f) return render();
    const act = b.dataset.act;
    if (act === "open") openFile(f);
    else if (act === "markup") location.hash = `pdf/${encodeURIComponent(f.id)}/pen`;
    else if (act === "attach") attachMenu(b, f);
    else if (act === "scan") location.hash = `syllabus/${encodeURIComponent(f.id)}`;
    else if (act === "code") useInCode(f);
    else if (act === "save") { try { await files.download(id); } catch (err) { ctx0.toast(files.errorText(err)); } }
    else if (act === "pin") { await files.update(id, { pinned: !f.pinned }); ctx0.toast(f.pinned ? "Unpinned. It deletes 7 days after it was sent." : "Pinned. It stays until you delete it."); render(); }
    else if (act === "del") { if (!(await ask(`Delete “${f.name}”?`, "It's deleted from all your devices."))) return; await files.remove(id); ctx0.toast("Deleted."); render(); }
  });
  // drag and drop anywhere on the app, and paste
  el.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); el.classList.add("tr-over"); } });
  el.addEventListener("dragleave", e => { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove("tr-over"); });
  el.addEventListener("drop", e => { e.preventDefault(); el.classList.remove("tr-over"); send(e.dataTransfer.files); });
  document.addEventListener("paste", e => {
    if (!ctx0.isActive() || /input|textarea/i.test(document.activeElement?.tagName || "")) return;
    const fs = [...(e.clipboardData?.files || [])];
    if (fs.length) { e.preventDefault(); send(fs.map((f, i) => f.name && f.name !== "image.png" ? f : new File([f], `Pasted ${new Date().toLocaleString().replace(/[/:]/g, "-")}${i ? ` ${i + 1}` : ""}.png`, { type: f.type }))); }
  });
  store.onChange(ch => { if (ch.app === "files" && ctx.isActive()) { clearTimeout(rt); rt = setTimeout(render, 300); } });
  sync.onStatus(() => { if (ctx.isActive()) render(); });
}
let rt = null;

// while it's open, check for new files every few seconds instead of every minute
function show() { render(); clearInterval(poll); poll = setInterval(() => { if (ctx0.isActive() && document.visibilityState === "visible") sync.syncNow(); }, 5000); sync.syncNow(); }
function hide() { clearInterval(poll); newIds = new Set(); }

/** Red bubble: files from your other devices you haven't looked at here. */
async function badge() {
  const s = seen();
  const n = (await files.list({ scope: "transfer" })).filter(f => !fromHere(f) && !s.has(f.id)).length;
  return n || "";
}

export default { id: APP, name: "Transfer", icon: "arrowLeftRight", tint: "navy", mount, show, hide, badge };
