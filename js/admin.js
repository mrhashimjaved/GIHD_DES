import { callPortal, PROJECTS, requireSession } from "./auth.js";

const message = document.getElementById("message");
const body = document.getElementById("users");
let exportPermissionsAvailable = false;

if (await requireSession({ roles: ["Admin"] })) {
  try {
    const users = await callPortal("des_admin_users");
    exportPermissionsAvailable = users.some((user) => Object.hasOwn(user, "can_export"));
    body.replaceChildren(...users.map(renderUser));
    document.getElementById("userTable").hidden = false;
    document.getElementById("addUser").hidden = false;
    document.getElementById("addUserForm").addEventListener("submit", addUser);
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message;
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
  status.textContent = user.active ? "Active" : "Removed";

  if (user.role === "Admin") {
    roleCell.textContent = user.role;
    projectsCell.textContent = user.projects.map((project) => PROJECTS[project]).join(", ");
    return row;
  }

  const role = document.createElement("select");
  role.setAttribute("aria-label", `Role for ${user.name}`);
  role.append(new Option("DEO", "DEO"), new Option("QC", "QC"));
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
    projectsCell.append(label);
    return checkbox;
  });

  const save = document.createElement("button");
  const toggle = document.createElement("button");
  save.textContent = "Save";
  toggle.textContent = user.active ? "Remove" : "Restore";
  for (const button of [save, toggle]) {
    button.type = "button";
    button.setAttribute("aria-label", `${button.textContent} ${user.name}`);
    actions.append(button);
  }

  const exportPermission = document.createElement("button");
  exportPermission.type = "button";
  exportPermission.hidden = !exportPermissionsAvailable || !user.active || user.role !== "QC";
  setExportLabel();
  actions.append(exportPermission);

  function setExportLabel() {
    exportPermission.textContent = user.can_export ? "Revoke export" : "Allow export";
    exportPermission.setAttribute("aria-label", `${exportPermission.textContent} for ${user.name}`);
  }

  exportPermission.addEventListener("click", async () => {
    const controls = [save, toggle, exportPermission, role, ...projects];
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

  save.addEventListener("click", () => update(user.active));
  toggle.addEventListener("click", () => {
    if (user.active && !confirm(`Remove portal access for ${user.name}?`)) return;
    update(!user.active);
  });

  async function update(active) {
    const controls = [save, toggle, exportPermission, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    const assigned = projects.filter((input) => input.checked).map((input) => input.value);
    message.textContent = "Saving…";
    try {
      await callPortal("des_admin_update", {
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
