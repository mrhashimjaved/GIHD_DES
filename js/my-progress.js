import { callPortal, PROJECTS, requireSession } from "./auth.js";
import { assignmentFileTarget, loadAssignmentCounts } from "./assignment-progress.js?v=unified-counts";
import { formatDate } from "./date-shortcuts.js";
import { scheduledEntryUrl } from "./scheduled-entry.js";

const session = await requireSession({ roles: ["DEO"] });
const refresh = document.getElementById("refreshProgress");
const status = document.getElementById("progressStatus");
const table = document.getElementById("myProgressTable");
const rows = document.getElementById("myProgressRows");
const note = document.getElementById("progressNote");
const details = document.getElementById("progressAssignments");
const heading = document.getElementById("progressAssignmentsTitle");
const detailNote = document.getElementById("progressAssignmentsNote");
const fileList = document.getElementById("progressFiles");
const format = new Intl.NumberFormat("en-US");
let expandedButton;

if (session) {
  document.getElementById("myProgress").hidden = false;
  refresh.addEventListener("click", load);
  document.getElementById("closeProgressAssignments").addEventListener("click", () => closeDetails(true));
  load();
}

function assignmentSummaries(row, expectedCounts) {
  return row.files.map((file) => {
    const { total: target } = assignmentFileTarget({
      ...file, project: row.project, assessment_wave: row.assessment_wave,
    }, expectedCounts);
    return { ...file, target, matched: Number(file.submitted),
      pending: target === null ? null : Math.max(0, target - Number(file.submitted)) };
  });
}

function assignmentTotals(row, files) {
  if (row.ambiguous || !files.length || files.some(({ target }) => target === null)) return null;
  return {
    assigned: files.reduce((sum, file) => sum + file.target, 0),
    submitted: files.reduce((sum, file) => sum + file.matched, 0),
    remaining: files.reduce((sum, file) => sum + file.pending, 0),
  };
}

function closeDetails(restoreFocus = false) {
  if (expandedButton) {
    expandedButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) expandedButton.focus();
  }
  details.hidden = true;
  expandedButton = null;
}

function openDetails(entry, files, button) {
  if (expandedButton === button) {
    closeDetails(true);
    return;
  }
  closeDetails();
  expandedButton = button;
  button.setAttribute("aria-expanded", "true");
  heading.textContent = `Assignment details · ${PROJECTS[entry.project]} · ${entry.assessment_wave || "Overall"} · Stream ${entry.stream}`;
  detailNote.hidden = !entry.ambiguous;
  detailNote.textContent = entry.ambiguous ? "Overlapping or incomplete assignments prevent a reliable total. Check individual file counts with your Admin." : "";
  fileList.replaceChildren(...[...files].sort((a, b) =>
    (b.pending ?? 0) - (a.pending ?? 0)).map((file) => {
    const card = document.createElement("article");
    card.className = "panel progress-file";
    const date = document.createElement("h3");
    date.textContent = file.assigned_date ? `File date · ${formatDate(file.assigned_date)}` : "File date unavailable";
    const counts = document.createElement("p");
    counts.className = "case-meta";
    counts.textContent = `Assigned ${file.target === null ? "unavailable" : format.format(file.target)} · Matched ${format.format(file.matched)} · Pending ${file.pending === null ? "unavailable" : format.format(file.pending)}`;
    const locations = document.createElement("ul");
    locations.className = "progress-file-locations";
    for (const location of file.sections) {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = [location.school, `Class ${location.class}`, location.section && `Section ${location.section}`].filter(Boolean).join(" · ");
      item.append(label);
      const href = scheduledEntryUrl({
        project: entry.project, assessment_wave: entry.assessment_wave, assigned_stream: entry.stream,
      }, location);
      if (href || entry.project === "gihd") {
        const link = document.createElement("a");
        link.className = "btn";
        link.href = href || `select.html?${new URLSearchParams({ view: "entry", project: "gihd", stream: entry.stream })}`;
        link.textContent = href ? "Open Data Entry Form" : "Choose Data Entry Form";
        link.setAttribute("aria-label", `${link.textContent} for ${label.textContent}`);
        item.append(link);
      }
      locations.append(item);
    }
    card.append(date, counts, locations);
    return card;
  }));
  details.hidden = false;
  heading.focus();
}

async function load() {
  refresh.disabled = true;
  status.textContent = "Loading your progress…";
  try {
    const progress = await callPortal("des_my_progress");
    const needsSheet = progress.some((row) => row.project === "nsmhp" && !row.ambiguous &&
      row.files.some((file) => file.assigned === null && file.sections.some((item) => !Object.hasOwn(item, "cases"))));
    const expectedCounts = needsSheet
      ? await loadAssignmentCounts("nsmhp", { ownProgress: true }).catch(() => null)
      : null;
    closeDetails();
    rows.replaceChildren(...progress.map((entry) => {
      const row = document.createElement("tr");
      const files = assignmentSummaries(entry, expectedCounts);
      const totals = assignmentTotals(entry, files);
      for (const value of [PROJECTS[entry.project], entry.assessment_wave || "Overall", `Stream ${entry.stream}`,
        format.format(entry.submitted),
        totals ? `${format.format(totals.submitted)} of ${format.format(totals.assigned)}` : "Unavailable"]) {
        row.insertCell().textContent = value;
      }
      const remaining = row.insertCell();
      if (files.length) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn";
        button.textContent = totals ? format.format(totals.remaining) : "View files";
        button.setAttribute("aria-label", totals ? `View assignments for ${format.format(totals.remaining)} remaining cases` : "View assignment files");
        button.setAttribute("aria-controls", details.id);
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", () => openDetails(entry, files, button));
        remaining.append(button);
      } else remaining.textContent = "—";
      return row;
    }));
    table.hidden = note.hidden = !progress.length;
    status.textContent = progress.length ? "" : "No submissions or active case files to show yet.";
  } catch (error) {
    status.textContent = error.code === "PGRST202"
      ? "My Progress is unavailable until the database update is applied."
      : "Could not refresh your progress. Try again.";
  } finally {
    refresh.disabled = false;
  }
}
