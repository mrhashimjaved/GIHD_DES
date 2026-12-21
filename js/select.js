import { FORM_PAGE, QC_PAGE } from "./supabase-config.js";
import { logout, requireSession } from "./auth.js";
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

const session = await requireSession();
if (session) initSelectionPage();

function initSelectionPage() {
  renderSession(session);
  if (session.role === "DEO") renderCategories();
  document.getElementById("progressLink").classList.toggle("hidden", session.role === "DEO");
  document.getElementById("adminLink").classList.toggle("hidden", session.role !== "Admin");
  document.getElementById("streamField").classList.toggle("hidden", session.role !== "DEO" || !session.projects.length);
  document.getElementById("streamSelect").value = session.stream || "";
  bindActions();
  const savedProject = sessionStorage.getItem("project");
  const project = session.projects.includes(savedProject) ? savedProject : session.projects[0];
  if (project) setProject(project);
  else showAccessMessage("No projects are assigned to your account.");
  if (session.projects.includes("gihd")) loadToolCounts();
}

function setProject(project) {
  if (!session.projects.includes(project)) return;
  sessionStorage.setItem("project", project);
  const isGihd = project === "gihd";
  const isDeo = session.role === "DEO";
  els.gihdSummary.classList.toggle("hidden", !isGihd);
  els.categoryGrid.classList.toggle("hidden", !isGihd || !isDeo);
  els.nsmhpGrid.classList.toggle("hidden", isGihd || !isDeo);
  els.qcGrid.classList.toggle("hidden", isDeo);
  els.qcDashboardBtn.classList.toggle("hidden", !isGihd);
  els.nsmhpQcBtn.classList.toggle("hidden", isGihd);
  document.querySelectorAll("[data-project]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.project === project));
  });
}

function showAccessMessage(message) {
  document.getElementById("accessMessage").textContent = message;
}

function hasStream() {
  if (["A", "B"].includes(sessionStorage.getItem("stream"))) return true;
  showAccessMessage("Select Stream A or Stream B to continue.");
  document.getElementById("streamSelect").focus();
  return false;
}

// Shows the logged-in role, name, and stream context.
function renderSession(session) {
  const streamText = session.role === "DEO" && session.stream ? ` | Stream ${session.stream}` : "";
  els.sessionSummary.textContent = `${session.role}: ${session.name}${streamText}`;
}

// Builds the four category cards and reveals QC dashboard access for QC users.
function renderCategories() {
  els.categoryGrid.innerHTML = CATEGORIES.map((category) => `
    <button class="workspace-card" type="button" data-category="${category.id}">
      <span class="card-context">${category.instrument}</span>
      <div class="card-title">${category.label}</div>
      <div class="card-desc">${category.description}</div>
      ${category.available ? "" : '<span class="pending">Form pending</span>'}
    </button>
  `).join("");

  document.querySelectorAll("[data-category]").forEach((button) => {
    button.addEventListener("click", () => selectCategory(button.dataset.category));
  });

}

function bindActions() {
  document.querySelectorAll("[data-project]").forEach((button) => {
    button.hidden = !session.projects.includes(button.dataset.project);
    button.addEventListener("click", () => setProject(button.dataset.project));
  });
  document.querySelectorAll("[data-route]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!session.projects.includes("nsmhp") || !hasStream()) return;
      sessionStorage.setItem("project", "nsmhp");
      sessionStorage.setItem("nsmhp_route", button.dataset.route);
      window.location.href = "nsmhp-form.html";
    });
  });
  els.nsmhpQcBtn.addEventListener("click", () => { window.location.href = "nsmhp-qc.html"; });
  els.logoutBtn.addEventListener("click", logout);
  document.getElementById("streamSelect").addEventListener("change", (event) => {
    const stream = event.target.value;
    if (stream) sessionStorage.setItem("stream", stream);
    else sessionStorage.removeItem("stream");
    renderSession({ ...session, stream });
    showAccessMessage("");
  });

  els.qcDashboardBtn.addEventListener("click", () => {
    window.location.href = QC_PAGE;
  });
}

// Stores the category in sessionStorage before routing to its form or placeholder.
function selectCategory(categoryId) {
  const category = CATEGORIES.find((item) => item.id === categoryId);
  if (!category || !session.projects.includes("gihd") || !hasStream()) return;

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
    els.countsStatus.textContent = `Updated ${new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" })} Pakistan time`;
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
