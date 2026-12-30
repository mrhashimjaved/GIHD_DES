import { assignmentProgress, recordLocation, scopedAssignments } from "./assignment-progress.js?v=single-section-match";

export function initQcReportTabs(onChange) {
  const review = document.getElementById("review");
  const report = document.getElementById("report");
  const overview = document.getElementById("overview");
  const errors = document.getElementById("errors");
  const missing = document.getElementById("missing");
  const reviewLink = document.querySelector('.section-nav a[href="#review"]');
  const reportLink = document.querySelector('.section-nav a[href="#report"]');
  const errorsLink = document.querySelector('.section-nav a[href="#errors"]');
  const filters = document.getElementById("verificationFilters");
  let activeTab;
  function show(which) {
    if (which === activeTab) return;
    activeTab = which;
    const verifying = which === "review";
    const showingErrors = which === "errors";
    if (filters) filters.hidden = showingErrors;
    review.hidden = !verifying;
    report.hidden = which !== "report";
    if (overview) overview.hidden = !verifying;
    const schools = document.getElementById("qcSchoolPanel");
    if (schools) schools.hidden = !verifying || !schools.dataset.loaded;
    errors.hidden = errorsLink ? !showingErrors : !verifying;
    if (missing) missing.hidden = !verifying;
    reviewLink.setAttribute("aria-current", which === "review" ? "page" : "false");
    reportLink.setAttribute("aria-current", which === "report" ? "page" : "false");
    errorsLink?.setAttribute("aria-current", showingErrors ? "page" : "false");
    onChange?.(which);
  }
  errorsLink?.addEventListener("click", () => show("errors"));
  reviewLink.addEventListener("click", () => show("review"));
  reportLink.addEventListener("click", () => show("report"));
  function fromHash() {
    const hash = location.hash.slice(1);
    show(hash === "report" || (hash === "errors" && errorsLink) ? hash : "review");
  }
  window.addEventListener("hashchange", fromHash);
  fromHash();
}

function table(headers, data) {
  const wrap = document.createElement("div");
  wrap.className = "scroll";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", headers.join(", "));
  const element = document.createElement("table");
  const head = element.createTHead().insertRow();
  headers.forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    head.append(cell);
  });
  const body = element.createTBody();
  data.forEach((values) => {
    const row = body.insertRow();
    values.forEach((value) => {
      const cell = row.insertCell();
      cell.textContent = String(value ?? "");
    });
  });
  wrap.append(element);
  return wrap;
}

function collapsedSection(title, headers, data) {
  const container = document.createElement("details");
  container.className = "report-block report-details";
  const summary = document.createElement("summary");
  summary.textContent = `${title} (${data.length})`;
  container.append(summary, table(headers, data));
  return container;
}

function reconciliationDetails(entries, files, project) {
  const groups = new Map();
  for (const entry of entries) {
    const location = recordLocation(entry, project);
    const values = [
      location.schoolLabel || "School not recorded", location.className || "—", location.section || "—",
      ({ t0: "Pre", t1: "Post" })[entry.wave] || "—", entry.stream || "—",
    ];
    const key = JSON.stringify(values);
    if (!groups.has(key)) groups.set(key, [...values, 0]);
    groups.get(key)[5]++;
  }
  const details = document.createElement("details");
  details.className = "report-block report-details";
  const heading = document.createElement("summary");
  heading.textContent = `${entries.length.toLocaleString("en-US")} saved ${entries.length === 1 ? "entry" : "entries"} outside active assignments`;
  const active = document.createElement("p");
  active.className = "case-meta";
  active.textContent = files.length
    ? "Compare the saved locations below with the active assignments."
    : "No active assignment matches this operator in the selected scope.";
  details.append(heading, active, table(["Saved school", "Class", "Section", "Wave", "Stream", "Entries"], [...groups.values()]));
  if (files.length) {
    details.append(collapsedSection("Active assignment locations", ["File date", "Assigned school", "Class", "Section", "Wave", "Stream"],
      files.flatMap((file) => file.sections.map((row) => [
        file.assigned_date, row.school, row.class, row.section || "—", file.assessment_wave || "—", file.assigned_stream || "—",
      ]))));
  }
  return details;
}
function deoBars(deos, project) {
  const container = document.createElement("section");
  container.className = "report-block deo-report";
  const heading = document.createElement("h3");
  heading.textContent = "DEO submissions, assignment progress and accuracy";
  container.append(heading);
  const maxCases = Math.max(1, ...deos.map((deo) => Math.max(deo.casesEntered, (deo.assignment?.entered ?? 0) + (deo.assignment?.pending ?? 0))));
  for (const deo of deos) {
    const correctPercent = deo.reviewed ? (deo.reviewed - deo.errors) / deo.reviewed * 100 : 0;
    const errorPercent = deo.reviewed ? deo.errors / deo.reviewed * 100 : 0;
    const item = document.createElement("div");
    item.className = "deo-bar-item";
    const name = document.createElement("p");
    name.className = "deo-bar-name";
    name.textContent = deo.name;
    const totals = document.createElement("dl");
    totals.className = "deo-submission-metrics";
    const matched = deo.assignment?.entered ?? 0;
    const pending = deo.assignment ? deo.assignment.pending ?? "Unavailable" : "No assignment";
    for (const [label, value] of [["Total entered", deo.casesEntered], ["Matched to assignment", matched], ["Pending assigned cases", pending]]) {
      const tile = document.createElement("div");
      const caption = document.createElement("dt");
      caption.textContent = label;
      const count = document.createElement("dd");
      count.textContent = typeof value === "number" ? value.toLocaleString("en-US") : value;
      tile.append(caption, count);
      totals.append(tile);
    }
    const unmatched = deo.entries.filter((entry) => !deo.assignment?.matchedEntries.has(entry));
    const details = unmatched.length ? reconciliationDetails(unmatched, deo.files, project) : null;
    const caseBar = document.createElement("div");
    caseBar.className = "deo-case-bar";
    caseBar.hidden = !deo.assignment || deo.assignment.pending == null;
    caseBar.setAttribute("role", "img");
    caseBar.setAttribute("aria-label", `${deo.name}: ${matched} matched to assignments; ${pending} pending`);
    const caseFill = document.createElement("span");
    caseFill.style.width = `${matched / maxCases * 100}%`;
    caseBar.append(caseFill);
    if (deo.assignment?.pending != null) {
      const pendingFill = document.createElement("span");
      pendingFill.className = "deo-case-pending";
      pendingFill.style.width = `${deo.assignment.pending / maxCases * 100}%`;
      caseBar.append(pendingFill);
    }
    const reviewedLabel = document.createElement("p");
    reviewedLabel.className = "deo-bar-labels";
    reviewedLabel.textContent = `Accuracy vs errors · ${deo.reviewed} resolved differing ${deo.reviewed === 1 ? "item" : "items"}`;
    const bar = document.createElement("div");
    bar.className = "deo-stacked-bar";
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", deo.reviewed
      ? `${deo.name}: ${correctPercent.toFixed(1)}% accurate and ${errorPercent.toFixed(1)}% errors among ${deo.reviewed} resolved discrepant items`
      : `${deo.name}: accuracy not assessed; no resolved discrepant items`);
    const accurate = document.createElement("span");
    accurate.className = "deo-bar-accurate";
    accurate.style.width = `${correctPercent}%`;
    const errors = document.createElement("span");
    errors.className = "deo-bar-error";
    errors.style.width = `${errorPercent}%`;
    bar.append(accurate, errors);
    const labels = document.createElement("p");
    labels.className = "deo-bar-labels";
    const correct = document.createElement("span");
    correct.textContent = deo.reviewed ? `Accuracy ${correctPercent.toFixed(1)}%` : "Accuracy not assessed";
    const wrong = document.createElement("span");
    wrong.textContent = deo.reviewed ? `Errors ${errorPercent.toFixed(1)}%` : "Errors not assessed";
    labels.append(correct, wrong);
    item.append(name, totals, caseBar);
    if (deo.assignment?.overlappingMatches) {
      const note = document.createElement("p");
      note.className = "case-meta";
      note.textContent = "Pending is unavailable because some submissions match more than one active assignment.";
      item.append(note);
    }
    if (details) item.append(details);
    item.append(reviewedLabel, bar, labels);
    container.append(item);
  }
  if (!deos.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No assigned DEOs or saved case entries are available.";
    container.append(empty);
  }
  return container;
}

export function renderQcReport(rows, scopeLabel, assignedDeos = [], entries = [], rosterUnavailable = false, project = "gihd", assignments = [], assignmentsUnavailable = false, expectedCounts = null, countsUnavailable = false) {
  const target = document.getElementById("reportContent");
  const caseCount = new Set(rows.map((row) => row.caseKey)).size;
  document.getElementById("reportScope").textContent = `${scopeLabel} · ${caseCount} fully reviewed ${caseCount === 1 ? "case" : "cases"} · ${rows.length} differing ${rows.length === 1 ? "item" : "items"}`;
  target.replaceChildren();
  if (rosterUnavailable) {
    const warning = document.createElement("p");
    warning.className = "banner";
    warning.dataset.state = "warning";
    warning.textContent = "Assigned DEO list needs the Supabase QC roster migration. Only DEOs with saved entries can be shown until it is applied.";
    target.append(warning);
  }
  if (assignmentsUnavailable) {
    const warning = document.createElement("p"); warning.className = "banner"; warning.dataset.state = "warning";
    warning.textContent = "Pending case counts need the Supabase case-file assignment migration.";
    target.append(warning);
  }
  if (countsUnavailable && assignments.some((file) => file.active && file.manual_total == null &&
    file.sections.some((row) => !Object.hasOwn(row, "cases")))) {
    const warning = document.createElement("p"); warning.className = "banner"; warning.dataset.state = "warning";
    warning.textContent = "Pending case counts are unavailable until the private Google Sheet connection is configured.";
    target.append(warning);
  }
  const fields = new Map();
  const deos = new Map();
  function getDeo(id, name) {
    const key = id || name || "Unknown DEO";
    if (!deos.has(key)) deos.set(key, { name: name || "Unknown DEO", reviewed: 0, errors: 0, casesEntered: 0, entries: [], files: [] });
    return deos.get(key);
  }
  assignedDeos.forEach((deo) => getDeo(deo.id, deo.name));
  for (const record of entries) {
    const deo = getDeo(record.deo_id, record.deo_name);
    deo.casesEntered++;
    deo.entries.push(record);
  }
  const activeFiles = scopedAssignments(assignments).filter((file) => file.active);
  const progress = assignmentProgress(project, activeFiles, entries, expectedCounts);
  for (const file of activeFiles) getDeo(file.deo_id, file.deo_name).files.push(file);
  for (const [id, result] of progress) getDeo(id, assignedDeos.find((deo) => deo.id === id)?.name).assignment = result;
  for (const row of rows) {
    const wrongA = String(row.valueA ?? "") !== String(row.correctValue);
    const wrongB = String(row.valueB ?? "") !== String(row.correctValue);
    row.wrongStreams = [wrongA ? "A" : "", wrongB ? "B" : ""].filter(Boolean);
    const item = fields.get(row.fieldName) || { fieldName: row.fieldName, cases: 0, a: 0, b: 0, both: 0 };
    item.cases++;
    if (wrongA && wrongB) item.both++;
    else if (wrongA) item.a++;
    else if (wrongB) item.b++;
    fields.set(row.fieldName, item);
    for (const [name, id, wrong] of [[row.deoA, row.deoIdA, wrongA], [row.deoB, row.deoIdB, wrongB]]) {
      const deo = getDeo(id, name);
      deo.reviewed++;
      if (wrong) deo.errors++;
    }
  }
  const byField = [...fields.values()].sort((a, b) => b.cases - a.cases || a.fieldName.localeCompare(b.fieldName));
  const byAccuracy = [...deos.values()].sort((a, b) =>
    (b.reviewed ? (b.reviewed - b.errors) / b.reviewed : -1)
    - (a.reviewed ? (a.reviewed - a.errors) / a.reviewed : -1)
    || b.casesEntered - a.casesEntered || a.name.localeCompare(b.name));
  target.append(deoBars(byAccuracy, project));
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No fully corrected discrepancy cases match these filters yet.";
    target.append(empty);
    return;
  }
  target.append(
    collapsedSection("Discrepancy types by item", ["Item", "Resolved cases", "A wrong", "B wrong", "Both wrong"],
      byField.map((item) => [item.fieldName, item.cases, item.a, item.b, item.both])),
    collapsedSection("Corrected discrepancy details", ["Case", "School", "Class", "Section", "Item", "Stream A", "Stream B", "Correct value", "Wrong stream", "Responsible DEO"],
      rows.map((row) => [row.caseLabel, row.school, row.className, row.section, row.fieldName,
        row.valueA ?? "–", row.valueB ?? "–", row.correctValue,
        row.wrongStreams.join(" and "),
        [row.wrongStreams.includes("A") ? row.deoA || "Unknown DEO" : "", row.wrongStreams.includes("B") ? row.deoB || "Unknown DEO" : ""].filter(Boolean).join("; ")])),
  );
}
