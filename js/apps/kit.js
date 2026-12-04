// Shared parts every app screen is built from, so each one matches home:
// the app bar (back pill, the app's home icon, name, status chip, ⋯ circle),
// the linked item banner (something from another app, with its icon and ring),
// and the look in kit.css (flat page, radius-22 cards, pills, small caps labels).
import { svg, appIcon } from "../icons.js";

let cssOn = false;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Open another site (Claude, Brightspace…). In the Windows app a new window is dropped, so it
 * navigates instead: the app catches any link off GooseOS, cancels it and hands it to the normal browser.
 */
export function openOutside(url) {
  if (window.__GOOSE_DESKTOP__) { location.href = url; return; }
  window.open(url, "_blank", "noopener");
}

/** Load kit.css once and give an app's view the shared look. */
export function kit(el) {
  if (!cssOn) {
    cssOn = true;
    const link = document.createElement("link"); link.rel = "stylesheet"; link.href = new URL("./kit.css", import.meta.url).href;
    document.head.appendChild(link);
  }
  el.classList.add("ap", "ak");
}

/**
 * The app bar. id picks the home icon; status is the chip on the right (html allowed when statusHtml),
 * right is extra html placed before the ⋯ (or instead of it when more is false).
 */
export function appBar({ id, name, status = "", statusId = "", statusDot = "", right = "", more = "", moreId = "", moreHidden = false, homeId = "" }) {
  const chip = statusId || status
    ? `<span class="ak-status"${statusId ? ` id="${statusId}"` : ""}${status ? "" : " hidden"}>${statusDot ? `<i style="background:${statusDot}"></i>` : ""}${status}</span>` : "";
  const dots = moreId ? `<button class="ak-circle ak-more" id="${moreId}" aria-label="${esc(more || "More")}"${moreHidden ? " hidden" : ""}>${svg("ellipsis")}</button>` : "";
  return `<div class="ap-bar ak-bar">
    <button class="ap-home ak-back"${homeId ? ` id="${homeId}"` : ""} data-home aria-label="Home">${svg("chevronLeft")}<span>Home</span></button>
    <span class="ak-ic" aria-hidden="true">${appIcon(id)}</span>
    <h1 class="ap-title ak-title">${esc(name)}</h1>
    <span class="ap-spacer"></span>${chip}${right}${dots}
  </div>`;
}

/** The small round app icon used in rows and banners (no ring). */
export const appDot = (id, ring = null) => `<span class="ak-dot">${appIcon(id, { ring })}</span>`;

/**
 * Linked item banner: data from another app, always the same look.
 * tone tints the chip: orange (due), blue (class), green (money), purple (plans), or "" for neutral.
 */
export function linked({ app, title, sub = "", from = "", chip = "", tone = "", ring = null, action = "", href = "", id = "" }) {
  const t = href ? `<a class="ak-lk-t" href="${esc(href)}">` : `<span class="ak-lk-t">`;
  return `<section class="ak-linked"${id ? ` id="${id}"` : ""} aria-label="Linked item${from ? " from " + esc(from) : ""}">
    <span class="ak-lk-ic">${appIcon(app, { ring })}</span>
    ${t}<b>${esc(title)}</b><span>${sub}${from ? `${sub ? " · " : ""}<em>from ${esc(from)}</em>` : ""}</span>${href ? "</a>" : "</span>"}
    ${chip ? `<span class="ak-chip ${tone}">${esc(chip)}</span>` : ""}${action}
  </section>`;
}

/** A small caps section label with optional right side text. */
export const label = (text, right = "") => `<div class="ak-label"><span>${esc(text)}</span>${right ? `<span class="ak-label-r">${right}</span>` : ""}</div>`;

/**
 * An in-app yes/no question, used in place of the browser's confirm box (which looks out of place,
 * especially in the Windows app). Resolves true when the yes button is pressed.
 */
export function ask(title, text = "", yes = "Delete", { danger = true } = {}) {
  return new Promise(resolve => {
    const host = document.querySelector("section.view:not([hidden])") || document.body;
    const back = document.createElement("div"); back.className = "ap-back";
    back.innerHTML = `<form class="ap-sheet" role="alertdialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2>${text ? `<p class="note">${esc(text)}</p>` : ""}
      <div class="acts"><button type="button" class="pill-btn secondary" data-no>Cancel</button><button class="pill-btn${danger ? " danger" : ""}">${esc(yes)}</button></div></form>`;
    host.appendChild(back);
    const f = back.querySelector("form");
    const key = e => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    const done = v => { back.remove(); document.removeEventListener("keydown", key, true); resolve(v); };
    back.addEventListener("click", e => { if (e.target === back) done(false); });
    f.querySelector("[data-no]").onclick = () => done(false);
    f.onsubmit = e => { e.preventDefault(); done(true); };
    document.addEventListener("keydown", key, true);
    f.querySelector("[data-no]").focus();
  });
}

/** A small menu under a button. items: [{ label, icon?, run, danger? }] (falsy items are skipped). */
export function popMenu(anchor, items) {
  const host = anchor.closest(".ak") || document.body;
  host.querySelector(".ak-menu")?.remove();
  const m = document.createElement("div");
  m.className = "ak-menu"; m.setAttribute("role", "menu");
  const list = items.filter(Boolean);
  m.innerHTML = list.map((it, i) => `<button type="button" role="menuitem" data-i="${i}" class="${it.danger ? "danger" : ""}">${it.icon ? svg(it.icon) : ""}<span>${esc(it.label)}</span></button>`).join("");
  host.appendChild(m);
  const r = anchor.getBoundingClientRect(), w = Math.max(220, m.offsetWidth);
  const h = m.offsetHeight, below = r.bottom + 8 + h <= window.innerHeight - 8;
  m.style.top = `${Math.round(below || r.top - 8 - h < 8 ? r.bottom + 8 : r.top - 8 - h)}px`;   // flip up when there's no room below
  m.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`;
  const close = () => { m.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key); };
  const out = e => { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const key = e => { if (e.key === "Escape") { close(); anchor.focus(); } };
  m.onclick = e => { const b = e.target.closest("[data-i]"); if (!b) return; close(); list[+b.dataset.i].run(); };
  setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key); });
  m.querySelector("button")?.focus();
  return close;
}
