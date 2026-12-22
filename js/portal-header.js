import { logout } from "./auth.js";

export function renderPortalHeader(session, onLogout = logout) {
  const header = document.createElement("header");
  header.className = "topbar portal-header";
  header.innerHTML = `
    <div class="wrap portal-header-row">
      <strong class="portal-header-title">GIHD Data Entry System</strong>
      <div class="portal-header-account">
        <div class="portal-header-identity">
          <strong></strong>
          <span></span>
        </div>
        <button class="btn" type="button">Logout</button>
      </div>
    </div>
  `;
  const identity = header.querySelector(".portal-header-identity");
  identity.firstElementChild.textContent = session.name;
  identity.lastElementChild.textContent = session.role;
  const button = header.querySelector("button");
  button.addEventListener("click", onLogout);
  document.body.prepend(header);
  return button;
}
