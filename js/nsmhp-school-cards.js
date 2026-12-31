import { assignmentSectionCounts, sectionKey } from "./assignment-progress.js?v=log-preview";
import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";

const clean = (value) => String(value ?? "").trim().toLowerCase();
const codePattern = /^[bg]\d+$/i;
const names = new Map(ASSIGNMENT_SCHOOLS.map((name) => [clean(name.split(".")[0]), name]));
const nameCodes = new Map();
for (const [code, label] of names) {
  for (const alias of [clean(label), clean(label.slice(label.indexOf(".") + 1))]) {
    nameCodes.set(alias, nameCodes.has(alias) ? null : code);
  }
}
export const canonicalSchool = (key) => nameCodes.get(key) || key;
export const canonicalGrade = (key) => {
  const grade = clean(key).replace(/^class\s*/, "");
  return ({ vi: "6", vii: "7", viii: "8" })[grade] || grade || missingLocation;
};
export const canonicalSection = (key) => sectionKey(clean(key)) || missingLocation;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export const compareLocations = (a, b) => collator.compare(a, b);
export const missingLocation = "(not recorded)";
export function schoolGender(key) {
  return codePattern.test(key) ? key[0].toLowerCase() : "";
}
export function genderFromSchoolCode(value) {
  return /^[bg]/i.test(clean(value)) ? clean(value)[0] : "";
}
export function schoolTitle(key, label) {
  return names.get(key) || label || (key === missingLocation ? "School not recorded" : key.toUpperCase());
}
const waveLabel = { t0: "pre", t1: "post" };
const waveKey = { pre: "t0", post: "t1" };

export function assessmentLocations(log) {
  const locations = new Map();
  for (const key of log?.keys() || []) {
    const [wave, schoolAlias, rawGrade, section] = key.split("|");
    const school = canonicalSchool(schoolAlias);
    const grade = canonicalGrade(rawGrade);
    if (!waveKey[wave] || !codePattern.test(school) || !grade) continue;
    locations.set(JSON.stringify([wave, school, grade, section]), {
      wave: waveKey[wave], school, label: schoolTitle(school), grade, section: section || missingLocation, combined: !section,
    });
  }
  return [...locations.values()];
}

const fields = ["count", "ready", "waiting", "verified", "integrity"];
const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] || 0), 0);
const combineReferences = (refs) => {
  if (!refs.length || !refs.every((ref) => Number.isSafeInteger(ref?.count))) return { count: null, logRows: [] };
  return { count: sum(refs, "count"), logRows: refs.every((ref) => ref.logRows.length)
    ? refs.flatMap((ref) => ref.logRows) : [] };
};
const grouped = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const value = row[key];
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return [...groups].sort(([a], [b]) => compareLocations(a, b));
};

export function cardRowsForLocations(rows, references, eligible = rows) {
  const classKey = ({ school, grade }) => JSON.stringify([school, grade]);
  const locationKey = (row) => JSON.stringify([classKey(row), row.section]);
  const locations = new Set(eligible.map(locationKey));
  const classes = new Set(eligible.map(classKey));
  const partialClasses = new Set([...rows, ...references]
    .filter((row) => !row.combined && !locations.has(locationKey(row))).map(classKey));
  return [
    ...rows.filter((row) => locations.has(locationKey(row))),
    ...references.filter((row) => row.combined ? classes.has(classKey(row)) : locations.has(locationKey(row))),
  ].map((row) => partialClasses.has(classKey(row)) ? { ...row, partialClass: true } : row);
}
export function buildSchoolCards(rows, log, { sectionScoped = false } = {}) {
  const stats = (group) => Object.fromEntries(fields.map((field) => [field, sum(group, field)]));
  const references = (row) => {
    if (!log || !waveLabel[row.wave]) return [];
    const label = schoolTitle(row.school, row.label);
    const legacyGrade = ({ 6: "vi", 7: "vii", 8: "viii" })[row.grade];
    for (const grade of [row.grade, legacyGrade].filter(Boolean)) {
      const matches = assignmentSectionCounts(log, row.school, grade, waveLabel[row.wave]);
      if (matches.length) return matches;
      const byLabel = assignmentSectionCounts(log, label, grade, waveLabel[row.wave]);
      if (byLabel.length) return byLabel;
    }
    return [];
  };
  const sectionReference = (group, key) => combineReferences(grouped(group, "wave").map(([, items]) => {
    const refs = references(items[0]);
    const section = key === missingLocation ? "" : sectionKey(key);
    if (!section) return null;
    return refs.find((row) => row.section === section);
  }));
  function classReference(group) {
    return combineReferences(grouped(group, "wave").map(([, items]) => {
      const refs = references(items[0]);
      const combined = refs.find((row) => !row.section);
      if (!sectionScoped && combined) return refs.length === 1 && !items.some((row) => row.partialClass) ? combined : null;
      return combineReferences(grouped(items, "section").map(([key, bucket]) => sectionReference(bucket, key)));
    }));
  }
  return grouped(rows, "school").map(([key, group]) => {
    const classes = grouped(group, "grade").map(([grade, items]) => {
      const sections = grouped(items.filter((row) => !row.combined), "section").map(([section, entries]) => ({
        key: section, reference: sectionReference(entries, section), ...stats(entries),
      }));
      return { key: grade, sections, reference: classReference(items), ...stats(items) };
    });
    return { key, label: schoolTitle(key, group.find((row) => row.label)?.label), gender: group.find((row) => row.gender)?.gender || schoolGender(key),
      classes, reference: combineReferences(classes.map((grade) => grade.reference)), ...stats(group) };
  });
}

function node(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value != null) item.textContent = value;
  return item;
}
const format = (value) => value.toLocaleString("en-US");

function logControl(item, onPreview) {
  const { count, logRows } = item.reference;
  const label = count == null ? "Log —" : `Log ${format(count)}`;
  if (!onPreview || !logRows.length) return node("span", "sc-reference", label);
  const button = node("button", "sc-reference sc-log-button", label);
  button.type = "button";
  button.setAttribute("aria-label", `Preview Assessment Log rows for ${format(count)} students present`);
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => onPreview(logRows));
  return button;
}

function numbers(item, { large = false, label, onPreview, separateLog = false, showDifference = true } = {}) {
  const tile = node("span", large ? "sc-numbers sc-large" : "sc-numbers");
  const primary = node("span", "sc-primary");
  if (label) primary.append(node("small", "", label));
  const count = node("span", "sc-count");
  count.append(node("strong", "", format(item.count)));
  const log = item.reference.count;
  const difference = !showDifference || log == null ? 0 : item.count - log;
  if (difference) {
    const badge = node("span", `sc-delta ${difference < 0 ? "sc-short" : "sc-extra"}`,
      `${difference < 0 ? "−" : "+"}${format(Math.abs(difference))}`);
    badge.setAttribute("aria-label", `${format(Math.abs(difference))} ${difference < 0 ? "fewer" : "more"} than the assessment log`);
    count.append(badge);
  }
  primary.append(count);
  tile.append(primary);
  if (!separateLog) tile.append(logControl(item, onPreview));
  return tile;
}

function statusCounts(item) {
  const stats = node("div", "sc-metrics");
  const states = [["ready", "Ready for QC"], ["waiting", "Waiting for B"], ["verified", "Validated"]];
  if (item.integrity) states.push(["integrity", "B without A"]);
  for (const [key, label] of states) {
    if (!item[key]) continue;
    const metric = node("span", `sc-metric sc-${key}`);
    metric.append(node("strong", "", format(item[key])), node("span", "", label));
    stats.append(metric);
  }
  return stats;
}

export function renderSchoolCards(container, schools, { onSelect, onPreview, active = [], status = "ready", openLabel = "Open for verification", empty = "No schools match this view." } = {}) {
  const qc = Boolean(onSelect);
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.scope : null;
  const grid = node("div", "sc-grid sc-compact");
  for (const school of schools) {
    const card = node("article", `sc-card sc-gender-${school.gender || "unknown"}`);
    const header = node("div", "sc-header");
    const name = node("h3", "sc-name", school.label);
    if (school.gender) name.append(" ", node("span", "sc-gender", school.gender === "b" ? "Boys" : "Girls"));
    if (school.waveName) name.append(" ", node("span", "sc-wave", school.waveName));
    header.append(name, numbers(school, { large: true, label: qc ? "Stream A" : "Export cases", onPreview, showDifference: !qc }));
    card.append(header);
    if (qc) card.append(statusCounts(school));
    const classes = node("div", "sc-classes");
    function action(label, item, path) {
      const button = node("button", "sc-scope");
      button.append(node("span", "sc-location-name", label));
      button.type = "button";
      button.dataset.scope = JSON.stringify(path);
      button.setAttribute("aria-pressed", String(path.every((part, i) => part === active[i]) && path.length === active.length));
      const separateLog = Boolean(onPreview && item.reference.logRows.length);
      button.append(numbers(item, { separateLog, showDifference: false }));
      if (item.ready) button.append(node("small", "sc-ready-count", `${format(item.ready)} to review`));
      button.addEventListener("click", () => onSelect(path, false, school.wave));
      if (!separateLog) return button;
      const scope = node("div", "sc-scope-with-log");
      scope.append(button, logControl(item, onPreview));
      return scope;
    }
    for (const grade of school.classes) {
      const row = node("div", "sc-class");
      const classLabel = grade.key === missingLocation ? "Class not recorded" : `Class ${grade.key}`;
      if (qc) row.append(action(classLabel, grade, [school.key, grade.key]));
      else {
        const total = node("div", "sc-class-total");
        total.append(node("span", "sc-location-name", classLabel), numbers(grade));
        row.append(total);
      }
      const sections = node("div", "sc-sections");
      for (const section of grade.sections) {
        const label = section.key === missingLocation ? "Section not recorded" : `Section ${section.key.toUpperCase()}`;
        if (qc) sections.append(action(label, section, [school.key, grade.key, section.key]));
        else {
          const cell = node("div", "sc-section");
          cell.append(node("span", "sc-location-name", label), numbers(section));
          sections.append(cell);
        }
      }
      row.append(sections);
      classes.append(row);
    }
    card.append(classes);
    if (qc) {
      const open = node("button", "btn primary sc-open", openLabel);
      open.type = "button";
      open.dataset.scope = JSON.stringify([school.key]);
      open.addEventListener("click", () => {
        const scopes = school.classes.flatMap((grade) => grade.sections.map((section) => ({ grade, section })));
        const first = scopes.find(({ section }) => section[status] > 0) || scopes[0];
        onSelect(first ? [school.key, first.grade.key, first.section.key] : [school.key, school.classes[0].key], true, school.wave);
      });
      card.append(open);
    }
    grid.append(card);
  }
  if (qc && !schools.length) grid.append(node("p", "case-meta", empty));
  container.replaceChildren(grid);
  if (focused) [...grid.querySelectorAll("[data-scope]")].find((button) => button.dataset.scope === focused)?.focus({ preventScroll: true });
}
