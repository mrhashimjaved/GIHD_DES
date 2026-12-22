import { getSession } from "./auth.js";

const ITEMS = [
  ["overview", "Overview", "progress.html", "▦"],
  ["entry", "Data Entry", "select.html?view=entry", "✎"],
  ["assignments", "Case File Assignment", "admin.html#assignments", "▣"],
  ["verification", "Verification", "select.html?view=verification", "✓"],
  ["export", "Export Data", "export.html", "⇩"],
  ["users", "User Management", "admin.html#users", "♙"],
];

function currentItem() {
  const page = location.pathname.split("/").pop();
  if (page === "admin.html") return location.hash === "#assignments" ? "assignments" : "users";
  if (page === "qc.html" || page === "nsmhp-qc.html") return "verification";
  if (page === "export.html") return "export";
  if (page === "progress.html") return "overview";
  if (page === "select.html") return location.search.includes("view=overview") ? "overview" : location.search.includes("view=verification") ? "verification" : "entry";
  return "entry";
}

function canSee(item, session) {
  const admin = ["Admin", "Super User"].includes(session.role);
  if (["assignments", "export", "users"].includes(item)) return admin;
  if (item === "verification") return ["QC", "Super User"].includes(session.role);
  return true;
}

async function init() {
  const session = await getSession().catch(() => null);
  if (!session) return;
  const pinned = localStorage.getItem("des_sidebar_pinned") === "true";
  const aside = document.createElement("aside");
  aside.className = "portal-sidebar";
  aside.setAttribute("aria-label", "Portal navigation");
  const header = document.createElement("div");
  header.className = "portal-sidebar-head";
  const brand = document.createElement("span");
  brand.className = "portal-sidebar-brand";
  brand.textContent = "GIHD Portal";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "portal-sidebar-toggle";
  toggle.textContent = "☷";
  toggle.setAttribute("aria-label", "Pin navigation sidebar");
  toggle.setAttribute("aria-pressed", String(pinned));
  toggle.title = "Pin navigation sidebar";
  header.append(toggle, brand);
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Main navigation");
  for (const [id, label, href, symbol] of ITEMS) {
    if (!canSee(id, session)) continue;
    const link = document.createElement("a");
    link.href = id === "overview" && session.role === "DEO" ? "select.html?view=overview" : id === "verification" && sessionStorage.getItem("project") === "gihd" ? "qc.html#review" : id === "verification" && sessionStorage.getItem("project") === "nsmhp" ? "nsmhp-qc.html#review" : href;
    link.dataset.nav = id;
    link.title = label;
    link.setAttribute("aria-label", label);
    const icon = document.createElement("span"); icon.className = "portal-sidebar-icon"; icon.setAttribute("aria-hidden", "true"); icon.textContent = symbol;
    const text = document.createElement("span"); text.className = "portal-sidebar-label"; text.textContent = label;
    link.append(icon, text);
    nav.append(link);
  }
  aside.append(header, nav);
  const account = document.querySelector(".topbar .user");
  if (account) { account.classList.add("portal-sidebar-account"); aside.append(account); }
  document.body.prepend(aside);
  document.body.classList.add("has-sidebar");
  document.body.classList.toggle("sidebar-pinned", pinned);
  function sync() {
    aside.querySelectorAll("[data-nav]").forEach((link) => {
      if (link.dataset.nav === currentItem()) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }
  sync();
  window.addEventListener("hashchange", sync);
  toggle.addEventListener("click", () => {
    const next = !document.body.classList.contains("sidebar-pinned");
    document.body.classList.toggle("sidebar-pinned", next);
    aside.classList.toggle("portal-sidebar-open", next);
    toggle.setAttribute("aria-pressed", String(next));
    toggle.setAttribute("aria-label", next ? "Unpin navigation sidebar" : "Pin navigation sidebar");
    toggle.title = next ? "Unpin navigation sidebar" : "Pin navigation sidebar";
    localStorage.setItem("des_sidebar_pinned", String(next));
  });
  aside.addEventListener("mouseenter", () => aside.classList.add("portal-sidebar-open"));
  aside.addEventListener("mouseleave", () => { if (!document.body.classList.contains("sidebar-pinned")) aside.classList.remove("portal-sidebar-open"); });
  aside.addEventListener("focusin", () => aside.classList.add("portal-sidebar-open"));
  aside.addEventListener("focusout", () => {
    requestAnimationFrame(() => { if (!aside.contains(document.activeElement) && !document.body.classList.contains("sidebar-pinned")) aside.classList.remove("portal-sidebar-open"); });
  });
  if (pinned) aside.classList.add("portal-sidebar-open");
}

init();
