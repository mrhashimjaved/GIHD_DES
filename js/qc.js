import { GOOGLE_SHEETS_URL } from "./supabase-config.js";
import { logout, requireSession } from "./auth.js";
import { createQcView, quoteQcCsv } from "./qc-view.js";
import { canExport, revealExportControls } from "./export-access.js";
import { createQcFilters, loadQcRows } from "./qc-filters.js";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";

const state = {
  corrections: [],
  errors: [],
};

const els = {
  qcUser: document.getElementById("qcUser"),
  logoutBtn: document.getElementById("logoutBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  downloadCsvBtn: document.getElementById("downloadCsvBtn"),
  pushSheetsBtn: document.getElementById("pushSheetsBtn"),
  errorCsvBtn: document.getElementById("errorCsvBtn"),
  mismatchCount: document.getElementById("mismatchCount"),
  mismatchList: document.getElementById("mismatchList"),
  problemList: document.getElementById("problemList"),
  errorReport: document.getElementById("errorReport"),
  toastWrap: document.getElementById("toastWrap"),
};

const view = createQcView();
const filters = createQcFilters(render);
const session = await requireSession({ project: "gihd", roles: ["QC", "Admin", "Super User"] });
init();

async function init() {
  if (!session) return;
  els.qcUser.textContent = `${session.name} (${session.role})`;
  bindEvents();
  revealExportControls("gihd", [els.downloadCsvBtn, els.pushSheetsBtn, els.errorCsvBtn]);
  await loadDashboard();
}

function bindEvents() {
  els.logoutBtn.addEventListener("click", logout);
  els.refreshBtn.addEventListener("click", loadDashboard);
  els.downloadCsvBtn.addEventListener("click", downloadValidatedCsv);
  els.pushSheetsBtn.addEventListener("click", pushValidatedToSheets);
  els.errorCsvBtn.addEventListener("click", downloadErrorReportCsv);
}

async function loadDashboard() {
  if (!isSupabaseConfigured) {
    view.fail(new Error("The Supabase connection is not configured."));
    return;
  }

  if (!view.start()) return;
  setBusy(true);
  try {
    const [records, corrections, errors] = await Promise.all([
      loadQcRows("records", "*", "serial_no"),
      loadQcRows("qc_corrections", "*", "timestamp", false),
      loadQcRows("deo_errors", "*, users(name)", "timestamp", false),
    ]);

    state.corrections = corrections;
    state.errors = errors;
    filters.load(compareStreams(records, corrections));
    view.success();
  } catch (error) {
    view.fail(error);
  } finally {
    setBusy(false);
    view.finish();
  }
}

function compareStreams(records, corrections) {
  const correctionsByKey = new Set(
    corrections.map((correction) => `${correction.serial_no}|${correction.field_name}`)
  );
  const bySerial = new Map();

  records.forEach((record) => {
    const serial = String(record.serial_no);
    if (!bySerial.has(serial)) bySerial.set(serial, {});
    bySerial.get(serial)[record.stream] = record;
  });

  return [...bySerial.entries()].map(([serialNo, pair]) => {
    const streamA = pair.A;
    const streamB = pair.B;
    const status = !streamA || !streamB ? "problem" : "complete";
    const differences = [];

    if (streamA && streamB) {
      const numericA = streamA.numeric_data || {};
      const numericB = streamB.numeric_data || {};
      const fields = [...new Set([...Object.keys(numericA), ...Object.keys(numericB)])].sort();

      fields.forEach((fieldName) => {
        const valueA = numericA[fieldName];
        const valueB = numericB[fieldName];
        const resolved = correctionsByKey.has(`${serialNo}|${fieldName}`);
        if (String(valueA) !== String(valueB)) {
          differences.push({ fieldName, valueA, valueB, resolved });
        }
      });
    }

    return {
      serialNo,
      streamA,
      streamB,
      status,
      differences,
      isPerfect: streamA && streamB && differences.length === 0,
      isResolved: streamA && streamB && differences.length > 0 && differences.every((diff) => diff.resolved),
    };
  });
}

function render() {
  renderStats();
  renderMismatches();
  renderProblems();
  renderErrorReport();
}

function getStats() {
  const streamA = filters.selected.filter((item) => item.streamA).length;
  const streamB = filters.selected.filter((item) => item.streamB).length;
  const perfect = filters.selected.filter((item) => item.isPerfect || item.isResolved).length;
  const differences = filters.selected.filter(
    (item) => item.differences.length > 0 && !item.isResolved
  ).length;
  const problematic = filters.selected.filter((item) => item.status === "problem").length;

  return { streamA, streamB, perfect, differences, problematic };
}

function renderStats() {
  const stats = getStats();
  const source = "GIHD Stream A and Stream B records";
  const reviewed = "GIHD records and QC corrections";
  view.overview({
    target: "statsGrid",
    unit: "serials",
    total: filters.selected.length,
    validated: stats.perfect,
    open: stats.differences,
    missing: stats.problematic,
    cards: [
      { label: "Stream A received", value: stats.streamA, definition: "Serials with a Stream A record. The base is every serial found in either stream.", source },
      { label: "Stream B received", value: stats.streamB, definition: "Serials with a Stream B record. The base is every serial found in either stream.", source },
      { label: "Validated", value: stats.perfect, definition: "Serials with both streams where every numeric field agrees or has a saved correction.", source: reviewed },
      { label: "Differences to review", value: stats.differences, definition: "Serials with both streams and at least one differing numeric field without a saved correction.", source: reviewed, link: { href: "#review", label: "Review differences" } },
      { label: "Missing a stream", value: stats.problematic, definition: "Serials with a record in only one of the two streams.", source, link: { href: "#missing", label: "See missing streams" } },
    ],
  });
}

function renderMismatches() {
  const openCases = filters.selected.filter(
    (item) => item.differences.length > 0 && !item.isResolved
  );
  els.mismatchCount.textContent = `${openCases.length.toLocaleString("en-US")} of ${filters.selected.length.toLocaleString("en-US")} serials`;

  if (openCases.length === 0) {
    els.mismatchList.innerHTML = '<div class="empty">No unresolved numeric mismatches found.</div>';
    return;
  }

  els.mismatchList.innerHTML = openCases.map(renderCaseCard).join("");
  document.querySelectorAll("[data-save-correction]").forEach((button) => {
    button.addEventListener("click", () => saveCorrectionFromButton(button));
  });
}

function renderCaseCard(item) {
  const rows = item.differences
    .map((diff) => {
      const rowId = `${cssSafe(item.serialNo)}_${cssSafe(diff.fieldName)}`;
      return `
        <tr>
          <td>${escapeHtml(diff.fieldName)}</td>
          <td>${escapeHtml(diff.valueA ?? "–")}</td>
          <td>${escapeHtml(diff.valueB ?? "–")}</td>
          <td>
            ${
              diff.resolved
                ? '<span class="resolved">Resolved</span>'
                : `<div class="field-actions">
                    <button class="btn" data-save-correction data-source="A" data-serial="${escapeAttr(item.serialNo)}" data-field="${escapeAttr(diff.fieldName)}">Use A</button>
                    <button class="btn" data-save-correction data-source="B" data-serial="${escapeAttr(item.serialNo)}" data-field="${escapeAttr(diff.fieldName)}">Use B</button>
                    <input class="manual-input" id="manual_${rowId}" placeholder="Correct value" aria-label="Correct value for ${escapeAttr(diff.fieldName)}">
                    <button class="btn primary" data-save-correction data-source="manual" data-input="manual_${rowId}" data-serial="${escapeAttr(item.serialNo)}" data-field="${escapeAttr(diff.fieldName)}">Save</button>
                  </div>`
            }
          </td>
        </tr>`;
    })
    .join("");

  const pending = item.differences.filter((diff) => !diff.resolved).length;
  return `
    <article class="case-card">
      <div class="case-head">
        <div>
          <h3 class="case-title">Serial ${escapeHtml(item.serialNo)}</h3>
          <div class="case-meta">A: ${escapeHtml(item.streamA?.deo_name || "Unknown")} | B: ${escapeHtml(item.streamB?.deo_name || "Unknown")}</div>
        </div>
        <span class="pending">${pending} ${pending === 1 ? "field" : "fields"} to review</span>
      </div>
      <div class="scroll" role="region" tabindex="0" aria-label="Differences for serial ${escapeAttr(item.serialNo)}">
      <table>
        <thead>
          <tr>
            <th>Field</th>
            <th>Stream A</th>
            <th>Stream B</th>
            <th>Correction</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
    </article>`;
}

function renderProblems() {
  const problems = filters.selected.filter((item) => item.status === "problem");
  if (problems.length === 0) {
    els.problemList.innerHTML = '<div class="empty">No missing stream pairs.</div>';
    return;
  }

  els.problemList.innerHTML = `
    <table>
      <thead><tr><th>Serial</th><th>Stream A</th><th>Stream B</th></tr></thead>
      <tbody>
        ${problems
          .map(
            (item) => `
              <tr>
                <td>${escapeHtml(item.serialNo)}</td>
                <td>${item.streamA ? "Present" : '<span class="diff">Missing</span>'}</td>
                <td>${item.streamB ? "Present" : '<span class="diff">Missing</span>'}</td>
              </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
}

function renderErrorReport() {
  const report = buildErrorReport();
  if (report.length === 0) {
    els.errorReport.innerHTML = '<div class="empty">No DEO errors recorded yet.</div>';
    return;
  }

  els.errorReport.innerHTML = `
    <table>
      <thead><tr><th>DEO</th><th>Incorrect entries</th><th>Fields</th></tr></thead>
      <tbody>
        ${report
          .map(
            (row) => `
              <tr>
                <td>${escapeHtml(row.deoName)}</td>
                <td>${row.count}</td>
                <td>${escapeHtml(row.fields.join(", "))}</td>
              </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
}

function buildErrorReport() {
  const map = new Map();

  const serials = new Set(filters.selected.map((item) => item.serialNo));
  state.errors.forEach((error) => {
    if (filters.active && !serials.has(String(error.serial_no))) return;
    const deoName = error.users?.name || "Unknown";
    if (!map.has(deoName)) map.set(deoName, { deoName, count: 0, fields: new Set() });
    const item = map.get(deoName);
    item.count += 1;
    item.fields.add(error.field_name);
  });

  return [...map.values()].map((item) => ({
    deoName: item.deoName,
    count: item.count,
    fields: [...item.fields].sort(),
  }));
}

async function saveCorrectionFromButton(button) {
  const serialNo = button.dataset.serial;
  const fieldName = button.dataset.field;
  const source = button.dataset.source;
  const comparison = filters.selected.find((item) => item.serialNo === serialNo);
  const diff = comparison?.differences.find((item) => item.fieldName === fieldName);

  if (!comparison || !diff) return;

  let correctValue = "";
  if (source === "A") correctValue = diff.valueA;
  if (source === "B") correctValue = diff.valueB;
  if (source === "manual") {
    correctValue = document.getElementById(button.dataset.input)?.value.trim();
    if (!correctValue) {
      showToast("Enter a manual correction value first.", "warning");
      return;
    }
  }

  const wrongRows = [];
  if (source === "A") wrongRows.push(buildErrorRow(comparison.streamB, serialNo, fieldName, diff.valueB));
  if (source === "B") wrongRows.push(buildErrorRow(comparison.streamA, serialNo, fieldName, diff.valueA));
  if (source === "manual") {
    wrongRows.push(buildErrorRow(comparison.streamA, serialNo, fieldName, diff.valueA));
    wrongRows.push(buildErrorRow(comparison.streamB, serialNo, fieldName, diff.valueB));
  }

  try {
    const correction = {
      serial_no: serialNo,
      field_name: fieldName,
      correct_value: String(correctValue),
      qc_user_id: session.id,
    };

    const { error: correctionError } = await supabase.from("qc_corrections").upsert(correction, {
      onConflict: "serial_no,field_name",
    });
    if (correctionError) throw correctionError;

    if (wrongRows.length > 0) {
      const { error: errorInsertError } = await supabase.from("deo_errors").insert(wrongRows);
      if (errorInsertError) throw errorInsertError;
    }

    showToast("Correction saved.", "success");
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function buildErrorRow(record, serialNo, fieldName, wrongValue) {
  return {
    deo_id: record?.deo_id || null,
    serial_no: serialNo,
    field_name: fieldName,
    wrong_value: String(wrongValue ?? ""),
  };
}

function getValidatedDataset() {
  const correctionMap = new Map(
    state.corrections.map((correction) => [
      `${correction.serial_no}|${correction.field_name}`,
      correction.correct_value,
    ])
  );

  return filters.selected
    .filter((item) => item.streamA && item.streamB)
    .filter((item) => item.differences.length === 0 || item.isResolved)
    .map((item) => {
      const record = { ...(item.streamA.record_data || {}) };
      item.differences.forEach((diff) => {
        const key = `${item.serialNo}|${diff.fieldName}`;
        if (correctionMap.has(key)) record[diff.fieldName] = correctionMap.get(key);
      });
      record.qc_status = "validated";
      record.qc_serial_no = item.serialNo;
      return record;
    });
}

async function pushValidatedToSheets() {
  if (!await canExport("gihd")) {
    showToast("Your account does not have export permission.", "warning");
    return;
  }
  const dataset = getValidatedDataset();
  if (dataset.length === 0) {
    showToast("No validated records available to export.", "warning");
    return;
  }

  setBusy(true);
  try {
    for (const record of dataset) {
      await fetch(GOOGLE_SHEETS_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...record, qc_exported: true }),
      });
    }
    showToast(`${dataset.length} validated records sent to Google Sheets. Check the sheet to confirm receipt.`, "success");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function downloadValidatedCsv() {
  if (!await canExport("gihd")) {
    showToast("Your account does not have export permission.", "warning");
    return;
  }
  const dataset = getValidatedDataset();
  if (dataset.length === 0) {
    showToast("No validated records available to download.", "warning");
    return;
  }
  downloadCsv("validated_dataset.csv", dataset);
}

async function downloadErrorReportCsv() {
  if (!await canExport("gihd")) {
    showToast("Your account does not have export permission.", "warning");
    return;
  }
  const report = buildErrorReport().map((row) => ({
    deo_name: row.deoName,
    incorrect_entries: row.count,
    error_types: row.fields.join("; "),
  }));

  if (report.length === 0) {
    showToast("No error report data available.", "warning");
    return;
  }

  downloadCsv("deo_error_report.csv", report);
}

function downloadCsv(filename, rows) {
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csv = [
    headers.map(quoteQcCsv).join(","),
    ...rows.map((row) => headers.map((header) => quoteQcCsv(row[header])).join(",")),
  ].join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setBusy(isBusy) {
  [els.refreshBtn, els.downloadCsvBtn, els.pushSheetsBtn, els.errorCsvBtn].forEach((button) => {
    button.disabled = isBusy;
  });
}

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastWrap.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}

function cssSafe(value) {
  return String(value).replace(/[^a-z0-9_-]/gi, "_");
}
