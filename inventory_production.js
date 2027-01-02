// BAH portal - Monthly Inventory & Production Overview, phase 1 (migration 20270102017500).
// Administrators and the assignees of its task work here; View-Only users read. FOH comes from the ZKSB1 data the Expense Review
// Cockpit already reads (taken over per month by hand), production and labour from Excel uploads, CP / PS unit sales by entry.
// Every figure and ratio is calculated by bah.ip_report; this file only shows it. Everything goes through the bah.ip_* functions.
// All text is set with textContent (h()), never parsed as markup. Uses the helpers of expense_review.js (erXlsx, erModal, ..).

let ipTab = "overview", ipMonth = null;
const ipRpc = (fn, args = {}) => api(`/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
const IP_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ipMon = (m) => `${IP_MON[Number(m.slice(5, 7)) - 1]}-${m.slice(2, 4)}`;
const ipNum = (v, d = 0) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-(?=[0.]*$)/, ""));
const ipPct = (v) => (v === null || v === undefined ? "—" : `${(Number(v) * 100).toFixed(1)}%`);
const ipAt = (o, path) => path.split(".").reduce((a, k) => (a === null || a === undefined ? a : a[k]), o);
const ipBlockName = (b, combined) => (b === "Main" ? (combined ? "Ceph + Main" : "Main") : b === "Nutra" ? "Nutraceutical" : b);
const IP_TREATMENT = { foh: "FOH", excluded: "Excluded", unallocated: "Unallocated", internal: "Internal allocation", unmapped: "Not mapped" };

// A table of figures: first column text, the others right-aligned. rows: [cells], or { cls, cells }; a cell is text or a node.
function ipTable(heads, rows, empty = "No data.") {
  if (!rows.length) return h("div", { class: "tablewrap" }, h("div", { class: "empty", text: empty }));
  return h("div", { class: "tablewrap" }, h("table", { class: "ip-table" },
    h("thead", {}, h("tr", {}, heads.map((t, i) => h("th", { class: i ? "num" : "", text: t })))),
    h("tbody", {}, rows.map((r) => h("tr", { class: r.cls || "" }, (r.cells || r).map((c, i) => h("td", { class: i ? "num" : "" }, c ?? "—")))))));
}
// favourable = above zero, for every variance on this page (budget - cost, or actual - planned output)
const ipVar = (v, d = 0) => (v === null || v === undefined ? "—" : h("span", { class: ipNum(v, d).startsWith("-") ? "ip-bad" : "ip-good", text: ipNum(v, d) }));
const ipCard = (title, ...body) => h("section", { class: "card" }, h("h2", { text: title }), ...body);

async function inventoryProduction() {
  const ctx = await ipRpc("ip_context");
  if (!ctx || !ctx.access) return [h("div", { class: "notice warn", text: "Monthly Inventory & Production is not assigned to you. An administrator can assign it under Access & assignments." })];
  const full = ctx.access === "full", today = ctx.today.slice(0, 8) + "01";
  const all = [];
  for (let d = new Date(Date.UTC(2026, 6, 1)); d.toISOString().slice(0, 10) <= today; d.setUTCMonth(d.getUTCMonth() + 1)) all.unshift(d.toISOString().slice(0, 10));
  if (!all.includes(ipMonth)) ipMonth = all.includes(ctx.latest_month) ? ctx.latest_month : all[0];
  const month = h("select", { "aria-label": "Reporting month" }, all.map((m) => h("option", { value: m, text: ipMon(m) })));
  month.value = ipMonth;
  const panel = h("div", { class: "tab-panel", role: "tabpanel" });
  const bar = h("div", { class: "tabbar", role: "tablist", "aria-label": "Monthly Inventory & Production" });
  const tabs = [["overview", "Overview", ipOverview], ["foh", "FOH", ipFoh], ["production", "Production & labour", ipProduction],
                ["service", "Service departments", ipService], ["data", "Data", ipData]];
  let shown = 0;
  async function show(key = ipTab) {
    const mine = ++shown;
    ipTab = key;
    for (const b of bar.children) { const on = b.dataset.key === key; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    panel.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    let nodes;
    try {
      const rep = key === "data" ? null : await ipRpc("ip_report", { p_month: ipMonth });
      nodes = await tabs.find((t) => t[0] === key)[2]({ ctx, full, rep, months: all, reload: () => show() });
      if (rep) nodes = [ipNotices(rep, full, () => show("data")), ...nodes];
    } catch (x) { nodes = [h("div", { class: "notice warn", text: x.message })]; }
    if (mine === shown) panel.replaceChildren(...nodes.filter(Boolean));
  }
  month.addEventListener("change", () => { ipMonth = month.value; show(); });
  for (const [key, label] of tabs) bar.append(h("button", { type: "button", class: "secondary tab", role: "tab", "data-key": key, onclick: () => show(key) }, label));
  await show();
  return { actions: [h("label", { class: "ip-month" }, h("span", { text: "Reporting month" }), month)],
           content: [bar, panel, (ctx.task_id && await reportNoteCard(ctx.task_id)) || ""] };
}

// what is missing or needs a decision, before any figure is read
function ipNotices(rep, full, toData) {
  const now = rep.months[rep.months.length - 1], out = [];
  const names = { foh: "FOH", production: "Production", labour: "Labour", sales: "CP / PS unit sales" };
  for (const [k, label] of Object.entries(names)) if (rep.ytd.missing[k].length) out.push(`${label} missing for ${rep.ytd.missing[k].map(ipMon).join(", ")}. Totals do not include these months.`);
  if (rep.partial_to) out.push(`The SAP figures of ${ipMon(rep.month)} only cover postings up to ${erDate(rep.partial_to)}.`);
  if (Number(now.foh.sap_unmapped)) out.push(`Cost elements that are not mapped: PKR ${ipNum(now.foh.sap_unmapped)}, not part of FOH. Map them on the FOH tab.`);
  if (rep.sales_same_as_last_year.length) out.push(`CP / PS unit sales of ${rep.sales_same_as_last_year.map(ipMon).join(", ")} are the same as last year. Please check them.`);
  if (!out.length) return null;
  return h("div", { class: "notice warn ip-notices" }, h("ul", {}, out.map((t) => h("li", { text: t }))),
    full ? h("button", { type: "button", class: "small secondary", text: "Open Data", onclick: toData }) : null);
}

// ------------------------------------------------------------------ Overview
function ipOverview({ rep }) {
  const now = rep.months[rep.months.length - 1], y = rep.ytd, l = rep.last_ytd;
  const line = (label, k, d, budget = true) => {
    const f = (o, key) => ipNum(ipAt(o, `${k}.${key}`), d);
    return [label, f(now, "actual"), budget ? f(now, "budget") : "", budget ? ipVar(ipAt(now, `${k}.variance`), d) : "",
            f(y, "actual"), budget ? f(y, "budget") : "", budget ? ipVar(ipAt(y, `${k}.variance`), d) : "", l ? f(l, "actual") : "—"];
  };
  const plain = (label, k, show) => [label, show(ipAt(now, k)), "", "", show(ipAt(y, k)), "", "", l ? show(ipAt(l, k)) : "—"];
  const head = (t) => ({ cls: "ip-group", cells: [t, "", "", "", "", "", "", ""] });
  const heads = ["", ipMon(rep.month), "Budget", "Variance", "Year to date", "Budget", "Variance", "Last year to date"];
  const trend = [["FOH", "foh.actual", 0], ["Packs produced", "packs.actual", 0], ["FOH per pack", "per_pack.actual", 1], ["Packs per hour, Ceph + Main", "blocks.Main.packs_per_hour", 2],
                 ["Packs per hour, Nutraceutical", "blocks.Nutra.packs_per_hour", 2], ["Wages", "labour.wages", 0], ["Overtime", "labour.overtime", 0], ["CP / PS units sold", "sales.total", 0]];
  return [
    h("div", { class: "kpis ip-kpis" }, erKpi("FOH", ipNum(now.foh.actual), `Budget ${ipNum(now.foh.budget)}`), erKpi("Packs produced", ipNum(now.packs.actual), `Budget ${ipNum(now.packs.budget)}`),
      erKpi("FOH per pack", ipNum(now.per_pack.actual, 1), `Budget ${ipNum(now.per_pack.budget, 1)}`), erKpi("Packs per hour, Ceph + Main", ipNum(now.per_hour.actual, 2), `Target ${ipNum(now.per_hour.budget)}`)),
    ipCard(`${ipMon(rep.month)} and year to date, PKR`, ipTable(heads, [
      head("Factory overhead"), line("FOH", "foh", 0), plain("Variance %", "foh.variance_pct", ipPct), line("FOH per pack", "per_pack", 1),
      head("Production"), line("Packs produced", "packs", 0), line("Packs per hour, Ceph + Main", "per_hour", 2),
      head("Labour in production"), plain("Wages", "labour.wages", ipNum), plain("Overtime", "labour.overtime", ipNum), plain("Overtime / wages", "labour.overtime_pct", ipPct),
      head("Unit sales"), plain("CP", "sales.cp", ipNum), plain("PS", "sales.ps", ipNum), plain("Total", "sales.total", ipNum), plain("Sales / production", "sales.per_production", ipPct)]),
      h("p", { class: "hint", text: "Variance: red is unfavourable. Packs per hour of last year covers Main only; Ceph and Main are combined from Jul-26." })),
    ipCard("Months of this fiscal year", ipTable(["", ...rep.months.map((m) => ipMon(m.from))], trend.map(([t, k, d]) => [t, ...rep.months.map((m) => ipNum(ipAt(m, k), d))])))];
}

// ------------------------------------------------------------------ FOH
async function ipFoh({ ctx, full, rep, reload }) {
  const now = rep.months[rep.months.length - 1], f = now.foh;
  const [foh, outside, adj] = await Promise.all([ipRpc("ip_lines", { p_month: rep.month, p_view: "foh" }), ipRpc("ip_lines", { p_month: rep.month, p_view: "outside" }), ipRpc("ip_adjustments_list")]);
  const sum = (k) => rep.heads.reduce((s, x) => s + Number(x[k] || 0), 0);
  const group = (x) => ({ cells: [h("button", { type: "button", class: "link ip-left", text: x.head, onclick: () => ipHeadLines(x.head, rep.month, foh) }), x.nature, ipNum(x.actual), ipNum(x.budget), ipVar(Number(x.budget || 0) - Number(x.actual || 0)),
                                  ipNum(x.ytd), ipNum(x.ytd_budget), ipVar(Number(x.ytd_budget || 0) - Number(x.ytd || 0)), ipNum(x.last_ytd)] });
  const mine = adj.filter((a) => a.month === rep.month);
  const code = (c, n) => `${c} ${n || ""}`.trim();
  return [
    ipCard(`From SAP to FOH, ${ipMon(rep.month)}`, ipTable(["", "PKR"], [
      ["ZKSB1, Functional Area ZCOS", ipNum(f.sap_total, 2)], ["Excluded cost elements", ipNum(-f.sap_excluded, 2)], ["Unallocated, for review", ipNum(-f.sap_unallocated, 2)],
      ...(Number(f.sap_unmapped) ? [["Not mapped", ipNum(-f.sap_unmapped, 2)]] : []), ["Adjustments", ipNum(f.adjustments, 2)], { cls: "ip-total", cells: ["FOH", ipNum(f.actual, 2)] }])),
    ipCard("FOH by expense head, PKR", ipTable(["Expense head", "Nature", ipMon(rep.month), "Budget", "Variance", "Year to date", "Budget", "Variance", "Last year to date"],
      [...rep.heads.map(group), { cls: "ip-total", cells: ["Total", "", ipNum(sum("actual")), ipNum(sum("budget")), ipVar(sum("budget") - sum("actual")), ipNum(sum("ytd")), ipNum(sum("ytd_budget")), ipVar(sum("ytd_budget") - sum("ytd")), ipNum(sum("last_ytd"))] }]),
      h("p", { class: "hint", text: "Choose an expense head to see its cost elements and cost centers." })),
    ipCard(`Adjustments, ${ipMon(rep.month)}`, full ? h("div", { class: "actions tab-actions" }, h("button", { type: "button", class: "primary", text: "Add adjustment", onclick: () => ipAddAdjustment(rep.month, [...foh, ...outside], reload) })) : null,
      ...table([["Cost element", (a) => code(a.cost_element, a.cost_element_name)], ["Cost center", (a) => code(a.cost_center, a.cost_center_name)], ["Amount", (a) => h("span", { class: a.cancelled_at ? "ip-off" : "", text: ipNum(a.amount, 2) })],
        ["Reason", (a) => h("div", {}, a.reason, a.cancelled_at ? h("div", { class: "muted", text: `Cancelled by ${a.cancelled_by}, ${erDate(a.cancelled_at)}: ${a.cancel_reason}` }) : null,
          !a.cancelled_at && Number(a.sap_now) !== Number(a.sap_at_entry) ? h("div", { class: "ip-bad", text: `SAP changed from ${ipNum(a.sap_at_entry, 2)} to ${ipNum(a.sap_now, 2)}. Check that it is not counted twice.` }) : null)],
        ["Entered", (a) => `${a.created_by || "Nov-26 workbook"}, ${erDate(a.created_at)}`],
        ["Status", (a) => h("span", { class: `badge ${a.cancelled_at ? "" : a.reason_confirmed ? "ok" : "warn"}`, text: a.cancelled_at ? "Cancelled" : a.reason_confirmed ? "Active" : "Confirm reason" })],
        ["", (a) => (full && !a.cancelled_at ? h("div", { class: "actions" }, h("button", { type: "button", class: "small secondary", text: "Reason", onclick: () => ipChangeAdjustment(a, "reason", reload) }),
          h("button", { type: "button", class: "small secondary", text: "Cancel", onclick: () => ipChangeAdjustment(a, "cancel", reload) })) : "")]], mine, "No adjustments in this month.")),
    ipCard(`Unallocated and excluded expenses, ${ipMon(rep.month)}`, h("p", { class: "hint", text: "Not part of FOH. Internal allocations are SAP cost elements starting with 8." }),
      ...table([["Cost element", (x) => code(x.cost_element, x.cost_element_name)], ["Cost center", (x) => code(x.cost_center, x.cost_center_name)], ["SAP", (x) => ipNum(x.sap, 2)], ["Adjustment", (x) => ipNum(x.adjustment, 2)], ["Total", (x) => ipNum(x.total, 2)],
        ["Treatment", (x) => h("span", { class: `badge ${x.treatment === "unmapped" ? "bad" : x.treatment === "unallocated" ? "warn" : ""}`, text: IP_TREATMENT[x.treatment] })],
        ["", (x) => (full && x.treatment !== "internal" ? h("button", { type: "button", class: "small secondary", text: "Change", onclick: () => ipMapElement(x, ctx.heads, reload) }) : "")]], outside, "Nothing outside FOH in this month."))];
}
function ipHeadLines(head, month, lines) {
  const rows = lines.filter((x) => x.head === head), t = (k) => rows.reduce((s, x) => s + Number(x[k]), 0);
  erModal(`${head}, ${ipMon(month)}`, ipTable(["Cost element", "Cost center", "SAP", "Adjustment", "Total"],
    [...rows.map((x) => [`${x.cost_element} ${x.cost_element_name || ""}`, `${x.cost_center} ${x.cost_center_name || ""}`, ipNum(x.sap, 2), ipNum(x.adjustment, 2), ipNum(x.total, 2)]),
     ...(rows.length ? [{ cls: "ip-total", cells: ["Total", "", ipNum(t("sap"), 2), ipNum(t("adjustment"), 2), ipNum(t("total"), 2)] }] : [])]));
}
// a small form in a dialog: save() returns after the change is stored; an error stays visible in the dialog
function ipForm(title, button, save, done, ...fields) {
  const err = h("div", { class: "error", role: "alert" }), go = h("button", { type: "submit", class: "primary", text: button });
  const close = erModal(title, h("form", { onsubmit: async (e) => {
    e.preventDefault(); if (go.disabled) return;
    go.disabled = true; err.textContent = "";
    try { await save(); close(); done(); } catch (x) { err.textContent = x.message; go.disabled = false; }
  } }, ...fields, err, h("div", { class: "actions" }, go)));
}
function ipAddAdjustment(month, lines, done) {
  const uniq = (c, n) => [...new Map(lines.map((x) => [x[c], `${x[c]} ${x[n] || ""}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const ce = sel("", [["", "Choose"], ...uniq("cost_element", "cost_element_name")]), cc = sel("", [["", "Choose"], ...uniq("cost_center", "cost_center_name")]);
  const amount = h("input", { type: "number", step: "0.01", required: true }), reason = h("input", { maxlength: "300", minlength: "5", required: true });
  ipForm(`Add adjustment, ${ipMon(month)}`, "Add adjustment", async () => {
    if (!ce.value || !cc.value) throw new Error("Choose the cost element and the cost center.");
    await ipRpc("ip_adjustment_add", { p_month: month, p_cost_element: ce.value, p_cost_center: cc.value, p_amount: Number(amount.value), p_reason: reason.value });
  }, done, field("Cost element", ce), field("Cost center", cc), field("Amount, PKR", amount, "Added to the SAP figure. Use a minus sign to reduce it."), field("Reason", reason));
}
function ipChangeAdjustment(a, action, done) {
  const reason = h("input", { maxlength: "300", minlength: "5", required: true, value: action === "reason" ? a.reason : "" });
  ipForm(action === "cancel" ? "Cancel adjustment" : "Confirm the reason", action === "cancel" ? "Cancel adjustment" : "Save reason",
    () => ipRpc("ip_adjustment_change", { p_id: a.id, p_action: action, p_reason: reason.value }), done,
    h("p", { text: `${a.cost_element} ${a.cost_element_name || ""}, ${ipMon(a.month)}: PKR ${ipNum(a.amount, 2)}` }),
    action === "cancel" ? h("p", { class: "hint", text: "It stays in the register but no longer counts." }) : null, field("Reason", reason));
}
function ipMapElement(x, heads, done) {
  const how = sel(x.treatment === "unmapped" ? "foh" : x.treatment, [["foh", "Part of FOH"], ["excluded", "Excluded"], ["unallocated", "Unallocated, for review"]]);
  const head = sel("", [["", "Choose"], ...heads.map((t) => [t, t])]), headField = field("Expense head", head);
  const sync = () => { headField.hidden = how.value !== "foh"; };
  how.addEventListener("change", sync); sync();
  ipForm(`Cost element ${x.cost_element}`, "Save", () => ipRpc("ip_cost_element_set", { p_code: x.cost_element, p_treatment: how.value, p_head: how.value === "foh" ? head.value : null }), done,
    h("p", { text: x.cost_element_name || "" }), field("Treatment", how), headField, h("p", { class: "hint", text: "This applies to every month with SAP figures." }));
}

// ------------------------------------------------------------------ Production & labour
const ipSvg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
// one series, one column per month of the fiscal year; the newest value is labelled, every month has a tooltip
function ipChart(title, rep, path, digits, target) {
  const W = 480, H = 200, L = 40, B = 24, T = 20, step = (W - L) / 12, y0 = Number(rep.fy.slice(0, 4));
  const pts = rep.months.map((m) => ({ m: m.from, v: ipAt(m, path) })).map((p) => ({ ...p, v: p.v === null || p.v === undefined ? null : Number(p.v) }));
  const top = Math.max(1, target || 0, ...pts.map((p) => p.v || 0)) * 1.1, pow = 10 ** Math.floor(Math.log10(top / 3)), tick = [1, 2, 5, 10].map((k) => k * pow).find((k) => top / k <= 4);
  const y = (v) => H - B - (v / top) * (H - B - T);
  const svg = ipSvg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${title}: ${pts.map((p) => `${ipMon(p.m)} ${ipNum(p.v, digits)}`).join(", ")}` });
  const text = (x, yy, t, cls, anchor = "middle") => svg.append(ipSvg("text", { x, y: yy, class: cls, "text-anchor": anchor }, t));
  for (let v = 0; v <= top; v += tick) { svg.append(ipSvg("line", { x1: L, x2: W, y1: y(v), y2: y(v), class: "ip-grid" })); text(L - 6, y(v) + 4, ipNum(v, tick < 1 ? 1 : 0), "ip-axis", "end"); }
  const tip = h("div", { class: "ip-tip", role: "status" });
  const last = pts.reduce((a, p, i) => (p.v === null ? a : i), -1);
  for (let i = 0; i < 12; i++) {
    const cx = L + step * (i + 0.5), p = pts[i];
    text(cx, H - 7, IP_MON[(i + 6) % 12], "ip-axis");
    if (!p || p.v === null) continue;
    const w = 20, x = cx - w / 2, yy = y(p.v), r = Math.min(4, H - B - yy);
    const bar = ipSvg("path", { d: `M${x},${H - B}V${yy + r}Q${x},${yy} ${x + r},${yy}H${x + w - r}Q${x + w},${yy} ${x + w},${yy + r}V${H - B}Z`, class: "ip-bar" });
    const hit = ipSvg("rect", { x: L + step * i, y: T, width: step, height: H - B - T, class: "ip-hit", tabindex: "0", "aria-label": `${ipMon(p.m)}: ${ipNum(p.v, digits)}` });
    const on = () => { tip.textContent = `${ipMon(p.m)}: ${ipNum(p.v, digits)}${target ? ` (target ${ipNum(target)})` : ""}`; tip.style.left = `${(cx / W) * 100}%`; tip.style.top = `${(yy / H) * 100}%`; tip.classList.add("on"); bar.classList.add("on"); };
    const off = () => { tip.classList.remove("on"); bar.classList.remove("on"); };
    for (const e of ["pointerenter", "focus"]) hit.addEventListener(e, on);
    for (const e of ["pointerleave", "blur"]) hit.addEventListener(e, off);
    svg.append(bar, hit);
    if (i === last) text(cx, yy - 6, ipNum(p.v, digits), "ip-value");
  }
  if (target) { svg.append(ipSvg("line", { x1: L, x2: W, y1: y(target), y2: y(target), class: "ip-target" })); text(W, y(target) - 5, `Target ${ipNum(target)}`, "ip-axis", "end"); }
  return h("figure", { class: "ip-chart" }, h("figcaption", {}, h("strong", { text: title }), h("span", { class: "muted", text: `FY ${y0}-${String(y0 + 1).slice(2)}` })), h("div", { class: "ip-plot" }, svg, tip));
}
function ipProduction({ rep }) {
  const target = rep.months[rep.months.length - 1].per_hour.budget;
  const cols = [...rep.months.map((m) => [ipMon(m.from), m]), ["Year to date", rep.ytd], ...(rep.last_ytd ? [["Last year to date", rep.last_ytd]] : [])];
  const lines = [["Normal hours", "normal_hours", 0], ["Overtime hours", "overtime_hours", 0], ["Total hours", "hours", 0], ["Packs produced", "packs", 0], ["Packs per hour", "packs_per_hour", 2],
                 ["Basic pay", "basic", 0], ["Overtime pay", "overtime", 0], ["Labour cost", "cost", 0], ["Labour cost per pack", "cost_per_pack", 2], ["Headcount", "headcount", 0]];
  const block = (b) => ipCard(ipBlockName(b, true), ipTable(["", ...cols.map((c) => c[0])], lines.map(([t, k, d]) => [t, ...cols.map(([, o]) => ipNum(k === "headcount" && o !== rep.ytd && o !== rep.last_ytd ? ipAt(o, `blocks.${b}.${k}`) : k === "headcount" ? null : ipAt(o, `blocks.${b}.${k}`), d))])));
  return [h("div", { class: "ip-charts" },
      ipChart("Packs per hour, Ceph + Main", rep, "blocks.Main.packs_per_hour", 2, target ? Number(target) : null), ipChart("Labour cost per pack, Ceph + Main, PKR", rep, "blocks.Main.cost_per_pack", 2),
      ipChart("Packs per hour, Nutraceutical", rep, "blocks.Nutra.packs_per_hour", 2), ipChart("Labour cost per pack, Nutraceutical, PKR", rep, "blocks.Nutra.cost_per_pack", 2)),
    block("Main"), block("Nutra"),
    h("p", { class: "hint", text: "Ceph and Main are one block from Jul-26. Last year to date shows Main only. Labour cost is basic pay plus overtime pay." })];
}

// ------------------------------------------------------------------ Service departments
function ipService({ rep }) {
  const now = rep.months[rep.months.length - 1], names = [...new Set([...Object.keys(now.service), ...Object.keys(rep.ytd.service)])].sort();
  const cells = (o) => [ipNum(ipAt(o, "basic")), ipNum(ipAt(o, "overtime")), ipNum(ipAt(o, "cost"))];
  return [ipCard("Service departments, PKR", ipTable(["Department", "Basic pay", "Overtime pay", "Total", "Headcount", "Basic pay, year to date", "Overtime, year to date", "Total, year to date"],
    [...names.map((n) => [n, ...cells(now.service[n]), ipNum(ipAt(now.service[n], "headcount")), ...cells(rep.ytd.service[n])]),
     { cls: "ip-total", cells: ["Total", ...cells(now.service_total), ipNum(now.service_total.headcount), ...cells(rep.ytd.service_total)] }], "No labour data for this month."))];
}

// ------------------------------------------------------------------ Data
const IP_FILES = {
  production: { title: "Production", fn: "ip_upload_production", widths: [20, 50, 18],
    cols: [["code", "Material Code", /^(material|item|product)?\s*code$|^material( no\.?| number)?$/], ["item", "Item Name", /^(item|material|product)( name| description)?$|^description$/, true], ["qty", "Quantity", /^(production )?(quantity|qty)( std\.?)?$/]] },
  labour: { title: "Labour", fn: "ip_upload_labour", widths: [28, 14, 14, 26, 18, 18, 18, 18, 18],
    cols: [["department", "Department", /^department$/], ["employees", "Employees", /^(no\.? of )?employees$|^headcount$/], ["paid_days", "Paid Days", /^paid days$/, true], ["total_hours", "Total Hours incl. Overtime", /^total (working )?hours( incl\.? overtime)?$/],
           ["overtime_hours", "Overtime Hours", /^(overtime|ot) hours$/], ["basic_pay", "Basic Pay", /^basic( pay| salary)?$/], ["overtime_pay", "Overtime Pay", /^(overtime|ot) (pay|amount)$/], ["deduction", "Deduction", /^deductions?$/, true], ["net_pay", "Net Pay", /^net pay(able)?$/, true]] },
};
async function ipData({ ctx, full, months, reload }) {
  const [loads, uploads, sales] = await Promise.all([ipRpc("ip_sap_loads"), ipRpc("ip_uploads_list"), ipRpc("ip_unit_sales_list")]);
  const file = async (u) => { try { const f = await ipRpc("ip_upload_file", { p_id: u.id }); erDownload(new Blob([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))]), f.file_name); } catch (x) { erToast(x.message); } };
  const up = (kind) => h("div", { class: "actions tab-actions" }, h("button", { type: "button", class: "primary", text: `Upload ${IP_FILES[kind].title.toLowerCase()}`, onclick: () => ipUpload(kind, months, reload) }),
    h("button", { type: "button", class: "secondary", text: "Download template", onclick: () => ipTemplate(kind, ctx) }));
  const list = (kind) => table([["Month", (u) => ipMon(u.month)], ["File", (u) => (u.has_file ? h("button", { type: "button", class: "link", text: u.file_name, onclick: () => file(u) }) : "Nov-26 workbook")], ["Rows", (u) => ipNum(u.row_count)],
    ["Total", (u) => (kind === "production" ? `${ipNum(u.totals.packs)} packs` : `${ipNum(u.totals.headcount)} employees, ${ipNum(u.totals.hours)} hours`)], ["Uploaded", (u) => `${u.uploaded_by}, ${erDate(u.uploaded_at)}`],
    ["Status", (u) => h("span", { class: `badge ${u.status === "current" ? "ok" : ""}`, text: u.status === "current" ? "In use" : "Replaced" })]], uploads.filter((u) => u.kind === kind && u.month >= "2026-07-01"), "Nothing uploaded yet.");
  return [
    ipCard("FOH from SAP", h("p", { class: "hint", text: "The Expense Review Cockpit reads ZKSB1 every night. Nothing changes here until you choose the months to use." }),
      ...table([["SAP data of", (l) => (l.source === "workbook" ? "Nov-26 workbook" : fmt(l.loaded_at))], ["Posting date to", (l) => erDate(l.period_to)], ["Months in use", (l) => l.months.filter((m) => m.in_use).map((m) => ipMon(m.month)).join(", ") || "None"],
        ["", (l) => (full ? h("button", { type: "button", class: "small", text: "Use this data", onclick: () => ipUseLoad(l, reload) }) : "")]], loads, "No SAP data yet.")),
    ipCard("Production", full ? up("production") : null, ...list("production")),
    ipCard("Labour", full ? up("labour") : null, ...list("labour")),
    ipCard("CP / PS unit sales", full ? h("div", { class: "actions tab-actions" }, h("button", { type: "button", class: "primary", text: "Enter unit sales", onclick: () => ipSales(months, sales, reload) })) : null,
      ...table([["Month", (s) => ipMon(s.month)], ["CP units", (s) => ipNum(s.cp)], ["PS units", (s) => ipNum(s.ps)], ["Note", (s) => s.note || ""], ["Entered", (s) => `${s.entered_by}, ${erDate(s.entered_at)}`],
        ["Status", (s) => h("span", { class: `badge ${s.current ? "ok" : ""}`, text: s.current ? "In use" : "Replaced" })]], sales.filter((s) => s.month >= "2026-07-01"), "No unit sales yet."))];
}
function ipUseLoad(l, done) {
  const boxes = l.months.map((m) => ({ m, box: h("input", { type: "checkbox", disabled: m.in_use, "aria-label": ipMon(m.month) }) }));
  for (const x of boxes) x.box.checked = !x.m.in_use && !x.m.partial && x.m.month === ipMonth;
  ipForm("Use this SAP data", "Use for the chosen months", async () => {
    const p_months = boxes.filter((x) => x.box.checked).map((x) => x.m.month);
    if (!p_months.length) throw new Error("Choose at least one month.");
    await ipRpc("ip_use_load", { p_load: l.id, p_months });
  }, done, h("p", { class: "hint", text: "Totals of Functional Area ZCOS without internal allocations, in PKR. Adjustments stay as they are." }),
    ipTable(["Month", "In use now", "This SAP data", "Change"], boxes.map(({ m, box }) => [h("label", { class: "toggle" }, box, `${ipMon(m.month)}${m.partial ? " (not complete)" : ""}`),
      ipNum(m.current, 2), ipNum(m.total, 2), m.in_use ? "In use" : m.current === null ? "New" : ipNum(Number(m.total) - Number(m.current), 2)])));
}
function ipTemplate(kind, ctx) {
  const f = IP_FILES[kind];
  const rows = kind === "labour" ? ctx.departments.map((d) => [d, ...f.cols.slice(1).map(() => "")]) : [];
  erDownload(erXlsx(f.title, f.cols.map((c) => c[1]), rows, f.widths), `${f.title} template.xlsx`);
}
function ipSales(months, sales, done) {
  const month = sel(ipMonth, months.map((m) => [m, ipMon(m)])), n = () => h("input", { type: "number", min: "0", step: "any", required: true }), cp = n(), ps = n(), note = h("input", { maxlength: "300" });
  const sync = () => { const s = sales.find((x) => x.month === month.value && x.current); cp.value = s ? s.cp : ""; ps.value = s ? s.ps : ""; };
  month.addEventListener("change", sync); sync();
  ipForm("CP / PS unit sales", "Save", () => ipRpc("ip_unit_sales_save", { p_month: month.value, p_cp: Number(cp.value), p_ps: Number(ps.value), p_note: note.value || null }), done,
    field("Month", month), field("CP units", cp), field("PS units", ps), field("Note", note, "Optional. The newest entry counts; earlier ones stay in the list."));
}

// the sheet's rows by heading; every problem is named with its Excel row
function ipParse(kind, sheet) {
  const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase(), f = IP_FILES[kind];
  const at = sheet.slice(0, 15).findIndex((r) => f.cols.filter((c) => !c[3]).every((c) => r.cells.some((v) => c[2].test(norm(v)))));
  if (at < 0) throw new Error(`The headings were not found. Needed: ${f.cols.filter((c) => !c[3]).map((c) => c[1]).join(", ")}. Use the template.`);
  const idx = f.cols.map((c) => sheet[at].cells.findIndex((v) => c[2].test(norm(v)))), out = [], bad = [];
  for (const r of sheet.slice(at + 1)) {
    const vals = idx.map((i) => (i < 0 ? "" : String(r.cells[i] ?? "").trim()));
    const first = vals[0];
    if (!vals.some(Boolean) || /^(grand )?total$/i.test(first)) continue;
    if (kind === "labour" && !vals.slice(1).some(Boolean)) continue;                  // a template line left empty
    if (!first) { bad.push(`row ${r.no}: ${f.cols[0][1]} is empty`); continue; }
    const row = {};
    f.cols.forEach(([k, label], i) => {
      if (k === "code") row[k] = erCellCode(first);
      else if (k === "department" || k === "item") row[k] = vals[i];
      else {
        const t = vals[i].replace(/,/g, "");
        if (t && !Number.isFinite(Number(t))) bad.push(`row ${r.no}: ${label} is not a number`);
        else if (!t && k === "qty") bad.push(`row ${r.no}: ${label} is empty`);
        row[k] = t ? Number(t) : null;
      }
    });
    out.push(row);
  }
  if (bad.length) throw new Error(`${bad.slice(0, 5).join("; ")}${bad.length > 5 ? `; and ${bad.length - 5} more` : ""}.`);
  if (!out.length) throw new Error("The file has no data rows.");
  return out;
}
function ipUpload(kind, months, done) {
  const f = IP_FILES[kind], month = sel(ipMonth, months.map((m) => [m, ipMon(m)]));
  const file = h("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const err = h("div", { class: "error", role: "alert" }), out = h("div", {}), go = h("button", { type: "button", class: "primary", text: "Check and upload" });
  const close = erModal(`Upload ${f.title.toLowerCase()}`, h("p", { class: "hint", text: `One sheet with the headings of the template, at most 2 MB. Needed: ${f.cols.filter((c) => !c[3]).map((c) => c[1]).join(", ")}.` }),
    field("Month", month), field("Excel file (.xlsx)", file), err, h("div", { class: "actions" }, go), out);
  const reset = () => { out.replaceChildren(); err.textContent = ""; go.hidden = false; };
  month.addEventListener("change", reset); file.addEventListener("change", reset);
  let busy = false;
  async function send(extra = {}) {
    if (busy) return;
    busy = true; go.disabled = true; err.textContent = "";
    try {
      const x = file.files && file.files[0];
      if (!x) throw new Error("Choose the Excel file.");
      if (!/\.xlsx$/i.test(x.name) || x.size > ER_XLSX_MAX_BYTES) throw new Error("The file must be an .xlsx workbook of at most 2 MB.");
      const rows = ipParse(kind, await erReadFirstSheet(x)), u = new Uint8Array(await x.arrayBuffer());
      let bin = "";
      for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode(...u.subarray(i, i + 8192));
      const r = await ipRpc(f.fn, { p_month: month.value, p_file_name: x.name, p_file_b64: btoa(bin), p_rows: rows, ...extra });
      if (r.status === "exists") ask(r, extra); else if (r.status === "unknown_products") areas(r.products, extra); else saved(r);
    } catch (x) { err.textContent = x.message; } finally { busy = false; go.disabled = false; }
  }
  const total = (t) => (kind === "production" ? `${ipNum(t.packs)} packs` : `${ipNum(t.headcount)} employees, ${ipNum(t.hours)} hours`);
  function ask(r, extra) {
    go.hidden = true;
    out.replaceChildren(h("div", { class: "notice warn" }, h("p", { text: `${ipMon(month.value)} already has data: ${ipNum(r.row_count)} rows, ${total(r.totals)}, from ${r.uploaded_by}. The new file replaces it. The earlier data stays in the history.` }),
      h("div", { class: "actions" }, h("button", { type: "button", class: "primary", text: `Replace ${ipMon(month.value)}`, onclick: () => send({ ...extra, p_replace: true }) }), h("button", { type: "button", class: "secondary", text: "Keep the earlier data", onclick: () => close() }))));
  }
  function areas(products, extra) {
    go.hidden = true;
    const list = products.map((p) => ({ p, area: sel("", [["", "Choose"], ["Main", "Main"], ["Ceph", "Ceph"], ["Nutra", "Nutraceutical"]]), factor: h("input", { type: "number", min: "0", step: "any", value: "1", "aria-label": `Packs per unit of ${p.code}` }) }));
    out.replaceChildren(h("div", { class: "notice warn", text: `${products.length} new product(s). Choose the production area; packs = quantity x conversion.` }),
      ...table([["Product", ({ p }) => `${p.code} ${p.item || ""}`], ["Area", (x) => x.area], ["Conversion", (x) => x.factor]], list, ""),
      h("div", { class: "actions" }, h("button", { type: "button", class: "primary", text: "Save products and upload", onclick: () => {
        if (list.some((x) => !x.area.value || !(Number(x.factor.value) > 0))) { err.textContent = "Choose the area and a conversion above 0 for every product."; return; }
        send({ ...extra, p_new_products: list.map((x) => ({ code: x.p.code, name: x.p.item || x.p.code, area: x.area.value, factor: Number(x.factor.value) })) });
      } })));
  }
  function saved(r) {
    close(); done();
    erModal(`${f.title} of ${ipMon(month.value)} saved`, h("p", { text: `${ipNum(r.row_count)} rows, ${total(r.totals)}.${r.replaced ? " The earlier data was replaced." : ""}` }),
      r.warnings.length ? h("div", { class: "notice warn" }, h("ul", {}, r.warnings.map((w) => h("li", { text: w })))) : null);
  }
  go.addEventListener("click", () => send());
}

const IP_NAV = [["inventory_production", "Inventory & Production", "Factory overhead, production, labour and unit sales per month, against budget and last year."]];
const IP_VIEWS = { inventory_production: inventoryProduction };
