import { GOOGLE_SHEETS_URL } from "./supabase-config.js";
import { checkStreamA, streamARequiredMessage } from "./stream-pair.js?v=private-pair-check";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";

function streamToLetter(stream) {
  const value = String(stream || "").toUpperCase();
  if (value === "1" || value === "A") return "A";
  if (value === "2" || value === "B") return "B";
  return value;
}

function getNumericFields(formSections) {
  const fields = [];
  formSections.forEach((section) => {
    section.fields.forEach((field) => {
      if (field.readonly) return;
      if (field.type === "number" || field.type === "select") fields.push(field.id);
    });
  });
  return fields;
}

function buildVarColumns(payload, numericFields) {
  return numericFields.slice(0, 104).reduce((columns, fieldName, index) => {
    const value = payload[fieldName];
    const numericValue = value === "" || value === undefined ? null : Number(value);
    columns[`var${index + 1}`] = Number.isFinite(numericValue) ? numericValue : null;
    return columns;
  }, {});
}

export function buildRecordRow(payload, formSections) {
  const numericFields = getNumericFields(formSections);
  const numericData = {};

  numericFields.forEach((fieldName) => {
    const value = payload[fieldName];
    if (value !== "" && value !== undefined && !Number.isNaN(Number(value))) {
      numericData[fieldName] = Number(value);
    }
  });

  return {
    serial_no: String(payload.Serial_No || "").trim(),
    stream: streamToLetter(payload.stream),
    deo_id: payload.deo_id || null,
    deo_name: payload.deo || "",
    timestamp: payload.timestamp || new Date().toISOString(),
    record_data: payload,
    numeric_data: numericData,
    ...buildVarColumns(payload, numericFields),
  };
}

// Saves the raw DES record to Supabase first, using serial_no + stream as the unique key.
export async function saveRecordToSupabase(payload, formSections) {
  if (!isSupabaseConfigured) {
    return { skipped: true, reason: "Supabase is not configured." };
  }

  const row = buildRecordRow(payload, formSections);
  if (!row.serial_no || !row.stream) {
    throw new Error("Serial_No and stream are required before saving.");
  }
  const { data: testSaved, error: testError } = await supabase.rpc("des_save_test_submission", {
    selected_project: "gihd",
    submission: row,
  });
  if (testError) throw testError;
  if (testSaved) return { testSaved: true };

  await checkStreamA("gihd", row);
  const { data, error } = await supabase
    .from("records")
    .insert(row)
    .select("*")
    .single();

  if (error) throw error;
  return data;
}

// Keeps the original reporting/export path available for compatibility.
export async function postToGoogleSheets(payload) {
  await fetch(GOOGLE_SHEETS_URL, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function submitDesRecord(payload, formSections, options = {}) {
  const supabaseResult = await saveRecordToSupabase(payload, formSections);

  if (options.alsoPostToSheets && !supabaseResult.testSaved) {
    await postToGoogleSheets(payload);
  }

  return supabaseResult;
}

window.desStorage = {
  streamARequiredMessage,
  submitDesRecord,
  postToGoogleSheets,
  saveRecordToSupabase,
};
