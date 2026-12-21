import { loginUser } from "./auth.js";

const form = document.getElementById("loginForm");
const button = form.querySelector("button");
const message = document.getElementById("message");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = "Signing in…";
  try {
    const session = await loginUser(form.elements.username.value.trim(), form.elements.password.value);
    window.location.replace(session.must_change_password ? "change-password.html" : "select.html?view=entry-steps");
  } catch (error) {
    message.textContent = error.message === "Invalid name or password"
      ? error.message
      : "Unable to sign in. Please try again.";
  } finally {
    button.disabled = false;
  }
});
