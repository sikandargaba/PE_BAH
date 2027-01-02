// BAH – Business Automation Hub: one browser portal for employees and administrators (role decided by the database). No frameworks, no third-party code.
// Talks directly to the Supabase project's Auth / REST / Edge Function APIs with the PUBLIC key; every row is filtered
// by row-level security in the database (employees: own records only). No service-role key, no SAP passwords.
// All page text is set with textContent (never innerHTML with data).
"use strict";

const PROJECT = "https://tffiatipkehzizaciigv.supabase.co";
const KEY = "sb_publishable_edgku1tj5w_zvD1ZPby5lg_SIg-mE4J";   // public key (identifies the project only)
const AUTH = `${PROJECT}/auth/v1`, REST = `${PROJECT}/rest/v1`, FN = `${PROJECT}/functions/v1`;
const app = document.getElementById("app");
let session = null, me = null, tab = "tasks";
const pwa = window.BAH_PWA || null;                               // installed-app features (pwa.js); the portal works without it
const mainArea = () => document.getElementById("main") || app;     // page content (inside the shell)

// ------------------------------------------------------------------ tiny DOM helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
// "0 rows" of a successful run = SAP confirmed there were no matching records (never a failure wording)
const rowsText = (e) => (e.status === "succeeded" && e.row_count === 0 ? "no records found" : `${e.row_count} rows`);
const fmt = (t) => (t ? new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" }) : "—");
// Same badge colours as the local BAH portal (core.js BADGES).
const BADGES = { on: "ok", active: "ok", succeeded: "ok", passed: "ok", online: "ok", paused: "warn", waiting_retry: "warn",
  passed_with_warnings: "warn", pending: "info", claimed: "info", failed: "bad", inactive: "", revoked: "bad",
  cancelled: "", offline: "", queued: "info", sending: "info", sent: "ok", invalid: "bad", lease_expired: "bad",
  retrying: "warn", waiting: "info", "report running": "info", verified: "ok", "not verified": "warn",
  delivered: "ok", delivered_to_junk: "warn", bounced: "bad", not_confirmed: "warn", available: "ok",
  authorised: "ok", enabled: "ok", "not authorised": "", "not enabled": "", "accepted by mail server": "ok" };
function badge(s) {
  const cls = BADGES[s] ?? (/online|on PC/.test(s || "") ? "ok" : /no password|offline/.test(s || "") ? "warn" : "");
  return h("span", { class: `badge ${cls}`, text: String(s || "—").replaceAll("_", " ") });
}
function pageHead(title, sub, ...actions) {
  return h("div", { class: "page-head" }, h("h1", { text: title }), h("div", { class: "actions" }, actions),
    sub ? h("div", { class: "sub", text: sub }) : null);
}
const BRAND = (small) => h("div", { class: "brand" }, h("img", { src: "pharmevo-logo.png", alt: "PharmEvo" }),
  h("div", {}, "PharmEvo Hub", h("small", { text: small || "Business Automation & Reporting" })));
const ROLE_LABEL = () => (me && me.is_admin ? "Administrator" : "Employee");
// One sign-in page for everyone: nothing about any person or role is shown before sign-in.
function authPanel(title, form, ...extra) {
  app.replaceChildren(h("div", { class: "auth" }, h("div", { class: "auth-side" }, h("p", { text: "Your SAP reports, run on time and ready to read." })), h("div", { class: "panel" }, BRAND(""), h("h1", { text: title }), form, ...extra)));
}

// ------------------------------------------------------------------ session (tab-scoped storage)
function saveSession(s) {
  session = s ? { access_token: s.access_token, refresh_token: s.refresh_token,
                  expires_at: Date.now() + (s.expires_in || 3600) * 1000 } : null;
  try { session ? sessionStorage.setItem("bah", JSON.stringify(session)) : sessionStorage.removeItem("bah"); } catch { /* private mode */ }
}
async function authPost(path, body, token) {
  const r = await fetch(`${AUTH}${path}`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json",
                                                                       ...(token ? { authorization: `Bearer ${token}` } : {}) },
                                            body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || "Sign-in failed");
  return j;
}
async function token() {
  if (!session) throw new Error("signed out");
  if (Date.now() > session.expires_at - 60000) {
    try { saveSession(await authPost("/token?grant_type=refresh_token", { refresh_token: session.refresh_token })); }
    catch (x) {
      if (x instanceof TypeError) throw new Error(OFFLINE);   // no connection: stay signed in
      signOutLocal(ENDED); throw new Error(ENDED);
    }
  }
  return session.access_token;
}
async function api(path, opts = {}) {
  const r = await fetch(`${REST}${path}`, { ...opts, headers: { apikey: KEY, authorization: `Bearer ${await token()}`,
    "accept-profile": "bah", "content-profile": "bah", "content-type": "application/json", ...(opts.headers || {}) } });
  if (r.status === 401) { signOutLocal(ENDED); throw new Error(ENDED); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.message) || `Request failed (${r.status})`);
  return j;
}
// Sign-ins end after 12 hours without use, after 7 days, or with "Sign out all devices" (migration 9900).
const ENDED = "Your session has ended. Please sign in again.";
const OFFLINE = "PharmEvo Hub could not be reached. Check the connection and try again.";
function signOutLocal(message) { saveSession(null); me = null; document.querySelectorAll(".overlay").forEach((o) => o.remove()); renderLogin(message); }
// A session ended elsewhere: the database already refuses it, so pages would only look empty. Checked whenever a page opens.
async function checkSession() {
  const mine = session;
  const c = await api("/rpc/caller_context", { method: "POST", body: "{}" }).catch(() => null);
  if (c && c.session_current === false && session === mine) signOutLocal(ENDED);
}

// ------------------------------------------------------------------ screens
function renderLogin(message) {
  const email = h("input", { type: "email", autocomplete: "username", required: true });
  const pw = h("input", { type: "password", autocomplete: "current-password", required: true });
  const err = h("div", { class: "error", text: message || "" });
  const btn = h("button", { class: "primary", text: "Sign in" });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; err.textContent = "";
    try { saveSession(await authPost("/token?grant_type=password", { email: email.value.trim().toLowerCase(), password: pw.value }));
          pw.value = ""; await start(); }
    catch (x) { err.textContent = x.message.includes("not active") ? x.message : "E-mail or password incorrect, or account not active."; }
    finally { btn.disabled = false; }
  } }, h("label", { class: "field" }, "E-mail", email), h("label", { class: "field" }, "Password", pw),
     btn, err, h("p", { class: "hint" }, h("button", { type: "button", class: "link", text: "Forgot your password?",
       onclick: () => renderForgotPassword(email.value.trim()) })));
  authPanel("Sign in", form); email.focus();
}

// "Forgot password?" (migration 4500): the registered e-mail address -> Edge Function password-reset-request. The answer is
// ALWAYS the same (no hint whether the address has a BAH account); the e-mail carries a single-use, time-limited link to
// the reset page (#bah_reset=...). Rate limits and the audit trail are kept by the database.
function renderForgotPassword(prefill = "") {
  const email = h("input", { type: "email", autocomplete: "username", required: true, value: prefill, maxlength: "254" });
  const msg = h("div", { class: "hint" });
  const btn = h("button", { class: "primary", text: "Send reset link" });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); msg.className = "hint"; msg.textContent = "";
    const v = email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { msg.className = "error"; msg.textContent = "Enter your registered e-mail address."; return; }
    btn.disabled = true;
    let text = "If this e-mail address belongs to an active PharmEvo Hub account, a password reset link is on its way. It works once and expires 1 hour after it is sent.";
    try {
      const r = await fetch(`${FN}/password-reset-request`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" },
                                                              body: JSON.stringify({ email: v }) });
      const j = await r.json().catch(() => ({}));
      if (j && typeof j.message === "string") text = j.message;
    } catch {
      btn.disabled = false; msg.className = "error"; msg.textContent = "PharmEvo Hub could not be reached. Check the connection and try again."; return;
    }
    msg.className = "notice"; msg.textContent = text;
    setTimeout(() => { btn.disabled = false; }, 60000);          // one request per minute from this page
  } },
    h("p", { class: "hint", text: "Enter the e-mail address you sign in with. You will receive a link to choose a new PharmEvo Hub password. Your SAP credentials saved in PharmEvo Hub are not changed." }),
    h("label", { class: "field" }, "E-mail", email), btn, msg,
    h("p", { class: "hint" }, h("button", { type: "button", class: "link", text: "Back to sign in", onclick: () => renderLogin() })));
  authPanel("Forgot your password?", form); email.focus();
}

// SAP / FTTS User IDs (owner 21-Dec-2026): NOT asked on the setup page or the registration step any more - the employee
// enters them, with the passwords and the e-mail password, under My Credentials (set_my_sap_user_id, migration 11900).
const SAP_ID_RULE = /^[A-Za-z0-9._@-]{1,40}$/;
const sapIdInput = () => h("input", { type: "text", autocomplete: "off", spellcheck: "false", maxlength: "40", required: true,
  placeholder: "e.g. FIN_SF_01146", oninput: (e) => { e.target.value = e.target.value.toUpperCase().replace(/\s+/g, ""); } });

function renderSetPassword(accessToken) {
  const p1 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const p2 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const err = h("div", { class: "error" });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (p1.value !== p2.value) { err.textContent = "Passwords differ."; return; }
    if (!PW_RULE(p1.value)) { err.textContent = PW_ERROR; return; }
    const r = await fetch(`${AUTH}/user`, { method: "PUT", headers: { apikey: KEY, authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
                                           body: JSON.stringify({ password: p1.value }) });
    p1.value = p2.value = "";
    if (!r.ok) { err.textContent = "The link has expired or the password was refused. Ask the administrator for a new link."; return; }
    await fetch(`${AUTH}/logout`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${accessToken}` } }).catch(() => {});
    renderLogin("Password set. Sign in with your official e-mail and the new password.");
  } }, h("label", { class: "field" }, "New password (min. 8, with upper- and lower-case letters, a digit and a symbol)", p1),
     h("label", { class: "field" }, "Repeat", p2),
     h("button", { class: "primary", text: "Save password" }), err);
  authPanel("Set your PharmEvo Hub password", form);
}

// Click-to-confirm setup link (#bah_setup=<token hash>, from admin-setup-link / admin-create-user). Opening the
// page spends nothing - link previews and scanners only load this static page. The one-time token is sent to
// Supabase Auth (POST /verify, token_hash) only when the employee saves a new password. It lives only in this
// closure: removed from the address bar at once, never stored, logged or sent anywhere else.
// Same rule as Supabase Auth (Authentication > Email: minimum 8, "lowercase, uppercase letters, digits and symbols";
// symbols = the set Supabase accepts). Used by every page that sets a password; existing passwords are never re-checked.
const PW_SYMBOLS = /[!@#$%^&*()_+\-=\[\]{};':"\\|<>?,./`~]/;
const PW_RULE = (p) => p.length >= 8 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && PW_SYMBOLS.test(p);
const PW_ERROR = "At least 8 characters, with an upper-case letter, a lower-case letter, a digit and a symbol (e.g. ! @ # $ % & * ? -).";
function renderSafeSetup(tokenHash, opts = {}) {
  const reset = opts.reset === true;               // "Forgot password?" link (else invitation / setup link)
  let pending = tokenHash;                           // spent (cleared) on the first verification attempt
  let accessToken = null;                            // short-lived session from the verification, memory only
  const p1 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const p2 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const err = h("div", { class: "error" });
  const btn = h("button", { class: "primary", text: reset ? "Save new password" : "Save password" });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (p1.value !== p2.value) { err.textContent = "Passwords differ."; return; }
    if (!PW_RULE(p1.value)) { err.textContent = PW_ERROR; return; }
    btn.disabled = true;
    try {
      if (!accessToken) {
        if (!pending) throw Object.assign(new Error(), { final: true });
        const v = await fetch(`${AUTH}/verify`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" },
                                                  body: JSON.stringify({ type: "recovery", token_hash: pending }) });
        pending = null;                              // one attempt only; a new link is needed after a failure
        const j = await v.json().catch(() => ({}));
        if (!v.ok || !j.access_token) throw Object.assign(new Error(), { final: true });
        accessToken = j.access_token;
      }
      const r = await fetch(`${AUTH}/user`, { method: "PUT", headers: { apikey: KEY, authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
                                             body: JSON.stringify({ password: p1.value }) });
      if (!r.ok) {                                   // e.g. password refused by the server policy: retry, link already used
        const j = await r.json().catch(() => ({}));
        err.textContent = `The password was refused${j.msg || j.message ? ` (${j.msg || j.message})` : ""}. Choose another one and save again.`;
        return;
      }
      p1.value = p2.value = "";
      await fetch(`${AUTH}/logout`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${accessToken}` } }).catch(() => {});
      accessToken = null;
      renderLogin(reset ? "Password changed. Sign in with your new password (your SAP credentials are unchanged)."
                         : "Password set. Sign in with your official e-mail and the new password.");
    } catch (x) {
      p1.value = p2.value = "";
      if (x && x.final) { renderLogin(reset ? "This reset link is invalid, has expired or was already used. Use Forgot your password? again."
                                            : "This setup link is invalid, has expired or was already used. Ask the PharmEvo Hub administrator for a new one."); return; }
      err.textContent = "Could not reach PharmEvo Hub. Check the connection and press Save password again.";
    } finally { btn.disabled = false; }
  } }, h("p", { class: "hint", text: reset
          ? "Choose a new PharmEvo Hub password. The link works once and expires 1 hour after it was sent: it is used when you press Save new password. Your SAP credentials are not changed."
          : "Choose your PharmEvo Hub password. The link works once and expires 1 hour after it was created: it is used when you press Save password." }),
     h("label", { class: "field" }, "New password (min. 8, with upper- and lower-case letters, a digit and a symbol)", p1),
     h("label", { class: "field" }, "Confirm new password", p2), btn, err,
     reset ? null : h("p", { class: "hint", text: "Your SAP and FTTS user IDs and passwords, and your e-mail password, are entered later under My Credentials." }));
  authPanel(reset ? "Reset your PharmEvo Hub password" : "Set your PharmEvo Hub password", form);
}

async function start() {
  me = await api("/rpc/caller_context", { method: "POST", body: "{}" });
  const prof = (await api(`/profiles?select=full_name,email,role&id=eq.${me.user_id}`))[0];
  if (!prof || me.status !== "active") { signOutLocal(); renderLogin("Account not active for PharmEvo Hub."); return; }
  me.full_name = prof.full_name; me.email = prof.email;
  // Expense Review Cockpit menu entry (administrators and the cockpit task's assignees; false before migration 7200)
  me.er_access = await api("/rpc/er_access", { method: "POST", body: "{}" }).then((v) => v === true).catch(() => false);
  // Sales Management menu section (administrators and users with a Sales role; false before migration 7400)
  me.sm_access = await api("/rpc/sm_access", { method: "POST", body: "{}" }).then((v) => v === true).catch(() => false);
  // Export Performance dashboard (administrators and listed viewers; false before migration 9400)
  me.xp_access = await api("/rpc/xp_access", { method: "POST", body: "{}" }).then((v) => v === true).catch(() => false);
  // Inventory & Sales page (administrators, and users who may see such a report; false before migration 13300)
  me.is_access = await api("/rpc/stock_sales_reports", { method: "POST", body: "{}" }).then((v) => Array.isArray(v) && (me.is_admin || v.length > 0)).catch(() => false);
  // Monthly Inventory & Production ('full' or 'view'; null without access, false before migration 17500)
  me.ip_access = await api("/rpc/ip_access", { method: "POST", body: "{}" }).then((v) => v === "full" || v === "view").catch(() => false);
  // Email Subscriptions page (administrators and listed users; false before migration 14700)
  me.es_access = await api("/rpc/es_access", { method: "POST", body: "{}" }).then((v) => v === true).catch(() => false);
  const reg = await pendingRegistration();                    // invited accounts: name + usage policy first
  if (reg) { renderRegistration(reg); return; }
  tab = (pwa && pwa.resumeTab()) || (me.is_admin ? "admin_dashboard" : "dashboard");   // the user's dashboard; after an update the same page
  if (pwa && pwa.pushStart) pwa.pushStart(me.user_id);
  if (!(await openModule(takeModuleLink()))) render();
}

// ------------------------------------------------------------------ direct module links (#bah_open=<module>, access e-mails and push)
// task.<id>, sales or export_performance. A link only chooses the page: what the person may see is decided by BAH as always.
const MODULE_LINK = /^(task\.[0-9a-f-]{36}|sales|export_performance)$/;
function keepModuleLink(m) { try { if (MODULE_LINK.test(m)) sessionStorage.setItem("bah.open", m); } catch { /* private mode */ } }
function takeModuleLink() { try { const m = sessionStorage.getItem("bah.open"); sessionStorage.removeItem("bah.open"); return m; } catch { return null; } }
async function openModule(m) {
  if (!m || !MODULE_LINK.test(m)) return false;
  let key = { sales: "sm_export", export_performance: "export_performance" }[m], id = null;
  if (!key) {
    id = m.slice(5);
    const t = (await api(`/tasks?select=id,report_kind&id=eq.${id}`).catch(() => []))[0];
    key = t && (["expense_review", "inventory_production"].includes(t.report_kind) ? t.report_kind : me.is_admin ? "admin_tasks" : "tasks");
  }
  const allowed = key && buildNav().some((n) => Array.isArray(n) && n[0] === key);
  if (allowed) tab = key;
  await render();
  const row = allowed && id && document.querySelector(`[data-task="${id}"]`)?.closest("tr");
  if (row) { row.classList.add("linked"); row.scrollIntoView({ block: "center" }); }
  if (!allowed || (key === "tasks" && !row)) mainArea().prepend(h("div", { class: "notice warn", text: "You do not have access to the module in this link. Your access may have changed since the message was sent." }));
  return true;
}

// Navigation: same sections, labels and layout as the local BAH portal (static/js/admin.js / employee.js nav).
// [key, label, subtitle] - a string entry is a section heading.
const TABS = ["My work", ["dashboard", "My Dashboard", "Your report figures and report e-mails at a glance."],
  ["tasks", "My Tasks", "Your report tasks and their schedules."],
  ["runs", "Execution History", "Every run of your tasks, scheduled and manual, with its status and report file."], ["reports", "Reports", "Validated workbooks available to download."],
  ["notifications", "E-mail Notifications", "Report e-mails sent by the cloud PharmEvo Hub for your tasks."],
  "Account", ["sap_credentials", "My Credentials", "Save and test the SAP, PharmEvo portal and e-mail passwords PharmEvo Hub uses for your reports and e-mails."],
  ["profile", "My Profile", "Your account details and PharmEvo Hub password."],
  ["runner", "BAH Runner", "Download, install and update the BAH Runner on your PC."]];

// ------------------------------------------------------------------ icons (Lucide-style line icons, static markup)
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  templates: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  tasks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  runner: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  reports: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  releases: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 8.7 5 8.7-5"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20a15 15 0 0 1 0-20"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z"/><path d="M7.5 7.5h.01"/>',
  price: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2Z"/><path d="M9 8h6"/><path d="M9 12h6"/>',
  cluster: '<circle cx="12" cy="5" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="19" cy="18" r="3"/><path d="m10.5 7.6-4 7.8"/><path d="m13.5 7.6 4 7.8"/>',
  exchange: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  bars: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  boxes: '<path d="M3 13h8v8H3z"/><path d="M13 13h8v8h-8z"/><path d="M8 3h8v8H8z"/>',
  ship: '<path d="M3 14h18l-2.5 6h-13Z"/><path d="M6 14V8h12v6"/><path d="M12 8V3"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  install: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  invite: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  server: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  sales: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  receivable: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
  wallet: '<path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v3"/><path d="M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  review: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="m9 14 2 2 4-4"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
};
const NAV_ICON = { sap_credentials: "key", profile: "user", admin_invitations: "invite", admin_credentials: "key", admin_vms: "server",
  admin_system: "clock", admin_audit: "shield", expense_review: "review", export_performance: "bars", inventory_sales: "boxes", inventory_production: "bars", sm_customers: "users", sm_vendors: "truck", sm_mapping: "globe", sm_materials: "pill", sm_categories: "tag", sm_product_mrp: "price", sm_clusters: "cluster", sm_rates: "exchange", sm_plan: "target", sm_export: "ship", sm_access: "shield", admin_access: "users", admin_dashboard: "dashboard", dashboard: "dashboard", admin_templates: "templates", admin_dynamic: "layers", admin_month_end: "calendar", admin_tasks: "tasks", tasks: "tasks",
  admin_people: "users", runner: "runner", admin_runs: "history", runs: "history", reports: "reports", notifications: "mail", email_subscriptions: "calendar",
  admin_releases: "releases", admin_runner_mgmt: "runner", admin_settings: "settings" };
// Trusted Types (CSP require-trusted-types-for 'script'): the ONLY markup this portal ever parses is one of the
// static icons above. The policy refuses everything else, so no other code - ours or injected - can write HTML.
const ICON_MARKUP = new Map(Object.entries(ICONS).map(([k, v]) =>
  [k, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="i" aria-hidden="true">${v}</svg>`]));
const ICON_ALLOWED = new Set(ICON_MARKUP.values());
const ICON_POLICY = window.trustedTypes && trustedTypes.createPolicy
  ? trustedTypes.createPolicy("bah-icons", { createHTML: (s) => { if (!ICON_ALLOWED.has(s)) throw new TypeError("markup refused"); return s; } })
  : { createHTML: (s) => { if (!ICON_ALLOWED.has(s)) throw new TypeError("markup refused"); return s; } };
function icon(name) {
  const markup = ICON_MARKUP.get(name) || ICON_MARKUP.get("dashboard");
  const doc = new DOMParser().parseFromString(ICON_POLICY.createHTML(markup), "image/svg+xml");
  return document.importNode(doc.documentElement, true);
}
const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join("") || "?";
const SECTION_LABEL = (s) => s.toLowerCase().replace(/(^|\s|&\s)\S/g, (c) => c.toUpperCase());
document.addEventListener("click", () => { document.querySelectorAll(".menu").forEach((m) => { m.hidden = true; }); });   // close the profile menu
let compactNav = (() => { try { return localStorage.getItem("bah.nav.compact") === "1"; } catch { return false; } })();

// Light / dark button (theme.js). Only the page colours change, so the open page and anything typed in it stay.
function themeButton() {
  const theme = window.BAH_THEME;
  if (!theme) return null;
  const btn = h("button", { type: "button", class: "icon-btn theme-toggle", onclick: () => theme.toggle() });
  const show = () => {
    const label = theme.isDark() ? "Switch to light theme" : "Switch to dark theme";
    btn.title = label; btn.setAttribute("aria-label", label); btn.replaceChildren(icon(theme.isDark() ? "sun" : "moon"));
  };
  themeShown = show; show();
  return btn;
}
let themeShown = null;                                              // redraws the button of the page on screen
window.addEventListener("bah-theme", () => { if (themeShown) themeShown(); });

// "Go to" (Ctrl+K): every page of this user's menu by name. Only what the menu already holds, so access is unchanged.
let navScroll = 0;                                                  // the menu keeps its place when a page opens
function openFinder() {
  if (document.querySelector("dialog.finder")) return;
  const back = document.activeElement;
  let section = "", on = 0, hits = [];
  const pages = buildNav().flatMap((n) => { if (typeof n === "string") { section = n; return []; } return [{ key: n[0], label: n[1], section: SECTION_LABEL(section), text: `${n[1]} ${section} ${n[2] || ""}`.toLowerCase() }]; });
  const input = h("input", { type: "search", placeholder: "Go to a page", "aria-label": "Go to a page", role: "combobox", "aria-expanded": "true", "aria-controls": "finder-list", "aria-autocomplete": "list", autocomplete: "off" });
  const list = h("ul", { id: "finder-list", role: "listbox", "aria-label": "Pages" });
  const box = h("dialog", { class: "finder", "aria-label": "Go to a page" }, input, list);
  const open = (p) => { box.close(); tab = p.key; render(); };
  const mark = () => { [...list.children].forEach((li, i) => { if (li.role === "option") li.setAttribute("aria-selected", String(i === on)); });
    if (hits.length) { input.setAttribute("aria-activedescendant", `finder-${on}`); list.children[on].scrollIntoView({ block: "nearest" }); } else input.removeAttribute("aria-activedescendant"); };
  const show = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    hits = pages.filter((p) => words.every((w) => p.text.includes(w)))
      .sort((a, b) => words.length ? words.every((w) => b.label.toLowerCase().includes(w)) - words.every((w) => a.label.toLowerCase().includes(w)) : 0);
    on = 0;
    list.replaceChildren(...(hits.length ? hits.map((p, i) => h("li", { id: `finder-${i}`, role: "option", onclick: () => open(p) }, icon(NAV_ICON[p.key] || "dashboard"), h("span", { text: p.label }), h("small", { text: p.section })))
      : [h("li", { class: "none", text: "No page has that name. Try another word." })]));
    mark();
  };
  input.addEventListener("input", show);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (hits.length) { on = (on + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length; mark(); } }
    else if (e.key === "Enter" && hits[on]) { e.preventDefault(); open(hits[on]); }
  });
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); box.close(); } });   // a search field would only clear itself
  box.addEventListener("close", () => { box.remove(); if (back && back.isConnected) back.focus(); });
  document.body.append(box); show(); box.showModal(); input.focus();
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k" && me && document.querySelector(".shell") && !document.querySelector(".overlay")) { e.preventDefault(); openFinder(); }
});

function layout(nav) {
  const signOut = async () => {
    if (pwa && pwa.pushForget) await pwa.pushForget();                     // no notifications on this device until the next sign-in
    try { await fetch(`${AUTH}/logout?scope=local`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${session.access_token}` } }); } catch { /* ignore */ }
    signOutLocal();
  };
  const go = (k) => { tab = k; render(); };
  // group the flat nav list ("SECTION", [key, label, sub], ...) into sidebar groups
  const groups = [];
  for (const n of nav) { if (typeof n === "string") groups.push({ title: n, items: [] }); else (groups[groups.length - 1] || groups[groups.push({ title: "", items: [] }) - 1]).items.push(n); }
  const section = (groups.find((g) => g.items.some((n) => n[0] === tab)) || { title: "" }).title;
  const current = nav.find((n) => typeof n !== "string" && n[0] === tab);
  const shell = h("div", { class: compactNav ? "shell compact" : "shell" });
  const collapse = h("button", { type: "button", class: "sb-collapse", title: "Collapse / expand the menu", onclick: () => {
    compactNav = !compactNav; shell.classList.toggle("compact", compactNav);
    try { localStorage.setItem("bah.nav.compact", compactNav ? "1" : "0"); } catch { /* private mode */ }
  } }, icon("panel"), h("span", { text: "Collapse menu" }));
  const sidebar = h("aside", { class: "sidebar" },
    h("div", { class: "sb-brand" }, h("div", { class: "sb-logo" }, h("img", { src: "pharmevo-logo.png", alt: "PharmEvo" })), h("div", { class: "sb-title" }, "PharmEvo Hub", h("small", { text: "Business Automation & Reporting" }))),
    h("nav", { class: "sb-nav", "aria-label": "Main" }, groups.map((g) => h("div", { class: "sb-group" }, g.title ? h("div", { class: "sb-section", text: g.title }) : null,
      g.items.map((n) => h("a", { class: n[0] === tab ? "sb-link active" : "sb-link", href: "#", title: n[1], "aria-current": n[0] === tab ? "page" : null,
        onclick: (e) => { e.preventDefault(); go(n[0]); } }, icon(NAV_ICON[n[0]] || "dashboard"), h("span", { text: n[1] })))))),
    h("div", { class: "sb-foot" },
      h("div", { class: "sb-user", title: `${me.full_name} · ${ROLE_LABEL()}` }, h("div", { class: "avatar sm", text: initials(me.full_name) }),
        h("div", {}, h("strong", { text: me.full_name }), h("small", { text: ROLE_LABEL() }))),
      collapse));
  // header: breadcrumb, environment, notifications, profile menu
  const menu = h("div", { class: "menu", hidden: true },
    h("div", { class: "menu-head" }, h("strong", { text: me.full_name }), h("small", { text: ROLE_LABEL() })),
    h("button", { type: "button", class: "menu-item", onclick: () => go("profile") }, icon("user"), "My Profile"),
    h("button", { type: "button", class: "menu-item", onclick: () => go("sap_credentials") }, icon("key"), "My Credentials"),
    h("button", { type: "button", class: "menu-item", onclick: () => {     // administrators: the Runner package tab
      if (me.is_admin && typeof runnerTab !== "undefined") { runnerTab = "package"; go("admin_runner_mgmt"); } else go("runner"); } },
      icon("runner"), "BAH Runner"),
    pwa ? h("button", { type: "button", class: "menu-item pwa-install", hidden: !pwa.canInstall(), onclick: () => pwa.install() }, icon("install"), "Install PharmEvo Hub") : null,
    h("button", { type: "button", class: "menu-item danger", onclick: signOut }, icon("logout"), "Sign out"));
  const profileBtn = h("button", { type: "button", class: "profile-btn", "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; } },
    h("div", { class: "avatar sm", text: initials(me.full_name) }), h("div", { class: "who" }, h("strong", { text: me.full_name }), h("small", { text: ROLE_LABEL() })), icon("chevron"));
  const bell = h("button", { type: "button", class: "icon-btn", title: "E-mail notifications", onclick: () => go("notifications") }, icon("bell"));
  const navToggle = h("button", { type: "button", class: "icon-btn nav-toggle", title: "Menu", "aria-label": "Menu", "aria-expanded": "false",
    onclick: () => navToggle.setAttribute("aria-expanded", String(shell.classList.toggle("nav-open"))) }, icon("menu"));
  const closeNav = () => { shell.classList.remove("nav-open"); navToggle.setAttribute("aria-expanded", "false"); };
  shell.addEventListener("keydown", (e) => { if (e.key === "Escape") closeNav(); });
  const finder = h("button", { type: "button", class: "find-btn", title: "Go to a page (Ctrl+K)", "aria-label": "Go to a page", "aria-keyshortcuts": "Control+K", onclick: openFinder },
    icon("search"), h("span", { text: "Go to a page" }), h("kbd", { text: "Ctrl K" }));
  const header = h("header", { class: "topbar" }, navToggle,
    h("div", { class: "crumbs" }, section ? h("span", { text: SECTION_LABEL(section) }) : null, section ? h("span", { class: "sep", text: "/" }) : null,
      h("strong", { text: current ? current[1] : "" })),
    h("div", { class: "spacer" }), finder,
    h("span", { class: "env-pill", title: "Cloud PharmEvo Hub portal" }, icon("cloud"), h("span", { text: "Cloud" })),
    pwa ? h("button", { type: "button", class: "icon-btn app-refresh", title: "Refresh this page", "aria-label": "Refresh this page", onclick: () => pwa.refresh() }, icon("refresh")) : null,
    themeButton(), bell, h("div", { class: "profile" }, profileBtn, menu));
  // failed e-mails in the last 7 days (the database limits employees to their own)
  api(`/notifications?select=id&status=eq.failed&created_at=gte.${new Date(Date.now() - 7 * 86400000).toISOString()}&limit=99`)
    .then((rows) => { if (rows && rows.length) { bell.append(h("span", { class: "dot", text: String(rows.length) })); bell.title = `${rows.length} failed e-mail(s) in the last 7 days`; } })
    .catch(() => {});
  shell.append(sidebar, h("div", { class: "nav-scrim", onclick: closeNav }), h("div", { class: "main-col" }, header, h("main", { id: "main" })));
  return shell;
}

// The menu: the role's base list with Master data and Business operations inserted after its first section, each
// item only for users with access (sm_access / er_access / administrators). Access itself is decided by the database.
function buildNav() {
  const has = (v) => typeof v !== "undefined";
  const all = me.is_admin && has(ADMIN_TABS) ? ADMIN_TABS : TABS;
  const base = me.es_access && has(ES_NAV) ? all.flatMap((n) => (n[0] === "notifications" ? [ES_NAV, n] : [n])) : all;
  const master = me.sm_access && has(SM_MASTER_NAV) ? SM_MASTER_NAV : [];
  const ops = [...(me.sm_access && has(SM_OPS_NAV) ? SM_OPS_NAV : []), ...(me.xp_access && has(XP_NAV) ? XP_NAV : []), ...(me.is_access && has(IS_NAV) ? IS_NAV : []), ...(me.ip_access && has(IP_NAV) ? IP_NAV : []), ...(me.er_access && has(ER_OPS_NAV) ? ER_OPS_NAV : []),
               ...(me.is_admin && has(ADMIN_OPS_NAV) ? ADMIN_OPS_NAV : [])];
  const extra = [...(master.length ? ["Master data", ...master] : []), ...(ops.length ? ["Business operations", ...ops] : [])];
  const at = base.findIndex((n, i) => i > 0 && typeof n === "string");
  return at < 0 ? [...base, ...extra] : [...base.slice(0, at), ...extra, ...base.slice(at)];
}

// A view returns either a list of nodes, or { actions: [buttons for the page header], content: [nodes] }.
async function render() {
  const nav = buildNav();
  const items = nav.filter((n) => typeof n !== "string");
  if (!items.some(([k]) => k === tab)) tab = items[0][0];
  const [, title, sub] = items.find(([k]) => k === tab);
  const before = document.querySelector(".sb-nav");
  if (before) navScroll = before.scrollTop;
  app.replaceChildren(layout(nav));
  const menuNow = document.querySelector(".sb-nav"), here = menuNow.querySelector(".active");
  menuNow.scrollTop = navScroll;
  if (here) { const a = here.getBoundingClientRect(), b = menuNow.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) menuNow.scrollTop += a.top - b.top - b.height / 2; }
  const body = h("div", {}, pageHead(title, sub), h("div", { class: "empty", text: "Loading…" }));
  mainArea().append(body);
  if (pwa) pwa.pageShown(tab, body);
  checkSession();
  const view = VIEWS[tab] || (me.is_admin && ADMIN_VIEWS[tab]) || (me.er_access && ER_VIEWS[tab]) || (me.sm_access && SM_VIEWS[tab]) || (me.xp_access && XP_VIEWS[tab]) || (me.is_access && IS_VIEWS[tab]) || (me.ip_access && IP_VIEWS[tab]) || (me.is_admin && SM_ADMIN_VIEWS[tab]) || (me.es_access && ES_VIEWS[tab]);
  try {
    const out = await view();
    const paged = !Array.isArray(out);
    body.replaceChildren(pageHead(title, sub, ...(paged ? out.actions || [] : [])), ...(paged ? out.content : out).filter(Boolean));
    if (tab !== "sap_credentials" && tab !== "email_subscriptions") mailSignInNotice(body);       // both say it themselves
  } catch (x) { body.replaceChildren(pageHead(title, sub), h("div", { class: "notice warn", text: x.message })); }
}

function table(cols, rows, empty) {
  if (!rows.length) return [h("div", { class: "tablewrap" }, h("div", { class: "empty", text: empty }))];
  return [h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(([l]) => h("th", { text: l })))),
            h("tbody", {}, rows.map((r) => h("tr", {}, cols.map(([, f]) => h("td", {}, f(r) ?? "—")))))))];
}
// A table with a search bar above it. Searches what the titled columns show plus extra(row); every word typed must match.
// The text is kept in SEARCH_TEXT[key], so the filter survives a redraw of the page.
const SEARCH_TEXT = {};
function searchTable(key, placeholder, cols, rows, empty, noMatch, extra = () => "") {
  const cellText = (v) => (v instanceof Node ? v.textContent : v ?? "");
  const items = rows.map((r) => ({ r, text: [...cols.filter(([l]) => l).map(([, f]) => cellText(f(r))), extra(r)].join(" ").toLowerCase() }));
  const search = h("input", { type: "search", value: SEARCH_TEXT[key] || "", placeholder, "aria-label": placeholder });
  const out = h("div", {});
  const show = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    out.replaceChildren(...table(cols, items.filter((x) => words.every((w) => x.text.includes(w))).map((x) => x.r), rows.length ? noMatch : empty));
  };
  search.addEventListener("input", () => { SEARCH_TEXT[key] = search.value; show(); });
  show();
  return [h("div", { class: "er-toolbar" }, search), out];
}
// Same wording as the local BAH (catalog.schedule_summary).
const WEEKDAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const schedText = (s) => {
  if (!s || s.status === "inactive") return "No schedule (manual only)";
  const when = { daily: "Daily", weekdays: "Monday to Friday", weekly: `Weekly on ${WEEKDAYS[s.weekday || 0]}`, fortnightly: `Every 14 days from ${s.anchor_date}`,
                 monthly: s.last_day_of_month ? "Monthly on the last day" : `Monthly on day ${s.month_day}` }[s.frequency] || s.frequency;
  return `${when} at ${s.run_time.slice(0, 5)} Asia/Karachi${s.status === "paused" ? " (paused)" : ""}`;
};
// Report label everywhere (lists, history, reports, notifications): the task's Description, else its name.
const repName = (t) => (t && (t.description || t.name)) || "—";
// Reporting period for a date rule, resolved like the runner (bah_runner/dates.py resolve, Asia/Karachi date):
// the dates shown here are the dates the runner enters in SAP for a run today.
function periodRange(rule, customFrom, customTo, now = new Date()) {
  const k = new Date(now.getTime() + 5 * 3600000);                       // Karachi wall clock (UTC+5, no DST)
  const D = (y, m, d) => new Date(Date.UTC(y, m, d));
  const today = D(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  const add = (d, n) => new Date(d.getTime() + n * 86400000);
  const monday = add(today, -((today.getUTCDay() + 6) % 7));
  const y = today.getUTCFullYear(), m = today.getUTCMonth();
  switch (rule) {
    case "today": return [today, today];
    case "previous_day": return [add(today, -1), add(today, -1)];
    case "current_month": return [D(y, m, 1), today];
    case "previous_month": return [D(y, m - 1, 1), D(y, m, 0)];
    case "current_week": return [monday, today];
    case "previous_week": return [add(monday, -7), add(monday, -1)];
    case "rolling_7_days": return [add(today, -6), today];
    case "rolling_30_days": return [add(today, -29), today];
    case "rolling_90_days": return [add(today, -89), today];
    case "custom": return customFrom && customTo ? [new Date(customFrom + "T00:00:00Z"), new Date(customTo + "T00:00:00Z")] : null;
    default: return null;
  }
}
function periodText(rule, customFrom, customTo, now) {
  const r = periodRange(rule, customFrom, customTo, now);
  const f = (d) => `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
  return r ? `${f(r[0])} to ${f(r[1])}` : rule === "custom" ? "choose From and To" : rule === "none" ? "Not applicable" : "—";
}
// A report with no date parameters: the explicit "Not applicable" rule, or neither a date rule nor any date field configured.
const noDates = (c) => !!c && (c.date_rule === "none" || (!c.date_rule && !(c.date_fields || []).length));
// Same type badges as the local BAH. Live SAP tasks are executed by the LOCAL BAH on their schedule; the cloud never runs them.
const TARGETS = { synthetic: ["Synthetic", "info"], fixture: ["Fixture", "warn"], live_sap: ["LIVE SAP", "info"], web: ["Web", "info"] };
const targetBadge = (t) => h("span", { class: `badge ${(TARGETS[t] || ["", ""])[1]}`, text: (TARGETS[t] || [t])[0] });

// Next scheduled run (same rules as the database scheduler, Asia/Karachi = UTC+5, no DST). Live SAP is never scheduled.
// a task's schedule: PostgREST returns ONE object (schedules.task_id is unique), older callers pass an array
const firstSched = (t) => (Array.isArray(t.schedules) ? t.schedules[0] : t.schedules) || null;
function nextRun(t) {
  const s = firstSched(t);
  if (!s || s.status !== "active" || t.status !== "active" || t.execution_mode === "manual_only") return "Not scheduled";
  const [hh, mm] = s.run_time.split(":").map(Number);
  const now = Date.now(), dayMs = 86400000;
  const k0 = new Date(now + 5 * 3600000);                       // Karachi wall clock
  let d = Date.UTC(k0.getUTCFullYear(), k0.getUTCMonth(), k0.getUTCDate());
  for (let i = 0; i < 400; i++, d += dayMs) {
    const day = new Date(d), dow = ((day.getUTCDay() + 6) % 7) + 1;
    const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    const ok = s.frequency === "daily" || (s.frequency === "weekdays" && dow <= 5) || (s.frequency === "weekly" && dow === s.weekday)
      || (s.frequency === "fortnightly" && s.anchor_date && d >= Date.parse(s.anchor_date) && Math.round((d - Date.parse(s.anchor_date)) / dayMs) % 14 === 0)
      || (s.frequency === "monthly" && (s.last_day_of_month ? day.getUTCDate() === last : day.getUTCDate() === Math.min(s.month_day, last)));
    const at = d + (hh * 60 + mm) * 60000 - 5 * 3600000;        // Karachi time -> UTC
    if (ok && at > now) return fmt(new Date(at).toISOString());           // live SAP runs on the shared BAH runner
  }
  return "—";
}

// Download buttons for the report files of one run (the database returns only runs the person may see).
const reportButtons = (o) => (o.report_files || []).filter((f) => f.status === "available").map((f, _, all) =>
  h("button", { class: "secondary", title: f.file_name, text: all.length > 1 ? f.file_name.replace(/__.*$|\.xlsx$/g, "").replaceAll("_", " ") : "Download", onclick: (e) => download(f.id, e.target) }));
// How a run was started. The nightly dashboard refresh is stored as a manual run, so it is named separately.
const RUN_TYPE = { scheduled: "Scheduled", manual: "Manual", relay: "Local PharmEvo Hub" };
const runType = (o) => (o.dashboard_run ? "Dashboard refresh" : RUN_TYPE[o.kind] || o.kind);

// Web monitor (migration 13100): summary + log per run, the items already e-mailed and the old hub's runs (read-only).
async function webHistory(id) {
  const [runs, items, old] = await Promise.all([
    api(`/web_runs?select=occurrence_id,preview,summary,items,mails,log,created_at&task_id=eq.${id}&order=created_at.desc&limit=200`),
    api(`/web_history?select=external_id,title,published_at,source_url,notified_at&task_id=eq.${id}&order=notified_at.desc&limit=200`),
    api(`/web_legacy_runs?select=legacy_id,status,triggered_by,started_at,duration_ms,error,recipients,log&task_id=eq.${id}&order=started_at.desc&limit=200`)]);
  const logBox = (text) => (text ? h("details", {}, h("summary", { text: "Log" }), h("pre", { class: "run-log", text })) : null);
  const link = (i) => (/^https?:\/\//i.test(i.source_url || "")
    ? h("a", { href: i.source_url, target: "_blank", rel: "noopener noreferrer", text: i.title || i.external_id }) : i.title || i.external_id);
  return {
    result: (o) => { const r = runs.filter((x) => x.occurrence_id === o.id);
      return r.length ? h("div", {}, ...r.map((x) => h("div", {}, `${x.preview ? "Test · " : ""}${x.items} new item(s) · ${x.mails} e-mail(s)`,
        x.summary ? h("div", { class: "muted", text: x.summary }) : null, logBox(x.log)))) : "—"; },
    cards: [
      h("div", { class: "card" }, h("h2", { text: "Items already e-mailed" }), h("p", { class: "hint", text: "Latest 200. These are never sent again." }),
        ...table([["Sent", (i) => fmt(i.notified_at)], ["Item", link], ["Published", (i) => i.published_at || "—"]], items, "Nothing sent yet.")),
      old.length ? h("div", { class: "card" }, h("h2", { text: "Runs in the old Automation Hub" }), h("p", { class: "hint", text: "Latest 200, read-only." }),
        ...table([["Started", (r) => fmt(r.started_at)], ["Trigger", (r) => r.triggered_by || "—"], ["Status", (r) => badge(r.status)],
          ["Seconds", (r) => (r.duration_ms == null ? "—" : String(Math.round(r.duration_ms / 1000)))],
          ["E-mailed to", (r) => String((r.recipients || []).length)], ["Details", (r) => h("div", {}, r.error || "", logBox(r.log)) ]], old, "")) : null].filter(Boolean),
  };
}

// "How this report works" (migration 16000): source, logic, conditions and exclusions of one task, for everyone who may see
// the task; administrators edit it here. The task's own exclusion rules are read live. Never blocks the page: null on error.
const NOTE_PARTS = [["source", "Source"], ["logic", "Logic"], ["conditions", "Conditions"], ["exclusions", "Exclusions"]];
async function reportNoteCard(taskId) {
  const n = await api("/rpc/report_note", { method: "POST", body: JSON.stringify({ p_task: taskId }) }).catch(() => null);
  if (!n || (!n.source && !n.can_edit)) return null;
  const card = h("section", { class: "card report-note" });
  const rules = (n.rules || []).map((r) => h("div", { class: "muted", text: `Exclusion list now: ${r.field} - ${r.count > 10
    ? `${Number(r.count).toLocaleString("en-US")} values` : (r.first || []).join(", ")}` }));
  const show = () => card.replaceChildren(h("h2", { text: "How this report works" }),
    n.source ? h("dl", { class: "dl" }, NOTE_PARTS.filter(([k]) => n[k] || (k === "exclusions" && rules.length)).flatMap(([k, label]) => [h("dt", { text: label }),
      h("dd", {}, String(n[k] || "").split("\n").filter(Boolean).map((line) => h("div", { text: line })), k === "exclusions" ? rules : null)]))
      : h("p", { class: "hint", text: "No note has been written for this report yet." }),
    n.can_edit ? h("div", { class: "actions" }, h("button", { class: "small secondary", text: n.source ? "Edit note" : "Write note", onclick: edit })) : "");
  const edit = () => {
    const box = Object.fromEntries(NOTE_PARTS.map(([k]) => { const b = h("textarea", { rows: "4", maxlength: "1500", required: k === "source" || k === "logic" });
      b.value = n[k] || ""; return [k, b]; }));
    const err = h("div", { class: "err" }), save = h("button", { class: "primary", text: "Save note" });
    card.replaceChildren(h("h2", { text: "How this report works" }), h("form", { onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ""; save.disabled = true;
      const v = Object.fromEntries(NOTE_PARTS.map(([k]) => [k, box[k].value.trim()]));
      try {
        await api("/rpc/save_report_note", { method: "POST", body: JSON.stringify({ p_task: taskId, p_source: v.source, p_logic: v.logic, p_conditions: v.conditions, p_exclusions: v.exclusions }) });
        Object.assign(n, v); show();
      } catch (x) { err.textContent = x.message; save.disabled = false; }
    } }, h("p", { class: "hint", text: "Information only: changing the note does not change how the report runs." }),
      h("div", { class: "grid-1" }, NOTE_PARTS.map(([k, label]) => field(label, box[k]))), err,
      h("div", { class: "actions" }, save, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: show }))));
  };
  show();
  return card;
}

async function taskDetail(t) {
  const runs = await api(`/occurrences?select=id,kind,status,due_at,attempts,max_attempts,completed_at,failure_detail,executions(attempt_no,status,started_at,finished_at,row_count,column_count,validation_status,error_class,error_detail,engine),report_files(id,file_name,status)&task_id=eq.${t.id}&order=due_at.desc&limit=50`);
  const [web, note] = await Promise.all([t.report_kind === "web_monitor" ? webHistory(t.id) : null, reportNoteCard(t.id)]);
  const back = h("button", { class: "secondary", text: "Back", onclick: () => render() });
  const body = h("div", {}, pageHead(t.name, t.description || "", back),
    h("div", { class: "card" }, h("dl", { class: "dl" },
      h("dt", { text: "Status" }), h("dd", {}, badge(t.status)), h("dt", { text: "Type" }), h("dd", {}, targetBadge(t.execution_target)),
      h("dt", { text: "Execution mode" }), h("dd", { text: t.execution_mode.replaceAll("_", " ") }),
      h("dt", { text: "Schedule" }), h("dd", { text: schedText(firstSched(t)) }),
      h("dt", { text: "Next run" }), h("dd", { text: nextRun(t) }))), note || "",
    h("div", { class: "card" }, h("h2", { text: "Execution history" }),
    ...table([["Due", (o) => fmt(o.due_at)], ["Type", (o) => o.kind], ["Status", (o) => h("div", {}, badge(o.status), o.failure_detail ? h("div", { class: "muted", text: o.failure_detail }) : null)],
              ["Attempts", (o) => (o.executions || []).sort((a, b) => a.attempt_no - b.attempt_no).map((e) =>
                 h("div", {}, `#${e.attempt_no} `, badge(e.status), ` ${fmt(e.started_at)} → ${fmt(e.finished_at)}`,
                   e.row_count != null ? (e.status === "succeeded" && e.row_count === 0 ? " · no records found" : ` · ${e.row_count} rows × ${e.column_count} cols`) : "",
                   e.error_class ? h("div", { class: "muted", text: `${e.error_class}${e.error_detail ? " - " + e.error_detail : ""}` }) : null))],
              web ? ["Result", (o) => web.result(o)] : ["Report", reportButtons]],
             runs, "No runs yet.")),
    ...(web ? web.cards : []));
  mainArea().replaceChildren(body);
}

// Employee dashboard (same card/KPI layout as the admin dashboard; RLS limits every query to the user's own rows).
async function employeeDashboard() {
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const [occ, mails] = await Promise.all([
    api(`/occurrences?select=task_id,status,due_at,failure_detail,tasks(name,description),executions(attempt_no,error_class,error_detail)&status=eq.failed&due_at=gte.${since}&order=due_at.desc&limit=50`)
      .then((r) => r.filter((o) => visibleTask(o.task_id))),
    api(`/notifications?select=status&created_at=gte.${since}`)]);
  const n = (rows, f) => rows.filter(f).length;
  const kpi = (label, value, cls = "") => h("div", { class: `kpi ${cls}` }, h("div", { class: "label", text: label }), h("div", { class: "value", text: String(value) }));
  const group = (title, ...k) => h("div", { class: "card" }, h("h2", { text: title }), h("div", { class: "kpis" }, ...k));
  const failures = occ.slice(0, 5);
  const lastError = (o) => { const e = (o.executions || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
    return e && e.error_class ? `${e.error_class}${e.error_detail ? " - " + e.error_detail : ""}` : o.failure_detail || "—"; };
  return [
    h("div", { class: "card welcome" }, h("h2", { text: `Welcome, ${me.full_name}` }), h("div", { class: "muted", text: me.email || "" })),
    // dashboard KPIs of the reports this user is assigned to or has View-Only access to (the database decides; none -> nothing shown)
    reportSummaries(),
    failures.length ? h("div", { class: "card" }, h("h2", { text: "Recent failures" }),
      ...table([["Task", (o) => repName(o.tasks)], ["Due", (o) => fmt(o.due_at)], ["Reason", (o) => lastError(o)]], failures, "")) : null,
    group("Report e-mails - last 7 days", kpi("Sent", n(mails, (m) => m.status === "sent"), "ok"),
        kpi("Queued", n(mails, (m) => ["queued", "sending"].includes(m.status)), "warn"), kpi("Failed", n(mails, (m) => m.status === "failed"), "bad"))];
}

// ------------------------------------------------------------------ My Tasks: the assigned employee's task editor
// Task name, e-mail settings and schedule only, saved by bah.employee_save_task (the database checks that the caller is
// an active assignee and accepts nothing else). The report, run target, run mode, status, the administrator's
// "run on schedule" switch and the assigned employees are shown read-only: only an administrator can change them.
const MY_FREQS = { standard: [["daily", "Daily"], ["weekdays", "Monday to Friday"], ["weekly", "Weekly"], ["fortnightly", "Every 14 days"], ["monthly", "Monthly"]],
                   dynamic: [["daily", "Daily"], ["weekdays", "Monday to Friday"], ["weekly", "Weekly"], ["monthly", "Monthly"]], month_end_pack: [["daily", "Daily"], ["weekdays", "Monday to Friday"], ["monthly", "Monthly"]] };
const MY_KIND = { standard: "Static report", dynamic: "Dynamic report", month_end_pack: "Monthly reporting", web_monitor: "Web monitor" };   // display only
// Second report of a task (e.g. "Employees with Multiple Assets"): the Asset Codes left out BEFORE assets are counted.
// Read and saved by bah.task_exclusions / bah.save_task_exclusions (administrators and the task's assignees).
// Returns {el, save(taskId)}; el is empty for every task without an exclusion list.
async function exclusionsSection(id) {
  const x = id ? await api("/rpc/task_exclusions", { method: "POST", body: JSON.stringify({ p_task: id }) }) : null;
  if (!x) return { el: null, save: async () => {} };
  const box = h("textarea", { rows: "6", spellcheck: "false", placeholder: "One Asset Code per line, or paste a column from Excel" });
  box.value = (x.codes || []).join("\n");
  const codes = () => [...new Set(box.value.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const count = h("p", { class: "hint", "aria-live": "polite" });
  const show = () => { const n = codes().length; count.textContent = n ? `${n} Asset Code${n === 1 ? "" : "s"} excluded.` : "No Asset Code is excluded."; };
  box.addEventListener("input", show); show();
  const before = codes().join();
  return {
    el: h("section", { class: "card form-card" }, h("h2", { text: `${x.report}: Asset Code exclusions` }),
      h("p", { class: "hint", text: "These assets are left out before each employee's assets are counted. The resigned employees' report is not affected. Applies to future runs." }),
      h("div", { class: "grid-1" }, field("Excluded Asset Codes", box)), count),
    save: async (tid, always) => { if (always || codes().join() !== before)
      await api("/rpc/save_task_exclusions", { method: "POST", body: JSON.stringify({ p_task: tid, p_codes: codes() }) }); },
  };
}

// Task exclusion rules (runner 1.11.0): per task, up to 10 rules "leave out every SAP line whose <field> is one of these
// values". Applied by the runner to the extracted SAP data before the report's own rules, so the Excel, the e-mail and the
// dashboard never contain them. Dynamic SAP reports only. Read and saved by bah.task_exclusion_rules_for_edit /
// bah.save_task_exclusion_rules (administrators and the task's assignees). Returns {el, save(taskId)}.
async function exclusionRulesSection(id) {
  const x = id ? await api("/rpc/task_exclusion_rules_for_edit", { method: "POST", body: JSON.stringify({ p_task: id }) }) : null;
  if (!x || !x.supported) return { el: null, save: async () => {} };
  const listId = `excl-fields-${id}`;
  const fields = h("datalist", { id: listId }, (x.fields || []).map((f) => h("option", { value: f })));
  const sources = x.sources || [];
  const rows = h("div", { class: "grid-1" });
  const split = (text) => [...new Set(text.split(/[\n\t,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const state = [];
  const addRule = (r = {}) => {
    const fld = inp(r.field || "", { list: listId, maxlength: "80", placeholder: "e.g. Material No.", autocomplete: "off" });
    const src = sources.length > 1 ? sel(r.source || "", [["", `Main report (${sources[0].tcode})`],
      ...sources.slice(1).map((s) => [s.key, s.tcode])]) : null;
    const box = h("textarea", { rows: "4", spellcheck: "false", placeholder: "One value per line, or paste a column from Excel" });
    box.value = (r.values || []).join("\n");
    const note = h("p", { class: "hint", "aria-live": "polite" });
    const show = () => {
      const n = split(box.value).length, f = fld.value.trim();
      const known = !f || (x.fields || []).some((k) => k.toLowerCase() === f.toLowerCase());
      note.textContent = `${n} value${n === 1 ? "" : "s"} excluded.` + (known ? "" :
        ` "${f}" is not one of the report's defined columns: it must exist in the SAP export, otherwise the run stops.`);
    };
    const item = { fld, src, box };
    const remove = h("button", { type: "button", class: "small secondary", text: "Remove rule",
      onclick: () => { state.splice(state.indexOf(item), 1); wrap.remove(); } });
    const wrap = h("div", { class: "card" }, h("div", { class: src ? "grid-2" : "grid-1" },
      field("Field (SAP column)", fld), src ? field("SAP report", src) : null), field("Values to leave out", box), note, remove);
    fld.addEventListener("input", show); box.addEventListener("input", show); show();
    state.push(item); rows.append(wrap);
  };
  (x.rules || []).forEach(addRule);
  const collect = () => state.map((s) => ({ field: s.fld.value.trim(), ...(s.src && s.src.value ? { source: s.src.value } : {}),
    values: split(s.box.value) })).filter((r) => r.field && r.values.length);
  const before = JSON.stringify(collect());
  return {
    el: h("section", { class: "card form-card" }, h("h2", { text: "Exclusions" }),
      h("p", { class: "hint", text: "SAP lines whose field holds one of these values are left out before the report is built: they never appear in the Excel, the e-mail or the dashboard. Codes are matched ignoring case and leading zeros. Applies to future runs." }),
      fields, rows,
      h("button", { type: "button", class: "small", text: "Add exclusion rule", onclick: () => { if (state.length < 10) addRule(); } })),
    save: async (tid) => { const now = collect(); if (JSON.stringify(now) !== before)
      await api("/rpc/save_task_exclusion_rules", { method: "POST", body: JSON.stringify({ p_task: tid, p_rules: now }) }); },
  };
}

// Report rules (migration 16100): a report that counts per person - its people and their SAP users, who is shown, the document
// types counted for one person only and the vendor left out. Read and saved by bah.report_rules_for_edit / bah.save_report_rules
// (administrators and the task's assignees). Returns {el, save(taskId, always)}; el is empty for every other report.
async function reportRulesSection(id) {
  const x = id ? await api("/rpc/report_rules_for_edit", { method: "POST", body: JSON.stringify({ p_task: id }) }) : null;
  if (!x || !Array.isArray(x.people)) return { el: null, save: async () => {} };
  const split = (text) => [...new Set(text.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const state = [], list = h("div", { class: "grid-1" }), person = h("select", {});
  const fillPerson = (keep) => {
    const names = state.filter((s) => s.shown.checked && s.name.value.trim()).map((s) => s.name.value.trim());
    person.replaceChildren(h("option", { value: "", text: "— choose a person —" }), ...names.map((n) => h("option", { value: n, text: n })));
    person.value = names.includes(keep) ? keep : "";
  };
  const addPerson = (p = { shown: true }) => {
    const item = { name: inp(p.name || "", { maxlength: "40", placeholder: "e.g. Hamza", autocomplete: "off" }), shown: chk(p.shown),
      users: h("textarea", { rows: "3", spellcheck: "false", placeholder: "One SAP user per line" }) };
    item.users.value = (p.users || []).join("\n");
    const wrap = h("div", { class: "card" }, h("div", { class: "grid-2" }, field("Name", item.name), field("SAP users", item.users)),
      h("div", { class: "actions" }, h("label", { class: "toggle" }, item.shown, " Show this column"),
        h("button", { type: "button", class: "small secondary", text: "Remove person", onclick: () => { state.splice(state.indexOf(item), 1); wrap.remove(); fillPerson(person.value); } })));
    let was = item.name.value.trim();
    item.name.addEventListener("input", () => { const now = item.name.value.trim(), mine = was && person.value === was; was = now; fillPerson(mine ? now : person.value); });
    item.shown.addEventListener("change", () => fillPerson(person.value));
    state.push(item); list.append(wrap);
  };
  x.people.forEach(addPerson);
  fillPerson(x.only_person || "");
  const types = inp((x.only_types || []).join(", "), { maxlength: "120", placeholder: "e.g. RE", autocomplete: "off" });
  const vendor = x.vendor_editable ? inp(x.vendor || "", { maxlength: "10", inputmode: "numeric", placeholder: "e.g. 1000000021", autocomplete: "off" }) : null;
  const collect = () => ({ people: state.map((s) => ({ name: s.name.value.trim(), users: split(s.users.value), shown: s.shown.checked }))
      .filter((p) => p.name || p.users.length), only_types: split(types.value), only_person: person.value, vendor: vendor ? vendor.value.trim() : "" });
  const before = JSON.stringify(collect());
  return {
    el: h("section", { class: "card form-card" }, h("h2", { text: "Report rules" }),
      h("p", { class: "hint", text: `Each person is one column in the Excel and the e-mail. Untick "Show this column" to leave a person out; if their SAP users have documents again, these appear under "${x.other}", so nothing is lost. Applies to future runs.` }),
      list, h("button", { type: "button", class: "small", text: "Add person", onclick: () => { if (state.length < 20) addPerson(); } }),
      h("div", { class: "grid-2" }, field("Document types counted for one person only", types, "These types are left out for everybody else. Leave empty for no such rule."),
        field("Counted for", person)),
      vendor ? h("div", { class: "grid-1" }, field("Vendor to leave out", vendor, "Documents of this vendor are left out (SAP table BSEG). Leave empty to count them.")) : null),
    save: async (tid, always) => { const now = collect(); if (always || JSON.stringify(now) !== before)
      await api("/rpc/save_report_rules", { method: "POST", body: JSON.stringify({ p_task: tid, p_rules: now }) }); },
  };
}

async function editMyTask(id) {
  const t = await api("/rpc/my_task_for_edit", { method: "POST", body: JSON.stringify({ p_task: id }) });
  const em = t.email || {}, sc = t.schedule && t.schedule.status !== "inactive" ? t.schedule : null;
  const excl = await exclusionsSection(t.report_kind === "dynamic" ? id : null);
  const rules = await exclusionRulesSection(t.report_kind === "dynamic" ? id : null);
  const people = await reportRulesSection(t.report_kind === "dynamic" ? id : null);
  const kind = MY_FREQS[t.report_kind] ? t.report_kind : "standard", pack = kind === "month_end_pack", web = t.report_kind === "web_monitor";
  const ro = (value) => inp(value, { disabled: true, readonly: true });
  const f = {
    name: inp(t.name, { maxlength: "120", required: true }),
    freq: sel(sc ? sc.frequency : "", [["", "No schedule (manual only)"], ...MY_FREQS[kind],
      // a saved frequency this list does not know stays selected: saving must never drop the schedule silently
      ...(sc && !MY_FREQS[kind].some(([v]) => v === sc.frequency) ? [[sc.frequency, sc.frequency]] : [])]),
    time: inp(sc ? sc.run_time : "08:00", { type: "time" }),
    weekday: sel(String((sc && sc.weekday) || 1), WEEKDAYS.slice(1).map((d, i) => [String(i + 1), d])),
    mday: inp((sc && sc.month_day) || 1, { type: "number", min: "1", max: "31" }),
    lastday: chk(sc && sc.last_day_of_month), anchor: inp((sc && sc.anchor_date) || "", { type: "date" }),
    eon: chk(em.enabled), esub: inp(em.subject || "", { maxlength: "300" }),
    ebody: h("textarea", { class: "email-body", rows: "8", placeholder: "Leave empty to use the standard report text." }),
    fsub: inp(em.failure_subject || "", { maxlength: "300", placeholder: "Leave empty for the standard failure subject" }),
    fbody: h("textarea", { class: "email-body short", rows: "5", placeholder: "Leave empty for the standard failure text" }),
    efmt: sel(pack ? "attachment" : (em.delivery_format || "attachment"), pack ? [["attachment", "Excel attachments"]]
      : [["attachment", "Excel attachment"], ["body", "Data table in the e-mail"], ["both", "Data table and Excel attachment"]]),
    nsucc: chk(em.notify_success !== false), nfail: chk(em.notify_failure),
  };
  f.ebody.value = em.body || ""; f.fbody.value = em.failure_body || "";
  const rTo = emailChips(em.to || [], "name@company.com"), rCc = emailChips(em.cc || [], "Add CC");
  // assigned employees: visible to the employee, never editable here (also refused by the database)
  const assignees = ro((t.assignees || []).join(", ") || "—");
  const sTime = field("Time (Asia/Karachi)", f.time), sWeek = field("Weekday", f.weekday),
        sAnchor = field("First run date", f.anchor, "Repeats every 14 days from this date"),
        sMday = field("Day of month", f.mday), sLast = field("Last day of the month", f.lastday);
  const schedHint = h("div", { class: "hint" });
  const syncSched = () => {
    const v = f.freq.value;
    sTime.hidden = !v; sWeek.hidden = v !== "weekly"; sAnchor.hidden = v !== "fortnightly";
    sMday.hidden = v !== "monthly" || f.lastday.checked; sLast.hidden = v !== "monthly";
    schedHint.textContent = !v ? "No automatic runs; use Run Now."
      : t.scheduled_live_enabled ? "This task runs on schedule." : "Saved. This task is set to manual runs only - an administrator sets it to Scheduled and manual to run it on schedule.";
  };
  for (const el of [f.freq, f.lastday]) el.addEventListener("change", syncSched);
  syncSched();
  const err = h("div", { class: "err" });
  const save = h("button", { class: "primary", text: "Save changes" });
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      const to = rTo.values(), cc = rCc.values();
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      if (!f.name.value.trim()) throw new Error("Task name is required.");
      if (f.eon.checked && !to.length) throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      if (f.freq.value === "fortnightly" && !f.anchor.value) throw new Error("Every 14 days needs a first run date.");
      const email = { enabled: f.eon.checked, to, cc, subject: f.esub.value.trim(), body: f.ebody.value,
                      failure_subject: f.fsub.value.trim(), failure_body: f.fbody.value,
                      notify_success: f.nsucc.checked, notify_failure: f.nfail.checked, delivery_format: f.efmt.value };
      const v = f.freq.value;
      const schedule = !v ? null : { frequency: v, run_time: f.time.value || "08:00",
        weekday: v === "weekly" ? Number(f.weekday.value) : null, anchor_date: v === "fortnightly" ? f.anchor.value : null,
        month_day: v === "monthly" && !f.lastday.checked ? Number(f.mday.value) : null, last_day_of_month: v === "monthly" && f.lastday.checked };
      await excl.save(id);
      await rules.save(id);
      await people.save(id);
      await api("/rpc/employee_save_task", { method: "POST", body: JSON.stringify({ p_task: id, p_name: f.name.value.trim(), p_email: email, p_schedule: schedule }) });
      tab = "tasks"; render();
    } catch (x) { err.textContent = x.message; } finally { save.disabled = false; }
  } },
    pageHead(`Edit task: ${t.name}`, "Your task's name, schedule and e-mail. The report and the assigned employees are managed by an administrator."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Task details" }),
      h("div", { class: "grid-2" },
        field("Task name", f.name, "Your own name for this task."),
        field("Report", ro(t.report), "Set by an administrator."),
        field("Report type", ro(MY_KIND[web ? "web_monitor" : kind])),
        field("Assigned employees", assignees, "Only an administrator can change the assigned employees."),
        field("Runs on schedule", ro(t.scheduled_live_enabled ? "Yes" : "No - manual runs only (an administrator sets the execution mode)")))),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Schedule" }),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), sTime, sWeek, sAnchor, sMday, sLast), schedHint),
    h("section", { class: "card form-card" }, h("h2", { text: "3. E-mail" }),
      h("div", { class: "grid-2" }, field("Send e-mail", f.eon), web ? null : field("Delivery format", f.efmt)),
      h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el), h("p", { class: "hint", text: BCC_NOTE })),
      h("div", { class: "grid-1" }, field("Subject", f.esub, web ? "Leave empty for the standard subject." : undefined), web ? null : field("Body", f.ebody)),
      h("div", { class: "grid-2" }, field("E-mail when the report succeeds", f.nsucc), field("E-mail when the report fails", f.nfail)),
      h("div", { class: "grid-1" }, field("Failure subject", f.fsub), field("Failure body", f.fbody))),
    excl.el,
    rules.el,
    people.el,
    err,
    h("div", { class: "sticky-actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => { tab = "tasks"; render(); } }), save));
  mainArea().replaceChildren(form);
}

// ------------------------------------------------------------------ employee Run Now (own assigned tasks only)
// bah.employee_run_now creates the run for the signed-in employee's own assignment; it executes only on that
// employee's runner with the SAP password stored on their PC. Live SAP: explicit confirmation + all server checks.
function runNowCell(t, ctx, openRun, extra = null, viewOnly = false) {
  const status = h("div", { class: "hint" });
  const details = h("button", { class: "secondary small", text: "Details", onclick: () => taskDetail(t) });
  const edit = viewOnly ? null
    : h("button", { class: "secondary small", text: "Edit", onclick: () => editMyTask(t.id).catch((x) => { status.textContent = x.message; }) });
  const manual = t.status === "active" && t.execution_mode !== "scheduled_only";
  // View-Only users: no Run Now (it e-mails the recipients) - Excel only with their own SAP user
  const btn = manual && !viewOnly ? h("button", { class: "small", text: "Run Now", disabled: !!openRun, onclick: () => runNowSelf(t, ctx, btn, status) }) : null;
  const xl = manual && t.execution_target !== "web" ? h("button", { class: "small secondary", text: "Excel only", disabled: !!openRun,
    title: "Run with your own SAP user; no e-mail is sent - the Excel file appears under Reports",
    onclick: () => excelOnlySelf(t, ctx, xl, status, viewOnly) }) : null;
  if (openRun) watchRun(openRun.id, btn || xl, status, t.execution_target === "web" ? "web" : ctx.shared);
  return h("div", {}, h("div", { class: "actions" }, details, edit, btn, xl, extra), status);
}

// Excel only (migration 4300): the task's assignee or one of its View-Only users runs the report with THEIR OWN SAP user;
// no e-mail of any kind. A View-Only user's file is visible only to them and the administrators.
async function excelOnlySelf(t, ctx, btn, status, viewOnly) {
  const live = t.execution_target === "live_sap";
  const say = (cls, text) => { status.className = cls; status.textContent = text; };
  if (!ctx.shared) {
    if (!ctx.runner) return say("error", "No BAH Runner is registered for you - save your SAP password under My Credentials or install the BAH Runner.");
    if (!ctx.online) return say("error", "Your BAH Runner is offline. Start it with Start BAH Runner on your PC, then try again.");
  }
  const mailProblem = await mailSignInProblem().catch((x) => x.message);
  if (mailProblem) return say("error", `Not started: ${mailProblem}`);
  const who = viewOnly ? "Only you and the administrators will see the Excel file." : "The Excel file appears under your Reports.";
  if (!confirm(`Excel only for "${t.description || t.name}".

The report runs with YOUR SAP user${ctx.shared ? " on the shared PharmEvo Hub runner" : " on your PC"}. ` +
               `No e-mail is sent. ${who}

Start now?`)) return;
  btn.disabled = true; say("hint", "Starting…");
  try {
    const rows = await api("/rpc/my_excel_only", { method: "POST", body: JSON.stringify({ p_task: t.id, p_request_key: uid(), p_confirm_live: live }) });
    const occ = (rows || [])[0];
    if (!occ || !occ.occurrence_id) throw new Error("the run could not be queued");
    watchRun(occ.occurrence_id, btn, status, ctx.shared);
  } catch (x) { say("error", `Not started: ${x.message}`); btn.disabled = false; }
}

async function runNowSelf(t, ctx, btn, status) {
  const live = t.execution_target === "live_sap";
  const say = (cls, text) => { status.className = cls; status.textContent = text; };
  if (!ctx.shared && t.execution_target !== "web") {               // personal runner on the employee's PC (the shared runner is checked by the database)
    if (!ctx.runner) return say("error", "No BAH Runner is registered for you - install it from BAH Runner first.");
    if (!ctx.online) return say("error", "Your BAH Runner is offline. Start it with Start BAH Runner on your PC, then try again.");
    if (live && !ctx.runner.live_permitted) return say("error", "Your BAH Runner was not started for live SAP. Restart it with Start BAH Runner, then try again.");
  }
  const mailProblem = await mailSignInProblem().catch((x) => x.message);
  if (mailProblem) return say("error", `Not started: ${mailProblem}`);
  const where = ctx.shared ? "on the shared PharmEvo Hub runner with your SAP user and the SAP password saved under My Credentials"
    : "on your own PC with your SAP user; keep Start BAH Runner open and be present for the SAP login";
  if (live && !confirm(`LIVE SAP Run Now for "${t.name}".\n\nThe report runs ${where}.\n\nStart the live run now?`)) return;
  if (!live && !confirm(`Run "${t.name}" now?`)) return;
  btn.disabled = true; say("hint", "Starting…");
  try {
    const rows = await api("/rpc/employee_run_now", { method: "POST", body: JSON.stringify({ p_task: t.id, p_request_key: uid(), p_confirm_live: live }) });
    const occ = (rows || [])[0];
    if (!occ || !occ.occurrence_id) throw new Error("the run could not be queued");
    watchRun(occ.occurrence_id, btn, status, ctx.shared);
  } catch (x) { say("error", `Not started: ${x.message}`); btn.disabled = false; }
}

// Live status of one run: queued -> running -> completed / failed (polls every 5 s for up to 45 minutes).
function watchRun(occurrenceId, btn, status, shared = false) {
  const say = (cls, text) => { status.className = cls; status.textContent = text; };
  const t0 = Date.now();
  const tick = async () => {
    if (!status.isConnected) return;                              // page changed: stop polling
    let o;
    try { o = (await api(`/occurrences?select=status,failure_detail,executions(attempt_no,status,row_count,error_class,error_detail)&id=eq.${occurrenceId}`))[0]; }
    catch { setTimeout(tick, 10000); return; }
    const e = ((o && o.executions) || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
    const s = o ? o.status : "pending";
    if (s === "pending" || s === "waiting_retry") say("hint", shared === "web" ? "Queued - it starts within a few minutes…" : shared ? "Queued - waiting for the shared PharmEvo Hub runner…" : "Queued - waiting for your BAH Runner to pick it up…");
    else if (s === "claimed") say("hint", shared === "web" ? "Running…" : shared ? "Running on the shared PharmEvo Hub runner…" : "Running on your PC - keep Start BAH Runner open…");
    else if (s === "succeeded") { say("hint ok-text", e && e.row_count === 0 ? "Completed - no matching records were found for the selected parameters (this is not an error)."
                                                          : `Completed${e && e.row_count != null ? ` - ${e.row_count} rows` : ""}. See Execution History and Reports.`); if (btn) btn.disabled = false; return; }
    else if (s === "failed") { say("error", `Failed${e && e.error_class ? `: ${e.error_class}${e.error_detail ? " - " + e.error_detail : ""}` : o.failure_detail ? `: ${o.failure_detail}` : ""}. No automatic retry.`); if (btn) btn.disabled = false; return; }
    else if (s === "cancelled") { say("error", "Cancelled."); if (btn) btn.disabled = false; return; }
    if (Date.now() - t0 < 45 * 60000) setTimeout(tick, 5000);
    else say("hint", "Still in progress - check Execution History later.");
  };
  tick();
}

const VIEWS = {
  ...ACCOUNT_VIEWS,
  dashboard: employeeDashboard,
  runner: runnerPage,
  async tasks() {
    const [rows, runners, open, creds] = await Promise.all([
      api("/tasks?select=id,name,description,execution_target,execution_mode,status,report_kind,schedules(frequency,run_time,weekday,month_day,last_day_of_month,anchor_date,status)&order=name")
        .then((r) => r.filter((t) => visibleTask(t.id) && t.status !== "inactive"
                                     && !["expense_review", "inventory_production"].includes(t.report_kind))),   // operational tasks only; these have their own page
      api(`/runners?select=name,last_seen_at,live_permitted&status=eq.active&employee_id=eq.${me.user_id}`),
      api(`/occurrences?select=id,task_id,status&or=(employee_id.eq.${me.user_id},executor_id.eq.${me.user_id})&status=in.(pending,claimed,waiting_retry)&order=created_at.desc`),
      myCredentialRows().catch(() => null)]);
    const assignedIds = new Set(await api(`/assignments?select=task_id&status=eq.active&employee_id=eq.${me.user_id}`)
      .then((r) => r.map((x) => x.task_id)).catch(() => []));
    const viewOnly = new Set(await api(`/task_viewers?select=task_id&status=eq.active&employee_id=eq.${me.user_id}`)
      .then((r) => r.map((x) => x.task_id)).catch(() => []));
    const isViewOnly = (t) => viewOnly.has(t.id) && !assignedIds.has(t.id);
    const withRemarks = await remarksTasks(true);
    const runner = runners[0] || null;
    const ctx = { runner, online: !!runner && Date.now() - new Date(runner.last_seen_at).getTime() < 10 * 60000, shared: sharedRunnerInUse(creds) };
    const runnerNote = ctx.shared ? h("div", { class: "notice", text: "Your SAP reports run on the shared PharmEvo Hub runner with the SAP password saved under My Credentials - your PC does not need to be on." })
      : !runner ? h("div", { class: "notice warn", text: creds ? "No SAP password is saved for you yet - save it under My Credentials so PharmEvo Hub can run your SAP reports." : "No BAH Runner is registered for you yet - see BAH Runner to install it. Run Now needs it." })
      : ctx.online ? h("div", { class: "notice", text: `Your BAH Runner ${runner.name} is online${runner.live_permitted ? " and allowed to run live SAP reports" : ""}.` })
      : h("div", { class: "notice warn", text: `Your BAH Runner ${runner.name} is offline (last seen ${fmt(runner.last_seen_at)}). Start it with Start BAH Runner to use Run Now.` });
    return [runnerNote, ...table([["Report", (t) => h("div", { "data-task": t.id }, h("strong", { text: t.description || t.name }), t.description && t.description !== t.name ? h("div", { class: "muted", text: `Task: ${t.name}` }) : null)],
                  ["Schedule", (t) => schedText(firstSched(t))],
                  ["Type", (t) => targetBadge(t.execution_target)],          // Next run hidden (schedules unchanged)
                  ["Status", (t) => isViewOnly(t) ? h("div", {}, badge(t.status), " ", h("span", { class: "badge info", text: "View only" })) : badge(t.status)],
                  ["", (t) => runNowCell(t, ctx, open.find((o) => o.task_id === t.id),
                                         withRemarks.has(t.id) && !isViewOnly(t) ? remarksButton(t, () => { tab = "tasks"; render(); }) : null,
                                         isViewOnly(t))]],
                 rows, "No tasks are assigned to you yet.")];
  },
  async runs() {
    const rows = await api("/occurrences?select=id,kind,status,due_at,attempts,max_attempts,completed_at,failure_detail,executor_id,employee_id,viewer_run,dashboard_run,tasks(name,description),executions(attempt_no,status,finished_at,row_count,validation_status,error_class),report_files(id,file_name,status)&order=due_at.desc&limit=300");
    return searchTable("runs", "Search by task, type or status", [["Task", (o) => repName(o.tasks)],
                  ["Run by", (o) => (o.executor_id ? o.executor_id === me.user_id : o.employee_id === me.user_id) ? (o.viewer_run ? "You (Excel only)" : "You") : "Task run (shared)"],
                  ["Type", runType],
                  ["Due", (o) => fmt(o.due_at)],
                  ["Completed", (o) => fmt(o.completed_at)],
                  ["Status", (o) => badge(o.status)],
                  ["Last attempt", (o) => { const e = (o.executions || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
                    return e ? h("div", {}, badge(e.status), ` ${e.row_count != null ? rowsText(e) : ""}`,
                                 e.error_class ? h("div", { class: "muted", text: e.error_class }) : null) : o.failure_detail || "not started"; }],
                  ["Attempts", (o) => `${o.attempts} / ${o.max_attempts}`],
                  ["Report", reportButtons]], rows, "No task runs yet.", "No runs match your search.");
  },
  async reports() {
    const rows = await api("/report_files?select=id,file_name,size_bytes,uploaded_at,retain_until,status,occurrences(due_at,tasks(name,description))&status=eq.available&order=uploaded_at.desc&limit=100");
    return table([["Report", (f) => h("div", {}, h("strong", { text: repName((f.occurrences || {}).tasks) }), h("div", { class: "muted", text: f.file_name }))],
                  ["Created", (f) => fmt(f.uploaded_at)],
                  ["Size", (f) => `${Math.max(1, Math.round(f.size_bytes / 1024))} KB`],
                  ["Kept until", (f) => fmt(f.retain_until)],
                  ["", (f) => h("button", { class: "secondary", text: "Download", onclick: (e) => download(f.id, e.target) })]],
                 rows, "No reports available yet.");
  },
  async notifications() {
    const rows = await api("/notifications?select=kind,status,created_at,sent_at,delivery_status,error_class,tasks(name,description)&order=created_at.desc&limit=100");
    return table([["Task", (n) => n.kind === "access_rights" ? "Your access rights" : n.kind === "test" ? "—" : repName(n.tasks)],
                  ["Type", (n) => n.kind === "success" ? "Report e-mail" : n.kind === "subscription" ? "Subscription" : n.kind === "test" ? "Test e-mail" : n.kind === "password_reset" ? "Password reset" : n.kind === "access_rights" ? "Access rights updated" : "Failure notice"],
                  ["Queued", (n) => fmt(n.created_at)],
                  ["E-mail", (n) => h("div", {}, badge(n.status === "sent" ? "accepted by mail server" : n.status),
                                      n.error_class ? h("div", { class: "muted", text: n.error_class }) : null)],
                  ["Mailbox", (n) => n.delivery_status ? badge(n.delivery_status) : "not checked"]], rows, "No notifications yet.");
  },
};

// ------------------------------------------------------------------ BAH Runner (generic package, versions)
const RELEASE_BUCKET = "bah-runner-releases";
const vkey = (v) => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(v || "").replace(/^cloud-/, ""));
                      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]; };
const vcmp = (a, b) => { const x = vkey(a), y = vkey(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
function runnerState(installed, latest) {
  if (!installed) return ["not installed", ""];
  if (!latest) return ["no release published", ""];
  if (latest.min_supported_version && vcmp(installed, latest.min_supported_version) < 0) return ["unsupported - update now", "bad"];
  return vcmp(installed, latest.version) < 0 ? [`update available (${latest.version})`, "warn"] : ["up to date", "ok"];
}
// Short-lived download link signed by Storage for THIS session (the bucket policy allows stable packages only).
async function releaseDownload(path, btn) {
  btn.disabled = true;
  try {
    const r = await fetch(`${PROJECT}/storage/v1/object/sign/${RELEASE_BUCKET}/${path}`, { method: "POST",
      headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: 300 }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.signedURL) throw new Error("This package is not available for download.");
    saveFile(`${PROJECT}/storage/v1${j.signedURL}`, path.split("/").pop());
  } catch (x) { alert(x.message); } finally { btn.disabled = false; }
}
const REQUIREMENTS = ["Windows 10 or 11 (64-bit), your normal Windows user (no administrator rights needed)",
  "Internet access to the PharmEvo Hub cloud; office network or Kerio VPN to reach SAP", "About 1 GB free disk space (Python, browser, reports)",
  "Your PharmEvo Hub portal account, and your SAP user ID registered by the PharmEvo Hub administrator"];
const INSTALL = ["Download the package below and unzip it (e.g. into Downloads).", "Double-click Install-BAH-Runner.cmd - it installs everything for your Windows user.",
  "First installation only: BAH Runner Setup opens - sign in with your PharmEvo Hub account, confirm your SAP user ID and type your SAP password (stored only in Windows Credential Manager on your PC).",
  "Start the runner from the Start menu: Start BAH Runner. Keep the window open while you work.",
  "Updates: use Update BAH Runner (or install the new package the same way) - your registration and SAP password are kept."];

async function runnerPage() {
  const [latestRows, mine] = await Promise.all([api("/rpc/release_latest_stable", { method: "POST", body: "{}" }),
    api(`/runners?select=name,version,last_seen_at,status&status=eq.active&employee_id=eq.${me.user_id}`)]);
  const latest = (latestRows || [])[0] || null, r = mine[0] || null;
  const [state, cls] = runnerState(r && r.version, latest);
  const dl = latest ? h("button", { class: "primary", text: `Download BAH Runner ${latest.version}`, onclick: (e) => releaseDownload(latest.object_path, e.target) }) : null;
  return { actions: dl ? [dl] : [], content: [
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h2", { text: "Latest version" }), latest
        ? h("dl", { class: "dl" }, h("dt", { text: "Version" }), h("dd", { text: latest.version }),
            h("dt", { text: "Release date" }), h("dd", { text: latest.release_date }),
            h("dt", { text: "Package" }), h("dd", { text: `${latest.file_name} (${Math.max(1, Math.round(latest.size_bytes / 1024))} KB)` }),
            h("dt", { text: "SHA-256" }), h("dd", { class: "mono", text: latest.sha256 }),
            latest.min_supported_version ? h("dt", { text: "Minimum supported" }) : null,
            latest.min_supported_version ? h("dd", { text: latest.min_supported_version }) : null)
        : h("div", { class: "empty", text: "No BAH Runner release is published yet." })),
      h("div", { class: "card" }, h("h2", { text: "Your PC" }), r
        ? h("dl", { class: "dl" }, h("dt", { text: "Runner" }), h("dd", { text: r.name }),
            h("dt", { text: "Installed version" }), h("dd", { text: String(r.version || "—").replace(/^cloud-/, "") }),
            h("dt", { text: "Update status" }), h("dd", {}, h("span", { class: `badge ${cls}`, text: state })),
            h("dt", { text: "Last seen" }), h("dd", { text: fmt(r.last_seen_at) }))
        : h("div", { class: "empty", text: "No BAH Runner is registered for you yet - install it with the steps below." }))),
    latest ? h("div", { class: "card" }, h("h2", { text: "What's new" }), h("div", { class: "prewrap", text: latest.notes || "—" })) : null,
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h2", { text: "Installation" }), h("ol", {}, INSTALL.map((t) => h("li", { text: t })))),
      h("div", { class: "card" }, h("h2", { text: "System requirements" }), h("ul", {}, REQUIREMENTS.map((t) => h("li", { text: t })))))
  ].filter(Boolean) };
}

// Opens a signed download link; the installed iPhone app offers Save / Share instead (pwa.js).
const saveFile = (url, name) => (pwa ? pwa.saveUrl(url, name) : window.location.assign(url));

async function download(id, btn) {
  btn.disabled = true;
  try {
    const r = await fetch(`${FN}/report-download`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${await token()}`,
                                                                              "content-type": "application/json" },
                                                     body: JSON.stringify({ report_file_id: id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) throw new Error("This report is not available to you.");
    saveFile(j.url, j.file_name);                       // 5-minute signed link, audited by the database
  } catch (x) { alert(x.message); } finally { btn.disabled = false; }
}

if (pwa) pwa.init({ openModule, keepModuleLink, signedIn: () => Boolean(session && me), go: (k) => { tab = k; render(); } });

// ------------------------------------------------------------------ boot
(function boot() {
  // Never run inside a frame (clickjacking of sign-in / SAP password pages). Netlify also sends frame-ancestors 'none';
  // this covers hosts that cannot send headers (GitHub Pages).
  if (window.top !== window.self) {
    app.replaceChildren(h("div", { class: "auth" }, h("div", { class: "auth-side" }, h("p", { text: "Your SAP reports, run on time and ready to read." })), h("div", { class: "panel" }, h("h1", { text: "PharmEvo Hub must be opened directly" }),
      h("p", { text: "For your security this page does not work inside another site. Open the PharmEvo Hub portal in its own browser tab." }))));
    return;
  }
  const frag = new URLSearchParams(location.hash.slice(1));
  const resetToken = frag.get("bah_reset");          // "Forgot password?" e-mail link (migration 4500)
  if (resetToken !== null) {
    history.replaceState(null, "", location.pathname);   // remove the one-time token from the address bar and history
    if (/^[A-Za-z0-9_-]{20,200}$/.test(resetToken)) renderSafeSetup(resetToken, { reset: true });
    else renderLogin("This reset link is incomplete. Copy the whole link from the e-mail, or use Forgot your password? again.");
    return;
  }
  const moduleLink = frag.get("bah_open");
  if (moduleLink !== null) { keepModuleLink(moduleLink); history.replaceState(null, "", location.pathname); }   // opened after sign-in
  const setupToken = frag.get("bah_setup");
  if (setupToken !== null) {
    history.replaceState(null, "", location.pathname);   // remove the one-time token from the address bar and history
    if (/^[A-Za-z0-9_-]{20,200}$/.test(setupToken)) renderSafeSetup(setupToken);
    else renderLogin("This setup link is incomplete. Copy the whole link again, or ask the PharmEvo Hub administrator for a new one.");
    return;
  }
  if (frag.get("access_token") && (frag.get("type") === "recovery" || frag.get("type") === "invite")) {
    const t = frag.get("access_token");
    history.replaceState(null, "", location.pathname);   // remove the one-time token from the address bar
    renderSetPassword(t);
    return;
  }
  if (frag.get("error_description")) {
    history.replaceState(null, "", location.pathname);
    renderLogin("This link is invalid or has expired. Ask the administrator for a new one.");
    return;
  }
  try { session = JSON.parse(sessionStorage.getItem("bah") || "null"); } catch { session = null; }
  if (session) start().catch((x) => signOutLocal(x instanceof TypeError ? OFFLINE : x.message)); else renderLogin();
})();
