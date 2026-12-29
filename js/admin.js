import { callPortal, PROJECTS, requireSession } from "./auth.js?v=usual-imp";
import { initPasswordResetInbox } from "./password-reset-inbox.js";
import { initAssignments } from "./admin-assignments.js?v=assignment-date-range";

const message = document.getElementById("message");
const body = document.getElementById("users");
let exportPermissionsAvailable = false;

const number = new Intl.NumberFormat("en-US");
const nameOrder = new Intl.Collator(undefined, { sensitivity: "base" });
const roleNames = { DEO: "Data Entry Operator (DEO)", QC: "Quality Control (QC)", Admin: "Admin", "Super User": "Super User" };
const accounts = new Map();
const filters = [...document.querySelectorAll("#userFilters input, #userFilters select")];
const accountViews = [...document.querySelectorAll("[data-account-view]")];
let accountView = "active";
let shownInviteFor = null;

function updateDirectory() {
  const [search, role, project] = filters;
  const query = search.value.trim().toLocaleLowerCase();
  let shown = 0;
  let inView = 0;
  const activeView = accountView === "active";
  for (const row of body.rows) {
    const user = accounts.get(row.dataset.userId);
    const eligible = user && user.active === activeView;
    if (eligible) inView++;
    row.hidden = !(eligible && (!query || [user.name, user.username].some((value) => value?.toLocaleLowerCase().includes(query))) &&
      (!role.value || user.role === role.value) && (!project.value || user.projects.includes(project.value)));
    if (!row.hidden) shown++;
  }
  const active = [...accounts.values()].filter((user) => user.active).length;
  for (const [id, count] of [["userTotal", accounts.size], ["userActive", active], ["userRemoved", accounts.size - active]]) {
    document.getElementById(id).textContent = number.format(count);
  }
  const viewLabel = activeView ? "active" : "archived";
  document.getElementById("userListSummary").textContent = shown
    ? `Showing ${number.format(shown)} of ${number.format(inView)} ${viewLabel} accounts`
    : inView ? "No accounts match these filters." : `No ${viewLabel} accounts.`;
  document.getElementById("clearUserFilters").disabled = !filters.some((control) => control.value);
}

function initDirectory() {
  for (const button of accountViews) {
    button.addEventListener("click", () => {
      accountView = button.dataset.accountView;
      for (const tab of accountViews) {
        const active = tab.dataset.accountView === accountView;
        tab.classList.toggle("primary", active);
        tab.setAttribute("aria-pressed", String(active));
      }
      updateDirectory();
    });
  }
  const [, role, project] = filters;
  role.append(...Object.entries(roleNames).filter(([key]) => key !== "Super User" || session.role === key)
    .map(([key, name]) => new Option(name, key)));
  project.append(...Object.entries(PROJECTS).map(([key, label]) => new Option(label, key)));
  filters.forEach((control) => control.addEventListener(control.type === "search" ? "input" : "change", updateDirectory));
  document.getElementById("clearUserFilters").addEventListener("click", () => {
    filters.forEach((control) => { control.value = ""; });
    updateDirectory();
    filters[0].focus();
  });
  updateDirectory();
}

function initAddUser() {
  const panel = document.getElementById("addUser");
  const form = document.getElementById("addUserForm");
  const access = document.getElementById("newUserAccess");
  const preview = document.getElementById("newUsernamePreview");
  const submit = form.querySelector("button[type=submit]");
  let checkedName = "";
  let request = 0;
  let timer;
  function describeAccess() {
    const data = new FormData(form);
    const role = roleNames[data.get("newRole")];
    const projects = data.getAll("project").map((key) => PROJECTS[key]);
    access.textContent = `${role || "Choose a role"} · ${projects.length ? projects.join(", ") : "No project access selected"}`;
    submit.disabled = form.dataset.busy === "true" || !role || !checkedName ||
      checkedName !== form.elements.newName.value.trim();
  }
  function requestPreview() {
    clearTimeout(timer);
    const revision = ++request;
    const name = form.elements.newName.value.trim();
    checkedName = "";
    preview.textContent = name ? "Checking username…" : "";
    describeAccess();
    if (!name) return;
    timer = setTimeout(async () => {
      try {
        const username = await callPortal("des_admin_preview_username", { new_name: name });
        if (revision !== request) return;
        checkedName = name;
        preview.textContent = `Available username: ${username}`;
      } catch {
        if (revision !== request) return;
        preview.textContent = "Could not preview a username. Edit the name to retry.";
      }
      describeAccess();
    }, 250);
  }
  panel.addEventListener("toggle", () => {
    if (panel.open) form.elements.newName.focus({ preventScroll: true });
  });
  form.elements.newName.addEventListener("input", requestPreview);
  form.addEventListener("change", describeAccess);
  form.addEventListener("reset", () => queueMicrotask(requestPreview));
  form.addEventListener("submit", async (event) => {
    await addUser(event);
    describeAccess();
  });
  document.getElementById("copyInvite").addEventListener("click", copyInvite);
  document.getElementById("hideInvite").addEventListener("click", hideInvite);
  window.addEventListener("hashchange", hideInvite);
  describeAccess();
}

function hideInvite() {
  shownInviteFor = null;
  document.getElementById("inviteLink").value = "";
  document.getElementById("inviteIdentity").textContent = "";
  document.getElementById("inviteStatus").textContent = "";
  document.getElementById("inviteResult").hidden = true;
}

async function copyInvite() {
  const field = document.getElementById("inviteLink");
  const status = document.getElementById("inviteStatus");
  const link = field.value;
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    if (field.value === link) status.textContent = "Setup link copied. Share it privately with the intended recipient.";
  } catch {
    if (field.value !== link) return;
    field.focus();
    field.select();
    status.textContent = "Automatic copying was unavailable. Copy the highlighted link.";
  }
}

async function showInvite(user) {
  const url = new URL("account-setup.html", location.href);
  url.hash = user.token;
  shownInviteFor = user.id;
  document.getElementById("inviteIdentity").textContent = `${user.name} · ${user.username} · Expires ${new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi",
  }).format(new Date(user.expires_at))} (Pakistan time)`;
  document.getElementById("inviteLink").value = url.href;
  document.getElementById("inviteResult").hidden = false;
  document.getElementById("inviteResult").scrollIntoView({ block: "nearest" });
  await copyInvite();
}
const session = await requireSession({ roles: ["Admin", "Super User"] });
if (session) {
  initAssignments(session);
  initPasswordResetInbox();
  loadPhase();
  try {
    const [users, usernames] = await Promise.all([
      callPortal("des_admin_users"), callPortal("des_admin_account_usernames"),
    ]);
    const identities = new Map(usernames.map((user) => [user.id, user]));
    for (const user of users) Object.assign(user, identities.get(user.id));
    exportPermissionsAvailable = users.some((user) => Object.hasOwn(user, "can_export"));
    const visibleUsers = users.filter((user) => user.role !== "Super User" || session.role === "Super User");
    visibleUsers.sort((a, b) => nameOrder.compare(a.name, b.name));
    visibleUsers.forEach((user) => accounts.set(user.id, user));
    body.replaceChildren(...visibleUsers.map(renderUser));
    initDirectory();
    document.getElementById("userTable").hidden = false;
    document.getElementById("addUser").hidden = false;
    initAddUser();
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
    panel.dataset.phase = status.dataset.phase = state.phase;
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
  const button = form.querySelector("button[type=submit]");
  const feedback = document.getElementById("addUserMessage");
  if (button.disabled) return;
  const fields = new FormData(form);
  const name = fields.get("newName").trim();
  if (!name) {
    feedback.textContent = "Enter a name.";
    return;
  }
  button.disabled = true;
  form.dataset.busy = "true";
  feedback.textContent = "Creating account…";
  try {
    const { token, expires_at, ...user } = await callPortal("des_admin_add_invited_user", {
      new_name: name,
      new_role: fields.get("newRole"),
      new_projects: fields.getAll("project"),
    });
    const before = [...body.rows].find((row) => nameOrder.compare(accounts.get(row.dataset.userId).name, user.name) > 0);
    accounts.set(user.id, user);
    body.insertBefore(renderUser(user), before || null);
    updateDirectory();
    form.reset();
    feedback.textContent = `Created the account for ${user.name}.`;
    await showInvite({ ...user, token, expires_at });
  } catch (error) {
    feedback.textContent = error.code === "PGRST202"
      ? "Account creation needs the combined account onboarding migration."
      : error.message;
  } finally {
    delete form.dataset.busy;
  }
}

function renderUser(user) {
  const row = document.createElement("tr");
  row.dataset.userId = user.id;
  const name = document.createElement("th");
  name.scope = "row";
  const displayName = document.createElement("span");
  displayName.textContent = user.name;
  name.append(displayName);
  if (user.username) {
    const username = document.createElement("small");
    username.className = "user-meta";
    username.textContent = user.username;
    name.append(username);
  }
  row.append(name);
  const roleCell = row.insertCell();
  const projectsCell = row.insertCell();
  const status = row.insertCell();
  const actions = row.insertCell();
  actions.className = "admin-actions";
  const badge = document.createElement("span");
  badge.className = "user-badge";
  badge.dataset.state = user.active ? "active" : "removed";
  badge.textContent = user.active ? "Active" : "Archived";
  status.append(badge);
  const accountNote = document.createElement("small");
  accountNote.className = "user-meta";
  if (user.active && user.setup_pending) accountNote.textContent = "Setup pending";
  else if (user.active && user.must_change_password) accountNote.textContent = "Password change required";
  if (accountNote.textContent) status.append(accountNote);

  if (user.role === "Super User" || (user.role === "Admin" && session.role !== "Super User")) {
    roleCell.textContent = roleNames[user.role] || user.role;
    projectsCell.textContent = user.projects.map((project) => PROJECTS[project]).join(", ") || "No project access";
    actions.textContent = "Protected account";
    return row;
  }

  const role = document.createElement("select");
  role.setAttribute("aria-label", `Role for ${user.name}`);
  role.append(new Option(roleNames.DEO, "DEO"), new Option(roleNames.QC, "QC"));
  if (session.role === "Super User") role.append(new Option("Admin", "Admin"));
  role.value = user.role;
  const roleSummary = document.createElement("span");
  roleSummary.textContent = roleNames[user.role] || user.role;
  roleCell.append(roleSummary, role);
  const projectSummary = document.createElement("span");
  projectSummary.textContent = user.projects.map((key) => PROJECTS[key] || key).join(", ") || "No project access";
  projectsCell.append(projectSummary);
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
  save.textContent = "Save access";
  save.className = "btn primary";
  const menu = document.createElement("details");
  menu.className = "user-actions-menu";
  const summary = document.createElement("summary");
  summary.textContent = "Account actions";
  summary.setAttribute("aria-label", `Account actions for ${user.name}`);
  const menuActions = document.createElement("div");
  menu.append(summary, menuActions);
  const discard = document.createElement("button");
  discard.type = "button";
  discard.className = "btn";
  discard.textContent = "Discard edits";
  discard.setAttribute("aria-label", `Discard access edits for ${user.name}`);
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "btn";
  edit.textContent = "Edit account";
  edit.setAttribute("aria-label", `Edit account for ${user.name}`);
  const editName = document.createElement("input");
  editName.value = user.name;
  editName.maxLength = 100;
  editName.setAttribute("aria-label", `Display name for ${user.name}`);
  name.append(editName);
  let editing = false;
  actions.append(edit, save, discard, menu);
  toggle.textContent = user.active ? "Archive account" : "Restore account";
  resetPassword.textContent = "Reset password";
  resetPassword.hidden = user.role === "Admin" || user.setup_pending;
  for (const button of [save, toggle, resetPassword]) {
    button.type = "button";
    if (button !== save) {
      button.className = "btn";
      menuActions.append(button);
    }
    button.setAttribute("aria-label", `${button.textContent} ${user.name}`);
  }

  if (user.active && user.setup_pending) {
    for (const [caption, action] of [["Replace setup link", "reissue"], ["Revoke setup link", "revoke"]]) {
      const inviteAction = document.createElement("button");
      inviteAction.type = "button";
      inviteAction.className = "btn";
      inviteAction.textContent = caption;
      inviteAction.setAttribute("aria-label", `${caption} for ${user.name}`);
      inviteAction.addEventListener("click", async () => {
        if (!confirm(`${caption} for ${user.name}? Any earlier link will stop working.`)) return;
        const controls = [...menuActions.querySelectorAll("button:not(:disabled)")];
        controls.forEach((control) => { control.disabled = true; });
        try {
          if (action === "reissue") {
            const issued = await callPortal("des_admin_reissue_setup_link", { target_id: user.id });
            await showInvite(issued);
            message.textContent = `Replaced the setup link for ${user.name}.`;
          } else {
            await callPortal("des_admin_revoke_setup_link", { target_id: user.id });
            if (shownInviteFor === user.id) hideInvite();
            message.textContent = `Revoked the setup link for ${user.name}.`;
          }
        } catch (error) { message.textContent = error.message; }
        finally { controls.forEach((control) => { control.disabled = false; }); }
      });
      menuActions.append(inviteAction);
    }
  }
  const exportPermission = document.createElement("button");
  exportPermission.type = "button";
  exportPermission.className = "btn";
  exportPermission.hidden = !exportPermissionsAvailable || !user.active || user.role !== "QC";
  setExportLabel();
  menuActions.prepend(exportPermission);
  if (user.active) toggle.classList.add("user-remove");
  const assignedProjects = () => projects.filter((input) => input.checked).map((input) => input.value);
  function syncDraft() {
    const assigned = assignedProjects();
    const changed = editName.value.trim() !== user.name || role.value !== user.role || assigned.length !== user.projects.length ||
      assigned.some((key) => !user.projects.includes(key));
    save.disabled = !changed || !editName.value.trim();
    save.hidden = discard.hidden = !editing;
    edit.hidden = menu.hidden = editing;
    editName.hidden = role.hidden = !editing;
    displayName.hidden = roleSummary.hidden = projectSummary.hidden = editing;
    projects.forEach((control) => { control.parentElement.hidden = !editing; });
    toggle.disabled = changed;
    row.toggleAttribute("data-dirty", changed);
  }
  edit.addEventListener("click", () => {
    editing = true;
    syncDraft();
    editName.focus();
  });
  discard.addEventListener("click", () => {
    editing = false;
    editName.value = user.name;
    role.value = user.role;
    projects.forEach((control) => { control.checked = user.projects.includes(control.value); });
    syncDraft();
    edit.focus();
  });
  editName.addEventListener("input", syncDraft);
  [role, ...projects].forEach((control) => control.addEventListener("change", syncDraft));
  syncDraft();

  function setExportLabel() {
    exportPermission.textContent = user.can_export ? "Revoke export" : "Allow export";
    exportPermission.setAttribute("aria-label", `${exportPermission.textContent} for ${user.name}`);
  }

  exportPermission.addEventListener("click", async () => {
    const controls = [save, discard, toggle, resetPassword, exportPermission, editName, role, ...projects];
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
      syncDraft();
    }
  });

  resetPassword.addEventListener("click", async () => {
    if (!confirm(`Reset ${user.name}'s password to gihd? They will have to set a new password at their next login, and current sessions will end.`)) return;
    const controls = [save, discard, toggle, resetPassword, exportPermission, editName, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    message.textContent = "Resetting password…";
    try {
      await callPortal("des_admin_reset_password", { user_id: user.id });
      user.must_change_password = true;
      if (user.active) {
        accountNote.textContent = "Password change required";
        if (!accountNote.isConnected) status.append(accountNote);
      }
      message.textContent = `${user.name}'s password was reset to gihd. They must set a new password at next login.`;
    } catch (error) {
      message.textContent = error.code === "PGRST202"
        ? "Password reset needs the Supabase admin-reset migration."
        : error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
      syncDraft();
    }
  });

  save.addEventListener("click", () => update(user.active, true));
  toggle.addEventListener("click", () => {
    if (toggle.disabled) return;
    if (user.active && !confirm(`Archive ${user.name} and remove their portal access?`)) return;
    update(!user.active);
  });

  async function update(active, saveDraft = false) {
    const controls = [save, discard, toggle, resetPassword, exportPermission, editName, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    const assigned = saveDraft ? assignedProjects() : user.projects;
    const newRole = saveDraft ? role.value : user.role;
    const revisedName = saveDraft ? editName.value.trim() : user.name;
    message.textContent = "Saving…";
    try {
      if (revisedName !== user.name) {
        await callPortal("des_admin_edit_account", {
          target_id: user.id, revised_name: revisedName, revised_role: newRole, revised_projects: assigned,
        });
      } else {
        await callPortal(session.role === "Super User" ? "des_super_user_update" : "des_admin_update", {
          user_id: user.id, new_role: newRole, new_projects: assigned, enabled: active,
        });
      }
      const canExport = Boolean(active && user.role === "QC" && newRole === "QC" && user.can_export);
      const updated = { ...user, name: revisedName, can_export: canExport, role: newRole, projects: assigned, active };
      accounts.set(user.id, updated);
      if (!active && shownInviteFor === user.id) hideInvite();
      const replacement = renderUser(updated);
      if (revisedName !== user.name) {
        row.remove();
        const before = [...body.rows].find((item) => nameOrder.compare(accounts.get(item.dataset.userId).name, revisedName) > 0);
        body.insertBefore(replacement, before || null);
      } else row.replaceWith(replacement);
      updateDirectory();
      if (!replacement.hidden) replacement.querySelector("button")?.focus({ preventScroll: true });
      else accountViews.find((button) => button.dataset.accountView === accountView)?.focus({ preventScroll: true });
      message.textContent = saveDraft ? `Saved access for ${user.name}.`
        : active ? `Restored ${user.name} to Active accounts.` : `Moved ${user.name} to Archived accounts.`;
    } catch (error) {
      message.textContent = error.code === "PGRST202" && revisedName !== user.name
        ? "Display-name changes require the account edit migration. Role and project access can still be edited."
        : error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
      syncDraft();
    }
  }
  return row;
}
