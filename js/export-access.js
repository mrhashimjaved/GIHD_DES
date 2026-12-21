import { callPortal } from "./auth.js";

export async function canExport(project) {
  try {
    return await callPortal("des_export_allowed", { project }) === true;
  } catch {
    return false;
  }
}

export async function revealExportControls(project, controls) {
  const allowed = await canExport(project);
  controls.forEach((control) => { control.hidden = !allowed; });
}
