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
  ["upload", "Send result to PharmEvo Hub"], ["match", "Match against the whitelist"], ["complete", "Completed"]];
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

// ------------------------------------------------------------------ dashboard card (18-Dec-2026)
// Summary of the latest successful execution on the Dashboard (admin and employee): the same figures as the Unmatched
// Combinations tab (Matched / Unmatched against today's whitelist). Shown only to users with cockpit access; null otherwise.
async function erDashboardCard() {
  const ctx = await erRpc("er_context");
  if (!ctx || !ctx.access) return null;
  const run = (await erRpc("er_runs_list", { p_limit: 20 })).find((r) => r.status === "succeeded");
  const open = () => { if (run) erRunId = run.run_id; erTab = "unmatched"; tab = "expense_review"; render(); };
  const head = h("div", { class: "dash-card-head" }, h("h3", { text: "Expense Review Cockpit" }),
    h("div", { class: "dash-src" }, h("span", { text: run ? `Executed ${fmt(run.requested_at)}` : "No successful execution yet" }),
      h("button", { type: "button", class: "link er-open", text: "Open cockpit", onclick: open })));
  if (!run) return h("section", { class: "dash-card" }, head);
  return h("section", { class: "dash-card" }, head,
    h("div", { class: "muted er-dash-period", text: `${ER_PERIOD_LABEL[run.period_option] || ""} (${erDate(run.period_from)} - ${erDate(run.period_to)})` }),
    h("div", { class: "dash-kpis" }, kpiTile("Unique combinations", erNum(run.unique_combinations)),
      kpiTile("Matched", erNum(run.matched_now), null, "ok"),
      kpiTile("Unmatched", erNum(run.unmatched_now), null, Number(run.unmatched_now) ? "bad" : "ok")));
}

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
  return [bar, panel, (ctx.task_id && await reportNoteCard(ctx.task_id)) || ""];
}

// ------------------------------------------------------------------ tab 1: Expense Review
async function erReviewTab(ctx, show) {
  const problems = [];
  if (!ctx.task_id) problems.push("The Expense Review Cockpit task is not set up yet.");
  else if (!ctx.task_active) problems.push("The Expense Review Cockpit task is inactive (Admin > Tasks).");
  if (!ctx.live_manual_enabled) problems.push("Live SAP runs are switched off by the PharmEvo Hub administrator.");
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
      ["", (r) => r.matched ? null : h("button", { class: "small primary", text: "Add to Whitelist", onclick: (e) => erQuickAdd(e.currentTarget, r, runSel.value, load) })]];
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
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Combinations" }),
        h("button", { class: "small secondary", text: "Export to Excel", title: "The execution's unmatched combinations with names, functional area and total value",
                      onclick: (e) => erExportUnmatched(e.currentTarget, runs.find((x) => x.run_id === runSel.value)) })),
      h("p", { class: "hint", text: "Add a combination only after confirming it is an approved Cost Element / Cost Center pairing. " +
        "If the SAP posting itself is wrong, arrange the correction in SAP instead." }), out)];
}

// Add to Whitelist from a run: one click, Cost Element + Cost Center only (owner 11-Dec-2026: no review screen, no
// extra fields). er_whitelist_add keeps its rules: never a duplicate, an excluded entry is reactivated.
async function erQuickAdd(btn, r, runId, reload) {
  btn.disabled = true; btn.textContent = "Adding…";
  try {
    const res = await erRpc("er_whitelist_add", { p_cost_element: r.cost_element, p_cost_element_name: null,
      p_cost_center: r.cost_center, p_cost_center_name: null, p_functional_area: null, p_run: runId, p_reason: null });
    erToast(res.outcome === "already_active" ? `${r.cost_element} / ${r.cost_center} is already on the whitelist - nothing added.`
      : res.outcome === "reactivated" ? `${r.cost_element} / ${r.cost_center}: excluded entry reactivated - now Matched.`
      : `${r.cost_element} / ${r.cost_center} added to the whitelist - now Matched.`);
    await reload();
  } catch (x) {
    btn.disabled = false; btn.textContent = "Add to Whitelist";
    erToast(`Not added: ${x.message}`);
  }
}

// Export to Excel: the selected execution's unmatched combinations (current match), with the on-screen columns Functional Area
// to Total Value (owner 17-Dec-2026); Total Value is a real number so it can be summed, codes stay text
async function erExportUnmatched(btn, run) {
  if (!run) return;
  btn.disabled = true;
  try {
    const rows = await erRpc("er_run_rows", { p_run: run.run_id, p_filter: "unmatched" });
    if (!rows.length) { erToast("No unmatched combinations in this execution - nothing to export."); return; }
    const iso = (d) => String(d || "").slice(0, 10);
    erDownload(erXlsx("Unmatched", ["Functional Area", "Cost Element", "Cost Element Name", "Cost Center", "Cost Center Name", "Total Value"],
                      rows.map((r) => [r.functional_areas, r.cost_element, r.cost_element_name, r.cost_center, r.cost_center_name,
                                       { amount: r.total_value }]), [18, 14, 34, 14, 34, 20]),
               `Unmatched_Combinations_${iso(run.period_from)}_${iso(run.period_to)}.xlsx`);
  } catch (x) { erToast(`Export failed: ${x.message}`); } finally { btn.disabled = false; }
}

// ------------------------------------------------------------------ Excel (.xlsx) in the browser, no library
// An .xlsx file is a ZIP of XML parts. Reading inflates with the browser's DecompressionStream ("deflate-raw");
// writing stores the parts uncompressed. Only what the cockpit needs: the first sheet, text and number cells.
const ER_XLSX_MAX_BYTES = 2 * 1024 * 1024;
const ER_UPLOAD_MAX_ROWS = 5000;

async function erUnzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
  const bad = () => new Error("This is not a valid .xlsx workbook.");
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad();
  const files = {};
  for (let k = 0, n = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true); k < n; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw bad();
    const nlen = dv.getUint16(p + 28, true);
    files[dec.decode(u8.subarray(p + 46, p + 46 + nlen))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true),
                                                              off: dv.getUint32(p + 42, true) };
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = files[name];
    if (!f) return null;
    const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    const data = u8.subarray(start, start + f.size);
    if (f.method === 0) return dec.decode(data);
    if (f.method !== 8 || typeof DecompressionStream === "undefined") throw new Error("This browser cannot read the workbook - use a current Edge or Chrome.");
    return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}

const erColIndex = (ref) => { let n = 0; for (const ch of String(ref).replace(/[0-9]+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

// Minimal XML reading with regular expressions: the portal's CSP (require-trusted-types-for 'script') does not allow
// DOMParser.parseFromString, and the SpreadsheetML parts needed here are simple and machine-written.
const erXmlText = (s) => String(s ?? "").replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (_, hex, dec, n) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec))
      : { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[n.toLowerCase()]);
const erAttr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attrs); return m ? erXmlText(m[1]) : null; };
const erTags = (xml, tag) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, "g"))]
  .map((m) => ({ attrs: m[1], body: m[2] || "" }));
const erTexts = (xml) => erTags(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map((t) => erXmlText(t.body)).join("");

// the first worksheet as an array of rows (each an array of cell texts)
async function erReadFirstSheet(file) {
  const get = await erUnzip(await file.arrayBuffer());
  const wb = await get("xl/workbook.xml");
  if (!wb) throw new Error("This is not a valid .xlsx workbook.");
  const first = erTags(wb, "sheet")[0];
  const rid = first && (/\s\w+:id\s*=\s*"([^"]*)"/.exec(first.attrs) || [])[1];
  let path = "xl/worksheets/sheet1.xml";
  const rels = await get("xl/_rels/workbook.xml.rels");
  if (rels && rid) {
    for (const r of erTags(rels, "Relationship")) {
      if (erAttr(r.attrs, "Id") === rid) { const t = erAttr(r.attrs, "Target") || ""; path = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""); }
    }
  }
  const ss = await get("xl/sharedStrings.xml");
  const shared = ss ? erTags(ss, "si").map((si) => erTexts(si.body)) : [];
  const sheet = await get(path);
  if (!sheet) throw new Error("The workbook has no readable sheet.");
  const rows = [];
  for (const r of erTags(sheet, "row")) {
    const cells = [];
    let next = 0;
    for (const c of erTags(r.body, "c")) {
      const ref = erAttr(c.attrs, "r"), col = ref ? erColIndex(ref) : next;
      next = col + 1;
      const t = erAttr(c.attrs, "t"), v = erTags(c.body, "v")[0];
      cells[col] = t === "s" ? (shared[Number(v && v.body)] ?? "")
                 : t === "inlineStr" ? erTexts(c.body)
                 : v ? erXmlText(v.body) : "";
    }
    rows.push({ no: Number(erAttr(r.attrs, "r")) || rows.length + 1, cells });
  }
  return rows;
}

// a code as BAH stores it: trimmed, upper case; numbers Excel wrote as 5.11E+7 or 51100026.0 become plain digits
function erCellCode(v) {
  let s = String(v ?? "").trim().toUpperCase();
  if (/^\d+(\.\d+)?E\+?\d+$/.test(s)) s = BigInt(Math.round(Number(s))).toString();
  else if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, "");
  return s;
}
const erKey = (code) => code.replace(/^0+(?=.)/, "");      // the whitelist's matching key: no leading zeros

let erCrcTable = null;
function erCrc32(u8) {
  if (!erCrcTable) {
    erCrcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; erCrcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = erCrcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// a ZIP with stored (uncompressed) entries
function erZip(entries) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nm = enc.encode(name), data = enc.encode(text), crc = erCrc32(data);
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true);
    loc.setUint32(14, crc, true); loc.setUint32(18, data.length, true); loc.setUint32(22, data.length, true); loc.setUint16(26, nm.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true); cen.setUint16(28, nm.length, true);
    cen.setUint32(42, offset, true);
    parts.push(new Uint8Array(loc.buffer), nm, data);
    central.push(new Uint8Array(cen.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// one sheet, bold heading row. Cells are text (codes keep every digit and leading zero); { amount: n } is a number
// shown as #,##0.00. widths: optional column widths.
function erXlsx(sheetName, headers, rows, widths = []) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  const col = (i) => String.fromCharCode(65 + i);
  const amount = (v) => v !== null && typeof v === "object" && v.amount !== null && v.amount !== "" && Number.isFinite(Number(v.amount));
  const line = (vals, n, style) => `<row r="${n}">${vals.map((v, i) => amount(v)
    ? `<c r="${col(i)}${n}" s="2"><v>${Number(v.amount)}</v></c>`
    : `<c r="${col(i)}${n}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t>${esc(v !== null && typeof v === "object" ? v.amount : v)}</t></is></c>`).join("")}</row>`;
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' +
    headers.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] || 18}" customWidth="1"/>`).join("") + "</cols><sheetData>" +
    line(headers, 1, 1) + rows.map((r, i) => line(r, i + 2, 0)).join("") + "</sheetData></worksheet>";
  return erZip([
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ["xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      `<sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ["xl/styles.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
      '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ["xl/worksheets/sheet1.xml", sheet]]);
}

function erDownload(blob, name) {
  if (pwa && pwa.saveBlob(blob, name)) return;             // installed iPhone app: Save / Share
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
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
        h("div", { class: "actions" },
          h("button", { class: "small secondary", text: "Upload Excel", onclick: () => erUploadWhitelist(refresh) }),
          h("button", { class: "small primary", text: "Add combination", onclick: () => erManualAdd(refresh) }))),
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

// every whitelist entry of one status (keys only), read through the normal search in pages of 500
async function erWhitelistKeys(status) {
  const keys = new Map();
  for (let off = 0; ; off += 500) {
    const res = await erRpc("er_whitelist_search", { p_status: status, p_query: null, p_limit: 500, p_offset: off });
    for (const w of res.rows) keys.set(`${erKey(w.cost_element)}|${erKey(w.cost_center)}`, w);
    if (!res.rows.length || off + 500 >= res.total) return keys;
  }
}

// Excel upload: two columns "Cost Element" and "Cost Center". Checked in the browser first (headings, codes, repeats in
// the file, entries already on the whitelist); only new combinations are then added, one er_whitelist_add each, so
// the database rules (access, code format, no duplicate record) apply exactly as for a manual add. Excluded entries
// are reported, never reactivated by an upload.
function erUploadWhitelist(reload) {
  const file = h("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const err = h("div", { class: "error", role: "alert" });
  const out = h("div", {});
  const check = h("button", { class: "primary", text: "Check file" });
  const close = erModal("Upload whitelist combinations (Excel)",
    h("p", { class: "hint", text: 'One sheet with two columns headed "Cost Element" and "Cost Center" (first row). .xlsx, at most 2 MB and ' +
      `${erNum(ER_UPLOAD_MAX_ROWS)} rows. Codes are matched without leading zeros; nothing already on the whitelist is added again.` }),
    field("Excel file (.xlsx)", file), err, h("div", { class: "actions" }, check), out);
  let busy = false;
  check.addEventListener("click", async () => {
    if (busy) return;
    err.textContent = ""; out.replaceChildren();
    const f = file.files && file.files[0];
    if (!f) { err.textContent = "Choose the Excel file."; return; }
    if (!/\.xlsx$/i.test(f.name)) { err.textContent = "The file must be an .xlsx workbook."; return; }
    if (f.size > ER_XLSX_MAX_BYTES) { err.textContent = "The file must be at most 2 MB."; return; }
    busy = true; check.disabled = true; check.textContent = "Checking…";
    try {
      const plan = await erPlanUpload(f);
      out.replaceChildren(erUploadSummary(plan, f.name, () => { close(); reload(); }));
    } catch (x) { err.textContent = x.message; } finally { busy = false; check.disabled = false; check.textContent = "Check file"; }
  });
}

async function erPlanUpload(f) {
  const rows = await erReadFirstSheet(f);
  const head = rows.find((r) => r.cells.some((c) => String(c ?? "").trim()));
  if (!head) throw new Error("The sheet is empty.");
  const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/[\s_.-]+/g, " ");
  const ceCol = head.cells.findIndex((c) => norm(c) === "cost element"), ccCol = head.cells.findIndex((c) => norm(c) === "cost center");
  if (ceCol < 0 || ccCol < 0) throw new Error('The first row must have the headings "Cost Element" and "Cost Center".');
  const data = rows.filter((r) => r.no > head.no && r.cells.some((c) => String(c ?? "").trim()));
  if (data.length > ER_UPLOAD_MAX_ROWS) throw new Error(`The file has ${erNum(data.length)} rows; at most ${erNum(ER_UPLOAD_MAX_ROWS)} per upload.`);
  if (!data.length) throw new Error("The file has no combinations below the headings.");
  const [active, excluded] = await Promise.all([erWhitelistKeys("active"), erWhitelistKeys("excluded")]);
  const plan = { read: data.length, add: [], active: [], excluded: [], repeats: [], invalid: [] };
  const seen = new Set();
  for (const r of data) {
    const ce = erCellCode(r.cells[ceCol]), cc = erCellCode(r.cells[ccCol]);
    if (!/^[0-9A-Z]{1,12}$/.test(ce) || !/^[0-9A-Z]{1,12}$/.test(cc)) {
      plan.invalid.push({ row: r.no, ce, cc, why: !ce || !cc ? "Cost Element or Cost Center missing" : "codes must be 1-12 letters or digits" });
      continue;
    }
    const key = `${erKey(ce)}|${erKey(cc)}`, item = { row: r.no, ce, cc };
    if (seen.has(key)) { plan.repeats.push(item); continue; }
    seen.add(key);
    if (active.has(key)) plan.active.push(item);
    else if (excluded.has(key)) plan.excluded.push(item);
    else plan.add.push(item);
  }
  return plan;
}

function erUploadSummary(p, fileName, done) {
  const list = (items, extra) => items.slice(0, 20).map((i) => `row ${i.row}: ${i.ce || "—"} / ${i.cc || "—"}${extra ? ` (${extra(i)})` : ""}`).join("; ")
    + (items.length > 20 ? ` … (${erNum(items.length)} in all)` : "");
  const status = h("div", { class: "hint", role: "status" });
  const err = h("div", { class: "error", role: "alert" });
  const go = h("button", { class: "primary", text: `Add ${erNum(p.add.length)} new combination${p.add.length === 1 ? "" : "s"}`, disabled: !p.add.length });
  go.addEventListener("click", async () => {
    go.disabled = true; err.textContent = "";
    const n = { added: 0, already: 0, failed: [] };
    let next = 0;
    const reason = `Excel upload: ${fileName}`.slice(0, 300);
    const worker = async () => {
      while (next < p.add.length) {
        const i = p.add[next++];
        try {
          const res = await erRpc("er_whitelist_add", { p_cost_element: i.ce, p_cost_element_name: null, p_cost_center: i.cc,
            p_cost_center_name: null, p_functional_area: null, p_run: null, p_reason: reason });
          if (res.outcome === "added") n.added++; else n.already++;
        } catch (x) { n.failed.push({ ...i, msg: x.message }); }
        status.textContent = `Adding… ${erNum(n.added + n.already + n.failed.length)} of ${erNum(p.add.length)}`;
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, p.add.length) }, worker));
    status.textContent = `Done: ${erNum(n.added)} added` + (n.already ? `, ${erNum(n.already)} were already on the whitelist` : "")
      + (n.failed.length ? `, ${erNum(n.failed.length)} failed` : "") + ".";
    if (n.failed.length) err.textContent = `Not added - ${list(n.failed, (i) => i.msg)}`;
    erToast(`Excel upload: ${erNum(n.added)} combination${n.added === 1 ? "" : "s"} added to the whitelist.`);
    go.replaceWith(h("button", { class: "secondary", text: "Close", onclick: done }));
  });
  return h("div", { class: "er-upload-summary" },
    erDl([["File", fileName], ["Rows read", erNum(p.read)], ["New - will be added", erNum(p.add.length)],
          ["Already on the whitelist", erNum(p.active.length)],
          ["Excluded entries", p.excluded.length ? `${erNum(p.excluded.length)} - left excluded (reactivate them under Excluded if they are approved again)` : "0"],
          ["Repeated in the file", p.repeats.length ? `${erNum(p.repeats.length)} - counted once` : "0"],
          ["Invalid rows", p.invalid.length ? `${erNum(p.invalid.length)} - skipped: ${list(p.invalid, (i) => i.why)}` : "0"]]),
    p.excluded.length ? h("p", { class: "hint", text: `Excluded: ${list(p.excluded)}` }) : null,
    h("div", { class: "actions" }, go), status, err);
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
  const [t] = await api(`/tasks?select=id,name,status,report_kind,assignments(id,employee_id,status)&id=eq.${id}`);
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
    pageHead(`Edit: ${t.name}`, t.report_kind === "inventory_production" ? "Who may upload, adjust and read. No runs, schedule or e-mail of its own."
      : "Who may use the Expense Review Cockpit. Runs are started on the cockpit page only - no schedule, no e-mail."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Status" }), h("div", { class: "grid-2" }, field("Status", status))),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Users with access" }), picker.el,
      h("p", { class: "hint", text: "Administrators always have access." })),
    err,
    h("div", { class: "sticky-actions" }, h("span", {}),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save))));
  picker.start();
}

// the menu entry (Business operations, placed by buildNav in app.js), shown only to users with access (me.er_access)
const ER_OPS_NAV = [["expense_review", "Expense Review Cockpit",
  "ZKSB1 Cost Element / Cost Center combinations checked against the approved whitelist."]];
const ER_VIEWS = { expense_review: expenseReviewCockpit };
