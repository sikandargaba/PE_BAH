// BAH portal - Email Subscriptions (migration 20261228014700). A person has an existing report e-mailed on their own schedule: the newest
// available report, or a fresh one from SAP. Who may use the page, which reports are offered, the schedule and every check are decided by the
// database (bah.es_*); this page only shows and sends. Loaded after admin.js (emailChips) and account.js (rpc), before app.js.
const ES_NAV = ["email_subscriptions", "Email Subscriptions", "Have your reports e-mailed automatically, on the days and at the time you choose."];
const ES_VIEWS = { email_subscriptions: esPage };
const ES_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ES_MODES = { latest: ["Send the latest available report", "Sends the newest finished report. SAP is not started."],
  fresh: ["Generate a fresh report through SAP before sending", "Runs with your own SAP user. If a report from the last 2 hours exists, that one is sent and SAP is not started again."] };
let esEditing = null, esMessage = null;                       // the open form ({} = new) and the message shown once after an action

const esList = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
function esSchedule(s) {
  const days = s.weekdays || [];
  const when = s.frequency === "daily" ? "Daily" : s.frequency === "monthly" ? `Monthly on ${esList((s.month_days || []).map(String))}`
    : days.join() === "1,2,3,4,5" ? "Monday to Friday" : `Weekly on ${esList(days.map((d) => ES_DAYS[d - 1]))}`;
  return `${when} at ${s.run_time}`;
}
function esLast(d) {
  if (!d) return "Nothing sent yet";
  const at = d.status === "sent" ? d.sent_at : d.due_at;
  return h("div", {}, badge(d.status), h("div", { class: "muted", text: fmt(at) }), d.status !== "sent" && d.error ? h("div", { class: "muted es-why", text: d.error }) : null);
}

async function esPage() {
  const [list, reports, mail, users] = await Promise.all([rpc("es_list"), rpc("es_reports"), optionalRpc("my_mail_sign_in", {}, null), me.is_admin ? rpc("es_users") : null]);
  const ready = !mail || mail.verified !== false, content = [];
  if (esMessage) { content.push(h("div", { class: `notice ${esMessage.bad ? "warn" : ""}`, role: "status", text: esMessage.text })); esMessage = null; }
  if (!ready) {
    content.push(h("div", { class: "notice warn", role: "alert" }, `Your e-mail sign-in is not verified: ${mail.problem}. Subscriptions are sent only from your own mailbox, so nothing is sent until Test connection has passed. `,
      h("button", { type: "button", class: "small", text: "Open My Credentials", onclick: () => { tab = "sap_credentials"; render(); } })));
  }
  const act = (label, fn, cls = "secondary") => h("button", { type: "button", class: `small ${cls}`, text: label, onclick: async (e) => {
    const b = e.target; b.disabled = true;
    try { if ((await fn()) === false) { b.disabled = false; return; } }
    catch (x) { esMessage = { bad: true, text: x.message }; }
    render();
  } });
  const set = (s, status, done) => rpc("es_set_status", { p_id: s.id, p_status: status }).then(() => { esMessage = { text: done }; });
  if (esEditing) content.push(esForm(esEditing, reports));
  const everyone = list.some((s) => !s.mine);
  content.push(h("div", { class: "es-table" }, ...table([
    ["Report", (s) => h("div", {}, h("strong", { text: s.report }), everyone ? h("div", { class: "muted", text: s.owner }) : null)],
    ["Schedule", (s) => esSchedule(s)],
    ["Delivery mode", (s) => (s.mode === "fresh" ? "Fresh from SAP" : "Latest available")],
    ["Recipients", (s) => h("div", {}, s.to.map((x) => h("div", { text: x })), s.cc.map((x) => h("div", { class: "muted", text: `CC: ${x}` })))],
    ["Status", (s) => h("div", {}, badge(s.status), s.pause_reason ? h("div", { class: "muted es-why", text: s.pause_reason }) : null)],
    ["Next delivery", (s) => (s.next_run_at ? fmt(s.next_run_at) : "—")],
    ["Last delivery", (s) => esLast(s.last)],
    ["", (s) => h("div", { class: "actions" },
      s.mine ? act("Edit", () => { esEditing = s; }) : null,
      s.status === "active" ? act("Pause", () => set(s, "paused", `${s.report}: paused.`)) : s.mine ? act("Resume", () => set(s, "active", `${s.report}: resumed.`)) : null,
      act("Delivery log", async () => { await esLog(s); return false; }),
      act("Delete", () => (confirm(`Delete the subscription for "${s.report}"? No more e-mails are sent for it. The delivery log is kept.`) ? set(s, "deleted", `${s.report}: subscription deleted.`) : false), "danger"))],
  ], list, "No subscriptions yet. Select New subscription to create the first one.")));
  if (users) content.push(esUsersCard(users));
  const add = h("button", { type: "button", class: "primary", text: "New subscription", disabled: !ready || !reports.length, onclick: () => { esEditing = {}; render(); } });
  if (!reports.length) content.unshift(h("div", { class: "notice", text: "You have no reports to subscribe to yet. Ask the PharmEvo Hub administrator for access to a report." }));
  return { actions: esEditing ? [] : [add], content };
}

function esForm(s, reports) {
  const editing = !!s.id;
  const known = !editing || reports.some((r) => r.task_id === s.task_id);
  const report = h("select", { required: true }, h("option", { value: "", text: "Select a report" }), ...reports.map((r) => h("option", { value: r.task_id, text: r.name })));
  report.value = known ? s.task_id || "" : "";
  const reportHint = h("div", { class: "hint" });
  let mode = s.mode || "latest", frequency = s.frequency || "daily";
  const days = new Set(s.weekdays || []), dates = new Set(s.month_days || []);
  const time = h("input", { type: "time", required: true, value: s.run_time || "09:00", "aria-label": "Delivery time" });
  const to = emailChips(s.to || [me.email], "Add To address and press Enter"), cc = emailChips(s.cc || [], "Add CC address and press Enter");
  const toggle = (set, value, text, label) => h("button", { type: "button", class: `secondary es-pick ${set.has(value) ? "on" : ""}`, "aria-pressed": String(set.has(value)), "aria-label": label || text, text, onclick: (e) => {
    set.has(value) ? set.delete(value) : set.add(value);
    e.target.classList.toggle("on", set.has(value)); e.target.setAttribute("aria-pressed", String(set.has(value))); summary();
  } });
  const weekly = h("div", { class: "field" }, "Days", h("div", { class: "es-picks", role: "group", "aria-label": "Days of the week" }, ES_DAYS.map((d, i) => toggle(days, i + 1, d))));
  const monthly = h("div", { class: "field" }, "Dates", h("div", { class: "es-picks es-dates", role: "group", "aria-label": "Dates of the month" }, Array.from({ length: 31 }, (_, i) => toggle(dates, i + 1, String(i + 1), `Date ${i + 1}`))),
    h("div", { class: "hint", text: "In a month without the 29th, 30th or 31st, the e-mail is sent on the last day." }));
  const freq = h("select", { onchange: () => { frequency = freq.value; draw(); } }, ...[["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]].map(([v, l]) => h("option", { value: v, text: l })));
  freq.value = frequency;
  const radios = Object.entries(ES_MODES).map(([k, [title, text]]) => {
    const box = h("input", { type: "radio", name: "es_mode", value: k, checked: mode === k, onchange: () => { mode = k; } });
    return { k, box, why: h("span", { class: "hint", text }), text, title };
  });
  const line = h("div", { class: "notice", role: "status" }), err = h("div", { class: "error", role: "alert" });
  const sorted = (set) => [...set].sort((a, b) => a - b);
  const summary = () => {
    const missing = (frequency === "weekly" && !days.size) || (frequency === "monthly" && !dates.size);
    line.textContent = missing ? (frequency === "weekly" ? "Select at least one day." : "Select at least one date.")
      : `Delivery: ${esSchedule({ frequency, weekdays: sorted(days), month_days: sorted(dates), run_time: time.value || "--:--" })}, Pakistan time.`;
  };
  const draw = () => {
    weekly.hidden = frequency !== "weekly"; monthly.hidden = frequency !== "monthly";
    const r = reports.find((x) => x.task_id === report.value), fresh = radios.find((x) => x.k === "fresh"), problem = r && r.fresh_problem;
    reportHint.textContent = r ? (r.last_report_at ? `Latest report: ${fmt(r.last_report_at)}` : "No finished report yet.") : known ? "" : "You no longer have access to the report of this subscription. Select another one.";
    fresh.box.disabled = !!problem; fresh.why.textContent = problem ? `Not available for this report: ${problem}.` : fresh.text;
    if (problem && mode === "fresh") { mode = "latest"; radios.find((x) => x.k === "latest").box.checked = true; }
    summary();
  };
  report.addEventListener("change", draw); time.addEventListener("input", summary);
  const save = h("button", { class: "primary", text: editing ? "Save changes" : "Save subscription" });
  const form = h("form", { class: "card form-card es-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const toList = to.values(), ccList = cc.values();
    const problem = !report.value ? "Select a report." : frequency === "weekly" && !days.size ? "Select at least one day." : frequency === "monthly" && !dates.size ? "Select at least one date."
      : !time.value ? "Enter a delivery time." : to.pendingInvalid() || cc.pendingInvalid() ? "Correct the e-mail address that is not valid." : !toList.length ? "Enter at least one To recipient." : "";
    if (problem) { err.textContent = problem; return; }
    save.disabled = true;
    try {
      await rpc("es_save", { p_id: s.id || null, p: { task_id: report.value, mode, frequency, weekdays: sorted(days), month_days: sorted(dates), run_time: time.value, to: toList, cc: ccList } });
      esEditing = null; esMessage = { text: editing ? "Subscription saved." : "Subscription created." }; render();
    } catch (x) { err.textContent = x.message.charAt(0).toUpperCase() + x.message.slice(1); save.disabled = false; }
  } }, h("h2", { text: editing ? "Edit subscription" : "New subscription" }),
    h("div", { class: "grid-1" }, h("label", { class: "field" }, "Report", report, reportHint)),
    h("div", { class: "field" }, "Delivery mode", h("div", { class: "es-modes", role: "radiogroup", "aria-label": "Delivery mode" }, radios.map((r) => h("label", {}, r.box, h("span", {}, h("strong", { text: r.title }), r.why))))),
    h("div", { class: "grid-2" }, h("label", { class: "field" }, "Frequency", freq), h("label", { class: "field" }, "Delivery time (Pakistan time)", time)),
    weekly, monthly,
    h("div", { class: "grid-2" }, h("div", { class: "field" }, "To", to.el), h("div", { class: "field" }, "CC (optional)", cc.el)),
    line, err, h("div", { class: "actions" }, save, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => { esEditing = null; render(); } })));
  for (const ev of ["input", "click"]) form.addEventListener(ev, () => { err.textContent = ""; }, true);       // an old message goes once something is changed
  draw();
  return form;
}

async function esLog(s) {
  const rows = await rpc("es_log", { p_id: s.id });
  const err = h("div", { class: "error", role: "alert" });
  const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const again = (d) => h("button", { type: "button", class: "small secondary", text: "Send again", onclick: async (e) => {
    e.target.disabled = true;
    try { await rpc("es_send_again", { p_delivery: d.id }); close(); esMessage = { text: `${s.report}: sent again within a few minutes. The result appears under Last delivery.` }; render(); }
    catch (x) { err.textContent = x.message; e.target.disabled = false; }
  } });
  const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) close(); } },
    h("div", { class: "modal es-log", role: "dialog", "aria-modal": "true", "aria-label": "Delivery log" }, h("header", {}, h("h3", { text: `Delivery log: ${s.report}` }), h("button", { type: "button", class: "small secondary", text: "Close", onclick: close })),
      h("div", { class: "body" }, err, ...table([
        ["Due", (d) => h("div", {}, fmt(d.due_at), d.trigger === "send_again" ? h("div", { class: "muted", text: "Sent again by you" }) : null)],
        ["Status", (d) => h("div", {}, badge(d.status), d.next_attempt_at ? h("div", { class: "muted", text: `Next try ${fmt(d.next_attempt_at)}` }) : null)],
        ["Report from SAP", (d) => (d.report_at ? h("div", {}, fmt(d.report_at), h("div", { class: "muted", text: { latest: "Latest available", reused: "Existing report used", fresh: "Fresh run" }[d.source] || "" })) : "—")],
        ["Sent", (d) => fmt(d.sent_at)],
        ["Recipients", (d) => (d.recipients ? h("div", {}, d.recipients.map((x) => h("div", { text: x })), (d.cc || []).map((x) => h("div", { class: "muted", text: `CC: ${x}` }))) : "—")],
        ["Reason", (d) => (d.status !== "sent" && d.error) || "—"],
        ["", (d) => (s.mine && d === rows[0] && d.status === "failed" ? again(d) : "")],
      ], rows, "Nothing has been sent yet."))));
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
}

// administrators: who may use the page (administrators always may)
function esUsersCard(users) {
  const err = h("div", { class: "error", role: "alert" });
  return h("div", { class: "card es-users" }, h("h2", { text: "Who can use Email Subscriptions" }), err, ...table([
    ["User", (u) => h("div", {}, u.name, h("div", { class: "muted", text: u.email }))],
    ["E-mail sign-in", (u) => (u.mail_problem ? h("div", {}, badge("not verified"), h("div", { class: "muted", text: u.mail_problem })) : badge("verified"))],
    ["Access", (u) => { const box = h("input", { type: "checkbox", checked: u.on, "aria-label": `Access for ${u.name}`, onchange: async () => {
      box.disabled = true; err.textContent = "";
      try { await rpc("es_user_set", { p_user: u.user_id, p_on: box.checked }); } catch (x) { box.checked = !box.checked; err.textContent = x.message; }
      box.disabled = false;
    } }); return box; }]], users, "No users."));
}
