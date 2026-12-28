// BAH portal - the signed-in person's own account: registration, My Credentials (SAP, PharmEvo portal, e-mail), My Profile.
// Loaded after admin.js and before app.js; uses app.js helpers (h, api, badge, fmt, authPanel...) at call time only.
// SAP passwords: typed into a password field, sealed in this browser (seal.js) for the shared BAH runner, sent once as
// ciphertext, and the field is cleared. Nothing is kept in storage, cookies or page state; the database never returns
// a stored credential - only its status.
"use strict";

const TERMS_VERSION = "2026-11";
const USAGE_POLICY = [
  "PharmEvo Hub runs SAP reports for you with your own SAP user ID. You may only save your own SAP password.",
  "Your SAP password is encrypted in this browser for the shared PharmEvo Hub runner before it leaves your PC. Nobody - including PharmEvo Hub administrators - can read it back.",
  "Reports produced by PharmEvo Hub are company information. Share them only with people entitled to see them.",
  "Change your password here whenever you change it in SAP. Remove it here if you no longer want PharmEvo Hub to run reports for you.",
  "Your actions in PharmEvo Hub (sign-in, saved or removed credentials, runs, downloads) are recorded in the audit log.",
  "Tell the PharmEvo Hub administrator immediately if you suspect misuse of your account.",
];
const SAP_TEST_TEXT = {
  ok: "SAP sign-in succeeded.",
  invalid_credentials: "SAP refused the user ID or password - save the correct password and test again.",
  locked: "Your SAP user is locked - ask the SAP team to unlock it, then test again.",
  expired_password: "Your SAP password has expired - change it in SAP, then save the new one here.",
  unavailable: "SAP was not reachable from the PharmEvo Hub runner - try again later.",
  network: "Network problem between the PharmEvo Hub runner and SAP - try again later.",
  authorization: "Your SAP user may not use the SAP web GUI - ask the SAP team.",
  error: "The test could not be completed - try again later.",
};
// 06-Dec-2026: the PharmEvo web portal (FTTS) card - same sealing, different system; never called "SAP"
const PORTAL_TEST_TEXT = {
  ok: "PharmEvo portal sign-in succeeded.",
  invalid_credentials: "The PharmEvo portal refused the user ID or password - save the correct password and test again.",
  unavailable: "The PharmEvo portal did not respond as expected - try again later.",
  network: "The PharmEvo portal was not reachable from the PharmEvo Hub runner - try again later.",
  error: "The test could not be completed - try again later.",
};
const CRED_STATUS = { configured: ["saved", "ok"], not_configured: ["not saved", "warn"], reenter: ["re-enter required", "bad"] };
const credBadge = (s) => { const [t, c] = CRED_STATUS[s] || [s || "—", ""]; return h("span", { class: `badge ${c}`, text: t }); };
const testBadge = (r) => (r ? h("span", { class: `badge ${r === "ok" ? "ok" : "bad"}`, text: r === "ok" ? "passed" : "failed" }) : badge("not tested"));

async function rpc(name, args = {}) { return api(`/rpc/${name}`, { method: "POST", body: JSON.stringify(args) }); }
// Functions added by the shared-runner database change; before it is applied (or after a rollback, which revokes
// them) the portal behaves exactly as before.
async function optionalRpc(name, args, fallback) {
  try { return await rpc(name, args); }
  catch (x) { if (/could not find the function|schema cache|permission denied for function/i.test(x.message)) return fallback; throw x; }
}
const myCredentialRows = () => optionalRpc("my_sap_credential_status", {}, null);       // null: feature not available
const sharedRunnerInUse = (rows) => !!rows && rows.some((r) => r.credential_status === "configured");
async function signOutEverywhere() {
  try { await fetch(`${AUTH}/logout?scope=local`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${session.access_token}` } }); } catch { /* ignore */ }
  signOutLocal();
}

// ------------------------------------------------------------------ registration (invited accounts, first sign-in)
async function pendingRegistration() {
  const s = await optionalRpc("my_registration_status", {}, null);
  return s && !s.registered && s.invitation_status ? s : null;            // accounts never invited are registered
}

function renderRegistration(s) {
  const out = h("button", { type: "button", class: "secondary", text: "Sign out", onclick: signOutEverywhere });
  if (s.invitation_status !== "pending") {
    const why = s.invitation_status === "expired" ? "Your invitation has expired." : "Your invitation is no longer valid.";
    authPanel("Complete your registration", h("div", {}, h("div", { class: "notice warn", text: `${why} Ask the PharmEvo Hub administrator for a new invitation.` }), out));
    return;
  }
  const name = h("input", { type: "text", autocomplete: "name", maxlength: "120", required: true, value: s.full_name || "" });
  const accept = h("input", { type: "checkbox", required: true });
  const err = h("div", { class: "error" });
  const btn = h("button", { class: "primary", text: "Complete registration" });
  // SAP / FTTS User IDs are not asked here (owner 21-Dec-2026): the employee enters them under My Credentials.
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (!name.value.trim()) { err.textContent = "Enter your full name."; return; }
    if (!accept.checked) { err.textContent = "Accept the PharmEvo Hub usage policy to continue."; return; }
    btn.disabled = true;
    try { await rpc("complete_my_registration", { p_full_name: name.value.trim(), p_accept_terms: true, p_terms_version: TERMS_VERSION }); await start(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  } },
    h("p", { class: "hint", text: `Signed in as ${s.email}. One step left before you can use PharmEvo Hub.` }),
    h("label", { class: "field" }, "Full name", name),
    h("div", { class: "field" }, h("strong", { text: `PharmEvo Hub usage policy (version ${TERMS_VERSION})` }),
      h("ul", { class: "policy" }, USAGE_POLICY.map((t) => h("li", { text: t })))),
    h("label", { class: "field check" }, accept, " I have read and accept the PharmEvo Hub usage policy."),
    h("p", { class: "hint", text: "After registration, open My Credentials to enter your SAP and FTTS user IDs and passwords, and your e-mail password." }),
    btn, err,
    s.invitation_expires_at ? h("p", { class: "hint", text: `Invitation valid until ${fmt(s.invitation_expires_at)}.` }) : null);
  authPanel("Complete your registration", form, out);
  name.focus();
}

// ------------------------------------------------------------------ My Credentials
async function sapCredentialsPage() {
  const [rows, mail] = await Promise.all([myCredentialRows(), optionalRpc("my_mail_credential_status", {}, null)]);
  const mailCard = mail ? [mailCredentialCard(mail)] : [];                       // null: e-mail credentials not available yet
  if (rows === null) return [h("div", { class: "notice", text: "SAP passwords are currently stored by the BAH Runner on your own PC (BAH Runner Setup). Saving them here becomes available when the shared PharmEvo Hub runner is enabled." }), ...mailCard];
  if (!rows.length) return [h("div", { class: "notice warn", text: "No SAP connection is set up in PharmEvo Hub yet." }), ...mailCard];
  return [h("div", { class: "notice", text: "Your passwords are encrypted in this browser before they are sent. They are never shown again - not to you and not to administrators. Re-enter a password here whenever you change it." }),
          ...rows.map(credentialCard), ...mailCard];
}

// ------------------------------------------------------------------ My Credentials: E-mail (21-Dec-2026, migration 11700)
// The employee's own mailbox: BAH signs in with it to send the report e-mails of their runs, so they come from their own
// address. Encrypted in this browser for the GitHub mail relay (seal.js); only the relay can open it. Mandatory since
// 28-Dec-2026 (migration 14500): without a password that passed the connection test no report runs and no e-mail is sent.
const MAIL_TEST_TEXT = {
  ok: "E-mail sign-in succeeded. Your reports can run, and their e-mails are sent from this address.",
  invalid_credentials: "The mail server refused the e-mail address or password - save the correct password. Until the test passes, your reports do not run and no e-mail is sent.",
  unavailable: "The mail server did not answer - test again later. Until the test passes, your reports do not run.",
  network: "The mail server was not reachable from the PharmEvo Hub mail relay - test again later. Until the test passes, your reports do not run.",
  relay_not_ready: "The PharmEvo Hub mail relay cannot use saved e-mail passwords yet - ask the PharmEvo Hub administrator.",
  error: "The test could not be completed - test again. Until it passes, your reports do not run.",
};
// The signed-in person's e-mail sign-in, or "" when it is verified. The database refuses the run anyway; this says it before the
// confirmation. null from an older database (function not there yet): no check here.
async function mailSignInProblem() {
  const s = await optionalRpc("my_mail_sign_in", {}, null);
  return s && s.verified === false ? `Your e-mail sign-in is not verified: ${s.problem}. Open My Credentials > E-mail, save your e-mail password and wait until Test connection has passed, then run the report again.` : "";
}
// The notice on top of a page (own reports assigned, sign-in not verified): blocked schedules send no e-mail, so it must be seen here.
async function mailSignInNotice(body) {
  const s = await optionalRpc("my_mail_sign_in", {}, null).catch(() => null);
  if (!s || s.verified !== false || !s.has_reports || !body.isConnected) return;
  body.querySelector(".pagehead, .page-head, h1")?.after(h("div", { class: "notice warn", role: "alert" },
    `Your reports are stopped (Run Now and schedule): ${s.problem}. `,
    h("button", { type: "button", class: "small", text: "Open My Credentials", onclick: () => { tab = "sap_credentials"; render(); } })));
}
const MAIL_STATUS = { configured: ["saved", "ok"], not_configured: ["not saved", "warn"], reenter: ["re-enter required", "bad"], auth_failed: ["refused by mail server", "bad"] };

function mailCredentialCard(st) {
  const card = h("div", { class: "card" });
  const msg = h("div", { class: "hint" });
  const say = (cls, text) => { msg.className = cls; msg.textContent = text; };
  const refresh = async () => {
    try { const next = await rpc("my_mail_credential_status"); if (card.isConnected) card.replaceWith(mailCredentialCard(next)); }
    catch (x) { say("error", x.message); }
  };
  const status = st.credential_status;
  const [stText, stCls] = MAIL_STATUS[status] || [status || "—", ""];
  const result = !st.test_pending ? st.last_test_result : null;
  card.append(h("h2", { text: "E-mail" }), h("dl", { class: "dl" },
    h("dt", { text: "E-mail address" }), h("dd", { class: "mono", text: st.email_address || "not saved" }),
    h("dt", { text: "E-mail password" }), h("dd", {}, h("span", { class: `badge ${stCls}`, text: stText })),
    h("dt", { text: "Last saved" }), h("dd", { text: fmt(st.updated_at) }),
    h("dt", { text: "Connection test" }), h("dd", {}, st.test_pending ? badge("pending") : testBadge(result),
      result && st.last_test_at ? ` ${fmt(st.last_test_at)}` : ""),
    st.last_used_at ? h("dt", { text: "Last e-mail sent" }) : null, st.last_used_at ? h("dd", { text: fmt(st.last_used_at) }) : null));
  if (status === "not_configured") card.append(h("div", { class: "notice warn", text: "Required: save your own e-mail address and password. It is tested at once; until the test has passed, your reports do not run (Run Now and schedule) and no e-mail is sent." }));
  if (status === "reenter") card.append(h("div", { class: "notice warn", text: "The PharmEvo Hub mail relay received a new key, so your saved e-mail password can no longer be used. Enter it again - until then your reports do not run." }));
  if (result && result !== "ok") card.append(h("div", { class: "notice warn", text: MAIL_TEST_TEXT[result] || MAIL_TEST_TEXT.error }));
  if (result === "ok" && status === "configured") card.append(h("div", { class: "hint ok-text", text: MAIL_TEST_TEXT.ok }));
  if (!st.relay_ready) { card.append(h("div", { class: "notice warn", text: MAIL_TEST_TEXT.relay_not_ready })); return card; }

  const addr = h("input", { type: "email", autocomplete: "email", maxlength: "120", spellcheck: "false", required: true, value: st.email_address || st.default_email || "" });
  const pw1 = h("input", { type: "password", autocomplete: "new-password", maxlength: "200", spellcheck: "false", required: true });
  const pw2 = h("input", { type: "password", autocomplete: "new-password", maxlength: "200", spellcheck: "false", required: true });
  const save = h("button", { class: "primary", text: "Encrypt and save" });
  const clear = () => { pw1.value = ""; pw2.value = ""; };
  const form = h("form", { class: "cred", autocomplete: "off", hidden: status === "configured" || status === "auth_failed", onsubmit: async (e) => {
    e.preventDefault(); say("hint", "");
    const email = addr.value.trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) { say("error", "Enter a valid e-mail address."); return; }
    if (!pw1.value) { say("error", "Enter your e-mail password."); return; }
    if (pw1.value !== pw2.value) { clear(); say("error", "The two passwords differ - type them again."); return; }
    save.disabled = true; say("hint", "Encrypting in your browser…");
    try {
      const target = await rpc("my_mail_seal_target", { p_email: email });
      const envelope = await BAHSeal.sealMailPassword(target, pw1.value);
      clear();
      say("hint", "Saving…");
      await rpc("save_my_mail_credential", { p_email: target.email_address, p_key_id: target.key_id, p_envelope: envelope });
      await refresh();
    } catch (x) { say("error", `Not saved: ${x.message}`); }
    finally { clear(); save.disabled = false; }
  } },
    h("label", { class: "field" }, "E-mail address", addr, h("span", { class: "hint", text: "Your company mailbox, e.g. " + (st.default_email || "name@pharmevo.biz") + "." })),
    h("label", { class: "field" }, "E-mail password", pw1),
    h("label", { class: "field" }, "Repeat the e-mail password", pw2),
    h("div", { class: "actions" }, save, status === "configured" || status === "auth_failed"
      ? h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => { clear(); form.hidden = true; } }) : null));

  const actions = h("div", { class: "actions" });
  if (status === "configured" || status === "auth_failed") {
    actions.append(
      h("button", { type: "button", class: "primary", text: "Test connection", disabled: !!st.test_pending, onclick: async (e) => {
        e.target.disabled = true; say("hint", "Requesting a test…");
        try { await rpc("request_my_mail_test"); await refresh(); }
        catch (x) { say("error", x.message); e.target.disabled = false; }
      } }),
      h("button", { type: "button", class: "secondary", text: "Replace password", onclick: () => { form.hidden = false; pw1.focus(); } }));
  }
  if (status !== "not_configured") {
    actions.append(h("button", { type: "button", class: "secondary danger", text: "Remove", onclick: async (e) => {
      if (!confirm("Remove your saved e-mail password?\n\nYour reports then stop running (Run Now and schedule) and no e-mail is sent until you save a password again.")) return;
      e.target.disabled = true;
      try { await rpc("remove_my_mail_credential"); await refresh(); }
      catch (x) { say("error", x.message); e.target.disabled = false; }
    } }));
  }
  if (st.test_pending) {
    say("hint", "Testing: the PharmEvo Hub mail relay signs in to your mailbox and signs out again (nothing is sent). This usually takes 1-3 minutes…");
    setTimeout(() => { if (card.isConnected) refresh(); }, 10000);
  }
  card.append(actions, form, msg);
  return card;
}

function credentialCard(row) {
  const card = h("div", { class: "card" });
  const refresh = async () => {
    try {
      const all = await rpc("my_sap_credential_status");
      const next = all.find((x) => x.connection_id === row.connection_id);
      if (card.isConnected && next) card.replaceWith(credentialCard(next));
    } catch (x) { msg.className = "error"; msg.textContent = x.message; }
  };
  const msg = h("div", { class: "hint" });
  const say = (cls, text) => { msg.className = cls; msg.textContent = text; };
  const haveId = row.sap_user_id && row.identity_status === "active";
  const result = row.credential_status === "configured" && !row.test_pending ? row.last_test_result : null;   // a test of a usable password only
  const portal = row.connector === "web_portal", sys = portal ? "Portal" : "SAP", TEXT = portal ? PORTAL_TEST_TEXT : SAP_TEST_TEXT;
  card.append(h("h2", { text: row.connection || "SAP" }), h("dl", { class: "dl" },
    h("dt", { text: `${sys} user ID` }), h("dd", { class: "mono", text: row.sap_user_id || "not registered" }),
    h("dt", { text: `${sys} password` }), h("dd", {}, credBadge(row.credential_status)),
    h("dt", { text: "Last saved" }), h("dd", { text: fmt(row.updated_at) }),
    h("dt", { text: "Connection test" }), h("dd", {}, row.test_pending ? badge("pending") : testBadge(result),
      result && row.last_test_at ? ` ${fmt(row.last_test_at)}` : "")));
  if (!haveId) {
    if (row.sap_user_id) {                         // registered but disabled/invalid: only the administrator can change it
      card.append(h("div", { class: "notice warn", text: `Your ${sys} user ID is not active in PharmEvo Hub. Ask the PharmEvo Hub administrator to check it.` }));
      return card;
    }
    // No SAP User ID yet (e.g. the BAH password was set with "Forgot your password?", which does not ask for it): the
    // user enters it here - same database rule as the setup page (own account, never overwrites, never another
    // user's ID) - and the SAP password form appears right after.
    const sid = sapIdInput();
    if (portal) sid.placeholder = "e.g. 12345";
    const idName = portal ? "FTTS User ID" : "SAP User ID";
    const saveId = h("button", { class: "primary", text: `Save ${idName}` });
    card.append(h("div", { class: "notice warn", text: `Enter your ${idName} first. Then you can save your ${portal ? "FTTS" : "SAP"} password here.` }),
      h("form", { class: "cred", autocomplete: "off", onsubmit: async (e) => {
        e.preventDefault(); say("hint", "");
        if (!SAP_ID_RULE.test(sid.value.trim())) { say("error", `Enter your ${idName} (letters, digits and . _ @ - only).`); return; }
        saveId.disabled = true;
        try { await rpc("set_my_sap_user_id", { p_sap_user_id: sid.value.trim(), p_connection: row.connection_id }); await refresh(); }
        catch (x) { say("error", `${idName} not saved: ${x.message}`); saveId.disabled = false; }
      } }, h("label", { class: "field" }, idName, sid, h("span", { class: "hint", text: portal ? "Your FTTS (PharmEvo Portal) login ID, not the password."
                                                                                     : "Your SAP login ID (not the password), e.g. FIN_SF_01146." })),
        h("div", { class: "actions" }, saveId)), msg);
    return card;
  }
  if (row.credential_status === "reenter") card.append(h("div", { class: "notice warn", text: "The shared PharmEvo Hub runner received a new key, so your saved password can no longer be used. Enter it again." }));
  if (result && result !== "ok") card.append(h("div", { class: "notice warn", text: TEXT[result] || TEXT.error }));
  if (result === "ok") card.append(h("div", { class: "hint ok-text", text: TEXT.ok }));

  // password form (shown on demand once a password is saved)
  const pw1 = h("input", { type: "password", autocomplete: "new-password", maxlength: "200", spellcheck: "false", required: true });
  const pw2 = h("input", { type: "password", autocomplete: "new-password", maxlength: "200", spellcheck: "false", required: true });
  const save = h("button", { class: "primary", text: "Encrypt and save" });
  const clear = () => { pw1.value = ""; pw2.value = ""; };
  const form = h("form", { class: "cred", autocomplete: "off", hidden: row.credential_status === "configured", onsubmit: async (e) => {
    e.preventDefault(); say("hint", "");
    if (!pw1.value) { say("error", `Enter your ${sys} password.`); return; }
    if (pw1.value !== pw2.value) { clear(); say("error", "The two passwords differ - type them again."); return; }
    save.disabled = true; say("hint", "Encrypting in your browser…");
    try {
      const target = await rpc("my_seal_target", { p_connection: row.connection_id });
      const envelope = await BAHSeal.sealSapPassword(target, pw1.value);
      clear();
      say("hint", "Saving…");
      await rpc("save_my_sap_credential", { p_connection: row.connection_id, p_sap_user_id: target.sap_user_id,
                                             p_runner: target.runner_id, p_key_id: target.key_id, p_envelope: envelope });
      await refresh();
    } catch (x) { say("error", `Not saved: ${x.message}`); }
    finally { clear(); save.disabled = false; }
  } },
    h("label", { class: "field" }, `${sys} password for ${row.sap_user_id}`, pw1),
    h("label", { class: "field" }, `Repeat the ${sys} password`, pw2),
    h("div", { class: "actions" }, save, row.credential_status === "configured"
      ? h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => { clear(); form.hidden = true; } }) : null));

  const actions = h("div", { class: "actions" });
  if (row.credential_status === "configured") {
    actions.append(
      h("button", { type: "button", class: "primary", text: `Test ${sys} connection`, disabled: !!row.test_pending, onclick: async (e) => {
        e.target.disabled = true; say("hint", "Requesting a test…");
        try { await rpc("request_my_sap_test", { p_connection: row.connection_id }); await refresh(); }
        catch (x) { say("error", x.message); e.target.disabled = false; }
      } }),
      h("button", { type: "button", class: "secondary", text: "Replace password", onclick: () => { form.hidden = false; pw1.focus(); } }));
  }
  if (row.credential_status !== "not_configured") {
    actions.append(h("button", { type: "button", class: "secondary danger", text: "Remove", onclick: async (e) => {
      if (!confirm(`Remove your saved ${sys} password for ${row.connection || "SAP"}?\n\nPharmEvo Hub can then no longer run ${portal ? "portal" : "SAP"} reports for you until you save it again.`)) return;
      e.target.disabled = true;
      try { await rpc("remove_my_sap_credential", { p_connection: row.connection_id }); await refresh(); }
      catch (x) { say("error", x.message); e.target.disabled = false; }
    } }));
  }
  if (row.test_pending) {
    say("hint", portal ? "Testing: the shared PharmEvo Hub runner signs in to the PharmEvo portal with your user and signs out again (no report is opened)…"
                      : "Testing: the shared PharmEvo Hub runner signs in to SAP with your user and signs out again (nothing is changed in SAP)…");
    setTimeout(() => { if (card.isConnected) refresh(); }, 5000);
  }
  card.append(actions, form, msg);
  return card;
}

// ------------------------------------------------------------------ My Profile
function signOutEverywhere() {
  const msg = h("div", { class: "error" });
  const btn = h("button", { class: "secondary danger", text: "Sign out all devices", onclick: async () => {
    if (!confirm("Sign out of PharmEvo Hub on every computer and phone, including this one?\n\nScheduled reports and the BAH Runner continue.")) return;
    btn.disabled = true; msg.textContent = "";
    try {
      await optionalRpc("push_unsubscribe", {}, 0);                         // no notifications either
      const r = await fetch(`${AUTH}/logout?scope=global`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${await token()}` } });
      if (!r.ok) throw new Error("The devices could not be signed out. Try again.");
      signOutLocal("You are signed out on all devices.");
    } catch (x) { msg.textContent = x instanceof TypeError ? OFFLINE : x.message; btn.disabled = false; }
  } });
  return h("div", { class: "card" }, h("h2", { text: "Signed-in devices" }),
    h("p", { class: "hint", text: "PharmEvo Hub asks you to sign in again after 12 hours without use and after 7 days. If you lost a phone or used a shared computer, sign out everywhere." }), btn, msg);
}
// Push notifications on this device (pwa.js). E-mail is always sent, whatever is chosen here.
function pushCard() {
  const body = h("div", {}), msg = h("div", { class: "error", role: "status" });
  const act = (text, cls, f) => h("button", { type: "button", class: cls, text, onclick: async (e) => {
    e.target.disabled = true; msg.className = "error"; msg.textContent = "";
    try { const done = await f(); await show(); if (typeof done === "string") { msg.className = "hint ok-text"; msg.textContent = done; } }
    catch (x) { msg.textContent = x instanceof TypeError ? OFFLINE : x.message; e.target.disabled = false; }
  } });
  async function show() {
    const s = await pwa.pushStatus(me.user_id);
    const hint = (text) => h("p", { class: "hint", text });
    body.replaceChildren(...({
      on: [hint("On for this device. You are told here when your access rights change."), h("div", { class: "actions" },
        act("Send a test", "secondary", async () => { await rpc("push_test"); return "Test sent. It arrives within about a minute."; }),
        act("Switch off", "secondary danger", () => pwa.pushOff()))],
      off: [hint("Off for this device. PharmEvo Hub can show a notification here when your access rights change. You always get the e-mail."),
        h("div", { class: "actions" }, act("Switch on", "primary", () => pwa.pushOn(me.user_id)))],
      blocked: [hint("Notifications are blocked for PharmEvo Hub in this browser. Allow them in the browser's site settings, then open this page again. You still get every e-mail.")],
      install: [hint("On iPhone and iPad, first add PharmEvo Hub to the Home Screen (iOS 16.4 or later) and open it from there. You still get every e-mail.")],
      unsupported: [hint("This browser cannot show PharmEvo Hub notifications. You still get every e-mail.")] })[s]);
  }
  show().catch((x) => { msg.textContent = x.message; });
  return h("div", { class: "card", id: "push-card" }, h("h2", { text: "Notifications on this device" }), body, msg);
}
async function profilePage() {
  const pushReady = pwa && pwa.pushStatus && await optionalRpc("push_public_key", {}, null).catch(() => null);   // null before migration 10100
  const [prof, reg, creds] = await Promise.all([
    api(`/profiles?select=full_name,email,role,status&id=eq.${me.user_id}`).then((r) => r[0] || {}),
    optionalRpc("my_registration_status", {}, null), myCredentialRows().catch(() => null)]);
  const p1 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const p2 = h("input", { type: "password", autocomplete: "new-password", minlength: "8", required: true });
  const err = h("div", { class: "error" });
  const btn = h("button", { class: "primary", text: "Change PharmEvo Hub password" });
  const pwForm = h("form", { class: "own", onsubmit: async (e) => {
    e.preventDefault(); err.className = "error"; err.textContent = "";
    const bad = p1.value !== p2.value ? "Passwords differ."
      : !PW_RULE(p1.value) ? PW_ERROR : "";                   // the same rule as Supabase Auth (app.js)
    if (bad) { err.textContent = bad; return; }
    btn.disabled = true;
    try {
      const r = await fetch(`${AUTH}/user`, { method: "PUT", headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" },
                                             body: JSON.stringify({ password: p1.value }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.msg || j.message || "The password was refused."); }
      err.className = "hint ok-text"; err.textContent = "PharmEvo Hub password changed.";
    } catch (x) { err.textContent = x.message; }
    finally { p1.value = p2.value = ""; btn.disabled = false; }
  } }, h("label", { class: "field" }, "New PharmEvo Hub password (min. 8, with upper- and lower-case letters, a digit and a symbol)", p1),
     h("label", { class: "field" }, "Repeat", p2), btn, err,
     h("p", { class: "hint", text: "This is your PharmEvo Hub portal password, not your SAP password. SAP passwords are managed under My Credentials." }));
  return [
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h2", { text: "Account" }), h("dl", { class: "dl" },
        h("dt", { text: "Name" }), h("dd", { text: prof.full_name || "—" }),
        h("dt", { text: "E-mail" }), h("dd", { text: prof.email || "—" }),
        h("dt", { text: "Role" }), h("dd", { text: ROLE_LABEL() }),
        h("dt", { text: "Status" }), h("dd", {}, badge(prof.status)),
        reg ? h("dt", { text: "Usage policy" }) : null,
        reg ? h("dd", { text: reg.terms_version ? `accepted (version ${reg.terms_version})` : "—" }) : null)),
      h("div", { class: "card" }, h("h2", { text: "SAP user IDs" }), creds && creds.length
        ? h("dl", { class: "dl" }, creds.flatMap((c) => [h("dt", { text: c.connection || "SAP" }),
            h("dd", {}, h("span", { class: "mono", text: c.sap_user_id || "not registered" }), " ", credBadge(c.credential_status))]))
        : h("div", { class: "empty", text: "Registered by the PharmEvo Hub administrator." }))),
    h("div", { class: "card" }, h("h2", { text: "PharmEvo Hub password" }), pwForm), pushReady ? pushCard() : null, signOutEverywhere()].filter(Boolean);
}

const ACCOUNT_VIEWS = { sap_credentials: sapCredentialsPage, profile: profilePage };
