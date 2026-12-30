import { supabase } from "./supabase-client.js";

const number = new Intl.NumberFormat("en-US");

export function formatExportCount(count, noun) {
  return `${number.format(count)} ${noun}${count === 1 ? "" : "s"}`;
}

export function showQcExportResult(scope, eligible, outcome) {
  const result = document.getElementById("qcExportResult");
  result.textContent = `${scope} · ${formatExportCount(eligible, "eligible case")} · ${outcome}`;
  result.hidden = false;
}

export async function sendConfirmedSheetRows(project, rows) {
  let confirmed = 0;
  for (const row of rows) {
    try {
      const { data, error } = await supabase.functions.invoke("des-export-sheet-row", {
        body: { project, row },
      });
      if (error || data?.receipt !== "confirmed" || data.rows_confirmed !== 1) {
        return { confirmed, outcome: !error && data?.receipt === "rejected" ? "rejected" : "unconfirmed" };
      }
      confirmed++;
    } catch {
      return { confirmed, outcome: "unconfirmed" };
    }
  }
  return { confirmed, outcome: "delivered" };
}

export function sheetDeliveryText({ confirmed, outcome }, total) {
  if (outcome === "delivered") return `Delivered to Google Sheets · ${formatExportCount(confirmed, "row")} confirmed`;
  const progress = `${number.format(confirmed)} of ${formatExportCount(total, "row")} confirmed`;
  if (outcome === "rejected") return `Sheets rejected a row · ${progress}. Sending stopped at that row.`;
  return `Delivery unconfirmed · ${progress}. Sending stopped at the first unconfirmed row. Check the sheet before retrying.`;
}
