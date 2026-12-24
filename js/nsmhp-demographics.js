export const NSMHP_DEMOGRAPHICS = {
  School_ID: "School ID", Class_Num: "Class", Section: "Section", Child_gender: "Gender",
  Child_age: "Age", Child_Roll_num: "School roll number", Number_of_siblings: "Number of siblings",
};
const stringFields = new Set(["School_ID", "Section"]);
const numericPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function nsmhpComparison(record) {
  const values = { ...record.numeric_data };
  const raw = record.record_data || {};
  for (const field of Object.keys(NSMHP_DEMOGRAPHICS)) {
    if (record.wave === "t1" && ["Child_age", "Number_of_siblings"].includes(field)) continue;
    const key = `${record.wave}_${field}`;
    const saved = [values[key], raw[key], raw[field]].find((value) => value != null && String(value).trim());
    if (saved == null) continue;
    const text = String(saved).trim();
    values[key] = stringFields.has(field) ? text.toUpperCase()
      : numericPattern.test(text) && Number.isFinite(Number(text)) ? Number(text) : text;
  }
  return values;
}

export function demographicLabel(field) {
  return NSMHP_DEMOGRAPHICS[field.replace(/^t[01]_/, "")] || field;
}
