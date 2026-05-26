import {
  DEFAULT_DEO_PASSWORD,
  LEGACY_DEO_LIST,
  QC_USERS,
  SELECT_PAGE,
} from "./supabase-config.js";
import {
  fetchUsers,
  findUserByName,
  getFixedQcUser,
  isAdminPassword,
  loginUser,
  normalizeName,
  registerDeo,
  removeDeo,
  saveSession,
  syncDefaultDeoPassword,
  syncLegacyDeos,
} from "./auth.js";
import { isSupabaseConfigured } from "./supabase-client.js";

const state = {
  mode: "login",
  selectedRole: "DEO",
  selectedStream: null,
  supabaseUsers: [],
};

const els = {
  loginTab: document.getElementById("loginTab"),
  registerTab: document.getElementById("registerTab"),
  loginForm: document.getElementById("loginForm"),
  registerForm: document.getElementById("registerForm"),
  roleSelect: document.getElementById("roleSelect"),
  deoSelect: document.getElementById("deoSelect"),
  passwordInput: document.getElementById("passwordInput"),
  streamBlock: document.getElementById("streamBlock"),
  loginBtn: document.getElementById("loginBtn"),
  errorBox: document.getElementById("errorBox"),
  successBox: document.getElementById("successBox"),
  registerName: document.getElementById("registerName"),
  deoOptions: document.getElementById("deoOptions"),
  removeDeoSelect: document.getElementById("removeDeoSelect"),
  adminPasswordInput: document.getElementById("adminPasswordInput"),
  removeDeoBtn: document.getElementById("removeDeoBtn"),
  streamButtons: Array.from(document.querySelectorAll(".stream-btn")),
};

init();

async function init() {
  populateNameOptions();
  bindEvents();
  applyRoleSelection();

  try {
    await syncLegacyDeos();
    await syncDefaultDeoPassword();
    await loadRegisteredUsers();
  } catch (error) {
    showError(`Login setup warning: ${error.message}`);
  }
}

// Loads Supabase users for role-filtered suggestions and admin removal.
async function loadRegisteredUsers() {
  if (!isSupabaseConfigured) return;

  state.supabaseUsers = await fetchUsers();
  populateNameOptions();
  populateRemoveDeoOptions();
  checkReady();
}

// Returns DEO names from Supabase plus the local legacy DEO list.
function getDeoNames() {
  const registeredDeos = state.supabaseUsers
    .filter((user) => user.role === "DEO")
    .map((user) => user.name);

  return [...new Set([...LEGACY_DEO_LIST, ...registeredDeos])]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

// Returns only the fixed QC names allowed to access the QC module.
function getQcNames() {
  return QC_USERS.map((user) => user.name).sort((a, b) => a.localeCompare(b));
}

// Rebuilds the datalist from the selected role.
function populateNameOptions() {
  const names = state.selectedRole === "QC" ? getQcNames() : getDeoNames();
  els.deoOptions.innerHTML = "";

  names.forEach((name) => {
    const option = document.createElement("option");
    option.value = name;
    els.deoOptions.appendChild(option);
  });
}

// Rebuilds the admin removal dropdown using registered DEO rows only.
function populateRemoveDeoOptions() {
  const selected = els.removeDeoSelect.value;
  const deos = state.supabaseUsers
    .filter((user) => user.role === "DEO")
    .sort((a, b) => a.name.localeCompare(b.name));

  els.removeDeoSelect.innerHTML = '<option value="">Select DEO to remove</option>';
  deos.forEach((deo) => {
    const option = document.createElement("option");
    option.value = deo.id;
    option.textContent = deo.name;
    els.removeDeoSelect.appendChild(option);
  });

  if (selected) els.removeDeoSelect.value = selected;
}

// Wires login, registration, role filtering, stream selection, and admin removal.
function bindEvents() {
  els.loginTab.addEventListener("click", () => setMode("login"));
  els.registerTab.addEventListener("click", () => setMode("register"));
  els.loginForm.addEventListener("submit", handleLogin);
  els.registerForm.addEventListener("submit", handleRegister);
  els.roleSelect.addEventListener("change", () => {
    state.selectedRole = els.roleSelect.value;
    applyRoleSelection();
  });
  els.deoSelect.addEventListener("input", checkReady);
  els.passwordInput.addEventListener("input", checkReady);
  els.removeDeoBtn.addEventListener("click", handleRemoveDeo);

  els.streamButtons.forEach((button) => {
    button.addEventListener("click", () => selectStream(button.dataset.stream));
  });
}

// Applies selected role to visible controls and user suggestions.
function applyRoleSelection() {
  clearMessages();
  state.selectedRole = els.roleSelect.value;
  state.selectedStream = state.selectedRole === "QC" ? null : state.selectedStream;
  els.deoSelect.value = "";
  els.passwordInput.value = "";
  els.streamBlock.classList.toggle("hidden", state.selectedRole === "QC");
  els.registerTab.disabled = state.selectedRole === "QC";
  if (state.selectedRole === "QC" && state.mode === "register") setMode("login");
  els.streamButtons.forEach((button) => button.classList.remove("selected"));
  populateNameOptions();
  checkReady();
}

// Switches between login and registration panels.
function setMode(mode) {
  state.mode = mode;
  clearMessages();
  els.loginTab.classList.toggle("active", mode === "login");
  els.registerTab.classList.toggle("active", mode === "register");
  els.loginForm.classList.toggle("hidden", mode !== "login");
  els.registerForm.classList.toggle("hidden", mode !== "register");
}

// Stores the selected stream for DEO login.
function selectStream(stream) {
  state.selectedStream = stream;
  els.streamButtons.forEach((button) => {
    button.classList.toggle("selected", button.dataset.stream === stream);
  });
  checkReady();
}

// Enables login only when the required role/name/password/stream inputs are present.
function checkReady() {
  const name = normalizeName(els.deoSelect.value);
  const password = els.passwordInput.value;
  const hasStream = state.selectedRole === "QC" || state.selectedStream;
  els.loginBtn.disabled = !(state.selectedRole && name && password && hasStream);
}

// Handles role-aware DEO and QC login.
async function handleLogin(event) {
  event.preventDefault();
  clearMessages();

  const name = normalizeName(els.deoSelect.value);
  const password = els.passwordInput.value;

  try {
    setButtonBusy(els.loginBtn, true, "Checking...");

    if (state.selectedRole === "QC") {
      const fixedQc = getFixedQcUser(name, password);
      if (!fixedQc) throw new Error("Invalid QC credentials.");

      const user = await loginUser(name, password);
      if (user.role !== "QC") throw new Error("QC access is restricted.");
      saveSession(user, null);
      window.location.href = SELECT_PAGE;
      return;
    }

    if (!state.selectedStream) throw new Error("Please select Stream A or Stream B.");

    const existing = await findUserByName(name);
    if (!existing) {
      els.registerName.value = name;
      setMode("register");
      showError(`No DEO found for "${name}". Please register first, then log in with the default password "${DEFAULT_DEO_PASSWORD}".`);
      return;
    }

    if (existing.role !== "DEO") throw new Error("Please select the correct role for this user.");

    const user = await loginUser(name, password);
    if (user.role !== "DEO") throw new Error("This account is not a DEO account.");

    saveSession(user, state.selectedStream);
    window.location.href = SELECT_PAGE;
  } catch (error) {
    showError(error.message);
  } finally {
    setButtonBusy(els.loginBtn, false, "Continue");
    checkReady();
  }
}

// Registers a new DEO with the default project password.
async function handleRegister(event) {
  event.preventDefault();
  clearMessages();

  const name = normalizeName(els.registerName.value);

  if (!name) {
    showError("Name is required.");
    return;
  }

  if (QC_USERS.some((user) => user.name.toLowerCase() === name.toLowerCase())) {
    showError("This name is reserved for QC access.");
    return;
  }

  if (LEGACY_DEO_LIST.some((legacyName) => legacyName.toLowerCase() === name.toLowerCase())) {
    showError("This DEO already exists in the login list. Please log in instead.");
    return;
  }

  try {
    setButtonBusy(document.getElementById("registerBtn"), true, "Registering...");
    const existing = await findUserByName(name);
    if (existing) throw new Error("This user already exists. Please log in instead.");

    await registerDeo(name);
    await loadRegisteredUsers();
    state.selectedRole = "DEO";
    els.roleSelect.value = "DEO";
    els.deoSelect.value = name;
    els.passwordInput.value = DEFAULT_DEO_PASSWORD;
    setMode("login");
    showSuccess(`Registration complete. Select a stream and log in with password "${DEFAULT_DEO_PASSWORD}".`);
  } catch (error) {
    if (!isSupabaseConfigured) showError("Supabase URL and anon key must be configured before registration.");
    else showError(error.message);
  } finally {
    setButtonBusy(document.getElementById("registerBtn"), false, "Register DEO");
  }
}

// Removes a registered DEO after admin password and explicit confirmation.
async function handleRemoveDeo() {
  clearMessages();

  const deoId = els.removeDeoSelect.value;
  const selectedName = els.removeDeoSelect.options[els.removeDeoSelect.selectedIndex]?.textContent || "";
  const adminPassword = els.adminPasswordInput.value;

  if (!deoId) {
    showError("Select a DEO to remove.");
    return;
  }

  if (!isAdminPassword(adminPassword)) {
    showError("Invalid admin password.");
    return;
  }

  const confirmed = confirm(`Remove DEO "${selectedName}"? This cannot be undone.`);
  if (!confirmed) return;

  try {
    setButtonBusy(els.removeDeoBtn, true, "Removing...");
    await removeDeo(deoId);
    els.adminPasswordInput.value = "";
    await loadRegisteredUsers();
    showSuccess(`DEO "${selectedName}" was removed.`);
  } catch (error) {
    showError(error.message);
  } finally {
    setButtonBusy(els.removeDeoBtn, false, "Remove DEO");
  }
}

// Temporarily disables a button during async work.
function setButtonBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = label;
}

// Clears login/register/admin feedback messages.
function clearMessages() {
  els.errorBox.classList.remove("show");
  els.successBox.classList.remove("show");
  els.errorBox.textContent = "";
  els.successBox.textContent = "";
}

// Displays an error message in the shared message area.
function showError(message) {
  els.successBox.classList.remove("show");
  els.errorBox.textContent = message;
  els.errorBox.classList.add("show");
}

// Displays a success message in the shared message area.
function showSuccess(message) {
  els.errorBox.classList.remove("show");
  els.successBox.textContent = message;
  els.successBox.classList.add("show");
}
