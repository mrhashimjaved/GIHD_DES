import { callPortal, requireSession } from "./auth.js";

const form = document.getElementById("passwordForm");
const message = document.getElementById("message");
const button = form.querySelector("button");

if (await requireSession({ passwordChange: true })) {
  form.hidden = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const password = document.getElementById("newPassword").value;
    if (password !== document.getElementById("confirmPassword").value) {
      message.textContent = "The passwords must match.";
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      message.textContent = "Use a password of at most 72 bytes.";
      return;
    }
    button.disabled = true;
    message.textContent = "Saving password…";
    try {
      await callPortal("des_set_initial_password", { new_password: password });
      window.location.replace("select.html?view=entry-steps");
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
}
