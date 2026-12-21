import { logout, requireSession } from "./auth.js";
import { GOOGLE_SHEETS_URL } from "./supabase-config.js";
import { canExport, revealExportControls } from "./export-access.js";
import { createQcFilters, loadQcRows } from "./qc-filters.js";
import { supabase } from "./supabase-client.js";
import { createQcView, quoteQcCsv, showQcMessage } from "./qc-view.js";
import { NSMHP_ROUTES } from "./nsmhp-fields.js";

const session = await requireSession({ project: "nsmhp", roles: ["QC", "Admin", "Super User"] });

let corrections = [];
let deoErrors = [];
const view = createQcView();
const filters = createQcFilters(render);
const keyOf = (row) => `${row.serial_no}|${row.route}|${row.wave}`;
const correctionKey = (row) => `${keyOf(row)}|${row.field_name}`;

if (session) {
  document.getElementById("qcUser").textContent = `${session.name} (${session.role})`;
  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("refreshBtn").addEventListener("click", load);
  document.getElementById("csvBtn").addEventListener("click", downloadCsv);
  document.getElementById("errorCsvBtn").addEventListener("click", downloadErrorsCsv);
  document.getElementById("sheetsBtn").addEventListener("click", pushSheets);
  revealExportControls("nsmhp", ["exportPanelLink", "csvBtn", "errorCsvBtn", "sheetsBtn"]
    .map((id) => document.getElementById(id)));
  load();
}

// Pairs only records from the same participant, route, and assessment wave.
async function load() {
  if (!view.start()) return;
  try {
    const [records, savedCorrections, errors] = await Promise.all([
      loadQcRows("nsmhp_records"),
      loadQcRows("nsmhp_corrections"),
      loadQcRows("nsmhp_deo_errors"),
    ]);
    corrections = savedCorrections;
    deoErrors = errors;
    const byKey = new Map();
    records.forEach((row) => {
      const key = keyOf(row);
      if (!byKey.has(key)) byKey.set(key, { key, serial_no: row.serial_no, route: row.route, wave: row.wave });
      byKey.get(key)[row.stream] = row;
    });
    filters.load([...byKey.values()]);
    view.success();
  } catch (error) {
    view.fail(error);
  } finally {
    view.finish();
  }
}

function differences(pair) {
  if (!pair.A || !pair.B) return [];
  const a = pair.A.numeric_data || {};
  const b = pair.B.numeric_data || {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((field) => String(a[field] ?? "") !== String(b[field] ?? ""))
    .map((field) => ({ field, a: a[field], b: b[field], corrected: corrections.some((row) => correctionKey(row) === `${pair.key}|${field}`) }));
}

function render() {
  const pairs = filters.selected;
  const a = pairs.filter((p) => p.A).length;
  const b = pairs.filter((p) => p.B).length;
  const missing = pairs.filter((p) => !p.A || !p.B).length;
  const open = pairs.filter((p) => differences(p).some((d) => !d.corrected)).length;
  const validated = pairs.filter((p) => p.A && p.B && differences(p).every((d) => d.corrected)).length;
  const source = "NSMHP Stream A and Stream B records";
  const reviewed = "NSMHP records and QC corrections";
  view.overview({
    target: "stats",
    unit: "assessments",
    total: pairs.length,
    validated,
    open,
    missing,
    cards: [
      { label: "Stream A received", value: a, definition: "Assessments with a Stream A record. An assessment is one serial, route and wave.", source },
      { label: "Stream B received", value: b, definition: "Assessments with a Stream B record. The base is every assessment found in either stream.", source },
      { label: "Validated", value: validated, definition: "Assessments with both streams where every numeric field agrees or has a saved correction.", source: reviewed },
      { label: "Differences to review", value: open, definition: "Assessments with both streams and at least one numeric difference without a saved correction.", source: reviewed, link: { href: "#review", label: "Review differences" } },
      { label: "Missing a stream", value: missing, definition: "Assessments with only one stream for the same serial, route and wave.", source, link: { href: "#review", label: "See cases to review" } },
    ],
  });
  document.getElementById("reviewCount").textContent = `${(open + missing).toLocaleString("en-US")} of ${pairs.length.toLocaleString("en-US")} assessments`;
  const cases = document.getElementById("cases");
  cases.replaceChildren();
  pairs.forEach((pair) => {
    const pending = differences(pair).filter((d) => !d.corrected);
    if (!pending.length && pair.A && pair.B) return;
    const article = document.createElement("article");
    article.className = "case-card";
    const head = document.createElement("div");
    head.className = "case-head";
    const heading = document.createElement("h3");
    heading.className = "case-title";
    heading.textContent = `${NSMHP_ROUTES[pair.route]} | ${pair.wave} | Serial ${pair.serial_no}`;
    head.append(heading);
    article.append(head);
    if (!pair.A || !pair.B) {
      const note = document.createElement("span"); note.className = "pending"; note.textContent = `Missing Stream ${pair.A ? "B" : "A"}.`;
      head.append(note);
    } else {
      const count = document.createElement("span");
      count.className = "pending";
      count.textContent = `${pending.length} ${pending.length === 1 ? "field" : "fields"} to review`;
      head.append(count);
      const scroll = document.createElement("div");
      scroll.className = "scroll";
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", `Differences for serial ${pair.serial_no}`);
      const table = document.createElement("table");
      const header = table.createTHead().insertRow();
      ["Field", "Stream A", "Stream B", "Correction"].forEach((name) => { const th = document.createElement("th"); th.textContent = name; header.appendChild(th); });
      const body = table.createTBody();
      pending.forEach((diff) => {
        const row = document.createElement("tr");
        const name = document.createElement("td"); name.textContent = diff.field;
        const aValue = document.createElement("td"); aValue.textContent = diff.a ?? "–";
        const bValue = document.createElement("td"); bValue.textContent = diff.b ?? "–";
        const action = document.createElement("td");
        const controls = document.createElement("div");
        controls.className = "field-actions";
        const select = document.createElement("select");
        select.setAttribute("aria-label", `Correction source for ${diff.field}`);
        [["", "Choose"], ["A", "Use A"], ["B", "Use B"], ["manual", "Manual"]].forEach(([value, label]) => select.appendChild(new Option(label, value)));
        const manual = document.createElement("input"); manual.placeholder = "Correct value"; manual.hidden = true;
        manual.setAttribute("aria-label", `Correct value for ${diff.field}`);
        select.addEventListener("change", () => { manual.hidden = select.value !== "manual"; });
        const save = document.createElement("button"); save.type = "button"; save.className = "btn primary"; save.textContent = "Save";
        save.addEventListener("click", () => saveCorrection(pair, diff, select.value, manual.value));
        controls.append(select, manual, save); action.append(controls);
        row.append(name, aValue, bValue, action); body.append(row);
      });
      scroll.appendChild(table); article.appendChild(scroll);
    }
    cases.appendChild(article);
  });
  if (!cases.childElementCount) cases.innerHTML = '<p class="empty">No cases require review.</p>';
  renderErrorReport();
}

function visibleErrors() {
  if (!filters.active) return deoErrors;
  const keys = new Set(filters.selected.map((pair) => pair.key));
  return deoErrors.filter((error) => keys.has(keyOf(error)));
}

function renderErrorReport() {
  const report = document.getElementById("errorReport");
  report.replaceChildren();
  const errors = visibleErrors();
  if (!errors.length) { report.innerHTML = '<p class="empty">No confirmed errors.</p>'; return; }
  const grouped = new Map();
  errors.forEach((error) => {
    const name = error.deo_name || "Unknown DEO";
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push(error);
  });
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  ["DEO", "Incorrect entries", "Fields"].forEach((label) => { const th = document.createElement("th"); th.textContent = label; header.appendChild(th); });
  const body = table.createTBody();
  grouped.forEach((items, name) => {
    const row = document.createElement("tr");
    [name, items.length, [...new Set(items.map((item) => item.field_name))].join(", ")].forEach((value) => {
      const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell);
    });
    body.append(row);
  });
  report.appendChild(table);
}

// Stores one selected value per field, keeping route and wave in the correction key.
async function saveCorrection(pair, diff, source, manual) {
  const value = source === "A" ? diff.a : source === "B" ? diff.b : manual.trim();
  if (!source || value === "" || value === undefined || value === null) { showQcMessage("Choose A, B, or enter a manual value.", "warning"); return; }
  const row = { serial_no: pair.serial_no, route: pair.route, wave: pair.wave, field_name: diff.field, correct_value: String(value), qc_user_id: session.id };
  const { error } = await supabase.from("nsmhp_corrections").upsert(row, { onConflict: "serial_no,route,wave,field_name" });
  if (error) { showQcMessage(error.message, "error"); return; }
  for (const stream of ["A", "B"]) {
    const record = pair[stream];
    const wrongValue = record.numeric_data?.[diff.field];
    const existingError = deoErrors.find((item) => correctionKey(item) === `${pair.key}|${diff.field}` && item.stream === stream);
    if (String(wrongValue ?? "") !== String(value)) {
      const errorRow = { serial_no: pair.serial_no, route: pair.route, wave: pair.wave, stream, field_name: diff.field, wrong_value: String(wrongValue ?? ""), deo_id: record.deo_id, deo_name: record.deo_name };
      const { error: trackingError } = await supabase.from("nsmhp_deo_errors").upsert(errorRow, { onConflict: "serial_no,route,wave,stream,field_name" });
      if (trackingError) { showQcMessage(`Correction saved, but error tracking failed. ${trackingError.message}`, "error"); return; }
    } else if (existingError) {
      const { error: deleteError } = await supabase.from("nsmhp_deo_errors").delete().eq("id", existingError.id);
      if (deleteError) { showQcMessage(`Correction saved, but error tracking failed. ${deleteError.message}`, "error"); return; }
    }
  }
  await load();
}

function validatedDataset() {
  return filters.selected.filter((p) => p.A && p.B && differences(p).every((d) => d.corrected)).map((pair) => {
    const result = { ...pair.A.record_data, project: "nsmhp", route: pair.route, wave: pair.wave, Serial_No: pair.serial_no };
    corrections.filter((row) => keyOf(row) === pair.key).forEach((row) => { result[row.field_name] = row.correct_value; });
    return result;
  });
}

async function downloadCsv() {
  if (!await canExport("nsmhp")) {
    showQcMessage("Your account does not have export permission.", "warning");
    return;
  }
  const rows = validatedDataset();
  if (!rows.length) { showQcMessage("No validated records to download.", "warning"); return; }
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csv = [columns.map(quoteQcCsv).join(","), ...rows.map((row) => columns.map((key) => quoteQcCsv(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_validated.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadErrorsCsv() {
  if (!await canExport("nsmhp")) {
    showQcMessage("Your account does not have export permission.", "warning");
    return;
  }
  const errors = visibleErrors();
  if (!errors.length) { showQcMessage("No confirmed errors to download.", "warning"); return; }
  const keys = ["deo_name", "serial_no", "route", "wave", "stream", "field_name", "wrong_value"];
  const csv = [keys.map(quoteQcCsv).join(","), ...errors.map((row) => keys.map((key) => quoteQcCsv(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_deo_errors.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function pushSheets() {
  if (!await canExport("nsmhp")) {
    showQcMessage("Your account does not have export permission.", "warning");
    return;
  }
  const rows = validatedDataset();
  if (!rows.length) { showQcMessage("No validated records to export.", "warning"); return; }
  try {
    for (const row of rows) await fetch(GOOGLE_SHEETS_URL, { method: "POST", mode: "no-cors", body: JSON.stringify({ ...row, qc_exported: true }) });
    showQcMessage(`${rows.length} records sent to Google Sheets. Check the sheet to confirm receipt.`);
  } catch (error) { showQcMessage(error.message, "error"); }
}
