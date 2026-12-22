import { callPortal, logout, PROJECTS, requireSession } from "./auth.js?v=usual-imp";
import { createQcView, statCard } from "./qc-view.js";

const view = createQcView();
const session = await requireSession({ roles: ["Admin", "Super User", "QC"] });

if (session) {
  document.getElementById("qcUser").textContent = `${session.name} (${session.role})`;
  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("refreshBtn").addEventListener("click", load);
  load();
}

async function load() {
  if (!view.start()) return;
  try {
    let rows;
    try {
      rows = await callPortal("des_entry_progress_by_wave");
    } catch (error) {
      if (error.code !== "PGRST202") throw error;
      rows = await callPortal("des_entry_progress");
    }
    document.getElementById("answer").textContent = rows.length
      ? "Counts are based on entries received. A paired entry has both streams and may still need QC review."
      : "No data entry progress is available for your assigned projects.";
    document.getElementById("projects").replaceChildren(...rows.map(renderProject));
    view.success();
  } catch (error) {
    view.fail(error.code === "PGRST202"
      ? new Error("Data entry progress needs the Supabase admin-user migration.")
      : error);
  } finally {
    view.finish();
  }
}

function renderProject(row) {
  const title = PROJECTS[row.project];
  const wave = row.assessment_wave;
  const isGihd = row.project === "gihd";
  const unit = isGihd ? "serials" : "assessments";
  const group = isGihd ? "serial" : "serial, route and wave";
  const source = `${title} Stream A and Stream B records`;
  const section = document.createElement("section");
  section.className = "panel";
  section.setAttribute("aria-labelledby", `project-${row.project}-${wave || "overall"}`);
  const head = document.createElement("div");
  head.className = "panel-head";
  const heading = document.createElement("h2");
  heading.id = `project-${row.project}-${wave || "overall"}`;
  heading.textContent = wave ? `${title} · ${wave}` : `${title} · Overall`;
  const link = document.createElement("a");
  link.className = "btn";
  link.href = isGihd ? "qc.html" : "nsmhp-qc.html";
  link.textContent = `Open ${title} QC`;
  head.append(heading, link);

  const summary = document.createElement("p");
  summary.className = "case-meta";
  summary.textContent = row.total
    ? `${Number(row.total).toLocaleString("en-US")} ${unit} received, grouped by ${group}.`
    : `No ${unit} have been submitted.`;
  if (isGihd) summary.textContent += " This project does not record assessment waves.";
  else if (!wave) summary.textContent += " Apply the progress-by-wave migration to see Pre and Post separately.";
  const cards = document.createElement("div");
  cards.className = "stats-grid";
  const metrics = [
    ["Stream A received", row.stream_a, `A record is present in Stream A for this ${group}.`],
    ["Stream B received", row.stream_b, `A record is present in Stream B for this ${group}.`],
    ["Both streams received", row.paired, `Both streams have a record for the same ${group}.`],
    ["Missing Stream A", row.missing_a, "Only Stream B has a record."],
    ["Missing Stream B", row.missing_b, "Only Stream A has a record."],
  ];
  cards.append(...metrics.map(([label, value, definition]) => statCard({ label, value, definition, source }, row.total)));
  section.append(head, summary, cards);
  return section;
}
