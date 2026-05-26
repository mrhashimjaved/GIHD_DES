import { getSession } from "./auth.js";

const session = getSession();
if (!session) {
  window.location.href = "login.html";
}

const categoryLabel = sessionStorage.getItem("category_label") || "This module";
const moduleTitle = document.getElementById("moduleTitle");
const moduleName = document.getElementById("moduleName");

moduleTitle.textContent = `${categoryLabel} is not ready yet`;
moduleName.textContent = categoryLabel;
