// Runs first, before styles and the app load (a plain script, not a module, so it blocks).
// Kept out of app.html so the page's security policy can refuse every inline script.

// GooseOS only runs inside the Windows app. Browsers go to the download page.
if (!window.__GOOSE_DESKTOP__ && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) location.replace("/");

try { var t = localStorage.getItem("theme"); if (t && t !== "paper") document.documentElement.dataset.theme = t; } catch (e) {}

// Light or dark: "auto" follows the system. "light" and "dark" rewrite every (prefers-color-scheme: dark)
// rule in every stylesheet, now and as apps load theirs, so it never or always applies. Set from Settings.
(function () {
  var mode = "auto";
  try { mode = localStorage.getItem("mode") || "auto"; } catch (e) {}
  var Q = "(prefers-color-scheme: dark)";
  var text = function () { return mode === "dark" ? Q + ", (min-width: 0px)" : mode === "light" ? Q + " and (max-width: 0px)" : Q; };
  function fix(list) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.media && r.cssRules && /prefers-color-scheme:\s*dark/.test(r.media.mediaText)) r.media.mediaText = text();
      else if (r.cssRules) fix(r.cssRules);
    }
  }
  function fixSheet(s) { try { fix(s.cssRules); } catch (e) { /* another site's sheet (fonts) */ } }
  function all() { for (var i = 0; i < document.styleSheets.length; i++) fixSheet(document.styleSheets[i]); }
  new MutationObserver(function (ms) {
    ms.forEach(function (m) { m.addedNodes.forEach(function (n) {
      if (n.tagName === "STYLE") fixSheet(n.sheet);
      else if (n.tagName === "LINK" && n.rel === "stylesheet") { if (n.sheet) fixSheet(n.sheet); n.addEventListener("load", function () { fixSheet(n.sheet); }); }
    }); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.gooseMode = {
    get: function () { return mode; },
    dark: function () { return mode === "dark" || (mode === "auto" && matchMedia(Q).matches); },
    set: function (m) {
      mode = m;
      try { localStorage.setItem("mode", m); } catch (e) {}
      document.documentElement.style.colorScheme = m === "auto" ? "" : m;
      all();
      window.dispatchEvent(new Event("goose-mode"));
    },
  };
  if (mode !== "auto") document.documentElement.style.colorScheme = mode;
})();
