// PharmEvo Hub portal - Staging test (migration 20261228014800, administrators only; a tab of Runner Management).
// One test of one runner package with one report definition, run by the shared runner with the administrator's own saved password.
// The database decides everything (bah.admin_request_staging). Approval needs the Hub password again: it opens a second, short sign-in that is
// used for the approval only and closed at once. Loaded after admin_ops.js, before app.js.
const ST_OPEN = ["requested", "running"];
const ST_BADGE = { succeeded: "ok", failed: "bad", expired: "warn", cancelled: "", requested: "info", running: "warn" };
const ST_BUCKET = "bah-staging";
// changes in these files touch sign-in, passwords, connections or the runner's own control: shown as a warning before the approval
const ST_SENSITIVE = /^(bah_runner\/(auth|credentials|connection)\/|bah_runner\/session\.py|bah_runner\/agent\/(cloud|client|sealing|staging|staging_host|update|activate|local|setup)\.py|config\/|installer\/)/;

async function stStorage(path, opts = {}) {
  const r = await fetch(`${PROJECT}/storage/v1/object/${path}`, { ...opts, headers: { apikey: KEY, authorization: `Bearer ${await token()}`, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error("The file could not be read.");
  return r;
}
const stHex = async (buf) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((x) => x.toString(16).padStart(2, "0")).join("");

// MANIFEST.sha256 of a release package: {file: checksum}. The downloaded package must have the checksum of its release record.
async function stManifest(rel) {
  const buf = await (await stStorage(`authenticated/${RELEASE_BUCKET}/${rel.object_path}`)).arrayBuffer();
  if (await stHex(buf) !== rel.sha256) throw new Error(`The stored package ${rel.version} does not have the checksum of its release record.`);
  const v = new DataView(buf), bytes = new Uint8Array(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("The package is not a zip file.");
  for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), n = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    if (new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + n)) === "MANIFEST.sha256") {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = bytes.slice(start, start + size);
      const text = method === 0 ? new TextDecoder().decode(data)
        : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      return Object.fromEntries(text.split(/\r?\n/).filter(Boolean).map((l) => [l.slice(66), l.slice(0, 64)]));
    }
    at += 46 + n + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  throw new Error("The package has no manifest.");
}
function stDiff(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((f) => a[f] !== b[f])
    .map((f) => ({ file: f, what: !a[f] ? "new" : !b[f] ? "removed" : "changed", sensitive: ST_SENSITIVE.test(f) }));
}

// The approval itself: sign in again, approve with that sign-in, close it.
async function stApprove(password, args) {
  const s = await authPost("/token?grant_type=password", { email: me.email, password });
  const head = { apikey: KEY, authorization: `Bearer ${s.access_token}` };
  try {
    const r = await fetch(`${REST}/rpc/admin_request_staging`, { method: "POST", body: JSON.stringify(args),
      headers: { ...head, "content-type": "application/json", "accept-profile": "bah", "content-profile": "bah" } });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && j.message) || `Request failed (${r.status})`);
    return j;
  } finally { await fetch(`${AUTH}/logout?scope=local`, { method: "POST", headers: head }).catch(() => null); }
}

function stForm(rels, active, tasks, open) {
  const usable = rels.filter((r) => ["testing", "stable"].includes(r.status) && r.checksum_verified_at).sort((a, b) => vcmp(b.version, a.version)).slice(0, 15);
  const err = h("div", { class: "error", role: "alert" }), changes = h("div", {});
  const pick = h("select", { required: true }, ...usable.map((r) => h("option", { value: r.id,
    text: `${r.version} (${r.status}${active && r.version === active.version ? ", running on the VM now" : ""})` })));
  const name = h("input", { type: "text", maxlength: 120, required: true, placeholder: "For example: Maintenance Orders" });
  const from = h("select", {}, h("option", { value: "", text: "Paste it or choose a file" }), ...tasks.map((t) => h("option", { value: t.id, text: t.name })));
  const file = h("input", { type: "file", accept: ".json,application/json" });
  const def = h("textarea", { class: "email-body short", required: true, spellcheck: "false" });
  const pw = h("input", { type: "password", autocomplete: "current-password", required: true });
  const seen = h("input", { type: "checkbox" }), seenRow = h("label", { class: "field check", hidden: true }, seen, " I know that sign-in, password or connection files changed in this version");
  const btn = h("button", { class: "primary", type: "submit", text: "Approve and run once", disabled: true });
  let compared = null;                                         // the release the shown comparison belongs to
  const chosen = () => usable.find((r) => r.id === pick.value);
  const compare = async () => {
    const rel = chosen(); compared = null; btn.disabled = true; seen.checked = false; seenRow.hidden = true;
    if (!rel) return;
    changes.replaceChildren(h("p", { class: "muted", text: "Comparing the package with the runner on the VM…" }));
    try {
      const same = active && active.id === rel.id, [old, now] = same ? [null, null] : await Promise.all([active ? stManifest(active) : {}, stManifest(rel)]);
      if (chosen() !== rel) return;
      const d = same ? [] : stDiff(old, now), risky = d.some((x) => x.sensitive);
      changes.replaceChildren(h("p", {}, "SHA-256 ", h("span", { class: "mono", text: rel.sha256 })),
        same ? h("p", { class: "hint", text: "This is the version running now. Only the report definition is tested." })
          : h("details", { open: risky }, h("summary", { text: `${d.length} files differ from ${active ? active.version : "nothing (the running version is not in the release list)"}` }),
              h("ul", {}, ...d.map((x) => h("li", { class: x.sensitive ? "err" : "", text: `${x.file} - ${x.what}${x.sensitive ? " (sign-in, password or connection)" : ""}` })))));
      seenRow.hidden = !risky; compared = rel; btn.disabled = !!open;
    } catch (x) { if (chosen() === rel) changes.replaceChildren(h("p", { class: "err", text: x.message })); }
  };
  pick.addEventListener("change", compare);
  from.addEventListener("change", async () => {
    if (!from.value) return;
    try {
      const c = (await api(`/task_configs?select=config&task_id=eq.${from.value}`))[0];
      def.value = JSON.stringify(c.config, null, 2); if (!name.value) name.value = from.selectedOptions[0].textContent.slice(0, 120);
    } catch (x) { err.textContent = x.message; }
  });
  file.addEventListener("change", async () => { if (file.files[0]) { def.value = await file.files[0].text(); from.value = ""; } });
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const rel = chosen(), password = pw.value; let config;
    try { config = JSON.parse(def.value.replace(/^\uFEFF/, "")); } catch { err.textContent = "The report definition is not valid JSON."; return; }
    if (!rel || compared !== rel) return;
    if (!seenRow.hidden && !seen.checked) { err.textContent = "Confirm that you saw the changed sign-in files."; return; }
    btn.disabled = true; pw.value = "";
    try { await stApprove(password, { p_release: rel.id, p_sha256: rel.sha256, p_name: name.value.trim(), p_config: config }); render(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  } },
    h("label", { class: "field" }, "Runner version", pick), changes, seenRow,
    h("label", { class: "field" }, "Name of the test", name),
    h("label", { class: "field" }, "Report definition from an existing task", from),
    h("label", { class: "field" }, "Or a definition file", file),
    h("label", { class: "field" }, "Report definition (JSON)", def),
    h("label", { class: "field" }, "Your PharmEvo Hub password", pw), err, h("div", { class: "actions" }, btn));
  const card = h("div", { class: "card" }, h("h2", { text: "New staging test" }),
    h("p", { class: "hint", text: "The runner on the VM runs this version once, with your own saved SAP password, when no report is waiting. It sends no e-mail and changes no task. The approval is valid for 30 minutes." }),
    h("div", { class: "notice warn", text: "The tested version runs in the runner's own Windows account. Approve only a package that comes from your own release process." }),
    open ? h("p", { class: "muted", text: "Another test is open. Wait until it is finished." }) : null,
    usable.length ? form : h("p", { class: "muted", text: "No Testing or Stable release is available." }));
  if (usable.length) compare();
  return card;
}

function stRun(s, files) {
  const mine = files.filter((f) => f.run_id === s.id), r = s.result || {}, pics = h("div", {});
  const load = async (f, use) => { try { await use(await (await stStorage(`authenticated/${ST_BUCKET}/${f.object_path}`)).blob()); } catch (x) { alert(x.message); } };
  const show = (f) => load(f, (b) => new Promise((done) => {
    const fr = new FileReader();                                // data: address - the page allows no other image source
    fr.onload = () => { pics.replaceChildren(h("img", { src: fr.result, alt: `Screen at the end of the test ${s.name}`, class: "staging-shot" })); done(); };
    fr.readAsDataURL(b);
  }));
  const save = async (f) => {
    try {
      const j = await (await stStorage(`sign/${ST_BUCKET}/${f.object_path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiresIn: 300 }) })).json();
      saveFile(`${PROJECT}/storage/v1${j.signedURL}`, f.file_name);
    } catch (x) { alert(x.message); }
  };
  return h("div", { class: "card" }, h("h2", {}, s.name, " ", h("span", { class: `badge ${ST_BADGE[s.status] || ""}`, text: s.status === "requested" ? "waiting for the runner" : s.status })),
    h("dl", { class: "dl" }, h("dt", { text: "Runner version" }), h("dd", { text: s.version }), h("dt", { text: "Package SHA-256" }), h("dd", { class: "mono", text: s.package_sha256 }),
      h("dt", { text: "Approved" }), h("dd", { text: fmt(s.requested_at) }), h("dt", { text: "Finished" }), h("dd", { text: fmt(s.finished_at) }),
      ...(r.row_count === undefined ? [] : [h("dt", { text: "Rows" }), h("dd", { text: String(r.row_count) })]),
      ...(r.validation_status ? [h("dt", { text: "Validation" }), h("dd", { text: String(r.validation_status).replaceAll("_", " ") })] : [])),
    s.detail ? h("p", { class: s.status === "succeeded" ? "hint" : "err", text: s.detail }) : null,
    (s.config_problems || []).length ? h("details", {}, h("summary", { text: "The Hub does not accept this definition for a task yet" }), h("ul", {}, ...s.config_problems.map((p) => h("li", { text: p })))) : null,
    mine.length ? h("ul", {}, ...mine.map((f) => h("li", {}, f.file_name, " ", h("span", { class: "muted", text: `${Math.max(1, Math.round(f.size_bytes / 1024))} KB ` }),
      f.removed_at ? h("span", { class: "muted", text: "removed after 30 days" }) : h("button", { type: "button", class: "small secondary", text: f.file_name.endsWith(".png") ? "Show" : "Download",
        onclick: () => (f.file_name.endsWith(".png") ? show(f) : save(f)) })))) : null, pics,
    s.status === "requested" ? h("div", { class: "actions" }, h("button", { type: "button", class: "secondary small", text: "Cancel", onclick: async () => {
      if (!confirm("Cancel this staging test?")) return;
      try { await rpc("admin_cancel_staging", { p_run: s.id }); render(); } catch (x) { alert(x.message); } } })) : null);
}

async function adminStaging() {
  const cols = "id,name,version,package_sha256,config_problems,requested_at,status,finished_at,detail,result";
  const min = await optionalRpc("staging_min_runner", {}, null);
  if (!min) return [h("div", { class: "notice", text: "Staging tests become available after their database update." })];
  const [rels, central, runs, tasks] = await Promise.all([api("/runner_releases?select=*&order=created_at.desc"),
    api("/runners?select=id,name,version,last_seen_at&status=eq.active&mode=eq.shared"), api(`/staging_runs?select=${cols}&order=requested_at.desc&limit=10`),
    api("/tasks?select=id,name&status=eq.active&report_kind=in.(standard,dynamic,month_end_pack)&order=name")]);
  const files = runs.length ? await api(`/staging_files?select=*&run_id=in.(${runs.map((r) => r.id).join(",")})&order=file_name`) : [];
  const ver = central.length === 1 ? String(central[0].version || "").replace(/^cloud-/, "") : "", open = runs.find((r) => ST_OPEN.includes(r.status)) || null;
  const out = [];
  if (!ver) out.push(h("div", { class: "notice warn", text: "No shared runner is registered." }));
  else if (vcmp(ver, min) < 0) out.push(h("div", { class: "notice warn", text: `The runner on the VM is ${ver}. Staging tests need ${min} or newer.` }));
  else out.push(stForm(rels, rels.find((r) => r.version === ver) || null, tasks, open));
  out.push(...runs.map((r) => stRun(r, files)));
  if (!runs.length) out.push(h("p", { class: "muted", text: "No staging tests yet." }));
  if (open) {                                                   // follow it until it is finished (stops when the page is left)
    const mark = out[out.length - 1];
    const poll = async () => {
      if (!mark.isConnected) return;
      try { const s = (await api(`/staging_runs?select=status&id=eq.${open.id}`))[0]; if (s && s.status !== open.status) { render(); return; } } catch { /* try again */ }
      setTimeout(poll, 5000);
    };
    setTimeout(poll, 5000);
  }
  return out;
}
