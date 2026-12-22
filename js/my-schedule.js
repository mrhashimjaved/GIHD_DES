import { callPortal, PROJECTS, requireSession } from "./auth.js?v=usual-imp";

const session = await requireSession({ roles: ["DEO"] });
const date = document.getElementById("scheduleDate");
const status = document.getElementById("scheduleStatus");
const table = document.getElementById("scheduleTable");
const rows = document.getElementById("scheduleRows");
let request = 0;

if (session) {
  document.getElementById("scheduleUser").textContent = session.name;
  date.value = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" }).format(new Date());
  date.addEventListener("change", load);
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
      const row = rows.insertRow();
      for (const value of [PROJECTS[file.project], file.assessment_wave || "—",
        file.assigned_stream ? `Stream ${file.assigned_stream}` : "—"]) {
        row.insertCell().textContent = value;
      }
      const list = document.createElement("ul");
      for (const section of file.sections) {
        const item = document.createElement("li");
        item.textContent = `${section.school} · Class ${section.class}${section.section ? ` · Section ${section.section}` : ""}`;
        list.append(item);
      }
      row.insertCell().append(list);
    }
    table.hidden = !files.length;
    status.textContent = files.length
      ? `${files.length} ${files.length === 1 ? "assignment" : "assignments"} for the selected day.`
      : "You have no active assignments for the selected day.";
  } catch {
    if (current === request) status.textContent = "Could not load your assignments. Try selecting the date again.";
  }
}
