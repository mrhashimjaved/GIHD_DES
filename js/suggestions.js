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
    const rows = await callPortal("des_suggestion_headers");
    const entries = rows.map((row) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "suggestion-row";
      button.setAttribute("aria-haspopup", "dialog");
      const sender = document.createElement("span");
      sender.textContent = row.sender_name;
      const subject = document.createElement("span");
      subject.textContent = row.subject;
      button.append(sender, subject);
      setReadState(button, row.unread);
      button.addEventListener("click", () => openSuggestion(row.id, button));
      return button;
    });
    inbox.replaceChildren(...entries);
    inbox.hidden = !entries.length;
    status.textContent = entries.length ? "" : "No suggestions yet.";
  } catch {
    status.textContent = "Could not load suggestions. Refresh the page to try again.";
  }
}

function setReadState(button, unread) {
  button.classList.toggle("suggestion-unread", unread);
  const [sender, subject] = button.children;
  button.setAttribute("aria-label", `${unread ? "Unread suggestion" : "Suggestion"} from ${sender.textContent}: ${subject.textContent}`);
}

async function openSuggestion(id, button) {
  const dialog = document.getElementById("suggestionDetail");
  if (dialog.open) return;
  const title = document.getElementById("suggestionDetailTitle");
  const sender = document.getElementById("suggestionDetailSender");
  const message = document.getElementById("suggestionDetailMessage");
  title.textContent = button.lastElementChild.textContent;
  sender.textContent = "";
  message.textContent = "Loading message…";
  dialog.showModal();
  const request = Symbol();
  dialog.suggestionRequest = request;
  try {
    const [row] = await callPortal("des_open_suggestion", { selected_id: id });
    if (!row) throw new Error("Suggestion unavailable");
    setReadState(button, false);
    window.dispatchEvent(new Event("des:suggestions-read"));
    if (!dialog.open || dialog.suggestionRequest !== request) return;
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
    sender.textContent = `${row.sender_name} · ${row.sender_role} · ${date.format(new Date(row.submitted_at))}`;
    message.textContent = row.message;
  } catch {
    if (dialog.open && dialog.suggestionRequest === request) message.textContent = "Could not open this suggestion. Close it and try again.";
  }
}
