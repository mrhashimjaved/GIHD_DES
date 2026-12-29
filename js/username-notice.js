import { callPortal, requireSession } from "./auth.js";
import { renderPortalHeader } from "./portal-header.js";
import { openPortalHome } from "./username-notice-route.js?v=overview-home";

const get = (id) => document.getElementById(id);
const session = await requireSession();
if (session) {
  renderPortalHeader(session);
  const status = get("noticeStatus");
  try {
    const notice = await callPortal("des_username_notice");
    if (!notice?.pending) {
      openPortalHome(session.role);
    } else {
      const dialog = get("confirmUsername");
      const confirm = get("confirmContinue");
      const back = get("backToUsername");
      const confirmStatus = get("confirmStatus");
      const opener = get("acknowledge");
      get("noticeUsername").textContent = notice.username;
      get("confirmValue").textContent = notice.username;
      get("noticeContent").hidden = false;
      status.textContent = "";
      get("copyUsername").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(notice.username);
          status.textContent = "Username copied.";
        } catch { status.textContent = "Copy the username shown above."; }
      });
      opener.addEventListener("click", () => {
        confirmStatus.textContent = "";
        dialog.showModal();
        back.focus();
      });
      back.addEventListener("click", () => dialog.close());
      dialog.addEventListener("cancel", (event) => { if (confirm.disabled) event.preventDefault(); });
      dialog.addEventListener("close", () => opener.focus());
      confirm.addEventListener("click", async () => {
        confirm.disabled = back.disabled = true;
        try {
          await callPortal("des_username_notice", { acknowledge: true });
          openPortalHome(session.role);
        } catch {
          confirmStatus.textContent = "Could not save your confirmation. Please try again.";
          confirm.disabled = back.disabled = false;
        }
      });
    }
  } catch {
    status.textContent = "The username notice is unavailable. Please sign in again or contact your Admin.";
    const link = document.createElement("a");
    link.href = "index.html";
    link.textContent = "Go to sign in";
    status.after(link);
  }
}
