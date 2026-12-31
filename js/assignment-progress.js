import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./supabase-config.js";

function clean(value) { return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase(); }
function schoolAliases(value) {
  const full = clean(value);
  const match = full.match(/^([bg]\d+)\.\s*(.+)$/);
  return match ? [full, match[1], match[2]] : [full];
}
function countKey(school, className, section) {
  return `${clean(school)}|${clean(className).replace(/^class\s*/, "")}|${assignmentSectionKey(section, "nsmhp")}`;
}
export function sectionKey(value) {
  const section = clean(value);
  return /^(one section only|only one section|no section)$/.test(section) ? "" : section.replace(/^section\s*/, "");
}
export function assignmentSectionKey(value, project) {
  const key = sectionKey(value);
  return project === "nsmhp" && key === "none" ? "" : key;
}
const assessmentRows = new WeakMap();

export function assignmentSectionCounts(counts, school, className, wave) {
  for (const alias of schoolAliases(school)) {
    const prefix = `${clean(wave)}|${countKey(alias, className, "")}`;
    const matches = [...counts].filter(([key]) => key.startsWith(prefix))
      .map(([key, sourcesByTotal]) => {
        const totals = [...sourcesByTotal.keys()].sort((a, b) => a - b);
        return {
          section: key.slice(prefix.length),
          count: totals.length === 1 ? totals[0] : null,
          totals: totals.length > 1 ? totals : undefined,
          sourcesByTotal,
          logRows: totals.length === 1 ? assessmentRows.get(sourcesByTotal) || [] : [],
        };
      });
    if (matches.length) return matches;
  }
  return [];
}

export function assignmentRowTotal(sections) {
  return sections.length && sections.every(({ cases }) => Number.isSafeInteger(cases) && cases >= 0)
    ? sections.reduce((total, { cases }) => total + cases, 0)
    : null;
}
export function assignmentFileTarget(file, log) {
  if (file.manual_total != null) {
    return { total: file.partial ? null : Number(file.manual_total), source: "Manual override" };
  }
  const sections = file.sections;
  const saved = assignmentRowTotal(sections);
  if (saved != null) return { total: saved, source: "Saved row counts" };
  const totals = sections.map((row) => {
    if (Object.hasOwn(row, "cases")) return row.cases;
    const section = assignmentSectionKey(row.section, file.project);
    const matches = log ? assignmentSectionCounts(log, row.school, row.class, file.assessment_wave) : [];
    return (!section && matches.length !== 1) ? null : matches.find((item) => item.section === section)?.count;
  });
  return { total: totals.length && totals.every(Number.isSafeInteger) ? totals.reduce((a, b) => a + b, 0) : null,
    source: "Assessment Log" };
}
function schoolMatches(recordSchools, assignedSchool) {
  const match = assignedSchool.match(/^([bg]\d+)\.\s*(.+)$/i);
  return recordSchools.includes(clean(assignedSchool))
    || (match && (recordSchools.includes(clean(match[1])) || recordSchools.includes(clean(match[2]))));
}

export function recordLocation(record, project) {
  const data = record.record_data || {};
  const prefix = project === "nsmhp" ? `${record.wave}_` : "";
  const get = (key) => clean(data[`${prefix}${key}`]) || data[key];
  const school = [get("School_Name"), get("School_ID")].map(clean).filter(Boolean);
  const combined = String(get("Class_Section") || "").trim();
  const parsed = combined.match(/^(?:class\s*)?(\d{1,2})(?:[\s/–-]*(?:section\s*)?([a-z][a-z0-9 ]*))?$/i);
  return {
    school,
    schoolLabel: [get("School_ID"), get("School_Name")].filter(Boolean).map(String).join(" · "),
    className: clean(get("Class_Num") || parsed?.[1]).replace(/^class\s*/, ""),
    section: assignmentSectionKey(get("Section") || parsed?.[2], project),
  };
}

export function assignmentProgress(project, files, entries, expectedCounts = null) {
  const byDeo = new Map();
  const locations = new Map(entries.map((record) => [record, recordLocation(record, project)]));
  for (const file of files.filter((item) => item.active)) {
    const result = byDeo.get(file.deo_id) || { expected: 0, entered: 0, pending: 0, files: 0, matchedEntries: new Set(), overlappingMatches: false };
    result.files++;
    const fileSerials = new Set();
    const fileEntries = new Set();
    const { total: fileExpected } = assignmentFileTarget({ ...file, project }, expectedCounts);
    for (const row of file.sections) {
      const matched = entries.filter((record) => {
        if (record.deo_id !== file.deo_id) return false;
        if (file.assigned_stream && record.stream !== file.assigned_stream) return false;
        if (project === "nsmhp" && file.assessment_wave && record.wave !== (file.assessment_wave === "Pre" ? "t0" : "t1")) return false;
        const location = locations.get(record);
        return schoolMatches(location.school, row.school)
          && location.className === clean(row.class).replace(/^class\s*/, "")
          && location.section === assignmentSectionKey(row.section, project);
      });
      for (const record of matched) {
        fileSerials.add(JSON.stringify([clean(record.serial_no), record.route || ""]));
        fileEntries.add(record);
      }
    }
    for (const record of fileEntries) {
      if (result.matchedEntries.has(record)) result.overlappingMatches = true;
      result.matchedEntries.add(record);
    }
    result.entered = new Set([...result.matchedEntries].map((record) =>
      JSON.stringify([clean(record.serial_no), record.route || "", record.wave || "", record.stream]))).size;
    result.expected = fileExpected == null || result.expected == null ? null : result.expected + fileExpected;
    result.pending = fileExpected == null || result.pending == null || result.overlappingMatches
      ? null : result.pending + Math.max(0, fileExpected - fileSerials.size);
    byDeo.set(file.deo_id, result);
  }
  return byDeo;
}

export async function loadAssignmentCounts(project, { ownProgress = false } = {}) {
  if (project !== "nsmhp") return null;
  const token = sessionStorage.getItem("des_session_token");
  const scope = ownProgress ? "&scope=my-progress" : "";
  const response = await fetch(`${SUPABASE_URL}/functions/v1/des-assignment-counts?project=${project}${scope}`, {
    signal: AbortSignal.timeout(15000),
    headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}`, "x-des-session": token || "" },
  });
  if (!response.ok) throw new Error(`Private Google Sheet count connection is unavailable (${response.status})`);
  const { countColumn, counts } = await response.json();
  if (countColumn !== "Students Present") throw new Error("Students Present counts are unavailable.");
  const result = new Map();
  for (const row of counts) {
    for (const school of schoolAliases(row.school)) {
      const key = `${clean(row.wave)}|${countKey(school, row.className, row.section)}`;
      const count = Number(row.count);
      if (!result.has(key)) result.set(key, new Map());
      const totals = result.get(key);
      if (!totals.has(count)) totals.set(count, []);
      if (row.tab && Array.isArray(row.sheetRows) && row.sheetRows.length) {
        const label = row.sheetRows.length === 1 ? "row" : "rows";
        if (!assessmentRows.has(totals)) assessmentRows.set(totals, []);
        for (const sheetRow of row.sheetRows) assessmentRows.get(totals).push({ ...row, sheetRow });
        totals.get(count).push(`${row.tab} ${label} ${row.sheetRows.join(", ")}`);
      }
    }
  }
  return result;
}

export function scopedAssignments(files) {
  const schoolControl = document.getElementById("schoolFilter");
  const school = schoolControl?.value;
  const schoolLabel = schoolControl?.selectedOptions[0]?.textContent;
  const className = document.getElementById("classFilter")?.value;
  const section = document.getElementById("sectionFilter")?.value;
  const wave = ({ t0: "Pre", t1: "Post" })[document.getElementById("qcCardWave")?.value];
  return files.filter((file) => !wave || file.assessment_wave === wave).map((file) => {
    const sections = file.sections.filter((row) =>
      (!school || schoolMatches([clean(school), clean(schoolLabel)], row.school))
      && (!className || clean(row.class) === clean(className))
      && (!section || assignmentSectionKey(row.section, file.project) === assignmentSectionKey(section, file.project)));
    return { ...file, sections, partial: sections.length !== file.sections.length };
  }).filter((file) => file.sections.length);
}
