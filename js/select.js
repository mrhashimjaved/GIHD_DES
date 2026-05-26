import { FORM_PAGE, QC_PAGE } from "./supabase-config.js";
import { clearSession, getSession } from "./auth.js";

// Category mappings. All categories currently route to the existing form.html
// so the selected category can be attached to submissions immediately. When
// EASE, attendance, or academic forms are built, change the target for that
// category to the new form file.
const CATEGORIES = [
  {
    id: "usual_mmf",
    label: "Usual Implementation MM&F",
    instrument: "MMAPP + RCADS25",
    target: FORM_PAGE,
    description: "Current data entry form for MMAPP and RCADS25.",
  },
  {
    id: "usual_ease",
    label: "Usual Implementation EASE",
    instrument: "PSC35 + RCADS25",
    target: FORM_PAGE,
    description: "EASE workflow category; attach this label until the specialized form is added.",
  },
  {
    id: "attendance",
    label: "Attendance Data",
    instrument: "Attendance",
    target: FORM_PAGE,
    description: "Attendance workflow category; attach this label until the specialized form is added.",
  },
  {
    id: "academic_record",
    label: "Academic Record Data",
    instrument: "Academic Records",
    target: FORM_PAGE,
    description: "Academic records workflow category; attach this label until the specialized form is added.",
  },
];

const els = {
  sessionSummary: document.getElementById("sessionSummary"),
  categoryGrid: document.getElementById("categoryGrid"),
  qcGrid: document.getElementById("qcGrid"),
  qcDashboardBtn: document.getElementById("qcDashboardBtn"),
  logoutBtn: document.getElementById("logoutBtn"),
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
}

// Shows the logged-in role, name, and stream context.
function renderSession(session) {
  const streamText = session.role === "DEO" ? ` | Stream ${session.stream}` : "";
  els.sessionSummary.textContent = `${session.role}: ${session.name}${streamText}`;
}

// Builds the four category cards and reveals QC dashboard access for QC users.
function renderCategories(session) {
  els.categoryGrid.innerHTML = CATEGORIES.map((category) => `
    <button class="card" type="button" data-category="${category.id}">
      <span class="tag">${category.instrument}</span>
      <div class="card-title">${category.label}</div>
      <div class="card-desc">${category.description}</div>
    </button>
  `).join("");

  document.querySelectorAll("[data-category]").forEach((button) => {
    button.addEventListener("click", () => selectCategory(button.dataset.category, session));
  });

  els.qcGrid.classList.toggle("hidden", session.role !== "QC");
}

function bindActions() {
  els.logoutBtn.addEventListener("click", () => {
    clearSession();
    window.location.href = "login.html";
  });

  els.qcDashboardBtn.addEventListener("click", () => {
    window.location.href = QC_PAGE;
  });
}

// Stores the category in sessionStorage before routing to its mapped form.
function selectCategory(categoryId, session) {
  const category = CATEGORIES.find((item) => item.id === categoryId);
  if (!category) return;

  sessionStorage.setItem("category", category.id);
  sessionStorage.setItem("category_label", category.label);
  sessionStorage.setItem("category_form", category.target);

  if (session.role === "QC") {
    window.location.href = QC_PAGE;
    return;
  }

  window.location.href = category.target;
}
