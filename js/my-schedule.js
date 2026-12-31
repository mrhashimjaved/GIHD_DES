import { bindDateShortcuts } from "./date-shortcuts.js";
import { callPortal, PROJECTS, requireSession } from "./auth.js?v=usual-imp";
import { scheduledEntryUrl } from "./scheduled-entry.js?v=shared-file-details";

const session = await requireSession({ roles: ["DEO"] });
const date = document.getElementById("scheduleDate");
const status = document.getElementById("scheduleStatus");
const table = document.getElementById("scheduleTable");
const rows = document.getElementById("scheduleRows");
let request = 0;

if (session) {
  document.getElementById("scheduleUser").textContent = session.name;
  bindDateShortcuts(date, document.getElementById("scheduleShortcuts"), load);
  document.getElementById("mySchedule").hidden = false;
  load();
}

async function load() {
  const current = ++request;
  const day = date.value;
  rows.replaceChildren();
  table.hidden = true;
  if (!day) {
    status.textContent = "Choose a file date.";
    return;
  }
  status.textContent = "Loading your assignments…";
  try {
    const files = await callPortal("des_my_schedule", { selected_date: day });
    if (current !== request) return;
    for (const file of files) {
      for (const section of file.sections) {
        const row = rows.insertRow();
        const location = `${section.school} · Class ${section.class}${section.section ? ` · Section ${section.section}` : ""}`;
        for (const value of [PROJECTS[file.project], file.assessment_wave || "—",
          file.assigned_stream ? `Stream ${file.assigned_stream}` : "—", location]) {
          row.insertCell().textContent = value;
        }
        const action = row.insertCell();
        const href = scheduledEntryUrl({ ...file, assigned_date: day }, section);
        if (href) {
          const link = document.createElement("a");
          link.className = "btn";
          link.href = href;
          link.textContent = "Open Data Entry Form";
          link.setAttribute("aria-label", `Open Data Entry Form for ${location}, ${file.assessment_wave}, Stream ${file.assigned_stream}`);
          action.append(link);
        } else {
          action.textContent = "—";
        }
      }
    }
    table.hidden = !rows.rows.length;
    status.textContent = files.length
      ? `${files.length} ${files.length === 1 ? "assignment" : "assignments"} for the selected day.`
      : "You have no active assignments for the selected day.";
  } catch {
    if (current === request) status.textContent = "Could not load your assignments. Try selecting the date again.";
  }
}
