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
