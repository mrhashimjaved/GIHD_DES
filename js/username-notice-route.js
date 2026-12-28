import { callPortal } from "./auth.js";

export async function openPortalAfterSignIn() {
  try {
    const notice = await callPortal("des_username_notice");
    if (notice?.pending) {
      window.location.replace("username-notice.html");
      return;
    }
  } catch {
    // A missing or temporarily unavailable notice must not block sign-in.
  }
  window.location.replace("select.html?view=back");
}
