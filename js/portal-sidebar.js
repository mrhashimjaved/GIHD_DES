import { callPortal, getSession } from "./auth.js";
import { renderPortalHeader } from "./portal-header.js";

const ITEMS = [
  ["overview", "Overview", "progress.html", "▦"],
  ["entry", "Data Entry", "select.html?view=entry", "✎"],
  ["schedule", "My Schedule", "my-schedule.html", "▣"],
  ["assignments", "Case File Assignment", "admin.html#assignments", "▣"],
  ["verification", "QC (Verification)", "select.html?view=verification", "✓"],
  ["export", "Export Data", "export.html", "⇩"],
  ["suggestions", "Make a suggestion", "suggestions.html", "✉"],
  ["users", "User Management", "admin.html#users", "♙"],
];

function currentItem() {
  const page = location.pathname.split("/").pop();
  if (page === "suggestions.html") return "suggestions";
  if (page === "admin.html") return ["#assignments", "#assignments-history", "#assignments-schedule"].includes(location.hash) ? "assignments" : "users";
  if (page === "qc.html" || page === "nsmhp-qc.html") return "verification";
  if (page === "export.html") return "export";
  if (page === "progress.html" || page === "my-progress.html") return "overview";
  if (page === "my-schedule.html" || page === "qc-schedule.html") return "schedule";
  if (page === "select.html") return location.search.includes("view=overview") ? "overview" : location.search.includes("view=verification") ? "verification" : "entry";
  return "entry";
}

function canSee(item, session) {
  const admin = ["Admin", "Super User"].includes(session.role);
  if (item === "suggestions") return admin || ["DEO", "QC"].includes(session.role);
  if (["assignments", "export", "users"].includes(item)) return admin;
  if (item === "verification") return admin || session.role === "QC";
  if (item === "schedule") return ["DEO", "QC"].includes(session.role);
  return true;
}

function bindSuggestionBadge(link, icon, label) {
  const badge = document.createElement("span");
  badge.className = "portal-suggestion-badge";
  badge.hidden = true;
  icon.append(badge);
  let refreshId = 0;
  async function refresh() {
    if (document.hidden) return;
    const id = ++refreshId;
    try {
      const count = Number(await callPortal("des_suggestion_unread_count"));
      if (id !== refreshId) return;
      badge.hidden = !(count > 0);
      badge.textContent = count > 99 ? "99+" : String(count);
      link.setAttribute("aria-label", count > 0 ? `${label}, ${count} unread` : label);
    } catch {
      // Keep the last known count if a refresh fails.
    }
  }
  window.addEventListener("des:suggestions-read", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.setInterval(refresh, 30000);
  void refresh();
}

async function init() {
  const session = await getSession().catch(() => null);
  if (!session || session.must_change_password) return;
  const pinned = localStorage.getItem("des_sidebar_pinned") === "true";
  const aside = document.createElement("aside");
  aside.className = "portal-sidebar";
  aside.setAttribute("aria-label", "Portal navigation");
  const header = document.createElement("div");
  header.className = "portal-sidebar-head";
  const brand = document.createElement("span");
  brand.className = "portal-sidebar-brand";
  brand.textContent = "GIHD Data Entry System (GIHD-DES)";
  const logo = document.createElement("img");
  logo.src = "gihd-favicon-transparent.png";
  logo.alt = "";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "portal-sidebar-toggle";
  const pinIcon = document.createElement("span");
  pinIcon.className = "portal-sidebar-icon";
  pinIcon.setAttribute("aria-hidden", "true");
  pinIcon.textContent = "»";
  const pinLabel = document.createElement("span");
  pinLabel.className = "portal-sidebar-label";
  toggle.append(pinIcon, pinLabel);
  function syncPin(value) {
    pinLabel.textContent = value ? "Unpin menu" : "Keep menu open";
    toggle.setAttribute("aria-pressed", String(value));
    toggle.setAttribute("aria-label", pinLabel.textContent);
    toggle.title = pinLabel.textContent;
  }
  syncPin(pinned);
  header.append(logo, brand);
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Main navigation");
  for (const [id, defaultLabel, href, symbol] of ITEMS) {
    if (!canSee(id, session)) continue;
    const link = (id === "entry" && document.getElementById("backToProjects")) || document.createElement("a");
    link.hidden = false;
    link.classList.remove("btn");
    link.href = href;
    const personalProgress = id === "overview" && session.role === "DEO";
    if (personalProgress) link.href = "my-progress.html";
    const qcSchedule = id === "schedule" && session.role === "QC";
    if (qcSchedule) link.href = "qc-schedule.html";
    const label = id === "suggestions" && ["Admin", "Super User"].includes(session.role) ? "Suggestions inbox"
      : personalProgress ? "My Progress" : qcSchedule ? "My QC Schedule" : defaultLabel;
    if (id === "verification" && session.projects.length === 1) {
      const [project] = session.projects;
      if (project === "gihd") link.href = "qc.html#review";
      if (project === "nsmhp") link.href = "nsmhp-qc.html#review";
    }
    link.dataset.nav = id;
    link.title = label;
    link.setAttribute("aria-label", label);
    const icon = document.createElement("span"); icon.className = "portal-sidebar-icon"; icon.setAttribute("aria-hidden", "true"); icon.textContent = symbol;
    const text = document.createElement("span"); text.className = "portal-sidebar-label"; text.textContent = label;
    if (id === "suggestions" && label === "Suggestions inbox") bindSuggestionBadge(link, icon, label);
    link.replaceChildren(icon, text);
    nav.append(link);
  }
  const footer = document.createElement("div");
  footer.className = "portal-sidebar-footer";
  const account = document.createElement("details");
  account.className = "portal-sidebar-account";
  const profile = document.createElement("summary");
  profile.title = "Account options";
  profile.setAttribute("aria-label", `Account options for ${session.name}`);
  const avatar = document.createElement("span");
  avatar.className = "portal-sidebar-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = session.name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const identity = document.createElement("span");
  identity.className = "portal-sidebar-label portal-sidebar-identity";
  const name = document.createElement("strong");
  const role = document.createElement("small");
  name.textContent = session.name;
  role.textContent = session.role;
  identity.append(name, role);
  profile.append(avatar, identity);
  const actions = document.createElement("div");
  actions.className = "portal-sidebar-account-actions";
  const password = document.querySelector('a[href="change-password.html"]') || document.createElement("a");
  password.hidden = false;
  password.classList.remove("btn");
  password.href = "change-password.html";
  password.textContent = "Change password";
  const pageLogout = document.querySelector(".page-heading #logoutBtn, .page-heading .btn-logout");
  const logoutButton = renderPortalHeader(session, pageLogout ? () => pageLogout.click() : undefined);
  const signOut = document.createElement("button");
  signOut.type = "button";
  signOut.textContent = "Sign out";
  signOut.addEventListener("click", () => logoutButton.click());
  actions.append(password, signOut);
  account.append(profile, actions);
  footer.append(account, toggle);
  aside.append(header, nav, footer);
  document.addEventListener("click", (event) => {
    if (!account.contains(event.target)) account.open = false;
  });
  account.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !account.open) return;
    account.open = false;
    profile.focus();
  });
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
    syncPin(next);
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
