import { callPortal, requireSession } from "./auth.js";

const session = await requireSession({ roles: ["DEO", "QC", "Admin", "Super User"] });
const form = document.getElementById("suggestionForm");
const status = document.getElementById("suggestionStatus");
const inbox = document.getElementById("suggestionInbox");

if (session && ["DEO", "QC"].includes(session.role)) {
  document.getElementById("suggestionTitle").textContent = "Make a suggestion";
  form.hidden = false;
  form.addEventListener("submit", sendSuggestion);
} else if (session) {
  document.getElementById("suggestionTitle").textContent = "Suggestions inbox";
  await loadInbox();
}

async function sendSuggestion(event) {
  event.preventDefault();
  const subject = form.elements.namedItem("subject").value.trim();
  const message = form.elements.namedItem("message").value.trim();
  const button = event.submitter || form.querySelector("button");
  if (button.disabled) return;
  if (!subject || !message) {
    status.textContent = "Enter a subject and a suggestion.";
    form.elements.namedItem(subject ? "message" : "subject").focus();
    return;
  }
  button.disabled = true;
  status.textContent = "Sending suggestion…";
  try {
    await callPortal("des_submit_suggestion", { suggestion_subject: subject, suggestion_message: message });
    form.reset();
    status.textContent = "Suggestion sent.";
  } catch {
    status.textContent = "Could not confirm that the suggestion was sent. Your draft is still here.";
  } finally {
    button.disabled = false;
  }
}

async function loadInbox() {
  status.textContent = "Loading suggestions…";
  try {
    const rows = await callPortal("des_suggestion_inbox");
    const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
    const entries = rows.map((row) => {
      const article = document.createElement("article");
      const subject = document.createElement("h2");
      subject.textContent = row.subject;
      const sender = document.createElement("p");
      sender.className = "case-meta";
      sender.textContent = `${row.sender_name} · ${row.sender_role} · ${dateFormat.format(new Date(row.submitted_at))}`;
      const message = document.createElement("p");
      message.className = "suggestion-message";
      message.textContent = row.message;
      article.append(subject, sender, message);
      return article;
    });
    inbox.replaceChildren(...entries);
    inbox.hidden = !entries.length;
    status.textContent = entries.length ? "" : "No suggestions yet.";
  } catch {
    status.textContent = "Could not load suggestions. Refresh the page to try again.";
  }
}
