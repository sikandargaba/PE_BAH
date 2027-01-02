// BAH - administrator screens (loaded for everyone, shown only when the database says is_admin).
// Every write goes through the REST API with the admin's own session: row-level security and the bah.admin_*
// functions decide (inactive or non-admin users are refused by the database, not by this page).
"use strict";

const DATE_RULES = ["today", "previous_day", "current_month", "previous_month", "current_week", "previous_week",
                    "rolling_7_days", "rolling_30_days", "rolling_90_days", "custom", "none"];
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const list = (s) => String(s || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, "").slice(0, 32);

// Same form markup as the local BAH portal (core.js field()).
function field(label, input, hint) {
  const check = input.type === "checkbox";
  return h("label", { class: check ? "field check" : "field" }, ...(check ? [input, label] : [label, input]),
    hint ? h("span", { class: "hint", text: hint }) : null);
}
const RULE_LABELS = { today: "Today (execution date)", previous_day: "Previous Day", current_month: "Current Month (to date)",
  previous_month: "Previous Month", current_week: "Current Week (to date)", previous_week: "Previous Week",
  rolling_7_days: "Rolling last 7 days", rolling_30_days: "Rolling last 30 days", rolling_90_days: "Rolling last 90 days", custom: "Custom range",
  none: "Not applicable (no dates)" };
const SYNC_NOTE = "Synchronised from the local PharmEvo Hub: description, execution mode, status, report parameters, e-mail settings and schedule " +
  "are maintained in the local PharmEvo Hub portal and overwrite this copy within 15 minutes (local wins). The local PharmEvo Hub runs this report; the cloud sends its e-mail.";

// ------------------------------------------------------------------ Finance & Operations dashboard (redesign 04-Dec-2026)
// Figures come from the Edge Function dashboard-data: each report's latest successful Excel file (whoever ran it -
// migration 4600), only for reports the signed-in user may see (migration 5100). Every card names the exact file its
// figures were read from; "Export to Excel" inside Details downloads that same file through dashboard-source (authorised per task).
// Calculations are unchanged; this block only presents them. Amounts in whole rupees.
const PKR = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const pkr = (v) => `PKR ${PKR.format(Math.round(v) || 0)}`;
const NUM = new Intl.NumberFormat("en-US");
const num = (v) => NUM.format(v || 0);
const hasData = (values) => values.some((v) => v !== null && v !== undefined && v !== 0);
// display order (task ids; anything else follows alphabetically)
const DASH_ORDER = ["766b5bb4-cb8c-4092-ad7b-543bfcbfa0f5",   // Bank Advices or Retirement Pending
                    "5da1e7cc-90e4-40e8-ab32-e21cf068d508",   // Down Payment to foreign Vendors (31-Dec-2026)
                    "65f389ee-495b-4f34-9691-a99daa5725e5",   // LC Margin Held
                    "section",                                  // Foreign Vendor Shipment Monitoring
                    "388ed79b-4d0a-4371-8cc4-b117f698fe1d",   // Resigned Employees' Assets
                    "388ed79b-4d0a-4371-8cc4-b117f698fe1d:second",  // Employees with Multiple Assets (second report of that run, until its own task)
                    "4e7a1c52-9b36-4d08-8f21-6a5d3c90be17:second",  // Employees with Multiple Assets, its own task (29-Dec-2026)
                    "b5b9febc-31d2-4f9b-b160-70d4081e1d02",   // Resigned Employees' Assets Without Serial No (09-Dec-2026)
                    "c16ced2c-b891-40d7-9ebc-4f3ca57b9ad1",   // Clearing Agent - Advance vs. Invoice
                    "6c7c9952-5e73-4d6d-b746-678beef613ea",   // Materials without G/L Account (MARA): half width, right of Clearing Agent (10-Dec-2026)
                    "23680fb5-2a0f-4f4b-a5b8-fb00b073a1a0",   // Pending Knock-off - Imported Foreign Vendors
                    "materials"];                               // BOM & Master Data Differences (ZMMBR, 09-Dec-2026)
const DASH_TRIO = new Set(["388ed79b-4d0a-4371-8cc4-b117f698fe1d", "4e7a1c52-9b36-4d08-8f21-6a5d3c90be17", "b5b9febc-31d2-4f9b-b160-70d4081e1d02"]);   // the asset cards
const dashRank = (id) => { const i = DASH_ORDER.indexOf(id); return i < 0 ? 99 : i; };
const srcStamp = (s) => s && s.generated_at ? new Date(s.generated_at).toLocaleString("en-GB",
  { timeZone: "Asia/Karachi", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : null;

async function openSourceExcel(taskId, fileId, btn) {
  btn.disabled = true;
  try {
    const r = await fetch(`${FN}/dashboard-source`, { method: "POST", body: JSON.stringify({ task_id: taskId, file_id: fileId }),
      headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) throw new Error("This Excel file is not available to you.");
    saveFile(j.url, j.file_name);                        // 5-minute signed link, audited by the database
  } catch (x) { alert(x.message); } finally { btn.disabled = false; }
}
// the discreet source line of a card: "Executed 04 Dec, 01:02 · Details · Update now". The Excel file is downloaded inside
// Details ("Export to Excel"); the separate "View source Excel" link was removed (owner 28-Dec-2026).
function sourceLine(taskId, s) {
  if (!s) return h("div", { class: "dash-src" }, h("span", { text: "No successful Excel yet" }), updateButton(taskId));
  const stamp = srcStamp(s);
  return h("div", { class: "dash-src", title: s.executed_by ? `Run by ${s.executed_by}${s.sap_user ? ` (SAP ${s.sap_user})` : ""}` : "" },
    h("span", { text: stamp ? `Executed ${stamp}` : "Executed" }),
    s.file_id ? h("button", { type: "button", class: "link rd-open", text: "Details", title: "Open the complete report data",
      onclick: (e) => openReportDetails(taskId, s, (e.currentTarget.closest(".dash-card, section, .card")?.querySelector("h3, h2")?.textContent) || "Report details") }) : null,
    updateButton(taskId));
}

// "Update now" (owner 28-Dec-2026, migration 14900): the report's assignee and View-Only users refresh the card with their own
// SAP / FTTS user (an Excel-only run, no e-mail). Before the start: the connections without a passed Test connection are named,
// otherwise the time the previous load took is shown. dashUpdates = the caller's own reports; nobody else gets the button.
let dashUpdates = new Map(), dashLinks = new Map();   // dashLinks (owner 30-Dec-2026, migration 16400): report -> the report updated with it
const updateInfo = (taskId) => rpc("dashboard_update_info", taskId ? { p_task: taskId } : {});
const loadDashUpdates = async () => { try { dashLinks = new Map(((await rpc("my_linked_reports", {})) || []).map((x) => [x.task_id, x])); } catch { dashLinks = new Map(); }
  try { dashUpdates = new Map((await updateInfo()).map((x) => [x.task_id, x])); } catch { dashUpdates = new Map(); } };
const duration = (sec) => sec < 60 ? `${Math.max(1, Math.round(sec))} seconds` : `${Math.round(sec / 60)} minute${Math.round(sec / 60) === 1 ? "" : "s"}`;
const pktTime = (d) => new Date(d).toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" });
const updateEstimate = (u) => u.last_seconds ? `about ${duration(u.last_seconds)}` : "";
function updateButton(taskId) {
  return dashUpdates.has(taskId) ? h("button", { type: "button", class: "link upd-now", "data-task": taskId, text: "Update now",
    title: "Load the latest figures now with your own SAP / FTTS user", onclick: (e) => updateCard(taskId, e.currentTarget) }) : null;
}
function updateMessage(btn, cls, ...content) {                     // one line under the card's source line
  const line = btn.closest(".dash-src");
  let msg = line.nextElementSibling;
  if (!msg || !msg.classList.contains("upd-msg")) { msg = h("div", { role: "status" }); line.after(msg); }
  msg.className = `upd-msg ${cls}`;
  msg.replaceChildren(...content);
}
async function updateCard(taskId, btn) {
  btn.disabled = true;
  const stop = (...content) => { updateMessage(btn, "error", ...content); btn.disabled = false; };
  try {
    const u = (await updateInfo(taskId))[0];
    if (!u) return stop("You can no longer update this report.");
    if (u.missing.length) {
      const names = u.missing.length > 1 ? `${u.missing.slice(0, -1).join(", ")} and ${u.missing[u.missing.length - 1]}` : u.missing[0];
      return stop(`Not started: Test connection has not passed for ${names}. Open My Credentials, save the password and pass Test connection first. `,
        h("button", { type: "button", class: "small", text: "Open My Credentials", onclick: () => { tab = "sap_credentials"; render(); } }));
    }
    if (u.running) return watchUpdate(taskId, btn, u);
    if (u.used_today >= 5) return stop("Not started: you have already run this report 5 times today. Try again tomorrow.");
    const est = updateEstimate(u);
    if (!confirm(`Update this report now?\n\n${est ? `Tentative time: ${est} (the previous load on ${srcStamp({ generated_at: u.last_at })} took that long).`
      : "Tentative time: not known yet - this report has no previous load."}${u.ahead ? `\n${u.ahead} other report${u.ahead === 1 ? " is" : "s are"} running or waiting first, so it can take longer.` : ""}${dashLinks.has(taskId) ? `\n${dashLinks.get(taskId).linked_name} is updated too, right after it.` : ""}` +
      "\n\nIt runs with your own SAP / FTTS user. No e-mail is sent.")) { btn.disabled = false; return; }
    const r = await rpc("dashboard_update_now", { p_task: taskId, p_request_key: uid() });
    watchUpdate(taskId, btn, { ...u, running: { occurrence_id: r.occurrence_id, status: "pending", since: new Date().toISOString(), mine: true } });
    showLinkedUpdate(taskId);
  } catch (x) { stop(`Not started: ${x.message}`); }
}
// the linked report was queued by the database with the same click: its card shows it as well
async function showLinkedUpdate(taskId) {
  const other = (dashLinks.get(taskId) || {}).linked_id;
  if (!other) return;
  try {
    const u = (await updateInfo(other))[0];
    if (u && u.running) for (const b of document.querySelectorAll(`button.upd-now[data-task="${other}"]`)) if (!b.disabled) watchUpdate(other, b, u);
  } catch { /* shown after the next load */ }
}
// follows a queued or running update every 5 seconds; the dashboard is loaded again when it has finished
function watchUpdate(taskId, btn, u) {
  btn.disabled = true;
  const own = u.running.mine && u.running.occurrence_id, est = updateEstimate(u), t0 = Date.now();
  const say = (status) => updateMessage(btn, "hint", `${u.running.mine ? "" : "Already being updated. "}${status === "claimed" ? "Updating…" : "Waiting to start…"} ` +
    `Requested ${pktTime(u.running.since)}${est ? `, tentative time ${est}` : ""}. You can leave this page.`);
  say(u.running.status);
  const tick = async () => {
    if (!btn.isConnected) return;                                  // another page is open: stop following
    if (Date.now() - t0 > 45 * 60000) return updateMessage(btn, "hint", "Still in progress - check Execution History later.");
    try {
      if (own) {
        const o = (await api(`/occurrences?select=status,failure_detail,executions(attempt_no,error_class,error_detail)&id=eq.${own}`))[0];
        if (o && ["failed", "cancelled"].includes(o.status)) {
          const e = (o.executions || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
          const why = e && e.error_class ? `${e.error_class}${e.error_detail ? " - " + e.error_detail : ""}` : o.failure_detail;
          updateMessage(btn, "error", `Update ${o.status}${why ? `: ${why}` : ""}. The card still shows the previous figures.`);
          btn.disabled = false; return;
        }
        if (o && o.status === "succeeded") { if (btn.isConnected) render(); return; }
        if (o) say(o.status);
      } else {
        const now = (await updateInfo(taskId))[0];
        if (!now || !now.running) { if (btn.isConnected) render(); return; }
        say(now.running.status);
      }
    } catch { /* connection problem: next round */ }
    setTimeout(tick, 5000);
  };
  setTimeout(tick, 5000);
}
// after the cards are drawn: a card whose update is still running shows it again
function resumeUpdates(box) {
  for (const btn of box.querySelectorAll("button.upd-now")) {
    const u = dashUpdates.get(btn.dataset.task);
    if (u && u.running) watchUpdate(u.task_id, btn, u);
  }
}

// "Details" (owner 19-Dec-2026): the complete data of the SAME workbook the card's figures were read from (latest
// successful run, migration 4600 rule), as a searchable, sortable, scrollable table. dashboard-table authorises exactly like
// the Excel download (bah.authorize_dashboard_source_download, audited); "Export to Excel" downloads that same file.
const RD_PAGE = 500;                                             // rows drawn at a time; search and sort cover every row
const rdNum = (v) => { const t = String(v).trim(); if (!/^\(?-?[\d,]*\.?\d+\)?%?$/.test(t)) return null;
  const n = Number(t.replace(/[(),%]/g, "")); return Number.isFinite(n) ? (t.startsWith("(") ? -n : n) : null; };
async function openReportDetails(taskId, s, title) {
  const back = h("button", { class: "secondary", text: "Back to dashboard", onclick: () => render() });
  const xl = h("button", { class: "primary", text: "Export to Excel", title: "Download the complete Excel file of this run",
    onclick: (e) => openSourceExcel(taskId, s.file_id, e.currentTarget) });
  const stamp = srcStamp(s);
  const sub = `Latest successful run${stamp ? `: ${stamp} (PKT)` : ""}${s.executed_by ? ` · run by ${s.executed_by}` : ""}`;
  const body = h("div", { class: "card rd-card" }, h("div", { class: "empty", text: "Loading the report data…" }));
  mainArea().replaceChildren(h("div", { class: "rd-page" }, pageHead(title, sub, back, xl), body));
  window.scrollTo(0, 0);
  let j;
  try {
    const r = await fetch(`${FN}/dashboard-table`, { method: "POST", body: JSON.stringify({ task_id: taskId, file_id: s.file_id }),
      headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" } });
    j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.sheets)) throw new Error(r.status === 403 ? "This report is not available to you." : "The report data could not be loaded. Please try again.");
  } catch (x) { body.replaceChildren(h("div", { class: "notice", text: x.message })); return; }
  if (!body.isConnected) return;                                // the user left the page meanwhile
  // a closing "Total" row stays at the bottom: it is not searched, sorted or counted as a data row
  const sheets = j.sheets.filter((sh) => sh.headers.length).map((sh) => {
    const last = sh.truncated ? null : sh.rows[sh.rows.length - 1];
    const total = last && /^total$/i.test(String(last.find((v) => v !== "") || "").trim()) ? last : null;
    return total ? { ...sh, rows: sh.rows.slice(0, -1), total_rows: sh.total_rows - 1, total } : sh; });
  if (!sheets.length) { body.replaceChildren(h("div", { class: "empty", text: "This run has no rows." })); return; }
  let cur = 0, q = "", sortCol = -1, sortDir = 1, shown = RD_PAGE, timer = null;
  const tabs = h("div", { class: "rd-tabs" });
  const search = h("input", { type: "search", class: "rd-search", placeholder: "Search all columns…", "aria-label": "Search the report" });
  const count = h("div", { class: "rd-count muted" });
  const wrap = h("div", { class: `rd-table${/bank advices|down payment to foreign/i.test(title) ? " rd-wrap" : ""}` });   // owner 30-Dec-2026: headings wrap, more columns fit
  const more = h("div", { class: "rd-more" });
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { q = search.value.trim().toLowerCase(); shown = RD_PAGE; draw(); }, 150); });
  function draw() {
    const sh = sheets[cur];
    tabs.replaceChildren(...(sheets.length > 1 ? sheets.map((x, i) => h("button", { type: "button", class: `rd-tab${i === cur ? " active" : ""}`,
      text: `${x.name} (${num(x.total_rows)})`, onclick: () => { cur = i; sortCol = -1; shown = RD_PAGE; draw(); } })) : []));
    const numeric = sh.headers.map((_, c) => { const vals = sh.rows.map((r) => r[c]).filter((v) => v !== "");
      return vals.length > 0 && vals.every((v) => rdNum(v) !== null) && !vals.every((v) => /^\d{6,}$/.test(v)); });   // long plain digits = document numbers (left)
    let rows = q ? sh.rows.filter((r) => r.some((v) => v.toLowerCase().includes(q))) : sh.rows.slice();
    if (sortCol >= 0) {
      const c = sortCol, n = numeric[c];
      rows.sort((a, b) => { const x = a[c], y = b[c];
        if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;      // empty cells always last
        return sortDir * (n ? rdNum(x) - rdNum(y) : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" })); });
    }
    count.textContent = `${q ? `${num(rows.length)} of ` : ""}${num(sh.total_rows)} rows · ${sh.headers.length} columns` +
      (sh.truncated ? ` · the first ${num(sh.rows.length)} rows are shown here; Export to Excel has all of them` : "");
    const head = h("tr", {}, h("th", { class: "rd-n", text: "#" }), ...sh.headers.map((t, c) => h("th", {
      class: `${numeric[c] ? "num " : ""}rd-sort${sortCol === c ? (sortDir > 0 ? " asc" : " desc") : ""}`, title: "Sort by this column", text: t,
      onclick: () => { sortDir = sortCol === c ? -sortDir : 1; sortCol = c; draw(); } })));
    const tb = h("tbody", {}, ...rows.slice(0, shown).map((r, i) => h("tr", {}, h("td", { class: "rd-n", text: String(i + 1) }),
      ...r.map((v, c) => h("td", { class: numeric[c] ? "num" : "", text: v, title: v.length > 40 ? v : null })))));
    const foot = sh.total ? h("tfoot", {}, h("tr", {}, h("td", { class: "rd-n" }), ...sh.total.map((v, c) => h("td", { class: numeric[c] ? "num" : "", text: v })))) : null;
    wrap.replaceChildren(rows.length ? h("table", {}, h("thead", {}, head), tb, foot) : h("div", { class: "empty", text: "No rows match your search." }));
    more.replaceChildren(rows.length > shown ? h("button", { type: "button", class: "secondary small", text: `Show ${num(Math.min(RD_PAGE, rows.length - shown))} more rows`,
      onclick: () => { shown += RD_PAGE; draw(); } }) : "");
  }
  body.replaceChildren(h("div", { class: "rd-toolbar" }, search, count), tabs, wrap, more);
  draw();
}
const kpiTile = (label, value, sub, cls = "") => h("div", { class: `dash-kpi ${cls}` },
  h("div", { class: "dash-kpi-label", text: label }), h("div", { class: "dash-kpi-value", text: value }),
  sub ? h("div", { class: "dash-kpi-sub", text: sub }) : null);
const fmtMeasure = (m, v) => m.format === "pkr" ? pkr(v) : num(v);

// horizontal bars: one row per group (bank, category); bar = the amount (or the count when there is no amount)
function barList(sm) {
  const si = sm.measures.findIndex((m) => m.op === "sum"), ci = sm.measures.findIndex((m) => m.op === "count");
  const k = si >= 0 ? si : ci;
  const rows = sm.rows.filter((r) => hasData(r.values)).sort((a, b) => Math.abs(b.values[k] || 0) - Math.abs(a.values[k] || 0));
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.values[k] || 0)));
  return h("div", { class: "dash-bars" }, ...rows.map((r) => {
    const fill = h("span", { class: "dash-bar-fill" });
    fill.style.width = `${Math.max(2, Math.round(Math.abs(r.values[k] || 0) / max * 100))}%`;   // CSSOM: allowed by the CSP
    return h("div", { class: "dash-bar-row" },
      h("div", { class: "dash-bar-name", text: r.group, title: r.group }),
      h("div", { class: "dash-bar-track" }, fill),
      h("div", { class: "dash-bar-val", text: fmtMeasure(sm.measures[k], r.values[k]) }),
      ci >= 0 && k !== ci ? h("div", { class: "dash-bar-count", text: num(r.values[ci]), title: sm.measures[ci].label }) : null);
  }));
}
// ageing: four columns (0-30 ... Above 90), height = amount (or count); count and amount labelled
function ageingColumns(buckets, pick, unit = "items") {   // pick(bucket) -> { count, value|null }
  const data = buckets.map((b) => ({ b, ...pick(b) }));
  const useValue = data.some((d) => d.value !== null && d.value !== undefined);
  const max = Math.max(1, ...data.map((d) => Math.abs(useValue ? d.value || 0 : d.count || 0)));
  return h("div", { class: "dash-age" }, ...data.map((d) => {
    const col = h("span", { class: "dash-age-col" });
    col.style.height = `${Math.max(3, Math.round(Math.abs(useValue ? d.value || 0 : d.count || 0) / max * 100))}%`;
    return h("div", { class: "dash-age-item" },
      h("div", { class: "dash-age-top", text: useValue ? pkr(d.value || 0) : num(d.count) }),
      h("div", { class: "dash-age-bar" }, col),
      h("div", { class: "dash-age-label", text: d.b }),
      useValue ? h("div", { class: "dash-age-sub", text: `${num(d.count)} ${unit}` }) : null);
  }));
}
// ageing as a compact table (owner 04-Dec-2026, Receivable Against Insurance Claim): Bucket | No. of Items | Amount (PKR),
// the four fixed buckets + Total; a zero bucket shows "—", negative amounts in brackets; total = sum of every row
const AGE_BUCKETS = [["0–30", "0–30"], ["31–60", "31–60"], ["61–90", "61–90"], ["Above 90", "Above 90 days"]];
const pkrPlain = (v) => { const r = Math.round(v || 0); return r < 0 ? `(${PKR.format(-r)})` : PKR.format(r); };
// opts (Insurance Claim, owner 04-Dec-2026): { slab, count, value, above } headings / last-bucket label
function ageingTable(sm, opts = {}) {
  const ci = sm.measures.findIndex((m) => m.op === "count"), si = sm.measures.findIndex((m) => m.op === "sum");
  const val = (r, i) => (r && i >= 0 ? Number(r.values[i]) || 0 : 0);
  const rows = AGE_BUCKETS.map(([key, label]) => ({ label: key === "Above 90" && opts.above ? opts.above : label, r: sm.rows.find((x) => x.group === key) }));
  // any row outside the four buckets (e.g. "(No ageing)") is listed too, so the Total always reconciles
  for (const r of sm.rows) if (!AGE_BUCKETS.some(([k]) => k === r.group) && hasData(r.values)) rows.push({ label: r.group, r });
  const cell = (n, amt) => n === 0 && amt === 0 ? "—" : null;
  const line = (label, n, amt, tag = "td") => h("tr", {}, h(tag, { text: label }),
    h(tag, { class: "num", text: cell(n, amt) || num(n) }), h(tag, { class: "num", text: cell(n, amt) || pkrPlain(amt) }));
  const tn = rows.reduce((a, x) => a + val(x.r, ci), 0), ta = rows.reduce((a, x) => a + val(x.r, si), 0);
  return h("div", { class: "dash-table dash-age-table" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { text: opts.slab || "Ageing Bucket" }), h("th", { class: "num", text: opts.count || (ci >= 0 ? sm.measures[ci].label : "No. of Items") }), h("th", { class: "num", text: opts.value || "Amount (PKR)" }))),
    h("tbody", {}, ...rows.map((x) => line(x.label, val(x.r, ci), val(x.r, si)))),
    h("tfoot", {}, line("Total", tn, ta, "th"))));
}

// LC Margin Held (owner 04-Dec-2026): Bank / Category | LC Margin Value (PKR) | No. of Advices + Total. Rows in the
// order the server sends them (largest first, "Margin Reversal" = negative amounts last); negatives in brackets, zero "—"
function bankTable(sm) {
  const ci = sm.measures.findIndex((m) => m.op === "count"), si = sm.measures.findIndex((m) => m.op === "sum");
  const v = (vals, i) => (i >= 0 ? Number(vals[i]) || 0 : 0);
  const line = (label, vals, tag = "td") => h("tr", {}, h(tag, { text: label }),
    h(tag, { class: "num", text: v(vals, si) === 0 ? "—" : pkrPlain(v(vals, si)) }),
    h(tag, { class: "num", text: v(vals, ci) === 0 ? "—" : num(v(vals, ci)) }));
  return h("div", { class: "dash-table dash-age-table" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { text: "Bank / Category" }), h("th", { class: "num", text: "LC Margin Value (PKR)" }),
      h("th", { class: "num", text: "No. of Advices" }))),
    h("tbody", {}, ...sm.rows.filter((r) => hasData(r.values)).map((r) => line(r.group, r.values))),
    h("tfoot", {}, line("Total", sm.total, "th"))));
}

// PO-wise knock-off status (migration 5300): four KPI tiles and the PO table (per PO and document currency)
const STATUS_CLASS = { "Complete Knock-off": "ok", "Partial Knock-off": "warn", "Pending / Not Knocked-off": "pend" };
function poStatusBlock(sm) {
  const c = sm.counts;
  const tiles = h("div", { class: "dash-kpis" },
    kpiTile("Total POs", num(c.total)), kpiTile("Complete Knock-off", num(c.complete), null, "ok"),
    kpiTile("Partial Knock-off", num(c.partial), null, "warn"), kpiTile("Pending / Not Knocked-off", num(c.pending), null, "pend"));
  const table = h("div", { class: "dash-table" }, h("table", {},
    // 08-Dec-2026: Supplier (vendor code) and Vendor Name per PO row
    h("thead", {}, h("tr", {}, h("th", { text: "PO No." }), h("th", { text: "Supplier" }), h("th", { text: "Vendor Name" }),
      h("th", { class: "num", text: "No. of Transactions" }),
      h("th", { text: "Knock-off Status" }))),
    // sorted by PO No. (then currency); the net amount still decides the status but is not shown (owner 04-Dec-2026)
    h("tbody", {}, ...[...sm.rows].sort((a, b) => a.po.localeCompare(b.po, undefined, { numeric: true }) || a.currency.localeCompare(b.currency))
      .map((r) => h("tr", {},
      h("td", {}, r.po, r.review ? h("span", { class: "dash-cur", text: r.currency }) : null,
        r.review ? h("span", { class: "dash-flag", text: "Review", title: "This PO appears in more than one document currency (or has no PO / currency) - each currency is shown separately" }) : null),
      h("td", { text: r.supplier || "" }), h("td", { text: r.vendor_name || "" }),
      h("td", { class: "num", text: num(r.transactions) }),
      h("td", {}, h("span", { class: `dash-status ${STATUS_CLASS[r.status] || ""}`, text: r.status })))))));
  return h("div", {}, tiles,
    c.multi_currency_pos ? h("div", { class: "notice", text: `${c.multi_currency_pos} PO(s) have transactions in more than one document currency - each currency is classified separately and flagged "Review".` }) : null,
    h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: sm.title }), table));
}

// FTTS PRF vs SAP PO Status (owner 18-Dec-2026): Pending PRs (PO not found) and PRs with a SAP PO, per FTTS page.
// Counts only - the report has no amount. The figures come from the task's latest successful Excel (every run).
function fttsPrfCard(rep, sm) {
  const t = sm.total;
  const n = (v) => (v ? num(v) : "—");
  const line = (label, x, tag = "td") => h("tr", { class: x.total ? "" : "zero" }, h(tag, { text: label }),
    h(tag, { class: "num dash-n", text: n(x.pending) }), h(tag, { class: "num dash-n", text: n(x.completed) }),
    h(tag, { class: "num dash-n", text: n(x.total) }));
  const card = h("section", { class: "dash-card" },
    h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
    h("div", { class: "dash-kpis" }, kpiTile("Total PRs", num(t.total), "FTTS purchase requests"),
      kpiTile("Pending PRs", num(t.pending), "Purchase Order not found", t.pending ? "warn" : "zero"),
      kpiTile("PRs with PO completed", num(t.completed), "SAP PO found", t.completed ? "ok" : "zero")),
    h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: "By FTTS page" }),
      h("div", { class: "dash-breakdown" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", { text: "Category" }), h("th", { class: "num", text: "Pending PRs" }),
          h("th", { class: "num", text: "PRs with PO" }), h("th", { class: "num", text: "Total" }))),
        h("tbody", {}, ...sm.categories.map((c) => line(c.label, c))),
        h("tfoot", {}, line("Total", t, "th"))))));
  for (const c of (sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  return card;
}

// one report card: KPI tiles from the first summary's totals, then breakdowns (bars) and ageing (columns)
// owner 21-Dec-2026, Premier Sales To-date (runner 1.12.0 totals pack): one KPI tile per SAP value (Sales, Pending DCs,
// Pending Orders, Payment for the Month), month to date; never added together (the values differ in kind)
const PREMIER_ORDER = ["Premier Sales To-date", "Premier Pending DCs", "Premier Pending Orders", "Premier Payment for the Month",
  "Receivable from Premier"];
const PREMIER_LOOK = [["sales", "teal"], ["truck", "amber"], ["cart", "blue"], ["wallet", "green"], ["receivable", "violet"], ["receivable", "violet"]];   // icon, accent (same order)
// owner 29-Dec-2026 (runner 1.20.0): "Receivable from Premier - Nov 2026" = the balance at the end of the previous month
const premierPrev = (g) => (/^Receivable from Premier - (.+)$/.exec(g) || [])[1];
// owner 22-Dec-2026: one full-width card per value in a single column, plain comma-separated figures (no "PKR")
function premierRow(r, i) {
  const [glyph, tone] = PREMIER_LOOK[i] || ["activity", "teal"], v = r.values[0];
  const prev = premierPrev(r.group);
  return h("div", { class: `prem-kpi ${tone}${v ? "" : " zero"}` },
    h("span", { class: "prem-icon" }, icon(glyph)),
    h("div", { class: "prem-name" }, h("div", { class: "prem-label", text: prev ? "Receivable from Premier" : r.group.replace(/^Premier /, "") }),
      r.group === "Receivable from Premier" ? null : h("div", { class: "prem-sub", text: prev ? `Previous month (${prev})` : "Month to date" })),
    h("div", { class: "prem-value", text: PKR.format(Math.round(v) || 0) }));
}
function premierCard(rep, sm) {
  const pos = (g) => { if (premierPrev(g)) return PREMIER_ORDER.length; const i = PREMIER_ORDER.indexOf(g); return i < 0 ? 99 : i; };
  const rows = [...sm.rows].sort((a, b) => pos(a.group) - pos(b.group));
  const card = h("section", { class: "dash-card dash-wide" },
    h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
    h("div", { class: "prem-kpis" }, ...rows.map((r) => premierRow(r, pos(r.group)))));
  for (const c of (sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  for (const x of (rep.summaries || []).filter((s) => s.error)) card.append(h("div", { class: "dash-note", text: `${x.title}: ${x.error}` }));
  return card;
}

// owner 30-Dec-2026, Pending Documents for Trigger (summary kind pivot_table): documents per person only; the document types are
// in Details. The people are the columns of the latest Excel, so the task's Report rules decide who is shown.
function pivotCard(rep, sm) {
  const unit = sm.unit.charAt(0).toUpperCase() + sm.unit.slice(1);
  const card = h("section", { class: "dash-card" },
    h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
    sm.columns.length ? h("div", { class: "dash-breakdown" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", { text: "Person" }), h("th", { class: "num", text: unit }))),
      h("tbody", {}, ...sm.columns.map((c, i) => h("tr", { class: sm.totals[i] ? "" : "zero" },
        h("td", {}, h("span", { class: "dash-cat-name", text: c })), h("td", { class: "num dash-n", text: num(sm.totals[i]) })))),
      h("tfoot", {}, h("tr", {}, h("th", { text: "Total" }), h("th", { class: "num", text: num(sm.total) })))))
      : h("div", { class: "dash-note", text: `No pending ${sm.unit}.` }));
  for (const c of (sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  return card;
}

// Payment Terms (owner 30-Dec-2026, Bank Advices): the four rows are always shown; other SAP texts are named, never dropped
function paymentTermsTable(sm, countLabel = "No. of Advices") {
  const line = (label, r, tag = "td", sub = null) => h("tr", {}, h(tag, {}, label, sub ? h("small", { class: "dash-terms-sub", text: sub }) : null),
    h(tag, { class: "num", text: r.count ? num(r.count) : "—" }), h(tag, { class: "num", text: r.count ? pkrPlain(r.amount) : "—" }));
  return h("div", { class: "dash-table dash-age-table" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { text: "Payment Terms" }), h("th", { class: "num", text: countLabel }), h("th", { class: "num", text: "Amount (PKR)" }))),
    h("tbody", {}, ...sm.rows.map((r) => line(r.group, r, "td", r.group === "Other terms" ? r.terms.join("; ") : null))),
    h("tfoot", {}, line("Total", sm.total, "th"))));
}
// Bank Advices (owner's layout, 30-Dec-2026): ONE full-width card, three panels side by side - Bank-wise (with the totals), Payment
// Terms, Ageing. LC Margin Held (31-Dec-2026) has the same card with two panels: Bank-wise (its table) and Ageing. dashboard-data sends Payment Terms as a report of its own over the same Excel file: withTerms joins the two.
function withTerms(reports) {
  const out = [];
  for (const rep of reports) {
    const base = out.find((x) => x.task_id === rep.task_id && !x.companion && !x.error && rep.name === `${x.name} – Payment Terms`);
    if (!base) { out.push({ ...rep }); continue; }
    base.terms_name = rep.name;
    base.summaries = [...(base.summaries || []), ...((rep.summaries || []).length ? rep.summaries : [{ title: "Payment Terms", error: rep.error || "no figures" }])];
  }
  return out;
}
function ageingBars(sm) {
  const ci = sm.measures.findIndex((m) => m.op === "count"), si = sm.measures.findIndex((m) => m.op === "sum"), k = si >= 0 ? si : ci;
  const unit = ci >= 0 ? sm.measures[ci].label.replace(/^No\. of /i, "").toLowerCase() : "";
  const max = Math.max(1, ...sm.rows.map((r) => Math.abs(r.values[k] || 0)));
  return h("div", { class: "dash-bars dash-agebars" }, ...sm.rows.map((r) => {
    const fill = h("span", { class: "dash-bar-fill" }), v = Math.abs(r.values[k] || 0);
    fill.style.width = v ? `${Math.max(3, Math.round(v / max * 100))}%` : "0";
    return h("div", { class: "dash-bar-row" }, h("div", { class: "dash-agebar-name" }, h("strong", { text: r.group }), ci >= 0 ? h("small", { text: `${num(r.values[ci])} ${unit}` }) : null),
      h("div", { class: "dash-bar-track" }, fill), h("div", { class: "dash-bar-val", text: fmtMeasure(sm.measures[k], r.values[k]) }));
  }));
}
function panelsCard(rep) {
  const sums = rep.summaries.filter((s) => !s.error), terms = rep.summaries.find((s) => s.kind === "payment_terms" || (s.error && s.title === "Payment Terms"));
  const age = sums.find((s) => !s.kind && /ageing|aging/i.test(`${s.group_label} ${s.title}`)), bank = sums.find((s) => !s.kind && s !== age);
  const panel = (title, body, extra = []) => h("div", { class: "dash-panel" }, h("div", { class: "dash-panel-head" }, h("h4", { text: title }), ...extra), h("div", { class: "dash-panel-body" }, body));
  const card = h("section", { class: "dash-card dash-wide" }, h("div", { class: "dash-card-head dash-panels-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
    h("div", { class: "dash-panels" }, h("div", { class: `dash-panels-row${terms ? "" : " two"}` },
      bank ? panel(bank.title.replace(/ summary$/i, ""), (terms ? barList : bankTable)(bank), bank.measures.map((m, j) => kpiTile(m.op === "count" ? m.label : /amount/i.test(m.label) ? "Total amount" : `Total ${m.label.replace(/^Total /, "")}`, fmtMeasure(m, bank.total[j])))) : null,
      terms ? panel(rep.terms_name || "Payment Terms", terms.error ? h("div", { class: "dash-note", text: terms.error }) : paymentTermsTable(terms, bank?.measures.find((m) => m.op === "count")?.label)) : null,
      age ? panel(age.title.replace(/ summary$/i, ""), ageingBars(age)) : null)));
  for (const sm of rep.summaries.filter((s) => s.error && s !== terms)) card.append(h("div", { class: "dash-note", text: `${sm.title}: ${sm.error}` }));
  for (const sm of sums) for (const c of (sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  return card;
}

// Maintenance Orders (owner 31-Dec-2026): the two ZPM_WOS reports (Pending for Confirmation, Pending for TECO) as ONE table per
// month, right of the smaller Premier card. The figures are the ones of each report's latest Excel; each keeps its own source line.
const MAINT_KINDS = [["confirmation", "Pending for Confirmation"], ["teco", "Pending for TECO"]];
const maintKind = (rep) => (/^maintenance order pending for (confirmation|teco)$/i.exec(rep.name || "") || [])[1]?.toLowerCase();
const maintMonth = (g) => { const m = /^([a-z]{3})-(\d{2})$/i.exec(g), i = m ? ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1].toLowerCase()) : -1;
  return i < 0 ? { key: 1e6, text: g } : { key: Number(m[2]) * 12 + i, text: `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}-${m[2]}` }; };
function maintenanceCard(reports) {
  const parts = MAINT_KINDS.map(([kind, label]) => ({ label, rep: reports.find((r) => maintKind(r) === kind) })).filter((p) => p.rep)
    .map((p) => { const sm = (p.rep.summaries || [])[0]; return { ...p, sm: sm && !sm.error ? sm : null, error: p.rep.error || (sm ? sm.error : "no figures") }; });
  const ok = parts.filter((p) => p.sm);
  // owner 31-Dec-2026: TECO shows its Total only (the split by type stays in Details)
  const shown = (p, list) => maintKind(p.rep) === "teco" ? list.slice(-1) : list;
  const months = [...new Set(ok.flatMap((p) => p.sm.rows.map((r) => r.group)))].sort((a, b) => maintMonth(a).key - maintMonth(b).key);
  const cells = (values, tag) => values.map((v, i) => h(tag, { class: `num${i === 0 ? " first" : ""}${i === values.length - 1 ? " sum" : ""}${v ? "" : " none"}`, text: v ? num(v) : "—" }));
  const line = (label, pick, tag) => h("tr", {}, h(tag === "th" ? "th" : "td", { text: label }), ...ok.flatMap((p) => cells(shown(p, pick(p)), tag)));
  const card = h("section", { class: "dash-card" }, h("div", { class: "dash-card-head" }, h("h3", { text: "Maintenance Orders" })),
    h("div", { class: "maint-src" }, ...parts.map((p) => h("section", {}, h("h3", { text: p.label }), sourceLine(p.rep.task_id, p.rep.source)))),
    ok.length ? h("div", { class: "dash-table maint-table" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", { rowspan: "2", text: "Month" }), ...ok.map((p) => h("th", { class: "grp first", colspan: String(shown(p, p.sm.measures).length), text: p.label }))),
        h("tr", {}, ...ok.flatMap((p) => shown(p, p.sm.measures).map((m, i) => h("th", { class: `num${i === 0 ? " first" : ""}`, text: m.label }))))),
      h("tbody", {}, ...(months.length ? months.map((g) => line(maintMonth(g).text, (p) => (p.sm.rows.find((r) => r.group === g) || { values: p.sm.total.map(() => 0) }).values, "td"))
        : [h("tr", {}, h("td", { colspan: "9", text: "No pending maintenance orders." }))])),
      h("tfoot", {}, line("Total", (p) => p.sm.total, "th")))) : null);
  for (const p of parts.filter((x) => !x.sm)) card.append(h("div", { class: "dash-note", text: `${p.label}: ${p.error}` }));
  for (const p of ok) for (const c of (p.sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  return card;
}

// CPI / DRAP increase and the Sri Lanka rate (owner 31-Dec-2026): the figures the two web monitor tasks e-mail (bah.dashboard_market,
// migration 16800), side by side. No Excel behind them, so no "Executed" line, Details or Update now.
const plainTable = (heads, rows, last) => h("div", { class: "dash-table market-table" }, h("table", {},
  h("thead", {}, h("tr", {}, ...heads.map((t, i) => h("th", { class: i ? "num" : "", text: t })))),
  h("tbody", {}, ...rows.map((r, n) => h("tr", { class: n === rows.length - 1 ? last : "" }, ...r.map((t, i) => h("td", { class: i ? "num" : "", text: t })))))));
const marketHead = (title, note) => h("div", { class: "dash-card-head" }, h("h3", { text: title }), h("div", { class: "dash-src" }, h("span", { text: note })));
function cpiCard(m) {
  const pc = (v) => `${Number(v).toFixed(2)}%`, now = m.rows[m.rows.length - 1];
  return h("section", { class: "dash-card" }, marketHead("CPI and DRAP Increase", `Pakistan Bureau of Statistics, ${now.month}`),
    h("div", { class: "dash-kpis" }, kpiTile("CPI for the month", pc(now.cpi), now.month), kpiTile("Average CPI", pc(now.average), `${m.rows[0].month} to ${now.month}`),
      kpiTile("DRAP allowable increase", pc(now.drap), "Estimated, 70% of average")),
    plainTable(["Month", "CPI for the month", "Estimated DRAP allowable increase"], m.rows.map((r) => [r.month, pc(r.cpi), pc(r.drap)]), "now"));
}
function lkrCard(m) {
  const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-");
  const rate = (v) => Number(v).toFixed(4), now = m.rows[m.rows.length - 1], first = Math.max(0, m.rows.length - 4);
  const diff = (n, k) => { if (!n) return "—"; const d = m.rows[n][k] - m.rows[n - 1][k]; return `${d < 0 ? "-" : "+"}${Math.abs(d).toFixed(4)}`; };
  return h("section", { class: "dash-card" }, marketHead("Sri Lanka Exchange Rate", `Central Bank of Sri Lanka, ${day(now.date)}`),
    h("div", { class: "dash-kpis" }, kpiTile("TT Buy", rate(now.buy), "LKR per USD"), kpiTile("TT Sell", rate(now.sell), "LKR per USD")),
    plainTable(["Date", "TT Buy", "Change", "TT Sell", "Change"], m.rows.slice(first).map((r, i) =>
      [day(r.date), rate(r.buy), diff(first + i, "buy"), rate(r.sell), diff(first + i, "sell")]), "now"));
}
function marketCards(list) {
  const cards = (list || []).filter((m) => m.rows && m.rows.length).map((m) => (m.kind === "cpi" ? cpiCard : lkrCard)(m));
  return cards.length ? h("div", { class: "dash-wide dash-market" }, ...cards) : null;
}

function reportCard(rep) {
  if (rep.terms_name || (rep.summaries || []).some((s) => !s.error && s.kind === "payment_terms")) return panelsCard(rep);
  if (/lc margin/i.test(rep.name || "") && !rep.error && (rep.summaries || []).filter((s) => !s.error && !s.kind).length === 2) return panelsCard(rep);
  const piv = (rep.summaries || []).find((s) => !s.error && s.kind === "pivot_table");
  if (piv) return pivotCard(rep, piv);
  const prem = /premier sales/i.test(rep.name || "") && (rep.summaries || []).find((s) => !s.error && !s.kind
    && /^metric$/i.test(s.group_label || "") && s.measures && s.measures.length === 1 && s.measures[0].op === "sum");
  if (prem) return premierCard(rep, prem);
  const prf = (rep.summaries || []).find((s) => !s.error && s.kind === "ftts_prf_status");
  if (prf) return fttsPrfCard(rep, prf);
  const po = (rep.summaries || []).find((s) => !s.error && s.kind === "po_status");
  if (po) {
    const card = h("section", { class: "dash-card dash-wide" },
      h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)), poStatusBlock(po));
    for (const c of (po.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
    return card;
  }
  // category counts (migration 5400, Clearing Agent Remarks): one KPI tile per category, number of POs each
  const cat = (rep.summaries || []).find((s) => !s.error && s.kind === "category_counts");
  if (cat) {
    // 04-Dec-2026: a one-figure amount summary next to the categories (Outstanding Account Balance = total Payable of the
    // Excel, checked against its Total row) is shown first, as the prominent tile. 14-Dec-2026: the tile's text comes from
    // the summary's "description" (now: sum of Down Payment for POs with Remarks = Invoice Pending, migration 8700)
    const bal = (rep.summaries || []).filter((s) => !s.error && !s.kind && s.rows && s.rows.length <= 1
      && s.measures.length === 1 && s.measures[0].op === "sum");
    const card = h("section", { class: "dash-card" },
      h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
      ...bal.map((s) => h("div", { class: "dash-kpis" }, kpiTile(s.measures[0].label, fmtMeasure(s.measures[0], s.total[0]),
        s.description || "Total Down Payment of all POs", "hero"))),
      // owner 15-Dec-2026: each card shows the PO count and, when the summary has an amount column, its PKR total
      h("div", { class: "dash-kpis dash-kpis-4" }, ...cat.cards.map((c) => { const t = kpiTile(c.label, num(c.count), cat.unit, c.count ? "" : "zero");
        if (typeof c.amount === "number") t.append(h("div", { class: "dash-kpi-amt", text: pkr(c.amount) })); return t; })));
    for (const s of [cat, ...bal]) for (const c of (s.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
    for (const sm of (rep.summaries || []).filter((s) => s.error)) card.append(h("div", { class: "dash-note", text: `${sm.title}: ${sm.error}` }));
    return card;
  }
  // group table with an "oldest" measure (migration 5500, Receivable against Material Loan): one row per customer with
  // Outstanding Amount (sum) and Ageing (Days) (max = the oldest open item); KPI tiles = customers, total, oldest
  const tbl = (rep.summaries || []).find((s) => !s.error && !s.kind && s.measures && s.measures.some((m) => m.op === "max"));
  if (tbl) {
    const si = tbl.measures.findIndex((m) => m.op === "sum"), xi = tbl.measures.findIndex((m) => m.op === "max");
    const card = h("section", { class: "dash-card dash-wide" },
      h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source)),
      h("div", { class: "dash-kpis" }, kpiTile("Customers", num(tbl.rows.length)),
        si >= 0 ? kpiTile(`Total ${tbl.measures[si].label}`, fmtMeasure(tbl.measures[si], tbl.total[si])) : null,
        kpiTile(`Oldest ${tbl.measures[xi].label}`, num(tbl.total[xi]))));
    // owner 04-Dec-2026: one bar per customer (summed outstanding, highest first), then the ageing summary
    const ages = (rep.summaries || []).filter((s) => s !== tbl && !s.error && !s.kind && /ageing|aging/i.test(`${s.group_label} ${s.title}`));
    const blocks = [h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: tbl.title }), barList(tbl)),
      ...ages.map((sm) => h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: sm.title.replace(/ summary$/i, " Summary") }),
        ageingTable(sm)))];   // owner 04-Dec-2026: table, no chart (Insurance Claim and Material Loan)
    // owner 04-Dec-2026: Material Loan shows the bar chart (left) and the ageing table (right) side by side; layout only
    if (/material loan/i.test(rep.name || "") && ages.length) card.append(h("div", { class: "dash-row" }, ...blocks));
    else card.append(...blocks);
    for (const c of [tbl, ...ages].flatMap((s) => (s.checks || []).filter((x) => !x.ok))) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
    for (const sm of (rep.summaries || []).filter((s) => s.error)) card.append(h("div", { class: "dash-note", text: `${sm.title}: ${sm.error}` }));
    return card;
  }
  const sums = (rep.summaries || []).filter((s) => !s.error);
  const head = h("div", { class: "dash-card-head" }, h("h3", { text: rep.name }), sourceLine(rep.task_id, rep.source));
  const card = h("section", { class: "dash-card" }, head);
  if (rep.error) { card.append(h("div", { class: "dash-note", text: rep.error })); return card; }
  const first = sums[0];
  const tileLabel = (m) => m.op === "count" ? m.label
    : /amount/i.test(m.label) ? "Total amount" : `Total ${m.label.replace(/^Total /, "")}`;
  if (first && (first.measures.some((m) => m.op === "sum") || first.rows.length <= 1)) {
    card.append(h("div", { class: "dash-kpis" }, ...first.measures.map((m, j) => kpiTile(tileLabel(m), fmtMeasure(m, first.total[j])))));
  }
  for (const sm of sums) {
    const isAgeing = /ageing|aging/i.test(`${sm.group_label} ${sm.title}`);
    if (sm.rows.length <= 1 && !isAgeing) continue;          // a single total row: the KPI tiles already show it
    card.append(h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: sm.title.replace(/ summary$/i, "")
        + (rep.companion ? ` (${num(sm.total[0])} employees, ${num((rep.source || {}).row_count)} assets)` : "") }),
      // owner 04-Dec-2026: Insurance Claim ageing = row-wise slab table, no graph
      isAgeing && /insurance claim/i.test(rep.name || "")
        ? ageingTable(sm, { slab: "Ageing Slab", count: "No. of Claims", value: "Claim Value (PKR)", above: "Above 90 Days" })
      : isAgeing ? ageingColumns(sm.rows.map((r) => r.group), (b) => { const r = sm.rows.find((x) => x.group === b);
        const ci = sm.measures.findIndex((m) => m.op === "count"), si = sm.measures.findIndex((m) => m.op === "sum");
        return { count: r ? r.values[ci] : 0, value: si >= 0 ? (r ? r.values[si] : 0) : null }; },
        (sm.measures.find((m) => m.op === "count") || { label: "items" }).label.replace(/^No\. of /i, "").toLowerCase())
        : /lc margin/i.test(rep.name || "") ? bankTable(sm)      // owner 04-Dec-2026: table, reversals separate
        : barList(sm)));
  }
  for (const sm of (rep.summaries || []).filter((s) => s.error)) card.append(h("div", { class: "dash-note", text: `${sm.title}: ${sm.error}` }));
  for (const sm of sums) for (const c of (sm.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `Check failed: ${c.detail}` }));
  return card;
}

// the shipment section: three stage cards side by side, then ONE ageing comparison of the stages (never added up)
// owner 24-Dec-2026: Invoice Pending shows the GRN Value per currency and the PKR value (GRN Value x Retirement Rate)
const curText = (c) => `${c.currency} ${PKR.format(Math.round(c.value) || 0)}`;
function stageValue(st) {
  if (st.value === null) return h("div", { class: "dash-stage-value", text: "Value not in report" });
  if (!st.currencies) return h("div", { class: "dash-stage-value", text: pkr(st.value) });
  const n = st.unrated_lines || 0;
  return h("div", {}, ...st.currencies.map((c) => h("div", { class: "dash-stage-value", text: curText(c) })),
    h("div", { class: "dash-stage-value", text: pkr(st.value) }),
    h("div", { class: "dash-kpi-sub", text: "PKR = GRN Value × Retirement Rate" }),
    n ? h("div", { class: "dash-note", text: `${num(n)} report ${n === 1 ? "line has" : "lines have"} no Retirement Rate and ${n === 1 ? "is" : "are"} not in the PKR value.` }) : null);
}

function shipmentSection(sec) {
  const stages = sec.stages || [];
  const tiles = h("div", { class: "dash-stages" }, ...stages.map((st, i) => h("div", { class: `dash-stage s${i + 1}` },
    h("div", { class: "dash-stage-name", text: st.label }),
    st.error ? h("div", { class: "dash-note", text: st.error }) : h("div", {},
      h("div", { class: "dash-kpi-value", text: num(st.shipments) }),
      h("div", { class: "dash-kpi-sub", text: `unique shipments · ${num(st.lines)} report lines` }),
      stageValue(st)),
    sourceLine(st.task_id, st.source))));
  const ok = stages.filter((st) => !st.error);
  const buckets = sec.buckets || [];
  const maxCount = Math.max(1, ...ok.flatMap((st) => st.ageing.map((a) => a.shipments)));
  const grid = h("div", { class: "dash-cmp" },
    h("div", { class: "dash-cmp-row head" }, h("div", { text: "Ageing (days)" }), ...ok.map((st, i) => h("div", { class: `s${i + 1}`, text: st.label }))),
    ...buckets.map((b) => h("div", { class: "dash-cmp-row" }, h("div", { class: "dash-cmp-bucket", text: b }),
      ...ok.map((st, i) => { const a = st.ageing.find((x) => x.bucket === b) || { shipments: 0, value: st.value === null ? null : 0 };
        const fill = h("span", { class: `dash-bar-fill s${i + 1}` });
        fill.style.width = `${a.shipments ? Math.max(4, Math.round(a.shipments / maxCount * 100)) : 0}%`;
        return h("div", { class: "dash-cmp-cell" }, h("div", { class: "dash-bar-track" }, fill),
          h("div", { class: "dash-cmp-val" }, h("strong", { text: num(a.shipments) }),
            a.value !== null && a.value !== undefined ? h("span", { text: ` · ${[...(a.currencies || []).map(curText), pkr(a.value)].join(" · ")}` }) : null)); }))));
  const card = h("section", { class: "dash-card dash-wide" },
    h("div", { class: "dash-card-head" }, h("h3", { text: sec.title }),
      h("div", { class: "dash-src", text: "GRN → QC Inspection → Invoice" })),
    tiles,
    ok.length ? h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: "Ageing comparison (shipments · value where available)" }), grid) : null,
    h("div", { class: "dash-foot", text: "Stages are not added together - one shipment can be pending in more than one stage. Shipments are counted once per stage; report lines are the Excel rows." }));
  for (const st of ok) for (const c of (st.checks || []).filter((x) => !x.ok)) card.append(h("div", { class: "notice bad", text: `${st.label} - check failed: ${c.detail}` }));
  return card;
}

// ZMMBR material section (migration 6400, owner 09-Dec-2026): the three material-difference reports in ONE card - per
// report the materials listed (its latest successful Excel), the consolidated DISTINCT materials, and the materials per
// category (first two digits of the Material No.). The Excel files stay separate (owner 09-Dec-2026): each report keeps
// its own Details; there is no combined workbook.
function materialSection(sec) {
  const stages = sec.stages || [];
  const head = h("div", { class: "dash-card-head" }, h("h3", { text: sec.title }),
    h("div", { class: "dash-src", text: "Latest successful Excel of each report" }));
  const card = h("section", { class: "dash-card dash-wide" }, head);
  if (sec.error) { card.append(h("div", { class: "dash-note", text: sec.error })); return card; }
  const c = sec.consolidated || { materials: 0, counts: [], other: 0, other_prefixes: [], in_several_reports: 0, reports_with_data: 0, reports_total: stages.length };
  if (stages.length === 1) {                 // owner 10-Dec-2026 (MARA): one report -> ONE row: total + one tile per prefix
    const st = stages[0];
    head.replaceChildren(h("h3", { text: sec.title }), sourceLine(st.task_id, st.source));
    if (st.error) { card.append(h("div", { class: "dash-note", text: st.error })); return card; }
    card.classList.add("dash-compact");
    card.classList.remove("dash-wide");      // owner 10-Dec-2026: half width, beside Clearing Agent - Advance vs. Invoice
    // owner 10-Dec-2026: one table (category, materials) - display only
    const total = st.materials || 0;
    const cats = (sec.categories || []).map((label, k) => ({ prefix: (sec.prefixes || [])[k] || "",
      name: String(label).replace(/^\s*\d+\s*·\s*/, ""), n: st.counts[k] || 0 }));
    if (st.other) cats.push({ prefix: c.other_prefixes.join(", "), name: sec.other_label || "Other", n: st.other });
    const row = (x) => h("tr", { class: x.n ? "" : "zero" },
      h("td", {}, h("span", { class: "dash-prefix", text: x.prefix }), h("span", { class: "dash-cat-name", text: x.name })),
      h("td", { class: "num dash-n", text: x.n ? num(x.n) : "—" }));
    card.append(h("div", { class: "dash-breakdown" }, h("table", {},           // owner 10-Dec-2026: table only, no tile, no bars
      h("thead", {}, h("tr", {}, h("th", { text: "Category" }), h("th", { class: "num", text: "Materials" }))),
      h("tbody", {}, ...cats.map(row)),
      h("tfoot", {}, h("tr", {}, h("th", { text: "Total" }), h("th", { class: "num", text: num(total) }))))));
    for (const ch of [...(sec.checks || []), ...(st.checks || [])].filter((x) => !x.ok)) {
      card.append(h("div", { class: "notice bad", text: `Check failed: ${ch.detail}` }));
    }
    return card;
  }
  card.append(h("div", { class: `dash-stages n${stages.length}` }, ...stages.map((st, i) => h("div", { class: `dash-stage s${i + 1}` },
    h("div", { class: "dash-stage-name", text: st.label, title: st.report || "" }),
    st.error ? h("div", {}, h("div", { class: "dash-kpi-value", text: "—" }), h("div", { class: "dash-kpi-sub", text: st.error })) : h("div", {},
      h("div", { class: "dash-kpi-value", text: num(st.materials) }),
      h("div", { class: "dash-kpi-sub", text: (st.note || "materials with a difference")    // note: owner 09-Dec-2026
        + (st.lines !== st.materials ? ` · ${num(st.lines)} report lines` : "") + (st.in_consolidated === false ? " · not in Consolidated" : "") })),
    sourceLine(st.task_id, st.source)))));
  card.append(h("div", { class: "dash-kpis" },
    kpiTile("Total materials (consolidated)", num(c.materials),
      c.in_several_reports ? `${num(c.in_several_reports)} listed in more than one report, counted once` : "each material counted once", "hero"),
    ...(sec.categories || []).map((label, k) => kpiTile(label, num(c.counts[k]), null, c.counts[k] ? "" : "zero")),
    c.other ? kpiTile(sec.other_label || "Other", num(c.other), `prefix ${c.other_prefixes.join(", ")}`) : null));
  // materials per category: one column per report + consolidated (distinct); a report without data shows "—"
  const cell = (st, k) => st.error ? "—" : (k === "other" ? st.other : k === "total" ? st.materials : st.counts[k]) || "—";
  const fmt = (v) => typeof v === "number" ? num(v) : v;
  const line = (label, prefix, k, cons, tag = "td") => h("tr", {}, h(tag, { text: label }), h(tag, { class: "dash-cur", text: prefix }),
    ...stages.map((st) => h(tag, { class: "num", text: fmt(cell(st, k)) })), h(tag, { class: "num", text: cons ? num(cons) : "—" }));
  const prefixes = (sec.prefixes || []);
  const rows = (sec.categories || []).map((label, k) => line(label, prefixes[k] || "", k, c.counts[k]));
  if (c.other) rows.push(line(sec.other_label || "Other", c.other_prefixes.join(", "), "other", c.other));
  card.append(h("div", { class: "dash-block" }, h("div", { class: "dash-block-title", text: "Materials by category" }),
    h("div", { class: "dash-table dash-age-table dash-mat-table" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", { text: "Category" }), h("th", { text: "Prefix" }),
        ...stages.map((st) => h("th", { class: "num", text: st.label })), h("th", { class: "num", text: "Consolidated" }))),
      h("tbody", {}, ...rows),
      h("tfoot", {}, line("Total materials", "", "total", c.materials, "th"))))));
  if (c.reports_with_data < c.reports_total) {
    card.append(h("div", { class: "notice", text: `The consolidated figures cover ${c.reports_with_data} of ${c.reports_total} reports - the others have no successful Excel file yet.` }));
  }
  const apart = stages.filter((st) => st.in_consolidated === false).map((st) => st.label);
  card.append(h("div", { class: "dash-foot", text: "Counted by distinct Material No.: a material with several component lines counts once per report, and a material listed by more than one report counts once in Consolidated. Category = first two digits of the Material No.; other prefixes are shown as Other."
    + (apart.length ? ` ${apart.join(", ")}: shown for information, not included in Consolidated.` : "") }));
  for (const ch of [...(sec.checks || []), ...stages.flatMap((st) => st.checks || [])].filter((x) => !x.ok)) {
    card.append(h("div", { class: "notice bad", text: `Check failed: ${ch.detail}` }));
  }
  return card;
}

// "Open items by age" (owner 29-Dec-2026: compact and sober): one line per report with an ageing summary, four age bands.
// Display only: the figures are the ones of the cards below. 0–15 and 16–30 of the SAME report are shown as 0–30; reports are
// never added together.
const AGE_BANDS = ["0–30", "31–60", "61–90", "Above 90"];
function ageBand(bucket) {                                           // -> index in AGE_BANDS or -1
  const t = String(bucket).replace(/\s/g, "").replace(/-/g, "–");
  if (/^(above90|>90|90\+|over90)/i.test(t)) return 3;
  const m = /^\d+–\d+/.exec(t);
  return m ? { "0–15": 0, "16–30": 0, "0–30": 0, "31–60": 1, "61–90": 2 }[m[0]] ?? -1 : -1;
}
function ageRows(items) {
  const out = [];
  const add = (name, unit, list, el) => {
    const dated = list.filter((x) => ageBand(x.bucket) >= 0);
    if (!dated.some((c) => c.count || c.value)) return;
    const money = dated.some((c) => c.value !== null && c.value !== undefined);
    const bands = AGE_BANDS.map((_, b) => dated.filter((x) => ageBand(x.bucket) === b)
      .reduce((t, x) => ({ v: t.v + ((money ? x.value : x.count) || 0), n: t.n + (x.count || 0) }), { v: 0, n: 0 }));
    out.push({ name, unit, el, money, bands, old: bands[3].v, apart: list.some((x) => ageBand(x.bucket) < 0 && (x.count || x.value)) });
  };
  for (const { src, el } of items) {
    if (!src) continue;
    if (src.stages) { for (const st of src.stages) if (!st.error && st.ageing) add(st.label, "shipments", st.ageing.map((a) => ({ bucket: a.bucket, count: a.shipments, value: a.value })), el); continue; }
    for (const sm of (src.summaries || []).filter((s) => !s.error && !s.kind && s.rows && s.measures && /ageing|aging/i.test(`${s.group_label} ${s.title}`))) {
      const ci = sm.measures.findIndex((m) => m.op === "count"), si = sm.measures.findIndex((m) => m.op === "sum");
      const unit = ci >= 0 ? sm.measures[ci].label.replace(/^No\. of /i, "").toLowerCase() : "items";
      add(src.name, unit, sm.rows.map((r) => ({ bucket: r.group, count: ci >= 0 ? r.values[ci] : null, value: si >= 0 ? r.values[si] || 0 : null })), el);
    }
  }
  return out.sort((a, b) => b.money - a.money || b.old - a.old);
}
const showCard = (el) => {
  el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  el.tabIndex = -1; el.focus({ preventScroll: true });
};
// what a person should look at first: failed checks and reports without figures (each names its card)
function dashProblems(items) {
  const out = [];
  for (const { src, el, name } of items) {
    if (!src) continue;
    const parts = src.stages ? [src, ...src.stages] : [src, ...(src.summaries || [])];
    const checks = parts.flatMap((p) => (p.checks || []).filter((c) => !c.ok)).length;
    if (checks) out.push({ el, name, text: checks === 1 ? "a check failed" : `${checks} checks failed` });
    else if (parts.some((p) => p.error)) out.push({ el, name, text: "figures missing" });
  }
  return out;
}
function ageLead(items) {
  const rows = ageRows(items);
  if (!rows.length) return null;
  const amt = (r, v) => (r.money ? (v < 0 ? `(${pkr(-v)})` : pkr(v)) : `${num(v)} ${r.unit}`);
  const top = rows.find((r) => r.money && r.old > 0) || rows.find((r) => r.old > 0);
  const problems = dashProblems(items);
  const line = (r) =>
    h("tr", {}, h("th", { scope: "row" }, h("button", { type: "button", class: "link age-name", title: `Show ${r.name}`, onclick: () => showCard(r.el) }, r.name),
      !r.money || r.apart ? h("small", { text: [r.money ? "" : r.unit, r.apart ? "some without an age" : ""].filter(Boolean).join(", ") }) : null),
      ...r.bands.map((b, i) => h("td", { class: `num${i === 3 ? " old" : ""}${b.v ? "" : " none"}`,
        title: `${r.name}, ${AGE_BANDS[i]} days: ${amt(r, b.v)}${r.money && b.n ? `, ${num(b.n)} ${r.unit}` : ""}`,
        text: b.v ? (r.money ? pkrPlain(b.v) : num(b.v)) : "0" })));
  return h("section", { class: "age-lead", "aria-label": "Open items by age" },
    h("div", { class: "age-head" }, h("h2", { text: "Open items by age" }),
      h("p", {}, ...(top ? ["Largest above 90 days: ", h("strong", { text: top.name }), `, ${amt(top, top.old)}`] : ["Nothing is above 90 days"]))),
    problems.length ? h("div", { class: "age-alerts" }, h("span", { text: "Check first:" }), ...problems.map((p) =>
      h("button", { type: "button", class: "link", onclick: () => showCard(p.el) }, `${p.name}, ${p.text}`))) : null,
    h("div", { class: "age-box" }, h("table", { class: "age-table" }, h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Report" }),
        ...AGE_BANDS.map((b, i) => h("th", { scope: "col", class: `num${i === 3 ? " old" : ""}`, text: i === 3 ? "Above 90 days" : `${b} days` })))),
      h("tbody", {}, ...rows.map(line)))),
    h("p", { class: "age-foot", text: "Amounts in PKR unless a unit is shown. Reports are not added together." }));
}

function reportSummaries() {
  const box = h("div", { class: "dash" }, h("div", { class: "dash-loading", role: "status" }, "Loading the latest figures…", ...[1, 2, 3, 4].map(() => h("span", { class: "dash-bone" }))));
  (async () => {
    try {
      // Expense Review Cockpit summary (18-Dec-2026): admins + cockpit assignees only; null for everyone else
      const erCard = typeof erDashboardCard === "function" ? erDashboardCard().catch(() => null) : Promise.resolve(null);
      const market = optionalRpc("dashboard_market", {}, []).then(marketCards).catch(() => null);   // never blocks the reports
      const updates = loadDashUpdates();
      const r = await fetch(`${FN}/dashboard-data`, { method: "POST", body: "{}",
        headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" } });
      await updates;
      if (r.status === 404) { const own = [await erCard, await market].filter(Boolean); box.replaceChildren(...(own.length ? [h("div", { class: "dash-grid" }, ...own)] : [])); return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error("The dashboard figures are not available.");
      const maint = (j.reports || []).filter(maintKind);
      const items = [...(j.sections || []).map((s) => s.kind === "material_categories"
                        ? { rank: dashRank((s.stages || []).length === 1 ? s.stages[0].task_id : "materials"), name: s.title, src: s, el: materialSection(s) }
                        : { rank: dashRank("section"), name: s.title, src: s, el: shipmentSection(s) }),
                     ...(maint.length ? [{ rank: dashRank(), name: "Maintenance Orders", el: maintenanceCard(maint), maint: true,
                       src: { summaries: maint.flatMap((r) => (r.summaries || []).length ? r.summaries : [{ error: r.error || "no figures" }]) } }] : []),
                     ...withTerms((j.reports || []).filter((r) => !maintKind(r))).map((rep) => ({ rank: dashRank(rep.companion ? `${rep.task_id}:second` : rep.task_id), name: rep.name, src: rep, el: reportCard(rep),
                       trio: DASH_TRIO.has(rep.task_id) })),
                     ...[await erCard].filter(Boolean).map((el) => ({ rank: dashRank("expense_review"), name: "Expense Review Cockpit", el }))]
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      // the asset cards share one full-width row, but only when all three are shown to this user (22-Dec-2026)
      const trio = items.filter((x) => x.trio), cards = items.map((x) => x.el);
      if (trio.length === 3) cards.splice(items.indexOf(trio[0]), 3, h("div", { class: "dash-wide dash-trio" }, ...trio.map((x) => x.el)));
      // owner 31-Dec-2026: Maintenance Orders right of a smaller Premier card; without Premier it is a card of its own
      const prem = items.find((x) => /^premier sales/i.test(x.name || "")), mo = items.find((x) => x.maint);
      if (mo && !prem) mo.el.classList.add("dash-wide");
      if (prem && mo) {
        cards.splice(cards.indexOf(mo.el), 1);
        prem.el.classList.remove("dash-wide");
        cards.splice(cards.indexOf(prem.el), 1, h("div", { class: "dash-wide dash-duo" }, prem.el, mo.el));
      }
      const mk = await market;
      if (mk) cards.push(mk);
      box.replaceChildren(...[ageLead(items), cards.length ? h("div", { class: "dash-grid" }, ...cards) : null].filter(Boolean));
      resumeUpdates(box);
    } catch (x) { box.replaceChildren(h("div", { class: "notice", text: x.message })); }
  })();
  return box;
}

// ------------------------------------------------------------------ dashboard (same KPI layout as the local BAH)
async function adminDashboard() {
  // 04-Dec-2026 (owner): the dashboard shows the report summaries only - the KPI card groups (People & runners, Tasks,
  // Runs, Cloud e-mail) and the Recent execution history are no longer shown here (runs stay under Runs).
  return [reportSummaries()];
}
function inp(value, attrs = {}) { return h("input", { value: value ?? "", ...attrs }); }
function sel(value, options) {
  const s = h("select", {}, options.map(([v, l]) => h("option", { value: v, text: l })));
  s.value = value ?? options[0][0];
  return s;
}
function chk(value) { const c = h("input", { type: "checkbox" }); c.checked = !!value; return c; }
async function upsert(table, row, onConflict) {
  return api(`/${table}${onConflict ? `?on_conflict=${onConflict}` : ""}`, { method: "POST", body: JSON.stringify(row),
    headers: { prefer: "resolution=merge-duplicates,return=representation" } });
}

// ------------------------------------------------------------------ tasks (create / edit / assign / Run Now)
// Obsolete / test tasks hidden from the Administrator > Tasks grid ONLY (by task id, never by text). The records,
// their runs and their history are untouched and stay visible everywhere else.
const HIDDEN_ADMIN_TASK_IDS = new Set([
  "1042a219-3447-431a-aaef-fbcedbcd76ca",   // RELAY TEST - controlled (Pallets copy)
  "1b79dd0d-abba-4d20-bc41-8d3fb79a1605",   // Stock Position Pallets (cloud live test)
  "d21f70a6-6ec3-41a4-ae8a-e3c1038e1001",   // TEST cloud runner (fixture workbook) / "End-to-end test with workbook upload..."
  "df822662-5475-481c-b7d2-937b026982a9",   // TEST cloud runner (synthetic) / "End-to-end test - no SAP, no e-mail"
  "7c1a6874-e0ba-45e7-8b76-98e031392ff8",   // mb51 test
]);
// Reports hidden from EVERY user-facing list: dashboards (admin and employee), the Scheduled reports card and the
// employee "My reports" list with Run Now (by task id, never by text). The records, their manual-only setting and
// their run history are untouched; past runs stay visible under Runs. mb51 test only (25-Nov-2026).
const HIDDEN_TASK_IDS = new Set([
  "7c1a6874-e0ba-45e7-8b76-98e031392ff8",   // mb51 test (manual only, never scheduled)
]);
const visibleTask = (id) => !HIDDEN_TASK_IDS.has(id);

// Tasks = SCHEDULING only (schedule, assignees, e-mail, Run Now). Report definitions live elsewhere: static reports
// under Static Reports (bah.report_templates), dynamic reports under Dynamic Reports (bah.dynamic_reports). Each task
// references exactly one definition of its own type, and the two types are listed and edited separately here.
// Display labels only (stored report_kind values are unchanged): short enough to keep the Tasks table on one line.
const REPORT_KIND_LABEL = { web_monitor: "Web monitor", dynamic: "Dynamic report", month_end_pack: "Monthly reporting", expense_review: "Expense review",
                            export_sales: "Export Sales", inventory_production: "Inventory & production" };
const reportKindTag = (t) => h("span", { class: `badge ${REPORT_KIND_LABEL[t.report_kind] ? "info" : ""}`,
                                         text: REPORT_KIND_LABEL[t.report_kind] || "Static report" });
const editReport = (t) => t.report_kind === "dynamic" ? editDynamicTask(t.id)
                        : t.report_kind === "month_end_pack" ? editPackTask(t.id)
                        : t.report_kind === "expense_review" || t.report_kind === "inventory_production" ? editCockpitTask(t.id)
                        : t.report_kind === "export_sales" ? editExportSalesTask(t.id)
                        : t.report_kind === "web_monitor" ? editWebTask(t.id) : editTask(t.id);
let showInactiveTasks = false;                       // Admin > Tasks: inactive tasks hidden unless ticked
async function adminTasks() {
  const [allTasks, people] = await Promise.all([
    api("/tasks?select=id,name,description,execution_target,execution_mode,status,report_kind,scheduled_live_enabled,task_configs(config),schedules(frequency,run_time,weekday,month_day,last_day_of_month,anchor_date,status),assignments(id,employee_id,status),task_viewers(employee_id,status)&order=name"),
    api("/profiles?select=id,full_name,email,role,status&order=full_name")]);
  // Only operational tasks by default: inactive tasks (retired, temporary, tests) are left out of the list, not deleted -
  // their runs, reports and settings stay as they are. "Show inactive tasks" lists them (e.g. to reactivate one).
  const listed = allTasks.filter((t) => !HIDDEN_ADMIN_TASK_IDS.has(t.id));
  const inactive = listed.filter((t) => t.status === "inactive");
  const tasks = showInactiveTasks ? listed : listed.filter((t) => t.status !== "inactive");
  const name = (id) => (people.find((p) => p.id === id) || {}).full_name || "?";
  const firstSchedule = (t) => Array.isArray(t.schedules) ? t.schedules[0] : t.schedules;
  const onSchedule = (t) => { const s = firstSchedule(t);
    return !s || s.status === "inactive" ? "—" : badge(t.scheduled_live_enabled ? "on" : "off"); };
  // Display only: the schedule without the time-zone suffix (every BAH schedule is Asia/Karachi; stored values unchanged).
  const schedShort = (t) => schedText(firstSchedule(t)).replace(/ Asia\/Karachi/g, "").replace(/ Karachi/g, "");
  const sapText = (t) => t.report_kind === "dynamic" ? dynSourceText((t.task_configs || {}).config)
                       : t.report_kind === "month_end_pack" ? packSourceText((t.task_configs || {}).config)
                       : t.report_kind === "export_sales" ? esSourceText((t.task_configs || {}).config)
                       : t.report_kind === "web_monitor" ? webSourceText((t.task_configs || {}).config)
                       : ((t.task_configs || {}).config || {}).tcode || "—";
  // ONE table for static and dynamic report tasks; the Report type column tells them apart.
  const cols = [["Task", (t) => h("strong", { text: t.name })],
    ["Report type", reportKindTag], ["SAP report(s)", sapText],
    // Export Sales also shows its next run (owner 13-Dec-2026); other tasks keep the schedule only
    ["Schedule", (t) => t.report_kind === "export_sales" ? h("div", {}, schedShort(t), h("div", { class: "muted", text: `Next: ${esNextRun(t)}` }))
                                                         : schedShort(t)],
    ["On schedule", onSchedule],
    ["Type", (t) => targetBadge(t.execution_target)],
    ["Assignments", (t) => { const v = (t.task_viewers || []).filter((x) => x.status === "active");
       return h("div", {}, (t.assignments || []).filter((a) => a.status === "active").map((a) => name(a.employee_id)).join(", ") || "—",
         v.length ? h("div", { class: "muted", title: v.map((x) => name(x.employee_id)).join(", "), text: `${v.length} view-only` }) : null); }],
    ["", (t) => h("div", { class: "actions" },
       h("button", { class: "small", text: "Edit", onclick: () => editReport(t) }),
       h("button", { class: "small secondary", text: "Details", title: "How the report works, and its run history", onclick: () => taskDetail(t) }),
       t.report_kind === "dynamic" && t.status === "active" && ((((t.task_configs || {}).config || {}).remarks || {}).enabled === true)
         ? remarksButton(t, () => { tab = "admin_tasks"; render(); }) : null,
       t.report_kind === "expense_review"           // the cockpit runs from its own page (Execute Report), never Run Now
         ? h("button", { class: "small", text: "Open cockpit", disabled: t.status !== "active",
                         onclick: () => { tab = "expense_review"; render(); } })
         : t.report_kind === "inventory_production"         // no run of its own (FOH comes from the cockpit)
         ? h("button", { class: "small", text: "Open page", disabled: t.status !== "active", onclick: () => { tab = "inventory_production"; render(); } })
         : h("button", { class: "small", text: "Run Now", disabled: t.status !== "active" || t.execution_mode === "scheduled_only",
                         onclick: () => runNow(t) }),
       t.report_kind === "web_monitor" ? h("button", { class: "small secondary", text: "Send test", disabled: t.status !== "active",
         title: "Runs the task now and sends the e-mail only to you, marked [TEST]; nothing is recorded as sent", onclick: () => sendWebTest(t) }) : null,
       ["expense_review", "inventory_production", "web_monitor"].includes(t.report_kind) ? null
         : h("button", { class: "small secondary", text: "Excel only", title: "Run Now without any e-mail: the workbook is only stored under Reports",
                         disabled: t.status !== "active" || t.execution_mode === "scheduled_only", onclick: () => runNow(t, true) }))]];
  const showBox = chk(showInactiveTasks);
  showBox.addEventListener("change", () => { showInactiveTasks = showBox.checked; render(); });
  return { actions: [h("label", { class: "toggle", title: "Inactive tasks are kept with their run history but not listed by default" },
                       showBox, ` Show inactive tasks (${inactive.length})`),
                     h("button", { class: "primary", text: "New Static Report Task", onclick: () => editTask(null) }),
                     h("button", { class: "primary", text: "New Dynamic Report Task", onclick: () => editDynamicTask(null) })],
    content: searchTable("tasks", "Search task, report type, SAP report, schedule or person", cols, tasks,
      "No tasks yet - create the first one.", "No tasks match the search.",
      (t) => [t.description || "", ...(t.task_viewers || []).filter((x) => x.status === "active").map((x) => name(x.employee_id))].join(" ")) };
}

// ------------------------------------------------------------------ Web monitor task (report_kind 'web_monitor')
// CBSL, Newspaper, PBS, FBR/SRB and DRAP (migration 13100). The module itself is fixed in task_configs.config.web; this
// editor changes the schedule, status, recipients, subject and (FBR/SRB) the cutoff date only.
const WEB_SOURCES = { cbsl_exchange_rate: "Central Bank of Sri Lanka", newspaper_intelligence: "Business Recorder",
  pbs_monthly_review: "Pakistan Bureau of Statistics", daily_business_intelligence: "FBR, SRB, SECP", drap_regulatory_updates: "DRAP" };
const webOf = (c) => ((c || {}).web || {});
const webSourceText = (c) => WEB_SOURCES[webOf(c).module_key] || webOf(c).module_key || "—";
async function sendWebTest(t) {
  if (!confirm(`Send a test of "${t.name}"?\n\nThe e-mail goes only to you, marked [TEST]. Nothing is recorded as sent.`)) return;
  try {
    await api("/rpc/admin_web_test", { method: "POST", body: JSON.stringify({ p_task: t.id, p_request_key: uid() }) });
    alert("Test queued. The e-mail reaches you in a few minutes; see Details.");
    taskDetail(t);
  } catch (x) { alert(`Test refused: ${x.message}`); }
}
async function editWebTask(id) {
  const t = (await api(`/tasks?select=*&id=eq.${id}`))[0];
  const c = (await api(`/task_configs?select=config,email&task_id=eq.${id}`))[0] || {};
  const em = { enabled: false, to: [], cc: [], subject: "", hide_recipients: true, notify_success: true, notify_failure: true, ...(c.email || {}) };
  const sc = (await api(`/schedules?select=*&task_id=eq.${id}`))[0] || null;
  const asg = await api(`/assignments?select=id,employee_id,status&task_id=eq.${id}`);
  const web = webOf(c.config), hasCutoff = web.module_key === "daily_business_intelligence";
  const f = {
    name: inp(t.name, { maxlength: "120", required: true }),
    status: sel(t.status, [["active", "Enabled"], ["paused", "Disabled"], ...(["active", "paused"].includes(t.status) ? [] : [[t.status, t.status]])]),
    on: chk(t.execution_mode !== "manual_only" && sc && sc.status === "active"),
    freq: sel(sc ? sc.frequency : "daily", [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]]),
    time: inp(sc ? sc.run_time.slice(0, 5) : "10:00", { type: "time", required: true }),
    weekday: sel(String((sc && sc.weekday) || 1), WEEKDAYS.slice(1).map((d, i) => [String(i + 1), d])),
    mday: inp((sc && sc.month_day) || 1, { type: "number", min: "1", max: "31" }), lastday: chk(sc && sc.last_day_of_month),
    cutoff: inp((web.settings || {}).cutoff_date || "", { type: "date" }),
    eon: chk(em.enabled === true), esub: inp(em.subject || "", { maxlength: "300", placeholder: "{subject}" }),
    hide: chk(em.hide_recipients !== false), nfail: chk(em.notify_failure !== false),
  };
  const rTo = emailChips(em.to || [], "name@company.com"), rCc = emailChips(em.cc || [], "Add CC");
  const sWeek = field("Weekday", f.weekday), sMday = field("Day of month", f.mday), sLast = field("Last day of the month", f.lastday);
  const sync = () => { const v = f.freq.value; sWeek.hidden = v !== "weekly"; sLast.hidden = v !== "monthly"; sMday.hidden = v !== "monthly" || f.lastday.checked; };
  for (const el of [f.freq, f.lastday]) el.addEventListener("change", sync);
  sync();
  let assignBoxes = [];
  const save = h("button", { class: "primary", text: "Save changes" });
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name")).filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { assignBoxes = entries; save.disabled = false; }, onChange: () => {} });
  const err = h("div", { class: "err" });
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      const to = rTo.values(), cc = rCc.values(), v = f.freq.value;
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      if (!f.name.value.trim()) throw new Error("Task name is required.");
      if (f.eon.checked && !to.length) throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      if (hasCutoff && !f.cutoff.value) throw new Error("Enter the cutoff date.");
      const patch = { email: { ...withoutBcc(em), enabled: f.eon.checked, to, cc, subject: f.esub.value.trim(), hide_recipients: f.hide.checked, notify_failure: f.nfail.checked } };
      if (hasCutoff && f.cutoff.value !== (web.settings || {}).cutoff_date)
        patch.config = { ...c.config, web: { ...web, settings: { ...web.settings, cutoff_date: f.cutoff.value } } };
      await api(`/task_configs?task_id=eq.${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      await upsert("schedules", { task_id: id, frequency: v, run_time: f.time.value, timezone: "Asia/Karachi", status: f.on.checked ? "active" : "inactive",
        weekday: v === "weekly" ? Number(f.weekday.value) : null, anchor_date: null,
        month_day: v === "monthly" && !f.lastday.checked ? Number(f.mday.value) : null, last_day_of_month: v === "monthly" && f.lastday.checked }, "task_id");
      const mode = f.on.checked ? (t.execution_mode === "scheduled_only" ? "scheduled_only" : "scheduled_and_manual") : "manual_only";
      await api(`/tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ name: f.name.value.trim(), status: f.status.value, execution_mode: mode }) });
      for (const { p, a, box: b } of assignBoxes) {
        if (b.checked && !a) await api("/assignments", { method: "POST", body: JSON.stringify({ task_id: id, employee_id: p.id, created_by: me.user_id }) });
        else if (a && b.checked !== (a.status === "active"))
          await api(`/assignments?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: b.checked ? "active" : "inactive" }) });
      }
      tab = "admin_tasks"; render();
    } catch (x) { err.textContent = x.message; }
    finally { save.disabled = false; }
  } },
    pageHead(`Edit task: ${t.name}`, `Web monitor - source: ${webSourceText(c.config)}. No SAP is used.`),
    h("section", { class: "card form-card" }, h("h2", { text: "1. Task" }),
      h("div", { class: "grid-3" }, field("Task name", f.name), field("Status", f.status, "Disabled: no scheduled run, no Run Now, no e-mail"),
        hasCutoff ? field("Cutoff date", f.cutoff, "Older publications are ignored") : null)),
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "2. Schedule" }), h("label", { class: "toggle" }, f.on, " Run on schedule")),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), field("Time (Asia/Karachi)", f.time), sWeek, sMday, sLast)),
    h("section", { class: "card form-card" }, h("h2", { text: "3. Assigned employees" }), picker.el),
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "4. E-mail" }), h("label", { class: "toggle" }, f.eon, " Send e-mail")),
      h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el),
        field("Subject", f.esub, "Leave empty for the standard subject. {subject} = the standard subject, {date} = the run date.")),
      h("div", { class: "grid-2" }, field("Hide recipients from each other", f.hide), field("Send a notice when a run fails", f.nfail)),
      h("p", { class: "hint", text: "The e-mail is built from the new items found. While e-mail is off, found items are not marked as sent." })),
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: "Changes apply to future runs." }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save)));
  mainArea().replaceChildren(form);
  save.disabled = true;
  picker.start();
}

// ------------------------------------------------------------------ Export Sales task (report_kind 'export_sales')
// The daily ZSDCY load (Sales module). Its SAP set-up is fixed in task_configs.config and is never edited here; the
// Tasks page only changes the schedule, assignees, view-only users and the e-mail switches and recipients.
const esSourceText = (c) => { const x = (c || {}).export_sales || {};
  return `${x.tcode || "ZSDCY"} ${x.variant || ""}`.trim() + (x.kna1 ? ` + ${x.kna1.tcode || "SE16"} ${x.kna1.table || "KNA1"}` : ""); };
const esNextRun = (t) => nextRun(t);
// Standard body text (same as bah.es_default_body(), migration 8600); a saved body equal to it is stored empty.
const ES_DEFAULT_BODY = "Dear colleague,\n\nPlease find below the Export Sales Budget vs Actual, country-wise, for FY {fy} up to {reporting_date}.\n\n"
  + "{report_tables}\n\nRegards,\nPharmEvo Hub";
const ES_PLACEHOLDERS = ["{reporting_date}", "{fy}", "{report_tables}"];
async function editExportSalesTask(id) {
  const t = (await api(`/tasks?select=*&id=eq.${id}`))[0];
  const c = (await api(`/task_configs?select=email&task_id=eq.${id}`))[0] || {};
  const em = { enabled: false, to: [], cc: [], notify_success: true, notify_failure: true, ...(c.email || {}) };
  const sc = (await api(`/schedules?select=*&task_id=eq.${id}`))[0] || null;
  const asg = await api(`/assignments?select=id,employee_id,status&task_id=eq.${id}`);
  const f = {
    freq: sel(sc && sc.status !== "inactive" ? "daily" : "", [["daily", "Daily"], ["", "No schedule (Run Now only)"]]),
    time: inp(sc ? sc.run_time.slice(0, 5) : "00:00", { type: "time" }),
    eon: chk(em.enabled !== false), nsucc: chk(em.notify_success !== false), nfail: chk(em.notify_failure !== false),
    ebody: h("textarea", { class: "email-body", rows: "9", maxlength: "4000" }),
  };
  f.ebody.value = (em.body || "").trim() ? em.body : ES_DEFAULT_BODY;
  const rTo = emailChips(em.to || [], "name@company.com"), rCc = emailChips(em.cc || [], "Add CC");
  const timeField = field("Time (Asia/Karachi)", f.time, "00:00 loads up to the previous day");
  const syncSched = () => { timeField.hidden = !f.freq.value; };
  f.freq.addEventListener("change", syncSched); syncSched();
  let assignBoxes = [];
  const save = h("button", { class: "primary", text: "Save changes" });
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name")).filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { assignBoxes = entries; save.disabled = false; }, onChange: () => {} });
  const viewers = viewersSection(id);
  const err = h("div", { class: "err" });
  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      const to = rTo.values(), cc = rCc.values();
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      if (f.eon.checked && !to.length) throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      // e-mail settings only: the SAP set-up (task_configs.config) is not sent, so it stays exactly as it is
      const bodyText = f.ebody.value.replace(/\r\n/g, "\n").trim();
      const email = { ...withoutBcc(em), enabled: f.eon.checked, to, cc, notify_success: f.nsucc.checked, notify_failure: f.nfail.checked,
                      body: bodyText === ES_DEFAULT_BODY ? "" : bodyText };
      await api(`/task_configs?task_id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ email }) });
      if (f.freq.value) {
        await upsert("schedules", { task_id: id, frequency: "daily", run_time: f.time.value || "00:00", timezone: "Asia/Karachi", status: "active",
          weekday: null, anchor_date: null, month_day: null, last_day_of_month: false }, "task_id");
      } else if (sc) {
        await api(`/schedules?task_id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "inactive" }) });
      }
      for (const { p, a, box: b } of assignBoxes) {
        if (b.checked && !a) await api("/assignments", { method: "POST", body: JSON.stringify({ task_id: id, employee_id: p.id, created_by: me.user_id }) });
        else if (a && b.checked !== (a.status === "active"))
          await api(`/assignments?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: b.checked ? "active" : "inactive" }) });
      }
      await viewers.save(id);
      tab = "admin_tasks"; render();
    } catch (x) { err.textContent = x.message; }
    finally { save.disabled = false; }
  } },
    pageHead(`Edit task: ${t.name}`, "Daily Export Sales load from SAP (ZSDCY) and the Export Sales e-mail. The SAP set-up is fixed and not changed here."),
    h("section", { class: "card form-card" }, h("h2", { text: "1. SAP load (read-only)" }),
      h("p", { text: esSourceText(((await api(`/task_configs?select=config&task_id=eq.${id}`))[0] || {}).config) }),
      h("p", { class: "hint", text: "Figures, budget and rates are managed under Sales. Load history: Sales › Export Sales, or History on the Tasks page." })),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Schedule" }),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), timeField),
      h("p", { class: "hint", text: `Next run: ${esNextRun({ ...t, schedules: sc ? [sc] : [] })}` })),
    h("section", { class: "card form-card" }, h("h2", { text: "3. Assigned employees" }), picker.el,
      h("p", { class: "hint", text: "SAP is accessed with the assigned employee's own saved SAP password." })),
    viewers.el,
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "4. E-mail" }), h("label", { class: "toggle" }, f.eon, " Send the Export Sales e-mail")),
      h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el)),
      h("p", { class: "hint", text: "Subject: Export Sales up to <reporting date>." }),
      h("label", { class: "field" }, "Body", placeholderBar(f.ebody, ES_PLACEHOLDERS), f.ebody),
      h("div", { class: "actions" }, h("button", { type: "button", class: "small secondary", text: "Reset to standard text",
        onclick: () => { f.ebody.value = ES_DEFAULT_BODY; } })),
      h("p", { class: "hint", text: "{report_tables} is where PharmEvo Hub puts the cluster summary and the USD and PKR country tables, built from the loaded figures "
        + "(without it they follow your text). {reporting_date} = e.g. 13-Dec-2026, {fy} = e.g. 2026-27. A failed load sends a short fixed notice instead." }),
      h("div", { class: "grid-2" }, field("Send the e-mail after a successful load", f.nsucc), field("Send a notice when the load fails", f.nfail))),
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: "Changes apply to future runs." }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save)));
  mainArea().replaceChildren(form);
  save.disabled = true;
  picker.start();
  viewers.start();
}

// View-Only users of a task (migration 4300): they see the task and run Excel only with their OWN SAP user; the file is
// visible only to them and administrators. No e-mail, no schedule, no Run Now, no task settings - they are not
// assignments. Unticking one deactivates the row (history kept). Not loaded -> saving leaves the viewers unchanged.
function viewersSection(taskId) {
  let rows = null;
  const count = h("span", { class: "badge info" });
  const sync = () => { count.textContent = `${(rows || []).filter((x) => x.box.checked).length} view-only`; };
  const picker = employeePicker({
    load: async () => {
      const [people, current] = await Promise.all([
        api("/profiles?select=id,full_name,email,role,status&order=full_name"),
        taskId ? api(`/task_viewers?select=id,employee_id,status&task_id=eq.${taskId}`) : Promise.resolve([])]);
      return people.filter((p) => p.status === "active").map((p) => { const v = current.find((x) => x.employee_id === p.id);
        return { p, v, box: { checked: !!(v && v.status === "active") } }; });
    },
    onLoaded: (entries) => { rows = entries; sync(); }, onChange: sync });
  const el = h("section", { class: "card form-card" },
    h("div", { class: "card-head" }, h("h2", { text: "View-only users (optional)" }), count), picker.el,
    h("p", { class: "hint", text: "They see this task and can run Excel only with their OWN SAP user; that Excel file is visible only to " +
      "them and administrators. They get no e-mail and cannot change the schedule, assignees, recipients or settings. " +
      "Each needs an SAP user ID and a saved SAP password (My Credentials)." }));
  sync();
  return { el, start: () => picker.start(),
    async save(tid) {
      if (!rows) return;
      for (const { p, v, box } of rows) {
        if (box.checked && !v) await api("/task_viewers", { method: "POST", body: JSON.stringify({ task_id: tid, employee_id: p.id, created_by: me.user_id }) });
        else if (v && box.checked !== (v.status === "active"))
          await api(`/task_viewers?id=eq.${v.id}`, { method: "PATCH", body: JSON.stringify({ status: box.checked ? "active" : "inactive" }) });
      }
    } };
}

// "Assign to Dashboard" (migration 4600): Yes = the report takes part in the automatic dashboard refresh (Settings >
// Dashboard refresh) and the dashboard uses its latest successful Excel file. Stored apart from the task
// (bah.dashboard_tasks, via bah.admin_set_task_dashboard): schedule, assignees, recipients and e-mail are untouched.
// Not loaded (e.g. before the migration) -> saving leaves it unchanged.
// "Report delivery" (migration 5700) replaces the Yes/No: Dashboard Only (dashboard on, report e-mail off; the e-mail
// settings are frozen but kept unchanged), Email Only (dashboard off) or Dashboard + Email. The mode is stored as
// email.delivery_mode; a task without it is shown from its dashboard flag (No -> Email Only, Yes -> Dashboard + Email).
const DELIVERY_MODES = [["email_only", "Email Only"], ["dashboard_only", "Dashboard Only"], ["dashboard_email", "Dashboard + Email"]];
function dashboardSection(taskId, savedMode, onMode) {
  const s = sel("email_only", DELIVERY_MODES);
  let loaded = null;
  s.disabled = true;
  s.addEventListener("change", () => onMode(s.value));
  (taskId ? api(`/dashboard_tasks?select=enabled&task_id=eq.${taskId}`) : Promise.resolve([]))
    .then((r) => {
      loaded = !!(r[0] && r[0].enabled);
      s.value = !loaded ? "email_only" : savedMode === "dashboard_only" ? "dashboard_only" : "dashboard_email";
      s.disabled = false; onMode(s.value);
    })
    .catch(() => { s.title = "The dashboard is not available yet"; });
  const el = h("section", { class: "card form-card" }, h("h2", { text: "Dashboard" }),
    h("div", { class: "grid-2" }, field("Report delivery", s,
      "Dashboard: refreshed automatically every night with the administrator's SAP user (Settings > Dashboard refresh), without e-mail; " +
      "the dashboard always uses the latest successful Excel file of this report, whoever ran it. " +
      "Dashboard Only: no report e-mail is sent; the e-mail settings below are kept and apply again when e-mail is selected."), h("div", {})));
  return { el,
    loaded: () => loaded !== null,
    mode: () => (loaded === null ? null : s.value),
    async save(tid) {
      if (loaded === null) return;
      const want = s.value !== "email_only";
      if (want !== loaded) await api("/rpc/admin_set_task_dashboard", { method: "POST", body: JSON.stringify({ p_task: tid, p_enabled: want }) });
    } };
}

// ------------------------------------------------------------------ task create / edit (card layout)
// Multi-address input with removable chips. Accepts Enter, the Add button, and pasted lists separated by
// commas, semicolons, spaces or new lines. Values are stored as the same lower-case address arrays as before.
function emailChips(initial, placeholder) {
  emailChips.cache = null; emailChips.suggestOff = false;   // fresh suggestions for every editor opened
  const values = [];
  const chips = h("div", { class: "chips" });
  const msg = h("div", { class: "chip-msg" });
  const input = h("input", { type: "email", placeholder, autocomplete: "off", "aria-label": placeholder });
  const draw = () => chips.replaceChildren(...values.map((v) => h("span", { class: "chip" }, v,
    h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${v}`, text: "×", onclick: () => { values.splice(values.indexOf(v), 1); draw(); } }))));
  const add = (text) => {
    const parts = String(text || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const bad = [], dup = [];
    for (const a of parts) {
      if (!EMAIL_RE.test(a)) bad.push(a);
      else if (values.includes(a)) dup.push(a);
      else values.push(a);
    }
    draw();
    msg.textContent = bad.length ? `Not a valid e-mail address: ${bad.join(", ")}` : dup.length ? `Already added: ${dup.join(", ")}` : "";
    msg.className = bad.length ? "chip-msg error" : "chip-msg";
    input.value = bad.join(", ");
    return !bad.length;
  };
  // 08-Dec-2026: suggestions from addresses saved on earlier tasks (bah.suggest_recipients, migration 6000). Only users who
  // can edit a task get them; for anyone else (or before the migration) the call fails once and suggestions stay off.
  const sug = h("ul", { class: "chip-sug", role: "listbox", hidden: true });
  let items = [], active = -1, seq = 0, timer = null;
  const token = () => { const m = input.value.match(/[^,;\s]*$/); return m ? m[0] : ""; };
  const closeSug = () => { sug.hidden = true; sug.replaceChildren(); items = []; active = -1; input.setAttribute("aria-expanded", "false"); };
  const mark = () => [...sug.children].forEach((li, i) => { li.classList.toggle("on", i === active); li.setAttribute("aria-selected", i === active ? "true" : "false"); });
  const pick = (a) => { const v = input.value, tk = token(); input.value = v.slice(0, v.length - tk.length) + a; closeSug(); add(input.value); input.focus(); };
  const showSug = (list) => {
    items = list.filter((a) => !values.includes(a)); active = items.length ? 0 : -1;
    if (!items.length) { closeSug(); return; }
    const q = token().toLowerCase();
    sug.replaceChildren(...items.map((a) => { const i = a.indexOf(q);
      return h("li", { role: "option", onmousedown: (e) => { e.preventDefault(); pick(a); } },   // mousedown: before the input's blur
        i < 0 || !q ? a : [a.slice(0, i), h("b", { text: a.slice(i, i + q.length) }), a.slice(i + q.length)]); }));
    sug.hidden = false; input.setAttribute("aria-expanded", "true"); mark();
  };
  const lookup = () => {
    clearTimeout(timer);
    const q = token().trim().toLowerCase();
    if (!q || emailChips.suggestOff) { closeSug(); return; }
    const n = ++seq, cache = emailChips.cache || (emailChips.cache = new Map());
    if (cache.has(q)) { showSug(cache.get(q)); return; }
    timer = setTimeout(async () => {
      try { const r = await api("/rpc/suggest_recipients", { method: "POST", body: JSON.stringify({ p_query: q, p_limit: 8 }) });
            const list = (r || []).map((x) => (typeof x === "string" ? x : x.suggest_recipients)).filter(Boolean);
            cache.set(q, list); if (n === seq && token().trim().toLowerCase() === q) showSug(list); }
      catch (_) { emailChips.suggestOff = true; closeSug(); }
    }, 150);
  };
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false");
  input.addEventListener("input", lookup);
  input.addEventListener("keydown", (e) => {
    if (sug.hidden || !items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; mark(); }
    else if ((e.key === "Enter" || e.key === "Tab") && active >= 0) { e.preventDefault(); e.stopImmediatePropagation(); pick(items[active]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSug(); }
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "," || e.key === ";") { e.preventDefault(); add(input.value); closeSug(); } });
  input.addEventListener("paste", (e) => { const t = (e.clipboardData || window.clipboardData).getData("text"); if (/[,;\s]/.test(t.trim())) { e.preventDefault(); add(t); } });
  input.addEventListener("blur", () => { closeSug(); if (input.value.trim()) add(input.value); });
  (initial || []).forEach((a) => add(a));                   // old records: arrays (or comma lists) stay editable
  msg.textContent = "";
  return { el: h("div", { class: "chip-input" }, h("div", { class: "chip-row" }, chips, h("div", { class: "chip-sug-wrap" }, input, sug),
                   h("button", { type: "button", class: "small secondary", text: "Add", onclick: () => add(input.value) })), msg),
           values: () => { if (input.value.trim()) add(input.value); return values.slice(); }, pendingInvalid: () => !!input.value.trim() };
}

const PLACEHOLDERS = ["{report_name}", "{period_start}", "{period_end}", "{period_month}", "{execution_date}", "{assigned_employee}", "{execution_status}",
                      "{report_row_count}"];   // the report's data rows (no heading, no Total row), e.g. 33
function placeholderBar(target, list = PLACEHOLDERS) {
  return h("div", { class: "ph-bar" }, h("span", { class: "hint", text: "Insert:" }),
    list.map((ph) => h("button", { type: "button", class: /^\{period_/.test(ph) ? "ph ph-period" : "ph", text: ph, onclick: () => {
      const a = target.selectionStart ?? target.value.length, b = target.selectionEnd ?? a;
      target.value = target.value.slice(0, a) + ph + target.value.slice(b); target.focus(); target.selectionStart = target.selectionEnd = a + ph.length;
    } })));
}

// BCC is never entered on a task: the database adds every assigned employee to BCC when an e-mail is queued.
const withoutBcc = (em) => { const { bcc: _bcc, ...rest } = em || {}; return rest; };
const BCC_NOTE = "BCC is not set here: every assigned employee is added to BCC automatically when the e-mail is sent.";

function previewEmail(o) {
  const fill = (txt) => txt.replace(/\{([a-z_]+)\}/g, (m, k) => (k in o.values ? o.values[k] : m));
  const close = () => overlay.remove();
  const row = (k, v) => [h("dt", { text: k }), h("dd", { text: v || "—" })];
  const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) close(); } },
    h("div", { class: "modal" }, h("header", {}, h("h3", { text: "E-mail preview (sample values)" }), h("button", { type: "button", class: "small secondary", text: "Close", onclick: close })),
      h("div", { class: "body" },
        h("dl", { class: "dl" }, row("To", o.to.join(", ")), row("CC", o.cc.join(", ")), row("BCC", "Assigned employees (added automatically)"),
          row("Subject", o.subject ? fill(o.subject) : "(standard subject: report name and period)"),
          row("Content", { attachment: "Excel attachment", body: "Data table in the e-mail", both: "Data table and Excel attachment" }[o.format])),
        h("div", { class: "preview-body", text: o.body ? fill(o.body) : "(standard report text is used when the body is left empty)" }),
        h("p", { class: "hint", text: "Placeholders are filled with sample values here; the real e-mail uses the run's values." }))));
  document.body.append(overlay);
}

// ------------------------------------------------------------------ assigned-employees picker (searchable multi-select)
// Selection lives on each entry's `box.checked` - the flag the save logic has always read - so assignments are
// written exactly as before. Entries are { p: profile, box: { checked } }. A search matches name or e-mail
// (case-insensitive, every typed word must appear). Only the first PICKER_MAX_ROWS hits are drawn so a large
// organisation stays fast; the typed words narrow the rest.
const PICKER_MAX_ROWS = 50;
function matchEmployees(entries, query, limit = PICKER_MAX_ROWS) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length
    ? entries.filter(({ p }) => { const hay = `${p.full_name || ""} ${p.email || ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    : entries;
  return { rows: hits.slice(0, limit), total: hits.length };
}
function employeePicker({ load, onLoaded, onChange }) {
  const pid = `emp-${uid()}`;
  let entries = [], ready = false, shown = [], hi = -1;
  const chips = h("div", { class: "chips" });
  const input = h("input", { type: "text", class: "emp-search", placeholder: "Search employees by name or e-mail", autocomplete: "off",
    role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": pid, "aria-label": "Search employees", disabled: true });
  const panel = h("div", { class: "emp-panel", id: pid, role: "listbox", "aria-multiselectable": "true", hidden: true });
  const status = h("div", { class: "emp-status", role: "status" });
  const chipRow = h("div", { class: "chip-row" }, chips, input);
  const root = h("div", { class: "emp-picker" }, h("div", { class: "emp-anchor" }, chipRow, panel), status);

  const setStatus = (text, error, retry) => {
    status.className = error ? "emp-status error" : "emp-status";
    status.replaceChildren(...[text, retry ? h("button", { type: "button", class: "small secondary", text: "Retry", onclick: () => start() }) : null].filter(Boolean));
  };
  const selected = () => entries.filter((x) => x.box.checked);
  const drawChips = () => chips.replaceChildren(...selected().map((x) => h("span", { class: "chip", title: x.p.email || "" }, x.p.full_name,
    h("button", { type: "button", class: "chip-x", "aria-label": `Remove ${x.p.full_name}`, text: "×", onclick: () => toggle(x, false) }))));
  const drawList = () => {
    const keep = panel.scrollTop;
    const { rows, total } = matchEmployees(entries, input.value);
    shown = rows; hi = rows.length ? Math.min(hi, rows.length - 1) : -1;
    if (hi >= 0) input.setAttribute("aria-activedescendant", `${pid}-${hi}`); else input.removeAttribute("aria-activedescendant");
    if (!rows.length) { panel.replaceChildren(h("div", { class: "emp-msg", text: `No employees match “${input.value.trim()}”.` })); return; }
    panel.replaceChildren(...[...rows.map((x, i) => h("div", { class: `emp-opt${x.box.checked ? " on" : ""}${i === hi ? " hi" : ""}`, role: "option", id: `${pid}-${i}`,
        "aria-selected": x.box.checked ? "true" : "false",
        onmousedown: (e) => e.preventDefault(),                 // keep the keyboard focus in the search box
        onclick: () => toggle(x) },
      h("span", { class: "emp-tick", "aria-hidden": "true", text: x.box.checked ? "✓" : "" }),
      h("span", { class: "emp-name" }, h("strong", { text: x.p.full_name }),
        x.p.email || x.p.role === "admin" ? h("small", { text: [x.p.email, x.p.role === "admin" ? "Administrator" : ""].filter(Boolean).join(" · ") }) : null))),
      total > rows.length ? h("div", { class: "emp-msg", text: `Showing ${rows.length} of ${total} - type more to narrow the list.` }) : null].filter(Boolean));
    panel.scrollTop = keep;
  };
  const open = () => { if (!ready) return; panel.hidden = false; input.setAttribute("aria-expanded", "true"); drawList(); };
  const close = () => { panel.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); hi = -1; };
  function toggle(x, on = !x.box.checked) { x.box.checked = on; drawChips(); if (!panel.hidden) drawList(); onChange(); }

  input.addEventListener("focus", open);
  input.addEventListener("click", open);
  input.addEventListener("input", () => { hi = 0; open(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {                                    // never submit the whole task form from this box
      e.preventDefault();
      if (!panel.hidden && shown[hi]) toggle(shown[hi]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (panel.hidden) { open(); return; }
      if (!shown.length) return;
      hi = e.key === "ArrowDown" ? (hi + 1) % shown.length : (hi <= 0 ? shown.length - 1 : hi - 1);
      drawList();
      const el = document.getElementById(`${pid}-${hi}`);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Escape") {
      if (!panel.hidden) { e.preventDefault(); close(); }
    } else if (e.key === "Backspace" && !input.value) {          // empty box: remove the most recent chip
      const s = selected();
      if (s.length) toggle(s[s.length - 1], false);
    }
  });
  chipRow.addEventListener("click", (e) => { if (!e.target.closest("button")) input.focus(); });
  const outside = (e) => {
    if (!root.isConnected) { document.removeEventListener("mousedown", outside); return; }   // the form was closed
    if (!root.contains(e.target)) close();
  };
  document.addEventListener("mousedown", outside);
  root.addEventListener("focusout", (e) => { if (!root.contains(e.relatedTarget)) close(); });

  async function start() {
    ready = false; input.disabled = true; close(); setStatus("Loading employees…");
    let loaded = null;
    try { loaded = await load(); } catch (e) { loaded = null; }
    if (!loaded) {
      entries = [];
      setStatus("Could not load the employee list; assignments will be left unchanged.", true, true);
    } else {
      entries = loaded; ready = entries.length > 0; input.disabled = !ready;
      setStatus(ready ? "" : "No active employees.");
    }
    onLoaded(entries, !!loaded); drawChips(); onChange();
  }
  return { el: root, start };
}

async function editTask(id) {
  const conn = (await api("/app_connections?select=id,code,display_name&status=eq.active&connector=eq.sap_fiori"))[0];
  if (!conn) { alert("No active SAP connection configured."); return; }
  let t = { name: "", description: "", execution_target: "live_sap", execution_mode: "manual_only", status: "active" };
  let cfg = null;                                   // the task's OWN saved copy of the report configuration
  let em = { enabled: false, to: [], cc: [], subject: "", body: "", failure_subject: "", failure_body: "",
             notify_success: true, notify_failure: false, delivery_format: "attachment" };
  let sc = null, asg = [];
  const templates = await api("/report_templates?select=id,name,description,version,config,status&order=name");
  if (id) {
    t = (await api(`/tasks?select=*&id=eq.${id}`))[0];
    const c = (await api(`/task_configs?select=config,email&task_id=eq.${id}`))[0];
    if (c) { cfg = c.config || null; em = { ...em, ...c.email }; }
    sc = (await api(`/schedules?select=*&task_id=eq.${id}`))[0] || null;
    asg = await api(`/assignments?select=id,employee_id,status&task_id=eq.${id}`);
  }
  const asList = (v) => (Array.isArray(v) ? v : String(v || "").split(/[,;]+/)).map((x) => String(x).trim()).filter(Boolean);
  const f = {
    name: inp(t.name, { maxlength: "120", required: true, placeholder: "e.g. Monthly Criticare Inventory Review" }),
    target: sel(t.execution_target, [["live_sap", "Live SAP (manual, attended)"], ["synthetic", "Synthetic (test)"], ["fixture", "Fixture (test)"]]),
    mode: sel(t.execution_mode, [["manual_only", "Manual Run Now only"], ["scheduled_and_manual", "Scheduled and manual"], ["scheduled_only", "Scheduled only"]]),
    status: sel(t.status, [["active", "Active"], ["inactive", "Inactive"], ...(t.status === "paused" ? [["paused", "Paused"]] : [])]),
    freq: sel(sc && sc.status !== "inactive" ? sc.frequency : "", [["", "No schedule (manual only)"], ["daily", "Daily"], ["weekdays", "Monday to Friday"], ["weekly", "Weekly"], ["fortnightly", "Every 14 days"], ["monthly", "Monthly"]]),
    time: inp(sc ? sc.run_time.slice(0, 5) : "08:00", { type: "time" }),
    weekday: sel(sc && sc.weekday ? String(sc.weekday) : "1", [["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"], ["5", "Friday"], ["6", "Saturday"], ["7", "Sunday"]]),
    anchor: inp(sc ? sc.anchor_date : "", { type: "date" }), mday: inp(sc && sc.month_day ? sc.month_day : 1, { type: "number", min: "1", max: "31" }),
    lastday: chk(sc && sc.last_day_of_month),
    eon: chk(em.enabled),
    esub: inp(em.subject, { maxlength: "200", class: "wide", placeholder: "e.g. {report_name} - {execution_date}" }),
    ebody: h("textarea", { class: "email-body", rows: "10", placeholder: "Leave empty to use the standard report text. Use the placeholders above to insert run details." }),
    fsub: inp(em.failure_subject, { maxlength: "200", class: "wide", placeholder: "Leave empty for the standard failure subject" }),
    fbody: h("textarea", { class: "email-body short", rows: "6", placeholder: "Leave empty for the standard failure text" }),
    nsucc: chk(em.notify_success), nfail: chk(em.notify_failure),
    efmt: sel(em.delivery_format, [["attachment", "Excel attachment only"], ["body", "Data table in the e-mail body only"], ["both", "Data table and Excel attachment"]]),
  };
  f.ebody.value = em.body || ""; f.fbody.value = em.failure_body || "";
  const rTo = emailChips(asList(em.to), "name@company.com"), rCc = emailChips(asList(em.cc), "Add CC");

  // ---- Report Template (the task keeps its own copy/version of the template configuration)
  const tplLabel = (x) => `${tplName(x)}${x.status === "active" ? "" : " (inactive)"}`;
  const choosable = templates.filter((x) => x.status === "active" || x.id === t.template_id);
  f.tpl = sel(t.template_id || "", [["", id && cfg ? `— ${t.description || "saved report configuration"} (no template) —` : "— choose a report —"],
                                    ...choosable.map((x) => [x.id, tplLabel(x)])]);
  const current = templates.find((x) => x.id === t.template_id);
  const upgrade = chk(false);
  let pending = null;                               // template chosen in this edit -> its configuration is copied on save
  const currentConfig = () => (pending ? tplConfig(pending) : cfg);
  // Report Name = the template Description of the configuration the task uses (its own saved snapshot).
  const reportName = () => (pending ? tplName(pending) : (cfg && cfg.report_name) || t.description || "");
  let periodUi = null;                              // set once the form exists (hides period-only bits for a report with no period)
  const show = () => {
    const tp = templates.find((x) => x.id === f.tpl.value);
    pending = tp && (tp.id !== t.template_id || upgrade.checked) ? tp : null;
    if (periodUi) periodUi();
  };
  f.tpl.addEventListener("change", () => { upgrade.checked = false; show(); });
  upgrade.addEventListener("change", show);
  show();
  const upgradeRow = current && t.template_version && current.version > t.template_version
    ? field("Use the report's latest saved configuration (this task keeps its earlier copy until ticked)", upgrade) : null;

  // ---- dynamic schedule: only the fields the frequency needs
  const sTime = field("Time (Asia/Karachi)", f.time), sWeek = field("Weekday", f.weekday), sAnchor = field("First run date", f.anchor, "Repeats every 14 days from this date"),
        sMday = field("Day of month", f.mday), sLast = field("Last day of the month", f.lastday);
  const schedHint = h("div", { class: "hint" });
  const syncSched = () => {
    const v = f.freq.value;
    const vis = { time: !!v, week: v === "weekly", anchor: v === "fortnightly", mday: v === "monthly" && !f.lastday.checked, last: v === "monthly" };
    sTime.hidden = !vis.time; sWeek.hidden = !vis.week; sAnchor.hidden = !vis.anchor; sMday.hidden = !vis.mday; sLast.hidden = !vis.last;
    schedHint.textContent = !v ? "No automatic runs; use Run Now." : f.target.value === "live_sap"
      ? "Live SAP schedules are executed by the local PharmEvo Hub; the cloud never runs live SAP on a schedule." : "";
  };
  for (const el of [f.freq, f.lastday, f.target]) el.addEventListener("change", syncSched);
  syncSched();

  // ---- employees: searchable multi-select, read fresh from the profiles table each time the form opens, so new or
  // newly activated employees appear without any change here. Only active employees are offered (as before);
  // the existing assignment rows still decide what is already ticked, and the save loop below is unchanged.
  let assignBoxes = [];                            // { p, a, box: { checked } } - the shape the save logic has always used
  const countBadge = h("span", { class: "badge info" });
  const syncCount = () => { const n = assignBoxes.filter((x) => x.box.checked).length; countBadge.textContent = `${n} selected`; };
  const picker = employeePicker({
    load: async () => (await api("/profiles?select=id,full_name,email,role,status&order=full_name"))
      .filter((p) => p.status === "active")
      .map((p) => { const a = asg.find((x) => x.employee_id === p.id); return { p, a, box: { checked: !!(a && a.status === "active") } }; }),
    onLoaded: (entries) => { assignBoxes = entries; save.disabled = false; },
    onChange: syncCount,
  });
  syncCount();
  const viewers = viewersSection(id);
  const dash = dashboardSection(id, em.delivery_mode, () => syncEmail());

  // ---- e-mail on/off makes the dependent sections visibly inactive
  const emailBody = h("div", { class: "section-body" });
  const notifyBody = h("div", { class: "section-body" });
  const notifyHint = h("p", { class: "hint" });
  // Report delivery "Dashboard Only" freezes every e-mail field (inert: values stay exactly as saved, nothing is cleared).
  const syncEmail = () => {
    const dashOnly = dash.mode() === "dashboard_only";
    const off = dashOnly || !f.eon.checked;
    emailBody.classList.toggle("muted-section", off);
    notifyBody.classList.toggle("muted-section", off);
    emailBody.inert = dashOnly; notifyBody.inert = dashOnly; f.eon.disabled = dashOnly;
    notifyHint.textContent = dashOnly ? "Report delivery is Dashboard Only: no e-mail is sent. These settings are kept and apply again when e-mail is selected."
                                      : f.eon.checked ? "E-mails go to the recipients above when a run finishes with the selected outcome."
                                      : "E-mail is switched off for this task: no notification is sent whatever is ticked here.";
  };
  f.eon.addEventListener("change", syncEmail);

  const err = h("div", { class: "err" });
  const save = h("button", { class: "primary", text: id ? "Save changes" : "Create task" });
  const preview = h("button", { type: "button", class: "secondary", text: "Preview e-mail", onclick: () => {
    const c = currentConfig() || {}, r = periodRange(c.date_rule, c.custom_from, c.custom_to);
    const d = (x) => x ? `${String(x.getUTCDate()).padStart(2, "0")}.${String(x.getUTCMonth() + 1).padStart(2, "0")}.${x.getUTCFullYear()}` : "-";
    const firstEmp = assignBoxes.find((x) => x.box.checked);
    previewEmail({ to: rTo.values(), cc: rCc.values(), subject: f.esub.value.trim(), body: f.ebody.value, format: f.efmt.value,
      values: { report_name: reportName() || "Report", task_name: reportName() || f.name.value.trim(),
                period_start: d(r && r[0]), period_end: d(r && r[1]),
                execution_date: new Date(Date.now() + 5 * 3600000).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ /g, "-"),
                assigned_employee: firstEmp ? firstEmp.p.full_name : "Employee name", execution_status: "Succeeded", failure_reason: "-",
                report_row_count: "33" } });   // preview only: the real e-mail shows the run's own row count
  } });

  const form = h("form", { class: "task-form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; save.disabled = true;
    try {
      const to = rTo.values(), cc = rCc.values();
      if (rTo.pendingInvalid() || rCc.pendingInvalid()) throw new Error("Correct or remove the invalid e-mail addresses first.");
      const mode = dash.mode() || em.delivery_mode || null;   // not loaded -> the saved mode is kept
      if (f.eon.checked && !to.length && mode !== "dashboard_only") throw new Error("E-mail is enabled - add at least one 'To' recipient.");
      const config = currentConfig();
      if (!config) throw new Error("Choose a report name.");
      if (f.freq.value === "fortnightly" && !f.anchor.value) throw new Error("Every 14 days needs a first run date.");
      const keepTpl = !pending && f.tpl.value === (t.template_id || "");
      if (!f.name.value.trim()) throw new Error("Task name is required.");
      const row = { name: f.name.value.trim(), description: reportName() || null,
                    connection_id: await taskConnection(config, conn), execution_target: f.target.value, execution_mode: f.mode.value, status: f.status.value,
                    // "Run on schedule" follows the mode (owner 18-Dec-2026, migration 10600): scheduled modes on, Manual only off
                    scheduled_live_enabled: f.mode.value !== "manual_only",
                    template_id: pending ? pending.id : keepTpl ? (t.template_id || null) : null,
                    template_version: pending ? pending.version : keepTpl ? (t.template_version || null) : null };
      const saved = id ? (await api(`/tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(row), headers: { prefer: "return=representation" } }))[0]
                       : (await api("/tasks", { method: "POST", body: JSON.stringify({ ...row, created_by: me.user_id }), headers: { prefer: "return=representation" } }))[0];
      const tid = saved.id;
      // same e-mail record as before (arrays of addresses + the existing fields), so delivery is unchanged
      const email = { ...withoutBcc(em), enabled: f.eon.checked, to, cc, subject: f.esub.value.trim(), body: f.ebody.value, failure_subject: f.fsub.value.trim(),
                      failure_body: f.fbody.value, notify_success: f.nsucc.checked, notify_failure: f.nfail.checked,
                      delivery_format: f.efmt.value, format_version: 2, ...(mode ? { delivery_mode: mode } : {}) };
      await upsert("task_configs", { task_id: tid, config, email }, "task_id");
      if (f.freq.value) {
        const s = { task_id: tid, frequency: f.freq.value, run_time: f.time.value || "08:00", status: "active",
                    weekday: f.freq.value === "weekly" ? Number(f.weekday.value) : null,
                    anchor_date: f.freq.value === "fortnightly" ? (f.anchor.value || null) : null,
                    month_day: f.freq.value === "monthly" && !f.lastday.checked ? Number(f.mday.value) : null,
                    last_day_of_month: f.freq.value === "monthly" && f.lastday.checked };
        await upsert("schedules", s, "task_id");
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
    pageHead(id ? `Edit static report task: ${t.name}` : "New static report task", id ? "Schedule, assignees and e-mail for a static report." : "Schedule a report from Static Reports."),
    id && t.execution_target === "live_sap" ? h("div", { class: "notice", text: SYNC_NOTE }) : null,
    h("section", { class: "card form-card" }, h("h2", { text: "1. Task details" }),
      h("div", { class: "grid-2" },
        field("Task name", f.name, "Your own name for this task."),
        field("Static report", f.tpl, "From Static Reports. Its saved SAP configuration is used; later edits to the static report do not change this task."),
        field("Execution mode", f.mode), field("Status", f.status),
        field("Runs on", f.target, "Live SAP runs only by Run Now, attended, on the employee's own runner."),
        upgradeRow ? h("div", { class: "span-2" }, upgradeRow) : null)),
    h("section", { class: "card form-card" }, h("h2", { text: "2. Schedule" }),
      h("div", { class: "grid-3" }, field("Frequency", f.freq), sTime, sWeek, sAnchor, sMday, sLast), schedHint),
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "3. Assigned employees" }), countBadge),
      picker.el),
    viewers.el, dash.el,
    h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "4. E-mail configuration" }),
        h("label", { class: "toggle" }, f.eon, " Send report e-mail")),
      emailBody),
    h("section", { class: "card form-card" }, h("h2", { text: "5. Notification settings" }),
      notifyBody),
    err,
    h("div", { class: "sticky-actions" }, h("span", { class: "hint", text: id ? "Changes apply to future runs." : "" }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() }), save)));
  const subjField = field("Subject", f.esub, "");
  const subjHint = subjField.querySelector(".hint") || subjField.appendChild(h("span", { class: "hint" }));
  emailBody.append(
    h("div", { class: "grid-1" }, field("To", rTo.el), field("CC", rCc.el, "Press Enter or Add; paste several addresses separated by commas or semicolons."), h("p", { class: "hint", text: BCC_NOTE })),
    h("div", { class: "grid-2" }, field("Delivery format", f.efmt), h("div", {})),
    subjField,
    h("label", { class: "field" }, "Body", placeholderBar(f.ebody), f.ebody),
    h("div", { class: "actions" }, preview),
    h("details", { class: "subsection" }, h("summary", { text: "Failure e-mail (optional)" }),
      field("Failure subject", f.fsub), h("label", { class: "field" }, "Failure body", placeholderBar(f.fbody), f.fbody)));
  notifyBody.append(h("div", { class: "grid-2" }, field("Send the report e-mail when the run succeeds", f.nsucc),
                                             field("Send a failure e-mail when the run fails", f.nfail)), notifyHint);
  // A report whose date rule is "none" has no reporting period, so {period_start}/{period_end} do not apply and its
  // standard e-mail text (which contains them) would show "-" - say so instead of offering them.
  periodUi = () => {
    const has = !noDates(currentConfig());
    form.querySelectorAll(".ph-period").forEach((b) => { b.hidden = !has; });
    subjHint.textContent = has ? "Leave empty for the standard subject (report name and period)."
      : "This report has no reporting period: write your own subject and body (for example {report_name} - {execution_date}); the standard text mentions a period.";
  };
  periodUi();
  syncEmail();
  mainArea().replaceChildren(form);
  save.disabled = true;                            // until the employee list has loaded (re-enabled by onLoaded, success or failure)
  picker.start();
  viewers.start();
}

// Template identity = its Description (falls back to the stored name for older templates).
const tplName = (x) => (x && (x.description || x.name)) || "";
// The configuration a task copies from a template; the report name used in SAP files/placeholders is the Description.
const tplConfig = (tp) => ({ ...(tp.config || {}), report_name: tplName(tp) });
// Read-only view of a report configuration incl. the resolved reporting period.
function configSummary(c, source) {
  const rows = [["T-Code", c.tcode || "—"], ["Variant", c.variant || "—"], ["Date fields", (c.date_fields || []).join(", ") || "— (variant dates used)"],
                ["Date rule", RULE_LABELS[c.date_rule] || c.date_rule || "—"], ["Reporting period", periodText(c.date_rule, c.custom_from, c.custom_to)],
                ["Workbook name", (c.output || {}).filename_pattern || "{ReportName}_{Period}"]];
  return h("div", { class: "fieldset" }, h("div", { class: "hint", text: `SAP report configuration - ${source}` }),
    h("dl", { class: "dl" }, rows.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])));
}

// excelOnly: "Excel only" - the same Run Now (bah.admin_run_now_excel_only), but NO e-mail of any kind is sent for this
// one run (report, failure or notice); the workbook is only stored under Reports. The task's e-mail settings and
// schedule are not changed.
async function runNow(t, excelOnly = false) {
  // a web monitor runs and sends as its assigned employee (the database checks that person); every other run is the administrator's own
  const mailProblem = t.report_kind === "web_monitor" ? "" : await mailSignInProblem().catch((x) => x.message);
  if (mailProblem) return alert(`Run Now refused: ${mailProblem}`);
  if (t.report_kind === "web_monitor") {
    if (!confirm(`Run "${t.name}" now?\n\nNew items are e-mailed to the task's recipients. Items already sent are not sent again.`)) return;
    try {
      await api("/rpc/admin_run_now", { method: "POST", body: JSON.stringify({ p_task: t.id, p_request_key: uid(), p_confirm_live: false }) });
      alert("Queued. It starts within a few minutes; see Details.");
      taskDetail(t);
    } catch (x) { alert(`Run Now refused: ${x.message}`); }
    return;
  }
  let live = false;
  const mail = excelOnly ? "EXCEL ONLY: no e-mail of any kind is sent for this run (report, failure or notice). The workbook is stored under Reports only. The task's e-mail settings and schedule are not changed."
                         : "The report stays assigned to its employee and its e-mail goes to the task's configured recipients.";
  if (t.execution_target === "live_sap") {
    if (!confirm(`LIVE SAP Run Now${excelOnly ? " - Excel only" : ""} for "${t.name}".\n\nThe report runs on YOUR BAH Runner with YOUR SAP user (${me.full_name}). Keep Start BAH Runner open and be present for the SAP login.\n${mail}\n\nStart the live run now?`)) return;
    live = true;
  } else if (!confirm(`Run "${t.name}" now on your BAH Runner?${excelOnly ? "\n\n" + mail : ""}`)) return;
  try {
    // administrator Run Now: the signed-in administrator's runner and SAP user execute; ownership is unchanged
    const rows = await api(`/rpc/${excelOnly ? "admin_run_now_excel_only" : "admin_run_now"}`, { method: "POST", body: JSON.stringify({ p_task: t.id, p_request_key: uid(), p_confirm_live: live, p_run_as_admin: true }) });
    alert(`Queued ${rows.length} run(s) on your BAH Runner${excelOnly ? " - Excel only, no e-mail" : ""}. Track them under Execution History.`);
    tab = "admin_runs"; render();
  } catch (x) { alert(`Run Now refused: ${x.message}`); }
}

// ------------------------------------------------------------------ runs: failures + cancel
async function adminRuns() {
  const rows = await api("/occurrences?select=id,kind,status,due_at,attempts,max_attempts,failure_detail,employee_id,executor_id,email_suppressed,tasks(name,description),owner:profiles!occurrences_employee_id_fkey(full_name),executor:profiles!occurrences_executor_id_fkey(full_name),executions(attempt_no,status,finished_at,row_count,validation_status,error_class,error_detail,engine,sap_user)&order=due_at.desc&limit=150");
  return table([["Task", (o) => repName(o.tasks)], ["Assigned employee", (o) => (o.owner || {}).full_name || "—"],
                ["Executed by", (o) => { const e = (o.executions || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
                   const who = o.executor_id ? (o.executor || {}).full_name || "Administrator" : (o.owner || {}).full_name || "—";
                   return h("div", {}, who, e && e.sap_user ? h("div", { class: "muted", text: `SAP ${e.sap_user}` }) : null); }],
                ["Due", (o) => fmt(o.due_at)],
                ["Status", (o) => o.email_suppressed ? h("div", {}, badge(o.status), h("div", { class: "muted", text: "Excel only - no e-mail" })) : badge(o.status)],
                ["Last attempt", (o) => { const e = (o.executions || []).sort((a, b) => b.attempt_no - a.attempt_no)[0];
                   return e ? h("div", {}, badge(e.status), ` ${e.engine || ""} ${e.row_count != null ? rowsText(e) : ""}`,
                     e.error_class ? h("div", { class: "muted", text: `${e.error_class}${e.error_detail ? " - " + e.error_detail : ""}` }) : null) : o.failure_detail || "not started"; }],
                ["", (o) => ["pending", "waiting_retry", "claimed"].includes(o.status)
                   ? h("button", { class: "secondary", text: "Cancel", onclick: async () => {
                       const reason = prompt("Reason for cancelling (3-200 characters):");
                       if (!reason) return;
                       try { await api("/rpc/admin_cancel_occurrence", { method: "POST", body: JSON.stringify({ p_occurrence: o.id, p_reason: reason }) }); render(); }
                       catch (x) { alert(x.message); } } }) : ""]], rows, "No runs yet.");
}

// ------------------------------------------------------------------ portal invitation (separate from PC registration)
// Cloud invitation e-mails are not sent (the mail server refuses Supabase; mail-sender answers 503), so the admin
// creates a fresh one-time password-setup link (admin-setup-link, deliver=link) and hands it to the employee personally.
// The link is generated by Supabase Auth: it works once, expires after 1 hour (Email OTP expiration 3600 s), and creating a new one invalidates the
// previous one. It is shown only in this panel (never stored in the browser, logged or sent anywhere) and is cleared
// with "Done (hide link)" or when the page is left. The database audits that a link was issued - never the link.
// kind "setup" for accounts that never completed registration (keeps the 7-day invitation), else "recovery".
async function createSetupLink(userId, kind) {
  const r = await fetch(`${FN}/admin-setup-link`, { method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: JSON.stringify({ user_id: userId, kind, deliver: "link" }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `Request failed (${r.status})`);
  if (!j.setup_link) throw new Error("no link was returned");
  return j.setup_link;
}

function setupLinkPanel(link, who, onDone) {
  const box = h("input", { class: "mono", readonly: true, value: link, autocomplete: "off", spellcheck: "false",
                           "aria-label": `One-time setup link for ${who}`, onfocus: (e) => e.target.select() });
  const panel = h("div", { class: "notice setup-link" });
  const hide = () => { box.value = ""; panel.remove(); if (onDone) onDone(); };
  panel.append(
    h("label", { class: "field" }, `One-time setup link for ${who} - hand it over personally (works once, expires 1 hour after it is created)`, box),
    h("div", { class: "actions" },
      h("button", { type: "button", class: "secondary small", text: "Copy link", onclick: async (e) => {
        try { await navigator.clipboard.writeText(box.value); e.target.textContent = "Copied"; } catch { box.focus(); box.select(); }
      } }),
      h("button", { type: "button", class: "secondary small", text: "Done (hide link)", onclick: hide })),
    h("p", { class: "hint", text: "No e-mail was sent. Any earlier setup link for this account no longer works." }));
  return panel;
}

// Send Invitation (migration 11800): bah.admin_send_invitation queues ONE e-mail to the employee's OWN registered address,
// sent from the BAH mailbox by the GitHub mail relay. The single-use setup link (expires 1 hour after sending; a new
// invitation invalidates the previous link) is created by mail-sender at sending time - it is never shown, stored or
// returned here. Status per account from bah.admin_invitation_status(): Pending (e-mail queued / being sent), Sent
// (accepted by the mail server), Accepted (registered), Failed, Expired, Revoked, Not invited.
const INVITE_STATE = { accepted: ["Accepted", "ok"], pending: ["Pending", "info"], sent: ["Sent", "info"], failed: ["Failed", "bad"],
                       expired: ["Expired", "warn"], revoked: ["Revoked", "bad"], not_invited: ["Not invited", ""] };
async function sendInvitation(p) {
  if (!confirm(`Send a PharmEvo Hub invitation e-mail to ${p.full_name} (${p.email})?\n\n` +
               "It is sent from the PharmEvo Hub mailbox to this registered address only. The setup link in it works once and expires " +
               "1 hour after sending; any earlier invitation link stops working.")) return false;
  await rpc("admin_send_invitation", { p_user: p.id });
  mailCall("send-now").catch(() => {});                 // wake the mail relay now (else it is woken within a few minutes)
  return true;
}
function inviteControl(p, st) {
  if (!st) return h("span", { class: "muted", text: "—" });
  const [label, cls] = INVITE_STATE[st.status] || [st.status, ""];
  const msg = h("div", { class: "hint" });
  const when = st.last_email_at ? `${st.status === "sent" ? "sent" : "last e-mail"} ${fmt(st.last_email_at)}` : "";
  const detail = st.status === "accepted" ? (st.registered_at ? `registered ${fmt(st.registered_at)}` : "")
    : [when, st.send_count ? `${st.send_count} time(s)` : "", st.status === "failed" && st.last_email_error ? st.last_email_error : "",
       st.expires_at && st.status !== "expired" && st.status !== "not_invited" ? `open until ${fmt(st.expires_at)}` : ""].filter(Boolean).join(" · ");
  const btn = st.status === "accepted" ? null : h("button", { class: "secondary small",
    text: st.status === "not_invited" ? "Send Invitation" : "Resend invitation",
    disabled: p.status !== "active" || st.status === "pending" || st.status === "revoked",
    title: p.status !== "active" ? "Activate the account first" : st.status === "pending" ? "The invitation e-mail is still being sent" : "",
    onclick: async () => {
      btn.disabled = true; msg.className = "hint"; msg.textContent = "Sending…";
      try { if (await sendInvitation(p)) { msg.textContent = "Invitation queued."; setTimeout(render, 800); } else { msg.textContent = ""; btn.disabled = false; } }
      catch (x) { msg.className = "error"; msg.textContent = `Not sent: ${x.message}`; btn.disabled = false; }
    } });
  return h("div", {}, h("span", { class: `badge ${cls}`, text: label }), detail ? h("div", { class: "muted", text: detail }) : null, btn, msg);
}

// ------------------------------------------------------------------ people, SAP identities, runners
async function adminPeople() {
  const [people, ids, runners, conn] = await Promise.all([
    api("/profiles?select=id,full_name,email,employee_code,role,status&order=full_name"),
    api("/sap_identities?select=employee_id,sap_user_id,status,credential_configured,last_result"),
    api("/runners?select=id,employee_id,name,status,last_seen_at,live_permitted,version&order=registered_at.desc"),
    api("/app_connections?select=id&code=eq.sap_prd")]);
  const inv = await optionalRpc("admin_invitation_status", {}, null);
  const online = (r) => r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() < 10 * 60000;
  return table([["Person", (p) => h("div", {}, h("strong", { text: p.full_name }), h("div", { class: "muted", text: `${p.email} · ${p.employee_code} · ${p.role}` }))],
                ["Account", (p) => badge(p.status)],
                ["Portal access", (p) => p.id === me.user_id ? h("span", { class: "muted", text: "you" }) : inviteControl(p, (inv || []).find((x) => x.user_id === p.id))],
                ["SAP user", (p) => { const i = ids.find((x) => x.employee_id === p.id);
                   return h("div", {}, i ? `${i.sap_user_id} ` : "—", i ? badge(i.credential_configured ? "password on PC" : "no password on PC") : null,
                     h("button", { class: "link", text: "change", onclick: async () => {
                       const v = prompt(`SAP user ID for ${p.full_name} (ID only - the password stays on their PC):`, i ? i.sap_user_id : "");
                       if (!v) return;
                       try { await upsert("sap_identities", { employee_id: p.id, connection_id: conn[0].id, sap_user_id: v.trim().toUpperCase(),
                                                               status: "active", updated_by: me.user_id }, "employee_id,connection_id"); render(); }
                       catch (x) { alert(x.message); } } })); }],
                ["Runner", (p) => { const r = runners.find((x) => x.employee_id === p.id && x.status === "active");
                   return r ? h("div", {}, `${r.name} `, badge(online(r) ? (r.live_permitted ? "online · live allowed" : "online") : "offline"),
                       h("div", { class: "muted", text: `last seen ${fmt(r.last_seen_at)}` }),
                       h("button", { class: "link", text: "revoke", onclick: async () => {
                         const reason = prompt(`Revoke runner ${r.name}? Reason:`); if (!reason) return;
                         try { await api("/rpc/admin_revoke_runner", { method: "POST", body: JSON.stringify({ p_runner: r.id, p_reason: reason }) }); render(); }
                         catch (x) { alert(x.message); } } }))
                     : h("button", { class: "secondary", text: "Registration code", disabled: p.status !== "active", onclick: async () => {
                         try { const code = await api("/rpc/admin_issue_runner_code", { method: "POST", body: JSON.stringify({ p_employee: p.id, p_valid_minutes: 60 }) });
                               prompt(`One-time code for ${p.full_name} (valid 60 min). On their PC run:\npython -m bah_runner.agent cloud-register --code <code> --email ${p.email}`, code); }
                         catch (x) { alert(x.message); } } }); }]], people, "No accounts.");
}

// ------------------------------------------------------------------ settings (live SAP switch; e-mail status)
// ------------------------------------------------------------------ scheduled reports (central scheduler)
// Status from bah.admin_scheduler_status (null before the scheduler migration: the card is not shown).
// Switch and per-task opt-in are plain admin writes; the database enforces everything (enabled_at is set by the
// server, switching off / opting out cancels queued scheduled runs, employees cannot change either).
function scheduleText(s) {
  if (!s) return "no schedule";
  const t = String(s.run_time || "").slice(0, 5);
  const wd = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][s.weekday] || `day ${s.weekday}`;   // ISO weekday
  const day = { daily: "daily", weekdays: "Monday to Friday", weekly: `every ${wd}`, fortnightly: "fortnightly",
                monthly: s.month_day ? `monthly (day ${s.month_day})` : "monthly (last day)" }[s.frequency] || s.frequency;
  return `${day} at ${t} PKT${s.status !== "active" ? ` (${s.status})` : ""}`;
}
function schedulerCard(st) {
  if (!st) return null;
  const on = st.settings && st.settings.enabled === true;
  const runner = st.shared_runner || {};
  const last = (st.state && st.state.last_result) || {};
  const counts = st.last_24h || {};
  const confirmed = ((st.no_data_messages || {}).entries || []).length;
  const toggleTask = (t) => h("button", { class: t.enabled ? "secondary small" : "small", text: t.enabled ? "Stop schedule" : "Run on schedule",
    onclick: async (e) => {
      const msg = t.enabled
        ? `Stop running "${t.name}" on its schedule? Runs already queued for it are cancelled.`
        : `Run "${t.name}" automatically on its schedule (${scheduleText(t.schedule)}) on the shared VM runner?\n\n` +
          (t.assignees_ready < t.assignees ? `${t.assignees - t.assignees_ready} of ${t.assignees} assignee(s) have not saved their SAP password yet - ` +
           "they and the administrators get a \"could not be completed\" notice at each scheduled time until they do.\n\n" : "") +
          "Live SAP runs with each assignee's own saved password. Failures are e-mailed to the assignees and administrators.";
      if (!confirm(msg)) return;
      e.target.disabled = true;
      try { await api(`/tasks?id=eq.${t.task_id}`, { method: "PATCH", body: JSON.stringify(t.enabled ? { execution_mode: "manual_only", scheduled_live_enabled: false }
                                                                  : { execution_mode: "scheduled_and_manual", scheduled_live_enabled: true }),
                                                      headers: { prefer: "return=minimal" } }); render(); }
      catch (x) { alert(x.message); e.target.disabled = false; }
    } });
  return h("div", { class: "card" }, h("h2", { text: "Scheduled reports (shared VM runner)" }),
    h("p", {}, "Central scheduling is ", badge(on ? "on" : "off"),
      on ? `. On since ${fmt(st.settings.enabled_at)}; a run not started within ${st.settings.grace_minutes} minutes counts as missed.`
         : ". While off, no report runs on a schedule and Run Now works as before."),
    h("p", { class: "hint", text: `Shared runner: ${runner.name || "none"} - ${runner.online ? "online" : "OFFLINE"}` +
      `${runner.last_seen_at ? ` (last seen ${fmt(runner.last_seen_at)})` : ""}. Scheduler last checked: ` +
      `${st.state && st.state.last_tick_at ? fmt(st.state.last_tick_at) : "never"}` +
      `${on ? ` · last 24 h: ${counts.succeeded || 0} completed, ${counts.failed || 0} not completed` +
              ` (${counts.not_ready || 0} not ready, ${counts.runner_unavailable || 0} runner unavailable)` : ""}.` }),
    h("p", { class: "hint", text: `Confirmed SAP "no data" messages: ${confirmed}. A report that returns no rows counts as ` +
      "successful (\"No Records Found\" e-mail) only for messages confirmed from a supervised run; anything else stays a failure." }),
    h("div", { class: "actions" },
      h("button", { text: on ? "Switch central scheduling off" : "Switch central scheduling on", onclick: async () => {
        if (!confirm(on ? "Switch central scheduling OFF? Scheduled runs that are queued are cancelled; nothing runs on a schedule until you switch it on again."
                        : "Switch central scheduling ON? Only tasks you opt in below run on their schedule (nothing for earlier times).")) return;
        try { await upsert("settings", { key: "scheduler", value: { enabled: !on, grace_minutes: (st.settings && st.settings.grace_minutes) || 60 },
                                         updated_by: me.user_id }, "key"); render(); }
        catch (x) { alert(x.message); } } })),
    ...table([["Report", (t) => h("strong", { text: t.name })],
              ["Schedule", (t) => scheduleText(t.schedule)],
              ["Assignees ready", (t) => `${t.assignees_ready} / ${t.assignees}`],
              ["On schedule", (t) => h("div", {}, badge(t.enabled ? "on" : "off"), t.since ? h("div", { class: "muted", text: `since ${fmt(t.since)}` }) : null)],
              ["", toggleTask]], (st.tasks || []).filter((t) => visibleTask(t.task_id)), "No live report with a schedule."));
}

// ------------------------------------------------------------------ dashboard refresh (migrations 4600, 5800)
// Status from bah.admin_dashboard_status (null before the migration: the card is not shown). Every report set to
// "Assign to Dashboard = Yes" is refreshed daily from the start time, one after another: the next report starts as
// soon as the previous one has finished (migration 5800, no 15-minute slots), as an Excel-only run (no e-mail) with
// the chosen administrator's SAP user; never two at once; failed reports are retried. Independent of task schedules.
const DASH_RUN_TYPE = { dashboard_refresh: "dashboard refresh", run_now: "Run Now", scheduled: "scheduled run",
  excel_only: "Excel only", view_only_excel: "view-only Excel", local_bah: "local PharmEvo Hub run" };
function dashboardCard(st) {
  if (!st) return null;
  const c = st.config || {};
  const on = c.enabled === true;
  const time = inp(c.start_time || "00:00", { type: "time", step: 900 });
  const admins = st.admins || [];
  const who = sel(c.executor_id || (admins.find((a) => a.id === me.user_id) || admins[0] || {}).id,
                  admins.map((a) => [a.id, `${a.name}${a.sap_user_id ? ` (SAP ${a.sap_user_id})` : " (no SAP user ID)"}`]));
  const saveCfg = async (enabled, e) => {
    if (!/^\d{2}:(00|15|30|45)$/.test(time.value)) { alert("Choose a start time on a quarter hour, e.g. 00:00 or 00:15."); return; }
    e.target.disabled = true;
    try {
      await api("/rpc/admin_set_dashboard_refresh", { method: "POST",
        body: JSON.stringify({ p_enabled: enabled, p_start_time: time.value, p_executor: who.value || null }) });
      render();
    } catch (x) { alert(x.message); e.target.disabled = false; }
  };
  const ready = c.executor_ready || [];
  const reports = st.reports || [];
  const cy = st.cycle || {};
  const retries = c.retry_max_attempts || 3, backoff = c.retry_backoff_minutes || 15;
  const TODAY = { pending: "waiting", running: "running", succeeded: "succeeded", retry_wait: "retry pending",
                  retry_due: "retry pending", failed: "failed" };
  const today = (r) => { const x = r.today; if (!x) return "—";
    const st2 = TODAY[x.state] || x.state;
    const b = h("span", { class: `badge ${x.state === "succeeded" ? "ok" : x.state === "failed" ? "bad" :
                                          x.state === "running" ? "info" : x.state === "pending" ? "" : "warn"}`, text: st2 });
    const notes = [x.attempts ? `attempt ${x.attempts} of ${retries}` : null,
                   x.next_retry_at ? `next try ${fmt(x.next_retry_at)}` : null,
                   x.state === "failed" ? "no more tries today; tried again in the next cycle" : null].filter(Boolean).join(" · ");
    return h("div", {}, b, notes ? h("div", { class: "muted", text: notes }) : null,
             x.reason && x.state !== "succeeded" ? h("div", { class: "muted", text: x.reason }) : null); };
  const cycleText = cy.status === "complete" ? `complete (${cy.succeeded}/${cy.task_count} reports, finished ${fmt(cy.completed_at)})`
    : cy.status === "running" ? `in progress (${cy.succeeded || 0}/${cy.task_count} reports succeeded)`
    : cy.status === "incomplete" ? `closed incomplete (${cy.succeeded || 0}/${cy.task_count} reports succeeded)` : "not started yet";
  const last = (r) => { const x = r.last_refresh; if (!x) return "—";
    const status = x.outcome === "skipped" ? "skipped" : x.status || "queued";
    return h("div", {}, `${x.cycle_date} `, badge(status), x.reason ? h("div", { class: "muted", text: x.reason }) : null); };
  const source = (r) => { const s = r.source; if (!s) return h("span", { class: "muted", text: "no successful Excel file yet" });
    return h("div", {}, fmt(s.generated_at), h("div", { class: "muted",
      text: `${DASH_RUN_TYPE[s.run_type] || s.run_type} by ${s.executed_by || "?"}${s.sap_user ? ` (SAP ${s.sap_user})` : ""}` +
            `${s.row_count != null ? ` · ${s.row_count} rows` : ""}` })); };
  return h("div", { class: "card" }, h("h2", { text: "Dashboard refresh" }),
    h("p", {}, "Automatic dashboard refresh is ", badge(on ? "on" : "off"),
      on ? `. Daily from ${c.start_time} PKT with ${c.executor_name || "?"}'s SAP user, one report after another.`
         : ". While off, no dashboard refresh runs; reports and their schedules are not affected either way."),
    on ? h("p", {}, `Today's cycle (${cy.cycle_date || "—"}): ${cycleText}.`) : null,
    h("p", { class: "hint", text: "Reports set to \"Assign to Dashboard = Yes\" (in each task) are refreshed in the order below, one at a time, " +
      "as Excel-only runs: no e-mail, schedules, recipients and report delivery settings unchanged. The first report starts at the start " +
      "time; as soon as one finishes, the next starts (never two at once). A failed report is retried after the others " +
      `(up to ${retries} attempts a day, ${backoff} min after the 1st failure, ${backoff * 2} min after the 2nd); a refresh no runner picks up ` +
      "within 60 minutes counts as a failed attempt. The cycle is complete when every report has succeeded; it ends at the next start time. " +
      "The dashboard always uses the latest successful Excel file of each report - the night refresh, or a newer Run Now / Excel only " +
      "by anyone during the day. Failed runs never replace it." }),
    on && ready.length ? h("div", { class: "notice", text: `The administrator's SAP user is not ready: ${ready.join("; ")}` }) : null,
    h("div", { class: "grid-3" }, field("Start time (Pakistan time)", time, "Quarter hours only, e.g. 00:00."),
      field("Run with the SAP user of", who, "An administrator whose SAP password is saved for the shared runner."), h("div", {})),
    h("div", { class: "actions" },
      on ? h("button", { class: "secondary", text: "Save start time / administrator", onclick: (e) => saveCfg(true, e) }) : null,
      h("button", { text: on ? "Switch dashboard refresh off" : "Switch dashboard refresh on", onclick: (e) => {
        if (!confirm(on ? "Switch the dashboard refresh OFF? A refresh already queued still finishes; no new ones start."
                        : `Switch the dashboard refresh ON? From ${time.value} PKT (first time from now on), the ${reports.length} report(s) ` +
                          "assigned to the dashboard run one after another with the chosen administrator's SAP user, without e-mail.")) return;
        saveCfg(!on, e); } })),
    h("p", { class: "hint", text: `Refresh last checked: ${st.state && st.state.last_tick_at ? fmt(st.state.last_tick_at) : "never"}.` }),
    ...table([["#", (r) => String(r.position)], ["Report", (r) => h("strong", { text: r.name })],
              ["Today", today], ["Last refresh", last], ["Dashboard source (latest successful Excel)", source]],
             reports, "No report is assigned to the dashboard yet (Tasks > Edit > Assign to Dashboard)."));
}

async function adminSettings() {
  const sched = await optionalRpc("admin_scheduler_status", {}, null);
  const dashSt = await optionalRpc("admin_dashboard_status", {}, null);
  const rows = await api("/settings?select=key,value,updated_at");
  const get = (k) => (rows.find((r) => r.key === k) || {}).value || {};
  const liveOn = get("live_sap").manual_enabled === true;
  const mailOn = get("email_delivery").enabled === true;
  return [h("div", { class: "card" }, h("h2", { text: "Live SAP" }),
    h("p", {}, "Manual live SAP Run Now is ", badge(liveOn ? "authorised" : "not authorised"),
      sched ? ". Scheduled runs are controlled separately under Scheduled reports." : ". Scheduled live SAP runs are impossible by design."),
    h("button", { text: liveOn ? "Withdraw live SAP authorisation" : "Authorise manual live SAP Run Now", onclick: async () => {
      if (!confirm(liveOn ? "Withdraw authorisation for live SAP runs?" : "Authorise MANUAL, ATTENDED live SAP Run Now (each run still needs your confirmation)?")) return;
      try { await upsert("settings", { key: "live_sap", value: { manual_enabled: !liveOn }, updated_by: me.user_id }, "key"); render(); }
      catch (x) { alert(x.message); } } })),
    h("div", { class: "card" }, h("h2", { text: "Cloud e-mail" }),
    h("p", {}, "Cloud e-mail sending is ", badge(mailOn ? "enabled" : "not enabled"),
      `. SMTP: ${get("smtp").host || "—"}:${get("smtp").port || ""} as ${get("smtp").username || "—"} (password held only as a server secret). ` +
      "E-mails are queued for every finished run with e-mail on (including report runs handed over by the local PharmEvo Hub); while sending is enabled the GitHub mail relay is started as soon as one is due (hourly as a fallback)."),
    h("div", { class: "actions" },
      h("button", { class: "secondary", text: "Check e-mail set-up (sends nothing)", onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await mailCall("test"); alert(`${r.ok ? "OK" : "Failed"}: ${r.message}`); }
        catch (x) { alert(x.message); } finally { e.target.disabled = false; } } }),
      h("button", { text: mailOn ? "Disable cloud e-mail sending" : "Enable cloud e-mail sending", onclick: async () => {
        if (!confirm(mailOn ? "Stop cloud e-mail sending? Queued e-mails wait until it is enabled again."
                            : "Enable cloud e-mail sending? Queued report e-mails will be sent to their real recipients within a minute.")) return;
        try { await upsert("settings", { key: "email_delivery", value: { enabled: !mailOn }, updated_by: me.user_id }, "key"); render(); }
        catch (x) { alert(x.message); } } }),
      mailOn ? h("button", { class: "secondary", text: "Send queued e-mails now", onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await mailCall("send-now"); alert(r.reason ? r.reason : `Processed ${r.processed} e-mail(s).`); render(); }
        catch (x) { alert(x.message); } finally { e.target.disabled = false; } } }) : null,
      // fixed test text to the signed-in administrator's own registered address only (enforced by the database)
      mailOn ? h("button", { class: "secondary", text: "Send test e-mail to me", onclick: async (e) => {
        if (!confirm(`Send a short test e-mail (no report data) to your own address, ${me.email || "your registered address"}?`)) return;
        e.target.disabled = true;
        try {
          const r = await api("/rpc/admin_queue_test_email", { method: "POST", body: "{}" });
          alert(`Test e-mail queued for ${r.to}. It is sent within a few minutes; see E-mail Notifications for the result.`);
        } catch (x) { alert(x.message); } finally { e.target.disabled = false; } } }) : null)), schedulerCard(sched), dashboardCard(dashSt)].filter(Boolean);
}

async function mailCall(action) {
  const r = await fetch(`${FN}/mail-sender/${action}`, { method: "POST", body: "{}",
    headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `Request failed (${r.status})`);
  return j;
}

// ------------------------------------------------------------------ report templates
// Obsolete test templates hidden from the Static Reports grid ONLY (by template id). The records are untouched.
const HIDDEN_ADMIN_TEMPLATE_IDS = new Set([
  "d215e69a-6a57-48ec-a02c-ae7ca1f087ac",   // MB51 test
]);

async function adminTemplates() {
  const rows = (await api("/report_templates?select=id,name,description,version,status,config&order=name"))
    .filter((t) => !HIDDEN_ADMIN_TEMPLATE_IDS.has(t.id));
  rows.sort((a, b) => tplName(a).localeCompare(tplName(b)));
  return { actions: [h("button", { class: "primary", text: "New static report", onclick: () => editTemplate(null) })],
    content: table([["Description", (t) => h("strong", { text: tplName(t) })],
              ["Source", () => "SAP Fiori"], ["T-Code", (t) => t.config.tcode || "—"], ["Variant", (t) => t.config.variant || "—"],
              ["Date rule", (t) => noDates(t.config) ? RULE_LABELS.none : RULE_LABELS[t.config.date_rule] || t.config.date_rule || "—"],
              ["Reporting period (today)", (t) => noDates(t.config) ? "Not applicable" : periodText(t.config.date_rule, t.config.custom_from, t.config.custom_to)],
              ["Version", (t) => String(t.version)], ["Status", (t) => badge(t.status)],
              ["", (t) => h("div", { class: "actions" }, h("button", { class: "small", text: "Edit", onclick: () => editTemplate(t) }))]],
             rows, "No static reports yet - create the first one.") };
}

function editTemplate(t) {
  const c = (t && t.config) || { date_rule: "previous_month", output: {} };
  const f = { desc: inp(tplName(t), { maxlength: "120", required: true }),
    tcode: inp(c.tcode, { required: true, maxlength: "40" }), variant: inp(c.variant),
    dates: inp((c.date_fields || []).join(", ")), rule: sel(noDates(c) ? "none" : c.date_rule, DATE_RULES.map((r) => [r, RULE_LABELS[r] || r])),
    from: inp(c.custom_from, { type: "date" }), to: inp(c.custom_to, { type: "date" }),
    pattern: inp((c.output || {}).filename_pattern || "{ReportName}_{Period}"),
    status: sel(t ? t.status : "active", [["active", "Active"], ["inactive", "Inactive"]]) };
  // read-only reporting period, recalculated whenever the date rule or the custom dates change
  const period = h("input", { readonly: true, tabindex: "-1" });
  const fromField = field("Custom from", f.from), toField = field("Custom to", f.to);
  const datesField = field("Date fields (comma-separated)", f.dates);
  const periodField = field("Reporting period", period, "Resolved for today (Asia/Karachi); exactly the dates entered in SAP.");
  const patternField = field("Workbook name pattern", f.pattern, "");
  const patternHint = patternField.querySelector(".hint") || patternField.appendChild(h("span", { class: "hint" }));
  let patternAuto = false;                          // the pattern was switched to its period-free form by "Not applicable"
  const refresh = () => {
    const none = f.rule.value === "none", custom = f.rule.value === "custom";
    fromField.style.display = toField.style.display = custom ? "" : "none";
    // "Not applicable": the report takes no dates, so the date inputs and the reporting period are not shown at all
    datesField.style.display = periodField.style.display = none ? "none" : "";
    period.value = periodText(f.rule.value, f.from.value, f.to.value);
    if (none && f.pattern.value === "{ReportName}_{Period}") { f.pattern.value = "{ReportName}"; patternAuto = true; }
    else if (!none && patternAuto && f.pattern.value === "{ReportName}") { f.pattern.value = "{ReportName}_{Period}"; patternAuto = false; }
    patternHint.textContent = none ? "{ReportName} = Description." : "{ReportName} = Description, {Period} = reporting period.";
  };
  for (const el of [f.rule, f.from, f.to]) { el.addEventListener("change", refresh); el.addEventListener("input", refresh); }
  const err = h("div", { class: "err" });
  mainArea().replaceChildren(h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    try {
      const desc = f.desc.value.trim();
      if (!desc) throw new Error("Description is required.");
      if (f.rule.value === "custom" && (!f.from.value || !f.to.value)) throw new Error("Custom date rule needs From and To dates.");
      if (f.rule.value === "custom" && f.from.value > f.to.value) throw new Error("Custom From must not be after To.");
      const config = { ...c, tcode: f.tcode.value.trim().toUpperCase(), report_name: desc,
        variant: f.variant.value.trim() || null,
        date_fields: f.rule.value === "none" ? [] : f.dates.value.split(",").map((x) => x.trim()).filter(Boolean),
        date_rule: f.rule.value, custom_from: f.rule.value === "custom" ? f.from.value : null,
        custom_to: f.rule.value === "custom" ? f.to.value : null, output: { ...(c.output || {}), filename_pattern: f.pattern.value.trim() } };
      // "Not applicable" is stored as NO date keys at all (nothing artificial; every runner reads that as "no dates").
      if (f.rule.value === "none") { delete config.date_rule; delete config.custom_from; delete config.custom_to; }
      // Description is the single report identifier (also stored as the template's internal name).
      const row = { name: desc, description: desc, connector: "sap_fiori", config, status: f.status.value };
      if (t) await api(`/report_templates?id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify({ ...row, version: t.version + 1 }) });
      else await api("/report_templates", { method: "POST", body: JSON.stringify({ ...row, created_by: me.user_id }) });
      tab = "admin_templates"; render();
    } catch (x) { err.textContent = /duplicate|unique/i.test(x.message) ? "Another static report already uses this description." : x.message; }
  } }, pageHead(t ? `Edit static report - version ${t.version}` : "New static report",
      "One SAP T-Code with its variant and date conditions. Editing creates a new version; existing tasks keep their copy.",
      h("button", { class: "primary", text: t ? "Save new version" : "Create static report" }),
      h("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => render() })),
    h("div", { class: "card" }, h("div", { class: "grid" }, field("Description", f.desc, "The report's name everywhere: task lists, history, e-mail subjects and workbook names."),
      field("T-Code", f.tcode), field("Variant", f.variant, "Layout and selections come from the SAP variant."),
      datesField, field("Date rule", f.rule), periodField,
      fromField, toField, patternField, field("Status", f.status)),
    h("p", { class: "hint", text: "Editing a static report does not change existing tasks: each task keeps the configuration it was saved with." })), err));
  refresh();
}

// ------------------------------------------------------------------ Runner & Releases (admin only; a Runner Management tab)
// The central (shared) BAH runner and the runner releases on one page. Employee machines are not monitored here.
// Packages are published by the release process (one-time uploader + checksum check), not from the browser, so
// there is no upload, download or retire button; release records and their status steps are unchanged.
// ------------------------------------------------------------------ Activate New Runner (one button)
// The database decides everything (bah.admin_request_activation): Stable release with a confirmed checksum,
// newer than the running version, central runner online and idle, runner 1.1.5+, one activation at a time. The
// runner carries it out and reports every step; success = the runner checked in with the new version.
const ACT_OPEN = ["requested", "in_progress"];
const ACT_STEP = { requested: "Requested - waiting for the runner's next check-in", acknowledged: "Runner acknowledged; updater starting",
  downloading: "Downloading the package", package_verified: "Package size, SHA-256 and manifest verified",
  preparing: "Preparing the new version", stopping_runner: "Stopping the current runner", switched: "New version installed",
  starting: "Starting the new runner", verifying: "Waiting for the new runner to check in", verified: "Verified: the new version checked in",
  rolling_back: "Rolling back to the previous version", rolled_back: "Rolled back - previous version running",
  failed: "Failed - previous version running", timed_out: "No progress for 30 minutes", cancelled: "Cancelled" };
const actBadge = (st) => h("span", { class: `badge ${{ succeeded: "ok", failed: "bad", rolled_back: "bad", cancelled: "", requested: "info", in_progress: "warn" }[st] || ""}`,
                                     text: st.replace("_", " ") });
function activationProgress(a) {
  const steps = Array.isArray(a.steps) ? a.steps : [];
  return h("div", {},
    h("p", {}, actBadge(a.status), " ", h("strong", { text: `${a.from_version || "?"} → ${a.target_version}` }),
      " ", h("span", { class: "muted", text: `requested ${fmt(a.requested_at)}${a.finished_at ? ` · finished ${fmt(a.finished_at)}` : ""}` })),
    a.detail ? h("p", { class: ACT_OPEN.includes(a.status) ? "hint" : (a.status === "succeeded" ? "hint" : "err"), text: a.detail }) : null,
    h("ol", { class: "steps" }, ...steps.map((x) => h("li", {}, h("span", { class: "muted", text: `${fmt(x.at)} ` }),
      ACT_STEP[x.step] || x.step, x.detail ? h("span", { class: "muted", text: ` - ${x.detail}` }) : null))));
}
function activationCard(central, rels, stable, acts, minRunner) {
  const card = h("div", { class: "card" }, h("h2", { text: "Activate New Runner" }));
  if (acts === null) {
    card.append(h("p", { class: "hint", text: "One-button activation becomes available after its database update." }));
    return card;
  }
  const c = central.length === 1 ? central[0] : null;
  const ver = (v) => String(v || "").replace(/^cloud-/, "");
  const min = minRunner || "1.1.5";
  const newer = rels.filter((r) => r.status === "stable" && r.checksum_verified_at && (!c || vcmp(r.version, ver(c.version)) > 0))
                    .sort((a, b) => vcmp(b.version, a.version));
  const open = acts.find((a) => ACT_OPEN.includes(a.status)) || null;
  const pick = h("select", {}, ...newer.map((r) => h("option", { value: r.id, text: `${r.version}${r === newer[0] ? " (latest Stable)" : ""}` })));
  const why = !c ? (central.length ? "more than one central runner is registered" : "no central runner is registered")
    : open ? "an activation is in progress"
    : !isOnline(c.last_seen_at) ? "the central runner is offline"
    : c.busy ? "the central runner is running a report - try again when it is idle"
    : vcmp(ver(c.version), min) < 0 ? `runner ${ver(c.version)} cannot receive an activation: install ${min} once with Update BAH Runner on the VM`
    : !newer.length ? `no Stable release newer than ${ver(c.version)}`
    : "";
  const btn = h("button", { class: "primary", text: "Activate New Runner", disabled: !!why, onclick: async () => {
    const rel = newer.find((r) => r.id === pick.value);
    if (!rel || !confirm(`Activate BAH Runner ${rel.version} on ${c.name} (now ${ver(c.version)})?\n\n` +
        "The runner checks the package (size, SHA-256, manifest), stops the current runner after any report in progress, " +
        "installs and starts the new version and waits for it to check in.\n\nIf any step fails, the previous version " +
        `${ver(c.version)} is restored and started again. Nobody needs to sign in to the VM.`)) return;
    btn.disabled = true;
    try { await rpc("admin_request_activation", { p_release: rel.id }); render(); }
    catch (x) { alert(x.message); btn.disabled = false; }
  } });
  card.append(h("p", { class: "hint", text: `Central runner ${c ? `${c.name} - running ${ver(c.version) || "?"}` : "-"}. ` +
      "Activation is carried out by the runner itself; success is confirmed only when it checks in with the new version." }),
    h("div", { class: "actions" }, newer.length ? h("label", { class: "field" }, "Version ", pick) : null, btn),
    why ? h("p", { class: "muted", text: `Not available: ${why}.` }) : null);
  const live = h("div", {});
  const show = (a) => live.replaceChildren(h("h3", { text: ACT_OPEN.includes(a.status) ? "Activation in progress" : "Last activation" }),
    activationProgress(a),
    a.status === "requested" ? h("button", { class: "secondary small", text: "Cancel", onclick: async () => {
      if (!confirm("Cancel this activation? The runner has not started it yet.")) return;
      try { await rpc("admin_cancel_activation", { p_activation: a.id }); render(); } catch (x) { alert(x.message); } } }) : null);
  const latest = open || acts[0] || null;
  if (latest) show(latest);
  card.append(live);
  if (open) {                                   // follow it live until it finishes (stops when the page is left)
    const poll = async () => {
      if (!live.isConnected) return;
      try {
        const a = (await api(`/runner_activations?select=*&id=eq.${open.id}`))[0];
        if (!a) return;
        if (!ACT_OPEN.includes(a.status)) { render(); return; }
        show(a);
      } catch (x) { /* keep the last view; try again */ }
      setTimeout(poll, 3000);
    };
    setTimeout(poll, 3000);
  }
  if (acts.length > 1) {
    card.append(h("h3", { text: "Recent activations" }),
      ...table([["Requested", (a) => fmt(a.requested_at)], ["Versions", (a) => `${a.from_version || "?"} → ${a.target_version}`],
                ["Result", (a) => actBadge(a.status)], ["Detail", (a) => h("div", { class: "muted", text: a.detail || "—" })]],
               acts.slice(0, 5), "None"));
  }
  return card;
}

async function adminReleases() {
  const since = new Date(Date.now() - 86400000).toISOString();
  const [rels, central, execs, acts, minRunner] = await Promise.all([
    api("/runner_releases?select=*&order=created_at.desc"),
    api("/runners?select=id,name,mode,status,version,busy,live_permitted,last_seen_at&status=eq.active&mode=eq.shared&order=name"),
    api(`/executions?select=runner_id,status,finished_at,error_class&finished_at=gte.${since}&order=finished_at.desc&limit=500`),
    api("/runner_activations?select=*&order=requested_at.desc&limit=5").catch(() => null),     // null: not available yet
    optionalRpc("activation_min_runner", {}, null)]);
  const stable = rels.filter((r) => r.status === "stable").sort((a, b) => vcmp(b.version, a.version))[0] || null;
  const ver = (v) => String(v || "—").replace(/^cloud-/, "");
  const setStatus = async (r, status) => {
    let sha = null;
    if (status === "draft") {
      if (!confirm(`Move ${r.version} back to draft?`)) return;
    } else {
      sha = (prompt(`Mark ${r.version} as ${status.toUpperCase()}.\n\nPaste the SHA-256 printed by the build script for BAH-Runner-${r.version}.zip:`) || "").trim().toLowerCase();
      if (!sha) return;
    }
    try { await api("/rpc/admin_set_release_status", { method: "POST", body: JSON.stringify({ p_release: r.id, p_status: status, p_expected_sha256: sha }) }); render(); }
    catch (x) { alert(x.message); }
  };
  const actions = (r) => h("div", { class: "actions" },
    r.status === "draft" ? h("button", { class: "small", text: "Mark Testing", onclick: () => setStatus(r, "testing") }) : null,
    r.status === "testing" ? h("button", { class: "small", text: "Mark Stable", onclick: () => setStatus(r, "stable") }) : null,
    r.status === "testing" ? h("button", { class: "small", text: "Back to Draft", onclick: () => setStatus(r, "draft") }) : null);
  const relBadge = (s) => h("span", { class: `badge ${{ stable: "ok", testing: "info", draft: "warn", retired: "" }[s] || ""}`, text: s });
  const runningOn = (r) => central.filter((c) => ver(c.version) === r.version);
  const runnerCard = (c) => {
    const online = isOnline(c.last_seen_at), mine = execs.filter((e) => e.runner_id === c.id);
    const [deploy, cls] = runnerState(c.version, stable);
    return h("div", { class: "card" }, h("h2", { text: `Central runner: ${c.name}` }),
      h("div", { class: "kpis" },
        kpiBox("Status", online ? (c.busy ? "online · busy" : "online") : "offline", online ? "ok" : "bad"),
        kpiBox("Active version", ver(c.version)),
        kpiBox("Release version", stable ? stable.version : "—"),
        kpiBox("Jobs (24 h)", `${mine.filter((e) => e.status === "succeeded").length} ok · ${mine.filter((e) => e.status === "failed").length} failed`,
               mine.some((e) => e.status === "failed") ? "warn" : "")),
      h("dl", { class: "dl" },
        h("dt", { text: "Deployment status" }), h("dd", {}, h("span", { class: `badge ${cls}`, text: deploy })),
        h("dt", { text: "Last check-in" }), h("dd", { text: c.last_seen_at ? `${fmt(c.last_seen_at)} (${ago(c.last_seen_at)})` : "never" }),
        h("dt", { text: "Live SAP" }), h("dd", { text: c.live_permitted ? "allowed" : "not allowed" }),
        h("dt", { text: "Last job" }), h("dd", { text: mine.length ? `${fmt(mine[0].finished_at)} - ${mine[0].status}${mine[0].error_class ? " (" + mine[0].error_class + ")" : ""}` : "none in the last 24 hours" })));
  };
  return [
    ...(central.length ? central.map(runnerCard)
      : [h("div", { class: "notice warn", text: "No central (shared) PharmEvo Hub runner is registered. See the VM tab." })]),
    activationCard(central, rels, stable, acts, minRunner),
    h("div", { class: "notice", text: stable ? `Latest Stable release: ${stable.version}.` : "No Stable release yet." }),
    h("div", { class: "card" }, h("h2", { text: "Releases" }),
      ...table([["Version", (r) => h("div", {}, h("strong", { text: r.version }),
                   runningOn(r).length ? h("div", {}, h("span", { class: "badge ok", text: "active on the central runner" })) : null)],
                ["Status", (r) => relBadge(r.status)],
                ["Release date", (r) => r.release_date], ["Size", (r) => `${Math.max(1, Math.round(r.size_bytes / 1024))} KB`],
                ["SHA-256", (r) => h("span", { class: "mono", title: r.sha256, text: r.sha256.slice(0, 16) + "…" })],
                ["Checksum confirmed", (r) => r.checksum_verified_at ? fmt(r.checksum_verified_at) : "—"],
                ["Min. supported", (r) => r.min_supported_version || "—"],
                ["Notes", (r) => h("div", { class: "muted prewrap notes-cell", text: r.notes || "—" })],
                ["", actions]], rels, "No releases yet."))];
}

const ADMIN_TABS = ["Overview", ["admin_dashboard", "Dashboard", "Finance & Operations - figures from the latest successful Excel of each report."],
  // Master data and Business operations are inserted here by buildNav (app.js), each item only for users with access.
  "Administration", ["admin_access", "User & Access Management", "Users, roles, module access (Sales Management, Export Performance, Expense Review) and report assignments across PharmEvo Hub."],
  "Automation", ["admin_templates", "Static Reports", "Single SAP report definitions: T-Code, variant and date conditions. Editing creates a new version; existing tasks keep their copy."],
  ["admin_dynamic", "Dynamic Reports", "Multi-source report definitions such as LC Margin Held. Editing creates a new version; tasks choose when to use it."],
  ["admin_tasks", "Tasks", "Schedules, assignees and e-mail for static reports, dynamic reports and monthly reporting workings."],
  // Employees (admin_people) and Sales Access (sm_access) are tabs of User & Access Management now; Invitations,
  // SAP Credentials (status) and System Jobs are no longer in the menu (their views stay defined).
  "Execution", ["admin_runner_mgmt", "Runner Management", "The shared PharmEvo Hub runner: status, activation and releases, the VM that hosts it, and the runner package."],
  "Monitoring", ["admin_runs", "Execution History", "Every run, including report runs handed over by the local PharmEvo Hub."],
  ["reports", "Reports", "Validated workbooks stored in the cloud."], ["notifications", "E-mail Notifications", "Report e-mails sent by the cloud PharmEvo Hub."],
  ["admin_audit", "Audit Logs", "Who did what and when - read-only."],
  "System", ["admin_settings", "Settings", "Live SAP authorisation and cloud e-mail sending."],
  "My account", ["sap_credentials", "My Credentials", "Save and test the SAP, PharmEvo portal and e-mail passwords PharmEvo Hub uses for your reports and e-mails."],
  ["profile", "My Profile", "Your account details and PharmEvo Hub password."]];
// Business operations entry for administrators (placed by buildNav in app.js)
const ADMIN_OPS_NAV = [["admin_month_end", "Monthly Reporting Workings", "Month-end closing packs: several SAP reports for the previous month, each e-mailed as its own Excel file."]];
const ADMIN_VIEWS = { admin_dashboard: adminDashboard, admin_tasks: adminTasks, admin_templates: adminTemplates, admin_people: adminPeople,
                      admin_settings: adminSettings, admin_runs: adminRuns, admin_releases: adminReleases };
