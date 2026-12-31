import { callPortal, PROJECTS } from "./auth.js";
import { loadAssignmentCounts } from "./assignment-progress.js?v=unified-counts";
import { buildQcReadiness, countableAssignmentFiles, waveLabel } from "./qc-readiness-data.js?v=deo-progress";
import { readReadinessEntries } from "./qc-readiness-rows.js";
import { formatDate } from "./date-shortcuts.js";

const format = new Intl.NumberFormat("en-US");
const displayCount = (value) => value === null ? "Unavailable" : format.format(value);

export function summarizeDeoProgress(datasets, names, scope) {
  const operators = new Map();
  function operator(id, name) {
    if (!operators.has(id)) operators.set(id, { name: names.get(id) || name || "Unknown DEO",
      entered: 0, matched: new Set(), files: [] });
    return operators.get(id);
  }

  for (const { project, roster, entries, files } of datasets) {
    if (scope.project && scope.project !== project) continue;
    if (scope.wave && project !== "nsmhp") continue;
    const matches = (wave, stream) => (!scope.wave || scope.wave === waveLabel(wave)) &&
      (!scope.stream || scope.stream === stream);

    for (const deo of roster) operator(deo.id, deo.name);
    for (const entry of entries) {
      if (matches(entry.wave, entry.stream)) operator(entry.deo_id).entered++;
    }

    const scoped = files.filter(({ file }) => matches(file.assessment_wave, file.assigned_stream));
    const countable = new Set(countableAssignmentFiles(scoped));
    for (const summary of scoped) {
      const { file, total, submitted, matchedCases } = summary;
      const deo = operator(file.deo_id, file.deo_name);
      for (const key of matchedCases) deo.matched.add(JSON.stringify([project, file.assigned_stream, key]));
      deo.files.push({ ...summary, project, pending: countable.has(summary) && submitted !== null
        ? Math.max(0, total - submitted) : null });
    }
  }

  return [...operators.values()].sort((a, b) => a.name.localeCompare(b.name)).map((deo) => {
    const reliable = deo.files.every((file) => file.pending !== null);
    return {
      ...deo, matched: deo.matched.size,
      assigned: reliable ? deo.files.reduce((sum, file) => sum + file.total, 0) : null,
      pending: reliable ? deo.files.reduce((sum, file) => sum + file.pending, 0) : null,
    };
  });
}

export function initDeoProgress(panel, projects) {
  const get = (id) => panel.querySelector(`#deoProgress${id}`);
  const project = get("Project");
  const wave = get("Wave");
  const stream = get("Stream");
  const status = get("Status");
  const refresh = get("Refresh");
  const summary = get("Summary");
  const details = get("Files");
  const heading = get("FilesTitle");
  const rows = get("Rows");
  let datasets;
  let names = new Map();
  let expanded;

  for (const key of projects) project.add(new Option(PROJECTS[key], key));
  const hasWaves = projects.includes("nsmhp");
  wave.disabled = !hasWaves;

  function closeFiles(restoreFocus = false) {
    details.hidden = true;
    if (expanded) {
      expanded.setAttribute("aria-expanded", "false");
      if (restoreFocus) expanded.focus();
    }
    expanded = null;
  }

  function openFiles(deo, button) {
    if (expanded === button) {
      closeFiles(true);
      return;
    }
    closeFiles();
    expanded = button;
    button.setAttribute("aria-expanded", "true");
    heading.textContent = `Case files for ${deo.name}`;
    get("FilesNote").hidden = deo.pending !== null;
    const table = get("FileRows");
    table.replaceChildren();
    const sorted = [...deo.files].sort((a, b) => String(b.file.assigned_date ?? "").localeCompare(a.file.assigned_date ?? ""));
    for (const { file, project: key, total, submitted, pending, locations } of sorted) {
      const row = table.insertRow();
      const location = locations.map((item) => [
        item.school || "School unavailable", item.className && `Class ${item.className}`,
        item.section && `Section ${item.section.toUpperCase()}`,
      ].filter(Boolean).join(" · ")).join("; ");
      for (const value of [file.assigned_date ? formatDate(file.assigned_date) : "—", PROJECTS[key],
        waveLabel(file.assessment_wave), file.assigned_stream || "—", location,
        displayCount(total), displayCount(submitted), displayCount(pending)]) row.insertCell().textContent = value;
    }
    details.hidden = false;
    heading.focus();
  }

  function render() {
    closeFiles();
    if (!datasets) return;
    const operators = summarizeDeoProgress(datasets, names, { project: project.value, wave: wave.value, stream: stream.value });
    rows.replaceChildren();
    for (const deo of operators) {
      const row = rows.insertRow();
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = deo.name;
      row.append(name);
      for (const value of [deo.assigned, deo.matched]) row.insertCell().textContent = displayCount(value);
      const pending = row.insertCell();
      if (deo.files.length) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn";
        button.textContent = deo.pending === null ? "View files" : displayCount(deo.pending);
        button.setAttribute("aria-label", deo.pending === null ? `View case files for ${deo.name}`
          : `View case files for ${deo.name}, ${displayCount(deo.pending)} pending`);
        button.setAttribute("aria-controls", details.id);
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", () => openFiles(deo, button));
        pending.append(button);
      } else pending.textContent = displayCount(deo.pending);
      row.insertCell().textContent = displayCount(deo.entered);
    }
    summary.hidden = !operators.length;
    status.textContent = operators.length ? "" : "No DEOs match these filters.";
  }

  async function load() {
    refresh.disabled = true;
    status.textContent = "Loading DEO progress…";
    try {
      const [accounts, ...perProject] = await Promise.all([
        callPortal("des_admin_users"),
        ...projects.map(async (key) => {
          const [roster, entries, files] = await Promise.all([
            callPortal("des_project_deos", { project: key }),
            readReadinessEntries(key),
            callPortal("des_reporting_case_files", { selected_project: key }),
          ]);
          const log = key === "nsmhp" && files.some((file) => file.active)
            ? await loadAssignmentCounts(key).catch(() => null) : null;
          return { project: key, roster, entries, files: buildQcReadiness(entries, files, log, key).coverageFiles };
        }),
      ]);
      names = new Map(accounts.map(({ id, name }) => [id, name]));
      datasets = perProject;
      render();
    } catch {
      status.textContent = datasets ? "Could not refresh DEO progress. Previously loaded counts are shown."
        : "Could not load DEO progress. Try refreshing.";
    } finally {
      refresh.disabled = false;
    }
  }

  project.addEventListener("change", () => {
    wave.disabled = !hasWaves || project.value === "gihd";
    if (wave.disabled) wave.value = "";
    render();
  });
  for (const control of [wave, stream]) control.addEventListener("change", render);
  refresh.addEventListener("click", load);
  get("Close").addEventListener("click", () => closeFiles(true));
  return { open() { if (!datasets && !refresh.disabled) load(); } };
}
