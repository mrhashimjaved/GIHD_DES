import { getSession } from "./auth.js";
import { GOOGLE_SHEETS_URL } from "./supabase-config.js";
import { supabase } from "./supabase-client.js";
import { NSMHP_ROUTES } from "./nsmhp-fields.js";

const session = getSession();
if (!session || session.role !== "QC" || !["Arsalan", "Fatima"].includes(session.name)) {
  window.location.replace("login.html");
} else {
  document.getElementById("refreshBtn").addEventListener("click", load);
  document.getElementById("csvBtn").addEventListener("click", downloadCsv);
  document.getElementById("errorCsvBtn").addEventListener("click", downloadErrorsCsv);
  document.getElementById("sheetsBtn").addEventListener("click", pushSheets);
  load();
}

let pairs = [];
let corrections = [];
let deoErrors = [];
const message = document.getElementById("message");
const keyOf = (row) => `${row.serial_no}|${row.route}|${row.wave}`;
const correctionKey = (row) => `${keyOf(row)}|${row.field_name}`;

// Pairs only records from the same participant, route, and assessment wave.
async function load() {
  message.textContent = "Loading...";
  const [recordsResult, correctionsResult, errorsResult] = await Promise.all([
    supabase.from("nsmhp_records").select("*"),
    supabase.from("nsmhp_corrections").select("*"),
    supabase.from("nsmhp_deo_errors").select("*"),
  ]);
  if (recordsResult.error || correctionsResult.error || errorsResult.error) {
    message.textContent = (recordsResult.error || correctionsResult.error || errorsResult.error).message;
    return;
  }
  corrections = correctionsResult.data || [];
  deoErrors = errorsResult.data || [];
  const byKey = new Map();
  (recordsResult.data || []).forEach((row) => {
    const key = keyOf(row);
    if (!byKey.has(key)) byKey.set(key, { key, serial_no: row.serial_no, route: row.route, wave: row.wave });
    byKey.get(key)[row.stream] = row;
  });
  pairs = [...byKey.values()];
  render();
  message.textContent = "";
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
  const a = pairs.filter((p) => p.A).length;
  const b = pairs.filter((p) => p.B).length;
  const missing = pairs.filter((p) => !p.A || !p.B).length;
  const open = pairs.filter((p) => differences(p).some((d) => !d.corrected)).length;
  const validated = pairs.filter((p) => p.A && p.B && differences(p).every((d) => d.corrected)).length;
  const stats = document.getElementById("stats");
  stats.replaceChildren();
  [["Stream A", a], ["Stream B", b], ["Validated", validated], ["Differences", open], ["Missing stream", missing]].forEach(([label, value]) => {
    const item = document.createElement("div"); item.className = "stat";
    const number = document.createElement("strong"); number.textContent = value;
    item.append(number, label); stats.appendChild(item);
  });
  const cases = document.getElementById("cases");
  cases.replaceChildren();
  pairs.forEach((pair) => {
    const pending = differences(pair).filter((d) => !d.corrected);
    if (!pending.length && pair.A && pair.B) return;
    const article = document.createElement("article");
    const heading = document.createElement("h3");
    heading.textContent = `${NSMHP_ROUTES[pair.route]} | ${pair.wave} | Serial ${pair.serial_no}`;
    article.appendChild(heading);
    if (!pair.A || !pair.B) {
      const note = document.createElement("p"); note.textContent = `Missing Stream ${pair.A ? "B" : "A"}.`;
      article.appendChild(note);
    } else {
      const scroll = document.createElement("div"); scroll.className = "scroll";
      const table = document.createElement("table");
      const header = document.createElement("tr");
      ["Field", "Stream A", "Stream B", "Correction"].forEach((name) => { const th = document.createElement("th"); th.textContent = name; header.appendChild(th); });
      table.appendChild(header);
      pending.forEach((diff) => {
        const row = document.createElement("tr");
        const name = document.createElement("td"); name.textContent = diff.field;
        const aValue = document.createElement("td"); aValue.className = "diff"; aValue.textContent = diff.a ?? "(blank)";
        const bValue = document.createElement("td"); bValue.className = "diff"; bValue.textContent = diff.b ?? "(blank)";
        const action = document.createElement("td");
        const select = document.createElement("select");
        [["", "Choose"], ["A", "Use A"], ["B", "Use B"], ["manual", "Manual"]].forEach(([value, label]) => select.appendChild(new Option(label, value)));
        const manual = document.createElement("input"); manual.placeholder = "Correct value"; manual.hidden = true;
        select.addEventListener("change", () => { manual.hidden = select.value !== "manual"; });
        const save = document.createElement("button"); save.textContent = "Save";
        save.addEventListener("click", () => saveCorrection(pair, diff, select.value, manual.value));
        action.append(select, manual, save); row.append(name, aValue, bValue, action); table.appendChild(row);
      });
      scroll.appendChild(table); article.appendChild(scroll);
    }
    cases.appendChild(article);
  });
  if (!cases.childElementCount) cases.textContent = "No cases require review.";
  renderErrorReport();
}

function renderErrorReport() {
  const report = document.getElementById("errorReport");
  report.replaceChildren();
  if (!deoErrors.length) { report.textContent = "No confirmed errors."; return; }
  const grouped = new Map();
  deoErrors.forEach((error) => {
    const name = error.deo_name || "Unknown DEO";
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push(error);
  });
  const table = document.createElement("table");
  const header = document.createElement("tr");
  ["DEO", "Incorrect entries", "Fields"].forEach((label) => { const th = document.createElement("th"); th.textContent = label; header.appendChild(th); });
  table.appendChild(header);
  grouped.forEach((items, name) => {
    const row = document.createElement("tr");
    [name, items.length, [...new Set(items.map((item) => item.field_name))].join(", ")].forEach((value) => {
      const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell);
    });
    table.appendChild(row);
  });
  report.appendChild(table);
}

// Stores one selected value per field, keeping route and wave in the correction key.
async function saveCorrection(pair, diff, source, manual) {
  const value = source === "A" ? diff.a : source === "B" ? diff.b : manual.trim();
  if (!source || value === "" || value === undefined || value === null) { message.textContent = "Choose A, B, or enter a manual value."; return; }
  const row = { serial_no: pair.serial_no, route: pair.route, wave: pair.wave, field_name: diff.field, correct_value: String(value), qc_user_id: session.id };
  const { error } = await supabase.from("nsmhp_corrections").upsert(row, { onConflict: "serial_no,route,wave,field_name" });
  if (error) { message.textContent = error.message; return; }
  for (const stream of ["A", "B"]) {
    const record = pair[stream];
    const wrongValue = record.numeric_data?.[diff.field];
    const existingError = deoErrors.find((item) => correctionKey(item) === `${pair.key}|${diff.field}` && item.stream === stream);
    if (String(wrongValue ?? "") !== String(value)) {
      const errorRow = { serial_no: pair.serial_no, route: pair.route, wave: pair.wave, stream, field_name: diff.field, wrong_value: String(wrongValue ?? ""), deo_id: record.deo_id, deo_name: record.deo_name };
      const { error: trackingError } = await supabase.from("nsmhp_deo_errors").upsert(errorRow, { onConflict: "serial_no,route,wave,stream,field_name" });
      if (trackingError) { message.textContent = `Correction saved, but error tracking failed: ${trackingError.message}`; return; }
    } else if (existingError) {
      const { error: deleteError } = await supabase.from("nsmhp_deo_errors").delete().eq("id", existingError.id);
      if (deleteError) { message.textContent = `Correction saved, but error tracking failed: ${deleteError.message}`; return; }
    }
  }
  await load();
}

function validatedDataset() {
  return pairs.filter((p) => p.A && p.B && differences(p).every((d) => d.corrected)).map((pair) => {
    const result = { ...pair.A.record_data, project: "nsmhp", route: pair.route, wave: pair.wave, Serial_No: pair.serial_no };
    corrections.filter((row) => keyOf(row) === pair.key).forEach((row) => { result[row.field_name] = row.correct_value; });
    return result;
  });
}

function downloadCsv() {
  const rows = validatedDataset();
  if (!rows.length) { message.textContent = "No validated records to download."; return; }
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [columns.map(escape).join(","), ...rows.map((row) => columns.map((key) => escape(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_validated.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadErrorsCsv() {
  if (!deoErrors.length) { message.textContent = "No confirmed errors to download."; return; }
  const keys = ["deo_name", "serial_no", "route", "wave", "stream", "field_name", "wrong_value"];
  const quote = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [keys.join(","), ...deoErrors.map((row) => keys.map((key) => quote(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_deo_errors.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function pushSheets() {
  const rows = validatedDataset();
  if (!rows.length) { message.textContent = "No validated records to export."; return; }
  try {
    for (const row of rows) await fetch(GOOGLE_SHEETS_URL, { method: "POST", mode: "no-cors", body: JSON.stringify({ ...row, qc_exported: true }) });
    message.textContent = `${rows.length} records sent to Google Sheets. Verify receipt in the sheet.`;
  } catch (error) { message.textContent = error.message; }
}
