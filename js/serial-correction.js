import { callPortal, requireSession } from "./auth.js";
import { NSMHP_ROUTES } from "./nsmhp-fields.js";

const get = id => document.getElementById(id);
const session = await requireSession({ project: "nsmhp", roles: ["Admin", "Super User"] });
const filter = get("serialRequestFilter");
const table = get("serialRequestTable");
const tableRows = get("serialRequestRows");
const details = get("requestDetails");
const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short",
});
const statusLabel = { open: "New", needs_review: "Needs review", corrected: "Corrected" };
const status = get("serialStatus");
const review = get("serialReview");
const inspect = get("inspectSerial");
const apply = get("applySerial");
const decision = get("serialDecision");
const old = get("oldSerial");
const target = get("newSerial");
const other = get("otherSerial");
let requests = [];
let selectedId = null;
let loading = false;
let checked = null;
let version = 0;
let busy = false;
if (session) {
  get("serialMain").hidden = false;
  get("refreshSerial").addEventListener("click", load);
  filter.addEventListener("change", () => {
    selectedId = null;
    renderRequests();
  });
  inspect.addEventListener("submit", check);
  inspect.addEventListener("input", resetCheck);
  apply.addEventListener("submit", save);
  get("holdSerial").addEventListener("click", () => resolve("hold"));
  load();
}
function resetCheck() {
  ++version;
  checked = null;
  get("serialCases").replaceChildren();
  apply.hidden = true;
  decision.textContent = "";
}
function selected() { return requests.find(row => row.id === selectedId); }

function select() {
  resetCheck();
  const row = selected();
  details.hidden = !row;
  review.hidden = !row || row.status === "corrected";
  get("requestSummary").textContent = row ? [
    row.requester, NSMHP_ROUTES[row.route], row.wave === "t0" ? "Pre" : "Post", statusLabel[row.status],
  ].filter(Boolean).join(" · ") : "";
  get("requestNote").textContent = row?.note || "";
  const resolution = get("requestResolution");
  resolution.hidden = !row?.resolution || row.status !== "corrected";
  const saved = row?.resolution;
  resolution.textContent = saved ? [
    `${saved.old_a} → ${saved.new_a}`,
    saved.old_b && `${saved.old_b} → ${saved.new_b}`,
    saved.reason,
  ].filter(Boolean).join(" · ") : "";
  old.value = row?.suspected_serial || "";
  target.value = row?.correct_serial || "";
}

function renderRequests() {
  const history = filter.value === "corrected";
  const rows = requests.filter((row) => filter.value === "pending"
    ? row.status === "open" || row.status === "needs_review"
    : row.status === filter.value);
  rows.sort((a, b) => history
    ? new Date(b.resolved_at || b.created_at) - new Date(a.resolved_at || a.created_at)
    : new Date(a.created_at) - new Date(b.created_at));
  if (!rows.some((row) => row.id === selectedId)) selectedId = null;
  get("serialDateHeading").textContent = history ? "Corrected" : "Submitted";
  tableRows.replaceChildren();
  for (const request of rows) {
    const row = tableRows.insertRow();
    const date = history ? request.resolved_at : request.created_at;
    const programme = [NSMHP_ROUTES[request.route], request.wave === "t0" ? "Pre" : "Post"].filter(Boolean).join(" · ");
    for (const value of [date ? dateTime.format(new Date(date)) : "—", request.requester, programme,
      request.suspected_serial || "—", request.correct_serial, statusLabel[request.status]]) {
      row.insertCell().textContent = value;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = history ? "View" : "Review";
    button.disabled = busy;
    button.setAttribute("aria-label", `${button.textContent} request for serial ${request.correct_serial} from ${request.requester}`);
    button.setAttribute("aria-controls", details.id);
    button.setAttribute("aria-expanded", String(request.id === selectedId));
    button.addEventListener("click", () => {
      selectedId = request.id;
      for (const control of tableRows.querySelectorAll("button")) control.setAttribute("aria-expanded", String(control === button));
      select();
      get("requestDetailsTitle").focus();
    });
    row.insertCell().append(button);
  }
  table.hidden = !rows.length;
  status.textContent = rows.length ? "Times shown in Pakistan time."
    : history ? "No corrected requests." : "No requests match this status.";
  select();
}

async function load() {
  if (loading) return false;
  loading = true;
  get("refreshSerial").disabled = true;
  status.textContent = "Loading requests…";
  try {
    requests = await callPortal("des_nsmhp_serial_requests");
    renderRequests();
    return true;
  } catch (error) {
    status.textContent = error.code === "PGRST202" ? "Serial correction requires the Supabase migration." : error.message;
    return false;
  } finally {
    loading = false;
    get("refreshSerial").disabled = busy;
  }
}
function caseCard(label, item) {
  const card = document.createElement("article");
  card.className = "serial-case";
  const title = document.createElement("h3");
  title.textContent = label;
  const list = document.createElement("dl");
  for (const [key,value] of [
    ["Current serial", item.serial], ["Participant", item.participant], ["Father’s name", item.father],
    ["School", [item.school_id,item.school].filter(Boolean).join(" · ")], ["Class", item.class], ["Section", item.section],
    ["Linked Stream B", item.stream_b], ["QC decisions", item.qc], ["Error records", item.errors], ["QC batches", item.batches],
  ]) {
    const term = document.createElement("dt");
    const text = document.createElement("dd");
    term.textContent = key;
    text.textContent = value === "" || value == null ? "Not recorded" : value;
    list.append(term,text);
  }
  card.append(title,list);
  return card;
}
async function check(event) {
  event.preventDefault();
  const request = selected();
  if (busy || loading || !request) return;
  resetCheck();
  const revision = version;
  const { id } = request;
  if (old.value === target.value) { decision.textContent = "Enter a different serial."; return; }
  decision.textContent = "Checking records…";
  try {
    const match = await callPortal("des_nsmhp_serial_inspect", {request_id:id,current_serial:old.value,proposed_serial:target.value});
    if (revision !== version) return;
    if (!match.current) {
      decision.textContent = "No Stream A record was found under the current serial. Check the serial, or ask Stream A to enter the case.";
      return;
    }
    checked = { id, ...match };
    const cards = [caseCard("Case A · Stream A record",match.current)];
    if (match.collision) cards.push(caseCard("Case B · Using the proposed serial",match.collision));
    get("serialCases").replaceChildren(...cards);
    decision.textContent = match.collision
      ? "Check both case files. Enter a different correct serial for Case B to save both moves together, or mark Needs review."
      : "Check the case file and the linked records below, then save the correction.";
    apply.reset();
    get("otherSerialField").hidden = !match.collision;
    other.required = Boolean(match.collision);
    other.disabled = !match.collision;
    get("saveSerial").textContent = match.collision ? "Save both corrections" : "Save correction";
    apply.hidden = false;
  } catch (error) {
    if (revision === version) decision.textContent = error.message;
  }
}
function save(event) {
  event.preventDefault();
  if (checked) resolve("save");
}
async function resolve(action) {
  const request = selected();
  if (busy || loading || !request) return;
  busy = true;
  const buttons = [...get("serialMain").querySelectorAll("button")];
  buttons.forEach(button => { button.disabled = true; });
  filter.disabled = true;
  try {
    if (action === "hold") await callPortal("des_nsmhp_serial_hold",{request_id:request.id});
    else await callPortal("des_nsmhp_serial_apply", {
      request_id:checked.id, old_a:checked.current.serial, new_a:target.value,
      old_b:checked.collision?.serial ?? null, new_b:checked.collision ? other.value : null,
      reviewed_a:checked.current, reviewed_b:checked.collision, reason:get("serialReason").value,
    });
    request.status = action === "hold" ? "needs_review" : "corrected";
    renderRequests();
    const refreshed = await load();
    const message = action === "hold" ? "Marked Needs review." : "Correction saved.";
    status.textContent = refreshed ? message : `${message} Could not refresh the request list.`;
  } catch (error) {
    decision.textContent = error.message;
  } finally {
    busy = false;
    filter.disabled = false;
    buttons.forEach(button => { button.disabled = false; });
    for (const button of tableRows.querySelectorAll("button")) button.disabled = false;
  }
}
