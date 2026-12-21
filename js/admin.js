import { callPortal, PROJECTS, requireSession } from "./auth.js";

const message = document.getElementById("message");
const body = document.getElementById("users");

if (await requireSession({ roles: ["Admin"] })) {
  try {
    const users = await callPortal("des_admin_users");
    body.replaceChildren(...users.map(renderUser));
    document.getElementById("userTable").hidden = false;
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message;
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

  save.addEventListener("click", () => update(user.active));
  toggle.addEventListener("click", () => {
    if (user.active && !confirm(`Remove portal access for ${user.name}?`)) return;
    update(!user.active);
  });

  async function update(active) {
    const controls = [save, toggle, role, ...projects];
    controls.forEach((control) => { control.disabled = true; });
    const assigned = projects.filter((input) => input.checked).map((input) => input.value);
    message.textContent = "Saving…";
    try {
      await callPortal("des_admin_update", {
        user_id: user.id, new_role: role.value, new_projects: assigned, enabled: active,
      });
      row.replaceWith(renderUser({ ...user, role: role.value, projects: assigned, active }));
      message.textContent = `Saved access for ${user.name}.`;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  }
  return row;
}
