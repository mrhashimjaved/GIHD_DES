import { nsmhpComparison, demographicLabel } from "./nsmhp-demographics.js";
import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";
import { callPortal, logout, requireSession } from "./auth.js";
import { formatExportCount, sendConfirmedSheetRows, sheetDeliveryText, showQcExportResult } from "./export-receipts.js";
import { canExport, revealExportControls } from "./export-access.js";
import { createQcFilters, loadQcRows, qcCaseGroups, qcCaseLocation } from "./qc-filters.js?v=eligible-locations";
import { createQcView, quoteQcCsv, showQcMessage } from "./qc-view.js";
import { NSMHP_ROUTES } from "./nsmhp-fields.js";
import { QC_CHOICES, wireQcChoice } from "./qc-choice.js?v=save-focus";
import { initQcReportTabs, renderQcReport } from "./qc-report.js?v=unified-counts";
import { loadAssignmentCounts } from "./assignment-progress.js?v=log-preview";
import { batchId, getBatchScope } from "./qc-batch-review.js";
import { initEntryErrors } from "./entry-errors.js";
import { assessmentLocations, buildSchoolCards, cardRowsForLocations, canonicalGrade, canonicalSchool, canonicalSection, genderFromSchoolCode, renderSchoolCards, schoolTitle } from "./nsmhp-school-cards.js?v=separate-waves";

import { AGING_DAYS, agingCutoff, isAgingUnpaired } from "./overview-queues.js";

const session = await requireSession({ project: "nsmhp", roles: ["QC", "Admin", "Super User"] });

let corrections = [];
let deoErrors = [];
const entryErrors = initEntryErrors(document.getElementById("errors"));
let assignedDeos = [];
let rosterUnavailable = false;
let assignments = [];
let assignmentsUnavailable = false;
let expectedCounts = null;
let countsUnavailable = false;
let selectedCaseKey = null;
let editingCaseKey = null;
let casePairs = [];
let schoolCards = [];
let eligibleKeys = new Set();
const queue = batchId ? null : new URLSearchParams(location.search).get("queue");
const missingStreamQueue = queue === "missing-a" || queue === "missing-b";

const statusViews = {
  missingA: { heading: "Cases missing Stream A", caption: "Stream B is saved and Stream A is missing.", button: "Open Stream B cases" },
  ready: { heading: "Cases to verify", caption: "Both streams are present and at least one difference needs a QC decision.", button: "Open for verification" },
  verified: { heading: "Verified cases", caption: "Both streams agree or all differences have saved corrections. Open a case to review it or edit its saved corrections.", button: "Open verified cases" },
  waiting: { heading: "Cases waiting for Stream B", caption: "Stream A is saved and Stream B is pending. This includes sections where some cases already have both streams.", button: "Open Stream A cases" },
  aging: { heading: "Aging unpaired cases", caption: `One stream has been missing for more than ${AGING_DAYS} days since the first submission.`, button: "Open aging cases" },
  assigned: { heading: "Assigned cases", caption: "Paired cases in this scheduled batch.", button: "Open assigned cases" },
};
const getStatus = () => document.querySelector('input[name="qcCardStatus"]:checked').value;
const cardWave = document.getElementById("qcCardWave");
const waveNames = { t0: "Pre", t1: "Post" };
const view = createQcView();
function cardGroups(pair) {
  const [school, grade, section] = qcCaseGroups(pair);
  const schoolKey = canonicalSchool(school.key);
  const gradeKey = canonicalGrade(grade.key);
  const sectionKey = canonicalSection(section.key);
  return [
    { key: schoolKey, label: schoolTitle(schoolKey, school.label), gender: genderFromSchoolCode(school.schoolId) },
    { key: gradeKey, label: gradeKey === "(not recorded)" ? grade.label : gradeKey },
    { key: sectionKey, label: sectionKey === "(not recorded)" ? "Section not recorded" : sectionKey.toUpperCase() },
  ];
}
const filters = createQcFilters((filterChanged) => {
  if (filterChanged) selectedCaseKey = null;
  if (filterChanged) editingCaseKey = null;
  render();
  renderVerificationCards();
}, cardGroups);
const keyOf = (row) => `${row.serial_no}|${row.route}|${row.wave}`;
const correctionKey = (row) => `${keyOf(row)}|${row.field_name}`;

if (session) {
  const params = new URLSearchParams(location.search);
  const wave = params.get("wave");
  if (["t0", "t1"].includes(wave)) cardWave.value = wave;
  if (queue === "missing-a") {
    const choice = document.getElementById("qcMissingAStatusChoice");
    choice.hidden = false;
    choice.querySelector("input").checked = true;
  }
  if (queue === "missing-b") document.querySelector('input[name="qcCardStatus"][value="waiting"]').checked = true;
  if (queue === "aging") {
    const choice = document.getElementById("qcAgingStatusChoice");
    choice.hidden = false;
    choice.querySelector("input").checked = true;
  }

  initQcReportTabs((tab) => {
    document.getElementById("qcStatusFilter").hidden = tab !== "review";
    if (tab !== "errors" && document.getElementById("qcSchoolPanel").dataset.loaded) loadCardScope();
  });
  if (batchId) {
    const choice = document.getElementById("qcBatchStatusChoice");
    choice.hidden = false;
    choice.querySelector("input").checked = true;
  }
  function changeCardScope() {
    selectedCaseKey = null;
    editingCaseKey = null;
    loadCardScope();
  }
  cardWave.addEventListener("change", changeCardScope);
  for (const input of document.querySelectorAll('input[name="qcCardStatus"]')) input.addEventListener("change", changeCardScope);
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
    const inScope = await getBatchScope("nsmhp");
    rosterUnavailable = false;
    assignmentsUnavailable = false;
    countsUnavailable = false;
    const [records, savedCorrections, errors, roster, files, counts] = await Promise.all([
      loadQcRows("nsmhp_records"),
      loadQcRows("nsmhp_corrections"),
      loadQcRows("nsmhp_deo_errors"),
      callPortal("des_project_deos", { project: "nsmhp" }).catch((error) => {
        if (error.code === "PGRST202") { rosterUnavailable = true; return []; }
        throw error;
      }),
      callPortal("des_reporting_case_files", { selected_project: "nsmhp" }).catch((error) => {
        if (error.code === "PGRST202") { assignmentsUnavailable = true; return []; }
        throw error;
      }),
      loadAssignmentCounts("nsmhp").catch(() => { countsUnavailable = true; return null; }),
    ]);
    corrections = savedCorrections.filter(inScope);
    deoErrors = errors.filter(inScope);
    entryErrors.load(deoErrors);
    assignedDeos = Array.isArray(roster) ? roster : [];
    assignments = files;
    expectedCounts = counts;
    const byKey = new Map();
    records.filter(inScope).forEach((row) => {
      const key = keyOf(row);
      if (!byKey.has(key)) byKey.set(key, { key, serial_no: row.serial_no, route: row.route, wave: row.wave });
      byKey.get(key)[row.stream] = row;
    });
    casePairs = [...byKey.values()];
    loadCardScope();
    view.success();
    return true;
  } catch (error) {
    view.fail(error);
    return false;
  } finally {
    view.finish();
  }
}

function loadCardScope() {
  const matchesWave = (item) => !cardWave.value || item.wave === cardWave.value;
  const log = batchId ? null : expectedCounts;
  const locations = assessmentLocations(log).filter(matchesWave);
  const pairs = casePairs.filter(matchesWave);
  eligibleKeys = new Set();
  const status = getStatus();
  const cutoff = agingCutoff();
  const counts = pairs.map((pair) => {
    const [school, grade, section] = cardGroups(pair);
    const paired = Boolean(pair.A && pair.B);
    const ready = paired && differences(pair).some((diff) => !diff.corrected);
    const verified = paired && !ready;
    const waiting = Boolean(pair.A && !pair.B);
    const aging = status === "aging" && isAgingUnpaired(pair.A, pair.B, cutoff);
    const missingA = Boolean(pair.B && !pair.A);
    const eligible = { ready, verified, waiting, aging, missingA, assigned: paired }[status];
    if (eligible) eligibleKeys.add(pair.key);
    return { eligible, wave: pair.wave, school: school.key, label: school.label, gender: school.gender, grade: grade.key, section: section.key,
      count: Number(Boolean(pair.A)), ready: Number(ready), waiting: Number(waiting),
      verified: Number(verified), integrity: Number(Boolean(pair.B && !pair.A)) };
  });
  const waves = cardWave.value ? [cardWave.value] : Object.keys(waveNames);
  schoolCards = waves.flatMap((wave) => {
    const waveCounts = counts.filter((row) => row.wave === wave);
    const waveLocations = locations.filter((row) => row.wave === wave);
    const rows = cardRowsForLocations(waveCounts, waveLocations, waveCounts.filter((row) => row.eligible));
    return buildSchoolCards(rows, log).map((card) => ({ ...card, wave, waveName: waveNames[wave] }));
  });
  document.getElementById("qcSchoolPanel").hidden = document.getElementById("review").hidden;
  document.getElementById("qcSchoolPanel").dataset.loaded = "true";
  const note = batchId ? " Scheduled batch counts only."
    : countsUnavailable ? " Assessment Log unavailable."
      : " Log counts show attendance for that wave. Assigned totals are listed under Case Count Verification.";
  document.getElementById("qcSchoolNote").textContent = statusViews[status].caption + note;
  const showingReport = !document.getElementById("report").hidden;
  filters.load(pairs, [], (pair) => showingReport || eligibleKeys.has(pair.key));
}

function previewAssessmentLog(rows) {
  const dialog = document.getElementById("assessmentLogPreview");
  const entries = rows.map((row) => {
    const entry = document.createElement("tr");
    for (const value of [row.tab, row.sheetRow, row.school, row.className, row.section || "—",
      row.wave === "pre" ? "Pre" : "Post", row.count]) {
      entry.insertCell().textContent = value;
    }
    return entry;
  });
  dialog.querySelector("tbody").replaceChildren(...entries);
  dialog.showModal();
}

function renderVerificationCards() {
  const [school] = filters.scope;
  renderSchoolCards(document.getElementById("qcSchoolCards"), school ? schoolCards.filter((card) => card.key === school) : schoolCards, {
    active: filters.scope,
    status: getStatus(),
    openLabel: statusViews[getStatus()].button,
    empty: "No schools have cases in this status and wave.",
    onPreview: previewAssessmentLog,
    onSelect(scope, open, wave) {
      if (cardWave.value !== wave) {
        cardWave.value = wave;
        cardWave.dispatchEvent(new Event("change"));
      }
      filters.select(scope);
      if (open) {
        const heading = document.getElementById("reviewTitle");
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "start" });
      }
    },
  });
}
function differences(pair) {
  if (!pair.A || !pair.B) return [];
  const a = nsmhpComparison(pair.A);
  const b = nsmhpComparison(pair.B);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((field) => String(a[field] ?? "") !== String(b[field] ?? ""))
    .map((field) => ({ field, a: a[field], b: b[field], corrected: corrections.some((row) => correctionKey(row) === `${pair.key}|${field}`) }));
}

function render() {
  const pairs = filters.selected;
  const a = pairs.filter((p) => p.A).length;
  const b = pairs.filter((p) => p.B).length;
  const missing = pairs.filter((p) => !p.A || !p.B).length;
  const discrepancyPairs = pairs.filter((p) => p.A && p.B && differences(p).length > 0);
  const open = discrepancyPairs.filter((p) => differences(p).some((d) => !d.corrected)).length;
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
  const matchingCount = pairs.filter((pair) => eligibleKeys.has(pair.key)).length;
  document.getElementById("reviewCount").textContent = `${matchingCount.toLocaleString("en-US")} matching ${matchingCount === 1 ? "case" : "cases"}`;
  document.getElementById("reviewCaseListTitle").textContent = statusViews[getStatus()].heading;
  document.getElementById("discrepancyCount").textContent = matchingCount.toLocaleString("en-US");
  document.getElementById("discrepancyScope").textContent = filters.scopeLabel;
  document.getElementById("pendingCaseCount").textContent = statusViews[getStatus()].caption;
  const showAllUnpaired = missingStreamQueue && ["missingA", "waiting"].includes(getStatus());
  const selectable = (filters.schoolSelected || showAllUnpaired)
    ? pairs.filter((pair) => eligibleKeys.has(pair.key))
    : [];
  if (!filters.schoolSelected) editingCaseKey = null;
  if (!selectable.some((p) => p.key === selectedCaseKey)) selectedCaseKey = null;
  const selector = document.getElementById("caseSelector");
  selector.replaceChildren();
  selectable.forEach((pair) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.setAttribute("aria-pressed", String(pair.key === selectedCaseKey));
    button.textContent = `${pair.serial_no} · ${NSMHP_ROUTES[pair.route]} · ${pair.wave === "t0" ? "Pre" : "Post"}`;
    const state = document.createElement("small");
    state.textContent = !pair.A ? "Data integrity: Stream B without A" : !pair.B ? "Waiting for Stream B"
      : !differences(pair).length ? "Streams agree"
        : differences(pair).every((diff) => diff.corrected) ? "Resolved" : "To review";
    button.append(state);
    button.addEventListener("click", () => {
      selectedCaseKey = pair.key;
      editingCaseKey = null;
      render();
      cases.querySelector(".field-actions select")?.focus({ preventScroll: true });
    });
    selector.append(button);
  });
  if (!filters.schoolSelected && !showAllUnpaired) selector.innerHTML = schoolCards.length
    ? '<p class="empty">Select a school to see its cases.</p>'
    : '<p class="empty">No cases match this status and wave.</p>';
  else if (!selectable.length) selector.innerHTML = '<p class="empty">No cases match these filters.</p>';
  const cases = document.getElementById("cases");
  cases.replaceChildren();
  const pair = selectable.find((item) => item.key === selectedCaseKey);
  if (pair) {
    const allDifferences = differences(pair);
    const editing = editingCaseKey === pair.key;
    const previous = new Map(corrections.map((row) => [correctionKey(row), row.correct_value]));
    const pending = allDifferences.filter((d) => !d.corrected);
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
    } else if (!allDifferences.length) {
      const note = document.createElement("p");
      note.className = "case-meta";
      note.textContent = "Streams A and B agree on all numeric fields.";
      article.append(note);
    } else {
      const actions = document.createElement("div");
      actions.className = "case-review-actions";
      const count = document.createElement("span");
      count.className = pending.length ? "pending" : "resolved";
      count.textContent = pending.length ? `${pending.length} ${pending.length === 1 ? "field" : "fields"} to review` : "Resolved";
      actions.append(count);
      head.append(actions);
      const scroll = document.createElement("div");
      scroll.className = "scroll";
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", `Differences for serial ${pair.serial_no}`);
      const table = document.createElement("table");
      const header = table.createTHead().insertRow();
      ["Field", "Stream A", "Stream B", "Correction"].forEach((name) => { const th = document.createElement("th"); th.textContent = name; header.appendChild(th); });
      const body = table.createTBody();
      const choices = [];
      allDifferences.forEach((diff) => {
        const row = document.createElement("tr");
        const name = document.createElement("td"); name.textContent = demographicLabel(diff.field);
        const aValue = document.createElement("td"); aValue.textContent = diff.a ?? "–";
        const bValue = document.createElement("td"); bValue.textContent = diff.b ?? "–";
        const action = document.createElement("td");
        if (diff.corrected && !editing) {
          const resolved = document.createElement("span"); resolved.className = "resolved";
          resolved.textContent = `Verified: ${previous.get(`${pair.key}|${diff.field}`) ?? ""}`;
          action.append(resolved);
        } else {
          const controls = document.createElement("div"); controls.className = "field-actions";
          const select = document.createElement("select");
          select.setAttribute("aria-label", `Correction source for ${diff.field}`);
          QC_CHOICES.forEach(([value, label]) => select.appendChild(new Option(label, value)));
          const manual = document.createElement("input"); manual.className = "manual-input"; manual.placeholder = "Correct value"; manual.hidden = true;
          manual.setAttribute("aria-label", `Correct value for ${diff.field}`);
          wireQcChoice(select, manual);
          controls.append(select, manual); action.append(controls);
          if (diff.corrected) {
            const prior = document.createElement("small");
            prior.textContent = `Previous: ${previous.get(`${pair.key}|${diff.field}`) ?? ""}`;
            controls.append(prior);
          }
          choices.push({ diff, select, manual });
        }
        row.append(name, aValue, bValue, action); body.append(row);
      });
      scroll.appendChild(table); article.appendChild(scroll);
      if (choices.length) {
        const save = document.createElement("button"); save.type = "button"; save.className = "btn primary"; save.textContent = "Save case";
        save.setAttribute("data-save-case", "");
        save.addEventListener("click", () => saveCase(pair, choices, save, selectable));
        actions.append(save);
        if (editing) {
          const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "btn"; cancel.textContent = "Cancel";
          cancel.addEventListener("click", () => { editingCaseKey = null; render(); });
          actions.append(cancel);
        }
      } else if (allDifferences.length) {
        const edit = document.createElement("button"); edit.type = "button"; edit.className = "btn"; edit.textContent = "Edit verified case";
        edit.addEventListener("click", () => { editingCaseKey = pair.key; render(); document.querySelector("#cases .field-actions select")?.focus(); });
        actions.append(edit);
      }
    }
    cases.appendChild(article);
  }
  if (filters.schoolSelected && !cases.childElementCount) {
    cases.innerHTML = '<p class="empty">Select a case from the panel to review its differences.</p>';
  }
  renderDiscrepancyReport();
}

function renderDiscrepancyReport() {
  const saved = new Map(corrections.map((row) => [correctionKey(row), row.correct_value]));
  const rows = filters.selected.filter((pair) => pair.A && pair.B && differences(pair).length
    && differences(pair).every((diff) => diff.corrected)).flatMap((pair) => {
    const location = qcCaseLocation(pair);
    return differences(pair).map((diff) => ({
      caseKey: pair.key,
      caseLabel: `${pair.serial_no} · ${NSMHP_ROUTES[pair.route]} · ${pair.wave === "t0" ? "Pre" : "Post"}`,
      ...location,
      fieldName: diff.field, valueA: diff.a, valueB: diff.b,
      correctValue: saved.get(`${pair.key}|${diff.field}`),
      deoA: pair.A.deo_name, deoB: pair.B.deo_name,
      deoIdA: pair.A.deo_id, deoIdB: pair.B.deo_id,
    }));
  });
  const entries = filters.selected.flatMap((pair) => [pair.A, pair.B].filter(Boolean));
  renderQcReport(rows, filters.scopeLabel, assignedDeos, entries, rosterUnavailable,
    "nsmhp", assignments, assignmentsUnavailable, expectedCounts, countsUnavailable);
}

async function saveCase(pair, choices, button, queueCases) {
  const decisions = choices.map(({ diff, select, manual }) => ({
    diff, source: select.value,
    value: select.value === "A" ? diff.a : select.value === "B" ? diff.b : manual.value.trim(),
    manual, select,
  }));
  const invalid = decisions.find(({ diff, source, value }) => !source || value === "" || value === undefined || value === null
    || (source === "manual" && [String(diff.a), String(diff.b)].includes(String(value))));
  if (invalid) {
    showQcMessage("Review every field: choose 1 for Stream A, 2 for Stream B, or 0 and enter a manual value.", "warning");
    (invalid.source === "manual" ? invalid.manual : invalid.select).focus();
    return;
  }
  const prefix = pair.wave + "_";
  for (const decision of decisions) {
    const field = decision.diff.field;
    if ([prefix + "School_ID", prefix + "Section"].includes(field)) {
      decision.value = String(decision.value).trim().toUpperCase();
    }
    if (field === prefix + "School_ID" &&
        !ASSIGNMENT_SCHOOLS.some((label) => label.startsWith(decision.value + "."))) {
      showQcMessage("Enter a School ID from the NSMHP school list.", "warning");
      decision.select.focus();
      return;
    }
    if (field === prefix + "Class_Num" && !(pair.route === "ease" ? ["8"] : ["6", "7"]).includes(String(decision.value))) {
      showQcMessage("Select a valid class for this programme.", "warning");
      decision.select.focus();
      return;
    }
  }
  const position = queueCases.indexOf(pair);
  const nextCases = [...queueCases.slice(position + 1), ...queueCases.slice(0, position)];
  const queueScope = () => JSON.stringify([filters.scope, cardWave.value, getStatus()]);
  const scopeAtSave = queueScope();
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const previous = new Map(corrections.filter((row) => keyOf(row) === pair.key)
      .map((row) => [row.field_name, row.correct_value]));
    await callPortal("des_qc_save_case", {
      selected_project: "nsmhp",
      case_serial: pair.serial_no,
      selected_route: pair.route,
      selected_wave: pair.wave,
      decisions: decisions.map(({ diff, source, value }) => ({
        field: diff.field,
        source,
        observed_a: diff.a == null ? null : String(diff.a),
        observed_b: diff.b == null ? null : String(diff.b),
        previous_value: previous.get(diff.field) ?? null,
        manual_value: source === "manual" ? String(value) : null,
      })),
    });
    const advance = selectedCaseKey === pair.key && scopeAtSave === queueScope();
    if (advance) editingCaseKey = null;
    const refreshed = await load();
    if (refreshed && advance && scopeAtSave === queueScope() &&
        (!selectedCaseKey || selectedCaseKey === pair.key)) {
      const pending = new Set(filters.selected.filter((item) => eligibleKeys.has(item.key)).map((item) => item.key));
      selectedCaseKey = nextCases.find((item) => pending.has(item.key))?.key ?? null;
      render();
      if (selectedCaseKey) document.querySelector("#cases .field-actions select")?.focus();
    }
    if (refreshed) showQcMessage("Case choices saved.");
  } catch (error) {
    showQcMessage(`Could not confirm the case save. ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Save case";
  }
}

function validatedDataset() {
  return filters.selected.filter((p) => p.A && p.B && differences(p).every((d) => d.corrected)).map((pair) => {
    const result = { ...pair.A.record_data, project: "nsmhp", route: pair.route, wave: pair.wave, Serial_No: pair.serial_no };
    const edits = corrections.filter((row) => keyOf(row) === pair.key);
    edits.forEach((row) => { result[row.field_name] = row.correct_value; });
    const prefix = pair.wave + "_";
    if (edits.some((row) => row.field_name === prefix + "School_ID")) {
      const code = String(result[prefix + "School_ID"]).trim().toUpperCase();
      const school = ASSIGNMENT_SCHOOLS.find((label) => label.startsWith(code + "."));
      if (school) result[prefix + "School_Name"] = school.slice(school.indexOf(".") + 1).trim();
    }
    if (edits.some((row) => [prefix + "Class_Num", prefix + "Section"].includes(row.field_name))) {
      result[prefix + "Class_Section"] = [result[prefix + "Class_Num"], result[prefix + "Section"]].filter(Boolean).join("-");
    }
    return result;
  });
}

async function downloadCsv() {
  if (!await canExport("nsmhp")) {
    showQcMessage("Your account does not have export permission.", "warning");
    return;
  }
  const rows = validatedDataset();
  const scope = exportScope();
  if (!rows.length) { showQcExportResult(scope, 0, "No rows available to download"); return; }
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csv = [columns.map(quoteQcCsv).join(","), ...rows.map((row) => columns.map((key) => quoteQcCsv(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_validated.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showQcExportResult(scope, rows.length, `${formatExportCount(rows.length, "row")} exported to CSV. Download requested in your browser.`);
}

async function downloadErrorsCsv() {
  if (!await canExport("nsmhp")) {
    showQcMessage("Your account does not have export permission.", "warning");
    return;
  }
  const errors = entryErrors.visible();
  if (!errors.length) { showQcMessage("No confirmed errors to download.", "warning"); return; }
  const keys = ["deo_name", "serial_no", "route", "wave", "stream", "field_name", "wrong_value"];
  const csv = [keys.map(quoteQcCsv).join(","), ...errors.map((row) => keys.map((key) => quoteQcCsv(row[key])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = "nsmhp_deo_errors.csv"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function pushSheets() {
  const button = document.getElementById("sheetsBtn");
  if (button.disabled) return;
  const rows = validatedDataset();
  const scope = exportScope();
  if (!rows.length) { showQcExportResult(scope, 0, "No rows available to send"); return; }
  button.disabled = true;
  try {
    if (!await canExport("nsmhp")) {
      showQcMessage("Your account does not have export permission.", "warning");
      return;
    }
    showQcExportResult(scope, rows.length, "Waiting for Google Sheets receipts…");
    const receipt = await sendConfirmedSheetRows("nsmhp", rows);
    showQcExportResult(scope, rows.length, sheetDeliveryText(receipt, rows.length));
  } finally {
    button.disabled = false;
  }
}

function exportScope() {
  const wave = { t0: "Pre", t1: "Post" }[cardWave.value] || "All waves";
  return ["NSMHP", wave, filters.scopeLabel, batchId && "Selected QC batch"].filter(Boolean).join(" · ");
}
