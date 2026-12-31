import { assignmentFileTarget, assignmentRowTotal, assignmentSectionCounts, assignmentSectionKey } from "./assignment-progress.js?v=unified-counts";
import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const available = (value) => ["", "222", "777", "888", "999", "--", "-", "n/a"].includes(clean(value)) ? "" : clean(value);
export const waveLabel = (value) => ({ t0: "Pre", t1: "Post", Pre: "Pre", Post: "Post", pre: "Pre", post: "Post" }[value] || "Overall");
const schoolAliases = new Map();
for (const label of ASSIGNMENT_SCHOOLS) {
  const full = clean(label);
  const parts = full.match(/^([bg]\d+)\.\s*(.+)$/);
  for (const alias of parts ? [full, parts[1], parts[2]] : [full]) {
    schoolAliases.set(alias, schoolAliases.has(alias) ? "" : label);
  }
}

function location(row, project) {
  const schoolId = available(row.school_id);
  const schoolName = available(row.school_name || row.school);
  const school = schoolAliases.get(schoolId) || schoolAliases.get(schoolName) || schoolId || schoolName;
  const combined = available(row.class_section).match(/^(?:class\s*)?(\d{1,2}|[ivx]{1,4})(?:[\s/–-]*(?:section\s*)?([a-z]))?$/);
  const className = (available(row.class_name ?? row.class) || combined?.[1] || "").replace(/^class\s*/, "");
  const section = assignmentSectionKey(available(row.section) || combined?.[2], project);
  const schoolConflict = schoolAliases.get(schoolId) && schoolAliases.get(schoolName)
    && schoolAliases.get(schoolId) !== schoolAliases.get(schoolName);
  return { school, className, section, wave: waveLabel(row.wave ?? row.assessment_wave), schoolConflict };
}

function locationKey(item, includeSection = true) {
  return JSON.stringify([item.wave, clean(item.school), item.className, includeSection ? item.section : ""]);
}

function logCounts(log, item) {
  if (!log || !item.school || !item.className) return [];
  return assignmentSectionCounts(log, item.school, item.className, item.wave);
}

export function buildQcReadiness(entries, files, log, project = "nsmhp") {
  const groups = new Map();
  const pairs = new Map();
  const entriesByFile = new Map();
  function group(item) {
    const key = locationKey(item);
    if (!groups.has(key)) groups.set(key, { ...item, A: 0, B: 0, ready: 0, waiting: 0, assigned: { A: [], B: [] } });
    return groups.get(key);
  }
  for (const entry of entries) {
    const item = location(entry, project);
    const key = JSON.stringify([entry.serial_no, entry.route, entry.wave]);
    if (!pairs.has(key)) pairs.set(key, { serial: entry.serial_no, route: entry.route, wave: item.wave });
    pairs.get(key)[entry.stream] = item;
    group(item)[entry.stream]++;
    const owner = JSON.stringify([entry.deo_id, entry.stream, locationKey(item)]);
    if (!entriesByFile.has(owner)) entriesByFile.set(owner, new Set());
    entriesByFile.get(owner).add(JSON.stringify([clean(entry.serial_no), entry.route, entry.wave]));
  }

  const fileTotals = [];
  const coverageFiles = [];
  for (const file of files.filter((item) => item.active)) {
    const submitted = new Set();
    const distinctLocations = new Map();
    for (const row of file.sections) {
      const item = location({ ...row, assessment_wave: file.assessment_wave }, project);
      const key = locationKey(item);
      distinctLocations.set(key, item);
      const bucket = group(item);
      bucket.assigned[file.assigned_stream]?.push(row.cases ?? null);
      const owner = JSON.stringify([file.deo_id, file.assigned_stream, key]);
      for (const record of entriesByFile.get(owner) || []) submitted.add(record);
    }
    const locations = [...distinctLocations.values()];
    const references = locations.map((item) => {
      const matches = logCounts(log, item);
      return (!item.section && matches.length !== 1) ? null
        : matches.find((row) => row.section === item.section)?.count ?? null;
    });
    const reference = references.length && references.length === file.sections.length && references.every(Number.isSafeInteger)
      ? references.reduce((sum, value) => sum + value, 0) : null;
    const originalTotal = assignmentRowTotal(file.sections);
    const { total, source } = assignmentFileTarget({ ...file, project }, log);
    const summary = { file, locations, originalTotal, reference, submitted: file.assigned_stream ? submitted.size : null };
    coverageFiles.push({ ...summary, total, source, matchedCases: submitted });
    fileTotals.push({ ...summary, total });
  }

  for (const key of log?.keys() || []) {
    const [wave, school, className, section] = key.split("|");
    if (schoolAliases.get(school) && /^\d{1,2}$/.test(className)) {
      group(location({ school, class: className, section, wave }, project));
    }
  }
  const namedClasses = new Set([...groups.values()].filter((item) => item.section).map((item) => locationKey(item, false)));
  const ready = [];
  const held = [];
  for (const pair of pairs.values()) {
    if (pair.A && !pair.B) group(pair.A).waiting++;
    if (!pair.A || !pair.B) continue;
    const a = pair.A;
    const b = pair.B;
    const reason = a.schoolConflict || b.schoolConflict || locationKey(a) !== locationKey(b)
      ? "Location differs between records"
      : !a.school || !a.className || (!a.section && (namedClasses.has(locationKey(a, false))
        || logCounts(log, a).some((row) => row.section)))
        ? "School, class or section needs confirmation" : "";
    if (reason) held.push({ ...pair, reason });
    else {
      group(a).ready++;
      ready.push(pair);
    }
  }

  const classTotals = new Map();
  for (const item of groups.values()) {
    const matches = logCounts(log, item);
    const match = matches.find((row) => row.section === item.section);
    const key = locationKey(item, false);
    item.logCount = !item.section && namedClasses.has(key) ? null : match?.count ?? null;
    item.logConflict = Boolean(match?.totals);
    const combined = matches.find((row) => !row.section);
    if (namedClasses.has(key) && combined && matches.every((row) => !row.section)) {
      if (!classTotals.has(key)) classTotals.set(key, { ...item, section: "", combined: true,
        A: 0, B: 0, ready: 0, waiting: 0, assigned: { A: [], B: [] }, logCount: combined.count, logConflict: Boolean(combined.totals) });
      const total = classTotals.get(key);
      for (const field of ["A", "B", "ready", "waiting"]) total[field] += item[field];
      for (const stream of ["A", "B"]) total.assigned[stream].push(...item.assigned[stream]);
    }
  }
  return { groups: [...groups.values(), ...classTotals.values()], ready, held, fileTotals, coverageFiles };
}

export function countableAssignmentFiles(scoped) {
  const locations = new Map();
  for (const group of scoped) {
    for (const item of group.locations) {
      const key = JSON.stringify([group.file.project, group.file.deo_id, group.file.assigned_stream, locationKey(item, false)]);
      if (!locations.has(key)) locations.set(key, []);
      locations.get(key).push({ group, section: item.section });
    }
  }
  const ambiguous = new Set();
  for (const entries of locations.values()) {
    for (const entry of entries) {
      if (entries.some((other) => other !== entry &&
        entry.section === other.section)) ambiguous.add(entry.group);
    }
  }
  return scoped.filter((group) => group.total != null && !ambiguous.has(group)
    && group.locations.length && group.locations.length === group.file.sections.length);
}

export function assignmentCoverage(files, wave, stream) {
  const scoped = files.filter(({ file }) => waveLabel(file.assessment_wave) === wave && file.assigned_stream === stream);
  const counted = countableAssignmentFiles(scoped);
  return {
    submitted: counted.reduce((sum, group) => sum + group.submitted, 0),
    expected: counted.length ? counted.reduce((sum, group) => sum + Number(group.total), 0) : null,
    excluded: scoped.length - counted.length,
    sources: [...new Set(counted.map((group) => group.source))],
  };
}

export function savedStreamTotal(counts) {
  return counts.length && counts.every(Number.isSafeInteger) ? counts.reduce((sum, count) => sum + count, 0) : null;
}
