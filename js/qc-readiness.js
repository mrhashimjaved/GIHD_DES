import { callPortal, PROJECTS, requireSession } from "./auth.js";
import { loadAssignmentCounts } from "./assignment-progress.js?v=cases-per-row";
import { supabase } from "./supabase-client.js";
import { buildQcReadiness, savedStreamTotal } from "./qc-readiness-data.js";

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
let result;
let request = 0;
let shown = 100;
const session = await requireSession({ roles: ["Admin", "Super User", "QC"] });
if (session) {
  for (const [key, label] of Object.entries(PROJECTS)) {
    if (session.projects.includes(key)) project.add(new Option(label, key));
  }
  const selected = new URLSearchParams(location.search).get("project");
  if (session.projects.includes(selected)) project.value = selected;
  get("readinessMain").hidden = false;
  project.addEventListener("change", load);
  refresh.addEventListener("click", load);
  for (const picker of [wave, school]) picker.addEventListener("change", () => { shown = 100; render(); });
  more.addEventListener("click", () => { shown += 100; render(); });
  load();
}

async function readEntries(key) {
  const records = [];
  const batch = 500;
  for (let offset = 0; ; offset += batch) {
    const { data, error } = await supabase.rpc("des_qc_readiness_rows", { selected_project: key })
      .order("row_id").range(offset, offset + batch - 1);
    if (error) throw error;
    records.push(...data);
    if (data.length < batch) return records;
  }
}

async function load() {
  const revision = ++request;
  const key = project.value;
  wave.disabled = key !== "nsmhp";
  if (wave.disabled) wave.value = "";
  refresh.disabled = true;
  result = null;
  render();
  if (!key) {
    status.textContent = "No projects are assigned to this account.";
    return;
  }
  status.textContent = "Loading case counts…";
  try {
    const [entries, assignments, log] = await Promise.all([
      readEntries(key),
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
    for (const value of values) row.insertCell().textContent = value;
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

function render() {
  const matches = (item) => (!wave.value || wave.value === item.wave) && (!school.value || school.value === item.school);
  const grouped = (result?.groups || []).filter(matches)
    .sort((a, b) => locationText(a).localeCompare(locationText(b)) || a.wave.localeCompare(b.wave));
  setRows("readinessCounts", grouped.map((item) => [item.school || "Unknown", item.className || "—",
    item.combined ? "Class total" : item.section.toUpperCase() || "—", item.wave, number(item.logCount),
    `${number(savedStreamTotal(item.assigned.A))} / ${number(savedStreamTotal(item.assigned.B))}`,
    `${number(item.A)} / ${number(item.B)}`, number(item.ready), logCheck(item)]), 9, "No counts to display.");
  const ready = (result?.ready || []).filter((item) => matches(item.A));
  get("readyTotal").textContent = `${number(ready.length)} ${ready.length === 1 ? "case" : "cases"}`;
  setRows("readyCases", ready.slice(0, shown).map((item) => [item.serial, routes[item.route] || "—", item.wave,
    item.A.school, item.A.className, item.A.section.toUpperCase() || "—"]), 6, "No cases are ready for QC in this view.");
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
