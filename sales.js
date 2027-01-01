// BAH portal - Sales Management & Reporting, Phase 1 (migration 20261212007400) + Phase 2a (migration 20261212007500)
// + Phase 2b (migration 20261212007600: the daily Export Sales SAP load).
// Pages: Customer Master - Vendor Master (12600) - Country Mapping (SAP KNA1 C/R -> country; countries -> cluster) - Cluster Master (8400) - Export Rates Management - Baseline & Budget -
// Export Sales (SAP lines and load runs) - Sales Access (admins).
// Shown to BAH administrators and to users given a Sales role (viewer / editor / rate_manager). Everything goes through
// the bah.sm_* database functions; no table is read directly. All text is set with textContent (h()), never parsed as
// markup. Loaded after expense_review.js (erModal / erToast / erReadFirstSheet / erCellCode / erDate / erNum) and before
// app.js. Later phases add Sales Dashboard, Export Sales and Exchange Rate Discrepancies to the same menu section.

const SM_MONTHS = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const SM_STATUS = { complete: ["Complete", "ok"], needs_country: ["Needs country", "warn"], pending_sap: ["Waiting for SAP", "info"],
                    not_found_in_sap: ["Not found in SAP", "bad"] };
const SM_SOURCE = { import: "Excel import", manual: "Entered in PharmEvo Hub", sap_kna1: "SAP KNA1" };
const SM_ROLE = { viewer: "Viewer (read only)", editor: "Editor (customers, mapping)", rate_manager: "Rate Manager (+ export rates)" };
const SM_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

let smCtx = null;                          // sm_context() of the open page
let smCustQuery = "", smCustStatus = "all", smCustPage = 0;
let smRateFy = null, smRateQuery = "";

const smRpc = (fn, args = {}) => api(`/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
const smCode = (c) => h("span", { class: "mono", text: c || "—" });
const smRate = (n, d = 4) => (n === null || n === undefined ? "—"
  : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: d }));
const smBadge = (s) => { const [t, c] = SM_STATUS[s] || [s, ""]; return h("span", { class: `badge ${c}`, text: t }); };
const smMonthKey = (fy, i) => { const y = i < 6 ? fy : fy + 1, m = ((i + 6) % 12) + 1; return `${y}-${String(m).padStart(2, "0")}`; };
const smMonthLabel = (key) => { const [y, m] = key.split("-").map(Number); return `${SM_MONTHS[(m + 5) % 12]}-${y}`; };
async function smContext() { smCtx = await smRpc("sm_context"); return smCtx; }
async function smSha256(file) {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const smNorm = (s) => String(s ?? "").trim().toLowerCase().replace(/[\s_./-]+/g, " ").trim();

// ------------------------------------------------------------------ shared: Excel import (check, then apply)
// spec: { title, hint, columns: [[key, [accepted headings...], optional?]], rpc, describe(plan) -> nodes }
function smImport(spec, reload) {
  const file = h("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const err = h("div", { class: "error", role: "alert" }), out = h("div", {});
  const check = h("button", { class: "primary", text: "Check file" });
  const close = erModal(spec.title, h("p", { class: "hint", text: spec.hint }), field("Excel file (.xlsx)", file), err,
    h("div", { class: "actions" }, check), out);
  check.addEventListener("click", async () => {
    err.textContent = ""; out.replaceChildren();
    const f = file.files && file.files[0];
    if (!f) { err.textContent = "Choose the Excel file."; return; }
    if (!/\.xlsx$/i.test(f.name)) { err.textContent = "The file must be an .xlsx workbook."; return; }
    if (f.size > SM_UPLOAD_MAX_BYTES) { err.textContent = "The file must be at most 4 MB."; return; }
    check.disabled = true; check.textContent = "Checking…";
    try {
      const sheet = await erReadFirstSheet(f);
      const head = sheet.find((r) => r.cells.some((c) => String(c ?? "").trim()));
      if (!head) throw new Error("The sheet is empty.");
      const idx = {};
      for (const [key, names, optional] of spec.columns) {
        idx[key] = head.cells.findIndex((c) => names.includes(smNorm(c)));
        if (idx[key] < 0 && !optional) throw new Error(`The first row must have a "${names[0]}" heading.`);
      }
      const rows = sheet.filter((r) => r.no > head.no && r.cells.some((c) => String(c ?? "").trim()))
        .map((r) => Object.fromEntries([["row", r.no], ...spec.columns.map(([k]) => [k, k === "code" ? erCellCode(r.cells[idx[k]]) : String(r.cells[idx[k]] ?? "").trim()])]));
      if (!rows.length) throw new Error("The file has no rows below the headings.");
      const sha = await smSha256(f);
      const plan = await smRpc(spec.rpc, { p_rows: rows, p_file: f.name, p_sha256: sha, p_apply: false });
      const apply = h("button", { class: "primary", text: spec.button ? spec.button(plan) : `Import ${erNum(plan.add.length)} new row(s)`,
        disabled: !(plan.add.length + (plan.change || []).length) });
      apply.addEventListener("click", async () => {
        apply.disabled = true; apply.textContent = "Importing…";
        try {
          const res = await smRpc(spec.rpc, { p_rows: rows, p_file: f.name, p_sha256: sha, p_apply: true });
          close(); erToast(`${erNum(res.added)} row(s) imported.`); reload();
        } catch (x) { err.textContent = x.message; apply.disabled = false; apply.textContent = "Import"; }
      });
      out.replaceChildren(h("section", { class: "card" }, ...spec.describe(plan), h("div", { class: "actions" }, apply)));
    } catch (x) { err.textContent = x.message; } finally { check.disabled = false; check.textContent = "Check file"; }
  });
}
function smPlanList(label, items, fmtItem, tone) {
  if (!items || !items.length) return null;
  const shown = items.slice(0, 15).map(fmtItem).join("; ") + (items.length > 15 ? ` … (${erNum(items.length)} in all)` : "");
  return h("div", { class: `notice${tone ? ` ${tone}` : ""}` }, h("div", {}, h("strong", { text: `${label}: ${erNum(items.length)}` }), h("div", { text: shown })));
}

// history of one record in a modal
async function smHistory(entity, key, title) {
  const rows = await smRpc("sm_master_history_list", { p_entity: entity, p_key: key, p_limit: 100 });
  const show = (j) => (j ? Object.entries(j).filter(([k, v]) => k !== "description_source" && v !== null && v !== "").map(([k, v]) => `${k}: ${v}`).join(", ") : "—");
  erModal(title, ...table([["When", (r) => fmt(r.at)], ["Change", (r) => r.action], ["Before", (r) => show(r.before)],
    ["After", (r) => show(r.after)], ["By", (r) => r.actor || "—"], ["Reason / file", (r) => r.reason || r.file_name || "—"]],
    rows, "No changes recorded."));
}

// ------------------------------------------------------------------ page: Customer Master
async function smCustomersPage() {
  await smContext();
  const PAGE = 100;
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Customer status" });
  const search = h("input", { type: "search", value: smCustQuery, placeholder: "Search code, name, search term, city or country",
    "aria-label": "Search customers" });
  const out = h("div", {}), pager = h("div", { class: "actions er-pager" });
  let debounce = 0;
  const setSeg = () => { for (const b of seg.children) b.classList.toggle("on", b.dataset.v === smCustStatus); };
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const res = await smRpc("sm_customers_search", { p_query: smCustQuery || null, p_status: smCustStatus, p_limit: PAGE, p_offset: smCustPage * PAGE });
    const cols = [["Customer", (c) => smCode(c.customer_code)], ["Name", (c) => h("div", {}, c.name1 || "—", c.name2 ? h("div", { class: "muted", text: c.name2 }) : null)],
      ["Search term", (c) => c.search_term || "—"], ["City", (c) => c.city || "—"], ["C/R", (c) => smCode(c.sap_cr_code)],
      ["Country", (c) => c.country || "—"], ["Status", (c) => smBadge(c.enrichment_status)], ["Source", (c) => SM_SOURCE[c.source] || c.source],
      ["", (c) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => smHistory("customer", c.customer_code, `History: ${c.customer_code}`) }),
        smCtx.can_edit ? h("button", { class: "small secondary", text: "Edit", onclick: () => smCustomerForm(c, refresh) }) : null)]];
    out.replaceChildren(...table(cols, res.rows, smCustQuery ? "No customers match the search." : "No customers yet."));
    const from = res.total ? smCustPage * PAGE + 1 : 0, to = Math.min(res.total, (smCustPage + 1) * PAGE);
    pager.replaceChildren(h("span", { class: "muted", text: `${erNum(from)}-${erNum(to)} of ${erNum(res.total)}` }),
      h("button", { class: "small secondary", text: "Previous", disabled: smCustPage === 0, onclick: () => { smCustPage--; load(); } }),
      h("button", { class: "small secondary", text: "Next", disabled: to >= res.total, onclick: () => { smCustPage++; load(); } }));
  }
  const refresh = () => render();
  const es = await smRpc("sm_es_summary").catch(() => null);           // Phase 2b counts (absent before 7600)
  const cnt = (n) => (es && n ? ` (${erNum(n)})` : "");
  for (const [v, t] of [["all", "All"], ["attention", "Needs attention"], ["complete", "Complete"],
                        ["pending_sap", `Waiting for SAP${cnt(es && es.customers_pending)}`],
                        ["not_found_in_sap", `Not found in SAP${cnt(es && es.customers_not_found)}`]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { smCustStatus = v; smCustPage = 0; setSeg(); load(); } }));
  }
  setSeg();
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { smCustQuery = search.value.trim(); smCustPage = 0; load(); }, 300); });
  await load();
  const actions = [smExcelBtn("Customer Master", smCustomersExportRows),
    smCtx.is_admin ? h("button", { class: "secondary", text: "Upload Excel", onclick: () => smImport({
      title: "Import the Customer Master (Excel)",
      hint: 'One sheet, first row headed "Customer Code", "Customer Name" and "Country". Codes keep their leading zeros '
        + "(all-digit codes are stored 10 digits long). Existing customers are never changed; differences are listed. "
        + "The same file cannot be imported twice.",
      columns: [["code", ["customer code", "customer", "code"]], ["name", ["customer name", "name", "name 1"]], ["country", ["country"]]],
      rpc: "sm_customer_import",
      describe: (p) => [h("p", { text: `${erNum(p.read)} row(s) read.` }),
        smPlanList("New customers", p.add, (i) => `${i.code} ${i.name}${i.country ? ` (${i.country})` : " (no country)"}`),
        smPlanList("Already in the master, same", p.same, (i) => i.code),
        smPlanList("Already in the master, DIFFERENT - not changed", p.different, (i) => `row ${i.row}: ${i.code} file "${i.file_name}" / ${i.file_country || "—"} vs "${i.current_name}" / ${i.current_country || "—"}`, "warn"),
        smPlanList("Repeated in the file - first row used", p.repeats, (i) => `row ${i.row}: ${i.code}${i.conflict ? " (different values!)" : ""}`, "warn"),
        smPlanList("Invalid rows - skipped", p.invalid, (i) => `row ${i.row}: ${i.why}`, "warn"),
        smPlanList("New countries that will be created", p.new_countries, (i) => i)],
    }, refresh) }) : null,
    smCtx.can_edit ? h("button", { class: "primary", text: "Add customer", onclick: () => smCustomerForm(null, refresh) }) : null];
  return { actions, content: [
    h("div", { class: "kpis" }, erKpi("Customers", erNum(smCtx.customers)), erKpi("Need attention", erNum(smCtx.customers_attention),
      "No country, or waiting for SAP", smCtx.customers_attention ? "warn" : null), erKpi("C/R mappings", erNum(smCtx.mappings)),
      erKpi("Countries", erNum(smCtx.countries))),
    es && (es.customers_pending || es.customers_not_found) ? h("div", { class: "notice warn", text:
      `New customer codes from the daily SAP load: ${erNum(es.customers_pending)} waiting for SE16 KNA1 (looked up again every run), `
      + `${erNum(es.customers_not_found)} not found in SAP KNA1 - complete them with Edit (name and country).` }) : null,
    h("section", { class: "card" }, h("div", { class: "er-toolbar" }, seg, search), out, pager)] };
}

function smCustomerForm(c, reload) {
  const f = { code: inp(c ? c.customer_code : "", { maxlength: 10, placeholder: "e.g. 1000123", disabled: !!c }),
              name1: inp(c && c.name1, { maxlength: 120 }), name2: inp(c && c.name2, { maxlength: 120 }),
              search_term: inp(c && c.search_term, { maxlength: 60 }), street: inp(c && c.street, { maxlength: 120 }),
              postal_code: inp(c && c.postal_code, { maxlength: 20 }), telephone1: inp(c && c.telephone1, { maxlength: 40 }),
              city: inp(c && c.city, { maxlength: 60 }), sap_cr_code: inp(c && c.sap_cr_code, { maxlength: 3 }),
              country: inp(c && c.country, { maxlength: 80, list: "sm-countries" }), reason: inp("", { maxlength: 300 }) };
  const list = h("datalist", { id: "sm-countries" });
  smRpc("sm_countries_list").then((rows) => list.replaceChildren(...rows.map((r) => h("option", { value: r.country_name })))).catch(() => {});
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: c ? "Save changes" : "Add customer" });
  const close = erModal(c ? `Edit customer ${c.customer_code}` : "Add a customer",
    h("div", { class: "grid-2" }, field("Customer code", f.code), field("Name 1", f.name1), field("Name 2", f.name2),
      field("Search term", f.search_term), field("Street", f.street), field("Postal code", f.postal_code), field("Telephone 1", f.telephone1),
      field("City", f.city), field("C/R (SAP country/region code)", f.sap_cr_code), field("Country", f.country, "Empty = from the C/R mapping"),
      field("Reason (optional)", f.reason)), list,
    h("p", { class: "hint", text: "All-digit codes are stored 10 digits long (1000123 = 0001000123). A customer is never duplicated." }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    const data = Object.fromEntries(["name1", "name2", "search_term", "street", "postal_code", "telephone1", "city", "sap_cr_code", "country"]
      .map((k) => [k, f[k].value.trim() || null]));
    try {
      const res = await smRpc("sm_customer_save", { p_code: f.code.value, p_data: data, p_reason: f.reason.value.trim() || null });
      close();
      erToast(res.outcome === "unchanged" ? "Nothing changed." : res.enrichment_status === "needs_country"
        ? `Customer ${res.customer_code} saved - it still needs a country.` : `Customer ${res.customer_code} saved.`);
      reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Country Mapping
// Two tabs: "C/R -> Country" (SAP KNA1 code mapping) and "Countries -> Cluster" (migration 8400: one cluster per country).
let smMapTab = "cr";
async function smMappingPage() {
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Country Mapping view" });
  for (const [v, t] of [["cr", "C/R → Country"], ["cluster", "Countries → Cluster"]]) {
    seg.append(h("button", { type: "button", class: `small secondary${smMapTab === v ? " on" : ""}`, "data-v": v, text: t,
      onclick: () => { if (smMapTab !== v) { smMapTab = v; render(); } } }));
  }
  const out = await (smMapTab === "cluster" ? smCountryClusterView() : smCrMappingView());
  return { actions: [smExcelBtn(smMapTab === "cluster" ? "Countries to Cluster" : "Country Mapping"), ...(out.actions || [])], content: [h("div", { class: "er-toolbar" }, seg), ...out.content] };
}

async function smCrMappingView() {
  await smContext();
  const search = h("input", { type: "search", placeholder: "Search C/R code or country", "aria-label": "Search mappings" });
  const out = h("div", {});
  let debounce = 0;
  const refresh = () => render();
  async function load() {
    const rows = await smRpc("sm_map_list", { p_query: search.value.trim() || null });
    out.replaceChildren(...table([["C/R", (m) => smCode(m.sap_cr_code)], ["Country", (m) => m.country_name], ["Customers", (m) => erNum(m.customers)],
      ["Source", (m) => SM_SOURCE[m.source] || m.source], ["Updated", (m) => `${erDate(m.updated_at)}${m.updated_by ? ` · ${m.updated_by}` : ""}`],
      ["", (m) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => smHistory("cr_map", m.sap_cr_code, `History: C/R ${m.sap_cr_code}`) }),
        smCtx.can_edit ? h("button", { class: "small secondary", text: "Change", onclick: () => smMappingForm(m, refresh) }) : null)]],
      rows, search.value.trim() ? "No mappings match the search." : "No mappings yet - upload the C/R-to-Country Excel."));
  }
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(load, 300); });
  await load();
  const actions = [
    smCtx.is_admin ? h("button", { class: "secondary", text: "Upload Excel", onclick: () => smImport({
      title: "Import the C/R-to-Country mapping (Excel)",
      hint: 'One sheet, first row headed "C/R" and "Country". Existing mappings are never changed by an import; '
        + "differences are listed. Customers without a country get it from a newly mapped code.",
      columns: [["code", ["c r", "cr", "country region", "country region code", "county region code", "code"]], ["country", ["country", "country name"]]],
      rpc: "sm_map_import",
      describe: (p) => [h("p", { text: `${erNum(p.read)} row(s) read.` }),
        smPlanList("New mappings", p.add, (i) => `${i.code} → ${i.country}`),
        smPlanList("Already mapped, same", p.same, (i) => i.code),
        smPlanList("Already mapped, DIFFERENT - not changed", p.different, (i) => `${i.code}: file ${i.file_country} vs ${i.current_country}`, "warn"),
        smPlanList("Repeated in the file - first row used", p.repeats, (i) => `row ${i.row}: ${i.code}${i.conflict ? " (different country!)" : ""}`, "warn"),
        smPlanList("Invalid rows - skipped", p.invalid, (i) => `row ${i.row}: ${i.why}`, "warn"),
        smPlanList("New countries that will be created", p.new_countries, (i) => i)],
    }, refresh) }) : null,
    smCtx.can_edit ? h("button", { class: "primary", text: "Add mapping", onclick: () => smMappingForm(null, refresh) }) : null];
  return { actions, content: [h("section", { class: "card" }, h("div", { class: "er-toolbar" }, search), out)] };
}

function smMappingForm(m, reload) {
  const code = inp(m ? m.sap_cr_code : "", { maxlength: 3, disabled: !!m, placeholder: "e.g. AE" });
  const country = inp(m ? m.country_name : "", { maxlength: 80, list: "sm-countries" }), reason = inp("", { maxlength: 300 });
  const list = h("datalist", { id: "sm-countries" });
  smRpc("sm_countries_list").then((rows) => list.replaceChildren(...rows.map((r) => h("option", { value: r.country_name })))).catch(() => {});
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save" });
  const close = erModal(m ? `Change C/R ${m.sap_cr_code}` : "Add a C/R mapping",
    h("div", { class: "grid-2" }, field("C/R code", code), field("Country", country), field("Reason (optional)", reason)), list,
    h("p", { class: "hint", text: "A new country name creates the country. Customers with this C/R code and no country get it now." }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    try {
      const res = await smRpc("sm_map_set", { p_code: code.value, p_country: country.value, p_reason: reason.value.trim() || null });
      close();
      erToast(res.outcome === "unchanged" ? "Nothing changed." : `Mapping saved${res.customers_updated ? ` - ${res.customers_updated} customer(s) got their country` : ""}.`);
      reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Export Rates Management
async function smRatesPage() {
  await smContext();
  if (smRateFy === null) smRateFy = smCtx.fy_current;
  const fySel = sel(String(smRateFy), (smCtx.fy_list || []).map((f) => [String(f.fy), f.label]));
  const search = h("input", { type: "search", value: smRateQuery, placeholder: "Search customer, material, country or currency", "aria-label": "Search rates" });
  const out = h("div", {});
  let debounce = 0;
  const refresh = () => load();
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const grid = await smRpc("sm_rates_grid", { p_fy: smRateFy, p_query: smRateQuery || null });
    const keys = SM_MONTHS.map((_, i) => smMonthKey(smRateFy, i));
    const monthCell = (g, key) => {
      const r = g.months[key];
      const box = h("div", { class: `sm-rate${r ? ` sm-${r.entry_type}` : " sm-empty"}`,
        title: r ? (r.entry_type === "auto_filled" ? `Filled automatically from ${smMonthLabel(r.filled_from.slice(0, 7))}` : "Entered manually") : "No rate" },
        h("div", { text: r ? smRate(r.rate) : "—" }));
      if (!smCtx.can_rates) return box;
      // a focusable div, not a <button>: the portal's global button styles would paint the cell as a primary button
      const open = () => smRateForm({ customer_code: g.customer_code, customer_name: g.customer_name, material_code: g.material_code,
        material_name: g.material_name, currency: g.currency, month: key, cur: r }, refresh);
      return h("div", { role: "button", tabindex: "0", class: "sm-cell", "aria-label": `${g.customer_code} ${g.material_code} ${g.currency} ${smMonthLabel(key)}`,
        onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } }, box);
    };
    const cols = [["Customer", (g) => h("div", {}, smCode(g.customer_code), h("div", { text: g.customer_name || "—" }))], ["Country", (g) => g.country],
      ["Material", (g) => h("div", {}, smCode(g.material_code), h("div", { text: g.material_name || "—" }))],
      ["Currency", (g) => h("strong", { text: g.currency })], ...keys.map((k) => [smMonthLabel(k), (g) => monthCell(g, k)]),
      ["", (g) => h("button", { class: "small secondary", text: "History", onclick: () => smRateHistory(g) })]];
    out.replaceChildren(...table(cols, grid, smRateQuery ? "No rates match the search." : `No export rates for ${bahFyLabel()} yet.`));
  }
  const bahFyLabel = () => ((smCtx.fy_list || []).find((f) => f.fy === smRateFy) || {}).label || `FY ${smRateFy}`;
  fySel.addEventListener("change", () => { smRateFy = Number(fySel.value); load(); });
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { smRateQuery = search.value.trim(); load(); }, 300); });
  await load();
  return { actions: [smExcelBtn(`Export Rates ${bahFyLabel()}`), smCtx.can_rates ? h("button", { class: "primary", text: "Add rate", onclick: () => smRateForm(null, refresh) }) : null],
    content: [h("section", { class: "card" },
      h("div", { class: "er-toolbar" }, field("Financial year", fySel), search),
      h("p", { class: "hint", text: "Approved price of 1 unit of the material in the customer's currency. Entering a month fills the "
        + "later months of the financial year that are empty or filled automatically (shown in italics), up to the next manually entered "
        + "month. Changing an automatically filled month changes only that month." }), out)] };
}

function smRateForm(pre, reload) {
  const fy = smRateFy;
  const code = inp(pre ? pre.customer_code : "", { maxlength: 10, disabled: !!pre, placeholder: "e.g. 1000123" });
  const who = h("div", { class: "hint", text: pre ? pre.customer_name || "" : "" });
  const mat = inp(pre ? pre.material_code : "", { maxlength: 40, disabled: !!pre, placeholder: "e.g. 1400000181" });
  const matName = inp(pre ? pre.material_name || "" : "", { maxlength: 120, placeholder: "Product description" });
  const cur = inp(pre ? pre.currency : "USD", { maxlength: 3, disabled: !!pre });
  const month = sel(pre ? pre.month : smMonthKey(fy, 0), SM_MONTHS.map((_, i) => [smMonthKey(fy, i), smMonthLabel(smMonthKey(fy, i))]));
  if (pre) month.disabled = true;
  const rate = inp(pre && pre.cur ? pre.cur.rate : "", { type: "number", step: "0.000001", min: "0" });
  const remarks = inp("", { maxlength: 300, placeholder: "Approval reference or reason" });
  if (!pre) code.addEventListener("change", async () => {
    who.textContent = "";
    try {
      const r = await smRpc("sm_customers_search", { p_query: code.value.trim(), p_status: "all", p_limit: 5, p_offset: 0 });
      const hit = r.rows.find((c) => c.customer_code.replace(/^0+/, "") === code.value.trim().replace(/^0+/, "").toUpperCase());
      who.textContent = hit ? `${hit.name1} · ${hit.country || "no country yet"}` : "Not in the Customer Master.";
    } catch { /* shown on save */ }
  });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save rate" });
  const info = pre && pre.cur ? (pre.cur.entry_type === "auto_filled"
    ? `This month was filled automatically from ${smMonthLabel(pre.cur.filled_from.slice(0, 7))}. Saving changes ONLY this month.`
    : "This month was entered manually. Saving also updates the later automatically filled months up to the next manual month.")
    : "Later months of the financial year that are empty or filled automatically get the same rate, up to the next manual month.";
  const close = erModal(pre ? `Rate ${pre.material_code} · ${pre.currency} · ${smMonthLabel(pre.month)}` : "Add an export rate",
    h("div", { class: "grid-2" }, h("div", {}, field("Customer code", code), who), field("Material code", mat), field("Material description", matName),
      field("Currency", cur), field("Month", month), field("Rate per unit (in the currency)", rate), field("Remarks (optional)", remarks)),
    h("p", { class: "hint", text: info }), err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = "";
    if (!mat.value.trim()) { err.textContent = "Enter the material code."; return; }
    if (!(Number(rate.value) > 0)) { err.textContent = "Enter the rate."; return; }
    ok.disabled = true;
    try {
      const res = await smRpc("sm_rate_set", { p_customer: code.value, p_material: mat.value, p_currency: cur.value, p_month: `${month.value}-01`,
        p_rate: Number(rate.value), p_material_name: matName.value.trim() || null, p_remarks: remarks.value.trim() || null });
      close();
      erToast(res.outcome === "unchanged" ? "Nothing changed." : `Rate saved${res.filled ? ` - ${res.filled} later month(s) filled` : ""}.`);
      reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

async function smRateHistory(g) {
  const rows = await smRpc("sm_rate_history", { p_customer: g.customer_code, p_material: g.material_code, p_currency: g.currency, p_fy: smRateFy });
  const label = { created: "Entered", edited: "Changed", auto_filled: "Filled automatically", auto_refilled: "Re-filled automatically" };
  erModal(`Rate history: ${g.customer_code} · ${g.material_code} · ${g.currency}`, ...table([["When", (r) => fmt(r.at)], ["Month", (r) => smMonthLabel(r.month.slice(0, 7))],
    ["Change", (r) => label[r.action] || r.action], [g.currency, (r) => `${r.old_rate === null ? "" : `${smRate(r.old_rate)} → `}${smRate(r.new_rate)}`],
    ["From month", (r) => (r.source_month ? smMonthLabel(r.source_month.slice(0, 7)) : "—")], ["By", (r) => r.actor || "—"], ["Remarks", (r) => r.remarks || "—"]],
    rows, "No changes recorded."));
}

// ------------------------------------------------------------------ page: Sales Access (administrators)
async function smAccessPage() {
  const [members, people] = await Promise.all([smRpc("sm_members_list"),
    api("/profiles?select=id,full_name,email,role,status&order=full_name")]);
  const reload = () => render();
  const setRole = async (uid, role, btn) => {
    btn.disabled = true;
    try { await smRpc("sm_member_set", { p_user: uid, p_role: role }); reload(); } catch (x) { erToast(x.message); btn.disabled = false; }
  };
  const roleOpts = Object.entries(SM_ROLE);
  const rows = members.map((m) => {
    const s = sel(m.role, roleOpts);
    s.addEventListener("change", () => setRole(m.user_id, s.value, s));
    return { ...m, s };
  });
  const candidates = people.filter((p) => p.status === "active" && p.role !== "admin" && !members.some((m) => m.user_id === p.id));
  const who = sel("", [["", "Choose an employee…"], ...candidates.map((p) => [p.id, `${p.full_name} (${p.email})`])]);
  const role = sel("viewer", roleOpts);
  const add = h("button", { class: "primary", text: "Give access" });
  add.addEventListener("click", () => { if (who.value) setRole(who.value, role.value, add); });
  return [h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Give access" })),
      h("div", { class: "er-toolbar" }, field("Employee", who), field("Role", role), add),
      h("p", { class: "hint", text: "Administrators always have full access. Viewers read; Editors also change customers and the C/R mapping; "
        + "Rate Managers also enter export rates (and, from Phase 3, resolve rate discrepancies)." })),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Users with access" })),
      ...table([["Name", (m) => m.full_name], ["E-mail", (m) => m.email], ["Role", (m) => m.s],
        ["Changed", (m) => `${erDate(m.updated_at)}${m.updated_by ? ` · ${m.updated_by}` : ""}`],
        ["", (m) => h("button", { class: "small danger", text: "Remove", onclick: (e) => setRole(m.user_id, null, e.currentTarget) })]],
        rows, "Nobody has been given access yet."))];
}

// ------------------------------------------------------------------ page: Baseline & Budget (Phase 2a, migration 7500)
let smPlanFy = null;
const smMoney = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 }));
const smIsNum = (s) => /^-?\d+(\.\d+)?(E-?\d+)?$/i.test(String(s ?? "").trim());
const smCellNum = (s) => { const t = String(s ?? "").trim(); return t === "" || t === "-" ? 0 : smIsNum(t) ? Math.round(Number(t) * 100) / 100 : NaN; };
// an Excel date serial (or "Jul-26" / "2026-07") -> "YYYY-MM"
function smCellMonth(s) {
  const t = String(s ?? "").trim();
  if (/^\d{5}(\.0+)?$/.test(t) && Number(t) > 36000 && Number(t) < 80000) {
    const d = new Date(Math.round((Number(t) - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  let m = /^(\d{4})-(\d{2})/.exec(t); if (m) return `${m[1]}-${m[2]}`;
  m = /^([A-Za-z]{3})[\s-]+(\d{2}|\d{4})$/.exec(t);
  if (m) { const i = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1].toLowerCase());
    if (i >= 0) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(i + 1).padStart(2, "0")}`; }
  return null;
}
const smIsTotal = (s) => /^total\b|\btotal$/i.test(String(s ?? "").trim());

// Budget sheet: one heading row with month dates (Jul .. Jun), country names in the first column of that row.
function smParseBudget(sheet) {
  const head = sheet.find((r) => r.cells.filter((c) => smCellMonth(c)).length >= 6);
  if (!head) throw new Error("No heading row with months (Jul .. Jun) was found.");
  const nameCol = head.cells.findIndex((c) => String(c ?? "").trim() !== "");
  const months = head.cells.map((c, i) => [i, smCellMonth(c)]).filter(([i, k]) => k && i !== nameCol);
  const rows = [];
  for (const r of sheet.filter((x) => x.no > head.no)) {
    const name = String(r.cells[nameCol] ?? "").trim();
    if (!name || smIsNum(name) || smIsTotal(name)) continue;
    const m = {};
    for (const [i, k] of months) { const v = smCellNum(r.cells[i]); if (Number.isNaN(v)) throw new Error(`Row ${r.no} (${name}): "${r.cells[i]}" is not a number.`); m[k] = v; }
    rows.push({ row: r.no, country: name, months: m });
  }
  if (!rows.length) throw new Error("The sheet has no country rows below the month headings.");
  return rows;
}
// Baseline sheet: country name, Budget, Actual (and Ach %) per row; a PKR block, then a "Foreign Currency Summary" block in USD.
function smParseBaseline(sheet) {
  const block = { pkr: new Map(), usd: new Map() };
  let cur = "pkr";
  for (const r of sheet) {
    const i = r.cells.findIndex((c) => String(c ?? "").trim() !== "" && !smIsNum(c));
    if (i < 0) continue;
    const name = String(r.cells[i]).trim();
    if (/foreign currency/i.test(name)) { cur = "usd"; continue; }
    if (smIsTotal(name) || /^(budget|actual|ach)/i.test(name)) continue;
    const b = smCellNum(r.cells[i + 1]), a = smCellNum(r.cells[i + 2]);
    if (Number.isNaN(b) || Number.isNaN(a) || String(r.cells[i + 1] ?? "").trim() === "" && String(r.cells[i + 2] ?? "").trim() === "") continue;
    if (block[cur].has(name.toLowerCase())) throw new Error(`Row ${r.no}: "${name}" appears twice in the ${cur.toUpperCase()} block.`);
    block[cur].set(name.toLowerCase(), { row: r.no, name, b, a });
  }
  if (!block.usd.size) throw new Error('No "Foreign Currency Summary" (USD) block was found.');
  const names = new Set([...block.pkr.keys(), ...block.usd.keys()]);
  return [...names].map((k) => { const p = block.pkr.get(k), u = block.usd.get(k);
    return { row: (u || p).row, country: (u || p).name, budget_usd: u ? u.b : 0, actual_usd: u ? u.a : 0, budget_pkr: p ? p.b : 0, actual_pkr: p ? p.a : 0,
      missing: !p ? "PKR" : !u ? "USD" : null }; });
}

function smPlanImport(kind, fy, cutover, pkrRate, reload) {
  const file = h("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const err = h("div", { class: "error", role: "alert" }), out = h("div", {});
  const check = h("button", { class: "primary", text: "Check file" });
  const periodTo = new Date(Date.parse(`${cutover}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const hint = kind === "budget"
    ? `Monthly budget in USD: one heading row with the months (Jul .. Jun) and the country names in the first column. PKR = USD × ${pkrRate}. Replaces the current budget for this financial year.`
    : `Year-to-date per country up to ${erDate(periodTo)} (SAP data starts ${erDate(cutover)}): country, Budget, Actual in PKR, then the "Foreign Currency Summary" block in USD. Replaces the current baseline.`;
  const close = erModal(kind === "budget" ? "Upload budget" : "Upload baseline (opening actuals)", h("p", { class: "hint", text: hint }),
    field("Excel file (.xlsx)", file), err, h("div", { class: "actions" }, check), out);
  check.addEventListener("click", async () => {
    err.textContent = ""; out.replaceChildren();
    const f = file.files && file.files[0];
    if (!f) { err.textContent = "Choose the Excel file."; return; }
    if (!/\.xlsx$/i.test(f.name) || f.size > SM_UPLOAD_MAX_BYTES) { err.textContent = "The file must be an .xlsx workbook of at most 4 MB."; return; }
    check.disabled = true; check.textContent = "Checking…";
    try {
      const sheet = await erReadFirstSheet(f);
      const parsed = kind === "budget" ? smParseBudget(sheet) : smParseBaseline(sheet);
      const sha = await smSha256(f);
      const args = kind === "budget" ? { p_rows: parsed, p_fy: fy, p_file: f.name, p_sha256: sha }
        : { p_rows: parsed.map(({ missing, ...x }) => x), p_fy: fy, p_period_to: periodTo, p_file: f.name, p_sha256: sha };
      const rpc = kind === "budget" ? "sm_budget_import" : "sm_baseline_import";
      const plan = await smRpc(rpc, { ...args, p_apply: false });
      const blocked = plan.unknown.length + plan.invalid.length > 0;
      const warn = kind === "budget" ? [] : parsed.filter((x) => x.missing).map((x) => `${x.country} (no ${x.missing} row)`)
        .concat(plan.rows.filter((x) => x.budget_usd && Math.abs(x.budget_pkr / x.budget_usd / pkrRate - 1) > 0.02)
          .map((x) => `${x.file_name}: PKR budget ${smMoney(x.budget_pkr)} = ${smRate(x.budget_pkr / x.budget_usd, 2)} per USD`));
      const apply = h("button", { class: "primary", text: `Replace with ${erNum(plan.rows.length)} countries`, disabled: blocked });
      apply.addEventListener("click", async () => {
        apply.disabled = true; apply.textContent = "Importing…";
        try { const res = await smRpc(rpc, { ...args, p_apply: true }); close(); erToast(`${erNum(res.added)} countries imported.`); reload(); }
        catch (x) { err.textContent = x.message; apply.disabled = false; apply.textContent = "Import"; }
      });
      const summary = kind === "budget"
        ? `${erNum(plan.rows.length)} countries, total USD ${smMoney(plan.total_usd)} (PKR ${smMoney(plan.total_usd * plan.pkr_rate)}).`
        : `${erNum(plan.rows.length)} countries. Budget USD ${smMoney(plan.totals.budget_usd)}, Actual USD ${smMoney(plan.totals.actual_usd)}; `
          + `Budget PKR ${smMoney(plan.totals.budget_pkr)}, Actual PKR ${smMoney(plan.totals.actual_pkr)}.`;
      out.replaceChildren(h("section", { class: "card" }, h("p", { text: summary }),
        smPlanList("Name in file → country", plan.rows.filter((x) => x.file_name.trim() !== x.country), (x) => `${x.file_name.trim()} → ${x.country}`),
        smPlanList("Unknown country (add it or an alias first)", plan.unknown, (x) => `row ${x.row}: ${x.country}`, "bad"),
        smPlanList("Invalid rows", plan.invalid, (x) => `row ${x.row}: ${x.country} – ${x.why}`, "bad"),
        smPlanList("Check before importing", warn, (x) => x, "warn"),
        kind === "budget" ? smPlanList("Skipped (all months 0)", plan.skipped_zero, (x) => x) : null,
        h("div", { class: "actions" }, apply)));
    } catch (x) { err.textContent = x.message; } finally { check.disabled = false; check.textContent = "Check file"; }
  });
}

// Budget exchange rates (migration 8100): PKR per 1 unit for the financial year, kept by Finance. Used by the Export
// Sales management e-mail for budget PKR and for non-USD invoices in USD (e.g. EUR x EUR rate / USD rate).
function smBudgetRatesCard(br, reload) {
  const edit = (r) => {
    const cur = inp(r ? r.currency : "", { maxlength: 3, disabled: !!r, placeholder: "e.g. EUR" });
    const rate = inp(r ? String(r.rate_pkr) : "", { inputmode: "decimal", placeholder: "PKR per 1 unit" }), reason = inp("", { maxlength: 300 });
    const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save" });
    const close = erModal(r ? `Budget rate ${r.currency} · ${br.fy_label}` : `Add a budget rate · ${br.fy_label}`,
      h("div", { class: "grid-2" }, field("Currency", cur), field("PKR per 1 unit", rate), field("Reason (optional)", reason)),
      h("p", { class: "hint", text: "Changes apply to the next Export Sales e-mail. Every change is kept in the history." }), err, h("div", { class: "actions" }, ok));
    ok.addEventListener("click", async () => {
      err.textContent = ""; ok.disabled = true;
      try {
        const res = await smRpc("sm_budget_rate_set", { p_fy: br.fy, p_currency: cur.value, p_rate: Number(rate.value.replace(/,/g, "")), p_reason: reason.value.trim() || null });
        close(); erToast(res === "unchanged" ? "Nothing changed." : "Budget rate saved."); reload();
      } catch (x) { err.textContent = x.message; ok.disabled = false; }
    });
  };
  const cols = [["Currency", (r) => h("strong", { text: r.currency })], ["PKR per 1 unit", (r) => smRate(r.rate_pkr, 2)],
    ["USD per 1 unit", (r) => (r.usd_per_unit === null ? "—" : smRate(r.usd_per_unit, 4))],
    ["Changed", (r) => (r.updated_by ? `${fmt(r.updated_at)} by ${r.updated_by}` : fmt(r.updated_at))]];
  if (smCtx.can_rates) cols.push(["", (r) => h("button", { class: "secondary", text: "Change", onclick: () => edit(r) })]);
  return h("section", { class: "card" }, h("h3", { text: `Budget exchange rates · ${br.fy_label}` }),
    h("p", { class: "hint", text: "Used for budget PKR and to convert non-USD invoices to USD in the Export Sales e-mail (cross rate via USD). "
      + "Actual PKR always uses the SAP exchange rate of the invoice." }),
    ...table(cols, br.rates, "No budget rates for this financial year."),
    smCtx.can_rates ? h("div", { class: "actions" }, h("button", { class: "secondary", text: "Add currency", onclick: () => edit(null) })) : null);
}

async function smPlanPage() {
  await smContext();
  if (smPlanFy === null) smPlanFy = smCtx.fy_current;
  const fySel = sel(String(smPlanFy), (smCtx.fy_list || []).map((f) => [String(f.fy), f.label]));
  const out = h("div", {});
  let v = null;
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    v = await smRpc("sm_plan_view", { p_fy: smPlanFy });
    const keys = SM_MONTHS.map((_, i) => smMonthKey(smPlanFy, i));
    const src = (b) => (b ? `${b.file_name} · imported ${fmt(b.imported_at)}${b.imported_by ? ` by ${b.imported_by}` : ""}` : "Not imported yet.");
    const bt = v.budget.reduce((s, r) => s + Number(r.total_usd), 0);
    const mt = (k) => v.budget.reduce((s, r) => s + Number(r.months[k] || 0), 0);
    const tb = (f) => v.baseline.reduce((s, r) => s + Number(r[f]), 0);
    const budgetCols = [["Country", (r) => h("div", {}, h("strong", { text: r.country }), r.file_name.trim() !== r.country ? h("div", { class: "muted", text: `file: ${r.file_name.trim()}` }) : null)],
      ...keys.map((k) => [smMonthLabel(k), (r) => (r.months[k] ? smMoney(r.months[k]) : "—")]), ["Total USD", (r) => h("strong", { text: smMoney(r.total_usd) })]];
    const budgetRows = v.budget.length ? [...v.budget, { country: "Total", file_name: "Total", months: Object.fromEntries(keys.map((k) => [k, mt(k)])), total_usd: bt }] : [];
    const baseCols = [["Country", (r) => h("div", {}, h("strong", { text: r.country }), r.file_name && r.file_name.trim() !== r.country ? h("div", { class: "muted", text: `file: ${r.file_name.trim()}` }) : null)],
      ["Budget USD", (r) => smMoney(r.budget_usd)], ["Actual USD", (r) => smMoney(r.actual_usd)],
      ["Ach %", (r) => (Number(r.budget_usd) ? `${(r.actual_usd / r.budget_usd * 100).toFixed(1)}%` : "—")],
      ["Budget PKR", (r) => smMoney(r.budget_pkr)], ["Actual PKR", (r) => smMoney(r.actual_pkr)]];
    const baseRows = v.baseline.length ? [...v.baseline, { country: "Total", budget_usd: tb("budget_usd"), actual_usd: tb("actual_usd"), budget_pkr: tb("budget_pkr"), actual_pkr: tb("actual_pkr") }] : [];
    const periodTo = v.baseline[0] ? v.baseline[0].period_to : null;
    const br = await smRpc("sm_budget_rates_list", { p_fy: smPlanFy });
    out.replaceChildren(
      h("div", { class: "grid kpis" }, erKpi("Budget FY (USD)", smMoney(bt)), erKpi("Baseline actual (USD)", smMoney(tb("actual_usd"))),
        erKpi("SAP actuals from", erDate(v.cutover)), erKpi("Budget PKR rate", String(v.pkr_rate))),
      smBudgetRatesCard(br, load),
      h("section", { class: "card" }, h("h3", { text: `Opening actuals (baseline)${periodTo ? ` up to ${erDate(periodTo)}` : ""}` }),
        h("p", { class: "hint", text: src(v.baseline_batch) }), ...table(baseCols, baseRows, "No baseline for this financial year.")),
      h("section", { class: "card" }, h("h3", { text: "Monthly budget (USD)" }), h("p", { class: "hint", text: src(v.budget_batch) }),
        ...table(budgetCols, budgetRows, "No budget for this financial year.")),
      v.aliases.length ? h("section", { class: "card" }, h("h3", { text: "Names in files that report under a country" }),
        ...table([["Name in file", (a) => a.alias], ["Country", (a) => a.country]], v.aliases, "")) : null);
  }
  fySel.addEventListener("change", () => { smPlanFy = Number(fySel.value); load(); });
  await load();
  const up = (kind) => smPlanImport(kind, smPlanFy, v.cutover, Number(v.pkr_rate), load);
  return { actions: [smExcelBtn("Baseline and Budget"), ...(smCtx.is_admin ? [h("button", { class: "secondary", text: "Upload baseline", onclick: () => up("baseline") }),
      h("button", { class: "primary", text: "Upload budget", onclick: () => up("budget") })] : [])],
    content: [h("section", { class: "card" }, h("div", { class: "er-toolbar" }, field("Financial year", fySel)),
      h("p", { class: "hint", text: "Before SAP data starts, actuals come from the baseline file (one year-to-date figure per country). From that date on, "
        + "actuals come from SAP (Phase 2b). Budget is monthly per country, in USD; PKR uses the budget rate." })), out] };
}

// ------------------------------------------------------------------ page: Export Sales (Phase 2b, migration 7600)
const SM_RUN = { queued: ["Queued", "info"], running: ["Running", "info"], succeeded: ["Succeeded", "ok"],
                 succeeded_with_warnings: ["Succeeded with warnings", "warn"], failed: ["Failed", "bad"], cancelled: ["Cancelled", ""] };
const SM_LINE = { present: ["In SAP", "ok"], missing_from_sap: ["Missing from SAP", "bad"] };
const SM_KNA1 = { pending: "—", not_needed: "Not needed", requested: "Requested", succeeded: "Done", failed: "Failed (warning)" };
const SM_STEP = { runner: "Picked up by the runner", sap_login: "SAP login", open_tcode: "ZSDCY with variant", enter_dates: "Created On dates",
                  execute: "Execute (F8)", report_ready: "Report shown", export: "Spreadsheet export", validate: "Column check",
                  upload: "Lines sent to PharmEvo Hub", customers: "Customer check", kna1: "SE16 KNA1", apply: "Applied in PharmEvo Hub" };
let smEsState = "present", smEsQuery = "", smEsFrom = "", smEsTo = "", smEsRun = null, smEsPage = 0;
const smEsBadge = (map, s) => { const [t, c] = map[s] || [s || "—", ""]; return h("span", { class: `badge ${c}`, text: t }); };
const smNum = (n, d = 2) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d }));

async function smEsRunDetail(runId) {
  const d = await smRpc("sm_es_run_detail", { p_run: runId });
  const steps = table([["Step", (s) => SM_STEP[s.step] || s.step], ["State", (s) => h("span", { class: `badge ${{ done: "ok", failed: "bad",
      warning: "warn", running: "info" }[s.state] || ""}`, text: s.state })], ["Detail", (s) => s.detail || "—"], ["Time", (s) => fmt(s.updated_at)]],
    d.steps, "No steps recorded.");
  erModal(`Export Sales load · ${erDate(d.window_from)} – ${erDate(d.window_to)}`,
    h("p", {}, smEsBadge(SM_RUN, d.status), d.sap_user ? h("span", { class: "muted", text: `  SAP user ${d.sap_user}` }) : null),
    d.error_detail ? h("div", { class: "notice bad", text: d.error_detail }) : null,
    ...(d.warnings || []).map((w) => h("div", { class: "notice warn", text: w })),
    erDl([["Started", fmt(d.started_at || d.resolved_at)], ["Finished", fmt(d.finished_at)],
      ["From SAP", `${erNum(d.sap_invoices)} invoice(s), ${erNum(d.sap_lines)} line(s)`], ["New invoices", erNum(d.inserted)], ["Changed", erNum(d.changed)], ["Unchanged", erNum(d.unchanged)],
      ["Missing from SAP", erNum(d.missing)], ["Back in SAP", erNum(d.reappeared)], ["New customers", erNum(d.new_customers)],
      ["SE16 KNA1", `${SM_KNA1[d.kna1_status] || d.kna1_status}${d.kna1_requested ? ` (${erNum(d.kna1_requested)} code(s))` : ""}`
        + (d.kna1_detail ? ` - ${d.kna1_detail}` : "")],
      ["Customers completed / not found", `${erNum(d.customers_completed)} / ${erNum(d.customers_not_found)}`]]),
    h("h4", { text: "Steps" }), ...steps);
}

const SM_FIELD = { billing_date: "Billing date", po_number: "PO number", sold_to: "Sold-to", ship_to: "Ship-to", sdp_name: "SDP name",
                   currency: "Currency", exch_rate: "SAP rate", lines: "Lines", qty: "Quantity", value: "Bill Total Value",
                   lines_content: "Line details" };
async function smEsInvoiceDetail(inv) {
  const d = await smRpc("sm_es_invoice_detail", { p_invoice: inv.id });
  const i = d.invoice;
  const kind = { changed: "Changed in SAP", missing_from_sap: "No longer returned by SAP", reappeared: "Returned by SAP again" };
  const lineCols = [["#", (l) => l.line_no], ["Material", (l) => h("div", {}, smCode(l.material), h("div", { class: "muted", text: l.material_name || "" }))],
    ["Batch", (l) => l.batch || "—"], ["Qty", (l) => smNum(l.billing_qty, 3)], ["Net price", (l) => smNum(l.net_price, 6)],
    ["Bill Total Value", (l) => smNum(l.bill_total_value)],
    ["Item category", (l) => h("div", {}, l.item_category || "—", h("div", { class: "muted", text: l.item_category_name || "" }))]];
  const fields = (f) => Object.entries(f || {}).map(([k, [a, b]]) => (k === "lines_content" ? "line details changed"
    : `${SM_FIELD[k] || k}: ${a ?? "—"} → ${b ?? "—"}`)).join("; ") || "—";
  erModal(`Invoice ${i.billing_doc} · ${erDate(i.billing_date)}`,
    h("p", {}, smEsBadge(SM_LINE, i.sap_state)),
    erDl([["Sold-to", `${i.sold_to || "—"}  ${inv.country ? `(${inv.country})` : ""}`], ["Ship-to", i.ship_to || "—"], ["SDP name", i.sdp_name || "—"],
      ["PO number", i.po_number || "—"], ["Currency / SAP rate", `${i.currency || "—"} / ${i.exch_rate_text || "—"}`],
      ["Lines", erNum(i.line_count)], ["Quantity", smNum(i.total_qty, 3)], ["Bill Total Value", smNum(i.total_value)]]),
    h("h4", { text: "Lines" }), ...table(lineCols, d.lines, "No lines."),
    h("h4", { text: "History" }), ...table([["When", (r) => fmt(r.at)], ["What", (r) => kind[r.kind] || r.kind], ["Changes", (r) => fields(r.fields)],
      ["Lines before", (r) => (r.old_lines ? `${r.old_lines.length} line(s), value ${smNum(r.old_lines.reduce((t, l) => t + Number(l.bill_total_value || 0), 0))}` : "—")]],
      d.history, "No changes since the invoice was first loaded."));
}

async function smEsInvoicesView() {
  await smContext();
  const PAGE = 100;
  const sum = await smRpc("sm_es_summary");
  const runsOut = h("div", {}), out = h("div", {}), totals = h("div", { class: "muted" }), pager = h("div", { class: "actions er-pager" });
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Invoice state" });
  const search = h("input", { type: "search", value: smEsQuery, placeholder: "Search invoice (billing document), customer code, name, material or PO",
    "aria-label": "Search invoices" });
  const from = inp(smEsFrom, { type: "date", "aria-label": "Billing date from" }), to = inp(smEsTo, { type: "date", "aria-label": "Billing date to" });
  const runNote = h("div", {});
  let debounce = 0;
  const setSeg = () => { for (const b of seg.children) b.classList.toggle("on", b.dataset.v === smEsState); };
  async function loadRuns() {
    const runs = await smRpc("sm_es_runs", { p_limit: 30 });
    runsOut.replaceChildren(...table([["Run", (r) => h("div", {}, fmt(r.resolved_at), h("div", { class: "muted", text: r.kind === "scheduled" ? "Daily schedule" : "Run Now" }))],
      ["Window (Created On)", (r) => `${erDate(r.window_from)} – ${erDate(r.window_to)}`], ["Status", (r) => smEsBadge(SM_RUN, r.status)],
      ["Invoices / lines", (r) => (r.sap_invoices === null || r.sap_invoices === undefined ? erNum(r.sap_lines)
        : `${erNum(r.sap_invoices)} / ${erNum(r.sap_lines)}`)], ["New", (r) => erNum(r.inserted)], ["Changed", (r) => erNum(r.changed)],
      ["Missing", (r) => erNum(r.missing)], ["New customers", (r) => erNum(r.new_customers)], ["KNA1", (r) => SM_KNA1[r.kna1_status] || r.kna1_status],
      ["Note", (r) => { const t = r.error_detail || (r.warnings || [])[0] || ""; if (!t) return "—";
        return h("span", { title: t, text: t.length > 60 ? `${t.slice(0, 57)}…` : t }); }],
      ["", (r) => h("div", { class: "actions" }, h("button", { class: "small secondary", text: "Details", onclick: () => smEsRunDetail(r.run_id) }),
        /^succeeded/.test(r.status) && r.sap_lines ? h("button", { class: "small secondary", text: "Invoices", onclick: () => { smEsRun = r; smEsState = "all"; smEsPage = 0; setSeg(); loadLines(); } }) : null)]],
      runs, "No load has run yet. The task runs daily at 00:00 (Asia/Karachi) or with Run Now."));
  }
  async function loadLines() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    runNote.replaceChildren(smEsRun ? h("div", { class: "notice info" }, `Showing invoices new, changed or missing in the load of ${fmt(smEsRun.resolved_at)}. `,
      h("button", { class: "small secondary", text: "Show all invoices", onclick: () => { smEsRun = null; smEsPage = 0; loadLines(); } })) : "");
    const res = await smRpc("sm_es_invoices", { p_query: smEsQuery || null, p_state: smEsState, p_from: smEsFrom || null, p_to: smEsTo || null,
      p_run: smEsRun ? smEsRun.run_id : null, p_limit: PAGE, p_offset: smEsPage * PAGE });
    const cols = [["Billing date", (l) => erDate(l.billing_date)], ["Invoice", (l) => smCode(l.billing_doc)],
      ["Sold-to", (l) => h("div", {}, smCode(l.sold_to), h("div", { class: "muted", text: l.country || "Unassigned" }))],
      ["Ship-to", (l) => smCode(l.ship_to)], ["SDP name", (l) => l.sdp_name || "—"], ["PO number", (l) => l.po_number || "—"],
      ["Lines", (l) => erNum(l.line_count)], ["Cur", (l) => l.currency || "—"], ["Qty", (l) => smNum(l.total_qty, 3)],
      ["Bill Total Value", (l) => h("strong", { text: smNum(l.total_value) })], ["SAP rate", (l) => l.exch_rate || "—"],
      ["State", (l) => smEsBadge(SM_LINE, l.sap_state)],
      ["", (l) => h("button", { class: "small secondary", text: l.changes ? `Lines · history (${l.changes})` : "Lines", onclick: () => smEsInvoiceDetail(l) })]];
    out.replaceChildren(...table(cols, res.rows, smEsQuery || smEsFrom || smEsTo ? "No invoices match the filter." : "No invoices yet."));
    totals.replaceChildren(...(res.totals.length ? res.totals.map((t) => h("span", { class: "badge", text:
      `${t.currency || "no currency"}: ${erNum(t.invoices)} invoice(s), ${erNum(t.lines)} line(s), value ${smNum(t.value)}` })) : []));
    const a = res.total ? smEsPage * PAGE + 1 : 0, b = Math.min(res.total, (smEsPage + 1) * PAGE);
    pager.replaceChildren(h("span", { class: "muted", text: `${erNum(a)}-${erNum(b)} of ${erNum(res.total)}` }),
      h("button", { class: "small secondary", text: "Previous", disabled: smEsPage === 0, onclick: () => { smEsPage--; loadLines(); } }),
      h("button", { class: "small secondary", text: "Next", disabled: b >= res.total, onclick: () => { smEsPage++; loadLines(); } }));
  }
  for (const [v, t] of [["present", "In SAP"], ["missing_from_sap", "Missing from SAP"], ["all", "All"]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { smEsState = v; smEsPage = 0; setSeg(); loadLines(); } }));
  }
  setSeg();
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { smEsQuery = search.value.trim(); smEsPage = 0; loadLines(); }, 300); });
  for (const [el, set] of [[from, (v) => { smEsFrom = v; }], [to, (v) => { smEsTo = v; }]]) {
    el.addEventListener("change", () => { set(el.value); smEsPage = 0; loadLines(); });
  }
  await Promise.all([loadRuns(), loadLines()]);
  const last = sum.last_run, task = sum.task;
  return { actions: [h("button", { class: "secondary", text: "Refresh", onclick: () => { loadRuns(); loadLines(); } })], content: [
    h("div", { class: "kpis" },
      erKpi("Load window up to", erDate(sum.window.window_to), `From ${erDate(sum.window.window_from)} (SAP Created On)`),
      erKpi("Invoices in SAP", erNum(sum.invoices_present), `${erNum(sum.lines_present)} line(s)`),
      erKpi("Missing from SAP", erNum(sum.invoices_missing), "Invoices kept, never deleted", sum.invoices_missing ? "warn" : null),
      erKpi("Customers waiting / not found", `${erNum(sum.customers_pending)} / ${erNum(sum.customers_not_found)}`, "See Customer Master",
        sum.customers_pending || sum.customers_not_found ? "warn" : null),
      erKpi("Last load", last ? ({ succeeded_with_warnings: "Warnings" }[last.status] || (SM_RUN[last.status] || [last.status])[0]) : "None yet", last ? fmt(last.resolved_at) : (task ? schedText(task.schedule) : "Task not created yet"),
        last && last.status === "failed" ? "bad" : last && last.status === "succeeded_with_warnings" ? "warn" : null)),
    h("section", { class: "card" }, h("h3", { text: "Daily SAP loads (ZSDCY /EXP SALES ALL)" }),
      h("p", { class: "hint", text: "Each load re-reads the whole window from SAP, so edits and cancellations made in SAP are picked up. "
        + "Invoices (Billing Document = the key) are applied only when the whole load succeeded; a changed invoice gets its lines replaced as a whole; new customer codes are looked up in SE16 KNA1 in the same SAP session." }),
      runsOut),
    h("section", { class: "card" }, h("h3", { text: "Export sales invoices (SAP actuals)" }),
      h("div", { class: "er-toolbar" }, seg, search, field("Billing date from", from), field("to", to)), runNote, totals, out, pager)] };
}

// Two tabs (migration 8700): "Invoices & loads" (Phase 2b) and "Rate differences" (SAP Net Price vs approved Export Rate).
let smEsTab = "invoices";
async function smExportSalesPage() {
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Export Sales view" });
  for (const [v, t] of [["invoices", "Invoices & loads"], ["rates", "Rate differences"]]) {
    seg.append(h("button", { type: "button", class: `small secondary${smEsTab === v ? " on" : ""}`, "data-v": v, text: t,
      onclick: () => { if (smEsTab !== v) { smEsTab = v; render(); } } }));
  }
  const out = await (smEsTab === "rates" ? smRateDiffView() : smEsInvoicesView());
  return { actions: out.actions, content: [h("div", { class: "er-toolbar" }, seg), ...out.content] };
}

// ------------------------------------------------------------------ Rate differences (tab of Export Sales, migration 17300)
const SM_RD = { open: ["Open", "warn"], resolved_bah: ["Hub rate", "ok"], resolved_sap: ["SAP rate", "ok"], closed: ["Closed", ""] };
let smRdFilter = "open";
async function smRateDiffView() {
  await smContext();
  const out = h("div", {}), kpis = h("div", { class: "kpis" }), alertLine = h("div", { class: "muted" });
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Rate difference filter" });
  const setSeg = () => { for (const b of seg.children) b.classList.toggle("on", b.dataset.v === smRdFilter); };
  let canDecide = false, rows = [];
  const twoPrices = (d) => rows.some((x) => x.id !== d.id && x.kind === "no_rate" && x.status === "open" && x.customer_code === d.customer_code
    && x.material_code === d.material_code && x.currency === d.currency && x.month === d.month);
  function decide(d, reload) {
    const choice = h("select", { "aria-label": "Rate to use" }, [["", "Pick…"], ["bah", "Hub rate"], ["sap", "SAP rate"]]
      .map(([v, t]) => h("option", { value: v, text: t, selected: (d.status === "resolved_bah" && v === "bah") || (d.status === "resolved_sap" && v === "sap") })));
    const remark = h("input", { type: "text", maxlength: "300", value: d.remark || "", placeholder: "Remark (optional)", "aria-label": "Remark" });
    const save = h("button", { class: "small primary", text: "Save" });
    save.addEventListener("click", async () => {
      if (!choice.value) { erToast("Pick Hub rate or SAP rate."); return; }
      save.disabled = true;
      try {
        const r = await smRpc("sm_rate_diff_decide", { p_id: d.id, p_choice: choice.value, p_remark: remark.value.trim() || null });
        erToast(r.outcome === "unchanged" ? "Nothing changed." : "Saved - used from the next Export Sales run.");
        reload();
      } catch (e) { erToast(e.message); save.disabled = false; }
    });
    return h("div", { class: "actions sm-rd-decide" }, choice, remark, save);
  }
  function decision(d) {
    if (d.status === "closed") return h("span", { class: "muted", text: d.closed_reason || "Closed" });
    if (d.kind === "no_rate") return smCtx.can_rates
      ? h("button", { class: "small primary", text: "Add to approved list", onclick: () => smRateAddForm(d, twoPrices(d), load) })
      : h("span", { class: "muted", text: "A Rate Manager adds the approved rate" });
    const who = d.decided_at ? h("div", { class: "muted", text: `${d.decided_by || "—"} · ${fmt(d.decided_at)}${d.remark ? ` · ${d.remark}` : ""}` }) : null;
    return canDecide ? h("div", {}, decide(d, load), who) : h("div", {}, smEsBadge(SM_RD, d.status), who);
  }
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const res = await smRpc("sm_rate_diff_list", { p_filter: smRdFilter });
    const c = res.counts || {};
    rows = res.rows || [];
    kpis.replaceChildren(
      erKpi("Open differences", erNum(c.open), "SAP price ≠ approved Hub rate", c.open ? "warn" : null),
      erKpi("No approved rate", erNum(c.no_rate), "Close when the rate is entered", c.no_rate ? "warn" : null),
      erKpi("Decided", erNum(c.resolved), "Hub rate or SAP rate picked"),
      erKpi("Closed", erNum(c.closed), "Rate changed or no longer in SAP"));
    const a = res.alert || {};
    alertLine.replaceChildren(`Alert e-mail for new items: ${a.enabled === false ? "off" : `to ${(a.to || []).join(", ") || "—"}`}`
      + `${(a.cc || []).length ? `, cc ${a.cc.join(", ")}` : ""} (task assignees in BCC). `,
      res.is_admin ? h("button", { class: "small secondary", text: "Change", onclick: () => smRateAlertForm(a, load) }) : "");
    canDecide = !!res.can_decide;
    const cols = [["Month", (d) => smMonthLabel(d.month)],
      ["Customer", (d) => h("div", {}, d.customer_name || d.customer_code, h("div", { class: "muted" }, smCode(d.customer_code), d.country ? ` · ${d.country}` : ""))],
      ["Material", (d) => h("div", {}, d.material_name || d.material_code, h("div", { class: "muted" }, smCode(d.material_code)))],
      ["Cur", (d) => d.currency], ["Qty", (d) => smNum(d.qty, 3)],
      ["SAP rate", (d) => smRate(d.sap_rate, 6)], ["Hub rate", (d) => smRate(d.bah_rate, 6)],
      ["SAP value", (d) => smNum(d.sap_value)], ["Hub value", (d) => smNum(d.bah_value)],
      ["Difference", (d) => (d.bah_value === null || d.bah_value === undefined ? "—"
        : h("strong", { text: smNum(Number(d.sap_value) - Number(d.bah_value)) }))],
      ["Invoices", (d) => h("span", { class: "mono", title: (d.billing_docs || []).join(", "),
        text: (d.billing_docs || []).length > 2 ? `${d.billing_docs.slice(0, 2).join(", ")} +${d.billing_docs.length - 2}` : (d.billing_docs || []).join(", ") || "—" })],
      ["Status", (d) => (d.kind === "no_rate" && d.status === "open" ? h("span", { class: "badge warn", text: "No approved rate" }) : smEsBadge(SM_RD, d.status))],
      [canDecide ? "Decision" : "Decided", decision],
      ["", (d) => (d.kind === "difference" ? h("button", { class: "small secondary", text: "History", onclick: () => smRateDiffHistory(d) }) : null)]];
    out.replaceChildren(...table(cols, res.rows, { open: "No open rate differences.", no_rate: "Every SAP line has an approved rate.",
      resolved: "No decisions yet.", closed: "Nothing closed yet.", all: "No rate differences recorded yet." }[smRdFilter]));
  }
  for (const [v, t] of [["open", "Open differences"], ["no_rate", "No approved rate"], ["resolved", "Decided"], ["closed", "Closed"], ["all", "All"]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { smRdFilter = v; setSeg(); load(); } }));
  }
  setSeg();
  await load();
  return { actions: [h("button", { class: "secondary", text: "Refresh", onclick: load })], content: [kpis,
    h("section", { class: "card" }, h("h3", { text: "SAP price vs approved Hub rate" }),
      h("p", { class: "hint", text: "Checked after every successful Export Sales load: each SAP line's Net Price against the approved rate in Export Rates Management "
        + "(customer + material + currency + month). Free-of-charge and PKR lines are not compared. Until a rate is picked the report uses the SAP value; "
        + "a decision is used from the next run and is not alerted again. A changed approved rate starts the check again." }),
      alertLine, h("div", { class: "er-toolbar" }, seg), out)] };
}

// Adds the rate of one "No approved rate" item to Export Rates Management (migration 17400); starts with the SAP price.
function smRateAddForm(d, twoPrices, reload) {
  const rate = inp(d.sap_rate, { type: "number", step: "0.000001", min: "0" });
  const remark = inp("", { maxlength: 300, placeholder: "Approval reference or reason" });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Add to approved list" });
  const close = erModal("Add to approved list",
    h("p", {}, h("strong", { text: d.material_name || d.material_code }), h("br"), `${smCode(d.material_code)} · ${d.customer_name || ""} (${smCode(d.customer_code)}) · ${smMonthLabel(d.month)}`),
    h("div", { class: "grid-2" }, field(`Approved rate per unit (${d.currency})`, rate), field("Remarks (optional)", remark)),
    h("p", { class: "hint", text: `SAP price: ${d.currency} ${smRate(d.sap_rate, 6)}. Later empty months of the financial year get the same rate.`
      + (twoPrices ? " SAP has more than one price for this material in this month: the other one will show as a difference." : "") }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = "";
    if (!(Number(rate.value) > 0)) { err.textContent = "Enter the rate."; return; }
    ok.disabled = true;
    try {
      const r = await smRpc("sm_rate_diff_add_rate", { p_id: d.id, p_rate: Number(rate.value), p_remark: remark.value.trim() || null });
      close();
      erToast(r.differences ? "Rate added. A SAP price differs from it: see Open differences." : "Rate added to the approved list.");
      reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

async function smRateDiffHistory(d) {
  const rows = await smRpc("sm_rate_diff_history", { p_id: d.id });
  erModal(`History · ${d.customer_name || d.customer_code} · ${d.material_name || d.material_code} · ${smMonthLabel(d.month)}`,
    ...table([["When", (r) => fmt(r.at)], ["Who", (r) => r.actor || "—"], ["From", (r) => (SM_RD[r.old_status] || [r.old_status || "—"])[0]],
      ["To", (r) => (SM_RD[r.new_status] || [r.new_status])[0]], ["Remark", (r) => r.remark || "—"]], rows, "No decision yet."));
}

function smRateAlertForm(a, reload) {
  const on = h("input", { type: "checkbox", checked: a.enabled !== false, "aria-label": "Send the alert" });
  const to = inp((a.to || []).join(", "), { "aria-label": "To" }), cc = inp((a.cc || []).join(", "), { "aria-label": "CC" });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save" });
  const split = (s) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const close = erModal("Rate difference alert e-mail", h("p", { class: "hint", text: "Sent from the own mailbox of the employee whose load it is, after a load that finds NEW open differences or lines without an approved rate. "
      + "The Export Sales task's assignees are added in BCC automatically." }),
    h("label", { class: "check" }, on, " Send the alert"), field("To", to), field("CC", cc), err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    try {
      await smRpc("sm_rate_alert_settings_set", { p_enabled: on.checked, p_to: split(to.value), p_cc: split(cc.value) });
      close(); erToast("Alert recipients saved."); reload();
    } catch (e) { err.textContent = e.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ menu (me.sm_access set at sign-in)
// Master data and Business operations entries, placed by buildNav (app.js). Sales Access is a tab of the
// administrators' User & Access Management page (admin_ops.js); its view stays admin-only (SM_ADMIN_VIEWS).
// ------------------------------------------------------------------ Countries -> Cluster (tab of Country Mapping)
async function smCountryClusterView() {
  await smContext();
  const search = h("input", { type: "search", placeholder: "Search country, cluster code or name", "aria-label": "Search countries" });
  const all = h("input", { type: "checkbox", "aria-label": "Show every country" });
  const out = h("div", {});
  let debounce = 0, clusters = [];
  const refresh = () => render();
  async function load() {
    const rows = await smRpc("sm_country_clusters_list", { p_query: search.value.trim() || null, p_all: all.checked });
    out.replaceChildren(...table([["Country", (c) => c.country_name],
      ["Cluster", (c) => (c.cluster_code ? `${c.cluster_code} · ${c.cluster_name}` : h("span", { class: "muted", text: "No cluster" }))],
      ["C/R codes", (c) => c.cr_codes || "—"], ["Customers", (c) => erNum(c.customers)],
      ["", (c) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => smHistory("country", c.country_name, `History: ${c.country_name}`) }),
        smCtx.can_edit ? h("button", { class: "small secondary", text: "Change cluster", onclick: () => smCountryClusterForm(c, clusters, refresh) }) : null)]],
      rows, search.value.trim() ? "No countries match the search." : "No countries in use yet."));
  }
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(load, 300); });
  all.addEventListener("change", load);
  clusters = (await smRpc("sm_clusters_list")).filter((k) => k.active);
  await load();
  return { actions: [], content: [h("section", { class: "card" },
    h("p", { class: "hint", text: "Each country belongs to at most one cluster. The cluster decides where the country is summed in the cluster-wise Export Sales reporting." }),
    h("div", { class: "er-toolbar" }, search, h("label", { class: "inline" }, all, " Show every country")), out)] };
}

function smCountryClusterForm(c, clusters, reload) {
  const pick = sel(c.cluster_code || "", [["", "No cluster"], ...clusters.map((k) => [k.cluster_code, `${k.cluster_code} · ${k.cluster_name}`])]);
  const reason = inp("", { maxlength: 300 });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save" });
  const close = erModal(`Cluster of ${c.country_name}`, h("div", { class: "grid-2" }, field("Cluster", pick), field("Reason (optional)", reason)),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    try {
      const res = await smRpc("sm_country_cluster_set", { p_country: c.country_name, p_cluster_code: pick.value || null, p_reason: reason.value.trim() || null });
      close(); erToast(res.outcome === "unchanged" ? "Nothing changed." : `${c.country_name}: cluster saved.`); reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Cluster Master (migration 8400)
async function smClustersPage() {
  await smContext();
  const rows = await smRpc("sm_clusters_list");
  const refresh = () => render();
  const content = [h("section", { class: "card" },
    h("p", { class: "hint", text: "Cluster codes are permanent; names can be changed. Countries are put in a cluster on Country Mapping → Countries → Cluster." }),
    ...table([["Code", (k) => smCode(k.cluster_code)], ["Name", (k) => k.cluster_name],
      ["Countries", (k) => h("span", { title: k.country_names || "", text: erNum(k.countries) })], ["Customers", (k) => erNum(k.customers)],
      ["Country list", (k) => k.country_names || "—"], ["Status", (k) => (k.active ? "Active" : "Inactive")],
      ["", (k) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => smHistory("cluster", k.cluster_code, `History: ${k.cluster_code}`) }),
        smCtx.is_admin ? h("button", { class: "small secondary", text: "Change", onclick: () => smClusterForm(k, refresh) }) : null)]],
      rows, "No clusters yet."))];
  const actions = [smExcelBtn("Cluster Master"), smCtx.is_admin ? h("button", { class: "primary", text: "Add cluster", onclick: () => smClusterForm(null, refresh) }) : null];
  return { actions, content };
}

function smClusterForm(k, reload) {
  const name = inp(k ? k.cluster_name : "", { maxlength: 60, placeholder: "e.g. Europe" });
  const active = sel(k && !k.active ? "0" : "1", [["1", "Active"], ["0", "Inactive"]]);
  const reason = inp("", { maxlength: 300 });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: "Save" });
  const close = erModal(k ? `Change ${k.cluster_code}` : "Add a cluster",
    h("div", { class: "grid-2" }, field("Name", name), field("Status", active), field("Reason (optional)", reason)),
    h("p", { class: "hint", text: k ? "The code never changes. A cluster with countries cannot be made inactive." : "The next free code (C05, C06 …) is given." }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    try {
      const res = await smRpc("sm_cluster_save", { p_code: k ? k.cluster_code : null, p_name: name.value, p_active: active.value === "1",
                                                   p_reason: reason.value.trim() || null });
      close(); erToast(res.outcome === "unchanged" ? "Nothing changed." : `Cluster ${res.cluster_code} saved.`); reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Material Master (migration 9300)
// Standalone master (Material No., Material Description, Brand); not used by any report yet.
let smMatQuery = "", smMatFilter = "all", smMatPage = 0;
// same lists as migration 15700 (sm_material_choice)
const SM_MAT_CATEGORIES = ["Export", "Pharma Inhouse", "Pharma Toll Out", "Nutraceutical Inhouse", "Nutraceutical Toll Out",
  "Herbal Toll Out", "Finished Pharma Import", "Medical Device Gst", "Medical Device Gst - Local", "Medical Device Non Gst"];
const SM_MAT_MARKETS = ["Local", "Export", "Both"];
async function smMaterialsPage() {
  await smContext();
  const PAGE = 100;
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Material filter" });
  const search = h("input", { type: "search", value: smMatQuery, placeholder: "Search material no., description or brand", "aria-label": "Search materials" });
  const out = h("div", {}), pager = h("div", { class: "actions er-pager" }), kpis = h("div", { class: "kpis" });
  let debounce = 0;
  const refresh = () => render();
  const setSeg = () => { for (const b of seg.children) b.classList.toggle("on", b.dataset.v === smMatFilter); };
  async function load() {
    out.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    const res = await smRpc("sm_materials_search", { p_query: smMatQuery || null, p_filter: smMatFilter, p_limit: PAGE, p_offset: smMatPage * PAGE });
    const c = res.counts || {};
    kpis.replaceChildren(erKpi("Materials", erNum(c.materials)), erKpi("Brands", erNum(c.brands)),
      erKpi("Without description", erNum(c.no_description), "Add with Edit", c.no_description ? "warn" : null));
    out.replaceChildren(...table([["Material No.", (m) => smCode(m.material_no)], ["Material Description", (m) => m.material_description || "—"],
      ["Brand", (m) => h("strong", { text: m.brand })], ["Category", (m) => smMaterialPick(m, "category", refresh)],
      ["Market Type", (m) => smMaterialPick(m, "market_type", refresh)],
      ["Staff Discount %", (m) => (m.staff_discount == null ? "—" : `${m.staff_discount}%`)],
      ["Updated", (m) => `${erDate(m.updated_at)}${m.updated_by ? ` · ${m.updated_by}` : ""}`],
      ["", (m) => h("div", { class: "actions" },
        h("button", { class: "small secondary", text: "History", onclick: () => smHistory("material", m.material_no, `History: ${m.material_no}`) }),
        smCtx.can_edit ? h("button", { class: "small secondary", text: "Edit", onclick: () => smMaterialForm(m, refresh) }) : null)]],
      res.rows, smMatQuery ? "No materials match the search." : "No materials yet."));
    const from = res.total ? smMatPage * PAGE + 1 : 0, to = Math.min(res.total, (smMatPage + 1) * PAGE);
    pager.replaceChildren(h("span", { class: "muted", text: `${erNum(from)}-${erNum(to)} of ${erNum(res.total)}` }),
      h("button", { class: "small secondary", text: "Previous", disabled: smMatPage === 0, onclick: () => { smMatPage--; load(); } }),
      h("button", { class: "small secondary", text: "Next", disabled: to >= res.total, onclick: () => { smMatPage++; load(); } }));
  }
  for (const [v, t] of [["all", "All"], ["no_description", "Without description"]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { smMatFilter = v; smMatPage = 0; setSeg(); load(); } }));
  }
  setSeg();
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { smMatQuery = search.value.trim(); smMatPage = 0; load(); }, 300); });
  await load();
  const actions = [smExcelBtn("Material Master", smMaterialsExportRows),
    smCtx.is_admin ? h("button", { class: "secondary", text: "Upload Excel", onclick: () => smImport({
      title: "Import the Material Master (Excel)",
      hint: 'One sheet, first row headed "Material No.", "Brand", "Category" and "Market Type" ("Material Description" is optional). Existing materials are never changed; differences are listed. '
        + "A brand already in the master with other capitals keeps the master's spelling. "
        + "The same file cannot be imported twice.",
      columns: [["code", ["material no", "material", "material number", "material code"]], ["brand", ["brand", "brand name"]],
        ["category", ["category"]], ["market_type", ["market type"]], ["description", ["material description", "description"], true]],
      rpc: "sm_material_import",
      describe: (p) => [h("p", { text: `${erNum(p.read)} row(s) read.` }),
        smPlanList("New materials", p.add, (i) => `${i.code} ${i.brand}`),
        smPlanList("Already in the master, no difference", p.same, (i) => i.code),
        smPlanList("Already in the master, DIFFERENT - not changed", p.different, (i) => `row ${i.row}: ${i.code} ${i.differences}`, "warn"),
        smPlanList("Repeated in the file - first row used", p.repeats, (i) => `row ${i.row}: ${i.code}${i.conflict ? " (different brand!)" : ""}`, "warn"),
        smPlanList("Brand spelling aligned", p.spelling, (i) => `row ${i.row}: ${i.file} → ${i.used}`, "warn"),
        smPlanList("Invalid rows - skipped", p.invalid, (i) => `row ${i.row}: ${i.why}`, "warn"),
        smPlanList("New brands", p.new_brands, (i) => i)],
    }, refresh) }) : null,
    smCtx.can_edit ? h("button", { class: "primary", text: "Add material", onclick: () => smMaterialForm(null, refresh) }) : null];
  return { actions, content: [kpis, h("section", { class: "card" }, h("div", { class: "er-toolbar" }, seg, search), out, pager)] };
}

async function smMaterialsExportRows() {
  const all = [];
  for (let off = 0; ; off += 1000) {
    const r = await smRpc("sm_materials_search", { p_query: smMatQuery || null, p_filter: smMatFilter, p_limit: 1000, p_offset: off });
    all.push(...r.rows);
    if (!r.rows.length || all.length >= r.total) break;
  }
  return [["Material No.", "Material Description", "Brand", "Category", "Market Type", "Staff Discount %"], ...all.map((m) => [m.material_no, m.material_description || "", m.brand, m.category, m.market_type, m.staff_discount ?? ""])];
}

// Category / Market Type cell: a drop-down that saves at once for editors, plain text for viewers
function smMaterialPick(m, key, reload) {
  if (!smCtx.can_edit) return m[key];
  const [label, arg, list] = key === "category" ? ["Category", "p_category", SM_MAT_CATEGORIES] : ["Market Type", "p_market_type", SM_MAT_MARKETS];
  const s = sel(m[key], list.map((c) => [c, c]));
  s.setAttribute("aria-label", `${label} of material ${m.material_no}`);
  s.addEventListener("change", async () => {
    s.disabled = true;
    try {
      await smRpc("sm_material_save", { p_material: m.material_no, p_description: m.material_description, p_brand: m.brand, p_new: false, [arg]: s.value });
      erToast(`Material ${m.material_no} saved (${label} ${s.value}).`); reload();
    } catch (x) { erToast(x.message); s.value = m[key]; s.disabled = false; }
  });
  return s;
}

function smMaterialForm(m, reload) {
  const code = inp(m ? m.material_no : "", { maxlength: 40, placeholder: "e.g. 1400000784", disabled: !!m });
  const desc = inp(m && m.material_description, { maxlength: 120, placeholder: "SAP material description" });
  const brand = inp(m && m.brand, { maxlength: 60, list: "sm-brands" });
  const pick = (value, list) => sel(value || "", [...(m ? [] : [["", "Choose…"]]), ...list.map((c) => [c, c])]);
  const category = pick(m && m.category, SM_MAT_CATEGORIES), market = pick(m && m.market_type, SM_MAT_MARKETS);
  const discount = inp(m && m.staff_discount, { type: "number", min: 0, max: 100, step: 0.01, placeholder: "e.g. 29 (empty = none)" });
  // an Export material has no staff discount (migration 14100)
  const setDiscount = () => { discount.disabled = market.value === "Export"; if (discount.disabled) discount.value = ""; };
  market.addEventListener("change", setDiscount); setDiscount();
  const reason = inp("", { maxlength: 300 });
  const list = h("datalist", { id: "sm-brands" });
  smRpc("sm_material_brands").then((rows) => list.replaceChildren(...(rows || []).map((b) => h("option", { value: b })))).catch(() => {});
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: m ? "Save changes" : "Add material" });
  const close = erModal(m ? `Edit material ${m.material_no}` : "Add a material",
    h("div", { class: "grid-2" }, field("Material No.", code), field("Brand", brand), field("Material Description", desc),
      field("Category", category), field("Market Type", market), field("Staff Discount %", discount), field("Reason (optional)", reason)), list,
    h("p", { class: "hint", text: "A material is never duplicated (leading zeros are ignored). An Export material has no staff discount." }),
    err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = "";
    if (discount.validity && !discount.validity.valid) { err.textContent = "Staff Discount % must be a number from 0 to 100, at most 2 decimals."; return; }
    ok.disabled = true;
    try {
      const res = await smRpc("sm_material_save", { p_material: code.value, p_description: desc.value.trim() || null,
        p_brand: brand.value, p_new: !m, p_reason: reason.value.trim() || null, p_category: category.value || null, p_market_type: market.value || null,
        p_staff_discount: String(discount.value).trim() });
      close(); erToast(res.outcome === "unchanged" ? "Nothing changed." : `Material ${res.material_no} saved (brand ${res.brand}).`); reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Category Master (migration 14000)
// Category, GST %, Trade Discount %; used by Product MRP.
async function smCategoriesPage() {
  await smContext();
  const rows = await smRpc("sm_categories_list");
  const refresh = () => render();
  const content = [h("section", { class: "card" }, ...table([["Category", (c) => h("strong", { text: c.category })],
    ["GST %", (c) => `${c.gst}%`], ["Trade Discount %", (c) => `${c.trade_discount}%`],
    ["Updated", (c) => `${erDate(c.updated_at)}${c.updated_by ? ` · ${c.updated_by}` : ""}`],
    ["", (c) => h("div", { class: "actions" },
      h("button", { class: "small secondary", text: "History", onclick: () => smHistory("category", String(c.id), `History: ${c.category}`) }),
      smCtx.can_edit ? h("button", { class: "small secondary", text: "Edit", onclick: () => smCategoryForm(c, refresh) }) : null)]],
    rows, "No categories yet."))];
  const actions = [smExcelBtn("Category Master", () => [["Category", "GST %", "Trade Discount %"], ...rows.map((c) => [c.category, c.gst, c.trade_discount])]),
    smCtx.can_edit ? h("button", { class: "primary", text: "Add category", onclick: () => smCategoryForm(null, refresh) }) : null];
  return { actions, content };
}

function smCategoryForm(c, reload) {
  const name = inp(c ? c.category : "", { maxlength: 60, placeholder: "e.g. Pharma Inhouse" });
  const pct = (v, eg) => inp(v, { type: "number", min: 0, max: 100, step: 0.01, placeholder: eg });
  const gst = pct(c ? c.gst : "", "e.g. 18"), trade = pct(c ? c.trade_discount : "", "e.g. 15");
  const reason = inp("", { maxlength: 300 });
  const err = h("div", { class: "error", role: "alert" }), ok = h("button", { class: "primary", text: c ? "Save changes" : "Add category" });
  const close = erModal(c ? `Edit ${c.category}` : "Add a category",
    h("div", { class: "grid-2" }, field("Category", name), field("GST %", gst), field("Trade Discount %", trade), field("Reason (optional)", reason)),
    h("p", { class: "hint", text: "Enter 18 for 18%. Enter 0 when there is none." }), err, h("div", { class: "actions" }, ok));
  ok.addEventListener("click", async () => {
    err.textContent = ""; ok.disabled = true;
    try {
      const res = await smRpc("sm_category_save", { p_id: c ? c.id : null, p_category: name.value, p_gst: String(gst.value).trim(),
        p_trade_discount: String(trade.value).trim(), p_reason: reason.value.trim() || null });
      close(); erToast(res.outcome === "unchanged" ? "Nothing changed." : `Category ${res.category} saved.`); reload();
    } catch (x) { err.textContent = x.message; ok.disabled = false; }
  });
}

// ------------------------------------------------------------------ page: Product MRP (migration 14200)
// Prices of the materials sold locally (Market Type Local or Both). Everything is calculated by the database (sm_product_mrp_calc) from Material Master, Category
// Master and the latest SAP MRP; the page only shows it, so there is nothing to edit here.
// Migration 14400: the task "Product MRP Update (VK13)" reads the MRP from SAP; every comparison and its changes are listed below the products.
const SM_MRP_BUSY = { queued: "Update from SAP is queued - waiting for the PharmEvo Hub runner…", running: "Update from SAP is running…",
                      loading: "SAP has finished - the prices are being compared…" };
const SM_MRP_MAIL = { none: "Not needed", off: "E-mail is off", pending: "Being prepared", queued: "Queued", sending: "Being sent", sent: "Sent", failed: "Failed" };
const smMrpSapStatus = () => smRpc("sm_product_mrp_sap_status").catch(() => null);      // null: 14400 is not installed yet
function smMrpLoadDetails(l) {
  const list = (label, items, f) => smPlanList(label, items, f, "warn");
  erModal(`SAP MRP comparison: ${fmt(l.at)}`, l.error ? h("div", { class: "notice warn", text: `Nothing was changed: ${l.error}` }) : null,
    ...table([["Material", (c) => smCode(c.material_no)], ["Product Name", (c) => c.product_name || "—"], ["Change", (c) => (c.kind === "new" ? "New" : "MRP changed")],
      ["Previous MRP", (c) => (c.old_mrp == null ? "—" : smRate(c.old_mrp, 2))], ["New MRP", (c) => smRate(c.new_mrp, 2)]], l.changes || [], "No new or changed MRP."),
    list("In SAP but not in the Material Master - not loaded", l.unmatched, (i) => `${i.code}${i.mrp == null ? "" : ` (${smRate(i.mrp, 2)})`}`),
    list("Not loaded", l.problems, (i) => `${i.code}: ${i.why}`), list("Not in the SAP list - last SAP MRP kept", l.missing, (i) => i));
}
function smMrpSapCard(st) {
  const e = st.email || {}, to = [...(e.to || []), ...(e.cc || []).map((a) => `${a} (CC)`)];
  return h("section", { class: "card" }, h("h2", { text: "SAP updates (VK13)" }),
    h("p", { class: "muted", text: `Change e-mail: ${e.enabled && to.length ? to.join(", ") : "off"}. It is sent only when a new or changed MRP is found; recipients are set in the task's e-mail settings.` }),
    ...table([["SAP run", (l) => fmt(l.at)], ["Duration", (l) => (l.seconds == null ? "—" : `${Math.floor(l.seconds / 60)} min ${l.seconds % 60} s`)], ["Rows read", (l) => erNum(l.rows)],
      ["Result", (l) => h("span", { class: `badge ${{ loaded: "ok", failed: "bad" }[l.status] || "info"}`, text: { loaded: "Compared", failed: "Not loaded" }[l.status] || "Comparing" })],
      ["New", (l) => (l.added == null ? "—" : erNum(l.added))], ["Changed", (l) => (l.changed == null ? "—" : erNum(l.changed))],
      ["Not in Material Master", (l) => erNum((l.unmatched || []).length)], ["E-mail", (l) => SM_MRP_MAIL[l.notice] || l.notice],
      ["", (l) => h("button", { class: "small secondary", text: "Details", onclick: () => smMrpLoadDetails(l) })]], st.loads || [], "No SAP update yet."));
}
let smMrpQuery = "", smMrpCategory = "", smMrpIssues = false;
const SM_MRP_PRICES = [["SAP MRP", "sap_mrp"], ["MRP Inclusive GST", "mrp_inc"], ["TP Exclusive GST", "tp_exc"], ["TP Inclusive GST", "tp_inc"]];
const SM_MRP_STAFF = [["Staff Rates Exclusive GST", "staff_exc"], ["Staff Rates Inclusive GST", "staff_inc"]];
async function smProductMrpPage() {
  await smContext();
  const [data, sap] = await Promise.all([smRpc("sm_product_mrp_list"), smMrpSapStatus()]), rows = data.rows || [], last = data.last_upload;
  const refresh = () => render();
  const bad = rows.filter((r) => r.issues.length).length, noMrp = rows.filter((r) => r.sap_mrp == null).length;
  const missing = (t) => h("span", { class: "badge bad", text: t });
  const pct = (k) => (r) => (r[k] == null ? missing("Missing") : `${r[k]}%`);
  const price = ([label, k]) => [label, (r) => (r[k] == null ? (k === "sap_mrp" ? missing("Missing") : "—") : smRate(r[k], 2))];
  const cols = [["Material", (r) => smCode(r.material_no)],
    ["Product Name", (r) => h("div", {}, r.product_name || missing("Missing"), r.issues.length ? h("div", { class: "error", text: r.issues.join("; ") }) : null)],
    ["Category", (r) => r.category], ["GST%", pct("gst")], ["Trade Discount", pct("trade_discount")], ...SM_MRP_PRICES.map(price),
    ["Staff Rates Discount %", pct("staff_discount")], ...SM_MRP_STAFF.map(price),
    ["", (r) => h("button", { class: "small secondary", text: "History", onclick: () => smHistory("mrp", r.material_no, `SAP MRP history: ${r.material_no}`) })]];
  const search = h("input", { type: "search", value: smMrpQuery, placeholder: "Search material or product name", "aria-label": "Search products" });
  const cat = h("select", { "aria-label": "Category" }, h("option", { value: "", text: "All categories" }),
    ...[...new Set(rows.map((r) => r.category))].sort().map((c) => h("option", { value: c, text: c })));
  cat.style.width = "auto";
  cat.value = smMrpCategory;
  if (cat.value !== smMrpCategory) cat.value = smMrpCategory = "";
  const seg = h("div", { class: "er-seg", role: "group", "aria-label": "Product filter" });
  const out = h("div", { class: "mrp-table" }), count = h("span", { class: "muted" });
  const show = () => {
    for (const b of seg.children) b.classList.toggle("on", (b.dataset.v === "issues") === smMrpIssues);
    const words = smMrpQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = rows.filter((r) => (!smMrpCategory || r.category === smMrpCategory) && (!smMrpIssues || r.issues.length)
      && words.every((w) => `${r.material_no} ${r.product_name || ""}`.toLowerCase().includes(w)));
    count.textContent = `${erNum(hit.length)} of ${erNum(rows.length)}`;
    out.replaceChildren(...table(cols, hit, rows.length ? "No products match." : "No Local or Both materials in the Material Master."));
  };
  for (const [v, t] of [["all", "All"], ["issues", "Missing inputs"]]) {
    seg.append(h("button", { type: "button", class: "small secondary", "data-v": v, text: t, onclick: () => { smMrpIssues = v === "issues"; show(); } }));
  }
  search.addEventListener("input", () => { smMrpQuery = search.value.trim(); show(); });
  cat.addEventListener("change", () => { smMrpCategory = cat.value; show(); });
  show();
  // SAP update (VK13): state, last comparison, start now
  const good = sap && (sap.loads || []).find((l) => l.status === "loaded"), sapNote = h("div", {});
  const update = sap && sap.can_refresh ? h("button", { class: "secondary", text: "Update from SAP" }) : null;
  const sapState = (s) => {
    const busy = SM_MRP_BUSY[s.state], unmatched = good ? good.unmatched || [] : [];
    const warn = { run_failed: `The last SAP run failed (${fmt(s.at)}). The prices below are unchanged; see Execution History.`,
      load_failed: `SAP finished, but its price list was not accepted: ${s.error || "unknown error"}. The prices below are unchanged.`,
      no_data: `The last SAP run (${fmt(s.at)}) returned no prices. The prices below are unchanged.` }[s.state];
    sapNote.replaceChildren(...[busy ? h("div", { class: "notice", role: "status", text: busy }) : null, warn ? h("div", { class: "notice warn", text: warn }) : null,
      smPlanList("In SAP but not in the Material Master - not loaded", unmatched, (i) => i.code, "warn")].filter(Boolean));
    if (update) update.disabled = !!busy;
    return !!busy;
  };
  const watch = () => setTimeout(async () => {                               // until the update ends or the page is left
    if (!sapNote.isConnected) return;
    const s = await smMrpSapStatus();
    if (!sapNote.isConnected) return;
    if (!s || sapState(s)) watch(); else { erToast("SAP update finished."); render(); }
  }, 10000);
  if (update) update.addEventListener("click", async () => {
    if (!confirm("Update the SAP MRP from SAP (VK13) now?\n\nThe report runs with your SAP user. New and changed prices replace the saved ones; if there are any, the change e-mail is sent to the recipients of the task.")) return;
    update.disabled = true;
    try {
      await smRpc("employee_run_now", { p_task: sap.task_id, p_request_key: uid(), p_confirm_live: true });
      sapState({ state: "queued" }); watch();
    } catch (x) { erToast(`Not started: ${x.message}`); update.disabled = false; }
  });
  if (sap && sapState(sap)) watch();
  const actions = [smExcelBtn("Product MRP", () => smProductMrpExportRows(rows)), update,
    smCtx.is_admin ? h("button", { class: "primary", text: "Upload SAP MRP", onclick: () => smImport({
      title: "Upload SAP MRP (Excel)",
      hint: 'One sheet, first row headed "Material" and "SAP MRP"; other columns are ignored. New prices replace the old ones; a material that is not in the file keeps its last SAP MRP.',
      columns: [["code", ["material", "material no", "material number", "material code"]], ["mrp", ["sap mrp", "mrp"]]],
      rpc: "sm_product_mrp_import",
      button: (p) => `Load ${erNum(p.add.length + p.change.length)} SAP MRP value(s)`,
      describe: (p) => [h("p", { text: `${erNum(p.read)} row(s) read.` }),
        smPlanList("New SAP MRP", p.add, (i) => `${i.code} ${smRate(i.mrp)}`),
        smPlanList("Changed", p.change, (i) => `${i.code} ${smRate(i.old)} → ${smRate(i.mrp)}`),
        smPlanList("No change", p.same, (i) => i.code),
        smPlanList("Repeated with different prices - none loaded", p.repeats.filter((i) => i.conflict), (i) => `row ${i.row}: ${i.code} ${i.mrp}`, "warn"),
        smPlanList("Repeated with the same price - loaded once", p.repeats.filter((i) => !i.conflict), (i) => `row ${i.row}: ${i.code}`),
        smPlanList("Not in the Material Master - skipped", p.unmatched, (i) => `row ${i.row}: ${i.code}`, "warn"),
        smPlanList("Export materials - skipped", p.out_of_scope, (i) => `row ${i.row}: ${i.code} (${i.market_type})`, "warn"),
        smPlanList("Invalid rows - skipped", p.invalid, (i) => `row ${i.row}: ${i.code || ""} ${i.why}`, "warn"),
        smPlanList("Local market materials missing from the file", p.missing, (i) => `${i.code}${i.keeps == null ? " (no SAP MRP yet)" : ` (keeps ${smRate(i.keeps)})`}`, "warn")],
    }, refresh) }) : null];
  return { actions, content: [sapNote, h("div", { class: "kpis" }, erKpi("Products", erNum(rows.length), "Market Type Local or Both"),
    erKpi("With missing inputs", erNum(bad), null, bad ? "warn" : null), erKpi("Without SAP MRP", erNum(noMrp), null, noMrp ? "warn" : null),
    erKpi("Last SAP MRP upload", last ? erDate(last.at) : "—", last ? [last.file_name, last.by].filter(Boolean).join(" · ") : "Nothing uploaded yet"),
    good ? erKpi("Last SAP update", erDate(good.at), `${fmt(good.at).split(",").pop().trim()} · ${erNum(good.added)} new, ${erNum(good.changed)} changed`) : null),
    h("section", { class: "card" }, h("div", { class: "er-toolbar" }, seg, cat, search, count), out), sap && sap.state !== "not_set_up" ? smMrpSapCard(sap) : null] };
}
// the complete report, whatever is filtered on the page; prices keep all decimals
function smProductMrpExportRows(rows) {
  const n = (v) => (v == null ? "" : { amount: v });
  return [["Material", "Product Name", "Category", "GST%", "Trade Discount", ...SM_MRP_PRICES.map(([l]) => l), "Staff Rates Discount %", ...SM_MRP_STAFF.map(([l]) => l)],
    ...rows.map((r) => [r.material_no, r.product_name || "", r.category, n(r.gst), n(r.trade_discount), ...SM_MRP_PRICES.map(([, k]) => n(r[k])),
      n(r.staff_discount), ...SM_MRP_STAFF.map(([, k]) => n(r[k]))])];
}

// ------------------------------------------------------------------ page: Vendor Master (migration 12600)
// BP Number, BP Name, Type of Business from SAP ZVEN (task "Vendor Master (ZVEN)"); Vendor Type is BAH's: BP Number
// starting with 11 = foreign, all others = local. SAP is the source, so there is no add, edit or upload here.
let smVenQuery = "", smVenType = "all", smVenPage = 0;
const SM_VENDOR_TYPE = { foreign: ["Foreign Vendor", "info"], local: ["Local Vendor", "ok"] };
const SM_VENDOR_BUSY = { queued: "Refresh from SAP is queued - waiting for the PharmEvo Hub runner…", running: "Refresh from SAP is running…",
                         loading: "SAP has finished - the vendor list is being loaded…" };
async function smVendorsPage() {
  const PAGE = 100, POLL_MS = 10000;
  let st = await smRpc("sm_vendor_status");
  const kpis = h("div", { class: "kpis" }), note = h("div", {}), out = h("div", {}), pager = h("div", { class: "actions er-pager" });
  const type = h("select", { "aria-label": "Vendor Type" }, [["all", "All vendors"], ["foreign", "Foreign Vendor"], ["local", "Local Vendor"]]
    .map(([v, t]) => h("option", { value: v, text: t, selected: smVenType === v })));
  const search = h("input", { type: "search", value: smVenQuery, placeholder: "Search BP number, name or type of business", "aria-label": "Search vendors" });
  const refresh = st.can_refresh ? h("button", { class: "primary", text: "Refresh from SAP" }) : null;
  let debounce = 0, seq = 0;
  function showStatus() {
    const c = st.counts || {}, l = st.last_refresh, r = st.refresh || {}, busy = SM_VENDOR_BUSY[r.state];
    kpis.replaceChildren(erKpi("Total vendors", erNum(c.total)), erKpi("Foreign vendors", erNum(c.foreign), "BP Number starts with 11"),
      erKpi("Local vendors", erNum(c.local), "All other BP Numbers"),
      erKpi("Last successful refresh", l ? fmt(l.at).split(",")[0] : "Never", l ? `${fmt(l.at).split(",").pop().trim()} · ${erNum(l.added)} added, ${erNum(l.changed)} updated` : "Not loaded from SAP yet"));
    const warn = { run_failed: `The last SAP run failed (${fmt(r.at)}). The vendors below are unchanged; see Execution History.`,
      load_failed: `SAP finished, but its vendor list could not be loaded: ${r.error || "unknown error"}. The vendors below are unchanged.`,
      no_data: `The last SAP run (${fmt(r.at)}) returned no vendors. The vendors below are unchanged.`,
      not_set_up: "The SAP extraction (ZVEN) is not set up yet." }[r.state];
    const odd = l && ((l.conflicts || []).length || l.invalid) ? [
      (l.conflicts || []).length ? `SAP lists these BP Numbers more than once with different details; the first line is used: ${l.conflicts.join(", ")}.` : "",
      l.invalid ? `${erNum(l.invalid)} line(s) without a readable BP Number were left out.` : ""].filter(Boolean).join(" ") : "";
    note.replaceChildren(...[busy ? h("div", { class: "notice", role: "status", text: busy }) : null, warn ? h("div", { class: "notice warn", text: warn }) : null,
      odd ? h("div", { class: "notice warn", text: odd }) : null].filter(Boolean));
    if (refresh) refresh.disabled = !!busy;
    return !!busy;
  }
  async function load() {
    const mine = ++seq;
    const res = await smRpc("sm_vendors_search", { p_query: smVenQuery || null, p_type: smVenType, p_limit: PAGE, p_offset: smVenPage * PAGE });
    if (mine !== seq) return;                                              // a newer search is already on its way
    if (!res.rows.length && res.total && smVenPage) { smVenPage = 0; return load(); }
    out.replaceChildren(...table([["BP Number", (v) => smCode(v.bp_number)], ["BP Name", (v) => v.bp_name || "—"],
      ["Type of Business", (v) => v.type_of_business || "—"],
      ["Vendor Type", (v) => { const [t, c] = SM_VENDOR_TYPE[v.vendor_type]; return h("span", { class: `badge ${c}`, text: t }); }],
      ["Last changed", (v) => erDate(v.updated_at)],
      ["", (v) => h("button", { class: "small secondary", text: "History", onclick: () => smHistory("vendor", v.bp_number, `History: ${v.bp_number}`) })]],
      res.rows, smVenQuery || smVenType !== "all" ? "No vendors match the search." : "No vendors yet."));
    const from = res.total ? smVenPage * PAGE + 1 : 0, to = Math.min(res.total, (smVenPage + 1) * PAGE);
    pager.replaceChildren(h("span", { class: "muted", text: `${erNum(from)}-${erNum(to)} of ${erNum(res.total)}` }),
      h("button", { class: "small secondary", text: "Previous", disabled: smVenPage === 0, onclick: () => { smVenPage--; reload(); } }),
      h("button", { class: "small secondary", text: "Next", disabled: to >= res.total, onclick: () => { smVenPage++; reload(); } }));
  }
  const reload = () => load().catch((x) => out.replaceChildren(h("div", { class: "notice warn", text: x.message })));
  let polling = false;
  function watch() {                                                       // until the refresh ends or the page is left
    if (polling) return;
    polling = true;
    const tick = async () => {
      if (!out.isConnected) { polling = false; return; }
      const before = st.last_refresh && st.last_refresh.at;
      try { st = await smRpc("sm_vendor_status"); } catch { setTimeout(tick, POLL_MS * 3); return; }
      const busy = showStatus(), now = st.last_refresh && st.last_refresh.at;
      if (now !== before) { erToast("Vendor Master refreshed from SAP."); reload(); }
      if (busy) setTimeout(tick, POLL_MS); else polling = false;
    };
    setTimeout(tick, POLL_MS);
  }
  if (refresh) refresh.addEventListener("click", async () => {
    if (!confirm("Refresh the Vendor Master from SAP (ZVEN) now?\n\nThe report runs with your SAP user. New vendors are added and changed vendors are updated; nothing is deleted.")) return;
    refresh.disabled = true;
    try {
      await smRpc("employee_run_now", { p_task: st.task_id, p_request_key: uid(), p_confirm_live: true });
      st = await smRpc("sm_vendor_status");
      if (showStatus()) watch();
    } catch (x) { erToast(`Not started: ${x.message}`); refresh.disabled = false; }
  });
  type.addEventListener("change", () => { smVenType = type.value; smVenPage = 0; reload(); });
  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { smVenQuery = search.value.trim(); smVenPage = 0; reload(); }, 300); });
  if (showStatus()) watch();
  await load();
  return { actions: [smExcelBtn("Vendor Master", smVendorsExportRows), refresh], content: [note, kpis,
    h("section", { class: "card" }, h("div", { class: "er-toolbar" }, field("Vendor Type", type), search), out, pager)] };
}
async function smVendorsExportRows() {
  const all = [];
  for (let off = 0; ; off += 1000) {
    const r = await smRpc("sm_vendors_search", { p_query: smVenQuery || null, p_type: smVenType, p_limit: 1000, p_offset: off });
    all.push(...r.rows);
    if (!r.rows.length || all.length >= r.total) break;
  }
  return [["BP Number", "BP Name", "Type of Business", "Vendor Type"],
    ...all.map((v) => [v.bp_number, v.bp_name || "", v.type_of_business || "", SM_VENDOR_TYPE[v.vendor_type][0]])];
}

// ------------------------------------------------------------------ Export to Excel (all master data pages)
// Default: every table shown on the page (headed columns only; button columns skipped), stacked in one sheet.
function smTablesRows(root) {
  const rows = [];
  const txt = (el) => (el.innerText || el.textContent || "").replace(/\s*\n\s*/g, " ").trim();
  for (const t of (root ? root.querySelectorAll("table") : [])) {
    const ths = [...t.querySelectorAll("thead th")];
    const keep = ths.map((th, i) => (txt(th) ? i : -1)).filter((i) => i >= 0);
    const card = t.closest("section"), title = card && card.querySelector("h3");
    if (rows.length) rows.push([]);
    if (title && rows.length) rows.push([txt(title)]);
    rows.push(keep.map((i) => txt(ths[i])));
    for (const tr of t.querySelectorAll("tbody tr")) rows.push(keep.map((i) => (tr.children[i] ? txt(tr.children[i]) : "")));
  }
  return rows;
}
function smExcelBtn(name, getRows) {
  const btn = h("button", { class: "secondary", text: "Export to Excel", onclick: async () => {
    btn.disabled = true;
    try {
      const rows = getRows ? await getRows() : smTablesRows(document.getElementById("main"));
      if (rows.length < 2) { erToast("Nothing to export."); return; }
      erDownload(erXlsx(name.slice(0, 31), rows[0], rows.slice(1)), `${name.replace(/[^\w-]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (x) { erToast(`Export failed: ${x.message}`); } finally { btn.disabled = false; }
  } });
  return btn;
}
async function smCustomersExportRows() {
  const all = [];
  for (let off = 0; ; off += 500) {
    const r = await smRpc("sm_customers_search", { p_query: smCustQuery || null, p_status: smCustStatus, p_limit: 500, p_offset: off });
    all.push(...r.rows);
    if (!r.rows.length || all.length >= r.total) break;
  }
  return [["Customer", "Name", "Name 2", "Search term", "City", "C/R", "Country", "Status", "Source"],
    ...all.map((c) => [c.customer_code, c.name1 || "", c.name2 || "", c.search_term || "", c.city || "", c.sap_cr_code || "",
      c.country || "", c.enrichment_status || "", SM_SOURCE[c.source] || c.source || ""])];
}
const SM_MASTER_NAV = [
  ["sm_customers", "Customer Master", "Central customer list for Export and Local sales: codes with leading zeros, country from SAP C/R."],
  ["sm_vendors", "Vendor Master", "Central vendor list from SAP ZVEN. Vendor Type: BP Number starting with 11 is foreign, all others are local."],
  ["sm_mapping", "Country Mapping", "SAP KNA1 C/R codes and the country each one reports under; the cluster of each country."],
  ["sm_materials", "Material Master", "Material No., SAP Material Description, Brand, Category, Market Type and Staff Discount %. Used by Product MRP."],
  ["sm_categories", "Category Master", "GST % and Trade Discount % of each product category. Used by Product MRP."],
  ["sm_product_mrp", "Product MRP", "Local market prices: MRP, Trade Price and Staff Rates, calculated from Material Master, Category Master and SAP MRP."],
  ["sm_clusters", "Cluster Master", "Permanent cluster codes (C01, C02 …) and names used for cluster-wise Export Sales reporting."],
  ["sm_rates", "Export Rates Management", "Approved rates per customer, material, currency and month of the financial year."],
  ["sm_plan", "Baseline & Budget", "Opening actuals before SAP data starts, and the monthly budget per country."]];
const SM_OPS_NAV = [["sm_export", "Export Sales", "SAP export sales invoices (ZSDCY), loaded daily, and the load history."]];
const SM_VIEWS = { sm_customers: smCustomersPage, sm_vendors: smVendorsPage, sm_mapping: smMappingPage, sm_clusters: smClustersPage, sm_materials: smMaterialsPage, sm_categories: smCategoriesPage, sm_product_mrp: smProductMrpPage, sm_rates: smRatesPage, sm_plan: smPlanPage,
                   sm_export: smExportSalesPage };
const SM_ADMIN_VIEWS = { sm_access: smAccessPage };
