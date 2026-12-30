// BAH portal - administrator pages for people onboarding and operations: Invitations, SAP Credentials (status only),
// VM Management, Runner Monitoring, System Jobs, Audit Logs, and the Employees page (invite, registration, status).
// Every action is authorised by the database / Edge Functions (bah.is_admin()); hiding a menu item is never the control.
// Loaded after account.js and before app.js; uses app.js helpers at call time only. No SAP password, sealed credential,
// runner token or job command is ever requested or shown here.
"use strict";

const NOT_YET = "Available once the shared-runner database update is applied.";
const notYet = () => [h("div", { class: "notice", text: NOT_YET })];
const fnPost = async (name, body) => {
  const r = await fetch(`${FN}/${name}`, { method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 207) throw new Error(j.message || j.error || `Request failed (${r.status})`);
  return j;
};
const isOnline = (t) => !!t && Date.now() - new Date(t).getTime() < 10 * 60000;
const ago = (t) => { if (!t) return "never"; const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const INVITE_BADGE = { pending: "pending", accepted: "registered", expired: "expired", revoked: "revoked" };
const kpiBox = (label, value, cls = "") => h("div", { class: `kpi ${cls}` }, h("div", { class: "label", text: label }), h("div", { class: "value", text: String(value) }));

// ------------------------------------------------------------------ Employees (replaces the earlier view)
function inviteEmployeeForm() {
  const name = inp("", { maxlength: "120", required: true, autocomplete: "off" });
  const email = inp("", { type: "email", required: true, autocomplete: "off", placeholder: "first.last@pharmevo.biz" });
  const code = inp("", { maxlength: "32", required: true, autocomplete: "off", placeholder: "employee code" });
  const out = h("div", {});
  const btn = h("button", { class: "primary", text: "Create account and send invitation" });
  const card = h("div", { class: "card" }, h("h2", { text: "Invite an employee" }));
  const form = h("form", { class: "own", onsubmit: async (e) => {
    e.preventDefault(); out.replaceChildren();
    const em = email.value.trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@pharmevo\.biz$/.test(em)) { out.append(h("div", { class: "error", text: "Use the official @pharmevo.biz address." })); return; }
    btn.disabled = true;
    try {
      const j = await fnPost("admin-create-user", { email: em, employee_code: code.value.trim(), full_name: name.value.trim() });
      form.reset();
      // the link returned by admin-create-user is never shown: the invitation e-mail below creates a new one, which
      // makes that one invalid
      let sent = false;
      try { await rpc("admin_send_invitation", { p_user: j.user_id }); sent = true; mailCall("send-now").catch(() => {}); }
      catch (x) { out.append(h("div", { class: "error", text: `Account created, but the invitation e-mail was not queued: ${x.message}. Use Send Invitation in the table below.` })); }
      if (sent) out.append(h("div", { class: "notice", text: `Account created for ${j.email} and an invitation e-mail is on its way to that address. The invitation stays open for 7 days; the link in the e-mail works once and expires 1 hour after sending (use Resend invitation if needed).` }));
      out.append(h("button", { type: "button", class: "secondary", text: "Show in list", onclick: () => render() }));
    } catch (x) { out.append(h("div", { class: "error", text: `Not created: ${x.message}` })); }
    finally { btn.disabled = false; }
  } }, field("Full name", name), field("Official e-mail", email), field("Employee code", code), btn,
     h("p", { class: "hint", text: "New accounts are always employees. Register their SAP user ID afterwards in the table below." }));
  card.append(form, out);
  return card;
}

async function adminPeopleV2() {
  const [people, ids, runners, conn, invs, creds] = await Promise.all([
    api("/profiles?select=id,full_name,email,employee_code,role,status,registered_at,terms_version&order=full_name")
      .catch(() => api("/profiles?select=id,full_name,email,employee_code,role,status&order=full_name")),   // before the update
    api("/sap_identities?select=employee_id,sap_user_id,status,credential_configured,last_result"),
    api("/runners?select=id,employee_id,name,status,mode,last_seen_at,live_permitted,version&order=registered_at.desc"),
    api("/app_connections?select=id&code=eq.sap_prd"),
    optionalRpc("admin_invitations", {}, null), optionalRpc("admin_sap_credential_overview", {}, null)]);
  const invState = await optionalRpc("admin_invitation_status", {}, null);
  const latestInv = (pid) => (invs || []).find((v) => v.user_id === pid);
  const showForm = h("button", { class: "primary", text: "Invite employee", onclick: () => { formSlot.hidden = !formSlot.hidden; } });
  const formSlot = h("div", { hidden: true }, inviteEmployeeForm());
  const statusBtn = (p) => p.id === me.user_id ? null : h("button", { class: "link", text: p.status === "active" ? "deactivate" : "activate",
    onclick: async () => {
      const to = p.status === "active" ? "inactive" : "active";
      const reason = prompt(`${to === "inactive" ? "Deactivate" : "Activate"} ${p.full_name}? ${to === "inactive" ? "They can no longer sign in or submit jobs." : ""}\nReason (min. 3 characters):`);
      if (!reason) return;
      try { await fnPost("admin-set-status", { user_id: p.id, status: to, reason }); render(); } catch (x) { alert(x.message); }
    } });
  const signOutBtn = (p) => p.id === me.user_id ? null : h("button", { class: "link", text: "sign out all devices", onclick: async () => {   // own devices: My Profile
    const reason = prompt(`Sign ${p.full_name} out of PharmEvo Hub on all devices? They can sign in again; reports and the runner continue.\nReason (min. 3 characters):`);
    if (!reason) return;
    try { const n = await rpc("admin_sign_out_user", { p_user: p.id, p_reason: reason });
          alert(n ? `${p.full_name} was signed out of ${n} session(s).` : `${p.full_name} was not signed in anywhere.`); }
    catch (x) { alert(x.message); }
  } });
  const regCell = (p) => {
    if (invs === null) return "—";                                       // before the update: no registration step
    const v = latestInv(p.id);
    if (p.registered_at || !v || v.status === "accepted") return h("span", { class: "badge ok", text: "registered" });
    return h("div", {}, h("span", { class: `badge ${v.status === "pending" ? "info" : "bad"}`, text: INVITE_BADGE[v.status] || v.status }),
      v.status === "pending" ? h("div", { class: "muted", text: `until ${fmt(v.expires_at)}` }) : null);
  };
  const sapCell = (p) => {
    const i = ids.find((x) => x.employee_id === p.id);
    const c = (creds || []).find((x) => x.employee_id === p.id && x.sap_user_id);
    const pwBadge = c && c.credential_status !== "not_configured" ? credBadge(c.credential_status)
      : i ? badge(i.credential_configured ? "password on PC" : "no password on PC") : null;
    return h("div", {}, i ? `${i.sap_user_id} ` : "—", pwBadge,
      h("button", { class: "link", text: "change", onclick: async () => {
        const v = prompt(`SAP user ID for ${p.full_name} (ID only - never the password):`, i ? i.sap_user_id : "");
        if (!v) return;
        try { await upsert("sap_identities", { employee_id: p.id, connection_id: conn[0].id, sap_user_id: v.trim().toUpperCase(),
                                                status: "active", updated_by: me.user_id }, "employee_id,connection_id"); render(); }
        catch (x) { alert(x.message); } } }));
  };
  const runnerCell = (p) => {
    const r = runners.find((x) => x.employee_id === p.id && x.status === "active");
    if (r) return h("div", {}, `${r.name} `, r.mode === "shared" ? badge("shared") : null, " ",
      badge(isOnline(r.last_seen_at) ? (r.live_permitted ? "online · live allowed" : "online") : "offline"),
      h("div", { class: "muted", text: `last seen ${fmt(r.last_seen_at)}` }),
      h("button", { class: "link", text: "revoke", onclick: async () => {
        const reason = prompt(`Revoke runner ${r.name}? Reason:`); if (!reason) return;
        try { await api("/rpc/admin_revoke_runner", { method: "POST", body: JSON.stringify({ p_runner: r.id, p_reason: reason }) }); render(); }
        catch (x) { alert(x.message); } } }));
    const c = (creds || []).find((x) => x.employee_id === p.id && x.credential_status === "configured");
    if (c) return h("span", { class: "muted", text: "uses the shared runner" });
    return h("button", { class: "secondary", text: "Registration code", disabled: p.status !== "active", onclick: async () => {
      try { const code = await api("/rpc/admin_issue_runner_code", { method: "POST", body: JSON.stringify({ p_employee: p.id, p_valid_minutes: 60 }) });
            prompt(`One-time code for ${p.full_name} (valid 60 min). On their PC run:\npython -m bah_runner.agent cloud-register --code <code> --email ${p.email}`, code); }
      catch (x) { alert(x.message); } } });
  };
  return { actions: [showForm], content: [formSlot, ...table([
    ["Person", (p) => h("div", {}, h("strong", { text: p.full_name }), h("div", { class: "muted", text: `${p.email} · ${p.employee_code} · ${p.role}` }))],
    ["Account", (p) => h("div", {}, badge(p.status), " ", statusBtn(p), " ", signOutBtn(p))],
    ["Registration", regCell],
    ["Invitation", (p) => p.id === me.user_id ? h("span", { class: "muted", text: "you" }) : inviteControl(p, (invState || []).find((x) => x.user_id === p.id))],
    ["SAP user", sapCell],
    ["Runner", runnerCell]], people, "No accounts.")] };
}

// ------------------------------------------------------------------ Invitations
async function adminInvitations() {
  const rows = await optionalRpc("admin_invitations", {}, null);
  if (rows === null) return notYet();
  const n = (s) => rows.filter((v) => v.status === s).length;
  return [
    h("div", { class: "card" }, h("h2", { text: "Invitations" }), h("div", { class: "kpis" },
      kpiBox("Pending", n("pending"), "warn"), kpiBox("Registered", n("accepted"), "ok"), kpiBox("Expired", n("expired"), "bad"), kpiBox("Revoked", n("revoked")))),
    h("div", { class: "notice", text: "Create accounts under Users → Invite employee. Resend invitation e-mails a new single-use setup link (valid 1 hour) to the employee's registered address and extends the invitation by 7 days." }),
    ...table([
      ["Person", (v) => h("div", {}, h("strong", { text: v.full_name }), h("div", { class: "muted", text: v.email }))],
      ["Status", (v) => h("span", { class: `badge ${v.status === "accepted" ? "ok" : v.status === "pending" ? "info" : "bad"}`, text: INVITE_BADGE[v.status] || v.status })],
      ["Invited", (v) => h("div", {}, fmt(v.created_at), h("div", { class: "muted", text: v.invited_by ? `by ${v.invited_by}` : "" }))],
      ["Last sent", (v) => h("div", {}, fmt(v.last_sent_at), h("div", { class: "muted", text: `${v.send_count} time(s)` }))],
      ["Expires / closed", (v) => v.status === "accepted" ? `registered ${fmt(v.accepted_at)}` : v.status === "revoked" ? `revoked ${fmt(v.revoked_at)}` : fmt(v.expires_at)],
      ["", (v) => {
        if (v.status === "accepted" || v.status === "revoked") return null;
        const msg = h("div", { class: "hint" });
        // e-mails a new invitation (see sendInvitation in admin.js); the link is never shown here
        const resend = h("button", { class: "secondary small", text: "Resend invitation", onclick: async () => {
          resend.disabled = true; msg.className = "hint"; msg.textContent = "Sending…";
          try { if (await sendInvitation({ id: v.user_id, full_name: v.full_name, email: v.email })) { msg.textContent = "Invitation queued."; setTimeout(render, 800); } else msg.textContent = ""; }
          catch (x) { msg.className = "error"; msg.textContent = `Not sent: ${x.message}`; }
          finally { resend.disabled = false; }
        } });
        const revoke = v.status === "pending" ? h("button", { class: "secondary small danger", text: "Revoke", onclick: async () => {
          if (!confirm(`Revoke the invitation for ${v.full_name}?\n\nThe account is deactivated, so the link and any password set with it stop working.`)) return;
          try { await rpc("admin_revoke_invitation", { p_invitation: v.id }); render(); } catch (x) { msg.className = "error"; msg.textContent = x.message; }
        } }) : null;
        return h("div", {}, h("div", { class: "actions" }, resend, revoke), msg);
      }]], rows, "No invitations yet.")];
}

// ------------------------------------------------------------------ SAP Credentials (status only)
async function adminCredentials() {
  const rows = await optionalRpc("admin_sap_credential_overview", {}, null);
  if (rows === null) return notYet();
  const n = (s) => rows.filter((r) => r.credential_status === s).length;
  return [
    h("div", { class: "card" }, h("h2", { text: "Saved SAP passwords" }), h("div", { class: "kpis" },
      kpiBox("Saved", n("configured"), "ok"), kpiBox("Re-enter required", n("reenter"), "bad"), kpiBox("Not saved", n("not_configured"), "warn"),
      kpiBox("Last test failed", rows.filter((r) => r.credential_status === "configured" && r.last_test_result && r.last_test_result !== "ok").length, "bad"))),
    h("div", { class: "notice", text: "Status only. Passwords are encrypted in each employee's browser for the shared PharmEvo Hub runner; nobody - including administrators - can read or reset them here. Employees manage their own under My SAP Credentials." }),
    ...table([
      ["Employee", (r) => r.full_name],
      ["Connection", (r) => r.connection || "—"],
      ["SAP user ID", (r) => h("span", { class: "mono", text: r.sap_user_id || "—" })],
      ["SAP user", (r) => badge(r.identity_status || "—")],
      ["Password", (r) => credBadge(r.credential_status)],
      ["Saved", (r) => fmt(r.updated_at)],
      ["Connection test", (r) => r.test_pending ? badge("pending") : h("div", {}, testBadge(r.credential_status === "configured" ? r.last_test_result : null),
        r.credential_status === "configured" && r.last_test_at ? h("div", { class: "muted", text: fmt(r.last_test_at) }) : null)]],
      rows, "No SAP user IDs are registered yet.")];
}

// ------------------------------------------------------------------ VM Management
function vmForm(vm, runners, done) {
  const name = inp(vm ? vm.name : "", { required: true, maxlength: "63" });
  const ip = inp(vm ? vm.ip_address || "" : "", { placeholder: "e.g. 10.0.8.25" });
  const acct = inp(vm ? vm.windows_account || "" : "", { maxlength: "64", placeholder: "Windows account the runner runs as (name only)" });
  const notes = h("textarea", { rows: "3", maxlength: "500" }); notes.value = vm ? vm.notes || "" : "";
  const runner = sel(vm ? vm.runner_id || "" : "", [["", "— none —"], ...runners.map((r) => [r.id, `${r.name}${r.mode === "shared" ? " (shared)" : ""}`])]);
  const err = h("div", { class: "error" });
  const save = h("button", { class: "primary", text: vm ? "Save VM" : "Add VM" });
  return h("form", { class: "own", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try { await rpc("admin_update_vm_host", { p_id: vm ? vm.id : null, p_name: name.value.trim(), p_ip: ip.value.trim(), p_runner: runner.value || null,
                                             p_windows_account: acct.value.trim(), p_notes: notes.value.trim() }); done(); }
    catch (x) { err.textContent = x.message; save.disabled = false; }
  } }, field("VM name", name), field("IP address", ip), field("PharmEvo Hub runner on this VM", runner), field("Windows account", acct),
     field("Notes", notes), h("p", { class: "hint", text: "No Windows or SAP password is stored: the runner only makes outbound HTTPS calls." }),
     h("div", { class: "actions" }, save, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: done })), err);
}

async function adminVms() {
  const [vms, runners] = await Promise.all([optionalRpc("admin_vm_overview", {}, null),
    api("/runners?select=id,name,mode,status&status=eq.active&order=name")]);
  if (vms === null) return notYet();
  const add = h("button", { class: "primary", text: "Add VM", onclick: () => { slot.replaceChildren(h("div", { class: "card" }, h("h2", { text: "Add VM" }), vmForm(null, runners, () => render()))); } });
  const slot = h("div", {});
  const modeBtn = (v) => {
    if (!v.runner_id || v.runner_status !== "active") return null;
    const toShared = v.runner_mode !== "shared";
    return h("button", { class: toShared ? "primary" : "secondary danger", text: toShared ? "Make this the shared runner" : "Switch to personal runner",
      onclick: async () => {
        const warn = toShared ? `Make ${v.runner_name} the shared PharmEvo Hub runner?\n\nEmployees can then save their SAP passwords for it, and it runs their reports with their own SAP users.`
          : `Switch ${v.runner_name} back to a personal runner?\n\nEvery SAP password saved for it becomes unusable: employees must save it again when a shared runner is available.`;
        if (!confirm(warn)) return;
        try { await rpc("admin_set_execution_mode", { p_runner: v.runner_id, p_mode: toShared ? "shared" : "personal" }); render(); } catch (x) { alert(x.message); }
      } });
  };
  const cards = vms.map((v) => {
    const card = h("div", { class: "card" });
    const edit = h("button", { class: "secondary", text: "Edit", onclick: () => card.replaceChildren(h("h2", { text: `Edit ${v.name}` }), vmForm(v, runners, () => render())) });
    card.append(h("h2", { text: v.name }),
      h("dl", { class: "dl" },
        h("dt", { text: "IP address" }), h("dd", { class: "mono", text: v.ip_address || "—" }),
        h("dt", { text: "Windows account" }), h("dd", { text: v.windows_account || "—" }),
        h("dt", { text: "Notes" }), h("dd", { class: "prewrap", text: v.notes || "—" }),
        h("dt", { text: "Updated" }), h("dd", { text: fmt(v.updated_at) }),
        h("dt", { text: "Runner" }), h("dd", {}, v.runner_name || "— none —", " ", v.runner_mode ? badge(v.runner_mode) : null, " ", v.runner_status && v.runner_status !== "active" ? badge(v.runner_status) : null),
        h("dt", { text: "Status" }), h("dd", {}, v.runner_id ? badge(v.online ? (v.live_permitted ? "online · live allowed" : "online") : "offline") : "—"),
        h("dt", { text: "Last heartbeat" }), h("dd", { text: v.last_heartbeat ? `${fmt(v.last_heartbeat)} (${ago(v.last_heartbeat)})` : "—" }),
        h("dt", { text: "Version" }), h("dd", { text: v.runner_version || "—" }),
        h("dt", { text: "Sealing key" }), h("dd", {}, v.seal_key_configured ? h("span", {}, badge("available"), h("span", { class: "mono", text: ` ${v.seal_key_id}` }), h("div", { class: "muted", text: `since ${fmt(v.seal_key_at)}` }))
                                                       : v.runner_mode === "shared" ? badge("not published yet") : "—"),
        h("dt", { text: "Saved SAP passwords" }), h("dd", { text: v.runner_mode === "shared" ? String(v.sealed_credentials) : "—" }),
        h("dt", { text: "Last successful job" }), h("dd", { text: fmt(v.last_successful_job) })),
      h("div", { class: "actions" }, edit, modeBtn(v)));
    return card;
  });
  return { actions: [add], content: [slot, ...(cards.length ? cards : [h("div", { class: "empty", text: "No VM registered yet." })])] };
}

// ------------------------------------------------------------------ System Jobs
async function adminSystemJobs() {
  const s = await optionalRpc("admin_system_jobs", {}, null);
  if (s === null) return notYet();
  const q = (title, items) => h("div", { class: "card" }, h("h2", { text: title }), h("div", { class: "kpis" }, ...items));
  const oldest = (t) => (t ? `oldest ${ago(t)}` : "none waiting");
  const refresh = h("button", { class: "secondary", text: "Refresh", onclick: () => render() });
  return { actions: [refresh], content: [
    h("div", { class: "card" }, h("h2", { text: "Scheduled database jobs" }), ...table([
      ["Job", (j) => h("strong", { text: j.name })],
      ["Schedule", (j) => h("span", { class: "mono", text: j.schedule })],
      ["Enabled", (j) => badge(j.active ? "enabled" : "not enabled")],
      ["Last run", (j) => h("div", {}, j.last_status ? badge(j.last_status) : "—", ` ${j.last_start ? ago(j.last_start) : ""}`,
        j.last_error ? h("div", { class: "muted", text: j.last_error }) : null)],
      ["Last 24 h", (j) => `${j.runs_24h} runs · ${j.failed_24h} failed`]], s.cron || [], "No scheduled jobs.")),
    h("div", { class: "grid2" },
      q("Report runs", [kpiBox("Queued", s.runs.pending + s.runs.waiting_retry, "warn"), kpiBox("Running", s.runs.running),
        kpiBox("Lease overdue", s.runs.lease_overdue, s.runs.lease_overdue ? "bad" : "ok"),
        kpiBox("Succeeded 24 h", s.runs.succeeded_24h, "ok"), kpiBox("Failed 24 h", s.runs.failed_24h, "bad")]),
      q("Report e-mails", [kpiBox("Queued", s.emails.queued + s.emails.sending, "warn"), kpiBox("Sent 24 h", s.emails.sent_24h, "ok"),
        kpiBox("Failed 24 h", s.emails.failed_24h, "bad")])),
    h("div", { class: "grid2" },
      q("SAP connection tests", [kpiBox("Queued", s.connection_tests.queued, "warn"), kpiBox("Running", s.connection_tests.running),
        kpiBox("Done 24 h", s.connection_tests.done_24h, "ok"), kpiBox("Expired 24 h", s.connection_tests.expired_24h, "bad")]),
      q("Runners", [kpiBox("Active", s.runners.active), kpiBox("Online", s.runners.online, "ok"),
        kpiBox("Shared runner", s.runners.shared_online ? "online" : "offline", s.runners.shared_online ? "ok" : "bad")])),
    h("p", { class: "hint", text: `Oldest queued run: ${oldest(s.runs.oldest_pending_due)} · oldest queued e-mail: ${oldest(s.emails.oldest_queued)} · checked ${fmt(s.checked_at)}.` })] };
}

// ------------------------------------------------------------------ Audit Logs
const AUDIT_ENTITIES = ["sap_credential", "sap_connection_test", "invitation", "registration", "setup_link_issued", "user_status",
  "profiles", "vm_hosts", "runner_mode", "runner_seal_key", "runners", "tasks", "report_templates", "settings", "runner_releases"];
async function adminAudit() {
  const entity = sel("", [["", "All entries"], ...AUDIT_ENTITIES.map((e) => [e, e.replaceAll("_", " ")])]);
  const actorSel = h("select", {});
  const from = h("input", { type: "date" });
  const list = h("div", {});
  const people = await api("/profiles?select=id,full_name&order=full_name");
  actorSel.append(h("option", { value: "", text: "Anyone" }), h("option", { value: "system", text: "System (runner, scheduler)" }),
    ...people.map((p) => h("option", { value: p.id, text: p.full_name })));
  const who = (id) => (id ? (people.find((p) => p.id === id) || {}).full_name || id.slice(0, 8) : "system");
  let before = null;
  const load = async (append) => {
    let q = "/audit_log?select=id,at,actor,action,entity,entity_id,before,after&order=id.desc&limit=100";
    if (entity.value) q += `&entity=eq.${encodeURIComponent(entity.value)}`;
    if (actorSel.value === "system") q += "&actor=is.null"; else if (actorSel.value) q += `&actor=eq.${actorSel.value}`;
    if (from.value) q += `&at=gte.${from.value}T00:00:00Z`;
    if (append && before) q += `&id=lt.${before}`;
    const rows = await api(q);
    before = rows.length ? rows[rows.length - 1].id : before;
    const detail = (r) => (r.before || r.after) ? h("details", {}, h("summary", { text: "details" }),
      h("pre", { class: "prewrap mono", text: JSON.stringify({ before: r.before || undefined, after: r.after || undefined }, null, 1) })) : "—";
    const t = table([["When", (r) => fmt(r.at)], ["Who", (r) => who(r.actor)], ["Action", (r) => r.action],
                     ["What", (r) => h("div", {}, h("strong", { text: r.entity.replaceAll("_", " ") }), r.entity_id ? h("div", { class: "muted mono", text: r.entity_id }) : null)],
                     ["Details", detail]], rows, append ? "No older entries." : "No entries match.");
    if (append) list.append(...t); else list.replaceChildren(...t);
    more.hidden = rows.length < 100;
  };
  const more = h("button", { class: "secondary", text: "Load older", hidden: true, onclick: () => load(true).catch((x) => alert(x.message)) });
  const apply = () => { before = null; load(false).catch((x) => list.replaceChildren(h("div", { class: "notice warn", text: x.message }))); };
  [entity, actorSel, from].forEach((x) => x.addEventListener("change", apply));
  await load(false);
  return [h("div", { class: "card" }, h("div", { class: "grid" }, field("Entry type", entity), field("Who", actorSel), field("From date", from)),
            h("p", { class: "hint", text: "Read-only. Audit entries never contain passwords, sealed credentials or tokens." })), list, more];
}

// ------------------------------------------------------------------ Dynamic Reports (several SAP reports, matched on the runner)
// Same model as static reports. A dynamic report DEFINITION (bah.dynamic_reports: SAP sources, matching, output
// columns) is managed under Administrator > Dynamic Reports and versioned; the TASKS that schedule it (schedule,
// assignees, e-mail) are managed under Tasks and reference the definition (tasks.dynamic_report_id / _version). Each
// task keeps its own copy of the definition in task_configs - runs read only that copy, so editing a definition
// changes a task's runs only when that version is applied to the task. Definitions are checked by the database on
// save (bah.dynamic_config_problems) and again by the runner (1.1.0+) before any SAP contact. Scheduled runs start
// only after an administrator opts the task in under Settings > Scheduled reports.
const DYN_TYPES = [["text", "Text"], ["date", "Date"], ["number", "Amount (number)"], ["integer", "Whole number"]];
const dynSources = (c) => (((c || {}).dynamic || {}).sources || []);
const dynSourceText = (c) => dynSources(c).map((s) => `${s.tcode}${s.variant ? ` (${s.variant})` : ""}`).join(" + ") || "—";
// required columns as text, one per line: "Name" or "Name | alias | alias"
const reqToText = (req) => (req || []).map((r) => (typeof r === "string" ? r : [r.name, ...(r.aliases || [])].join(" | "))).join("\n");
const textToReq = (t) => String(t || "").split(/\r?\n/).map((l) => l.split("|").map((x) => x.trim()).filter(Boolean)).filter((p) => p.length)
  .map(([name, ...aliases]) => (aliases.length ? { name, aliases } : name));
const reqNames = (s) => textToReq(s.req.value).map((r) => (typeof r === "string" ? r : r.name));
const dynName = (d) => (d && (d.description || d.name)) || "";
// The configuration a task copies from a definition; the report name in e-mails / workbook names is the definition's.
const dynConfigForTask = (d) => ({ ...(d.config || {}), report_name: dynName(d) });
const dynBlankConfig = () => ({ report_kind: "dynamic", date_rule: "none", date_fields: [], output: { filename_pattern: "{ReportName}" },
  dynamic: { version: 1, sources: [
    { key: "src1", tcode: "", variant: "", role: "primary", row_key_column: "", required_columns: [] },
    { key: "src2", tcode: "", variant: "", role: "lookup", row_key_column: "", required_columns: [] }],
    extract: { name: "po", source: "src1", column: "", prefix: "", separator: "-", length: 10, missing_value: "Missing" },
    match: { value: "po", lookup: "src2", column: "", length: 10, combine: "distinct_comma" },
    aging: { column: "" }, columns: [], sort: [] } });

async function adminDynamicReports() {
  const [defs, tasks] = await Promise.all([
    api("/dynamic_reports?select=id,name,description,version,status,config&order=name"),
    api("/tasks?select=id,name,status,dynamic_report_id,dynamic_report_version&report_kind=eq.dynamic&order=name")]);
  const usedBy = (d) => tasks.filter((t) => t.dynamic_report_id === d.id && visibleTask(t.id));
  return { actions: [h("button", { class: "primary", text: "New dynamic report", onclick: () => editDynamicReport(null) })],
    content: table([["Report", (d) => h("strong", { text: dynName(d) })],
              ["SAP reports", (d) => dynSourceText(d.config)],
              ["Output columns", (d) => String((((d.config || {}).dynamic || {}).columns || []).length)],
              ["Version", (d) => String(d.version)],
              ["Scheduled by (Tasks)", (d) => { const u = usedBy(d);
                return u.length ? u.map((t) => `${t.name}${t.dynamic_report_version < d.version ? ` (uses version ${t.dynamic_report_version})` : ""}`).join(", ")
                                : "Not scheduled yet"; }],
              ["Status", (d) => badge(d.status)],
              ["", (d) => h("div", { class: "actions" }, h("button", { class: "small", text: "Edit", onclick: () => editDynamicReport(d.id) }))]],
             defs, "No dynamic reports yet - create the first one.") };
}

// ---- dynamic report DEFINITION editor (no schedule, assignees or e-mail: those belong to the task)
async function editDynamicReport(id) {
  let def = { name: "", description: "", status: "active", version: 0, config: dynBlankConfig() };
  let users = [];
  if (id) {
    def = (await api(`/dynamic_reports?select=*&id=eq.${id}`))[0];
    users = (await api(`/tasks?select=id,name,dynamic_report_version&dynamic_report_id=eq.${id}&order=name`));
  }
  const cfg = def.config, d = cfg.dynamic;
  const f = {
    desc: inp(dynName(def), { maxlength: "120", required: true, placeholder: "e.g. LC Margin Held" }),
    status: sel(def.status, [["active", "Active"], ["inactive", "Inactive"]]),
    apply: chk(true),
    xname: inp(d.extract.name, { maxlength: "20" }), xcol: inp(d.extract.column, { maxlength: "80" }),
    xprefix: inp(d.extract.prefix, { maxlength: "10", placeholder: "e.g. 32" }), xsep: inp(d.extract.separator, { maxlength: "3" }),
    xlen: inp(d.extract.length, { type: "number", min: "4", max: "20" }), xmiss: inp(d.extract.missing_value, { maxlength: "20" }),
    mlookup: inp(d.match.lookup, { maxlength: "20" }), mcol: inp(d.match.column, { maxlength: "80" }),
    agecol: inp((d.aging || {}).column, { maxlength: "80" }),
  };
  // Options this form does not show (runner 1.2.5+: classification, RE-only rows, several separators, unmatched
  // lookups, "Missing" text, decimals / Total ...) are KEPT exactly as saved - build() starts from the saved definition.
  const kept = [];
  const k = d.classify;
  if (k) kept.push(`classification by ${k.by}: ${k.keep === "mixed_types" ? "groups with more than one type" : "the remaining groups"}` +
                   (k.only ? `, ${k.by} ${k.only.join(" / ")} rows only` : ""));
  if (d.extract.separators) kept.push(`separators ${d.extract.separators.join(" ")}`);
  if (d.extract.plain) kept.push("also the unseparated full-length value");
  if (d.extract.on_ambiguous === "invalid") kept.push("a text with two different values gives no value");
  if ((d.aging || {}).if_invalid === "blank") kept.push("aging left blank when its date is empty or not a date");
  if (d.match.on_missing === "unmatched") kept.push(`values not in the lookup report are ${d.match.unmatched_rows === "exclude" ? "left out" : "kept"}`);
  for (const c of d.columns) {
    const x = [c.if_unmatched ? `"${c.if_unmatched}" when not found` : "", c.decimals !== undefined ? `${c.decimals} decimals` : "", c.total ? "Total row" : "",
               c.if_invalid === "blank" ? "blank when empty or not a date" : ""].filter(Boolean);
    if (x.length) kept.push(`${c.heading}: ${x.join(", ")}`);
  }

  // ---- SAP source reports (first = primary: one output row per row; the others are lookups)
  const srcBox = h("div", {});
  const sources = [];
  const addSource = (s) => {
    const x = { key: inp(s.key, { maxlength: "20", placeholder: "e.g. fbl3n" }), tcode: inp(s.tcode, { maxlength: "30", placeholder: "e.g. FBL3N" }),
      variant: inp(s.variant || "", { maxlength: "40", placeholder: "e.g. /LC_Margin (empty = none)" }),
      rowkey: inp(s.row_key_column, { maxlength: "80", placeholder: "column that every real row has" }),
      req: h("textarea", { rows: "6", class: "mono", placeholder: "One column per line. Optional other names: Name | other name" }) };
    x.req.value = reqToText(s.required_columns);
    x.card = h("div", { class: "fieldset" });
    const drawCard = () => {
      const primary = sources.indexOf(x) === 0;
      x.card.replaceChildren(h("div", { class: "card-head" }, h("strong", { text: primary ? "Primary report (one output row per row)" : "Lookup report (matched by the extracted value)" }),
        primary || sources.length <= 2 ? null : h("button", { type: "button", class: "small secondary", text: "Remove", onclick: () => { sources.splice(sources.indexOf(x), 1); drawSources(); } })),
        h("div", { class: "grid-3" }, field("Source key", x.key, "Short name used in the mappings below"), field("T-code", x.tcode), field("Variant", x.variant, "Its layout must show every required column")),
        h("div", { class: "grid-2" }, field("Required columns", x.req, "Checked in the SAP layout BEFORE extraction; a missing one stops the run and notifies the employee and administrators."),
          field("Row key column", x.rowkey, "Rows without a value here are SAP total/blank lines and are left out")));
    };
    x.draw = drawCard;
    sources.push(x);
  };
  const drawSources = () => { sources.forEach((x) => x.draw()); srcBox.replaceChildren(...sources.map((x) => x.card)); };
  d.sources.forEach(addSource);
  drawSources();
  const addSrcBtn = h("button", { type: "button", class: "secondary", text: "Add lookup report", onclick: () => {
    if (sources.length >= 5) return; addSource({ key: `src${sources.length + 1}`, tcode: "", variant: "", role: "lookup", row_key_column: "", required_columns: [] }); drawSources(); } });

  // ---- output columns (exact order) + sort
  const outBody = h("tbody", {});
  const outRows = [];
  const valueOptions = () => {
    const opts = [[`extract:${f.xname.value.trim() || "po"}`, `Extracted value (${f.xname.value.trim() || "po"})`], ["aging", "Aging in days (execution date - aging date column)"]];
    for (const s of sources) for (const n of reqNames(s)) opts.push([`${s.key.value.trim()}:${n}`, `${s.tcode.value.trim() || s.key.value.trim()}: ${n}`]);
    return opts;
  };
  const addOut = (c) => {
    const { heading: _h, value: _v, type: _t, ...extra } = c;          // decimals, total, if_unmatched ... kept on save
    const r = { heading: inp(c.heading, { maxlength: "80" }), value: h("select", {}), type: sel(c.type || "text", DYN_TYPES), saved: c.value, extra };
    r.tr = h("tr", {}, h("td", {}, r.heading), h("td", {}, r.value), h("td", {}, r.type),
      h("td", {}, h("div", { class: "actions" },
        h("button", { type: "button", class: "small secondary", text: "↑", "aria-label": "Move up", onclick: () => { const i = outRows.indexOf(r); if (i > 0) { outRows.splice(i - 1, 0, outRows.splice(i, 1)[0]); drawOut(); } } }),
        h("button", { type: "button", class: "small secondary", text: "↓", "aria-label": "Move down", onclick: () => { const i = outRows.indexOf(r); if (i < outRows.length - 1) { outRows.splice(i + 1, 0, outRows.splice(i, 1)[0]); drawOut(); } } }),
        h("button", { type: "button", class: "small secondary", text: "Remove", onclick: () => { outRows.splice(outRows.indexOf(r), 1); drawOut(); } }))));
    outRows.push(r);
  };
  const drawOut = () => {
    const opts = valueOptions();
    for (const r of outRows) {
      const cur = r.value.value || r.saved;
      r.value.replaceChildren(...opts.map(([v, l]) => h("option", { value: v, text: l })),
        ...(cur && !opts.some(([v]) => v === cur) ? [h("option", { value: cur, text: `${cur} (not a required column)` })] : []));
      r.value.value = cur || opts[0][0];
    }
    outBody.replaceChildren(...outRows.map((r) => r.tr));
    const curSort = sortWanted !== null ? sortWanted : f.sortcol.value;     // saved sort on the first draw, then the choice
    sortWanted = null;
    f.sortcol.replaceChildren(h("option", { value: "", text: "SAP order (no sorting)" }), ...outRows.map((r) => h("option", { value: r.heading.value.trim(), text: r.heading.value.trim() || "(no heading)" })));
    f.sortcol.value = outRows.some((r) => r.heading.value.trim() === curSort) ? curSort : "";
  };
  f.sortcol = h("select", {});
  let sortWanted = ((d.sort || [])[0] || {}).heading || "";
  f.sortdir = sel(((d.sort || [])[0] || {}).direction || "desc", [["desc", "Descending (highest first)"], ["asc", "Ascending"]]);
  d.columns.forEach(addOut);
  drawOut();
  const refresh = h("button", { type: "button", class: "secondary", text: "Refresh column choices", onclick: drawOut });
  const addOutBtn = h("button", { type: "button", class: "secondary", text: "Add output column", onclick: () => { addOut({ heading: "", value: "", type: "text" }); drawOut(); } });

  const build = () => {
    const srcs = sources.map((x, i) => ({ key: x.key.value.trim(), tcode: x.tcode.value.trim().toUpperCase(), variant: x.variant.value.trim(),
      role: i === 0 ? "primary" : "lookup", row_key_column: x.rowkey.value.trim(), required_columns: textToReq(x.req.value) }));
    const len = Number(f.xlen.value);
    // start from the saved definition so options the form does not show are kept; the form's fields override
    const extract = { ...d.extract, name: f.xname.value.trim(), source: srcs[0].key, column: f.xcol.value.trim(),
                      prefix: f.xprefix.value.trim(), separator: f.xsep.value, length: len, missing_value: f.xmiss.value.trim() || "Missing" };
    if (!extract.separator && extract.separators) delete extract.separator;            // "separators" is used instead
    const dyn = { ...d, version: 1, sources: srcs, extract,
      match: { ...d.match, value: f.xname.value.trim(), lookup: f.mlookup.value.trim(), column: f.mcol.value.trim(), length: len, combine: "distinct_comma" },
      aging: { ...d.aging, column: f.agecol.value.trim() },     // keeps if_invalid "blank" (runner 1.2.8)
      columns: outRows.map((r) => {
        const type = r.value.value === "aging" ? "integer" : r.type.value;
        const extra = { ...r.extra };
        if (type !== "number") { delete extra.decimals; delete extra.total; }             // number-only options
        if (type !== "text") delete extra.if_unmatched;                                    // text-only option
        if (type !== "date") delete extra.if_invalid;                                      // date-only option (1.2.8)
        return { heading: r.heading.value.trim(), value: r.value.value, ...(type !== "text" ? { type } : {}), ...extra }; }),
      sort: f.sortcol.value ? [{ heading: f.sortcol.value, direction: f.sortdir.value }] : [] };
    if (!dyn.aging.column) delete dyn.aging;                   // no aging rule (runner 1.2.6+)
    const config = { ...cfg, tcode: srcs[0].tcode, report_kind: "dynamic", report_name: f.desc.value.trim(), date_rule: "none", date_fields: [],
      dynamic: dyn };
    delete config.variant;                                    // never a top-level variant (older runners)
    return config;
  };
  const preview = h("pre", { class: "prewrap mono" });
  const showJson = h("details", { class: "subsection", ontoggle: () => { preview.textContent = JSON.stringify(build(), null, 1); } },
    h("summary", { text: "Definition as saved (read-only)" }), preview);

  const err = h("div", { class: "err" });
  const save = h("button", { class: "primary", text: id ? "Save new version" : "Create dynamic report" });
  const applyRow = users.length ? h("div", { class: "span-2" },
    field(`Apply this version to the ${users.length} task(s) that schedule this report now (${users.map((u) => u.name).join(", ")})`, f.apply,
          "Ticked: their next runs use this version. Unticked: each task keeps its current copy until you choose the new version in the task.")) : null;
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      const desc = f.desc.value.trim();
      if (!desc) throw new Error("Report name is required.");
      const config = build();
      const problems = await api("/rpc/dynamic_config_problems", { method: "POST", body: JSON.stringify({ p_config: config }) });
      if (problems && problems.length) throw new Error("Please correct the definition: " + problems.join("; "));
      const row = { name: desc, description: desc, config, status: f.status.value };
      const saved = id
        ? (await api(`/dynamic_reports?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ ...row, version: def.version + 1 }), headers: { prefer: "return=representation" } }))[0]
        : (await api("/dynamic_reports", { method: "POST", body: JSON.stringify({ ...row, created_by: me.user_id }), headers: { prefer: "return=representation" } }))[0];
      // Only when asked: copy the new version into the tasks that schedule this report (their schedules, assignees
      // and e-mail settings are not touched).
      if (id && users.length && f.apply.checked) {
        for (const u of users) {
          await api(`/task_configs?task_id=eq.${u.id}`, { method: "PATCH", body: JSON.stringify({ config: dynConfigForTask(saved) }) });
          await api(`/tasks?id=eq.${u.id}`, { method: "PATCH", body: JSON.stringify({ description: dynName(saved), dynamic_report_version: saved.version }) });
        }
      }
      tab = "admin_dynamic"; render();
    } catch (x) { err.textContent = /duplicate|unique/i.test(x.message) ? "Another dynamic report already uses this name." : x.message; }
    finally { save.disabled = false; }
  } },
    pageHead(id ? `Edit dynamic report - version ${def.version}` : "New dynamic report",
      "Several SAP reports, matched and transformed on the shared PharmEvo Hub runner. Schedules, assignees and e-mail are set under Tasks."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Report details" }),
      h("div", { class: "grid-2" }, field("Report name", f.desc, "Shown in task lists, e-mails ({report_name}) and the workbook name."),
        field("Status", f.status), applyRow)),
    h("section", { class: "card form-card" }, h("h2", { text: "2. SAP source reports" }), srcBox, h("div", { class: "actions" }, addSrcBtn)),
    h("section", { class: "card form-card" }, h("h2", { text: "3. Matching and transformation" }),
      h("p", { class: "hint", text: "The value is taken from a text column of the primary report: <prefix><separator><digits> becomes the prefix followed by the digits padded with zeros to the full length (32-4062 -> 3200004062). " +
        "Rows without it are kept and show the 'missing' text. Every primary row stays a separate output row; several lookup rows for one value are combined into one cell (distinct values, comma-separated)." }),
      h("div", { class: "grid-3" }, field("Value name", f.xname), field("Text column (primary report)", f.xcol), field("Prefix", f.xprefix),
        field("Separator", f.xsep), field("Full length (digits)", f.xlen), field("Shown when not found", f.xmiss),
        field("Lookup source key", f.mlookup), field("Lookup column with the same value", f.mcol), field("Aging date column (primary report)", f.agecol, "Aging = execution date minus this date, in days; empty = no aging")),
      kept.length ? h("div", { class: "subsection" }, h("p", { class: "hint", text: "Also part of this definition and kept unchanged when you save (not editable here):" }),
        h("ul", { class: "hint" }, ...kept.map((x) => h("li", { text: x })))) : null),
    h("section", { class: "card form-card" }, h("h2", { text: "4. Output columns (in this order)" }),
      h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Heading", "Value", "Type", ""].map((x) => h("th", { text: x })))), outBody)),
      h("div", { class: "actions" }, addOutBtn, refresh),
      h("div", { class: "grid-2" }, field("Sort by", f.sortcol), field("Direction", f.sortdir)), showJson),
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: id ? "Saving creates a new version of this report." : "" }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => { tab = "admin_dynamic"; render(); } }), save)));
  mainArea().replaceChildren(form);
}

// A web portal report (FTTS) is never linked to the SAP connection: the runner would sign in to the portal with the SAP user
// (17-Dec-2026). An SAP report keeps the SAP connection, as before.
async function taskConnection(config, sapConn) {
  if (((config || {}).dynamic || {}).source_type !== "web_portal") return sapConn.id;
  const c = (await api("/app_connections?select=id&status=eq.active&connector=eq.web_portal&code=eq.pharmevo_portal"))[0];
  if (!c) throw new Error("The PharmEvo Portal connection is not active - nothing was saved.");
  return c.id;
}

// ---- dynamic report TASK editor (Tasks tab): which dynamic report, its schedule, assignees and e-mail
async function editDynamicTask(id) {
  const conn = (await api("/app_connections?select=id,code,display_name&status=eq.active&connector=eq.sap_fiori"))[0];
  if (!conn) { alert("No active SAP connection configured."); return; }
  let t = { name: "", description: "", execution_target: "live_sap", execution_mode: "scheduled_and_manual", status: "active",
            dynamic_report_id: null, dynamic_report_version: null };
  let cfg = null;                                   // the task's OWN saved copy of the definition (what runs use)
  let em = { enabled: false, to: [], cc: [], subject: "", body: "", failure_subject: "", failure_body: "",
             notify_success: true, notify_failure: false, delivery_format: "attachment" };
  let sc = null, asg = [];
  const defs = await api("/dynamic_reports?select=id,name,description,version,status,config&order=name");
  if (id) {
    t = (await api(`/tasks?select=*&id=eq.${id}`))[0];
    const c = (await api(`/task_configs?select=config,email&task_id=eq.${id}`))[0];
    if (c) { cfg = c.config || null; em = { ...em, ...c.email }; }
    sc = (await api(`/schedules?select=*&task_id=eq.${id}`))[0] || null;
    asg = await api(`/assignments?select=id,employee_id,status&task_id=eq.${id}`);
  }
  const choosable = defs.filter((x) => x.status === "active" || x.id === t.dynamic_report_id);
  const current = defs.find((x) => x.id === t.dynamic_report_id);
  const f = {
    name: inp(t.name, { maxlength: "120", required: true, placeholder: "e.g. LC Margin Held - weekly" }),
    def: sel(t.dynamic_report_id || "", [["", id && cfg ? `— ${t.description || "saved definition"} (not linked) —` : "— choose a dynamic report —"],
                                         ...choosable.map((x) => [x.id, `${dynName(x)}${x.status === "active" ? "" : " (inactive)"}`])]),
    upgrade: chk(false),
    mode: sel(t.execution_mode, [["scheduled_and_manual", "Scheduled and manual"], ["manual_only", "Manual Run Now only"], ["scheduled_only", "Scheduled only"]]),
    status: sel(t.status, [["active", "Active"], ["inactive", "Inactive"], ...(t.status === "paused" ? [["paused", "Paused"]] : [])]),
    freq: sel(sc && sc.status !== "inactive" ? sc.frequency : "", [["", "No schedule (manual only)"], ["daily", "Daily"], ["weekdays", "Monday to Friday"], ["weekly", "Weekly"], ["monthly", "Monthly"]]),
    time: inp(sc ? sc.run_time.slice(0, 5) : "10:30", { type: "time" }),
    weekday: sel(sc && sc.weekday ? String(sc.weekday) : "2", [["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"], ["5", "Friday"], ["6", "Saturday"], ["7", "Sunday"]]),
    mday: inp(sc && sc.month_day ? sc.month_day : 1, { type: "number", min: "1", max: "31" }),
    eon: chk(em.enabled), esub: inp(em.subject, { maxlength: "200", class: "wide", placeholder: "e.g. {report_name} - {execution_date}" }),
    ebody: h("textarea", { class: "email-body", rows: "6" }),
    efmt: sel(em.delivery_format, [["attachment", "Excel attachment only"], ["body", "Data table in the e-mail body only"], ["both", "Data table and Excel attachment"]]),
    nsucc: chk(em.notify_success), nfail: chk(em.notify_failure),
  };
  f.ebody.value = em.body || "";
  const rTo = emailChips((em.to || []), "name@company.com"), rCc = emailChips(em.cc || [], "Add CC");
  // A definition chosen in this edit (or "use the latest version") is copied into the task on save; otherwise the
  // task keeps its own saved copy - exactly like static report templates.
  const pendingDef = () => { const x = defs.find((y) => y.id === f.def.value);
    return x && (x.id !== t.dynamic_report_id || f.upgrade.checked) ? x : null; };
  const defInfo = h("p", { class: "hint" });
  const syncDef = () => { const x = defs.find((y) => y.id === f.def.value);
    defInfo.textContent = x ? `SAP reports: ${dynSourceText(x.config)} - ${(((x.config || {}).dynamic || {}).columns || []).length} output columns. ` +
                              "The definition itself is edited under Dynamic Reports." : ""; };
  // Remarks (optional): the identifier column is chosen from the output columns of the definition the task will run
  const rem = remarksSettings(cfg, (c) => ((((c || {}).dynamic || {}).columns) || []).map((x) => x.heading).filter(Boolean));
  const remFill = () => { const p = pendingDef(); rem.fill(p ? p.config : cfg); };
  f.def.addEventListener("change", () => { f.upgrade.checked = false; syncDef(); remFill(); });
  f.upgrade.addEventListener("change", remFill);
  syncDef(); remFill();
  const upgradeRow = current && t.dynamic_report_version && current.version > t.dynamic_report_version
    ? h("div", { class: "span-2" }, field(`Use the report's latest version (${current.version}); this task runs version ${t.dynamic_report_version} until ticked`, f.upgrade)) : null;

  const sWeek = field("Weekday", f.weekday), sMday = field("Day of month", f.mday);
  const syncSched = () => { sWeek.hidden = f.freq.value !== "weekly"; sMday.hidden = f.freq.value !== "monthly"; };
  f.freq.addEventListener("change", syncSched); syncSched();

  let assignBoxes = [];
  const save = h("button", { class: "primary", text: id ? "Save changes" : "Create task" });
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name")).filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { assignBoxes = entries; save.disabled = false; }, onChange: () => {} });
  const viewers = viewersSection(id);
  const dash = dashboardSection(id);
  const excl = await exclusionsSection(id);
  const rules = await exclusionRulesSection(id);    // 1.11.0: generic task exclusion rules (existing tasks only)
  const people = await reportRulesSection(id);      // migration 16100: people, one-person types, vendor (existing tasks only)

  const err = h("div", { class: "err" });
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      if (!f.name.value.trim()) throw new Error("Task name is required.");
      const pend = pendingDef();
      const base = pend ? dynConfigForTask(pend) : cfg;
      if (!base) throw new Error("Choose a dynamic report.");
      const config = rem.apply(base);
      const to = rTo.values(), cc = rCc.values();
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      if (f.eon.checked && !to.length) throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      const keep = !pend && f.def.value === (t.dynamic_report_id || "");
      const row = { name: f.name.value.trim(), description: pend ? dynName(pend) : (config.report_name || t.description || null),
                    connection_id: await taskConnection(base, conn), execution_target: "live_sap", execution_mode: f.mode.value, status: f.status.value,
                    scheduled_live_enabled: f.mode.value !== "manual_only", // "Run on schedule" follows the mode, also when the mode is unchanged (as in admin.js)
                    template_id: null, template_version: null,
                    dynamic_report_id: pend ? pend.id : keep ? (t.dynamic_report_id || null) : null,
                    dynamic_report_version: pend ? pend.version : keep ? (t.dynamic_report_version || null) : null };
      const saved = id ? (await api(`/tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(row), headers: { prefer: "return=representation" } }))[0]
                       : (await api("/tasks", { method: "POST", body: JSON.stringify({ ...row, report_kind: "dynamic", created_by: me.user_id }), headers: { prefer: "return=representation" } }))[0];
      const tid = saved.id;
      const email = { ...withoutBcc(em), enabled: f.eon.checked, to, cc, subject: f.esub.value.trim(), body: f.ebody.value,
                      notify_success: f.nsucc.checked, notify_failure: f.nfail.checked, delivery_format: f.efmt.value, format_version: 2 };
      await upsert("task_configs", { task_id: tid, config, email }, "task_id");
      if ((config.dynamic || {}).companion) await excl.save(tid, true);      // after the definition copy, so the list shown here wins
      if (id) await rules.save(tid);
      if (id && (config.dynamic || {}).pivot) await people.save(tid, true);  // after the definition copy, so the rules shown here win
      if (f.freq.value) {
        await upsert("schedules", { task_id: tid, frequency: f.freq.value, run_time: f.time.value || "08:00", status: "active",
          weekday: f.freq.value === "weekly" ? Number(f.weekday.value) : null, anchor_date: null,
          month_day: f.freq.value === "monthly" ? Number(f.mday.value) : null, last_day_of_month: false }, "task_id");
      } else if (sc) {
        await api(`/schedules?task_id=eq.${tid}`, { method: "PATCH", body: JSON.stringify({ status: "inactive" }) });
      }
      for (const { p, a, box } of assignBoxes) {
        if (box.checked && !a) await api("/assignments", { method: "POST", body: JSON.stringify({ task_id: tid, employee_id: p.id, created_by: me.user_id }) });
        else if (a && box.checked !== (a.status === "active"))
          await api(`/assignments?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: box.checked ? "active" : "inactive" }) });
      }
      await viewers.save(tid);
      await dash.save(tid);
      tab = "admin_tasks"; render();
    } catch (x) { err.textContent = x.message; } finally { save.disabled = false; }
  } },
    pageHead(id ? `Edit dynamic report task: ${t.name}` : "New dynamic report task", "Schedule, assignees and e-mail for a dynamic report."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Task details" }),
      h("div", { class: "grid-2" }, field("Task name", f.name, "Your own name for this task."),
        field("Dynamic report", f.def, "From Dynamic Reports. The task keeps a copy of the chosen version."),
        field("Execution mode", f.mode), field("Status", f.status), upgradeRow), defInfo),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Schedule" }),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), field("Time (Asia/Karachi)", f.time), sWeek, sMday),
      h("p", { class: "hint", text: "Runs on the shared PharmEvo Hub runner. Scheduled runs start only after an administrator opts this task in under Settings > Scheduled reports; until then only Run Now works." })),
    h("section", { class: "card form-card" }, h("h2", { text: "3. Assigned employees" }), picker.el,
      h("p", { class: "hint", text: "SAP is accessed with the run owner's own saved SAP password; each source report uses the same SAP user." })),
    excl.el, rules.el, people.el, viewers.el, dash.el,
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "4. E-mail" }), h("label", { class: "toggle" }, f.eon, " Send report e-mail")),
      h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el), h("p", { class: "hint", text: BCC_NOTE })),
      h("div", { class: "grid-2" }, field("Delivery format", f.efmt), h("div", {})), field("Subject", f.esub),
      h("label", { class: "field" }, "Body", placeholderBar(f.ebody), f.ebody),
      h("div", { class: "grid-2" }, field("Send the report e-mail when the run succeeds", f.nsucc), field("Send a failure e-mail when the run fails", f.nfail)),
      h("p", { class: "hint", text: "Missing layout columns are always reported to the assigned employee(s) and the administrators, whatever is set here." })),
    rem.el,
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: id ? "Changes apply to future runs." : "" }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save)));
  mainArea().replaceChildren(form);
  save.disabled = true;
  picker.start();
  viewers.start();
}

// ------------------------------------------------------------------ Monthly Reporting Workings (month-end packs)
// A month-end pack (task report_kind 'month_end_pack', runner 1.2.0+) runs several SAP reports for the previous
// completed calendar month and e-mails each report's own Excel export as an attachment - nothing merged, no data in
// the e-mail body. All or nothing: if any report fails or its export is missing, no e-mail with attachments is sent
// and the existing failure notice is used. The definition (task_configs.config.pack) is checked by the database on
// save (bah.pack_config_problems) and again by the runner before any SAP contact. Scheduled runs start only after an
// administrator opts the task in under Settings > Scheduled reports.
const packSources = (c) => (((c || {}).pack || {}).sources || []);
const packSourceText = (c) => packSources(c).map((s) => `${s.tcode}${s.variant ? ` (${s.variant})` : ""}`).join(" + ") || "—";
// 1.15.0 stock and sales pack (Omron ...): three linked reports; only names, variants, movement types and cover limits differ
const isStockSales = (c) => ((c || {}).pack || {}).output === "stock_sales";
const PACK_MENU_DEFAULT = "List > Export > Spreadsheet";
const packBlankConfig = () => ({ report_kind: "month_end_pack", report_name: "", tcode: "", date_rule: "previous_month", date_fields: [],
  output: { filename_pattern: "{ReportName}" },
  pack: { version: 1, sources: [{ key: "r1", label: "", tcode: "", variant: "", date_field: "", export: { menu_path: ["List", "Export", "Spreadsheet"] } }] } });

async function adminMonthEnd() {
  const [tasks, people] = await Promise.all([
    api("/tasks?select=id,name,description,status,execution_mode,scheduled_live_enabled,task_configs(config,email),schedules(frequency,run_time,weekday,month_day,last_day_of_month,anchor_date,status),assignments(employee_id,status)&report_kind=eq.month_end_pack&order=name"),
    api("/profiles?select=id,full_name&order=full_name")]);
  const name = (id) => (people.find((p) => p.id === id) || {}).full_name || "?";
  const first = (t) => Array.isArray(t.schedules) ? t.schedules[0] : t.schedules;
  return { actions: [h("button", { class: "primary", text: "New Monthly Reporting Working", onclick: () => editPackTask(null) })],
    content: table([["Report", (t) => h("div", {}, h("strong", { text: ((t.task_configs || {}).config || {}).report_name || repName(t) }),
                                         h("div", { class: "muted", text: `Task: ${t.name}` }))],
              ["SAP reports", (t) => packSourceText((t.task_configs || {}).config)],
              ["Period", (t) => ((t.task_configs || {}).config || {}).date_rule === "current_month" ? "Current month to date" : "Previous calendar month"],
              ["Schedule", (t) => schedText(first(t)).replace(/ Asia\/Karachi/g, "")],
              ["Assigned", (t) => (t.assignments || []).filter((a) => a.status === "active").map((a) => name(a.employee_id)).join(", ") || "—"],
              ["Recipients", (t) => { const e = (t.task_configs || {}).email || {}; return e.enabled ? (e.to || []).join(", ") || "—" : "e-mail off"; }],
              ["On schedule", (t) => badge(t.scheduled_live_enabled ? "on" : "off")],
              ["Status", (t) => badge(t.status)],
              ["", (t) => h("div", { class: "actions" }, h("button", { class: "small", text: "Edit", onclick: () => editPackTask(t.id) }),
                  isStockSales((t.task_configs || {}).config) ? h("button", { class: "small secondary", text: "Copy as new", title: "New report with the same SAP T-codes and other variants", onclick: () => editPackTask(null, t.id) }) : null)]],
             tasks, "No monthly reporting workings yet - create the first one.") };
}

async function editPackTask(id, copyOf = null) {
  const conn = (await api("/app_connections?select=id,code,display_name&status=eq.active&connector=eq.sap_fiori"))[0];
  if (!conn) { alert("No active SAP connection configured."); return; }
  let t = { name: "", description: "", execution_target: "live_sap", execution_mode: "scheduled_and_manual", status: "active" };
  let cfg = packBlankConfig();
  let em = { enabled: true, to: [], cc: [], subject: "{report_name} - {period_month}", body: "", failure_subject: "", failure_body: "",
             notify_success: true, notify_failure: true, delivery_format: "attachment" };
  let sc = null, asg = [];
  if (id) {
    t = (await api(`/tasks?select=*&id=eq.${id}`))[0];
    const c = (await api(`/task_configs?select=config,email&task_id=eq.${id}`))[0];
    if (c) { cfg = c.config; em = { ...em, ...c.email }; }
    sc = (await api(`/schedules?select=*&task_id=eq.${id}`))[0] || null;
    asg = await api(`/assignments?select=id,employee_id,status&task_id=eq.${id}`);
  }
  if (copyOf) {                                       // same T-codes and headings; title, variants and recipients are new
    const c = (await api(`/task_configs?select=config,email&task_id=eq.${copyOf}`))[0];
    cfg = { ...c.config, report_name: "", pack: { ...c.config.pack, combine: {}, sources: packSources(c.config).map((s) => (s.key === "stock" ? s : { ...s, variant: "" })) } };
    em = { ...em, ...c.email, enabled: false, to: [], cc: [], bcc: [] };
    t.execution_mode = "manual_only";
  }
  const stockSales = isStockSales(cfg);
  const f = {
    title: inp(cfg.report_name || t.description || "", { maxlength: "120", required: true, placeholder: "e.g. Export Sales Month-End Data Pack" }),
    name: inp(t.name, { maxlength: "120", required: true, placeholder: "e.g. Export Sales Working" }),
    mode: sel(t.execution_mode, [["scheduled_and_manual", "Scheduled and manual"], ["manual_only", "Manual Run Now only"], ["scheduled_only", "Scheduled only"]]),
    status: sel(t.status, [["active", "Active"], ["inactive", "Inactive"], ...(t.status === "paused" ? [["paused", "Paused"]] : [])]),
    freq: sel(sc && sc.status !== "inactive" ? sc.frequency : (id || copyOf ? "" : "monthly"), [["", "No schedule (manual only)"], ["daily", "Daily"], ["weekdays", "Monday to Friday"], ["monthly", "Monthly"]]),
    mday: inp(sc && sc.month_day ? sc.month_day : 1, { type: "number", min: "1", max: "28" }),
    time: inp(sc ? sc.run_time.slice(0, 5) : "00:05", { type: "time" }),
    eon: chk(em.enabled), esub: inp(em.subject, { maxlength: "200", class: "wide" }),
    ebody: h("textarea", { class: "email-body", rows: "5", placeholder: "e.g. Please find attached the export invoice data and ledger for the month of {period_month}" }),
    nsucc: chk(em.notify_success), nfail: chk(em.notify_failure),
  };
  f.ebody.value = em.body || "";
  const rTo = emailChips(em.to || [], "name@company.com"), rCc = emailChips(em.cc || [], "Add CC");

  // ---- SAP reports (run in this order; each one's own Excel export becomes one attachment)
  const box = h("div", {});
  const rows = [];
  const addRow = (s) => {
    const x = { label: inp(s.label, { maxlength: "60", placeholder: "e.g. Export Sales" }),
      tcode: inp(s.tcode, { maxlength: "30", placeholder: "e.g. ZSDCY" }), variant: inp(s.variant || "", { maxlength: "40", placeholder: "e.g. /EXP SALES ALL" }),
      field: inp(s.date_field, { maxlength: "80", placeholder: "e.g. Created on" }),
      group: inp(s.date_group || "", { maxlength: "60", placeholder: "optional, e.g. Billing" }), radio: inp(s.radio || "", { maxlength: "80", placeholder: "optional, e.g. All items" }),
      // 1.12.0 totals packs (Premier): a report may also export with the ALV grid's own Export button (ZCBT)
      how: sel((s.export || {}).toolbar === true ? "toolbar" : (s.export || {}).shortcut ? "shortcut" : "menu",
               [["menu", "Menu path"], ["shortcut", "Shift+F4"], ...(((cfg || {}).pack || {}).output === "totals" ? [["toolbar", "Grid Export button"]] : [])]),
      menu: inp(((s.export || {}).menu_path || []).join(" > ") || PACK_MENU_DEFAULT, { maxlength: "120" }),
      stem: inp(s.file_stem || (s.label ? `${s.label} {period_month}` : ""), { maxlength: "80", placeholder: "e.g. Export Sales {period_month}" }),
      types: inp((s.movement_types || []).join(", "), { maxlength: "120", placeholder: "three characters each, separated by commas" }),
      key: s.key, card: h("div", { class: "fieldset" }) };
    const menuField = field("Menu path", x.menu, "Entries separated by >, e.g. List > Export > Spreadsheet");
    const sync = () => { menuField.hidden = x.how.value !== "menu"; };
    x.how.addEventListener("change", sync);
    x.draw = () => {
      if (stockSales) {
        x.card.replaceChildren(h("div", { class: "card-head" }, h("strong", { text: { products: "1. Product list", stock: "2. Month-end stock", sales: "3. Primary sales" }[x.key] })),
          h("div", { class: "grid-3" }, field("Name", x.label), field("T-code", x.tcode), field("Variant", x.variant, x.key === "products" ? "Decides which products the report has" : x.key === "stock" ? "Optional" : ""),
            x.key === "sales" ? field("Primary sales movement types", x.types, Object.keys(s.other_movement_types || {}).length ? `Known, not counted: ${Object.entries(s.other_movement_types).map(([t, c]) => `${t} ${c}`).join(", ")}. Any other type stops the report.` : "Any other movement type in the result stops the report") : null));
        return;
      }
      x.card.replaceChildren(h("div", { class: "card-head" }, h("strong", { text: `Report ${rows.indexOf(x) + 1}` }),
          rows.length > 1 ? h("button", { type: "button", class: "small secondary", text: "Remove", onclick: () => { rows.splice(rows.indexOf(x), 1); draw(); } }) : null),
        h("div", { class: "grid-3" }, field("Name", x.label), field("T-code", x.tcode), field("Variant", x.variant),
          field("Date field", x.field, "Set to the period (first to last day)"),
          field("Date field block", x.group, "Only when the label appears in several blocks: the block's title"), field("Radio button", x.radio, "Selected after the variant, before the dates"),
          field("Excel export", x.how), menuField, field("Attachment name", x.stem, "{period_month} = Oct-26")));
      sync();
    };
    rows.push(x);
  };
  const draw = () => { rows.forEach((x) => x.draw()); box.replaceChildren(...rows.map((x) => x.card)); };
  packSources(cfg).forEach(addRow);
  draw();
  const addBtn = h("button", { type: "button", class: "secondary", text: "Add SAP report", onclick: () => { if (rows.length < (totals ? 6 : 5)) { addRow({ key: "", label: "", tcode: "", date_field: "", export: { menu_path: ["List", "Export", "Spreadsheet"] } }); draw(); } } });

  const mdayField = field("Day of month", f.mday), timeField = field("Time (Asia/Karachi)", f.time);
  const syncSched = () => { timeField.hidden = !f.freq.value; mdayField.hidden = f.freq.value !== "monthly"; };
  f.freq.addEventListener("change", syncSched); syncSched();

  let assignBoxes = [];
  const save = h("button", { class: "primary", text: id ? "Save changes" : "Create" });
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name")).filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { assignBoxes = entries; save.disabled = false; }, onChange: () => {} });
  const viewers = viewersSection(id);
  const dash = dashboardSection(id);

  const totals = ((cfg || {}).pack || {}).output === "totals";   // 1.12.0 totals pack (dashboard values, no attachments)
  const coverLow = inp(((cfg.pack || {}).cover || {}).low ?? 1, { type: "number", min: "0", step: "0.1" }), coverHigh = inp(((cfg.pack || {}).cover || {}).high ?? 6, { type: "number", min: "0", step: "0.1" });
  const combined = h("textarea", { rows: "3", class: "mono", placeholder: "One product per line, e.g. Omron M1 Basic: 1600000131, 1600000278" });
  combined.value = Object.entries((cfg.pack || {}).combine || {}).map(([n, m]) => `${n}: ${m.join(", ")}`).join("\n");
  const readCombined = () => {
    const out = {};
    for (const line of combined.value.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const at = line.lastIndexOf(":"), name = line.slice(0, at).trim(), codes = line.slice(at + 1).split(/[\s,;]+/).filter(Boolean);
      if (at < 1 || !name || !codes.length || out[name]) throw new Error(`Combined products: write "Product: material, material" - check "${line}".`);
      out[name] = codes;
    }
    return out;
  };
  // a stock and sales pack keeps every setting this form does not show (headings, date and material fields, export)
  const buildStockSales = () => {
    const sources = rows.map((x) => {
      const s = { ...packSources(cfg).find((p) => p.key === x.key), label: x.label.value.trim(), tcode: x.tcode.value.trim().toUpperCase(), variant: x.variant.value.trim() };
      if (x.key === "sales") s.movement_types = x.types.value.split(/[\s,;]+/).map((m) => m.toUpperCase()).filter(Boolean);
      if (s.other_movement_types) s.other_movement_types = Object.fromEntries(Object.entries(s.other_movement_types).filter(([t]) => !(s.movement_types || []).includes(t)));
      return s;
    });
    const pack = { ...cfg.pack, cover: { low: Number(coverLow.value), high: Number(coverHigh.value) }, combine: readCombined(), sources };
    if (!Object.keys(pack.combine).length) delete pack.combine;
    return { ...cfg, report_name: f.title.value.trim(), tcode: sources[0].tcode, pack };
  };
  const build = () => {
    if (stockSales) return buildStockSales();
    const used = new Set();
    const sources = rows.map((x, i) => {
      let key = x.key || (x.tcode.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "") || `r${i + 1}`).slice(0, 20);
      while (used.has(key)) key = `${key.slice(0, 17)}_${i + 1}`;
      used.add(key);
      const s = { key, label: x.label.value.trim(), tcode: x.tcode.value.trim().toUpperCase(), variant: x.variant.value.trim(),
                  date_field: x.field.value.trim(),
                  export: x.how.value === "shortcut" ? { shortcut: "Shift+F4" } : x.how.value === "toolbar" ? { toolbar: true }
                                                     : { menu_path: x.menu.value.split(">").map((m) => m.trim()).filter(Boolean) } };
      if (x.group.value.trim()) s.date_group = x.group.value.trim();
      if (x.radio.value.trim()) s.radio = x.radio.value.trim();
      const old = packSources(cfg).find((p) => p.key === key) || {};
      // a totals pack attaches nothing: the attachment name is kept only when one was set (never the form's default)
      if (x.stem.value.trim() && !(totals && !old.file_stem && x.stem.value.trim() === `${s.label} {period_month}`)) s.file_stem = x.stem.value.trim();
      // 21-Dec-2026 (runner 1.12.0, Premier Sales To-date): a TOTALS pack keeps each report's sum / no_data settings,
      // which this form does not edit (matched by report key); month-end packs have neither and are unchanged
      if (totals && old.sum) s.sum = old.sum;
      if (totals && old.no_data) s.no_data = old.no_data;
      if (totals && old.fiscal) s.fiscal = old.fiscal;            // 1.13.0: fiscal year field (Receivable from Premier)
      return s;
    });
    const config = { ...cfg, report_kind: "month_end_pack", report_name: f.title.value.trim(), tcode: (sources[0] || {}).tcode || "",
                     date_rule: totals ? cfg.date_rule : "previous_month", date_fields: [],
                     pack: { version: 1, ...(totals ? { output: "totals" } : {}), sources } };
    delete config.variant;
    return config;
  };

  const err = h("div", { class: "err" });
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      if (!f.name.value.trim() || !f.title.value.trim()) throw new Error("Report title and task name are required.");
      const to = rTo.values(), cc = rCc.values();
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      if (f.eon.checked && !to.length) throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      const config = build();
      const problems = await api("/rpc/pack_config_problems", { method: "POST", body: JSON.stringify({ p_config: config }) });
      if (problems && problems.length) throw new Error("Please correct the reports: " + problems.join("; "));
      const row = { name: f.name.value.trim(), description: f.title.value.trim(), connection_id: conn.id, execution_target: "live_sap",
                    scheduled_live_enabled: f.mode.value !== "manual_only", // "Run on schedule" follows the mode, also when the mode is unchanged (as in admin.js)
                    execution_mode: f.mode.value, status: f.status.value, template_id: null, template_version: null };
      const saved = id ? (await api(`/tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(row), headers: { prefer: "return=representation" } }))[0]
                       : (await api("/tasks", { method: "POST", body: JSON.stringify({ ...row, report_kind: "month_end_pack", created_by: me.user_id }), headers: { prefer: "return=representation" } }))[0];
      const tid = saved.id;
      // Excel attachments only: never a data table in the body
      const email = { ...withoutBcc(em), enabled: f.eon.checked, to, cc, subject: f.esub.value.trim(), body: f.ebody.value,
                      notify_success: f.nsucc.checked, notify_failure: f.nfail.checked, delivery_format: stockSales ? em.delivery_format || "both" : "attachment", format_version: 2 };
      await upsert("task_configs", { task_id: tid, config, email }, "task_id");
      if (f.freq.value) {
        await upsert("schedules", { task_id: tid, frequency: f.freq.value, run_time: f.time.value || "00:05", status: "active",
          weekday: null, anchor_date: null, month_day: f.freq.value === "monthly" ? Number(f.mday.value) || 1 : null, last_day_of_month: false }, "task_id");
      } else if (sc) {
        await api(`/schedules?task_id=eq.${tid}`, { method: "PATCH", body: JSON.stringify({ status: "inactive" }) });
      }
      for (const { p, a, box: b } of assignBoxes) {
        if (b.checked && !a) await api("/assignments", { method: "POST", body: JSON.stringify({ task_id: tid, employee_id: p.id, created_by: me.user_id }) });
        else if (a && b.checked !== (a.status === "active"))
          await api(`/assignments?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: b.checked ? "active" : "inactive" }) });
      }
      await viewers.save(tid);
      await dash.save(tid);
      tab = "admin_month_end"; render();
    } catch (x) { err.textContent = /duplicate|unique/i.test(x.message) ? "Another task already uses this name." : x.message; }
    finally { save.disabled = false; }
  } },
    pageHead(id ? `Edit monthly reporting working: ${t.name}` : "New monthly reporting working",
      stockSales ? `Month-end stock, primary sales of the last ${((cfg || {}).pack || {}).sales_months || 3} months and inventory cover, by product.`
        : "Month-end closing: several SAP reports for the previous calendar month, each e-mailed as its own Excel file."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Report details" }),
      h("div", { class: "grid-2" }, field("Report title", f.title, "Shown in e-mails ({report_name})."), field("Task name", f.name),
        field("Execution mode", f.mode), field("Status", f.status)),
      h("p", { class: "hint", text: cfg.date_rule === "current_month" ? (stockSales ? "Reporting period: stock on the day of the run, the completed months, and the current month up to the day of the run." : "Reporting period: the current month up to the day of the run.")
        : "Reporting period: the previous completed calendar month (a run on 1 November uses 1-31 October)." })),
    h("section", { class: "card form-card" }, h("h2", { text: "2. SAP reports (in this order)" }), box, stockSales ? h("div", {}, h("div", { class: "grid-2" }, field("Low cover below (months)", coverLow), field("High cover above (months)", coverHigh)),
        field("Combined products (optional)", combined, "Materials shown as one row, one product per line. A material named here is included even if it is not in the SAP product list.")) : h("div", { class: "actions" }, addBtn),
      h("p", { class: "hint", text: stockSales ? "The product list is entered in the stock and the sales report. If any report fails, nothing is published or e-mailed." : "Each report: variant, optional radio button, the period in its date field, Execute (F8), then SAP's own Excel export. " +
        "If any report fails or its Excel export is missing, no e-mail with attachments is sent and the assigned employee is notified." })),
    h("section", { class: "card form-card" }, h("h2", { text: "3. Schedule" }),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), mdayField, timeField),
      h("p", { class: "hint", text: "Runs on the shared PharmEvo Hub runner (1.2.0 or newer). Scheduled runs start only after an administrator opts this task in under Settings > Scheduled reports." })),
    h("section", { class: "card form-card" }, h("h2", { text: "4. Assigned employees" }), picker.el,
      h("p", { class: "hint", text: "SAP is accessed with the run owner's own saved SAP password; the e-mail is sent as that employee's address." })),
    viewers.el, dash.el,
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "5. E-mail" }), h("label", { class: "toggle" }, f.eon, " Send report e-mail")),
      h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el), h("p", { class: "hint", text: BCC_NOTE })), field("Subject", f.esub),
      h("label", { class: "field" }, "Body", placeholderBar(f.ebody), f.ebody),
      h("div", { class: "grid-2" }, field("Send the e-mail when every report succeeded", f.nsucc), field("Send a failure e-mail when the run fails", f.nfail)),
      h("p", { class: "hint", text: stockSales ? "{month_year} = Nov 2026, {period_end_long} = 30 November 2026, {table} = where the table stands, **text** = bold." : "Attachments: the Excel files only. {period_month} is the reporting month, e.g. Oct-26." })),
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: id ? "Changes apply to future runs." : "" }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save)));
  mainArea().replaceChildren(form);
  save.disabled = true;
  picker.start();
  viewers.start();
}

// ------------------------------------------------------------------ Runner Management (admin only)
// One page for the shared BAH runner, in tabs: the former Runner & Releases (central runner, Activate New Runner,
// releases), VM Management and BAH Runner (package download and installation) pages. Each tab is the unchanged view;
// the open tab is remembered, so actions that re-render the page (save VM, activate ...) come back to it.
const RUNNER_TABS = [["central", "Central runner & releases", () => adminReleases()],
  ["staging", "Staging test", () => adminStaging()], ["vm", "VM", () => adminVms()], ["package", "Runner package", () => runnerPage()]];
let runnerTab = "central";
async function adminRunnerManagement() {
  const panel = h("div", { class: "tab-panel", role: "tabpanel" });
  const bar = h("div", { class: "tabbar", role: "tablist", "aria-label": "Runner management" });
  let shown = 0;
  const show = async (key) => {
    const mine = ++shown;
    runnerTab = key;
    for (const b of bar.children) { const on = b.dataset.key === key; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    panel.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    let nodes;
    try {
      const out = await RUNNER_TABS.find((t) => t[0] === key)[2]();
      const paged = !Array.isArray(out), acts = paged ? out.actions || [] : [];
      nodes = [acts.length ? h("div", { class: "actions tab-actions" }, acts) : null, ...(paged ? out.content : out)].filter(Boolean);
    } catch (x) { nodes = [h("div", { class: "notice warn", text: x.message })]; }
    if (mine === shown) panel.replaceChildren(...nodes);          // a later tab click wins
  };
  for (const [key, label] of RUNNER_TABS) {
    bar.append(h("button", { type: "button", class: "secondary tab", role: "tab", "data-key": key, onclick: () => show(key) }, label));
  }
  await show(RUNNER_TABS.some((t) => t[0] === runnerTab) ? runnerTab : "central");
  return [bar, panel];
}

Object.assign(ADMIN_VIEWS, { admin_runner_mgmt: adminRunnerManagement, admin_dynamic: adminDynamicReports, admin_month_end: adminMonthEnd, admin_people: adminPeopleV2, admin_invitations: adminInvitations, admin_credentials: adminCredentials,
  admin_vms: adminVms, admin_system: adminSystemJobs, admin_audit: adminAudit });

// ------------------------------------------------------------------ Administration: User & Access Management
// One place for who can do what in BAH. "Access & assignments" gives one person everything in one save: modules (Sales
// Management, Export Performance, Expense Review Cockpit) and report tasks (assigned / view-only), through
// bah.access_save (migration 9800, all or nothing). The Tasks page still owns schedules, recipients and execution.
let accessTab = "users";
const ACCESS_TABS = [["users", "Users", () => adminPeopleV2()],
  ["modules", "Roles & module access", () => accessModules()],
  ["sales", "Sales access", () => smAccessPage()],
  ["assignments", "Access & assignments", () => accessAssignments()],
  ["notices", "Notifications", () => accessNotices()]];
// What people were told about their access rights (migration 10000; push 10100), newest first.
const ACCESS_RIGHTS = { view: "View-Only", full: "Full Access", "full:editor": "Full Access (Editor)", "full:rate_manager": "Full Access (Rate Manager)" };
async function accessNotices() {
  const rows = await api("/rpc/access_notices_list", { method: "POST", body: "{}" });
  const mail = (n) => (n.state === "waiting" ? badge("waiting") : n.state === "no_change" ? "not needed" : n.state !== "queued" ? badge(n.state)
    : h("div", {}, badge(n.mail_status === "sent" ? "accepted by mail server" : n.mail_status), n.mail_error || n.mail_sent_at ? h("div", { class: "muted", text: n.mail_error || fmt(n.mail_sent_at) }) : null));
  const push = (n) => (!n.push_status ? "—" : h("div", {}, n.push_status === "no_device" ? "no device" : badge(n.push_status === "sent" ? "accepted by push service" : n.push_status),
    n.push_note && n.push_status !== "no_device" ? h("div", { class: "muted", text: n.push_note }) : null));
  return [h("section", { class: "card" },
    h("p", { class: "hint", text: "A person is told by e-mail, and on devices with notifications switched on, about 2 minutes after the last change. Changes that end with the same rights, and changes to your own rights, are not sent." }),
    ...table([["Person", (n) => h("div", {}, h("strong", { text: n.user_name }), h("div", { class: "muted", text: n.user_email }))], ["Module", (n) => n.module_name || "—"],
      ["Rights", (n) => `${ACCESS_RIGHTS[n.access_before] || "None"} → ${ACCESS_RIGHTS[n.access_after] || "None"}`],
      ["Changed", (n) => h("div", {}, fmt(n.changed_at), h("div", { class: "muted", text: `by ${n.changed_by}` }))],
      ["E-mail", (n) => h("div", {}, mail(n), n.note ? h("div", { class: "muted", text: n.note }) : null)], ["Push", push]],
      rows, "No access notifications yet."))];
}
const accessData = () => Promise.all([
  api("/profiles?select=id,full_name,email,employee_code,role,status&order=full_name"),
  api("/tasks?select=id,name,description,status,report_kind,assignments(employee_id,status),task_viewers(employee_id,status)&order=name"),
  typeof smRpc === "undefined" ? Promise.resolve(null) : smRpc("sm_members_list").catch(() => null),
  api("/rpc/xp_viewers_list", { method: "POST", body: "{}" }).catch(() => null)]);
const accessTasksOf = (tasks, uid) => ({
  assigned: tasks.filter((t) => (t.assignments || []).some((a) => a.employee_id === uid && a.status === "active")),
  viewing: tasks.filter((t) => (t.task_viewers || []).some((v) => v.employee_id === uid && v.status === "active")) });
const accessGo = (k) => { tab = k; render(); };

async function accessModules() {
  const [people, tasks, sm, xp] = await accessData();
  const smRole = (p) => (p.role === "admin" ? "Full (administrator)" : !sm ? "—"
    : ((sm.find((m) => m.user_id === p.id) || {}).role ? SM_ROLE[sm.find((m) => m.user_id === p.id).role] || sm.find((m) => m.user_id === p.id).role : "—"));
  const erTasks = tasks.filter((t) => t.report_kind === "expense_review" && t.status === "active");
  const er = (p) => (p.role === "admin" ? "Full (administrator)"
    : erTasks.some((t) => (t.assignments || []).some((a) => a.employee_id === p.id && a.status === "active")) ? "Assigned" : "—");
  return [h("section", { class: "card" },
    h("p", { class: "hint", text: "Read-only overview. Change a role or account on the Users tab, and module access on the Access & assignments tab." }),
    ...table([["Person", (p) => h("div", {}, h("strong", { text: p.full_name }), h("div", { class: "muted", text: `${p.email} · ${p.employee_code}` }))],
      ["Account", (p) => badge(p.status)], ["PharmEvo Hub role", (p) => (p.role === "admin" ? "Administrator" : "Employee")],
      ["Sales Management", smRole],
      ["Export Performance", (p) => (p.role === "admin" ? "Full (administrator)" : (xp || []).some((v) => v.user_id === p.id) ? "Viewer" : "—")],
      ["Expense Review Cockpit", er],
      ["Report tasks", (p) => { const x = accessTasksOf(tasks, p.id); return `${x.assigned.length} assigned · ${x.viewing.length} view-only`; }]],
      people, "No users yet."))];
}

const accessHas = (rows, uid) => (rows || []).some((x) => x.employee_id === uid && x.status === "active");
async function accessAssignments() {
  const [people, tasks, sm, xp] = await accessData();
  const isEr = (t) => t.report_kind === "expense_review";
  const lines = (xs) => (xs.length ? h("div", {}, xs.map((x) => h("div", { text: x }))) : "—");
  const names = (ts) => lines(ts.filter((t) => !isEr(t)).map((t) => `${repName(t)}${t.status !== "active" ? ` (${t.status})` : ""}`));
  const modules = (p) => {
    if (p.role === "admin") return "All (administrator)";
    const role = ((sm || []).find((m) => m.user_id === p.id) || {}).role;
    return lines([role ? `Sales Management: ${SM_ROLE[role] || role}` : null,
      (xp || []).some((v) => v.user_id === p.id) ? "Export Performance" : null,
      p.assigned.some((t) => isEr(t) && t.status === "active") ? "Expense Review Cockpit" : null].filter(Boolean));
  };
  const rows = people.map((p) => ({ ...p, ...accessTasksOf(tasks, p.id) }));
  return { actions: [h("button", { class: "secondary", text: "Open Tasks", onclick: () => accessGo("admin_tasks") })], content: [
    h("section", { class: "card" },
      h("p", { class: "hint", text: "Everything a person can open or run in PharmEvo Hub. Use Edit access to change modules and reports together. "
        + "Schedules and e-mail stay on the Tasks page." }),
      ...searchTable("access", "Search person, e-mail, module or task",
        [["Person", (p) => h("div", {}, h("strong", { text: p.full_name }), " ", h("div", { class: "muted", text: p.email }))],
        ["", (p) => h("button", { class: "small secondary", text: "Edit access", "aria-label": `Edit access of ${p.full_name}`,
          onclick: () => accessEdit(p, tasks, sm, xp) })],
        ["Account", (p) => badge(p.status)], ["Modules", modules], ["Assigned tasks", (p) => names(p.assigned)], ["View-only tasks", (p) => names(p.viewing)]],
        rows, "No users yet.", "No people match the search."))] };
}

// One person's access. Only what was changed is sent; the database saves all of it or nothing.
function accessEdit(p, tasks, sm, xp) {
  const admin = p.role === "admin", active = p.status === "active";
  const NONE = ["", "No access"];
  const box = (on, label) => h("input", { type: "checkbox", checked: on ? "" : null, disabled: !active && !on ? "" : null, "aria-label": label });
  const smNow = ((sm || []).find((m) => m.user_id === p.id) || {}).role || "";
  const xpNow = (xp || []).some((v) => v.user_id === p.id);
  const smSel = sel(smNow, [NONE, ...Object.entries(SM_ROLE)]), xpSel = sel(xpNow ? "1" : "", [NONE, ["1", "Viewer (read only)"]]);
  const cockpits = tasks.filter((t) => t.report_kind === "expense_review" && t.status === "active")
    .map((t) => { const now = accessHas(t.assignments, p.id); return { t, now, s: sel(now ? "1" : "", [NONE, ["1", "Full access"]]) }; });
  const reports = tasks.filter((t) => t.report_kind !== "expense_review"
      && (t.status === "active" || accessHas(t.assignments, p.id) || accessHas(t.task_viewers, p.id)))
    .map((t) => { const a = accessHas(t.assignments, p.id), v = accessHas(t.task_viewers, p.id), n = repName(t);
      return { t, a, v, n, run: box(a, `${n}: assigned`), view: box(v, `${n}: view-only`) }; })
    .sort((x, y) => x.n.localeCompare(y.n));
  if (!active) for (const s of [smSel, xpSel, ...cockpits.map((c) => c.s)]) if (!s.value) s.disabled = true;

  const changes = () => {
    const c = {};
    if (!admin && sm && smSel.value !== smNow) c.sales_role = smSel.value || null;
    if (!admin && xp && (xpSel.value === "1") !== xpNow) c.export_performance = xpSel.value === "1";
    const ts = admin ? [] : cockpits.filter((x) => (x.s.value === "1") !== x.now).map((x) => ({ task_id: x.t.id, assigned: x.s.value === "1" }));
    for (const r of reports) {
      const d = { task_id: r.t.id };
      if (r.run.checked !== r.a) d.assigned = r.run.checked;
      if (r.view.checked !== r.v) d.viewer = r.view.checked;
      if ("assigned" in d || "viewer" in d) ts.push(d);
    }
    if (ts.length) c.tasks = ts;
    return c;
  };
  const warn = h("div", { class: "notice warn", hidden: "" }), err = h("div", { class: "err", role: "alert" });
  const count = h("span", { class: "hint" });
  const save = h("button", { type: "button", class: "primary", text: "Save" });
  const sync = () => {
    const c = changes(), n = Object.keys(c).filter((k) => k !== "tasks").length + (c.tasks || []).length;
    save.disabled = !n;
    count.textContent = n ? `${n} change${n > 1 ? "s" : ""} not saved` : "No changes";
    const removed = reports.filter((r) => r.a && !r.run.checked);
    const last = removed.filter((r) => !(r.t.assignments || []).some((a) => a.status === "active" && a.employee_id !== p.id));
    warn.hidden = !removed.length;
    warn.textContent = [removed.length ? "Removing an assignment cancels this person's waiting runs of that report." : "",
      last.length ? `Nobody else is assigned to: ${last.map((r) => r.n).join("; ")}. It will stop running until someone is assigned.` : ""].filter(Boolean).join(" ");
  };
  const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  save.addEventListener("click", async () => {
    err.textContent = ""; save.disabled = true;
    try {
      await api("/rpc/access_save", { method: "POST", body: JSON.stringify({ p_user: p.id, p_changes: changes() }) });
      close(); accessTab = "assignments"; render();
    } catch (x) { err.textContent = x.message; save.disabled = false; }
  });

  const find = h("input", { type: "search", placeholder: "Find a report", "aria-label": "Find a report" });
  const trs = reports.map((r) => h("tr", {}, h("td", {}, h("div", { text: `${r.n}${r.t.status !== "active" ? ` (${r.t.status})` : ""}` }),
      r.t.name !== r.n ? h("div", { class: "muted", text: r.t.name }) : null), h("td", {}, r.run), h("td", {}, r.view)));
  find.addEventListener("input", () => { const q = find.value.trim().toLowerCase();
    reports.forEach((r, i) => { trs[i].hidden = !!q && !`${r.n} ${r.t.name}`.toLowerCase().includes(q); }); });
  const body = h("div", { class: "body" },
    active ? null : h("div", { class: "notice warn", text: "This account is not active: access can be removed but not given." }),
    h("h4", { text: "Modules" }),
    admin ? h("p", { class: "hint", text: "Administrators always have full access to every module." })
      : h("div", { class: "grid-2" },
        sm ? field("Sales Management", smSel, "Export Sales, baseline & budget, export rates and the sales master data.") : null,
        xp ? field("Export Performance", xpSel, "The dashboard, all clusters and countries. Uploading data stays with administrators.") : null,
        cockpits.map((c) => field(cockpits.length > 1 ? `Expense Review Cockpit: ${c.t.name}` : "Expense Review Cockpit", c.s, "Runs with the person's own SAP user."))),
    h("h4", { text: "Reports" }),
    h("p", { class: "hint", text: "Assigned: runs the report with their own SAP user and gets its e-mails. View-only: sees the report and can make "
      + "their own Excel with their own SAP user; no e-mails." }),
    find,
    h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Report", "Assigned", "View-only"].map((t) => h("th", { text: t })))), h("tbody", {}, trs))),
    warn, err,
    h("div", { class: "actions" }, save, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: close }), count));
  body.addEventListener("change", sync);
  const overlay = h("div", { class: "overlay" },
    h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": `Access of ${p.full_name}` },
      h("header", {}, h("h3", { text: `Access: ${p.full_name}` }), h("button", { type: "button", class: "small secondary", text: "Close", onclick: close })), body));
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  sync(); find.focus();
}

async function adminAccessManagement() {
  const panel = h("div", { class: "tab-panel", role: "tabpanel" });
  const bar = h("div", { class: "tabbar", role: "tablist", "aria-label": "User and access management" });
  let shown = 0;
  const show = async (key) => {
    const mine = ++shown;
    accessTab = key;
    for (const b of bar.children) { const on = b.dataset.key === key; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    panel.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    let nodes;
    try {
      const out = await ACCESS_TABS.find((t) => t[0] === key)[2]();
      const paged = !Array.isArray(out), acts = paged ? out.actions || [] : [];
      nodes = [acts.length ? h("div", { class: "actions tab-actions" }, acts) : null, ...(paged ? out.content : out)].filter(Boolean);
    } catch (x) { nodes = [h("div", { class: "notice warn", text: x.message })]; }
    if (mine === shown) panel.replaceChildren(...nodes);          // a later tab click wins
  };
  for (const [key, label] of ACCESS_TABS) {
    bar.append(h("button", { type: "button", class: "secondary tab", role: "tab", "data-key": key, onclick: () => show(key) }, label));
  }
  await show(ACCESS_TABS.some((t) => t[0] === accessTab) ? accessTab : "users");
  return [bar, panel];
}
Object.assign(ADMIN_VIEWS, { admin_access: adminAccessManagement });
