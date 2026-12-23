import { callPortal, PROJECTS, requireSession } from "./auth.js";
import { loadAssignmentCounts } from "./assignment-progress.js?v=cases-per-row";
import { buildQcReadiness, savedStreamTotal } from "./qc-readiness-data.js";
import { readReadinessEntries } from "./qc-readiness-rows.js";

const get = (id) => document.getElementById(id);
const project = get("readinessProject");
const wave = get("readinessWave");
const school = get("readinessSchool");
const refresh = get("readinessRefresh");
const status = get("readinessStatus");
const more = get("readyMore");
const count = new Intl.NumberFormat("en-US");
const number = (value) => value == null ? "—" : count.format(value);
const routes = { mmf_boys: "MM&F boys", mmf_girls: "MM&F girls", ease: "EASE" };
const batchForm = get("qcBatchForm");
const reviewer = get("batchReviewer");
const reviewDate = get("batchDate");
const batchSave = get("batchSave");
const batchStatus = get("batchStatus");
const batchSelection = new Map();
const caseId = ({ serial, route, wave }) => JSON.stringify([serial, route, wave]);
const batchCase = ({ serial, route, wave }) => ({ serial, route, wave: { Pre: "t0", Post: "t1" }[wave] || "" });
let assignedCases = new Set();
let batchSaving = false;
let batchReady = false;
let result;
let request = 0;
let shown = 100;
const session = await requireSession({ roles: ["Admin", "Super User", "QC"] });
const canAssign = ["Admin", "Super User"].includes(session?.role);
if (session) {
  for (const [key, label] of Object.entries(PROJECTS)) {
    if (session.projects.includes(key)) project.add(new Option(label, key));
  }
  const selected = new URLSearchParams(location.search).get("project");
  if (session.projects.includes(selected)) project.value = selected;
  get("readinessMain").hidden = false;
  if (!canAssign) get("qcAssignmentTab").textContent = "Ready for QC";
  window.addEventListener("hashchange", showWorkflowTab);
  showWorkflowTab();
  project.addEventListener("change", load);
  refresh.addEventListener("click", load);
  for (const picker of [wave, school]) picker.addEventListener("change", () => {
    batchSelection.clear();
    shown = 100;
    render();
  });
  more.addEventListener("click", () => { shown += 100; render(); });
  if (canAssign) {
    batchForm.hidden = false;
    get("batchSelectHeader").hidden = false;
    reviewDate.value = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" }).format(new Date());
    batchForm.addEventListener("submit", saveBatch);
  }
  load();
}

function showWorkflowTab() {
  const assignment = location.hash === "#qc-assignment";
  get("case-counts").hidden = assignment;
  get("qc-assignment").hidden = !assignment;
  get("caseCountsTab").setAttribute("aria-current", assignment ? "false" : "page");
  get("qcAssignmentTab").setAttribute("aria-current", assignment ? "page" : "false");
}

async function load() {
  const revision = ++request;
  const key = project.value;
  wave.disabled = key !== "nsmhp";
  if (wave.disabled) wave.value = "";
  refresh.disabled = true;
  batchReady = false;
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
      callPortal("des_case_file_list", { selected_project: key }),
      key === "nsmhp" ? loadAssignmentCounts(key).catch(() => null) : null,
    ]);
    if (revision !== request) return;
    result = buildQcReadiness(entries, assignments, log);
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
    reviewer.replaceChildren(new Option("Choose a QC user", ""), ...accounts
      .filter((user) => user.active && user.role === "QC" && user.projects.includes(key))
      .map((user) => new Option(user.name, user.id)));
    assignedCases = new Set(batches.flatMap((batch) => batch.cases.map(caseId)));
    batchReady = true;
    setRows("batchRows", batches.map((batch) => [batch.scheduled_date, batch.reviewer_name, number(batch.cases.length)]),
      3, "No QC batches assigned for this project.");
    get("batchHistory").hidden = false;
    render();
  } catch (error) {
    if (revision === request) batchStatus.textContent = error.code === "PGRST202"
      ? "QC assignment requires the Supabase batch migration." : "Could not load QC assignments.";
  }
}

function updateBatchControls() {
  batchSave.disabled = !batchReady || batchSaving || !batchSelection.size;
  if (batchReady && !batchSaving) batchStatus.textContent = `${number(batchSelection.size)} selected`;
}

function batchCheckbox(item) {
  const entry = batchCase(item);
  const key = caseId(entry);
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = batchSelection.has(key);
  checkbox.disabled = !batchReady || batchSaving;
  checkbox.setAttribute("aria-label", `Select ${item.serial} ${routes[item.route] || ""} ${item.wave}`.replace(/\s+/g, " "));
  checkbox.addEventListener("change", () => {
    if (checkbox.checked && batchSelection.size >= 500) {
      checkbox.checked = false;
      batchStatus.textContent = "Select up to 500 cases per batch.";
      return;
    }
    if (checkbox.checked) batchSelection.set(key, entry);
    else batchSelection.delete(key);
    updateBatchControls();
  });
  return checkbox;
}

async function saveBatch(event) {
  event.preventDefault();
  if (!batchReady || batchSaving || !batchSelection.size) return;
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
    batchSaving = project.disabled = reviewer.disabled = reviewDate.disabled = refresh.disabled = false;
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
  const ready = (result?.ready || []).filter((item) => matches(item.A) && !assignedCases.has(caseId(batchCase(item))));
  get("readyTotal").textContent = `${number(ready.length)} ${ready.length === 1 ? "case" : "cases"}`;
  setRows("readyCases", ready.slice(0, shown).map((item) => [
    ...(canAssign ? [batchCheckbox(item)] : []), item.serial, routes[item.route] || "—", item.wave,
    item.A.school, item.A.className, item.A.section.toUpperCase() || "—"]), canAssign ? 7 : 6, "No cases are ready for QC in this view.");
  if (canAssign) updateBatchControls();
  more.hidden = ready.length <= shown;
  const held = (result?.held || []).filter((item) => matches(item.A) || matches(item.B));
  get("heldPanel").hidden = !held.length;
  get("heldTotal").textContent = `${number(held.length)} ${held.length === 1 ? "pair" : "pairs"}`;
  setRows("heldCases", held.map((item) => [item.serial, routes[item.route] || "—", item.wave,
    locationText(item.A), locationText(item.B), item.reason]), 6, "");
  const overrides = (result?.fileTotals || []).filter(({ file, locations }) =>
    (!wave.value || wave.value === file.assessment_wave) && (!school.value || locations.some((item) => item.school === school.value)));
  get("overridePanel").hidden = !overrides.length;
  setRows("overrideRows", overrides.map(({ file, locations, originalTotal, reference, submitted }) =>
    [file.assigned_date, file.deo_name, locations.map(locationText).join("; "), file.assessment_wave || "Overall",
      file.assigned_stream || "—", number(file.manual_total), number(originalTotal), number(reference), number(submitted)]), 9, "");
}
