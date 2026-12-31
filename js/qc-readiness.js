import { callPortal, PROJECTS, requireSession } from "./auth.js";
import { loadAssignmentCounts } from "./assignment-progress.js?v=unified-counts";
import { buildQcReadiness, savedStreamTotal } from "./qc-readiness-data.js?v=unified-counts";
import { assignmentSchools, renderAssignmentCards } from "./qc-assignment-cards.js";
import { readReadinessEntries } from "./qc-readiness-rows.js";

const get = (id) => document.getElementById(id);
const project = get("readinessProject");
const wave = get("readinessWave");
const stream = get("readinessStream");
let assignmentCountsOpened = false;
const school = get("readinessSchool");
const refresh = get("readinessRefresh");
const status = get("readinessStatus");
const more = get("readyMore");
const count = new Intl.NumberFormat("en-US");
const number = (value) => value == null ? "—" : count.format(value);
const routes = { mmf_boys: "MM&F boys", mmf_girls: "MM&F girls", ease: "EASE" };
const batchForm = get("qcBatchForm");
const batchWave = get("batchWave");
const selectedBatchWave = () => batchWave.querySelector("input:checked")?.value || "";
const batchQueue = get("batchQueue");
const batchClear = get("batchClear");
const reviewer = get("batchReviewer");
const reviewDate = get("batchDate");
const batchSave = get("batchSave");
const batchStatus = get("batchStatus");
const batchSelection = new Map();
const caseId = ({ serial, route, wave }) => JSON.stringify([String(serial), route || "", wave || ""]);
const batchCase = ({ serial, route, wave }) => ({ serial, route, wave: { Pre: "t0", Post: "t1" }[wave] || "" });
let assignedCases = new Set();
let batchSaving = false;
let batchReady = false;
let openSection = null;
let result;
let request = 0;
let shown = 100;
const session = await requireSession({ roles: ["Admin", "Super User", "QC"] });
const canAssign = ["Admin", "Super User"].includes(session?.role);
if (session) {
  for (const [key, label] of Object.entries(PROJECTS)) {
    if (session.projects.includes(key)) project.add(new Option(label, key));
  }
  const params = new URLSearchParams(location.search);
  const selected = params.get("project");
  if (session.projects.includes(selected)) {
    if (["Pre", "Post"].includes(params.get("wave"))) wave.value = params.get("wave");
    if (["A", "B"].includes(params.get("stream"))) stream.value = params.get("stream");
  }
  if (session.projects.includes(selected)) project.value = selected;
  get("readinessMain").hidden = false;
  if (!canAssign) get("qcAssignmentTab").textContent = "Ready for QC";
  window.addEventListener("hashchange", showWorkflowTab);
  showWorkflowTab();
  project.addEventListener("change", load);
  refresh.addEventListener("click", load);
  for (const picker of [wave, school, stream]) picker.addEventListener("change", () => {
    if (picker === school) {
      batchSelection.clear();
      openSection = null;
    }
    shown = 100;
    render();
  });
  more.addEventListener("click", () => { shown += 100; render(); });
  if (canAssign) {
    batchForm.hidden = false;
    get("readyList").hidden = true;
    batchWave.addEventListener("change", resetBatchSelection);
    reviewer.addEventListener("change", renderAssignment);
    reviewDate.addEventListener("change", renderAssignment);
    batchClear.addEventListener("click", resetBatchSelection);
    reviewDate.value = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" }).format(new Date());
    batchForm.addEventListener("submit", saveBatch);
  }
  load();
}

function showWorkflowTab() {
  const assignment = location.hash === "#qc-assignment";
  const title = assignment ? (canAssign ? "QC Assignment" : "Ready for QC") : "Case Count Verification";
  get("readinessTitle").textContent = title;
  document.title = `${title} | GIHD-DES`;
  get("case-counts").hidden = assignment;
  get("qc-assignment").hidden = !assignment;
  get("readinessWaveField").hidden = assignment && canAssign;
  get("caseCountsTab").setAttribute("aria-current", assignment ? "false" : "page");
  get("qcAssignmentTab").setAttribute("aria-current", assignment ? "page" : "false");
}

async function load() {
  const revision = ++request;
  const key = project.value;
  wave.disabled = key !== "nsmhp";
  if (wave.disabled) for (const radio of batchWave.querySelectorAll("input")) radio.checked = false;
  openSection = null;
  if (wave.disabled) wave.value = "";
  refresh.disabled = true;
  batchReady = false;
  batchStatus.textContent = "";
  reviewer.disabled = true;
  batchSelection.clear();
  assignedCases = new Set();
  get("batchHistory").hidden = true;
  result = null;
  render();
  if (!key) {
    status.textContent = "No projects are assigned to this account.";
    return;
  }
  status.textContent = "Loading case counts…";
  try {
    const [entries, assignments, log] = await Promise.all([
      readReadinessEntries(key),
      callPortal("des_reporting_case_files", { selected_project: key }),
      key === "nsmhp" ? loadAssignmentCounts(key).catch(() => null) : null,
    ]);
    if (revision !== request) return;
    result = buildQcReadiness(entries, assignments, log, key);
    const previousSchool = school.value;
    const schools = [...new Set(result.groups.map((item) => item.school).filter(Boolean))].sort();
    school.replaceChildren(new Option("All schools", ""), ...schools.map((name) => new Option(name, name)));
    if (schools.includes(previousSchool)) school.value = previousSchool;
    status.textContent = key === "nsmhp" && !log ? "Assessment Log unavailable. Saved counts and submissions are shown." : "";
    shown = 100;
    render();
    if (canAssign) await loadBatches(key, revision);
  } catch (error) {
    if (revision === request) status.textContent = error.code === "PGRST202"
      ? "Case Count Verification needs the Supabase QC readiness migration."
      : "Could not load case counts. Try refreshing.";
  } finally {
    if (revision === request) refresh.disabled = false;
  }
}

function setRows(id, rows, columns, empty) {
  const body = get(id);
  body.replaceChildren(...rows.map((values) => {
    const row = document.createElement("tr");
    for (const value of values) {
      const cell = row.insertCell();
      if (value instanceof HTMLElement) cell.append(value);
      else cell.textContent = value;
    }
    return row;
  }));
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns;
    cell.textContent = empty;
  }
}

function logCheck(item) {
  if (item.logConflict) return "Conflicting log counts";
  if (item.logCount == null) return "No clear log count";
  const notes = [];
  for (const stream of ["A", "B"]) {
    const assigned = savedStreamTotal(item.assigned[stream]);
    if (assigned != null && assigned !== item.logCount) notes.push(`Assigned ${stream} differs`);
  }
  const gap = item.logCount - item.ready;
  if (gap > 0) notes.push(`${number(gap)} fewer ready pairs`);
  if (gap < 0) notes.push(`${number(-gap)} extra ready pairs`);
  for (const stream of ["A", "B"]) {
    const excess = item[stream] - item.logCount;
    if (excess > 0) notes.push(`${number(excess)} extra in ${stream}`);
  }
  return notes.join(" · ") || "Ready pairs match log";
}

const locationText = (item) => [item.school || "School unknown", item.className && `Class ${item.className}`,
  item.section && `Section ${item.section.toUpperCase()}`].filter(Boolean).join(" · ");

async function loadBatches(key, revision) {
  try {
    const [accounts, batches] = await Promise.all([
      callPortal("des_admin_users"),
      callPortal("des_qc_batch_list", { selected_project: key }),
    ]);
    if (revision !== request) return;
    const priorReviewer = reviewer.value;
    const reviewers = accounts.filter((user) => user.active && user.role === "QC" && user.projects.includes(key))
      .sort((a, b) => a.name.localeCompare(b.name));
    reviewer.replaceChildren(new Option(reviewers.length ? "Choose a QC reviewer" : "No eligible QC reviewers", ""),
      ...reviewers.map((user) => new Option(user.name, user.id)));
    if (reviewers.some((user) => String(user.id) === priorReviewer)) reviewer.value = priorReviewer;
    assignedCases = new Set(batches.flatMap((batch) => batch.cases.map(caseId)));
    batchReady = true;
    reviewer.disabled = batchSaving;
    setRows("batchRows", batches.map((batch) => [batch.scheduled_date, batch.reviewer_name, number(batch.cases.length)]),
      3, "No QC batches assigned for this project.");
    get("batchHistory").hidden = false;
    render();
  } catch (error) {
    if (revision === request) batchStatus.textContent = error.code === "PGRST202"
      ? "QC assignment requires the Supabase batch migration." : "Could not load QC assignments.";
  }
}

function resetBatchSelection() {
  batchSelection.clear();
  openSection = null;
  renderAssignment();
}

function isSelected(item) {
  return batchSelection.has(caseId(batchCase(item)));
}

function setBatchItems(items, select) {
  const entries = items.map(batchCase);
  const next = new Map(batchSelection);
  for (const entry of entries) {
    const key = caseId(entry);
    if (select) next.set(key, entry);
    else next.delete(key);
  }
  if (next.size > 500) {
    renderAssignment();
    batchStatus.textContent = "Select up to 500 cases per batch. Choose individual sections or cases.";
    return;
  }
  batchSelection.clear();
  for (const [key, entry] of next) batchSelection.set(key, entry);
  renderAssignment();
}

function batchCheckbox(item) {
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = isSelected(item);
  checkbox.disabled = !batchReady || batchSaving;
  checkbox.dataset.batchFocus = `case:${caseId(batchCase(item))}`;
  checkbox.addEventListener("change", () => setBatchItems([item], checkbox.checked));
  return checkbox;
}

function renderAssignment() {
  if (!canAssign) return;
  const nsmhp = project.value === "nsmhp";
  const chosenWave = nsmhp ? selectedBatchWave() : "";
  const waveReady = !nsmhp || Boolean(chosenWave);
  batchWave.hidden = !nsmhp;
  batchWave.disabled = batchSaving;
  get("batchReviewerField").hidden = !waveReady;
  get("batchDateField").hidden = !waveReady || !reviewer.value;
  const queueReady = batchReady && waveReady && Boolean(reviewer.value && reviewDate.value && reviewDate.validity.valid);
  batchQueue.hidden = !queueReady;
  batchSave.disabled = !queueReady || batchSaving || !batchSelection.size;
  batchClear.disabled = batchSave.disabled;
  if (batchReady && !batchSaving) batchStatus.textContent = "";
  if (!queueReady) {
    get("readyTotal").textContent = "";
    return;
  }
  const matches = (item) => (!chosenWave || item.wave === chosenWave) && (!school.value || item.school === school.value);
  const pairs = result.ready.filter((pair) => matches(pair.A)).map((pair) => ({ ...pair, routeLabel: routes[pair.route] }));
  const locations = result.groups.filter(matches);
  const cards = assignmentSchools(locations, pairs, (item) => assignedCases.has(caseId(batchCase(item))));
  get("readyTotal").textContent = `${number(cards.reduce((total, card) => total + card.available.length, 0))} available`;
  renderAssignmentCards({
    container: get("batchSchoolCards"), detail: get("batchSectionCases"), schools: cards, active: openSection,
    isSelected, disabled: batchSaving, nsmhp, checkbox: batchCheckbox,
    onOpen(key) {
      openSection = key;
      renderAssignment();
      get("batchSectionCases").scrollIntoView({ block: "nearest" });
    },
    onToggle(items) { setBatchItems(items, !items.every(isSelected)); },
  });
  const reviewerName = reviewer.selectedOptions[0]?.textContent || "";
  get("batchSummary").textContent = `${number(batchSelection.size)} selected · ${reviewerName} · ${reviewDate.value}${chosenWave ? ` · ${chosenWave}` : ""}`;
  const summaryRows = [];
  for (const card of cards) for (const section of card.sections) {
    const selected = section.available.filter(isSelected).length;
    if (!selected) continue;
    const row = document.createElement("li");
    row.textContent = `${card.school || "School not recorded"} · Class ${section.grade || "—"}${section.section ? ` · Section ${section.section.toUpperCase()}` : ""} · ${selected} ${selected === 1 ? "case" : "cases"}`;
    summaryRows.push(row);
  }
  get("batchSummaryRows").replaceChildren(...summaryRows);
  get("batchSummaryRows").hidden = !summaryRows.length;
}
async function saveBatch(event) {
  event.preventDefault();
  if (batchSave.disabled || !batchForm.reportValidity()) return;
  batchSaving = project.disabled = reviewer.disabled = reviewDate.disabled = refresh.disabled = true;
  render();
  batchStatus.textContent = "Saving QC assignment…";
  try {
    const cases = [...batchSelection.values()];
    await callPortal("des_qc_batch_create", { selected_project: project.value, reviewer: reviewer.value,
      review_date: reviewDate.value, selected_cases: cases });
    // Keep the saved cases out of the selectable queue even if refreshing fails.
    for (const entry of cases) assignedCases.add(caseId(entry));
    batchSelection.clear();
    await load();
    batchStatus.textContent = `QC assignment saved for ${number(cases.length)} cases.`;
  } catch (error) {
    batchStatus.textContent = error.message;
  } finally {
    const feedback = batchStatus.textContent;
    batchSaving = project.disabled = reviewDate.disabled = refresh.disabled = false;
    reviewer.disabled = !batchReady;
    render();
    batchStatus.textContent = feedback;
  }
}

function render() {
  const matches = (item) => (!wave.value || wave.value === item.wave) && (!school.value || school.value === item.school);
  const grouped = (result?.groups || []).filter(matches)
    .sort((a, b) => locationText(a).localeCompare(locationText(b)) || a.wave.localeCompare(b.wave));
  setRows("readinessCounts", grouped.map((item) => [item.school || "Unknown", item.className || "—",
    item.combined ? "Class total" : item.section.toUpperCase() || "—", item.wave, number(item.logCount),
    `${number(savedStreamTotal(item.assigned.A))} / ${number(savedStreamTotal(item.assigned.B))}`,
    `${number(item.A)} / ${number(item.B)}`, number(item.ready), logCheck(item)]), 9, "No counts to display.");
  if (canAssign) {
    renderAssignment();
    more.hidden = true;
  } else {
    const ready = (result?.ready || []).filter((item) => matches(item.A));
    get("readyTotal").textContent = `${number(ready.length)} ${ready.length === 1 ? "case" : "cases"}`;
    setRows("readyCases", ready.slice(0, shown).map((item) => [item.serial, routes[item.route] || "—", item.wave,
      item.A.school, item.A.className, item.A.section.toUpperCase() || "—"]), 6, "No cases are ready for QC in this view.");
    more.hidden = ready.length <= shown;
  }
  const held = (result?.held || []).filter((item) => matches(item.A) || matches(item.B));
  get("heldPanel").hidden = !held.length;
  get("heldTotal").textContent = `${number(held.length)} ${held.length === 1 ? "pair" : "pairs"}`;
  setRows("heldCases", held.map((item) => [item.serial, routes[item.route] || "—", item.wave,
    locationText(item.A), locationText(item.B), item.reason]), 6, "");
  const overrides = (result?.fileTotals || []).filter(({ file, locations }) =>
    (!stream.value || stream.value === file.assigned_stream) &&
    (!wave.value || wave.value === file.assessment_wave) && (!school.value || locations.some((item) => item.school === school.value)));
  get("overridePanel").hidden = !overrides.length && !stream.value;
  if (result && location.hash === "#overridePanel" && !get("overridePanel").hidden && !assignmentCountsOpened) {
    assignmentCountsOpened = true;
    get("overridePanel").scrollIntoView();
  }
  setRows("overrideRows", overrides.map(({ file, locations, originalTotal, reference, submitted, total }) =>
    [file.assigned_date, file.deo_name, locations.map(locationText).join("; "), file.assessment_wave || "Overall",
      file.assigned_stream || "—", number(file.manual_total), number(originalTotal), number(reference), number(total), number(submitted)]), 10, "No active case files match these filters.");
}
