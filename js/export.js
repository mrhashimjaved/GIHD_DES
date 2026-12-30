import { callPortal, requireSession } from "./auth.js";
import { canExport } from "./export-access.js";
import { quoteQcCsv } from "./qc-view.js";
import { formatExportCount } from "./export-receipts.js";
import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js?v=spss";

import { loadAssignmentCounts } from "./assignment-progress.js?v=students-present";
import { assessmentLocations, buildSchoolCards, cardRowsForLocations, renderSchoolCards, schoolGender, schoolTitle } from "./nsmhp-school-cards.js?v=compact-eligible";

const form = document.getElementById("exportForm");
const status = document.getElementById("exportStatus");
const results = document.getElementById("exportResults");
const files = document.getElementById("exportFiles");
const submit = form.querySelector("[type=submit]");
const { pre, post, school, csv, xlsx, spss, gender } = form.elements;
const classField = form.elements.namedItem("class");
const sectionField = form.elements.namedItem("section");
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const urls = [];
let rowsByGroup = [];
let running = false;
let programme = "";
let assessmentLog = null;
let expectedTotal = 0;
const programmeButtons = [...form.querySelectorAll("[data-programme]")];

if (await requireSession({ project: "nsmhp", roles: ["Admin", "Super User", "QC"] })) {
  try {
    [rowsByGroup, assessmentLog] = await Promise.all([
      callPortal("des_nsmhp_school_export_counts"),
      loadAssignmentCounts("nsmhp").catch(() => null),
    ]);
    form.hidden = false;
    for (const button of programmeButtons) button.addEventListener("click", () => {
      if (programme === button.dataset.programme) return;
      programme = button.dataset.programme;
      school.value = "";
      updateFilters();
    });
    form.addEventListener("change", updateFilters);
    form.addEventListener("submit", prepareExport);
    document.getElementById("resetScope").addEventListener("click", () => {
      pre.checked = false;
      post.checked = false;
      for (const filter of [gender, school, classField, sectionField]) filter.value = "";
      updateFilters();
      pre.focus();
    });
    updateFilters();
  } catch (error) {
    showStatus(error.code === "PGRST202" ? "Export summaries need the Supabase NSMHP school cards migration." : error.message, "error");
  }
}

function showStatus(text, state = "info") {
  status.textContent = text;
  status.dataset.state = state;
  status.hidden = !text;
}

function fillSelect(control, groups, key, label, placeholder, enabled = true) {
  const current = control.value;
  const options = new Map();
  if (enabled) {
    for (const group of groups) {
      const value = group[key];
      if (!value) continue;
      const title = value === "(not recorded)" ? (group[label] === value ? "Not recorded" : group[label])
        : control === sectionField ? value.toUpperCase() : group[label] || value;
      if (!options.has(value) || title.length > options.get(value).length) options.set(value, title);
    }
  }
  control.replaceChildren(new Option(placeholder, ""), ...[...options]
    .sort((a, b) => collator.compare(a[1], b[1]))
    .map(([value, title]) => new Option(title, value)));
  control.value = options.has(current) ? current : "";
  control.disabled = !options.size;
}

function scopeLabel() {
  return ["NSMHP", programme === "mmf" ? "MM&F" : "EASE",
    [pre.checked && "Pre", post.checked && "Post"].filter(Boolean).join(" and "),
    programme === "mmf" && gender.value && gender.selectedOptions[0]?.textContent,
    school.value ? school.selectedOptions[0]?.textContent : "All schools",
    classField.value ? `Class ${classField.selectedOptions[0]?.textContent}` : "All classes",
    sectionField.value ? `Section ${sectionField.selectedOptions[0]?.textContent}` : "All sections",
  ].filter(Boolean).join(" · ");
}

function updateFilters() {
  const waveSelected = pre.checked || post.checked;
  document.getElementById("exportOptions").hidden = !waveSelected;
  if (!waveSelected) programme = "";
  document.getElementById("exportProgrammeOptions").hidden = !programme;
  for (const button of programmeButtons) {
    const selected = button.dataset.programme === programme;
    button.classList.toggle("primary", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  if (!programme) {
    expectedTotal = 0;
    submit.disabled = true;
    showStatus("");
    clearResults();
    return;
  }
  const mmf = programme === "mmf";
  const selectedGender = mmf ? gender.value : "";
  document.getElementById("exportGenderField").hidden = !mmf;
  gender.disabled = !mmf;
  document.getElementById("exportProgrammeNote").textContent = mmf ? "Classes 6 and 7" : "Class 8";
  const inWave = ({ wave }) => (pre.checked && wave === "t0") || (post.checked && wave === "t1");
  const records = rowsByGroup.filter((row) => row.programme === programme && inWave(row) &&
    (!selectedGender || row.school_gender === selectedGender)).map((row) => ({
    wave: row.wave, school: row.school_key, label: schoolTitle(row.school_key, row.school_label),
    gender: row.school_gender, grade: row.class_key, section: row.section_key, count: Number(row.case_count),
  }));
  const references = assessmentLocations(assessmentLog).filter((row) => inWave(row) &&
    (mmf ? ["6", "7"].includes(row.grade) : row.grade === "8") &&
    (!selectedGender || schoolGender(row.school) === selectedGender));
  fillSelect(school, records, "school", "label", "All schools");
  const schoolGroups = records.filter((row) => row.school === school.value);
  fillSelect(classField, schoolGroups, "grade", "grade", "All classes", Boolean(school.value));
  const classGroups = schoolGroups.filter((row) => row.grade === classField.value);
  fillSelect(sectionField, classGroups, "section", "section", "All sections", Boolean(classField.value));
  const scoped = cardRowsForLocations(records, references).filter((row) => (!school.value || row.school === school.value) &&
    (!classField.value || row.grade === classField.value) &&
    (!sectionField.value || (!row.combined && row.section === sectionField.value)));
  expectedTotal = scoped.reduce((total, row) => total + (row.count || 0), 0);
  const cards = buildSchoolCards(scoped, assessmentLog, { sectionScoped: Boolean(sectionField.value) });
  const classCounts = new Map();
  for (const card of cards) for (const grade of card.classes) {
    classCounts.set(grade.key, (classCounts.get(grade.key) || 0) + grade.count);
  }
  const classes = [...classCounts].sort().map(([key, value]) => `Class ${key}: ${value.toLocaleString("en-US")}`);
  document.getElementById("exportScope").textContent = scopeLabel();
  document.getElementById("exportSummaryCount").textContent =
    [formatExportCount(expectedTotal, "eligible case"), ...classes].join(" · ");
  document.getElementById("exportSummaryNote").textContent = assessmentLog
    ? "Flags show export minus Assessment Log (Students Present). A dash means no comparable count."
    : "Assessment Log unavailable. Export counts are shown.";
  renderSchoolCards(document.getElementById("exportSchoolCards"), cards);
  submit.textContent = expectedTotal ? `Prepare export · ${expectedTotal.toLocaleString("en-US")} cases` : "Prepare export";
  submit.disabled = running || !expectedTotal || (!csv.checked && !xlsx.checked && !spss.checked);
  showStatus(expectedTotal ? "" : "No validated cases match the selected filters.");
  clearResults();
}
function clearResults() {
  urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  files.replaceChildren();
  document.getElementById("exportDownloadStatus").textContent = "";
  results.hidden = true;
}

async function prepareExport(event) {
  event.preventDefault();
  if (submit.disabled || !programme || (!pre.checked && !post.checked)) return;
  const previewedTotal = expectedTotal;
  const selectedScope = scopeLabel();
  const scope = {
    selected_programme: programme,
    selected_gender: programme === "mmf" ? gender.value || null : null,
    include_pre: pre.checked,
    include_post: post.checked,
    school: school.value || null,
    class: classField.value || null,
    section: sectionField.value || null,
  };
  const formats = { csv: csv.checked, xlsx: xlsx.checked, spss: spss.checked };
  const editable = [...form.elements].filter((control) => !control.disabled);
  let countsChanged = false;
  running = true;
  clearResults();
  editable.forEach((control) => { control.disabled = true; });
  showStatus("Preparing export…");

  try {
    const records = [];
    let cursor = "0";
    for (;;) {
      const page = await callPortal("des_nsmhp_school_export_rows", { ...scope, after_id: cursor });
      records.push(...page);
      if (page.length < 500) break;
      cursor = page[page.length - 1].cursor;
    }
    if (records.length !== previewedTotal) {
      rowsByGroup = await callPortal("des_nsmhp_school_export_counts");
      countsChanged = true;
      return;
    }

    const { headers, values } = exportTable(records);
    const output = [];
    if (formats.csv) {
      const content = [headers, ...values].map((row) => row.map(quoteQcCsv).join(",")).join("\r\n");
      output.push(["CSV", "nsmhp_verified.csv", new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }), values.length]);
    }
    if (formats.xlsx) {
      const writer = window.XLSX;
      if (!writer) throw new Error("The Excel export library did not load. Refresh and try again.");
      const sheet = writer.utils.aoa_to_sheet([headers, ...values]);
      const workbook = writer.utils.book_new();
      writer.utils.book_append_sheet(workbook, sheet, "NSMHP verified");
      const bytes = writer.write(workbook, { type: "array", bookType: "xlsx", compression: true });
      output.push(["Excel", "nsmhp_verified.xlsx", new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), values.length]);
    }
    if (formats.spss) {
      const { buildSpssFiles } = await import("./spss-export.js?v=export-row-counts");
      output.push(...await buildSpssFiles(records));
    }
    if (!await canExport("nsmhp")) {
      throw new Error("You do not have permission to export NSMHP data.");
    }
    for (const [label, filename, blob, rowCount] of output) addDownload(label, filename, blob, rowCount);
    document.getElementById("exportResultScope").textContent =
      `${selectedScope} · ${formatExportCount(records.length, "eligible case")}`;
    const preCount = records.filter((row) => row.wave === "t0").length;
    showStatus(`${records.length.toLocaleString("en-US")} validated cases prepared. Pre ${preCount.toLocaleString("en-US")} · Post ${(records.length - preCount).toLocaleString("en-US")}.`);
    results.hidden = false;
    files.querySelector("button").focus();
  } catch (error) {
    showStatus(error.message, "error");
  } finally {
    running = false;
    editable.forEach((control) => { control.disabled = false; });
    if (countsChanged) {
      updateFilters();
      showStatus("Verified counts changed during export. Review the updated summary and prepare the export again.", "warning");
    }
  }
}

function exportTable(records) {
  const metadata = ["Serial_No", "wave", "route", "base_stream", "deo", "submitted_at"];
  const knownFields = ["t0", "t1"].flatMap((wave) => Object.keys(NSMHP_ROUTES).flatMap((route) =>
    getNsmhpSections(route, wave).flatMap((section) => section.fields.map((field) => field.id))));
  const rows = records.map((record) => ({
    ...record.record_data,
    ...record.numeric_data,
    Serial_No: record.serial_no,
    wave: record.wave,
    base_stream: "A",
    route: record.route,
    deo: record.deo_name,
    submitted_at: record.created_at,
  }));
  const observed = new Set(rows.flatMap(Object.keys));
  const headers = [...new Set([...metadata, ...knownFields.filter((key) => observed.has(key)), ...observed])];
  const values = rows.map((row) => headers.map((key) => {
    const value = Object.hasOwn(row, key) ? row[key] : null;
    return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
  }));
  return { headers, values };
}

function addDownload(label, filename, blob, rowCount) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = `Download ${label} · ${formatExportCount(rowCount, "row")}`;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      if (!await canExport("nsmhp")) {
        clearResults();
        showStatus("You do not have permission to export NSMHP data.", "error");
        return;
      }
      if (!urls.includes(url)) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      document.getElementById("exportDownloadStatus").textContent =
        `${formatExportCount(rowCount, "row")} exported to ${label}. Download requested in your browser.`;
    } finally {
      button.disabled = false;
    }
  });
  files.append(button);
}
