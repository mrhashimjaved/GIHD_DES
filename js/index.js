import { isSupabaseConfigured, supabase } from "./supabase-client.js";

const els = {
  date: document.getElementById("dashboardDate"),
  streamA: document.getElementById("streamACount"),
  streamB: document.getElementById("streamBCount"),
  noDiff: document.getElementById("noDiffCount"),
  diff: document.getElementById("diffCount"),
  status: document.getElementById("dashboardStatus"),
  toolsDate: document.getElementById("toolsOverviewDate"),
  toolMmapp: document.getElementById("toolMmappCount"),
  toolRcads: document.getElementById("toolRcadsCount"),
  toolPsc: document.getElementById("toolPscCount"),
  toolAttendance: document.getElementById("toolAttendanceCount"),
  toolAcademic: document.getElementById("toolAcademicCount"),
};

initDashboard();

async function initDashboard() {
  renderDate();

  if (!isSupabaseConfigured) {
    setStatus("Supabase is not configured.");
    return;
  }

  try {
    setStatus("Loading live counts...");
    const records = await fetchDashboardRecords();
    const stats = calculateDashboardStats(records);
    const toolCounts = calculateToolCounts(records);
    renderStats(stats);
    renderToolCounts(toolCounts);
    setStatus("Live from Supabase");
  } catch (error) {
    console.error(error);
    setStatus("Unable to load dashboard counts.");
  }
}

// Shows today's date at the top of the dashboard card.
function renderDate() {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(new Date());

  els.date.textContent = `Date: ${formatted}`;
  els.toolsDate.textContent = `as of ${formatted}`;
}

// Fetches only the fields needed to count streams, compare numeric values, and count tools.
async function fetchDashboardRecords() {
  const { data, error } = await supabase
    .from("records")
    .select("serial_no,stream,numeric_data,record_data");

  if (error) throw error;
  return data || [];
}

// Calculates Stream A/B counts plus matched-pair equality/difference counts.
function calculateDashboardStats(records) {
  const stats = {
    streamA: 0,
    streamB: 0,
    noDifferences: 0,
    differences: 0,
  };

  const bySerial = new Map();

  records.forEach((record) => {
    if (record.stream === "A") stats.streamA += 1;
    if (record.stream === "B") stats.streamB += 1;

    const serialNo = String(record.serial_no || "").trim();
    if (!serialNo) return;

    if (!bySerial.has(serialNo)) bySerial.set(serialNo, {});
    bySerial.get(serialNo)[record.stream] = record;
  });

  bySerial.forEach((pair) => {
    if (!pair.A || !pair.B) return;

    if (numericDataMatches(pair.A.numeric_data || {}, pair.B.numeric_data || {})) {
      stats.noDifferences += 1;
    } else {
      stats.differences += 1;
    }
  });

  return stats;
}

// Counts tool usage by category stored in record_data; legacy uncategorized rows are MM&F.
function calculateToolCounts(records) {
  const counts = {
    mmapp: 0,
    rcads25: 0,
    psc35: 0,
    attendance: 0,
    academic: 0,
  };

  records.forEach((record) => {
    const category = record.record_data?.category || "usual_mmf";

    if (category === "usual_mmf") {
      counts.mmapp += 1;
      counts.rcads25 += 1;
    } else if (category === "usual_ease") {
      counts.psc35 += 1;
      counts.rcads25 += 1;
    } else if (category === "attendance") {
      counts.attendance += 1;
    } else if (category === "academic_record") {
      counts.academic += 1;
    }
  });

  return counts;
}

// Compares all numeric/select values present in either stream's numeric_data object.
function numericDataMatches(numericA, numericB) {
  const fields = new Set([...Object.keys(numericA), ...Object.keys(numericB)]);

  for (const field of fields) {
    if (String(numericA[field]) !== String(numericB[field])) return false;
  }

  return true;
}

function renderStats(stats) {
  els.streamA.textContent = stats.streamA;
  els.streamB.textContent = stats.streamB;
  els.noDiff.textContent = stats.noDifferences;
  els.diff.textContent = stats.differences;
}

function renderToolCounts(counts) {
  els.toolMmapp.textContent = counts.mmapp;
  els.toolRcads.textContent = counts.rcads25;
  els.toolPsc.innerHTML = formatPendingToolCount(counts.psc35);
  els.toolAttendance.innerHTML = formatPendingToolCount(counts.attendance);
  els.toolAcademic.innerHTML = formatPendingToolCount(counts.academic);
}

function formatPendingToolCount(count) {
  if (count > 0) return String(count);
  return '0 <span class="tools-overview-note">(To be implemented)</span>';
}

function setStatus(message) {
  els.status.textContent = message;
}
