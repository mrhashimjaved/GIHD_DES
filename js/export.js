import { callPortal, requireSession } from "./auth.js";
import { canExport } from "./export-access.js";
import { quoteQcCsv } from "./qc-view.js";
import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js?v=spss";

const form = document.getElementById("exportForm");
const status = document.getElementById("exportStatus");
const results = document.getElementById("exportResults");
const files = document.getElementById("exportFiles");
const submit = form.querySelector("[type=submit]");
const { pre, post, school, csv, xlsx, spss } = form.elements;
const classField = form.elements.namedItem("class");
const sectionField = form.elements.namedItem("section");
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const urls = [];
let rowsByGroup = [];
let running = false;

if (await requireSession({ project: "nsmhp", roles: ["Admin", "Super User", "QC"] })) {
  try {
    rowsByGroup = await callPortal("des_nsmhp_export_options");
    if (rowsByGroup.some((row) => !["t0", "t1"].includes(row.wave))) {
      throw new Error("Verified export needs the Supabase verified-export migration.");
    }
    form.hidden = false;
    form.addEventListener("change", updateFilters);
    form.addEventListener("submit", prepareExport);
    document.getElementById("resetScope").addEventListener("click", () => {
      school.value = "";
      updateFilters();
    });
    updateFilters();
  } catch (error) {
    showStatus(error.code === "PGRST202" ? "Export access needs the Supabase data export migration." : error.message, "error");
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
      const title = control === sectionField ? value.toUpperCase() : group[label] || value;
      if (!options.has(value) || title.length > options.get(value).length) options.set(value, title);
    }
  }
  control.replaceChildren(new Option(placeholder, ""), ...[...options]
    .sort((a, b) => collator.compare(a[1], b[1]))
    .map(([value, title]) => new Option(title, value)));
  control.value = options.has(current) ? current : "";
  control.disabled = !options.size;
}

function updateFilters() {
  const groups = rowsByGroup.filter((row) => (!pre.checked && !post.checked)
    || (pre.checked && row.wave === "t0") || (post.checked && row.wave === "t1"));
  fillSelect(school, groups, "school_key", "school_label", "All schools");
  const schoolGroups = groups.filter((row) => row.school_key === school.value);
  fillSelect(classField, schoolGroups, "class_key", "class_key", "All classes", Boolean(school.value));
  const classGroups = schoolGroups.filter((row) => row.class_key === classField.value);
  fillSelect(sectionField, classGroups, "section_key", "section_key", "All sections", Boolean(classField.value));
  submit.disabled = running || !groups.length || (!csv.checked && !xlsx.checked && !spss.checked);
  showStatus(groups.length ? "" : "No validated cases are available for the selected waves.");
  clearResults();
}

function clearResults() {
  urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  files.replaceChildren();
  results.hidden = true;
}

async function prepareExport(event) {
  event.preventDefault();
  if (submit.disabled) return;
  const scope = {
    include_pre: pre.checked,
    include_post: post.checked,
    school: school.value || null,
    class: classField.value || null,
    section: sectionField.value || null,
  };
  const formats = { csv: csv.checked, xlsx: xlsx.checked, spss: spss.checked };
  const editable = [...form.elements].filter((control) => !control.disabled);
  running = true;
  clearResults();
  editable.forEach((control) => { control.disabled = true; });
  showStatus("Preparing export…");

  try {
    const records = [];
    let cursor = "0";
    for (;;) {
      const page = await callPortal("des_nsmhp_export_rows", { ...scope, after_id: cursor });
      records.push(...page);
      if (page.length < 500) break;
      cursor = page[page.length - 1].cursor;
    }
    if (!records.length) {
      showStatus("No validated cases match the selected filters.", "warning");
      return;
    }

    const { headers, values } = exportTable(records);
    const output = [];
    if (formats.csv) {
      const content = [headers, ...values].map((row) => row.map(quoteQcCsv).join(",")).join("\r\n");
      output.push(["CSV", "nsmhp_verified.csv", new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" })]);
    }
    if (formats.xlsx) {
      const writer = window.XLSX;
      if (!writer) throw new Error("The Excel export library did not load. Refresh and try again.");
      const sheet = writer.utils.aoa_to_sheet([headers, ...values]);
      const workbook = writer.utils.book_new();
      writer.utils.book_append_sheet(workbook, sheet, "NSMHP verified");
      const bytes = writer.write(workbook, { type: "array", bookType: "xlsx", compression: true });
      output.push(["Excel", "nsmhp_verified.xlsx", new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })]);
    }
    if (formats.spss) {
      const { buildSpssFiles } = await import("./spss-export.js?v=verified-cases");
      output.push(...await buildSpssFiles(records));
    }
    if (!await canExport("nsmhp")) {
      throw new Error("You do not have permission to export NSMHP data.");
    }
    for (const [label, filename, blob] of output) addDownload(label, filename, blob);
    const preCount = records.filter((row) => row.wave === "t0").length;
    showStatus(`${records.length.toLocaleString("en-US")} validated cases prepared. Pre ${preCount.toLocaleString("en-US")} · Post ${(records.length - preCount).toLocaleString("en-US")}.`);
    results.hidden = false;
    files.querySelector("button").focus();
  } catch (error) {
    showStatus(error.message, "error");
  } finally {
    running = false;
    editable.forEach((control) => { control.disabled = false; });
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

function addDownload(label, filename, blob) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = `Download ${label}`;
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
    } finally {
      button.disabled = false;
    }
  });
  files.append(button);
}
