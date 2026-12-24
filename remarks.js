// Remarks Management (29-Nov-2026): the task's administrators and assigned employees upload an Excel file with the
// columns Identifier | Remarks; after Accept, the task's next reports show them in "Remarks (as of dd-Mon-yyyy)".
// The database decides who may do what (bah.remarks_* functions, row-level security); this page only shows it.
const REMARKS_MATCH = [["po", "PO number"], ["asset", "Asset code"], ["material", "Material number"], ["gr", "GR (material document) number"]];
const REMARKS_MATCH_LABEL = Object.fromEntries(REMARKS_MATCH);
const REMARKS_STATUS = { pending: ["Waiting for Accept", "info"], blocked: ["Blocked - duplicates", "bad"], accepted: ["Accepted", "ok"],
                         rejected: ["Rejected", ""], superseded: ["Replaced by a later upload", ""] };
const remarksBadge = (s) => h("span", { class: `badge ${(REMARKS_STATUS[s] || ["", ""])[1]}`, text: (REMARKS_STATUS[s] || [s])[0] });
const remarksDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ /g, "-") : "—");
const karachiToday = () => new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);

let remarksTaskIds = null;                         // tasks with remarks on that the signed-in user may manage
async function remarksTasks(refresh = false) {
  if (refresh || !remarksTaskIds) {
    try {                                          // setof uuid: plain ids, or {remarks_tasks: id} rows
      const rows = await api("/rpc/remarks_tasks", { method: "POST", body: "{}" }) || [];
      remarksTaskIds = new Set(rows.map((x) => (x && typeof x === "object" ? Object.values(x)[0] : x)).filter(Boolean));
    }
    catch { remarksTaskIds = new Set(); }          // hub without remarks yet: no button anywhere
  }
  return remarksTaskIds;
}
const remarksButton = (t, back) => h("button", { class: "small secondary", text: "Remarks", title: "Upload / update this report's remarks",
                                                onclick: () => remarksPage(t, back) });

// The upload goes to the Edge Function (it reads the Excel file); everything else is a database function.
async function remarksUpload(taskId, date, file) {
  const fd = new FormData();
  fd.append("task_id", taskId); fd.append("remarks_date", date); fd.append("file", file);
  const r = await fetch(`${FN}/remarks-upload`, { method: "POST", body: fd, headers: { apikey: KEY, authorization: `Bearer ${await token()}` } });
  if (r.status === 401) { signOutLocal(); throw new Error("Session expired - please sign in again"); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && j.message) || `Upload failed (${r.status})`);
  return j;
}
const remarksDecide = (fn, uploadId) => api(`/rpc/${fn}`, { method: "POST", body: JSON.stringify({ p_upload: uploadId }) });

function remarksSummary(u, onDecided) {
  const err = h("div", { class: "err" });
  const decide = (fn) => async (e) => {
    e.target.disabled = true; err.textContent = "";
    try { await remarksDecide(fn, u.id || u.upload_id); onDecided(); } catch (x) { err.textContent = x.message; e.target.disabled = false; }
  };
  const dups = u.duplicates || [];
  const pending = u.status === "pending", blocked = u.status === "blocked";
  return h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { text: "Upload summary" }), remarksBadge(u.status)),
    h("dl", { class: "dl" },
      h("dt", { text: "Remarks date" }), h("dd", { text: remarksDate(u.remarks_date) }),
      u.file_name ? h("dt", { text: "File" }) : null, u.file_name ? h("dd", { text: u.file_name }) : null,
      h("dt", { text: "Rows read" }), h("dd", { text: String(u.rows) }),
      h("dt", { text: "Rows with a remark" }), h("dd", { text: String(u.remarks) }),
      h("dt", { text: "Blank remarks" }), h("dd", { text: u.blanks_ignored ? `${u.blanks_ignored} (ignored - they never clear an earlier remark)` : "0" }),
      dups.length ? h("dt", { text: "Duplicated identifiers" }) : null,
      dups.length ? h("dd", { text: dups.slice(0, 50).join(", ") + (dups.length > 50 ? ` … (${dups.length} in all)` : "") }) : null),
    blocked ? h("div", { class: "notice warn", text: "Each identifier may appear only once. Correct the file and upload it again; this upload can only be rejected." }) : null,
    pending ? h("p", { class: "hint", text: "Accept applies these remarks to the next reports: a new remark replaces the earlier one for the same identifier. Identifiers that are not in a report are simply not shown." }) : null,
    pending || blocked ? h("div", { class: "actions" },
      pending ? h("button", { class: "primary", text: "Accept", onclick: decide("remarks_accept") }) : null,
      h("button", { class: "secondary", text: "Reject", onclick: decide("remarks_reject") })) : null,
    err);
}

async function remarksPage(t, back) {
  const [ov, current] = await Promise.all([
    api("/rpc/remarks_overview", { method: "POST", body: JSON.stringify({ p_task: t.id }) }),
    api(`/task_remarks?select=identifier,remark,remarks_date&task_id=eq.${t.id}&order=identifier&limit=10000`)]);
  const st = ov.settings || {};
  const reload = () => remarksPage(t, back);
  const date = h("input", { type: "date", value: karachiToday(), max: karachiToday(), required: true });
  const file = h("input", { type: "file", accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", required: true });
  const err = h("div", { class: "err" });
  const result = h("div", {});
  const up = h("button", { class: "primary", text: "Upload" });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; result.replaceChildren();
    const f = file.files && file.files[0];
    if (!f) { err.textContent = "Choose the Excel file."; return; }
    if (!/\.xlsx$/i.test(f.name)) { err.textContent = "The file must be an .xlsx workbook."; return; }
    if (f.size > 2 * 1024 * 1024) { err.textContent = "The file must be at most 2 MB."; return; }
    up.disabled = true; up.textContent = "Uploading…";
    try {
      const r = await remarksUpload(t.id, date.value, f);
      result.replaceChildren(remarksSummary({ ...r, remarks_date: date.value, file_name: f.name }, reload));
      form.reset(); date.value = karachiToday();
    } catch (x) { err.textContent = x.message; } finally { up.disabled = false; up.textContent = "Upload"; }
  } },
    h("div", { class: "grid-2" },
      field("Remarks date", date, "The date the remarks are valid for; shown in the column heading."),
      field("Excel file (.xlsx)", file, 'One sheet, two columns with the headings "Identifier" and "Remarks". At most 2 MB.')),
    h("div", { class: "actions" }, up), err);

  const open = (ov.uploads || []).filter((u) => u.status === "pending" || u.status === "blocked");
  const body = h("div", {},
    pageHead(`Remarks: ${t.description || t.name}`, "Upload / update the remarks shown in this report's Remarks column.",
             h("button", { class: "secondary", text: "Back", onclick: () => (back ? back() : render()) })),
    h("section", { class: "card" }, h("h2", { text: "Settings" }),
      h("dl", { class: "dl" },
        h("dt", { text: "Remarks column" }), h("dd", {}, st.enabled ? badge("enabled") : badge("not enabled")),
        h("dt", { text: "Matched on" }), h("dd", { text: `${REMARKS_MATCH_LABEL[st.match] || st.match || "—"} in the report column "${st.column || "—"}"` }),
        h("dt", { text: "Column heading" }), h("dd", { text: ov.current && ov.current.as_of ? `Remarks (as of ${ov.current.as_of})` : "— (no accepted upload yet: the report has no Remarks column)" }),
        h("dt", { text: "Current remarks" }), h("dd", { text: String((ov.current || {}).remarks || 0) }))),
    h("section", { class: "card" }, h("h2", { text: "Upload remarks" }),
      h("p", { class: "hint", text: "Identifiers must match the report exactly. A blank remark never clears an earlier one. Nothing changes until the upload is accepted." }),
      form, result),
    ...open.map((u) => remarksSummary(u, reload)),
    h("section", { class: "card" }, h("h2", { text: `Current remarks (${current.length})` }),
      ...table([["Identifier", (r) => r.identifier], ["Remark", (r) => r.remark], ["Remarks date", (r) => remarksDate(r.remarks_date)]],
               current, "No remarks yet.")),
    h("section", { class: "card" }, h("h2", { text: "Upload history" }),
      ...table([["Uploaded", (u) => fmt(u.uploaded_at)], ["By", (u) => u.uploaded_by || "—"], ["Remarks date", (u) => remarksDate(u.remarks_date)],
                ["File", (u) => u.file_name], ["Rows", (u) => `${u.rows} (${u.remarks} with a remark)`], ["Status", (u) => remarksBadge(u.status)]],
               ov.uploads || [], "No uploads yet.")));
  mainArea().replaceChildren(body);
}

// Admin dynamic-task form, section "5. Remarks (optional)". Returns the element and a function that applies the
// choice to the configuration being saved. A task that never had remarks keeps its configuration unchanged when the
// box stays unticked (no "remarks" key is added).
function remarksSettings(saved, columnsOf) {
  const had = !!(saved && saved.remarks);
  const r = (saved && saved.remarks) || { enabled: false, match: "po", column: "" };
  const on = chk(r.enabled);
  const match = sel(r.match, REMARKS_MATCH);
  const column = h("select", {});
  const fill = (cfg) => {
    const cols = columnsOf(cfg);
    const want = column.value || r.column;
    column.replaceChildren(h("option", { value: "", text: "— choose the column with the identifier —" }),
      ...cols.map((c) => h("option", { value: c, text: c })));
    column.value = cols.includes(want) ? want : "";
  };
  const body = h("div", { class: "section-body" });
  const sync = () => body.classList.toggle("muted-section", !on.checked);
  on.addEventListener("change", sync);
  body.append(h("div", { class: "grid-2" },
      field("Identifier type", match, "PO number, asset code, material number or GR number."),
      field("Report column with the identifier", column, "Remarks are matched exactly on this column; every line with that identifier gets the remark.")),
    h("p", { class: "hint", text: 'Adds the column "Remarks (as of dd-Mon-yyyy)" after an upload has been accepted. The assigned employees and administrators upload the remarks with the task\'s Remarks button. Needs PharmEvo Hub runner 1.2.26: until the runner is updated, runs of a task with remarks switched on wait in the queue.' }));
  sync();
  const el = h("section", { class: "card form-card" }, h("div", { class: "card-head" }, h("h2", { text: "5. Remarks (optional)" }),
    h("label", { class: "toggle" }, on, " Add a Remarks column")), body);
  const apply = (config) => {
    if (!on.checked && !had) return config;                      // never had remarks: unchanged
    if (on.checked && !column.value) throw new Error("Remarks: choose the report column that holds the identifier.");
    return { ...config, remarks: { enabled: on.checked, match: match.value, column: column.value || r.column } };
  };
  return { el, fill, apply };
}
