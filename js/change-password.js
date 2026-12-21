import { callPortal, logout, requireSession } from "./auth.js";

const form = document.getElementById("passwordForm");
const message = document.getElementById("message");
const button = form.querySelector("button");
const back = document.getElementById("backToSignIn");

if (await requireSession({ passwordChange: true })) {
  form.hidden = false;
  back.hidden = false;
  back.addEventListener("click", logout);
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
    message.textContent = "Saving password…";
    try {
      await callPortal("des_set_initial_password", { new_password: password });
      window.location.replace("select.html?view=back");
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
      back.disabled = false;
    }
  });
}
