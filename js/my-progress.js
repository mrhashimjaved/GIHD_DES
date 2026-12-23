import { callPortal, PROJECTS, requireSession } from "./auth.js";
import { assignmentSectionCounts, loadAssignmentCounts, sectionKey } from "./assignment-progress.js?v=my-progress";

const session = await requireSession({ roles: ["DEO"] });
const refresh = document.getElementById("refreshProgress");
const status = document.getElementById("progressStatus");
const table = document.getElementById("myProgressTable");
const rows = document.getElementById("myProgressRows");
const note = document.getElementById("progressNote");
const format = new Intl.NumberFormat("en-US");

if (session) {
  document.getElementById("myProgress").hidden = false;
  refresh.addEventListener("click", load);
  load();
}

function assignmentTotals(row, expectedCounts) {
  if (row.ambiguous || !row.files.length) return null;
  let assigned = 0;
  let submitted = 0;
  let remaining = 0;
  for (const file of row.files) {
    let target = file.assigned === null ? null : Number(file.assigned);
    if (target === null && row.project === "nsmhp" && expectedCounts && usesLegacyLog(file)) {
      const sectionTotals = file.sections.map((item) =>
        assignmentSectionCounts(expectedCounts, item.school, item.class, row.assessment_wave)
          .find((entry) => entry.section === sectionKey(item.section))?.count);
      if (sectionTotals.every(Number.isSafeInteger)) target = sectionTotals.reduce((sum, value) => sum + value, 0);
    }
    if (target === null) return null;
    assigned += target;
    submitted += Number(file.submitted);
    remaining += Math.max(0, target - Number(file.submitted));
  }
  return { assigned, submitted, remaining };
}

function usesLegacyLog(file) {
  return file.sections.length > 0 && file.sections.every((item) => !Object.hasOwn(item, "cases"));
}

async function load() {
  refresh.disabled = true;
  status.textContent = "Loading your progress…";
  try {
    const progress = await callPortal("des_my_progress");
    const needsSheet = progress.some((row) => row.project === "nsmhp" && !row.ambiguous &&
      row.files.some((file) => file.assigned === null && usesLegacyLog(file)));
    const expectedCounts = needsSheet
      ? await loadAssignmentCounts("nsmhp", { ownProgress: true }).catch(() => null)
      : null;
    rows.replaceChildren(...progress.map((entry) => {
      const row = document.createElement("tr");
      const totals = assignmentTotals(entry, expectedCounts);
      for (const value of [PROJECTS[entry.project], entry.assessment_wave || "Overall", `Stream ${entry.stream}`,
        format.format(entry.submitted),
        totals ? `${format.format(totals.submitted)} of ${format.format(totals.assigned)}` : "Unavailable",
        totals ? format.format(totals.remaining) : "—"]) {
        row.insertCell().textContent = value;
      }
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
