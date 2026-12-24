import { callPortal } from "./auth.js";

export function initPasswordResetInbox() {
  const get = (id) => document.getElementById(id);
  const inbox = get("resetInbox");
  const list = get("resetRequests");
  const status = get("resetStatus");
  const result = get("resetResult");
  const password = get("resetTemporaryPassword");
  const refresh = get("refreshResets");
  const timeFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" });
  let loading = false;
  let saving = false;

  function hidePassword() {
    password.value = "";
    result.hidden = true;
    get("resetResultName").textContent = "";
  }

  async function load() {
    if (loading || saving) return;
    loading = refresh.disabled = true;
    try {
      const rows = await callPortal("des_deo_password_reset_inbox");
      inbox.hidden = false;
      get("resetCount").textContent = String(rows.length);
      get("resetCount").setAttribute("aria-label", `${rows.length} pending requests`);
      const cards = rows.map(renderRequest);
      list.replaceChildren(...cards);
      status.textContent = rows.length ? "" : "No pending requests.";
    } catch (error) {
      if (error.code !== "PGRST202") {
        inbox.hidden = false;
        status.textContent = "Could not load requests. Try refreshing.";
      }
    } finally { loading = refresh.disabled = false; }
  }

  function renderRequest(row) {
    const card = document.createElement("article");
    card.className = "reset-request";
    const heading = document.createElement("strong");
    heading.textContent = row.name;
    const when = document.createElement("small");
    when.className = "case-meta";
    when.textContent = `${timeFormat.format(new Date(row.requested_at))} · Pakistan time`;
    const actions = document.createElement("div");
    actions.className = "actions";
    for (const [label, reset] of [["Reset password", true], ["Dismiss", false]]) {
      const button = document.createElement("button");
      button.className = reset ? "btn primary" : "btn";
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", `${label} for ${row.name}`);
      button.disabled = reset && !row.eligible;
      button.addEventListener("click", () => resolve(row, reset));
      actions.append(button);
    }
    card.append(heading, when, actions);
    return card;
  }

  async function resolve(row, reset) {
    if (saving || loading) return;
    if (reset && !confirm(`Reset the password for ${row.name}? Their current sessions will end.`)) return;
    saving = refresh.disabled = true;
    const buttons = [...list.querySelectorAll("button:not(:disabled)")];
    buttons.forEach((button) => { button.disabled = true; });
    hidePassword();
    status.textContent = reset ? "Resetting password…" : "Dismissing request…";
    try {
      const temporary = await callPortal("des_resolve_deo_password_reset", { request_id: row.id, do_reset: reset });
      if (reset) {
        password.value = temporary;
        get("resetResultName").textContent = `${row.name} must change this password at their next sign-in.`;
        result.hidden = false;
        password.focus();
        password.select();
      }
      saving = false;
      await load();
    } catch (error) {
      status.textContent = error.message || "Could not update the request.";
      buttons.forEach((button) => { button.disabled = false; });
    } finally { saving = refresh.disabled = false; }
  }

  refresh.addEventListener("click", load);
  get("hideResetPassword").addEventListener("click", hidePassword);
  inbox.addEventListener("toggle", () => { if (!inbox.open) hidePassword(); });
  window.addEventListener("hashchange", () => { if (document.getElementById("usersView").hidden) hidePassword(); });
  setInterval(() => {
    if (!document.hidden && !document.getElementById("usersView").hidden) load();
  }, 60000);
  load();
}
