// BAH portal - Expense Review Cockpit (migration 20261211007200, runner 1.4.0).
// A separate page for administrators and the assignees of the "Expense Review Cockpit" task: ZKSB1 Cost Element +
// Cost Center combinations checked against the central whitelist. Manual runs only, one at a time, no e-mail.
// Tabs: Expense Review (period, Execute Report, live progress, execution history) - Unmatched Combinations (review,
// Add to Whitelist) - Whitelist Management (search, add, exclude / reactivate, audit history).
// Everything goes through the bah.er_* database functions; no table is read directly. All text is set with
// textContent (h()), never parsed as markup. Loaded after admin.js (field/inp/uid) and before app.js (api/h/fmt).

const ER_PERIOD_LABEL = { fy_to_date: "Current Year to Date", fy_to_previous_month: "Current Year to Last Month" };
const ER_STEPS = [
  ["queued", "Request queued"], ["runner", "Picked up by BAH Runner"], ["sap_login", "SAP login"],
  ["open_tcode", "Open ZKSB1 (no variant)"], ["enter_dates", "Enter Posting Date from / to"],
  ["execute", "Execute report (F8)"], ["soft_warning", "SAP warning confirmed (Enter)"], ["report_ready", "Report displayed"],
  ["export", "Export to spreadsheet"], ["validate", "Check exported columns"], ["process", "Exclude zero values, group combinations"],
  ["upload", "Send result to BAH"], ["match", "Match against the whitelist"], ["complete", "Completed"]];
const ER_STATE_MARK = { done: "✓", running: "", warning: "!", failed: "✕", skipped: "–", pending: "", unreached: "–" };
const ER_STATUS_BADGE = { queued: "info", running: "info", succeeded: "ok", failed: "bad", cancelled: "" };
const ER_POLL_MS = 2000;

let erTab = "review";                 // open tab (kept while the page re-renders)
let erRunId = null;                   // the run shown in the progress panel / Unmatched tab
let erPoll = 0;                       // polling generation: a newer panel stops the older loop
let erWlStatus = "active", erWlQuery = "", erWlPage = 0;
let erRowFilter = "unmatched";

const erRpc = (fn, args = {}) => api(`/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
const erDate = (d) => {
  if (!d) return "—";
  // a timestamp is shown as its Pakistan calendar date; a plain date (posting dates) as it is
  const iso = String(d).includes("T") ? new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }) : String(d);
  const [y, m, day] = iso.slice(0, 10).split("-").map(Number);
  return `${String(day).padStart(2, "0")}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}-${y}`;
};
const erNum = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US"));
const erAmt = (n) => (n === null || n === undefined ? "—"
  : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const erStatusBadge = (s) => h("span", { class: `badge ${ER_STATUS_BADGE[s] ?? ""}`, text: s || "—" });
const erDuration = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
function erKpi(label, value, sub, tone) {
  return h("div", { class: `kpi${tone ? ` er-kpi-${tone}` : ""}` }, h("div", { class: "label", text: label }),
    h("div", { class: "value", text: value }), sub ? h("div", { class: "muted er-kpi-sub", text: sub }) : null);
}
function erModal(title, ...body) {
  const close = () => overlay.remove();
  const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) close(); } },
    h("div", { class: "modal er-modal", role: "dialog", "aria-modal": "true", "aria-label": title },
      h("header", {}, h("h3", { text: title }), h("button", { type: "button", class: "small secondary", text: "Close", onclick: close })),
      h("div", { class: "body" }, ...body)));
  document.body.append(overlay);
  return close;
}
const erDl = (pairs) => h("dl", { class: "dl" }, pairs.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v || "—" })]));

// ------------------------------------------------------------------ page
async function expenseReviewCockpit() {
  const ctx = await erRpc("er_context");
  if (!ctx || !ctx.access) return [h("div", { class: "notice warn", text: "The Expense Review Cockpit is not assigned to you. An administrator can assign it under Tasks." })];
  const panel = h("div", { class: "tab-panel", role: "tabpanel" });
  const bar = h("div", { class: "tabbar", role: "tablist", "aria-label": "Expense Review Cockpit" });
  const tabs = [["review", "Expense Review", () => erReviewTab(ctx, show)], ["unmatched", "Unmatched Combinations", () => erUnmatchedTab()],
                ["whitelist", "Whitelist Management", () => erWhitelistTab()]];
  let shown = 0;
  async function show(key) {
    const mine = ++shown;
    erTab = key; erPoll++;                                    // leaving a tab stops its polling
    for (const b of bar.children) { const on = b.dataset.key === key; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    panel.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    let nodes;
    try { nodes = await tabs.find((t) => t[0] === key)[2](); } catch (x) { nodes = [h("div", { class: "notice warn", text: x.message })]; }
    if (mine === shown) panel.replaceChildren(...nodes);
  }
  for (const [key, label] of tabs) bar.append(h("button", { type: "button", class: "secondary tab", role: "tab", "data-key": key, onclick: () => show(key) }, label));
  await show(tabs.some((t) => t[0] === erTab) ? erTab : "review");
  return [bar, panel];
}

// ------------------------------------------------------------------ tab 1: Expense Review
async function erReviewTab(ctx, show) {
  const problems = [];
  if (!ctx.task_id) problems.push("The Expense Review Cockpit task is not set up yet.");
  else if (!ctx.task_active) problems.push("The Expense Review Cockpit task is inactive (Admin > Tasks).");
  if (!ctx.live_manual_enabled) problems.push("Live SAP runs are switched off by the BAH administrator.");
  for (const p of ctx.readiness || []) problems.push(`SAP: ${p}`);

  const period = h("select", { "aria-label": "Reporting period" },
    Object.entries(ctx.periods).map(([k, v]) => h("option", { value: k, text: v.label })));
  const range = h("div", { class: "er-range" });
  const syncRange = () => { const p = ctx.periods[period.value];
    range.replaceChildren(h("span", { class: "muted", text: "Posting Date" }), h("strong", { text: `${erDate(p.from)}  →  ${erDate(p.to)}` })); };
  period.addEventListener("change", syncRange); syncRange();
  const msg = h("div", { role: "status" });
  const exec = h("button", { class: "primary", text: "Execute Report", disabled: problems.length > 0 });
  const progress = h("div", {});
  const history = h("div", {});

  exec.addEventListener("click", async () => {
    exec.disabled = true; msg.replaceChildren();
    try {
      const r = await erRpc("er_execute", { p_period_option: period.value, p_request_key: `er-${uid()}`.slice(0, 40) });
      if (r.status === "in_progress") {
        msg.replaceChildren(h("div", { class: "notice", text: r.message }));
      }
      if (r.run_id) { erRunId = r.run_id; erProgress(progress, r.run_id, () => { exec.disabled = problems.length > 0; erHistory(history, progress); }); }
      erHistory(history, progress);
    } catch (x) {
      msg.replaceChildren(h("div", { class: "notice warn", text: x.message }));
      exec.disabled = problems.length > 0;
    }
  });

  const head = h("section", { class: "card er-run-card" },
    h("div", { class: "card-head" }, h("h2", { text: "Run the expense review" })),
    h("p", { class: "hint", text: "SAP ZKSB1 without a variant, for the posting dates below. The financial year starts on 1 July. " +
      "Cost Element + Cost Center combinations with a Total Value other than 0 are checked against the active whitelist." }),
    h("div", { class: "er-run-row" }, h("label", { class: "field" }, "Reporting period", period), range, exec),
    problems.length ? h("div", { class: "notice warn" }, h("div", {}, ...problems.map((p) => h("div", { text: p })))) : null,
    msg);
  const nodes = [head, progress, history];
  await erHistory(history, progress);
  const start = ctx.open_run ? ctx.open_run.run_id : erRunId;
  if (start) {
    if (ctx.open_run) exec.disabled = true;
    erRunId = start;
    erProgress(progress, start, () => { exec.disabled = problems.length > 0; erHistory(history, progress); });
  }
  return nodes;
}

// live progress panel: polls er_run_detail every 2 s while the run is queued or running
function erProgress(box, runId, onFinished) {
  const gen = ++erPoll;
  let offset = 0, timer = null;
  const tick = async () => {
    if (gen !== erPoll || !document.body.contains(box)) return;           // another panel / tab took over
    let d;
    try { d = await erRpc("er_run_detail", { p_run: runId }); }
    catch (x) { box.replaceChildren(h("div", { class: "notice warn", text: `Progress unavailable: ${x.message}` })); timer = setTimeout(tick, ER_POLL_MS * 3); return; }
    if (gen !== erPoll) return;
    offset = Date.parse(d.server_time) - Date.now();
    box.replaceChildren(erProgressCard(d, offset));
    if (d.status === "queued" || d.status === "running") timer = setTimeout(tick, ER_POLL_MS);
    else if (onFinished) onFinished(d);
  };
  box.replaceChildren(h("section", { class: "card" }, h("div", { class: "empty", text: "Loading progress…" })));
  tick();
  return () => clearTimeout(timer);
}

function erProgressCard(d, offset) {
  const live = d.status === "queued" || d.status === "running";
  const byKey = Object.fromEntries((d.steps || []).map((s) => [s.step, s]));
  const failedAt = ER_STEPS.findIndex(([k]) => (byKey[k] || {}).state === "failed");
  const lastSeen = ER_STEPS.reduce((n, [k], i) => (byKey[k] ? i : n), -1);
  const rows = ER_STEPS.map(([key, label], i) => {
    let s = byKey[key], state = s ? s.state : "pending";
    if (key === "complete") state = d.status === "succeeded" ? "done" : (d.status === "failed" || d.status === "cancelled") ? "failed" : "pending";
    else if (!s && !live) state = "unreached";                                           // finished: never reported
    else if (!s && live && i === lastSeen + 1 && i > 0) state = "running";              // the step the runner is on
    const when = s ? new Date(s.updated_at).toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi" }) : "";
    const detail = key === "complete" && d.status === "succeeded"
      ? `${erNum(d.unique_combinations)} combinations: ${erNum(d.matched_at_run)} matched, ${erNum(d.unmatched_at_run)} unmatched`
      : key === "complete" && failedAt < 0 && !live && d.status !== "succeeded" ? (d.error_detail || "The run did not finish") : (s && s.detail) || "";
    return h("li", { class: `er-step er-${state}` },
      h("span", { class: "er-mark", "aria-hidden": "true", text: ER_STATE_MARK[state] ?? "" }),
      h("div", { class: "er-step-body" }, h("div", { class: "er-step-label", text: label }), detail ? h("div", { class: "er-step-detail", text: detail }) : null),
      h("span", { class: "er-step-time", text: when }));
  });
  const end = d.finished_at ? Date.parse(d.finished_at) : Date.now() + offset;
  const elapsed = erDuration(end - Date.parse(d.requested_at));
  return h("section", { class: `card er-progress${live ? " er-live" : ""}`, "aria-live": "polite" },
    h("div", { class: "card-head" }, h("h2", { text: live ? "Execution in progress" : "Execution result" }), erStatusBadge(d.status)),
    erDl([["Reporting period", `${ER_PERIOD_LABEL[d.period_option]}: ${erDate(d.period_from)} - ${erDate(d.period_to)}`],
          ["Executed by", `${d.requested_by || "—"}${d.sap_user ? ` (SAP user ${d.sap_user})` : ""}`],
          ["Started", fmt(d.requested_at)], [live ? "Running for" : "Duration", elapsed]]),
    h("ol", { class: "er-steps" }, rows),
    d.status === "succeeded" ? h("div", { class: "kpis er-kpis" },
      erKpi("SAP records", erNum(d.sap_records)), erKpi("Zero value excluded", erNum(d.zero_value_records)),
      erKpi("Unique combinations", erNum(d.unique_combinations)),
      erKpi("Matched", erNum(d.matched_now), `${erNum(d.matched_at_run)} at execution`, "ok"),
      erKpi("Unmatched", erNum(d.unmatched_now), `${erNum(d.unmatched_at_run)} at execution`, d.unmatched_now ? "bad" : "ok")) : null,
    d.status === "succeeded" && d.unmatched_now ? h("div", { class: "actions" },
      h("button", { class: "small primary", text: "Review unmatched combinations", onclick: () => { erTab = "unmatched"; erRowFilter = "unmatched"; render(); } })) : null,
    (d.status === "failed" || d.status === "cancelled") && d.error_detail ? h("div", { class: "notice warn", text: d.error_detail }) : null);
}

async function erHistory(box, progress) {
  const rows = await erRpc("er_runs_list", { p_limit: 50 });
  const cols = [["Executed", (r) => fmt(r.requested_at)], ["Period", (r) => ER_PERIOD_LABEL[r.period_option]],
    ["Posting dates", (r) => `${erDate(r.period_from)} - ${erDate(r.period_to)}`], ["Executed by", (r) => r.requested_by],
    ["Status", (r) => erStatusBadge(r.status)], ["SAP records", (r) => erNum(r.sap_records)],
    ["Unique", (r) => erNum(r.unique_combinations)],
    ["Matched", (r) => r.status === "succeeded" ? erNum(r.matched_now) : "—"],
    ["Unmatched", (r) => r.status === "succeeded" ? h("span", { class: r.unmatched_now ? "er-bad-text" : "", text: erNum(r.unmatched_now) }) : "—"],
    ["", (r) => h("div", { class: "actions" },
      h("button", { class: "small secondary", text: "Progress", onclick: () => { erRunId = r.run_id; erProgress(progress, r.run_id); progress.scrollIntoView({ behavior: "smooth", block: "start" }); } }),
      r.status === "succeeded" ? h("button", { class: "small", text: "Results", onclick: () => { erRunId = r.run_id; erTab = "unmatched"; render(); } }) : null)]];
  box.replaceChildren(h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Execution history" }),
    h("button", { class: "small secondary", text: "Refresh", onclick: () => erHistory(box, progress) })), ...table(cols, rows, "No executions yet.")));
}

// ------------------------------------------------------------------ tab 2: Unmatched Combinations
async function erUnmatchedTab() {
  const runs = (await erRpc("er_runs_list", { p_limit: 50 })).filter((r) => r.status === "succeeded");
  if (!runs.length) return [h("section", { class: "card" }, h("div", { class: "empty", text: "No successful execution yet - run the expense review first." }))];
  if (!runs.some((r) => r.run_id === erRunId)) erRunId = runs[0].run_id;
  const runSel = h("select", { "aria-label": "Execution" }, runs.map((r) => h("option", { value: r.run_id,
    text: `${fmt(r.requested_at)} - ${ER_PERIOD_LABEL[r.period_option]} (${erDate(r.period_from)} - ${erDate(r.period_to)})`, selected: r.run_id === erRunId })));
  const filter = h("select", { "aria-label": "Show" }, [["unmatched", "Unmatched only"], ["matched", "Matched only"], ["all", "All combinations"]]
    .map(([v, t]) => h("option", { value: v, text: t, selected: v === erRowFilter })));
  const quick = h("input", { type: "search", placeholder: "Filter by code or name", "aria-label": "Filter combinations" });
  const out = h("div", {});
  const summary = h("div", { class: "kpis er-kpis" });
  let rows = [];
  const draw = () => {
    const q = quick.value.trim().toLowerCase();
    const shown = q ? rows.filter((r) => [r.cost_element, r.cost_element_name, r.cost_center, r.cost_center_name, r.functional_areas]
      .some((v) => String(v || "").toLowerCase().includes(q))) : rows;
    const cols = [["Functional Area", (r) => r.functional_areas || "—"], ["Cost Element", (r) => h("span", { class: "mono", text: r.cost_element })],
      ["Cost Element Name", (r) => r.cost_element_name || "—"], ["Cost Center", (r) => h("span", { class: "mono", text: r.cost_center })],
      ["Cost Center Name", (r) => r.cost_center_name || "—"],
      ["Total Value", (r) => h("span", { class: `er-amt${Number(r.total_value) < 0 ? " er-neg" : ""}`, text: erAmt(r.total_value) })],
      ["Records", (r) => erNum(r.record_count)],
      ["Status", (r) => h("span", { class: `badge ${r.matched ? "ok" : "bad"}`, text: r.matched ? "Matched" : r.whitelist_status === "excluded" ? "Unmatched (excluded)" : "Unmatched" })],
      ["", (r) => r.matched ? null : h("button", { class: "small primary", text: "Add to Whitelist", onclick: () => erReviewAdd(r, runSel.value, load) })]];
    out.replaceChildren(...table(cols, shown, rows.length ? "Nothing matches the filter." : erRowFilter === "unmatched" ? "No unmatched combinations - every combination is on the whitelist." : "No combinations."),
      h("p", { class: "hint", text: `${shown.length} of ${rows.length} shown. Sorted by status, then by absolute Total Value.` }));
  };
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const [list, all] = await Promise.all([erRpc("er_run_rows", { p_run: runSel.value, p_filter: filter.value }),
                                           erRpc("er_run_detail", { p_run: runSel.value })]);
    rows = list;
    summary.replaceChildren(erKpi("Unique combinations", erNum(all.unique_combinations)), erKpi("Matched", erNum(all.matched_now), null, "ok"),
      erKpi("Unmatched", erNum(all.unmatched_now), null, all.unmatched_now ? "bad" : "ok"),
      erKpi("Posting dates", `${erDate(all.period_from)} - ${erDate(all.period_to)}`, ER_PERIOD_LABEL[all.period_option], "text"));
    draw();
  }
  runSel.addEventListener("change", () => { erRunId = runSel.value; load(); });
  filter.addEventListener("change", () => { erRowFilter = filter.value; load(); });
  quick.addEventListener("input", draw);
  await load();
  return [h("section", { class: "card" }, h("div", { class: "er-toolbar" }, h("label", { class: "field" }, "Execution", runSel),
      h("label", { class: "field" }, "Show", filter), h("label", { class: "field" }, "Filter", quick)), summary),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Combinations" })),
      h("p", { class: "hint", text: "Add a combination only after confirming it is an approved Cost Element / Cost Center pairing. " +
        "If the SAP posting itself is wrong, arrange the correction in SAP instead." }), out)];
}

// review dialog before adding a combination from a run
function erReviewAdd(r, runId, reload) {
  const note = h("textarea", { rows: 2, maxlength: 300, placeholder: "Optional: approval reference or reason" });
  const err = h("div", { class: "error", role: "alert" });
  const ok = h("button", { class: "primary", text: "Confirm - add to whitelist" });
  const close = erModal("Review before adding to the whitelist",
    erDl([["Cost Element", `${r.cost_element} - ${r.cost_element_name || ""}`], ["Cost Center", `${r.cost_center} - ${r.cost_center_name || ""}`],
          ["Functional Area", r.functional_areas], ["Total Value", erAmt(r.total_value)], ["Records", erNum(r.record_count)],
          ["Current status", r.whitelist_status === "excluded" ? "On the whitelist but EXCLUDED - adding reactivates it" : "Not on the whitelist"]]),
    h("label", { class: "field" }, "Note", note), err,
    h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    ok.disabled = true; err.textContent = "";
    try {
      const res = await erRpc("er_whitelist_add", { p_cost_element: r.cost_element, p_cost_element_name: r.cost_element_name,
        p_cost_center: r.cost_center, p_cost_center_name: r.cost_center_name, p_functional_area: r.functional_areas,
        p_run: runId, p_reason: note.value.trim() || null });
      close();
      erToast(res.outcome === "already_active" ? "Already on the whitelist - nothing added." : res.outcome === "reactivated"
        ? "Whitelist entry reactivated - the combination is now Matched." : "Added to the whitelist - the combination is now Matched.");
      await reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

function erToast(text) {
  const t = h("div", { class: "er-toast", role: "status", text });
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
}

// ------------------------------------------------------------------ tab 3: Whitelist Management
async function erWhitelistTab() {
  const PAGE = 100;
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Whitelist status" });
  const search = h("input", { type: "search", value: erWlQuery, placeholder: "Search Cost Element, Cost Element Name, Cost Center or Cost Center Name",
    "aria-label": "Search the whitelist" });
  const out = h("div", {}), pager = h("div", { class: "actions er-pager" }), recent = h("div", {});
  let debounce = 0;
  const setSeg = () => { for (const b of seg.children) b.classList.toggle("on", b.dataset.v === erWlStatus); };
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const res = await erRpc("er_whitelist_search", { p_status: erWlStatus, p_query: erWlQuery || null, p_limit: PAGE, p_offset: erWlPage * PAGE });
    const cols = [["Cost Element", (w) => h("span", { class: "mono", text: w.cost_element })], ["Cost Element Name", (w) => w.cost_element_name || "—"],
      ["Cost Center", (w) => h("span", { class: "mono", text: w.cost_center })], ["Cost Center Name", (w) => w.cost_center_name || "—"],
      ["Source", (w) => ({ legacy_import: "Legacy Excel", manual: "Added manually", unmatched_run: "From an execution" }[w.source] || w.source)],
      [erWlStatus === "active" ? "Added" : "Excluded", (w) => erWlStatus === "active"
        ? `${erDate(w.created_at)}${w.created_by ? ` · ${w.created_by}` : ""}`
        : h("div", {}, `${erDate(w.status_changed_at)} · ${w.status_changed_by || "—"}`, w.status_reason ? h("div", { class: "muted", text: w.status_reason }) : null)],
      ["", (w) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => erEntryHistory(w) }),
        erWlStatus === "active" ? h("button", { class: "small danger", text: "Exclude", onclick: () => erChangeStatus(w, "excluded", refresh) })
                                : h("button", { class: "small primary", text: "Reactivate", onclick: () => erChangeStatus(w, "active", refresh) }))]];
    out.replaceChildren(...table(cols, res.rows, erWlQuery ? "No entries match the search." : erWlStatus === "active" ? "The whitelist is empty." : "No excluded entries."));
    const from = res.total ? erWlPage * PAGE + 1 : 0, to = Math.min(res.total, (erWlPage + 1) * PAGE);
    pager.replaceChildren(h("span", { class: "muted", text: `${erNum(from)}-${erNum(to)} of ${erNum(res.total)} ${erWlStatus} entries` }),
      h("button", { class: "small secondary", text: "Previous", disabled: erWlPage === 0, onclick: () => { erWlPage--; load(); } }),
      h("button", { class: "small secondary", text: "Next", disabled: to >= res.total, onclick: () => { erWlPage++; load(); } }));
  }
  const refresh = () => Promise.all([load(), erRecent(recent)]);
  for (const [v, t] of [["active", "Active"], ["excluded", "Excluded"]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { erWlStatus = v; erWlPage = 0; setSeg(); load(); } }));
  }
  setSeg();
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { erWlQuery = search.value.trim(); erWlPage = 0; load(); }, 300); });
  await Promise.all([load(), erRecent(recent)]);
  return [h("section", { class: "card" },
      h("div", { class: "card-head" }, h("h2", { text: "Approved combinations" }),
        h("button", { class: "small primary", text: "Add combination", onclick: () => erManualAdd(refresh) })),
      h("div", { class: "er-toolbar" }, seg, search), out, pager),
    recent];
}

async function erRecent(box) {
  const rows = await erRpc("er_whitelist_audit", { p_id: null, p_limit: 20 });
  const label = { added: "Added", excluded: "Excluded", reactivated: "Reactivated", imported: "Imported" };
  box.replaceChildren(h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Recent whitelist changes" })),
    ...table([["When", (r) => fmt(r.at)], ["Change", (r) => h("span", { class: `badge ${r.action === "excluded" ? "warn" : "ok"}`, text: label[r.action] || r.action })],
      ["Cost Element", (r) => h("span", { class: "mono", text: r.cost_element })], ["Cost Center", (r) => h("span", { class: "mono", text: r.cost_center })],
      ["By", (r) => r.actor], ["Reason / note", (r) => r.reason || "—"]], rows, "No changes yet (the legacy import is not listed here).")));
}

function erManualAdd(reload) {
  const f = { ce: inp("", { maxlength: 12, placeholder: "e.g. 51100026" }), cen: inp("", { maxlength: 120 }),
              cc: inp("", { maxlength: 12, placeholder: "e.g. 1110305001" }), ccn: inp("", { maxlength: 120 }),
              fa: inp("", { maxlength: 200 }), note: inp("", { maxlength: 300, placeholder: "Approval reference or reason" }) };
  const err = h("div", { class: "error", role: "alert" });
  const ok = h("button", { class: "primary", text: "Add to whitelist" });
  const close = erModal("Add a combination to the whitelist",
    h("div", { class: "grid-2" }, field("Cost Element", f.ce), field("Cost Element Name", f.cen), field("Cost Center", f.cc),
      field("Cost Center Name", f.ccn), field("Functional Area (optional)", f.fa), field("Note (optional)", f.note)),
    h("p", { class: "hint", text: "Codes are matched without leading zeros (0051100026 = 51100026). An existing entry is never duplicated; an excluded one is reactivated." }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = "";
    if (!f.ce.value.trim() || !f.cc.value.trim()) { err.textContent = "Cost Element and Cost Center are required."; return; }
    ok.disabled = true;
    try {
      const res = await erRpc("er_whitelist_add", { p_cost_element: f.ce.value, p_cost_element_name: f.cen.value, p_cost_center: f.cc.value,
        p_cost_center_name: f.ccn.value, p_functional_area: f.fa.value || null, p_run: null, p_reason: f.note.value.trim() || null });
      close();
      erToast(res.outcome === "already_active" ? "This combination is already on the whitelist - nothing added."
        : res.outcome === "reactivated" ? "The excluded entry was reactivated." : "Combination added to the whitelist.");
      reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

function erChangeStatus(w, status, reload) {
  const excl = status === "excluded";
  const reason = h("textarea", { rows: 2, maxlength: 300, placeholder: excl ? "Required: why is this combination no longer approved?" : "Optional note" });
  const err = h("div", { class: "error", role: "alert" });
  const ok = h("button", { class: excl ? "danger" : "primary", text: excl ? "Exclude from the whitelist" : "Reactivate" });
  const close = erModal(excl ? "Exclude a whitelist entry" : "Reactivate a whitelist entry",
    erDl([["Cost Element", `${w.cost_element} - ${w.cost_element_name || ""}`], ["Cost Center", `${w.cost_center} - ${w.cost_center_name || ""}`]]),
    h("p", { class: "hint", text: excl ? "The entry is kept (soft exclusion) and can be reactivated later. Until then the combination is reported as Unmatched."
                                       : "The combination counts as Matched again in every execution result." }),
    h("label", { class: "field" }, excl ? "Reason" : "Note", reason), err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = "";
    if (excl && !reason.value.trim()) { err.textContent = "Please give a reason for the exclusion."; return; }
    ok.disabled = true;
    try {
      await erRpc("er_whitelist_set_status", { p_id: w.id, p_status: status, p_reason: reason.value.trim() || null });
      close(); erToast(excl ? "Entry excluded." : "Entry reactivated."); reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

async function erEntryHistory(w) {
  const body = h("div", {}, h("div", { class: "empty", text: "Loading…" }));
  erModal(`History: ${w.cost_element} / ${w.cost_center}`, body);
  try {
    const rows = await erRpc("er_whitelist_audit", { p_id: w.id, p_limit: 100 });
    body.replaceChildren(...table([["When", (r) => fmt(r.at)], ["Change", (r) => r.action], ["By", (r) => r.actor], ["Reason / note", (r) => r.reason || "—"]],
      rows, "No history."));
  } catch (x) { body.replaceChildren(h("div", { class: "notice warn", text: x.message })); }
}

// ------------------------------------------------------------------ Admin > Tasks: the cockpit task (access only)
// The cockpit task has no schedule, no e-mail and no Run Now: an administrator only chooses who may use the cockpit
// (assigned employees) and whether it is active.
async function editCockpitTask(id) {
  const [t] = await api(`/tasks?select=id,name,status,assignments(id,employee_id,status)&id=eq.${id}`);
  const asg = t.assignments || [];
  const status = sel(t.status, [["active", "Active"], ["inactive", "Inactive"]]);
  const err = h("div", { class: "error", role: "alert" });
  let boxes = [];
  const save = h("button", { class: "primary", text: "Save changes", disabled: true });
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name")).filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { boxes = entries; save.disabled = false; }, onChange: () => {} });
  save.addEventListener("click", async () => {
    save.disabled = true; err.textContent = "";
    try {
      await api(`/tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: status.value }) });
      for (const { p, a, box } of boxes) {
        if (box.checked && !a) await api("/assignments", { method: "POST", body: JSON.stringify({ task_id: id, employee_id: p.id, created_by: me.user_id }) });
        else if (a && box.checked !== (a.status === "active"))
          await api(`/assignments?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: box.checked ? "active" : "inactive" }) });
      }
      tab = "admin_tasks"; render();
    } catch (x) { err.textContent = x.message; save.disabled = false; }
  });
  mainArea().replaceChildren(h("div", { class: "task-form" },
    pageHead(`Edit: ${t.name}`, "Who may use the Expense Review Cockpit. Runs are started on the cockpit page only - no schedule, no e-mail."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Status" }), h("div", { class: "grid-2" }, field("Status", status))),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Users with access" }), picker.el,
      h("p", { class: "hint", text: "Administrators always have access." })),
    err,
    h("div", { class: "sticky-actions" }, h("span", {}),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save))));
  picker.start();
}

// the menu entry: a section of its own, shown only to users with access (me.er_access, set at sign-in)
const ER_NAV = ["Expense review", ["expense_review", "Expense Review Cockpit",
  "ZKSB1 Cost Element / Cost Center combinations checked against the approved whitelist."]];
function withExpenseReviewNav(nav) {
  if (!me || !me.er_access) return nav;
  const at = nav.findIndex((n, i) => i > 0 && typeof n === "string");        // after the first menu section
  return at < 0 ? [...nav, ...ER_NAV] : [...nav.slice(0, at), ...ER_NAV, ...nav.slice(at)];
}
const ER_VIEWS = { expense_review: expenseReviewCockpit };
