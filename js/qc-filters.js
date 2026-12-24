import { supabase } from "./supabase-client.js";

const missing = "(not recorded)";
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const labels = ["schools", "classes", "sections"];

function clean(value) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  return ["222", "777", "888", "999", "N/A", "--", "-"].includes(text.toUpperCase()) ? "" : text;
}

function grouping(record, prefix) {
  const data = record?.record_data || {};
  const value = (key) => clean(data[prefix + key] ?? data[key]);
  const combined = value("Class_Section");
  const parsed = combined.match(/^(?:class\s*)?(\d{1,2}|[ivx]{1,4})(?:[\s/–-]*(?:section\s*)?([a-z])\s*)?$/i);
  return {
    schoolId: value("School_ID"),
    schoolName: value("School_Name"),
    className: value("Class_Num") || parsed?.[1] || "",
    section: value("Section") || parsed?.[2] || "",
  };
}

function describe(first, second, wave) {
  const a = grouping(first, wave ? `${wave}_` : "");
  const b = grouping(second, wave ? `${wave}_` : "");
  const school = a.schoolId || a.schoolName ? a : b;
  const schoolId = school.schoolId;
  const schoolName = school.schoolName || (schoolId && schoolId.toLowerCase() === b.schoolId.toLowerCase() ? b.schoolName : "");
  const schoolLabel = schoolId && schoolName && !schoolName.toLowerCase().startsWith(schoolId.toLowerCase() + ".")
    ? `${schoolName} (${schoolId})` : schoolName || schoolId;
  return [
    { key: (schoolId || schoolName).toLowerCase() || missing, label: schoolLabel || "School not recorded", schoolId },
    { key: (a.className || b.className).toLowerCase() || missing, label: a.className || b.className || "Class not recorded" },
    { key: (a.section || b.section).toLowerCase() || missing, label: a.section || b.section || "Section not recorded" },
  ];
}

export function qcCaseLocation(entry) {
  const [school, className, section] = describe(entry.streamA || entry.A, entry.streamB || entry.B, entry.wave);
  return { school: school.label, className: className.label, section: section.label };
}

export function qcCaseGroups(entry) {
  return describe(entry.streamA || entry.A, entry.streamB || entry.B, entry.wave);
}

export function createQcFilters(onChange, groupEntry = qcCaseGroups) {
  const controls = ["schoolFilter", "classFilter", "sectionFilter"].map((id) => document.getElementById(id));
  const clear = document.getElementById("clearQcFilters");
  let rows = [];
  let selected = [];

  function apply(filterChanged = false, requestedScope = null) {
    let scope = rows;
    controls.forEach((control, index) => {
      const previous = requestedScope ? requestedScope[index] || "" : control.value;
      const options = new Map();
      for (const { groups, selectable } of scope) {
        if (!selectable) continue;
        const { key, label } = groups[index];
        if (!options.has(key) || (index === 0 && label.length > options.get(key).length)) {
          options.set(key, label);
        }
      }
      control.replaceChildren(new Option(`All ${labels[index]}`, ""), ...[...options]
        .sort((a, b) => collator.compare(a[1], b[1]))
        .map(([key, label]) => new Option(label, key)));
      control.disabled = !options.size;
      if (options.has(previous)) {
        control.value = previous;
        scope = scope.filter(({ groups }) => groups[index].key === previous);
      }
    });
    selected = scope.flatMap(({ entry }) => entry ? [entry] : []);
    clear.disabled = !controls.some((control) => control.value);
    onChange(filterChanged);
  }

  controls.forEach((control) => control.addEventListener("change", () => apply(true)));
  clear.addEventListener("click", () => {
    controls.forEach((control) => { control.value = ""; });
    apply(true);
  });

  return {
    load(entries, referenceGroups = [], eligible = () => true) {
      rows = entries.map((entry) => ({ entry, groups: groupEntry(entry), selectable: eligible(entry) }));
      rows.push(...referenceGroups.map((groups) => ({ groups, selectable: true })));
      apply();
    },
    select(scope) { apply(true, scope); },
    get scope() { return controls.map((control) => control.value).filter(Boolean); },
    get selected() { return selected; },
    get schoolSelected() { return Boolean(controls[0].value); },
    get active() { return !clear.disabled; },
    get scopeLabel() {
      return controls.map((control, index) => control.value
        ? `${["School", "Class", "Section"][index]}: ${control.selectedOptions[0]?.textContent || control.value}`
        : "").filter(Boolean).join(" · ") || "All schools, classes and sections";
    },
  };
}

export async function loadQcRows(table, columns = "*", sort = "id", ascending = true) {
  const rows = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    let query = supabase.from(table).select(columns).order(sort, { ascending });
    if (sort !== "id") query = query.order("id");
    const { data, error } = await query.range(offset, offset + size - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < size) return rows;
  }
}
