import { AGING_DAYS, agingCutoff, isAgingUnpaired } from "./overview-queues.js";
import { formatExportCount, sendConfirmedSheetRows, sheetDeliveryText, showQcExportResult } from "./export-receipts.js";
import { callPortal, logout, requireSession } from "./auth.js";
import { createQcView, quoteQcCsv } from "./qc-view.js";
import { canExport, revealExportControls } from "./export-access.js";
import { createQcFilters, loadQcRows, qcCaseLocation } from "./qc-filters.js?v=school-case-cards";
import { isSupabaseConfigured } from "./supabase-client.js";
import { QC_CHOICES, wireQcChoice } from "./qc-choice.js?v=save-focus";
import { initQcReportTabs, renderQcReport } from "./qc-report.js?v=unified-counts";
import { batchId, getBatchScope } from "./qc-batch-review.js";

const state = {
  corrections: [],
  errors: [],
  assignedDeos: [],
  rosterUnavailable: false,
  assignments: [],
  assignmentsUnavailable: false,
};
let selectedCaseSerial = null;
let editingCaseSerial = null;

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
const filters = createQcFilters((filterChanged) => {
  if (filterChanged) selectedCaseSerial = null;
  if (filterChanged) editingCaseSerial = null;
  render();
});
const queue = batchId ? null : new URLSearchParams(location.search).get("queue");
const missingStream = { "missing-a": "A", "missing-b": "B" }[queue];
const session = await requireSession({ project: "gihd", roles: ["QC", "Admin", "Super User"] });
init();

async function init() {
  if (!session) return;
  els.qcUser.textContent = `${session.name} (${session.role})`;
  initQcReportTabs();
  if (queue === "backlog") document.getElementById("reviewTitle").textContent = "Open QC backlog";
  if (missingStream) document.getElementById("missingTitle").textContent = `Missing Stream ${missingStream}`;
  if (queue === "aging") {
    document.getElementById("missingTitle").textContent = `Unpaired for more than ${AGING_DAYS} days`;
  }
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
    const inScope = await getBatchScope("gihd");
    state.rosterUnavailable = false;
    state.assignmentsUnavailable = false;
    const [records, corrections, errors, assignedDeos, assignments] = await Promise.all([
      loadQcRows("records", "*", "serial_no"),
      loadQcRows("qc_corrections", "*", "timestamp", false),
      loadQcRows("deo_errors", "*, users(name)", "timestamp", false),
      callPortal("des_project_deos", { project: "gihd" }).catch((error) => {
        if (error.code === "PGRST202") { state.rosterUnavailable = true; return []; }
        throw error;
      }),
      callPortal("des_reporting_case_files", { selected_project: "gihd" }).catch((error) => {
        if (error.code === "PGRST202") { state.assignmentsUnavailable = true; return []; }
        throw error;
      }),
    ]);

    state.corrections = corrections.filter(inScope);
    state.errors = errors.filter(inScope);
    state.assignedDeos = Array.isArray(assignedDeos) ? assignedDeos : [];
    state.assignments = assignments;
    filters.load(compareStreams(records.filter(inScope), state.corrections));
    view.success();
    return true;
  } catch (error) {
    view.fail(error);
    return false;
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
  renderDiscrepancyReport();
}

function renderDiscrepancyReport() {
  const saved = new Map(state.corrections.map((row) => [`${row.serial_no}|${row.field_name}`, row.correct_value]));
  const rows = filters.selected.filter((item) => item.streamA && item.streamB && item.differences.length && item.isResolved)
    .flatMap((item) => {
      const location = qcCaseLocation(item);
      return item.differences.map((diff) => ({
        caseKey: item.serialNo, caseLabel: `Serial ${item.serialNo}`, ...location,
        fieldName: diff.fieldName, valueA: diff.valueA, valueB: diff.valueB,
        correctValue: saved.get(`${item.serialNo}|${diff.fieldName}`),
        deoA: item.streamA.deo_name, deoB: item.streamB.deo_name,
        deoIdA: item.streamA.deo_id, deoIdB: item.streamB.deo_id,
      }));
    });
  const entries = filters.selected.flatMap((item) => [item.streamA, item.streamB].filter(Boolean));
  renderQcReport(rows, filters.scopeLabel, state.assignedDeos, entries, state.rosterUnavailable,
    "gihd", state.assignments, state.assignmentsUnavailable);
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
  const source = "Usual Imp. Stream A and Stream B records";
  const reviewed = "Usual Imp. records and QC corrections";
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
  const discrepancyCases = filters.selected.filter((item) => item.differences.length > 0);
  const openCases = discrepancyCases.filter((item) => !item.isResolved);
  els.mismatchCount.textContent = `${openCases.length.toLocaleString("en-US")} of ${filters.selected.length.toLocaleString("en-US")} serials`;
  document.getElementById("discrepancyCount").textContent = (queue === "backlog" ? openCases.length : discrepancyCases.length).toLocaleString("en-US");
  document.getElementById("discrepancyScope").textContent = filters.scopeLabel;
  document.getElementById("pendingCaseCount").textContent = `${openCases.length.toLocaleString("en-US")} ${openCases.length === 1 ? "case" : "cases"} still need review`;
  const selector = document.getElementById("caseSelector");
  if (!filters.schoolSelected) {
    selectedCaseSerial = editingCaseSerial = null;
    selector.innerHTML = '<p class="empty">Select a school to see its cases.</p>';
    els.mismatchList.replaceChildren();
    return;
  }
  const queueCases = queue === "backlog" ? openCases : discrepancyCases;
  const selectable = batchId ? filters.selected.filter((item) => item.streamA && item.streamB) : queueCases;
  if (!selectable.some((item) => item.serialNo === selectedCaseSerial)) selectedCaseSerial = null;
  selector.innerHTML = selectable.length
    ? selectable.map((item) => `<button class="btn" type="button" data-case-serial="${escapeAttr(item.serialNo)}" aria-pressed="${item.serialNo === selectedCaseSerial}">Serial ${escapeHtml(item.serialNo)} <small>${item.isPerfect ? "Streams agree" : item.isResolved ? "Resolved" : "To review"}</small></button>`).join("")
    : '<p class="empty">No discrepant cases match these filters.</p>';
  selector.querySelectorAll("[data-case-serial]").forEach((button) => button.addEventListener("click", () => {
    selectedCaseSerial = button.dataset.caseSerial;
    editingCaseSerial = null;
    renderMismatches();
    els.mismatchList.querySelector(".field-actions select")?.focus({ preventScroll: true });
  }));
  const selected = selectable.find((item) => item.serialNo === selectedCaseSerial);
  els.mismatchList.innerHTML = selected?.isPerfect ? '<p class="empty">Streams A and B agree on all numeric fields.</p>'
    : selected ? renderCaseCard(selected) : '<p class="empty">Select a case from the panel to review its differences.</p>';
  els.mismatchList.querySelectorAll(".field-actions").forEach((controls) => {
    wireQcChoice(controls.querySelector("select"), controls.querySelector(".manual-input"));
  });
  els.mismatchList.querySelector("[data-save-case]")?.addEventListener("click", (event) => saveCase(event.currentTarget, selected, selectable));
  els.mismatchList.querySelector("[data-edit-case]")?.addEventListener("click", () => {
    editingCaseSerial = selected.serialNo;
    renderMismatches();
    els.mismatchList.querySelector(".field-actions select")?.focus();
  });
  els.mismatchList.querySelector("[data-cancel-edit]")?.addEventListener("click", () => {
    editingCaseSerial = null;
    renderMismatches();
  });
}

function renderCaseCard(item) {
  const editing = editingCaseSerial === item.serialNo;
  const corrected = new Map(state.corrections.map((row) => [`${row.serial_no}|${row.field_name}`, row.correct_value]));
  const rows = item.differences
    .map((diff) => {
      return `
        <tr>
          <td>${escapeHtml(diff.fieldName)}</td>
          <td>${escapeHtml(diff.valueA ?? "–")}</td>
          <td>${escapeHtml(diff.valueB ?? "–")}</td>
          <td>
            ${
              diff.resolved && !editing
                ? `<span class="resolved">Verified: ${escapeHtml(corrected.get(`${item.serialNo}|${diff.fieldName}`) ?? "")}</span>`
                : `<div class="field-actions" data-field="${escapeAttr(diff.fieldName)}">
                    <select aria-label="Correction source for ${escapeAttr(diff.fieldName)}">
                      ${QC_CHOICES.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
                    </select>
                    <input class="manual-input" placeholder="Correct value" aria-label="Correct value for ${escapeAttr(diff.fieldName)}" hidden>
                    ${diff.resolved ? `<small>Previous: ${escapeHtml(corrected.get(`${item.serialNo}|${diff.fieldName}`) ?? "")}</small>` : ""}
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
        <div class="case-review-actions"><span class="${pending ? "pending" : "resolved"}">${pending ? `${pending} ${pending === 1 ? "field" : "fields"} to review` : "Resolved"}</span>${pending || editing ? '<button class="btn primary" type="button" data-save-case>Save case</button>' : '<button class="btn" type="button" data-edit-case>Edit verified case</button>'}${editing ? '<button class="btn" type="button" data-cancel-edit>Cancel</button>' : ""}</div>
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
  const cutoff = agingCutoff();
  const problems = filters.selected.filter((item) => item.status === "problem" &&
    (queue !== "aging" || isAgingUnpaired(item.streamA, item.streamB, cutoff)) &&
    (!missingStream || (missingStream === "A" ? !item.streamA : !item.streamB)));
  if (problems.length === 0) {
    els.problemList.textContent = queue === "aging" ? "No unpaired cases meet the aging threshold." : "No missing stream pairs.";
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

async function saveCase(button, comparison, queueCases) {
  const choices = comparison.differences.filter((diff) => editingCaseSerial === comparison.serialNo || !diff.resolved).map((diff) => {
    const controls = [...els.mismatchList.querySelectorAll(".field-actions")]
      .find((item) => item.dataset.field === diff.fieldName);
    const select = controls.querySelector("select");
    const source = select.value;
    const manual = controls.querySelector(".manual-input");
    const correctValue = source === "A" ? diff.valueA : source === "B" ? diff.valueB : manual.value.trim();
    return { diff, source, correctValue, manual, select };
  });
  const invalid = choices.find(({ diff, source, correctValue }) => !source || correctValue === "" || correctValue === null || correctValue === undefined
    || (source === "manual" && [String(diff.valueA), String(diff.valueB)].includes(String(correctValue))));
  if (invalid) {
    showToast("Review every field: choose 1 for Stream A, 2 for Stream B, or 0 and enter a manual value.", "warning");
    (invalid.source === "manual" ? invalid.manual : invalid.select).focus();
    return;
  }
  const position = queueCases.indexOf(comparison);
  const nextCases = [...queueCases.slice(position + 1), ...queueCases.slice(0, position)];
  const queueScope = () => JSON.stringify(filters.scope);
  const scopeAtSave = queueScope();
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const previous = new Map(state.corrections.filter((row) => row.serial_no === comparison.serialNo)
      .map((row) => [row.field_name, row.correct_value]));
    await callPortal("des_qc_save_case", {
      selected_project: "gihd",
      case_serial: comparison.serialNo,
      selected_route: null,
      selected_wave: null,
      decisions: choices.map(({ diff, source, correctValue }) => ({
        field: diff.fieldName,
        source,
        observed_a: diff.valueA == null ? null : String(diff.valueA),
        observed_b: diff.valueB == null ? null : String(diff.valueB),
        previous_value: previous.get(diff.fieldName) ?? null,
        manual_value: source === "manual" ? String(correctValue) : null,
      })),
    });
    const advance = selectedCaseSerial === comparison.serialNo && scopeAtSave === queueScope();
    if (advance) editingCaseSerial = null;
    const refreshed = await loadDashboard();
    if (refreshed && advance && scopeAtSave === queueScope() &&
        (!selectedCaseSerial || selectedCaseSerial === comparison.serialNo)) {
      const pending = new Set(filters.selected.filter((item) => item.differences.length && !item.isResolved)
        .map((item) => item.serialNo));
      selectedCaseSerial = nextCases.find((item) => pending.has(item.serialNo))?.serialNo ?? null;
      renderMismatches();
      if (selectedCaseSerial) els.mismatchList.querySelector(".field-actions select")?.focus();
    }
    if (refreshed) showToast("Case choices saved.", "success");
  } catch (error) {
    showToast(`Could not confirm the case save. ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Save case";
  }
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
  if (els.pushSheetsBtn.disabled) return;
  const dataset = getValidatedDataset();
  const scope = exportScope();
  if (dataset.length === 0) {
    showQcExportResult(scope, 0, "No rows available to send");
    return;
  }

  setBusy(true);
  try {
    if (!await canExport("gihd")) {
      showToast("Your account does not have export permission.", "warning");
      return;
    }
    showQcExportResult(scope, dataset.length, "Waiting for Google Sheets receipts…");
    const receipt = await sendConfirmedSheetRows("gihd", dataset);
    showQcExportResult(scope, dataset.length, sheetDeliveryText(receipt, dataset.length));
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
  const scope = exportScope();
  if (dataset.length === 0) {
    showQcExportResult(scope, 0, "No rows available to download");
    return;
  }
  downloadCsv("validated_dataset.csv", dataset);
  showQcExportResult(scope, dataset.length, `${formatExportCount(dataset.length, "row")} exported to CSV. Download requested in your browser.`);
}

function exportScope() {
  return ["Usual Imp.", filters.scopeLabel, batchId && "Selected QC batch"].filter(Boolean).join(" · ");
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
