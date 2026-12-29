import { PROJECTS } from "./auth.js";
import { supabase } from "./supabase-client.js";
import { bindDateShortcuts, formatDate, portalDate } from "./date-shortcuts.js?v=activity-range";
import { canonicalGrade, canonicalSchool, canonicalSection, missingLocation, schoolTitle } from "./nsmhp-school-cards.js?v=compact-eligible";

const dateTime = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "Asia/Karachi" });
const format = (value) => value.toLocaleString("en-US");
const clean = (value) => {
  const text = String(value ?? "").trim();
  return ["222", "777", "888", "999", "N/A", "-", "--"].includes(text.toUpperCase()) ? "" : text;
};
const locations = { schoolId: "School_ID", schoolName: "School_Name", grade: "Class_Num", section: "Section", combined: "Class_Section" };

export function submissionWindow(day, endDay = day) {
  const start = new Date(`${day}T00:00:00+05:00`);
  return [start.toISOString(), new Date(Date.parse(`${endDay}T00:00:00+05:00`) + 86400000).toISOString()];
}

async function readSubmissions(project, { start, end }) {
  const nsmhp = project === "nsmhp";
  const time = nsmhp ? "created_at" : "timestamp";
  const fields = ["id", "deo_id", "deo_name", "stream", `submitted:${time}`];
  if (nsmhp) fields.push("wave");
  for (const [alias, key] of Object.entries(locations)) {
    fields.push(`${alias}:record_data->>${key}`);
    if (nsmhp) for (const wave of ["t0", "t1"]) fields.push(`${wave}_${alias}:record_data->>${wave}_${key}`);
  }
  const dates = submissionWindow(start, end).map((date) => nsmhp ? date : date.slice(0, -1));
  const results = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await supabase.from(nsmhp ? "nsmhp_records" : "records")
      .select(fields.join(",")).gte(time, dates[0]).lt(time, dates[1]).order("id").range(offset, offset + size - 1);
    if (error) throw error;
    results.push(...data.map((row) => ({ ...row, project })));
    if (data.length < size) return results;
  }
}

export function summarizeSubmissions(records) {
  const groups = new Map();
  for (const row of records) {
    const wave = { t0: "Pre", t1: "Post" }[row.wave] || (row.project === "gihd" ? "Overall" : "Not recorded");
    const value = (key) => clean(row[`${row.wave}_${key}`]) || clean(row[key]);
    const schoolId = value("schoolId");
    const schoolName = value("schoolName");
    const schoolKey = canonicalSchool((schoolId || schoolName).toLowerCase() || missingLocation);
    const label = schoolId && schoolName && !schoolName.toLowerCase().startsWith(schoolId.toLowerCase())
      ? `${schoolId} · ${schoolName}` : schoolName || schoolId;
    const school = row.project === "nsmhp" ? schoolTitle(schoolKey, label) : label || "School not recorded";
    const combined = value("combined").match(/^(?:class\s*)?(\d{1,2}|[ivx]{1,4})(?:[\s/–-]*(?:section\s*)?([a-z][a-z0-9 ]*))?$/i);
    const grade = canonicalGrade(value("grade") || combined?.[1]);
    const section = canonicalSection(value("section") || combined?.[2]);
    const operator = row.deo_id || clean(row.deo_name) || missingLocation;
    const stream = clean(row.stream).toUpperCase();
    const submitted = Date.parse(row.project === "gihd" && row.submitted && !/Z$|[+-]\d\d:\d\d$/.test(row.submitted)
      ? `${row.submitted}Z` : row.submitted);
    const day = Number.isFinite(submitted) ? portalDate(new Date(submitted)) : "";
    const key = JSON.stringify([day, row.project, wave, stream, schoolKey, grade, section, operator]);
    if (!groups.has(key)) groups.set(key, { day, project: row.project, wave, stream, school, schoolKey, grade, section,
      operator, name: clean(row.deo_name) || "Operator not recorded", count: 0, last: null });
    const item = groups.get(key);
    item.count++;
    if (Number.isFinite(submitted) && (item.last == null || submitted > item.last)) {
      item.last = submitted;
      if (clean(row.deo_name)) item.name = clean(row.deo_name);
    }
    if (school.length > item.school.length) item.school = school;
  }
  return [...groups.values()].sort((a,b) => (b.last ?? 0) - (a.last ?? 0) || a.school.localeCompare(b.school));
}

export function initSubmissionActivity(root, projects) {
  const get = (id) => root.querySelector(`#${id}`);
  const date = get("activityDate");
  const project = get("activityProject");
  const wave = get("activityWave");
  const stream = get("activityStream");
  const status = get("activityStatus");
  const table = get("activityTable");
  const body = table.tBodies[0];
  const refresh = get("activityRefresh");
  const allowed = Object.keys(PROJECTS).filter((key) => projects.includes(key));
  let data = [];
  let revision = 0;
  let loaded = false;
  let hasResults = false;
  let loadNote = "";
  get("activityTotals").hidden = true;
  project.append(...allowed.map((key) => new Option(PROJECTS[key], key)));
  const selectedRange = bindDateShortcuts(date, get("activityDateShortcuts"), load, {
    includeWorkingDays: true,
    endInput: get("activityEndDate"),
  });
  project.addEventListener("change", load);
  refresh.addEventListener("click", load);
  for (const control of [wave, stream]) control.addEventListener("change", render);

  async function load() {
    const current = ++revision;
    const selectedProjects = project.value ? [project.value] : allowed;
    const range = selectedRange();
    data = [];
    hasResults = false;
    get("activityTotals").hidden = true;
    table.hidden = true;
    body.replaceChildren();
    refresh.disabled = false;
    if (!range.start || !range.end) {
      status.textContent = "Choose a start date and an end date.";
      return;
    }
    if (range.end < range.start) {
      status.textContent = "End date must be on or after the start date.";
      return;
    }
    if (!selectedProjects.length) {
      status.textContent = "No projects are assigned to this account.";
      return;
    }
    status.textContent = "Loading submissions…";
    loaded = true;
    refresh.disabled = true;
    const jobs = await Promise.allSettled(selectedProjects.map((key) => readSubmissions(key, range)));
    if (current !== revision) return;
    refresh.disabled = false;
    const failed = selectedProjects.filter((_, i) => jobs[i].status === "rejected");
    const available = jobs.flatMap((job) => job.status === "fulfilled" ? job.value : []);
    loadNote = failed.length ? `Could not load ${failed.map((key) => PROJECTS[key]).join(" and ")} submissions.` : "";
    if (failed.length === selectedProjects.length) {
      status.textContent = loadNote;
      return;
    }
    const workingDays = new Set(range.days);
    data = summarizeSubmissions(available).filter((row) => !workingDays.size || workingDays.has(row.day));
    hasResults = true;
    for (const [control, key, label] of [[wave, "wave", "All waves"], [stream, "stream", "All streams"]]) {
      const old = control.value;
      const options = [...new Set(data.map((row) => row[key]).filter(Boolean))].sort();
      control.replaceChildren(new Option(label, ""), ...options.map((value) =>
        new Option(key === "stream" ? `Stream ${value}` : value, value)));
      control.value = options.includes(old) ? old : "";
      control.disabled = !options.length;
    }
    render();
  }

  function render() {
    if (refresh.disabled || !hasResults) return;
    const visible = data.filter((row) => (!wave.value || row.wave === wave.value) && (!stream.value || row.stream === stream.value));
    function total(key, value) { get(key).textContent = format(value); }
    total("activitySubmissions", visible.reduce((sum, row) => sum + row.count, 0));
    total("activitySchools", new Set(visible.filter((row) => row.schoolKey !== missingLocation)
      .map((row) => JSON.stringify([row.project, row.schoolKey]))).size);
    total("activityOperators", new Set(visible.filter((row) => row.operator !== missingLocation).map((row) => row.operator)).size);
    get("activityTotals").hidden = false;
    const fragment = document.createDocumentFragment();
    for (const item of visible) {
      const row = document.createElement("tr");
      const place = document.createElement("th");
      place.scope = "row";
      place.textContent = item.school;
      const meta = document.createElement("small");
      meta.className = "tracking-meta";
      meta.textContent = [
        item.grade === missingLocation ? "Class not recorded" : `Class ${item.grade}`,
        item.section === missingLocation ? "Section not recorded" : `Section ${item.section.toUpperCase()}`,
      ].join(" · ");
      place.append(meta);
      row.insertCell().textContent = item.day ? formatDate(item.day) : "—";
      row.append(place);
      for (const value of [PROJECTS[item.project], item.wave, item.stream ? `Stream ${item.stream}` : "—", item.name,
        item.last == null ? "—" : dateTime.format(item.last), format(item.count)]) row.insertCell().textContent = value;
      fragment.append(row);
    }
    body.replaceChildren(fragment);
    table.hidden = !visible.length;
    status.textContent = loadNote || (visible.length ? "" : "No submissions match these filters.");
  }

  return { open() { if (!loaded) load(); } };
}
