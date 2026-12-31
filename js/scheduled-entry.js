import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";

const schoolsByLabel = new Map();
const schoolCodes = new Set();
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
for (const label of ASSIGNMENT_SCHOOLS) {
  const [code, ...name] = label.split(".");
  schoolCodes.add(code);
  for (const alias of [code, label, name.join(".").trim()]) schoolsByLabel.set(clean(alias), code);
}

function routeFor(school, grade) {
  if (!schoolCodes.has(school)) return null;
  if (grade === "8") return "ease";
  if (grade !== "6" && grade !== "7") return null;
  return school.startsWith("B") ? "mmf_boys" : "mmf_girls";
}

export function scheduledEntryUrl(file, location) {
  const wave = { Pre: "t0", Post: "t1" }[file.assessment_wave];
  const stream = file.assigned_stream;
  const school = schoolsByLabel.get(clean(location.school));
  const grade = clean(location.class).replace(/^class\s*/, "");
  if (file.project !== "nsmhp" || !wave || !["A", "B"].includes(stream) || !routeFor(school, grade)) return null;
  const params = new URLSearchParams({ from: "schedule", wave, stream, school, class: grade });
  const section = String(location.section ?? "").trim();
  if (section) params.set("section", section);
  if (file.assigned_date) params.set("date", file.assigned_date);
  return `nsmhp-form.html?${params}`;
}

export function readScheduledEntry(params) {
  const school = params.get("school");
  const grade = params.get("class");
  const wave = params.get("wave");
  const stream = params.get("stream");
  const route = routeFor(school, grade);
  if (params.get("from") !== "schedule" || !route || !["t0", "t1"].includes(wave) || !["A", "B"].includes(stream)) return null;
  const date = params.get("date") ?? "";
  return { school, grade, wave, stream, route,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    section: String(params.get("section") ?? "").trim().slice(0, 40) };
}
