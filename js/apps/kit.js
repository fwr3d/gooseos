// Shared parts every app screen is built from, so each one matches home:
// the app bar (back pill, the app's home icon, name, status chip, ⋯ circle),
// the linked item banner (something from another app, with its icon and ring),
// and the look in kit.css (flat page, radius-22 cards, pills, small caps labels).
import { svg, appIcon } from "../icons.js";

let cssOn = false;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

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
