import { qcQueueUrl } from "./overview-queues.js?v=missing-streams";
import { callPortal, logout, PROJECTS, requireSession } from "./auth.js?v=usual-imp";
import { createQcView } from "./qc-view.js";
import { loadOverviewKpis, renderOverviewKpis } from "./overview-kpis.js?v=missing-streams";
import { initSubmissionActivity } from "./submission-activity.js?v=shared-calendar";

import { initDeoProgress } from "./deo-progress.js";

const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const cardTemplate = document.getElementById("progressCard");
const view = createQcView();
let serialNoticeRevision = 0;
const session = await requireSession({ roles: ["Admin", "Super User", "QC"] });

if (session) {
  document.getElementById("qcUser").textContent = `${session.name} (${session.role})`;
  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("refreshBtn").addEventListener("click", load);
  if (["Admin", "Super User"].includes(session.role) && session.projects.includes("nsmhp")) {
    document.getElementById("refreshBtn").addEventListener("click", refreshSerialNotice);
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) refreshSerialNotice();
    });
    refreshSerialNotice();
  }
  const activityPanel = document.getElementById("submission-activity");
  const activity = initSubmissionActivity(activityPanel, session.projects);
  const workflowPanel = document.getElementById("qcWorkflowTemplate").content.firstElementChild.cloneNode(true);
  activityPanel.after(workflowPanel);
  const workflowTab = document.getElementById("qcWorkflowTab");
  workflowTab.hidden = false;
  const deoTab = document.getElementById("deoProgressTab");
  const deoPanel = document.getElementById("deo-progress");
  const canViewDeoProgress = ["Admin", "Super User"].includes(session.role);
  const deoProgress = canViewDeoProgress ? initDeoProgress(deoPanel, session.projects) : null;
  deoTab.hidden = !canViewDeoProgress;
  let overviewOpened = false;
  function showTab() {
    const showingActivity = location.hash === "#submission-activity";
    const showingWorkflow = location.hash === "#qc-workflow";
    const showingDeoProgress = canViewDeoProgress && location.hash === "#deo-progress";
    const showingOverview = !showingActivity && !showingWorkflow && !showingDeoProgress;
    deoPanel.hidden = !showingDeoProgress;
    deoTab.setAttribute("aria-current", showingDeoProgress ? "page" : "false");
    if (showingDeoProgress) deoProgress.open();
    activityPanel.hidden = !showingActivity;
    workflowPanel.hidden = !showingWorkflow;
    for (const id of ["overviewTools", "answer", "projects"]) document.getElementById(id).hidden = !showingOverview;
    document.getElementById("overviewTab").setAttribute("aria-current", showingOverview ? "page" : "false");
    document.getElementById("submissionActivityTab").setAttribute("aria-current", showingActivity ? "page" : "false");
    workflowTab.setAttribute("aria-current", showingWorkflow ? "page" : "false");
    if (showingActivity) activity.open();
    else if (showingOverview && !overviewOpened) {
      overviewOpened = true;
      load();
    }
  }
  window.addEventListener("hashchange", showTab);
  showTab();
}

async function refreshSerialNotice() {
  const notice = document.getElementById("serialRequestNotice");
  const revision = ++serialNoticeRevision;
  try {
    const requests = await callPortal("des_nsmhp_serial_requests");
    if (revision !== serialNoticeRevision) return;
    const open = requests.filter((request) => request.status === "open").length;
    const review = requests.filter((request) => request.status === "needs_review").length;
    document.getElementById("serialRequestCounts").textContent = `${count.format(open)} new · ${count.format(review)} needs review`;
    notice.hidden = open + review === 0;
  } catch {
    if (revision === serialNoticeRevision) {
      document.getElementById("serialRequestCounts").textContent = "Request counts unavailable.";
      notice.hidden = false;
    }
  }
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
      ? "Bars show the share of records received for each project and wave. Paired entries have both streams and may still need QC review."
      : "No data entry progress is available for your assigned projects.";
    const cards = rows.map(renderProject);
    document.getElementById("projects").replaceChildren(...cards);
    view.success();
    if (cards.length) {
      const kpis = await loadOverviewKpis([...new Set(rows.map((row) => row.project))]);
      for (const [index, row] of rows.entries()) {
        renderOverviewKpis(cards[index].querySelector(".overview-kpis"), row.project, row.assessment_wave, kpis);
      }
    }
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
  const total = Number(row.total);
  const unit = isGihd ? "serial" : "assessment";
  const section = cardTemplate.content.firstElementChild.cloneNode(true);
  const heading = section.querySelector("h2");
  heading.id = `project-${row.project}-${wave || "overall"}`;
  heading.textContent = `${title} · ${wave || "Overall"}`;
  section.setAttribute("aria-labelledby", heading.id);
  section.querySelector(".progress-total span").textContent = `${unit}${total === 1 ? "" : "s"} received`;
  const link = section.querySelector(".progress-footer a");
  link.href = isGihd ? "qc.html" : "nsmhp-qc.html";
  link.textContent = `Open ${title} QC`;

  const summary = section.querySelector(".progress-footer p");
  summary.textContent = total
    ? (isGihd ? "Counted by serial." : "Counted by serial, route and wave.")
    : `No ${unit}s received. Pairing rate is unavailable until the first submission.`;
  if (!isGihd && !wave) summary.textContent += " Apply the progress-by-wave migration to see Pre and Post separately.";
  section.querySelector('[data-count="total"]').textContent = count.format(total);
  if (!total) {
    section.querySelector(".progress-metrics").hidden = true;
    return section;
  }

  const ofTotal = (value) => `${count.format(value)} of ${count.format(total)}`;
  section.querySelector("[data-paired]").textContent = `${ofTotal(row.paired)} paired`;
  section.querySelector("[data-rate]").textContent = percent.format(row.paired / total);
  for (const key of ["paired", "missing_b", "missing_a", "stream_a", "stream_b"]) {
    const value = row[key];
    const amount = section.querySelector(`[data-count="${key}"]`);
    amount.textContent = key.startsWith("stream_") ? ofTotal(value) : count.format(value);
    if (key.startsWith("missing_")) {
      const missing = key.slice(-1).toUpperCase();
      amount.href = qcQueueUrl(row.project, wave, `missing-${missing.toLowerCase()}`);
      amount.setAttribute("aria-label", `Missing Stream ${missing}: ${amount.textContent}`);
    }
    section.querySelector(`[data-bar="${key}"]`).style.width = `${value / total * 100}%`;
  }
  return section;
}
