export const AGING_DAYS = 3;

export function isAgingUnpaired(streamA, streamB, cutoff) {
  const entry = streamA || streamB;
  if (!entry || (streamA && streamB)) return false;
  const timestamp = entry.created_at || entry.timestamp;
  if (!timestamp) return false;
  const utc = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(timestamp) ? timestamp : timestamp + "Z";
  return Date.parse(utc) < cutoff;
}

export function agingCutoff() {
  return Date.now() - AGING_DAYS * 86_400_000;
}

export function qcQueueUrl(project, wave, queue) {
  const query = new URLSearchParams({ queue });
  if (project === "nsmhp" && wave && wave !== "Overall") query.set("wave", { Pre: "t0", Post: "t1" }[wave] || wave);
  const page = project === "nsmhp" ? "nsmhp-qc.html" : "qc.html";
  return `${page}?${query}#${project === "gihd" && queue !== "backlog" ? "missing" : "review"}`;
}
