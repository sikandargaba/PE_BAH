// PharmEvo Hub light / dark theme. Loaded in <head> before the styles, so the page is never drawn in the wrong theme.
// Light until the person chooses dark on this device; the choice is kept in localStorage. The dark colours are in theme.css.
"use strict";

window.BAH_THEME = (() => {
  const KEY = "bah.theme", root = document.documentElement;
  const saved = () => { try { return localStorage.getItem(KEY) === "dark"; } catch { return false; } };
  const isDark = () => root.dataset.theme === "dark";
  const show = (dark) => {
    if (dark) root.dataset.theme = "dark"; else delete root.dataset.theme;
    window.dispatchEvent(new Event("bah-theme"));                           // the button in the top bar changes its icon
  };
  show(saved());
  window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) show(saved()); });   // other open tabs follow
  return { isDark, toggle() {
    const dark = !isDark();
    try { localStorage.setItem(KEY, dark ? "dark" : "light"); } catch { /* private mode: this page only */ }
    show(dark);
  } };
})();
