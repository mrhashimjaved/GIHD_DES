import { callPortal } from "./auth.js";

export const batchId = new URLSearchParams(location.search).get("batch");

export async function getBatchScope(project) {
  if (!batchId) return () => true;
  const [batch] = await callPortal("des_my_qc_schedule", { selected_batch: batchId });
  if (!batch || batch.project !== project) throw new Error("This QC batch is not assigned to you for this project.");
  const key = (serial, route, wave) => JSON.stringify([String(serial), route || "", wave || ""]);
  const keys = new Set(batch.cases.map((item) => key(item.serial, item.route, item.wave)));
  const answer = document.querySelector(".qc-filters");
  const note = document.createElement("p");
  note.className = "case-meta";
  note.textContent = `Scheduled review · ${batch.scheduled_date} · ${batch.cases.length} assigned cases. Select a school to open a case.`;
  const schedule = document.createElement("a");
  schedule.className = "btn";
  schedule.href = "qc-schedule.html";
  schedule.textContent = "Back to My QC Schedule";
  const prior = document.getElementById("batchReviewContext");
  const context = document.createElement("div");
  context.id = "batchReviewContext";
  context.append(note, schedule);
  if (prior) prior.replaceWith(context);
  else answer.append(context);
  return (row) => keys.has(key(row.serial_no, row.route, row.wave));
}
