import { FORM_PAGE, QC_PAGE } from "./supabase-config.js";
import { clearSession, getSession } from "./auth.js";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";

const PLACEHOLDER_PAGE = "placeholder.html";

// Category mappings. MM&F is the current implemented data entry form.
// The other modules route to a placeholder until their forms are built.
const CATEGORIES = [
  {
    id: "usual_mmf",
    label: "Usual Implementation MM&F",
    instrument: "MMAPP + RCADS25",
    target: FORM_PAGE,
    available: true,
    description: "Current data entry form for MMAPP and RCADS25.",
  },
  {
    id: "usual_ease",
    label: "Usual Implementation EASE",
    instrument: "PSC35 + RCADS25",
    target: PLACEHOLDER_PAGE,
    available: false,
    description: "Placeholder for the EASE workflow until the PSC35 form is added.",
  },
  {
    id: "attendance",
    label: "Attendance Data",
    instrument: "Attendance Record",
    target: PLACEHOLDER_PAGE,
    available: false,
    description: "Placeholder for attendance records until the module is ready.",
  },
  {
    id: "academic_record",
    label: "Academic Record Data",
    instrument: "Academic Record",
    target: PLACEHOLDER_PAGE,
    available: false,
    description: "Placeholder for academic records until the module is ready.",
  },
];

const TOOL_COUNTS = {
  mmapp: 0,
  rcads25: 0,
  psc35: 0,
  attendance: 0,
  academic: 0,
};

const els = {
  sessionSummary: document.getElementById("sessionSummary"),
  categoryGrid: document.getElementById("categoryGrid"),
  qcGrid: document.getElementById("qcGrid"),
  qcDashboardBtn: document.getElementById("qcDashboardBtn"),
  logoutBtn: document.getElementById("logoutBtn"),
  gihdSummary: document.getElementById("gihdSummary"),
  nsmhpGrid: document.getElementById("nsmhpGrid"),
  nsmhpQcBtn: document.getElementById("nsmhpQcBtn"),
  countsStatus: document.getElementById("countsStatus"),
  countMmapp: document.getElementById("countMmapp"),
  countRcads: document.getElementById("countRcads"),
  countPsc: document.getElementById("countPsc"),
  countAttendance: document.getElementById("countAttendance"),
  countAcademic: document.getElementById("countAcademic"),
};

initSelectionPage();

function initSelectionPage() {
  const session = getSession();
  if (!session) {
    window.location.href = "login.html";
    return;
  }

  renderSession(session);
  renderCategories(session);
  bindActions();
  setProject(sessionStorage.getItem("project") === "nsmhp" ? "nsmhp" : "gihd");
  loadToolCounts();
}

function setProject(project) {
  sessionStorage.setItem("project", project);
  const isGihd = project === "gihd";
  els.gihdSummary.classList.toggle("hidden", !isGihd);
  els.categoryGrid.classList.toggle("hidden", !isGihd);
  els.nsmhpGrid.classList.toggle("hidden", isGihd || getSession()?.role === "QC");
  els.qcDashboardBtn.classList.toggle("hidden", !isGihd);
  els.nsmhpQcBtn.classList.toggle("hidden", isGihd);
  document.querySelectorAll("[data-project]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.project === project));
  });
}

// Shows the logged-in role, name, and stream context.
function renderSession(session) {
  const streamText = session.role === "DEO" ? ` | Stream ${session.stream}` : "";
  els.sessionSummary.textContent = `${session.role}: ${session.name}${streamText}`;
}

// Builds the four category cards and reveals QC dashboard access for QC users.
function renderCategories(session) {
  els.categoryGrid.innerHTML = CATEGORIES.map((category) => `
    <button class="card ${category.available ? "" : "placeholder"}" type="button" data-category="${category.id}">
      <span class="tag">${category.instrument}</span>
      <div class="card-title">${category.label}</div>
      <div class="card-desc">${category.description}</div>
    </button>
  `).join("");

  document.querySelectorAll("[data-category]").forEach((button) => {
    button.addEventListener("click", () => selectCategory(button.dataset.category));
  });

  els.qcGrid.classList.toggle("hidden", session.role !== "QC");
}

function bindActions() {
  document.querySelectorAll("[data-project]").forEach((button) => {
    button.addEventListener("click", () => setProject(button.dataset.project));
  });
  document.querySelectorAll("[data-route]").forEach((button) => {
    button.addEventListener("click", () => {
      sessionStorage.setItem("project", "nsmhp");
      sessionStorage.setItem("nsmhp_route", button.dataset.route);
      window.location.href = "nsmhp-form.html";
    });
  });
  els.nsmhpQcBtn.addEventListener("click", () => { window.location.href = "nsmhp-qc.html"; });
  els.logoutBtn.addEventListener("click", () => {
    clearSession();
    window.location.href = "login.html";
  });

  els.qcDashboardBtn.addEventListener("click", () => {
    window.location.href = QC_PAGE;
  });
}

// Stores the category in sessionStorage before routing to its form or placeholder.
function selectCategory(categoryId) {
  const category = CATEGORIES.find((item) => item.id === categoryId);
  if (!category) return;

  sessionStorage.setItem("category", category.id);
  sessionStorage.setItem("project", "gihd");
  sessionStorage.setItem("category_label", category.label);
  sessionStorage.setItem("category_form", category.target);

  window.location.href = category.target;
}

// Fetches all record categories through Supabase client queries and updates the count panel.
async function loadToolCounts() {
  if (!isSupabaseConfigured) {
    els.countsStatus.textContent = "Supabase not configured";
    renderToolCounts(TOOL_COUNTS);
    return;
  }

  try {
    const { data, error } = await supabase
      .from("records")
      .select("record_data");

    if (error) throw error;

    renderToolCounts(calculateToolCounts(data || []));
    els.countsStatus.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch (error) {
    els.countsStatus.textContent = `Count error: ${error.message}`;
    renderToolCounts(TOOL_COUNTS);
  }
}

// Counts tools by selected category; older records without category are MM&F records.
function calculateToolCounts(records) {
  const counts = { ...TOOL_COUNTS };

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

function renderToolCounts(counts) {
  els.countMmapp.textContent = counts.mmapp;
  els.countRcads.textContent = counts.rcads25;
  els.countPsc.textContent = counts.psc35;
  els.countAttendance.textContent = counts.attendance;
  els.countAcademic.textContent = counts.academic;
}
