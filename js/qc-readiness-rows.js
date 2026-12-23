import { supabase } from "./supabase-client.js";

export async function readReadinessEntries(project) {
  const records = [];
  const batch = 500;
  for (let offset = 0; ; offset += batch) {
    const { data, error } = await supabase.rpc("des_qc_readiness_rows", { selected_project: project })
      .order("row_id").range(offset, offset + batch - 1);
    if (error) throw error;
    records.push(...data);
    if (data.length < batch) return records;
  }
}
