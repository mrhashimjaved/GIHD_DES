import { callPortal } from "./auth.js";
import { loadAssignmentCounts } from "./assignment-progress.js?v=unified-counts";
import { assignmentCoverage, buildQcReadiness } from "./qc-readiness-data.js?v=unified-counts";
import { readReadinessEntries } from "./qc-readiness-rows.js";

import { AGING_DAYS } from "./overview-queues.js";
const integer = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const scopeKey = (project, wave) => JSON.stringify([project, wave || "Overall"]);

export async function loadOverviewKpis(projects) {
  const results = await Promise.all([
    callPortal("des_overview_qc_kpis", { age_days: AGING_DAYS }).catch(() => []),
    ...projects.map(async (project) => {
      try {
        const files = await callPortal("des_reporting_case_files", { selected_project: project });
        if (!files.some((file) => file.active)) return [project, { files: [], logUnavailable: false }];
        const [entries, log] = await Promise.all([
          readReadinessEntries(project),
          project === "nsmhp" ? loadAssignmentCounts(project).catch(() => null) : null,
        ]);
        return [project, { files: buildQcReadiness(entries, files, log, project).coverageFiles,
          logUnavailable: project === "nsmhp" && !log }];
      } catch {
        return [project, null];
      }
    }),
  ]);
  return { qc: new Map(results[0].map((row) => [scopeKey(row.project, row.assessment_wave), row])),
    assignments: new Map(results.slice(1)) };
}

function linkValue(element, href, label) {
  const link = document.createElement("a");
  link.href = href;
  link.textContent = element.textContent;
  link.setAttribute("aria-label", label);
  element.replaceChildren(link);
}

function qcQueueUrl(project, wave, queue) {
  const query = new URLSearchParams({ queue });
  if (project === "nsmhp") query.set("wave", { Pre: "t0", Post: "t1" }[wave] || wave);
  const page = project === "nsmhp" ? "nsmhp-qc.html" : "qc.html";
  return `${page}?${query}#${project === "gihd" && queue === "aging" ? "missing" : "review"}`;
}

function meter(container, label, numerator, denominator, href) {
  const row = document.createElement("div");
  row.className = "overview-kpi-meter";
  const text = document.createElement("p");
  text.textContent = `${label}: ${integer.format(numerator)} of ${integer.format(denominator)}`;
  if (href) linkValue(text, href, `Assignment coverage for ${text.textContent}`);
  const track = document.createElement("div");
  track.className = "progress-track";
  track.setAttribute("aria-hidden", "true");
  const bar = document.createElement("span");
  bar.style.width = `${denominator > 0 ? Math.min(100, numerator / denominator * 100) : 0}%`;
  track.append(bar);
  row.append(text, track);
  container.append(row);
}

function tile(label, value, note) {
  const item = document.createElement("div");
  item.className = "overview-kpi";
  const title = document.createElement("h3");
  title.textContent = label;
  const amount = document.createElement("strong");
  amount.textContent = value;
  const description = document.createElement("p");
  description.className = "case-meta";
  description.textContent = note;
  item.append(title, amount, description);
  return item;
}

export function renderOverviewKpis(container, project, wave, data) {
  const qc = data.qc.get(scopeKey(project, wave));
  const validated = qc && Number(qc.validated);
  const received = qc && Number(qc.received);
  const validation = tile("QC validated", qc ? integer.format(validated) : "—",
    qc ? (received ? `${percent.format(validated / received)} of received cases` : "No cases received")
      : "Validation counts unavailable");
  if (received) meter(validation, "Validated", validated, received);
  const backlog = tile("Open QC backlog", qc ? integer.format(qc.open_backlog) : "—",
    "Paired cases with unresolved numeric differences.");
  const aging = tile("Aging unpaired records", qc ? integer.format(qc.aging_unpaired) : "—",
    `Missing a stream for more than ${AGING_DAYS} days since first submission.`);
  if (qc) {
    linkValue(backlog.querySelector("strong"), qcQueueUrl(project, wave, "backlog"), `Open QC backlog: ${qc.open_backlog}`);
    linkValue(aging.querySelector("strong"), qcQueueUrl(project, wave, "aging"), `Aging unpaired records: ${qc.aging_unpaired}`);
  }
  if (qc && Number(qc.unpaired)) meter(aging, "Aging", Number(qc.aging_unpaired), Number(qc.unpaired));
  if (qc && Number(qc.age_unknown)) {
    const note = document.createElement("p");
    note.className = "case-meta";
    note.textContent = `${integer.format(qc.age_unknown)} unpaired with no saved date.`;
    aging.append(note);
  }

  const assignments = data.assignments.get(project);
  const coverage = tile("Assignment coverage", "", assignments ? "Submitted against known active assignments."
    : "Assignment counts unavailable.");
  coverage.querySelector("strong").remove();
  if (assignments) {
    for (const stream of ["A", "B"]) {
      const result = assignmentCoverage(assignments.files, wave || "Overall", stream);
      if (result.expected !== null) {
        const query = new URLSearchParams({ project, stream });
        if (wave === "Pre" || wave === "Post") query.set("wave", wave);
        meter(coverage, `Stream ${stream}`, result.submitted, result.expected,
          `qc-readiness.html?${query}#overridePanel`);
      }
      const note = document.createElement("p");
      note.className = "case-meta";
      const source = result.expected === null ? `Stream ${stream}: no reliable target` : result.sources.join(" · ");
      note.textContent = `${source}${result.excluded ? ` · ${result.excluded} ${result.excluded === 1 ? "file" : "files"} excluded` : ""}`;
      coverage.append(note);
    }
    if (assignments.logUnavailable) {
      const note = document.createElement("p");
      note.className = "case-meta";
      note.textContent = "Assessment Log unavailable. Using saved counts where present.";
      coverage.append(note);
    }
  }
  container.replaceChildren(validation, backlog, coverage, aging);
}
