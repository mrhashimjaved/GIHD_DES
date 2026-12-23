import { callPortal, PROJECTS, requireSession } from "./auth.js?v=usual-imp";
import { initAssignments } from "./admin-assignments.js?v=qc-assignment-shortcut";

const message = document.getElementById("message");
const body = document.getElementById("users");
let exportPermissionsAvailable = false;

const session = await requireSession({ roles: ["Admin", "Super User"] });
if (session) {
  initAssignments(session);
  loadPhase();
  try {
    const users = await callPortal("des_admin_users");
    exportPermissionsAvailable = users.some((user) => Object.hasOwn(user, "can_export"));
    const visibleUsers = users.filter((user) => user.role !== "Super User" || session.role === "Super User");
    body.replaceChildren(...visibleUsers.map(renderUser));
    document.getElementById("userTable").hidden = false;
    document.getElementById("addUser").hidden = false;
    document.getElementById("addUserForm").addEventListener("submit", addUser);
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message;
  }
}

async function loadPhase(activationError = "") {
  const panel = document.getElementById("phasePanel");
  const status = document.getElementById("phaseStatus");
  const hint = document.getElementById("phaseHint");
  const button = document.getElementById("goLive");
  panel.hidden = false;
  try {
    const state = await callPortal("des_admin_phase_status");
    const cleanupAvailable = state.clears_test_data === true;
    const number = new Intl.NumberFormat("en-US");
    status.textContent = state.phase === "live" ? "Live" : "Testing";
    button.hidden = state.phase === "live";
    button.disabled = state.phase !== "testing" || !cleanupAvailable;
    hint.textContent = state.phase === "live"
      ? "The one-time transition is complete."
      : cleanupAvailable
        ? `Switching to Live permanently clears ${number.format(state.remaining)} test submissions or QC artifacts and ${number.format(state.assignments)} case-file assignments. Accounts and settings are retained.`
        : "Switching to Live will permanently delete all GIHD and NSMHP test submissions, QC corrections, DEO error records, and case-file assignments. Accounts and settings are retained. The switch is disabled until the Supabase migration is applied.";
    if (activationError && state.phase !== "live") hint.textContent = `${activationError} ${hint.textContent}`;
    if (!button.dataset.bound) {
      button.dataset.bound = "true";
      button.addEventListener("click", async () => {
        if (!confirm("Switch the portal to Live and permanently delete all GIHD and NSMHP test submissions, QC corrections, DEO error records, and case-file assignments? This action cannot be undone.")) return;
        button.disabled = true;
        status.textContent = "Switching…";
        try {
          await callPortal("des_admin_go_live", { confirm_cleanup: true });
          await loadPhase();
        } catch (error) {
          await loadPhase(error.message || "Could not switch to Live.");
        }
      });
    }
  } catch (error) {
    status.textContent = error.code === "PGRST202"
      ? "Portal phase setup is pending. Run the Supabase live-phase migration."
      : error.message;
    hint.textContent = "";
    button.hidden = false;
    button.disabled = true;
  }
}

async function addUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  const feedback = document.getElementById("addUserMessage");
  if (button.disabled) return;
  const fields = new FormData(form);
  const name = fields.get("newName").trim();
  if (!name) {
    feedback.textContent = "Enter a name.";
    return;
  }
  button.disabled = true;
  feedback.textContent = "Creating account…";
  try {
    const [user] = await callPortal("des_admin_add", {
      new_name: name,
      new_role: fields.get("newRole"),
      new_projects: fields.getAll("project"),
    });
    const before = [...body.rows].find((row) => row.cells[0].textContent.localeCompare(user.name) > 0);
    body.insertBefore(renderUser(user), before || null);
    form.reset();
    feedback.textContent = `Created the account for ${user.name}.`;
  } catch (error) {
    feedback.textContent = error.code === "PGRST202"
      ? "Account creation needs the Supabase admin-user migration. Existing account controls are available."
      : error.message;
  } finally {
    button.disabled = false;
  }
}

function renderUser(user) {
  const row = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  name.textContent = user.name;
  row.append(name);
  const roleCell = row.insertCell();
  const projectsCell = row.insertCell();
  const status = row.insertCell();
  const actions = row.insertCell();
  actions.className = "admin-actions";
  const badge = document.createElement("span");
  badge.className = user.active ? "resolved" : "pending";
  badge.textContent = user.active ? "Active" : "Removed";
  status.append(badge);

  if (user.role === "Super User" || (user.role === "Admin" && session.role !== "Super User")) {
    roleCell.textContent = user.role;
    projectsCell.textContent = user.projects.map((project) => PROJECTS[project]).join(", ");
    return row;
  }

  const role = document.createElement("select");
  role.setAttribute("aria-label", `Role for ${user.name}`);
  role.append(new Option("DEO", "DEO"), new Option("QC", "QC"));
  if (session.role === "Super User") role.append(new Option("Admin", "Admin"));
  role.value = user.role;
  roleCell.append(role);
  const projects = Object.entries(PROJECTS).map(([key, name]) => {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = key;
    checkbox.checked = user.projects.includes(key);
    checkbox.setAttribute("aria-label", `${name} access for ${user.name}`);
    label.append(checkbox, name);
    label.className = "project-choice";
    projectsCell.append(label);
    return checkbox;
  });

  const save = document.createElement("button");
  const toggle = document.createElement("button");
  const resetPassword = document.createElement("button");
  save.textContent = "Save";
  toggle.textContent = user.active ? "Remove" : "Restore";
  resetPassword.textContent = "Reset password";
  resetPassword.hidden = user.role === "Admin";
  for (const button of [save, toggle, resetPassword]) {
    button.type = "button";
    button.className = "btn";
    button.setAttribute("aria-label", `${button.textContent} ${user.name}`);
    actions.append(button);
  }

  const exportPermission = document.createElement("button");
  exportPermission.type = "button";
  exportPermission.className = "btn";
  exportPermission.hidden = !exportPermissionsAvailable || !user.active || user.role !== "QC";
  setExportLabel();
  actions.append(exportPermission);

  function setExportLabel() {
    exportPermission.textContent = user.can_export ? "Revoke export" : "Allow export";
    exportPermission.setAttribute("aria-label", `${exportPermission.textContent} for ${user.name}`);
  }

  exportPermission.addEventListener("click", async () => {
    const controls = [save, toggle, resetPassword, exportPermission, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    const permitted = !user.can_export;
    try {
      await callPortal("des_admin_set_qc_export", { user_id: user.id, permitted });
      user.can_export = permitted;
      setExportLabel();
      message.textContent = permitted ? `Export allowed for ${user.name}.` : `Export revoked for ${user.name}.`;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  });

  resetPassword.addEventListener("click", async () => {
    if (!confirm(`Reset ${user.name}'s password to gihd? They will have to set a new password at their next login, and current sessions will end.`)) return;
    const controls = [save, toggle, resetPassword, exportPermission, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    message.textContent = "Resetting password…";
    try {
      await callPortal("des_admin_reset_password", { user_id: user.id });
      message.textContent = `${user.name}'s password was reset to gihd. They must set a new password at next login.`;
    } catch (error) {
      message.textContent = error.code === "PGRST202"
        ? "Password reset needs the Supabase admin-reset migration."
        : error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  });

  save.addEventListener("click", () => update(user.active));
  toggle.addEventListener("click", () => {
    if (user.active && !confirm(`Remove portal access for ${user.name}?`)) return;
    update(!user.active);
  });

  async function update(active) {
    const controls = [save, toggle, resetPassword, exportPermission, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    const assigned = projects.filter((input) => input.checked).map((input) => input.value);
    message.textContent = "Saving…";
    try {
      await callPortal(session.role === "Super User" ? "des_super_user_update" : "des_admin_update", {
        user_id: user.id, new_role: role.value, new_projects: assigned, enabled: active,
      });
      const canExport = active && user.role === "QC" && role.value === "QC" && user.can_export;
      row.replaceWith(renderUser({ ...user, can_export: canExport, role: role.value, projects: assigned, active }));
      message.textContent = `Saved access for ${user.name}.`;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  }
  return row;
}
