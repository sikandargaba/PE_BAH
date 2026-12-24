// BAH service worker: shows offline.html when a BAH page is opened without a connection, and shows push notifications.
// It keeps exactly the three files below. Supabase requests (SAP, FTTS, financial and user data), sign-in, downloads and
// the portal's own scripts are never answered from, or written to, this cache. Change CACHE when one of the files changes.
"use strict";
const CACHE = "bah-offline-3";
const FILES = ["offline.html", "offline.css", "icons/icon-192.png"];
const urlOf = (f) => new URL(f, self.registration.scope).href;

async function keep(cache, f) {
  const r = await fetch(urlOf(f), { cache: "reload" });
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  // a fresh Response (one that was redirected by the host may not answer a page open) with the same security headers
  const headers = new Headers(r.headers); headers.delete("content-encoding"); headers.delete("content-length");
  await cache.put(urlOf(f), new Response(await r.blob(), { headers }));
}

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => keep(c, f)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== self.location.origin) return;         // cloud BAH: not touched
  if (r.mode === "navigate") e.respondWith(fetch(r).catch(() => caches.match(urlOf("offline.html"))));
  else if (FILES.slice(1).some((f) => r.url === urlOf(f))) e.respondWith(fetch(r).catch(() => caches.match(r.url)));
});

// ------------------------------------------------------------------ push notifications (nothing is stored)
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json() || {}; } catch { /* a notification must be shown for every push */ }
  e.waitUntil(self.registration.showNotification(String(m.title || "PharmEvo Hub"), { body: String(m.body || "Open PharmEvo Hub to see what is new."),
    icon: urlOf("icons/icon-192.png"), tag: String(m.tag || "bah"), data: { open: typeof m.open === "string" ? m.open : "" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const m = /^(task\.[0-9a-f-]{36}|sales|export_performance)$/.test(e.notification.data?.open || "") ? e.notification.data.open : "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (all) => {
    const open = all.find((c) => c.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(self.registration.scope + (m ? `#bah_open=${m}` : ""));
    if (m) open.postMessage({ bah_open: m });
    return open.focus();
  }));
});
