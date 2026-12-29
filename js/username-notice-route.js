import { callPortal } from "./auth.js";

export function openPortalHome(role) {
  window.location.replace(["Admin", "Super User"].includes(role) ? "progress.html" : "select.html?view=back");
}

export async function openPortalAfterSignIn(role) {
  try {
    const notice = await callPortal("des_username_notice");
    if (notice?.pending) {
      window.location.replace("username-notice.html");
      return;
    }
  } catch {
    // A missing or temporarily unavailable notice must not block sign-in.
  }
  openPortalHome(role);
}
