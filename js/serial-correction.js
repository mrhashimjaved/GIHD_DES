import { callPortal, requireSession } from "./auth.js";
import { NSMHP_ROUTES } from "./nsmhp-fields.js";

const get = id => document.getElementById(id);
const session = await requireSession({ project: "nsmhp", roles: ["Admin", "Super User"] });
const picker = get("serialRequest");
const status = get("serialStatus");
const review = get("serialReview");
const inspect = get("inspectSerial");
const apply = get("applySerial");
const decision = get("serialDecision");
const old = get("oldSerial");
const target = get("newSerial");
const other = get("otherSerial");
let requests = [];
let checked = null;
let version = 0;
let busy = false;
if (session) {
  get("serialMain").hidden = false;
  get("refreshSerial").addEventListener("click", load);
  picker.addEventListener("change", select);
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
function selected() { return requests.find(row => row.id === picker.value); }
function select() {
  resetCheck();
  const row = selected();
  review.hidden = !row || row.status === "corrected";
  get("requestDetails").textContent = row
    ? [row.requester, NSMHP_ROUTES[row.route], row.wave === "t0" ? "Pre" : "Post", row.note,
      row.status === "corrected" ? `Corrected: ${row.resolution?.old_a} → ${row.resolution?.new_a}` : ""].filter(Boolean).join(" · ")
    : "";
  old.value = row?.suspected_serial || "";
  target.value = row?.correct_serial || "";
}
async function load() {
  const preferred = picker.value;
  status.textContent = "Loading requests…";
  try {
    requests = await callPortal("des_nsmhp_serial_requests");
    picker.replaceChildren(new Option("Select a request", ""), ...requests.map(row =>
      new Option(`${row.correct_serial} · ${row.requester} · ${row.status.replace("_", " ")}`, row.id)));
    if (requests.some(row => row.id === preferred)) picker.value = preferred;
    select();
    status.textContent = requests.length ? "" : "No serial correction requests.";
  } catch (error) {
    status.textContent = error.code === "PGRST202" ? "Serial correction requires the Supabase migration." : error.message;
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
  if (busy) return;
  resetCheck();
  const revision = version;
  const { id } = selected();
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
  if (busy || !request) return;
  busy = true;
  const buttons = [...get("serialMain").querySelectorAll("button")];
  buttons.forEach(button => { button.disabled = true; });
  picker.disabled = true;
  try {
    if (action === "hold") await callPortal("des_nsmhp_serial_hold",{request_id:request.id});
    else await callPortal("des_nsmhp_serial_apply", {
      request_id:checked.id, old_a:checked.current.serial, new_a:target.value,
      old_b:checked.collision?.serial ?? null, new_b:checked.collision ? other.value : null,
      reviewed_a:checked.current, reviewed_b:checked.collision, reason:get("serialReason").value,
    });
    await load();
    status.textContent = action === "hold" ? "Marked Needs review. The case records were not changed." : "Correction saved. Stream B and QC links moved with their case.";
  } catch (error) {
    decision.textContent = error.message;
  } finally {
    busy = false;
    picker.disabled = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}
