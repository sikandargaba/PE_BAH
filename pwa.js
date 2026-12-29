// BAH as an installable app (PWA): install button, updates, Back button, downloads on iPhone, connection notice.
// Loaded before the other scripts. The portal works without it: app.js uses it only through window.BAH_PWA.
// Nothing of BAH is stored here: sw.js keeps the offline page, its style and the icon, and no SAP, FTTS or user data.
"use strict";

window.BAH_PWA = (() => {
  const LIVE_HOSTS = ["bah-portal.netlify.app", "localhost", "127.0.0.1"];   // not the GitHub Pages copy
  const enabled = LIVE_HOSTS.includes(location.hostname);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const store = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
                  set: (k, v) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* private mode */ } } };

  // ---------------------------------------------------------------- answers of the BAH cloud are never kept by the browser
  const pageFetch = window.fetch.bind(window);
  let inflight = 0, lastCall = 0;
  window.fetch = async (input, init) => {
    const cloud = /^https:/.test(String(input));
    inflight += 1; lastCall = Date.now();
    try { return await pageFetch(input, cloud ? { ...init, cache: "no-store" } : init); }
    finally { inflight -= 1; lastCall = Date.now(); }
  };

  // ---------------------------------------------------------------- service worker (offline page only)
  if (!enabled) document.querySelector('link[rel="manifest"]')?.remove();
  else if ("serviceWorker" in navigator && window.top === window.self) {
    const policy = window.trustedTypes && trustedTypes.createPolicy
      ? trustedTypes.createPolicy("bah-sw", { createScriptURL: (s) => { if (s !== "sw.js") throw new TypeError("script refused"); return s; } })
      : { createScriptURL: (s) => s };
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(policy.createScriptURL("sw.js"), { updateViaCache: "none" })
        .catch((x) => console.warn("PharmEvo Hub offline page not available:", x.message));
    });
  }

  // ---------------------------------------------------------------- pages, Back button, unsaved input
  // Each menu page is one history entry ({ tab }); a form or detail page opened inside it is another ({ tab, sub }).
  let hooks = null, page = null, sub = false, edited = false, popping = false, skipPop = false, watcher = null;
  const push = () => history.pushState({ tab: page, sub }, "");
  const openDialog = () => [...document.querySelectorAll(".overlay, dialog[open]")].pop() || null;
  const markEdited = (e) => { if (!e.target.closest(".pwa-bar, .finder")) edited = true; };
  document.addEventListener("input", markEdited, true);
  document.addEventListener("change", markEdited, true);

  // called by render() for every menu page; body = the page's own container inside #main
  function pageShown(tab, body) {
    const before = history.state || {}, fromSub = before.sub === true && page === tab && !popping;
    page = tab; sub = false; edited = false;
    if (popping || !before.tab) history.replaceState({ tab }, "");
    else if (fromSub) { skipPop = true; history.back(); }                    // Cancel / Back button of a form
    else if (before.sub) history.replaceState({ tab }, "");                  // saved, continues on another page
    else if (before.tab !== tab) push();
    popping = false;
    if (watcher) watcher.disconnect();
    const main = body.parentNode;
    watcher = new MutationObserver(() => {
      if (!main.isConnected) return;
      if (!body.isConnected && !sub) { sub = true; edited = false; push(); }
    });
    watcher.observe(main, { childList: true });
    checkForUpdate();
  }
  const mayLeave = () => !(sub && edited) || confirm("Leave this page? What you entered is not saved.");
  window.addEventListener("popstate", (e) => {
    if (skipPop) { skipPop = false; return; }
    if (!hooks || !hooks.signedIn() || !document.getElementById("main") || !e.state || !e.state.tab) return;
    const dialog = openDialog();
    if (dialog) { dialog.matches("dialog") ? dialog.close() : dialog.remove(); push(); return; }
    if (!mayLeave()) { push(); return; }
    popping = true; hooks.go(e.state.tab);
  });
  const refresh = () => { if (hooks && mayLeave()) hooks.go(page); };

  // ---------------------------------------------------------------- new version: every deployment changes a ?v= in index.html
  const versions = (list) => list.filter((s) => /\?v=/.test(s)).sort().join(" ");
  const running = () => versions([...document.querySelectorAll("script[src], link[href]")].map((n) => n.getAttribute("src") || n.getAttribute("href")));
  let lastCheck = 0, lastActive = Date.now(), newVersion = null;
  for (const t of ["pointerdown", "keydown", "wheel", "touchstart"]) document.addEventListener(t, () => { lastActive = Date.now(); }, { capture: true, passive: true });

  async function checkForUpdate(minAge = 15 * 60000) {
    if (!enabled || newVersion || Date.now() - lastCheck < minAge) return;
    lastCheck = Date.now();
    try {
      const r = await pageFetch("./", { cache: "no-store", credentials: "omit" });
      if (!r.ok) return;
      const live = versions([...(await r.text()).matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]));
      if (live && live !== running()) { newVersion = live; offerUpdate(); }
    } catch { /* no connection: checked again later */ }
  }
  function reloadNow() {
    if (page && document.getElementById("main")) store.set("bah.resume", page);
    store.set("bah.updated", newVersion); location.reload();
  }
  // By itself only when nothing can be lost: signed in on a menu page, nothing typed, no dialog, no running request,
  // and the window is in the background or unused for 10 minutes. Once per version, so it can never loop.
  function updateWhenIdle() {
    if (!newVersion) return;
    if (!document.getElementById("main")) { document.getElementById("pwa-update")?.remove(); return; }
    offerUpdate();
    const idle = Date.now() - lastActive > (document.hidden ? 60000 : 600000);
    const quiet = inflight === 0 && Date.now() - lastCall > 30000;
    if (idle && quiet && !sub && !edited && !openDialog() && store.get("bah") && store.get("bah.updated") !== newVersion) reloadNow();
  }
  function offerUpdate() {
    // not on the sign-in, setup and reset pages: a reload there would lose the one-time link
    if (document.getElementById("pwa-update") || !document.getElementById("main")) return;
    document.body.append(h("div", { class: "pwa-bar", id: "pwa-update", role: "status" }, h("span", { text: "A new version of PharmEvo Hub is available." }),
      h("button", { type: "button", class: "primary", text: "Update", onclick: () => { if (mayLeave()) reloadNow(); } })));
  }
  if (enabled) {
    lastCheck = Date.now();                                                  // this page was loaded just now
    setInterval(() => { checkForUpdate(); updateWhenIdle(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(60000); });
  }
  const resumeTab = () => { const t = store.get("bah.resume"); store.set("bah.resume", null); return t; };

  // ---------------------------------------------------------------- connection notice
  const connection = () => {
    document.getElementById("pwa-offline")?.remove();
    if (!navigator.onLine) document.body.append(h("div", { class: "pwa-bar offline", id: "pwa-offline", role: "status" },
      h("span", { text: "No internet connection. PharmEvo Hub continues when you are online again." })));
  };
  window.addEventListener("offline", connection);
  window.addEventListener("online", () => { connection(); checkForUpdate(60000); });

  // ---------------------------------------------------------------- dialogs, install
  function dialog(title, ...content) {
    const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) overlay.remove(); } },
      h("div", { class: "modal pwa-modal", role: "dialog", "aria-modal": "true", "aria-label": title },
        h("header", {}, h("h3", { text: title }), h("button", { type: "button", class: "secondary", text: "Close", onclick: () => overlay.remove() })),
        h("div", { class: "body" }, ...content)));
    document.body.append(overlay);
    return overlay;
  }
  let installPrompt = null;
  const canInstall = () => enabled && !standalone() && (ios || installPrompt !== null);
  const showInstall = () => document.querySelectorAll(".pwa-install").forEach((b) => { b.hidden = !canInstall(); });
  window.addEventListener("beforeinstallprompt", (e) => { if (!enabled) return; e.preventDefault(); installPrompt = e; showInstall(); });
  window.addEventListener("appinstalled", () => { installPrompt = null; showInstall(); });
  async function install() {
    if (installPrompt) { const p = installPrompt; installPrompt = null; await p.prompt(); showInstall(); return; }
    dialog("Install PharmEvo Hub on this iPhone or iPad", h("ol", {}, h("li", { text: "Open this page in Safari." }),
      h("li", { text: "Tap the Share button." }), h("li", { text: "Choose Add to Home Screen, then tap Add." }),
      h("li", { text: "Open PharmEvo Hub from the new icon and sign in." })));
  }

  // ---------------------------------------------------------------- downloads
  // Installed iPhone/iPad apps can get stuck on a file preview, so there the file goes to the share sheet
  // (Save to Files, Mail, ...). Everywhere else the browser downloads it exactly as before.
  const shareSheet = () => ios && standalone();
  function offerFile(blob, name, body) {
    const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
    if (!navigator.canShare || !navigator.canShare({ files: [file] })) return false;
    body.replaceChildren(h("p", { text: name }), h("button", { type: "button", class: "primary", text: "Save / Share", onclick: async () => {
      try { await navigator.share({ files: [file] }); body.closest(".overlay")?.remove(); }
      catch (x) { if (x.name !== "AbortError") body.append(h("p", { class: "error", text: "The file could not be shared. Try again." })); }
    } }));
    return true;
  }
  async function saveUrl(url, name) {
    if (!shareSheet()) { window.location.assign(url); return; }
    const body = h("div", {}, h("p", { text: "Preparing the file…" }));
    dialog("Save file", body);
    try {
      const r = await fetch(url);
      if (r.ok && offerFile(await r.blob(), name || "PharmEvo Hub report.xlsx", body)) return;
    } catch { /* link below */ }
    body.replaceChildren(h("p", {}, h("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: "Open the file in Safari" })));
  }
  // files made in the page (CSV / Excel exports); false = the caller downloads it the normal way
  function saveBlob(blob, name) {
    if (!shareSheet()) return false;
    const body = h("div", {}), overlay = dialog("Save file", body);
    if (offerFile(blob, name, body)) return true;
    overlay.remove(); return false;
  }

  // ---------------------------------------------------------------- push notifications on this device (migration 10100)
  // The choice is per device and person: localStorage keeps only the person's BAH id. Sign-out forgets the device at BAH; the
  // next sign-in of the same person brings it back, another person's sign-in removes it.
  const PUSH_KEY = "bah.push";
  const local = { get: () => { try { return localStorage.getItem(PUSH_KEY); } catch { return null; } },
                  set: (v) => { try { v === null ? localStorage.removeItem(PUSH_KEY) : localStorage.setItem(PUSH_KEY, v); } catch { /* private mode */ } } };
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const pushRpc = (fn, args = {}) => api(`/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
  const pushSupported = () => enabled && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const deviceName = () => { const u = navigator.userAgent;
    const os = ios ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : "Other";
    return `${os}, ${/Edg\//.test(u) ? "Edge" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : "Safari"}`; };
  const pushCurrent = async () => { const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; };
  async function pushRegister() {
    const key = await pushRpc("push_public_key");
    if (!key) throw new Error("Notifications are not ready yet. Try again in a few minutes.");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const used = sub && sub.options && sub.options.applicationServerKey;
    if (used && String(new Uint8Array(used)) !== String(bytes(key))) { await sub.unsubscribe(); sub = null; }   // BAH has a new key
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    const j = sub.toJSON();
    await pushRpc("push_subscribe", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: deviceName() });
  }
  // "unsupported" | "install" (iPhone: only in the installed app) | "blocked" | "on" | "off"
  async function pushStatus(user) {
    if (enabled && ios && !standalone()) return "install";
    if (!pushSupported()) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    return local.get() === user && Notification.permission === "granted" && (await pushCurrent()) ? "on" : "off";
  }
  async function pushOn(user) {
    if ((await Notification.requestPermission()) !== "granted") return;      // the page shows what to do
    await pushRegister(); local.set(user);
  }
  async function pushDrop() {
    const sub = await pushCurrent(); if (!sub) return;
    try { await pushRpc("push_unsubscribe", { p_endpoint: sub.endpoint }); } finally { await sub.unsubscribe(); }
  }
  async function pushOff() { local.set(null); await pushDrop(); }
  // sign-out never waits long for this: without a connection the browser's own subscription ends anyway
  const pushForget = () => (pushSupported() ? Promise.race([pushDrop().catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))]) : Promise.resolve());
  function pushStart(user) {
    if (!pushSupported()) return;
    const mine = local.get() === user && Notification.permission === "granted";
    (mine ? pushRegister() : pushCurrent().then((s) => s && s.unsubscribe())).catch((x) => console.warn("PharmEvo Hub notifications:", x.message));
    if (!mine && local.get() && local.get() !== user) local.set(null);
  }
  if (enabled && "serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => {   // a notification was tapped
    const m = e.data && e.data.bah_open;
    if (typeof m !== "string" || !hooks || !hooks.openModule) return;
    if (!hooks.signedIn() || !document.getElementById("main")) { hooks.keepModuleLink(m); return; }            // after sign-in
    if (mayLeave()) { document.querySelectorAll(".overlay").forEach((o) => o.remove()); hooks.openModule(m); }
  });

  return { pushStatus, pushOn, pushOff, pushForget, pushStart, init: (x) => { hooks = x; }, pageShown, refresh, resumeTab, canInstall, install, saveUrl, saveBlob };
})();
