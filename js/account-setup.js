import { callPortal } from "./auth.js";

const get = id => document.getElementById(id);
const token = location.hash.slice(1);
if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
const status = get("setupStatus");
const identity = get("setupIdentity");
const confirmation = get("confirmIdentity");
const form = get("setupForm");
let confirmed = false;

async function load() {
  if (!/^[a-f0-9]{64}$/.test(token)) {
    status.textContent = "This setup link is unavailable. Ask your Admin for a new link.";
    return;
  }
  try {
    const account = await callPortal("des_account_setup_details", { setup_token: token });
    if (!account) {
      status.textContent = "This setup link is expired, already used, or revoked. Ask your Admin for a new link.";
      return;
    }
    get("setupName").textContent = account.name;
    get("setupUsername").textContent = account.username;
    identity.hidden = false;
    status.textContent = "";
  } catch {
    status.textContent = "Could not check this setup link. Try opening the original link again.";
  }
}
get("confirmYes").addEventListener("click", () => {
  confirmed = true;
  confirmation.hidden = true;
  form.hidden = false;
  form.elements.password.focus();
});
get("confirmNo").addEventListener("click", () => {
  confirmed = false;
  identity.hidden = true;
  form.hidden = true;
  status.textContent = "Setup stopped. Contact your Admin. No password was set.";
});
form.elements.repeat.addEventListener("input", () => form.elements.repeat.setCustomValidity(""));
form.elements.password.addEventListener("input", () => form.elements.repeat.setCustomValidity(""));
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button");
  if (!confirmed || submit.disabled) return;
  const password = form.elements.password.value;
  if (password !== form.elements.repeat.value) {
    form.elements.repeat.setCustomValidity("The passwords must match.");
    form.elements.repeat.reportValidity();
    return;
  }
  if (new TextEncoder().encode(password).length > 72) {
    status.textContent = "The password can be at most 72 bytes.";
    return;
  }
  submit.disabled = true;
  status.textContent = "Setting your password…";
  try {
    const username = await callPortal("des_complete_account_setup", { setup_token: token, confirmed, new_password: password });
    form.reset();
    form.hidden = true;
    status.textContent = `Your password is set. Sign in with ${username}.`;
    get("setupSignIn").hidden = false;
    get("setupSignIn").focus();
  } catch (error) {
    status.textContent = error.message || "Could not set the password.";
  } finally {
    submit.disabled = false;
  }
});
load();
