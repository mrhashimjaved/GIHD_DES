import { supabase } from "./supabase-client.js";

export function streamARequiredMessage(project) {
  const key = project === "nsmhp" ? "this serial, route and assessment wave" : "this serial";
  return `Stream B was not saved. No Stream A record exists for ${key}. Keep this page open and retry after Stream A is saved.`;
}

export async function checkStreamA(project, row) {
  if (row.stream !== "B") return;
  const { data, error } = await supabase.rpc("des_stream_a_exists", {
    selected_project: project,
    case_serial: row.serial_no,
    selected_route: row.route ?? null,
    selected_wave: row.wave ?? null,
  });
  if (error) throw error;
  if (!data) {
    const missing = new Error(streamARequiredMessage(project));
    missing.details = "DES_STREAM_A_REQUIRED";
    throw missing;
  }
}
