import { requireSession } from "./auth.js";

if (await requireSession({ project: "gihd", roles: ["DEO"] })) {
  const categoryLabel = sessionStorage.getItem("category_label") || "This module";
  const moduleTitle = document.getElementById("moduleTitle");
  const moduleName = document.getElementById("moduleName");

  moduleTitle.textContent = `${categoryLabel} is not ready yet`;
  moduleName.textContent = categoryLabel;
}
