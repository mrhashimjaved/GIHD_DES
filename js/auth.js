import { supabase } from "./supabase-client.js";

const TOKEN_KEY = "des_session_token";
const CONTEXT_KEYS = ["des_user", "deo", "stream", "category", "category_label", "category_form", "project", "nsmhp_route", "nsmhp_wave", "nsmhp_stream"];

export const PROJECTS = { gihd: "Usual Imp.", nsmhp: "NSMHP" };

export async function callPortal(name, parameters) {
  const { data, error } = await supabase.rpc(name, parameters);
  if (error) throw error;
  return data;
}

export async function loginUser(name, password) {
  clearSession();
  const { token } = await callPortal("des_login", { login_name: name, login_password: password });
  sessionStorage.setItem(TOKEN_KEY, token);
  try {
    const session = await getSession();
    if (!session) throw new Error("Session could not be started.");
    return session;
  } catch (error) {
    clearSession();
    throw error;
  }
}

export async function getSession() {
  if (!sessionStorage.getItem(TOKEN_KEY)) return null;
  const [account] = await callPortal("des_session");
  if (!account) {
    clearSession();
    return null;
  }
  return { ...account, stream: sessionStorage.getItem("stream") };
}

export async function requireSession({ project, roles, passwordChange = false, allowVoluntaryPasswordChange = false } = {}) {
  try {
    const session = await getSession();
    if (!session) window.location.replace("index.html");
    else if (session.must_change_password && !passwordChange) window.location.replace("change-password.html");
    else if (passwordChange && !allowVoluntaryPasswordChange && !session.must_change_password) window.location.replace("select.html");
    else if ((project && !session.projects.includes(project)) || (roles && !roles.includes(session.role))) {
      window.location.replace("select.html");
    } else {
      return session;
    }
  } catch {
    window.location.replace("index.html");
  }
  return null;
}

function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
  CONTEXT_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

export async function logout() {
  try {
    await callPortal("des_logout");
  } finally {
    clearSession();
    window.location.replace("index.html");
  }
}
