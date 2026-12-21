import { supabase } from "./supabase-client.js";

export function streamARequiredMessage(project) {
  const key = project === "nsmhp" ? "this serial, route and assessment wave" : "this serial";
  return `Stream B was not saved. No Stream A record exists for ${key}. Keep this page open and retry after Stream A is saved.`;
}

export async function checkStreamA(project, row) {
  if (row.stream !== "B") return;
  const table = project === "nsmhp" ? "nsmhp_records" : "records";
  let query = supabase.from(table).select("serial_no").eq("serial_no", row.serial_no).eq("stream", "A");
  if (project === "nsmhp") query = query.eq("route", row.route).eq("wave", row.wave);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) {
    const missing = new Error(streamARequiredMessage(project));
    missing.details = "DES_STREAM_A_REQUIRED";
    throw missing;
  }
}
