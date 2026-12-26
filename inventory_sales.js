// BAH portal - Inventory & Sales (migrations 20261226013300 and 13400, runner 1.15.0+). One page for every "stock and sales" task
// (Omron first): month-end stock, value and share (or the month's stock movement), primary sales and inventory cover. The list of reports and
// who may see them come from bah.stock_sales_reports(); the figures are read from the run's own validated workbook
// through report-download (same access check and audit as every download). Nothing is calculated here but the colours.
// Loaded after expense_review.js (erReadFirstSheet) and before app.js.
const IS_NAV = [["inventory_sales", "Inventory & Sales", "Month-end stock, primary sales trend and inventory cover by product."]];
const IS_VIEWS = { inventory_sales: inventorySalesPage };
let isTask = null;

async function isWorkbook(fileId) {
  const r = await fetch(`${FN}/report-download`, { method: "POST", headers: { apikey: KEY, authorization: `Bearer ${await token()}`, "content-type": "application/json" },
                                                   body: JSON.stringify({ report_file_id: fileId }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) throw new Error("This report is not available to you.");
  const f = await fetch(j.url);
  if (!f.ok) throw new Error("The report file could not be read. Please try again.");
  const rows = (await erReadFirstSheet(f)).map((x) => x.cells);
  if (!rows.length || rows[0][0] !== "Products" || isMonthsAt(rows[0]) < 6 || rows[rows.length - 1][0] !== "Total") throw new Error("The report file does not have the expected layout.");
  return rows;
}

const isMonthsAt = (head) => head.findIndex((t) => /^[A-Z][a-z]{2}-\d{2}$/.test(t));   // the months are the last columns, cover and average stand before them
const isNum = (v, d = 0) => (v === "" || v == null ? "" : Number.isFinite(Number(v)) ? Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : v);
const isPct = (v) => (Number.isFinite(Number(v)) && v !== "" ? `${isNum(Number(v) * 100, 1)}%` : v || "");
const isDay = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : "—");

function isTable(rows, cover) {
  const head = rows[0], at = isMonthsAt(head), months = head.slice(at), coverAt = at - 1, last = rows.length - 1;
  const level = (v) => (v === "" || !Number.isFinite(Number(v)) ? "" : Number(v) < cover.low ? "low" : Number(v) > cover.high ? "high" : "");
  const body = rows.slice(1).map((r, i) => {
    const total = i === last - 1, lv = total ? "" : level(r[coverAt]);
    return h("tr", { class: total ? "is-total" : "" }, h("td", { class: "is-name", text: r[0] }), ...head.slice(1, coverAt).map((t, c) => h("td", { text: t.startsWith("%") ? isPct(r[1 + c]) : isNum(r[1 + c]) })),
      h("td", { class: lv ? `is-${lv}` : "" }, h("span", { text: isNum(r[coverAt], 2) }), lv ? h("span", { class: "is-tag", text: lv === "low" ? "Low" : "High" }) : null),
      ...months.map((_, m) => h("td", { class: m ? "" : "is-first", text: Number(r[at + m]) === 0 ? "–" : isNum(r[at + m]) })));
  });
  return h("div", { class: "tablewrap" }, h("table", { class: "is-table" },
    h("thead", {}, h("tr", {}, ...head.slice(0, at).map((t) => h("th", { rowspan: "2", text: t })), h("th", { class: "is-first", colspan: String(months.length), text: "Primary Sales" })),
      h("tr", {}, ...months.map((t, m) => h("th", { class: m ? "" : "is-first", text: t })))),
    h("tbody", {}, ...body)));
}

async function inventorySalesPage() {
  const list = await api("/rpc/stock_sales_reports", { method: "POST", body: "{}" });
  if (!list.length) return [h("div", { class: "empty", text: "No inventory and sales report has been set up yet." })];
  const rep = list.find((x) => x.task_id === isTask) || list[0], l = rep.latest, run = rep.last_run;
  const pick = h("select", { "aria-label": "Report", onchange: (e) => { isTask = e.target.value; render(); } }, ...list.map((x) => h("option", { value: x.task_id, text: x.name })));
  pick.value = rep.task_id;
  const failed = run && run.status === "failed", busy = run && ["pending", "claimed", "waiting_retry"].includes(run.status);
  const facts = h("div", { class: "is-facts" }, h("div", {}, h("span", { text: "Stock as of" }), h("strong", { text: l ? isDay(l.stock_date) : "—" })),
    h("div", {}, h("span", { text: "Extracted from SAP" }), h("strong", { text: l ? fmt(l.finished_at) : "—" })),
    h("div", {}, h("span", { text: "Latest run" }), run ? badge(run.status) : h("strong", { text: "Not run yet" })));
  const content = [h("div", { class: "card" }, h("div", { class: "is-head" }, list.length > 1 ? pick : h("h2", { text: rep.name }), facts),
    failed ? h("div", { class: "notice warn", text: `The latest run failed (${fmt(run.at)}).${l ? " The figures below are from the last successful run." : ""}` }) : null,
    busy ? h("div", { class: "notice", text: "A run is in progress. The figures appear here when all SAP reports have finished." }) : null)];
  const actions = [];
  if (!l) content.push(h("div", { class: "empty", text: "No successful run yet." }));
  else {
    const rows = await isWorkbook(l.file_id), cover = { low: Number(rep.cover.low ?? 1), high: Number(rep.cover.high ?? 6) };
    content.push(isTable(rows, cover), h("p", { class: "muted", text: `Low: cover below ${cover.low} month${cover.low === 1 ? "" : "s"}. High: cover above ${cover.high} months. N/A: no sales in the period.` }),
      h("div", { class: "card" }, h("h3", { text: "SAP extraction" }), ...table([["Report", (x) => x.key === "products" ? "Product list" : x.key === "stock" ? "Month-end stock" : "Primary sales"],
        ["T-code", (x) => x.tcode], ["Variant", (x) => x.variant || "—"], ["Rows", (x) => isNum(x.rows)], ["Extracted", (x) => fmt(x.finished_at)]], l.reports || [], "—")));
    const b = h("button", { class: "primary", text: "Export to Excel", onclick: () => download(l.file_id, b) });
    actions.push(b);
  }
  return { actions, content };
}
