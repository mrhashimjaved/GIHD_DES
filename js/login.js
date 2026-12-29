import { callPortal, loginUser } from "./auth.js";
import { openPortalAfterSignIn } from "./username-notice-route.js?v=overview-home";

const form = document.getElementById("loginForm");
const button = form.querySelector("button");
const message = document.getElementById("message");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = "Signing in…";
  try {
    const session = await loginUser(form.elements.username.value.trim(), form.elements.password.value);
    if (session.must_change_password) window.location.replace("change-password.html");
    else await openPortalAfterSignIn(session.role);
  } catch (error) {
    message.textContent = error.message === "Invalid name or password"
      ? error.message
      : "Unable to sign in. Please try again.";
  } finally {
    button.disabled = false;
  }
});


const recovery = document.getElementById("forgotPassword");
const request = document.getElementById("passwordRequest");
const recoveryStatus = document.getElementById("passwordRequestStatus");
recovery.hidden = false;
recovery.addEventListener("toggle", () => {
  if (recovery.open && !request.elements.recoveryName.value) {
    request.elements.recoveryName.value = form.elements.username.value.trim();
  }
});
request.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = request.elements.recoveryName.value.trim();
  if (!name) { recoveryStatus.textContent = "Enter your GIHD-DES username."; return; }
  const submit = request.querySelector("button");
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    await callPortal("des_request_deo_password_reset", { login_name: name });
    request.reset();
    recoveryStatus.textContent = "If the username matches an active DEO account, the request is in the Admin inbox. Contact your Admin for the temporary password.";
  } catch {
    recoveryStatus.textContent = "Password requests are unavailable. Contact your Admin for help.";
  } finally {
    submit.disabled = false;
  }
});
