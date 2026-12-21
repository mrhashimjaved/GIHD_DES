import { requireSession } from "./auth.js";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";
import { checkStreamA, streamARequiredMessage } from "./stream-pair.js";
import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js";

const session = await requireSession({ project: "nsmhp", roles: ["DEO"] });
const route = sessionStorage.getItem("nsmhp_route");
const wave = sessionStorage.getItem("nsmhp_wave");
const stream = sessionStorage.getItem("nsmhp_stream");
let hasUnsavedInput = false;
if (session) {
  if (!["t0", "t1"].includes(wave) || !["A", "B"].includes(stream) || !Object.hasOwn(NSMHP_ROUTES, route)) {
    window.location.replace("select.html?view=entry-steps");
  } else {
    init();
  }
}

function init() {
  document.documentElement.dataset.nsmhpWave = wave;
  document.getElementById("routeTitle").textContent = NSMHP_ROUTES[route];
  document.getElementById("operatorContext").textContent = `${session.name} · ${wave === "t0" ? "Pre" : "Post"} · Stream ${stream}`;
  document.getElementById("routeContext").textContent = route === "mmf_girls"
    ? "SEAL Domain 6 is not collected for girls."
    : route === "mmf_boys" ? "Full SEAL assessment." : "APQ involvement subscale and PSYCHLOPS Teen.";
  document.querySelectorAll("[data-wave]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.wave === wave));
    button.addEventListener("click", () => {
      if (button.dataset.wave === wave || document.getElementById("submitBtn").disabled) return;
      if (hasUnsavedInput && !confirm("Changing assessment wave will discard the unsaved responses on this page. Continue?")) return;
      sessionStorage.setItem("nsmhp_wave", button.dataset.wave);
      sessionStorage.removeItem("nsmhp_stream");
      window.location.replace("select.html?view=entry-steps");
    });
  });
  const form = document.getElementById("entryForm");
  form.addEventListener("input", () => { hasUnsavedInput = true; });
  form.addEventListener("submit", submitRecord);
  renderQuestions();
}

// Keep the assessment's item order while displaying all questions in one table.
function renderQuestions() {
  const questions = getNsmhpSections(route, wave).flatMap((section) => section.fields);
  const body = document.getElementById("questions");
  body.replaceChildren(...questions.map(renderQuestion));
}

function renderQuestion(item) {
  const row = document.createElement("tr");
  const question = document.createElement("th");
  question.scope = "row";
  const label = document.createElement("label");
  label.htmlFor = item.id;
  label.textContent = item.label;
  question.append(label);
  row.append(question);

  let control;
  if (item.type === "select") {
    control = document.createElement("select");
    control.appendChild(new Option("Select response", ""));
    item.options.forEach(([value, text]) => control.appendChild(new Option(`${value} - ${text}`, value)));
    control.appendChild(new Option("222 - Unclear", "222"));
    if (route === "ease") control.appendChild(new Option("777 - Not applicable", "777"));
    control.appendChild(new Option("999 - Missing", "999"));
    bindResponseKeys(control);
  } else {
    control = document.createElement("input");
    control.type = item.type;
    if (item.type === "number") control.min = "0";
  }
  control.id = item.id;
  control.name = item.id;
  row.insertCell().append(control);
  return row;
}

// Use exact option values instead of the browser's label-prefix search.
function bindResponseKeys(select) {
  const sequenceWindowMs = 750;
  const codes = Array.from(select.options, (option) => option.value).filter(Boolean);
  let digits = "";
  let lastKeyTime = 0;

  const reset = () => { digits = ""; };
  select.addEventListener("blur", reset);
  select.addEventListener("pointerdown", reset);
  select.addEventListener("keydown", (event) => {
    if (!/^\d$/.test(event.key) || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
      reset();
      return;
    }
    event.preventDefault();
    if (event.repeat) return;

    const now = performance.now();
    const next = now - lastKeyTime < sequenceWindowMs ? digits + event.key : event.key;
    digits = codes.some((code) => code.startsWith(next)) ? next : event.key;
    lastKeyTime = now;
    if (!codes.includes(digits) || select.value === digits) return;

    select.value = digits;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

// Saves the exact wave-prefixed raw responses and numeric values for Stream A/B QC.
async function submitRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("submitBtn");
  const status = document.getElementById("status");
  const serialNo = document.getElementById("serialNo").value.trim();
  const sections = getNsmhpSections(route, wave);
  const payload = { Serial_No: serialNo, project: "nsmhp", route, wave, stream, deo: session.name, deo_id: session.id };
  const numericData = {};
  sections.flatMap((section) => section.fields).forEach((item) => {
    const value = form.elements.namedItem(item.id).value.trim();
    payload[item.id] = value;
    if ((item.type === "number" || item.type === "select") && value !== "") numericData[item.id] = Number(value);
  });
  const expectedGender = route === "mmf_boys" ? "1" : route === "mmf_girls" ? "2" : null;
  if (expectedGender && payload[`${wave}_Child_gender`] !== expectedGender) {
    status.textContent = `Select ${expectedGender === "1" ? "Boy" : "Girl"} for this route.`;
    return;
  }
  button.disabled = true;
  status.textContent = "Saving...";
  try {
    if (!isSupabaseConfigured) throw new Error("Supabase is not configured.");
    const row = { serial_no: serialNo, route, wave, stream, deo_id: session.id, deo_name: session.name, record_data: payload, numeric_data: numericData };
    await checkStreamA("nsmhp", row);
    const { error } = await supabase.from("nsmhp_records").insert(row);
    if (error) throw error;
    form.reset();
    hasUnsavedInput = false;
    renderQuestions();
    status.textContent = "Record saved to Supabase.";
  } catch (error) {
    if (error.details === "DES_STREAM_A_REQUIRED") {
      status.textContent = streamARequiredMessage("nsmhp");
    } else if (error.code === "23505") {
      status.textContent = "This serial number already exists for this route, wave, and stream.";
    } else {
      status.textContent = error.message;
    }
    if (error.code === "42P01" || error.code === "PGRST205") document.getElementById("schemaNotice").hidden = false;
  } finally {
    button.disabled = false;
  }
}
