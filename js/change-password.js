import { callPortal, logout, requireSession } from "./auth.js?v=voluntary";
import { renderPortalHeader } from "./portal-header.js";
import { openPortalAfterSignIn } from "./username-notice-route.js?v=overview-home";

const form = document.getElementById("passwordForm");
const message = document.getElementById("message");
const button = form.querySelector("button");
const back = document.getElementById("backToSignIn");

const session = await requireSession({ passwordChange: true, allowVoluntaryPasswordChange: true });
if (session) {
  const logoutButton = renderPortalHeader(session);
  const voluntary = !session.must_change_password;
  document.getElementById("currentPasswordField").hidden = !voluntary;
  document.getElementById("currentPassword").required = voluntary;
  document.getElementById("passwordIntro").textContent = voluntary
    ? "Enter your current password and choose a new one. You will sign in again afterward."
    : "Set your own password before opening a project.";
  back.textContent = voluntary ? "Back to projects" : "Back to sign-in";
  form.hidden = false;
  back.hidden = false;
  back.addEventListener("click", voluntary ? () => window.location.assign("select.html?view=back") : logout);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const password = document.getElementById("newPassword").value;
    if (password !== document.getElementById("confirmPassword").value) {
      message.textContent = "The passwords must match.";
      return;
    }
    if (!password.trim() || password.trim().toLowerCase() === "gihd") {
      message.textContent = "Choose a nonblank password different from the initial password.";
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      message.textContent = "Use a password of at most 72 bytes.";
      return;
    }
    button.disabled = true;
    back.disabled = true;
    logoutButton.disabled = true;
    message.textContent = "Saving password…";
    try {
      if (voluntary) {
        await callPortal("des_change_password", { current_password: document.getElementById("currentPassword").value, new_password: password });
        await logout();
      } else {
        await callPortal("des_set_initial_password", { new_password: password });
        await openPortalAfterSignIn(session.role);
      }
    } catch (error) {
      message.textContent = error.code === "PGRST202"
        ? "Password change needs the Supabase change-password migration."
        : error.message;
      button.disabled = false;
      back.disabled = false;
      logoutButton.disabled = false;
    }
  });
}
