import { bindDateShortcuts } from "./date-shortcuts.js";
import { callPortal, PROJECTS, requireSession } from "./auth.js";

const get = (id) => document.getElementById(id);
const date = get("qcScheduleDate");
const refresh = get("qcScheduleRefresh");
const status = get("qcScheduleStatus");
const batchesView = get("qcScheduleBatches");
const template = get("qcScheduleBatch");
const routes = { mmf_boys: "MM&F boys", mmf_girls: "MM&F girls", ease: "EASE" };
const format = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Karachi" });
let batches = [];
const pending = new Set();
const session = await requireSession({ roles: ["QC"] });
if (session) {
  get("qcSchedule").hidden = false;
  bindDateShortcuts(date, document.getElementById("scheduleShortcuts"), render);
  refresh.addEventListener("click", load);
  load();
}

async function load() {
  if (refresh.disabled || pending.size) return;
  refresh.disabled = true;
  status.textContent = "Loading your QC schedule…";
  try {
    batches = await callPortal("des_my_qc_schedule");
    render();
  } catch (error) {
    status.textContent = error.code === "PGRST202" ? "QC Schedule needs the Supabase schedule migration."
      : "Could not load your QC schedule. Try refreshing.";
  } finally {
    refresh.disabled = pending.size > 0;
  }
}

function render() {
  const visible = date.value ? batches.filter((batch) => batch.scheduled_date === date.value) : batches;
  batchesView.replaceChildren(...visible.map(renderBatch));
  status.textContent = visible.length ? `${visible.length} QC ${visible.length === 1 ? "batch" : "batches"}`
    : "No QC assignments for this view.";
}

function renderBatch(batch) {
  const section = template.content.firstElementChild.cloneNode(true);
  section.querySelector("h2").textContent = `${PROJECTS[batch.project]} · ${format.format(new Date(batch.scheduled_date))}`;
  const reviewPage = batch.project === "nsmhp" ? "nsmhp-qc.html" : "qc.html";
  section.querySelector("[data-open-review]").href = `${reviewPage}?batch=${encodeURIComponent(batch.id)}#review`;
  const done = batch.cases.filter((item) => item.reviewed_at).length;
  section.querySelector("[data-completed]").textContent = `${done} of ${batch.cases.length} reviewed`;
  const rows = section.querySelector("tbody");
  for (const item of batch.cases) {
    const row = rows.insertRow();
    const wave = item.wave === "t0" ? "Pre" : item.wave === "t1" ? "Post" : "Overall";
    for (const value of [item.serial, routes[item.route] || "—", wave,
      item.reviewed_at ? `Reviewed · ${format.format(new Date(item.reviewed_at))}` : "To review"]) {
      row.insertCell().textContent = value;
    }
    const action = row.insertCell();
    if (item.reviewed_at) continue;
    const button = document.createElement("button");
    button.className = "btn";
    button.type = "button";
    button.textContent = "Mark reviewed";
    button.setAttribute("aria-label", `Mark ${item.serial} ${routes[item.route] || ""} ${wave} reviewed`.replace(/\s+/g, " "));
    button.disabled = pending.has(item);
    button.addEventListener("click", () => complete(batch, item, button));
    action.append(button);
  }
  return section;
}

async function complete(batch, item, button) {
  if (pending.has(item) || refresh.disabled && !pending.size) return;
  pending.add(item);
  button.disabled = refresh.disabled = true;
  try {
    item.reviewed_at = await callPortal("des_qc_case_complete", { selected_batch: batch.id,
      case_serial: item.serial, case_route: item.route, case_wave: item.wave });
    render();
  } catch (error) {
    status.textContent = error.message || "Could not mark the case reviewed.";
    button.disabled = false;
  } finally {
    pending.delete(item);
    refresh.disabled = pending.size > 0;
  }
}
