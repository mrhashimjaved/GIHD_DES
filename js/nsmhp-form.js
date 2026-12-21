import { requireSession } from "./auth.js";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";
import { checkStreamA, streamARequiredMessage } from "./stream-pair.js";
import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js";

const session = await requireSession({ project: "nsmhp", roles: ["DEO"] });
const route = sessionStorage.getItem("nsmhp_route");
if (session) {
  if (!["A", "B"].includes(session.stream) || !Object.hasOwn(NSMHP_ROUTES, route)) {
    window.location.replace("select.html");
  } else {
    init();
  }
}

function init() {
  document.getElementById("routeTitle").textContent = NSMHP_ROUTES[route];
  document.getElementById("operatorContext").textContent = `${session.name} | Stream ${session.stream}`;
  document.getElementById("routeContext").textContent = route === "mmf_girls"
    ? "SEAL Domain 6 is not collected for girls."
    : route === "mmf_boys" ? "Full SEAL assessment." : "APQ involvement subscale and PSYCHLOPS Teen.";
  document.getElementById("wave").addEventListener("change", renderSections);
  document.getElementById("entryForm").addEventListener("submit", submitRecord);
  renderSections();
}

// Rebuilds the questionnaire from the route and assessment wave.
function renderSections() {
  const wave = document.getElementById("wave").value;
  const container = document.getElementById("sections");
  container.replaceChildren();
  getNsmhpSections(route, wave).forEach((section) => {
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = section.title;
    const grid = document.createElement("div");
    grid.className = "fields";
    section.fields.forEach((item) => {
      const label = document.createElement("label");
      label.textContent = item.label;
      let control;
      if (item.type === "select") {
        control = document.createElement("select");
        control.appendChild(new Option("Select response", ""));
        item.options.forEach(([value, text]) => control.appendChild(new Option(`${value} - ${text}`, value)));
        control.appendChild(new Option("222 - Unclear", "222"));
        if (route === "ease") control.appendChild(new Option("777 - Not applicable", "777"));
        control.appendChild(new Option("999 - Missing", "999"));
      } else {
        control = document.createElement("input");
        control.type = item.type;
        if (item.type === "number") control.min = "0";
      }
      control.name = item.id;
      label.appendChild(control);
      grid.appendChild(label);
    });
    fieldset.append(legend, grid);
    container.appendChild(fieldset);
  });
}

// Saves the exact wave-prefixed raw responses and numeric values for Stream A/B QC.
async function submitRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("submitBtn");
  const status = document.getElementById("status");
  const serialNo = document.getElementById("serialNo").value.trim();
  const wave = document.getElementById("wave").value;
  const sections = getNsmhpSections(route, wave);
  const payload = { Serial_No: serialNo, project: "nsmhp", route, wave, stream: session.stream, deo: session.name, deo_id: session.id };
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
    const row = { serial_no: serialNo, route, wave, stream: session.stream, deo_id: session.id, deo_name: session.name, record_data: payload, numeric_data: numericData };
    await checkStreamA("nsmhp", row);
    const { error } = await supabase.from("nsmhp_records").insert(row);
    if (error) throw error;
    form.reset();
    renderSections();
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
