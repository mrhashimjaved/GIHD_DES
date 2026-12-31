import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";
import { assignmentSectionCounts, loadAssignmentCounts, sectionKey } from "./assignment-progress.js?v=cases-per-row";
import { bindGrowingText } from "./growing-text.js";
import { callPortal, logout, requireSession } from "./auth.js?v=voluntary";
import { isSupabaseConfigured, supabase } from "./supabase-client.js";
import { checkStreamA, streamARequiredMessage } from "./stream-pair.js?v=private-pair-check";
import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js?v=psychlops-urdu";
import { readScheduledEntry } from "./scheduled-entry.js?v=shared-file-details";

const session = await requireSession({ project: "nsmhp", roles: ["DEO"] });
const entryParams = new URLSearchParams(location.search);
const scheduled = readScheduledEntry(entryParams);
const route = scheduled?.route ?? sessionStorage.getItem("nsmhp_route");
const wave = scheduled?.wave ?? sessionStorage.getItem("nsmhp_wave");
const stream = scheduled?.stream ?? sessionStorage.getItem("nsmhp_stream");
const sharedFieldNames = ["School_ID", "Class_Num", "Section"];
const fieldId = (name) => `${wave}_${name}`;
const sharedControl = (name) => document.getElementById(fieldId(name));
const scheduledDefaults = scheduled ? {
  School_ID: scheduled.school, Class_Num: scheduled.grade, Section: scheduled.section, Child_gender: "",
} : null;
let sharedDetails = scheduledDefaults;
let sectionCountsRequest;
let assignedFilesRequest;
const schools = new Map(ASSIGNMENT_SCHOOLS.map((label) => [label.slice(0, label.indexOf(".")), label.slice(label.indexOf(".") + 1).trim()]));
if (session) {
  if (entryParams.get("from") === "schedule" && !scheduled) {
    window.location.replace("my-schedule.html");
  } else if (!["t0", "t1"].includes(wave) || !["A", "B"].includes(stream) || !Object.hasOwn(NSMHP_ROUTES, route)) {
    window.location.replace("select.html?view=back");
  } else {
    init();
  }
}

function init() {
  document.documentElement.dataset.nsmhpWave = wave;
  document.documentElement.dataset.entryStream = stream;
  const streamHeading = document.getElementById("streamHeading");
  streamHeading.textContent = `Stream ${stream}`;
  streamHeading.hidden = false;
  const deoName = document.getElementById("deoName");
  deoName.textContent = `DEO: ${session.name}`;
  deoName.hidden = false;
  document.getElementById("routeTitle").textContent = NSMHP_ROUTES[route];
  document.getElementById("operatorContext").textContent = `${session.name} · ${wave === "t0" ? "Pre" : "Post"}`;
  document.getElementById("routeContext").textContent = route === "mmf_girls"
    ? "SEAL Domain 6 is not collected for girls."
    : route === "mmf_boys" ? "Full SEAL assessment." : "APQ involvement subscale and PSYCHLOPS Teen.";
  const form = document.getElementById("entryForm");
  const clearButton = document.getElementById("clearBtn");
  const hasSavedValue = (control) => sharedDetails && Object.entries(sharedDetails)
    .some(([name, value]) => control.id === fieldId(name) && control.value === value);
  const hasResponses = () => [...form.querySelectorAll("input, select, textarea")]
    .some((control) => control.type !== "checkbox" && !control.disabled && !control.readOnly &&
      control.value !== "" && !hasSavedValue(control));
  document.getElementById("logoutBtn").addEventListener("click", () => {
    if (document.getElementById("submitBtn").disabled) return;
    if (hasResponses() &&
        !confirm("Logout and discard the unsaved responses?")) return;
    void logout();
  });
  bindRequiredResponses(form);
  if (stream === "B") bindSerialFlag();
  form.addEventListener("submit", submitRecord);
  document.getElementById("backToProjects").addEventListener("click", (event) => {
    if (document.getElementById("submitBtn").disabled) {
      event.preventDefault();
      return;
    }
    if (hasResponses()
      && !confirm("Return to projects and discard the unsaved responses?")) event.preventDefault();
  });
  document.querySelector('a[href="change-password.html"]').addEventListener("click", (event) => {
    if (document.getElementById("submitBtn").disabled ||
        (hasResponses() &&
         !confirm("Change password and discard the unsaved responses?"))) event.preventDefault();
  });
  clearButton.addEventListener("click", () => {
    const message = scheduled
      ? "Clear the current student’s responses and restore the details from My Schedule?"
      : "Clear the serial number and all responses on this form?";
    if (!confirm(message)) return;
    sharedDetails = scheduledDefaults;
    resetEntry(form);
    document.getElementById("status").textContent = "Form cleared.";
    document.getElementById("serialNo").focus();
  });
  clearButton.disabled = false;
  if (scheduled) {
    document.getElementById("sharedFileDetails").hidden = false;
    document.getElementById("changeFileDetails").addEventListener("click", () => sharedControl("School_ID").focus());
  }
  renderQuestions();
  bindGrowingText(form);
  const serialInput = document.getElementById("serialNo");
  serialInput.focus({ preventScroll: true });
  serialInput.select();
}

function isBlankRequired(control) {
  return control.required && !control.disabled && !control.readOnly && !control.value.trim();
}

function markMissing(control, missing) {
  if (missing) control.setAttribute("aria-invalid", "true");
  else control.removeAttribute("aria-invalid");
}

function bindRequiredResponses(form) {
  const feedback = document.getElementById("entryValidation");
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        !isBlankRequired(event.target)) return;
    event.preventDefault();
    markMissing(event.target, true);
    feedback.textContent = "Complete the highlighted field before moving on.";
  });
  function clearCompleted(event) {
    if (!isBlankRequired(event.target)) markMissing(event.target, false);
    if (!form.querySelector('[aria-invalid="true"]')) feedback.textContent = "";
  }
  form.addEventListener("input", clearCompleted);
  form.addEventListener("change", clearCompleted);
}

function validateRequiredResponses(form) {
  const required = [...form.querySelectorAll("[required]")];
  const blanks = required.filter(isBlankRequired);
  required.forEach((control) => markMissing(control, isBlankRequired(control)));
  const feedback = document.getElementById("entryValidation");
  feedback.textContent = blanks.length
    ? `Complete ${blanks.length} highlighted ${blanks.length === 1 ? "field" : "fields"} before submitting.`
    : "";
  if (!blanks.length) return form.reportValidity();
  blanks[0].focus();
  return false;
}
function resetEntry(form) {
  document.getElementById("serialFlagPanel").hidden = true;
  document.getElementById("serialFlagForm").hidden = true;
  document.getElementById("serialFlagForm").reset();
  document.getElementById("showSerialFlag").setAttribute("aria-expanded", "false");
  document.getElementById("serialFlagStatus").textContent = "";
  form.reset();
  for (const control of form.querySelectorAll("[aria-invalid]")) markMissing(control, false);
  document.getElementById("entryValidation").textContent = "";
  renderQuestions();
}

// Keep the assessment's item order while displaying all questions in one table.
function renderQuestions() {
  const questions = getNsmhpSections(route, wave).flatMap((section) => section.fields);
  const body = document.getElementById("questions");
  const observationId = `${wave}_Observations`;
  const ordered = [...questions.filter((item) => item.id !== observationId), ...questions.filter((item) => item.id === observationId)];
  body.replaceChildren(...ordered.map(renderQuestion));
  bindSectionSuggestions();
  if (sharedDetails) bindSharedDetails();
}

function bindSharedDetails() {
  for (const [name, value] of Object.entries(sharedDetails)) sharedControl(name).value = value;
  const school = sharedControl("School_ID");
  const grade = sharedControl("Class_Num");
  const section = sharedControl("Section");
  const gender = sharedControl("Child_gender");
  school.dispatchEvent(new Event("change", { bubbles: true }));

  const label = document.createElement("label");
  label.className = "file-gender-option";
  const remember = document.createElement("input");
  remember.type = "checkbox";
  remember.id = "rememberFileGender";
  remember.checked = Boolean(sharedDetails.Child_gender);
  label.append(remember, "Carry this gender forward for this file");
  gender.after(label);

  function updateSummary() {
    const genderSelected = ["1", "2"].includes(gender.value);
    remember.disabled = !genderSelected;
    const schoolLabel = school.value ? `${school.value} · ${schools.get(school.value)}` : "School not selected";
    document.getElementById("sharedFileSummary").textContent = [
      scheduled.date, schoolLabel, grade.value && `Class ${grade.value}`,
      section.value.trim() ? `Section ${section.value.trim()}` : "Section not entered",
    ].filter(Boolean).join(" · ");
    document.getElementById("sharedGenderSummary").textContent = remember.checked && genderSelected
      ? `Gender carried forward: ${gender.value === "1" ? "Boy" : "Girl"}.`
      : "Gender will clear after each save unless you confirm it in the Child gender field.";
  }

  function changeLocation() {
    if (remember.checked) gender.value = "";
    remember.checked = false;
    updateSummary();
  }

  for (const control of [school, grade]) {
    control.addEventListener("change", () => {
      section.value = "";
      changeLocation();
    });
  }
  section.addEventListener("input", changeLocation);
  gender.addEventListener("change", () => {
    remember.checked = false;
    updateSummary();
  });
  remember.addEventListener("change", updateSummary);
  updateSummary();
}

function finishSave(form, payload) {
  if (sharedDetails) {
    const gender = payload[fieldId("Child_gender")];
    const keepGender = document.getElementById("rememberFileGender").checked &&
      sharedControl("Child_gender").value === gender && ["1", "2"].includes(gender) &&
      sharedFieldNames.every((name) => sharedControl(name).value.trim() === payload[fieldId(name)]);
    sharedDetails = Object.fromEntries(sharedFieldNames.map((name) => [name, payload[fieldId(name)]]));
    sharedDetails.Child_gender = keepGender ? gender : "";
  }
  resetEntry(form);
  document.getElementById("serialNo").focus();
}

function bindSectionSuggestions() {
  const school = document.getElementById(`${wave}_School_ID`);
  const grade = document.getElementById(`${wave}_Class_Num`);
  const section = document.getElementById(`${wave}_Section`);
  const suggestions = document.createElement("div");
  suggestions.className = "section-suggestions";
  suggestions.setAttribute("role", "group");
  suggestions.setAttribute("aria-label", "Assessment Log section suggestions");
  suggestions.hidden = true;
  const status = document.createElement("small");
  status.className = "case-meta";
  status.setAttribute("role", "status");
  grade.after(suggestions, status);
  let revision = 0;

  async function update() {
    const current = ++revision;
    suggestions.hidden = true;
    suggestions.replaceChildren();
    status.textContent = "";
    if (!school.value || !grade.value) return;

    status.textContent = "Checking section suggestions…";
    const assessmentWave = wave === "t0" ? "Pre" : "Post";
    sectionCountsRequest ??= loadAssignmentCounts("nsmhp", { ownProgress: true }).catch(() => {
      sectionCountsRequest = undefined;
      return null;
    });
    assignedFilesRequest ??= callPortal("des_my_progress").catch(() => {
      assignedFilesRequest = undefined;
      return null;
    });
    const [counts, progress] = await Promise.all([sectionCountsRequest, assignedFilesRequest]);
    if (current !== revision || !suggestions.isConnected) return;

    const normalize = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    const schoolId = normalize(school.value);
    const schoolName = normalize(schools.get(school.value));
    const assignedLocations = (progress || [])
      .filter((row) => row.project === "nsmhp" && row.assessment_wave === assessmentWave && row.stream === stream)
      .flatMap((row) => row.files)
      .flatMap((file) => file.sections);
    const assignedSchool = assignedLocations.filter((row) => {
      const location = normalize(row.school);
      return location === schoolId || location === schoolName || location.startsWith(schoolId + ".");
    });
    const assigned = new Set(assignedSchool
      .filter((row) => normalize(row.class).replace(/^class\s*/, "") === grade.value)
      .map((row) => sectionKey(row.section)));
    const logSections = (counts ? assignmentSectionCounts(counts, school.value, grade.value, assessmentWave) : [])
      .map((row) => row.section);
    const matchingLogSections = progress ? logSections.filter((value) => assigned.has(value)) : logSections;
    const matches = matchingLogSections.length ? matchingLogSections : [...assigned];
    if (matches.length) {
      status.textContent = "";
    } else if (!progress) {
      status.textContent = "We couldn’t check your assignments. Check My Schedule before continuing.";
    } else if (!assignedSchool.length) {
      status.textContent = `${school.value} · ${schools.get(school.value)} is not one of your assigned schools for ${assessmentWave}, Stream ${stream}. Select an assigned school or check My Schedule.`;
    } else {
      status.textContent = `Class ${grade.value} at ${school.value} is not among your assigned classes for ${assessmentWave}, Stream ${stream}. Select an assigned class or check My Schedule.`;
    }
    for (const suggestedSection of matches) {
      const value = suggestedSection ? suggestedSection.toUpperCase() : "One Section Only";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = suggestedSection ? `Section ${value}` : value;
      button.addEventListener("click", () => {
        section.value = value;
        section.dispatchEvent(new Event("input", { bubbles: true }));
        section.focus();
      });
      suggestions.append(button);
    }
    suggestions.hidden = !matches.length;
  }

  school.addEventListener("change", update);
  grade.addEventListener("change", update);
}

function renderQuestion(item) {
  const row = document.createElement("tr");
  const question = document.createElement("th");
  question.scope = "row";
  const label = document.createElement("label");
  label.htmlFor = item.id;
  const number = item.id.match(/_APQ_0?(\d+a?)$/)?.[1] || item.id.match(/_Psy_Q(\d+[a-z]?)$/)?.[1];
  label.textContent = item.id === `${wave}_DOE` ? "Data Entry Operator"
    : number ? `${number}. ${item.label}` : item.label;
  question.append(label);
  row.append(question);

  let control;
  if (item.id === `${wave}_DOE`) {
    control = document.createElement("input");
    control.value = session.name;
    control.disabled = true;
  } else if (item.id === `${wave}_Class_Num`) {
    if (route === "ease") {
      control = document.createElement("input");
      control.value = "8";
      control.disabled = true;
    } else {
      control = document.createElement("select");
      control.append(new Option("Select class", ""), new Option("6", "6"), new Option("7", "7"));
    }
  } else if (item.id === `${wave}_School_ID`) {
    control = document.createElement("select");
    control.append(new Option("Select School ID", ""), ...[...schools.keys()].map((code) => new Option(code, code)));
    control.addEventListener("change", () => {
      document.getElementById(`${wave}_School_Name`).value = schools.get(control.value) || "";
    });
  } else if (item.id === `${wave}_School_Name`) {
    control = document.createElement("input");
    control.readOnly = true;
    control.tabIndex = -1;
  } else if (item.type === "select") {
    control = document.createElement("select");
    control.appendChild(new Option("Select response", ""));
    for (const [value, english, urdu] of item.options) {
      const label = urdu ? `${english} (${urdu})` : english;
      control.append(new Option(`${value} - ${label}`, value));
    }
    control.appendChild(new Option("222 - Unclear", "222"));
    if (route === "ease") control.appendChild(new Option("777 - Not applicable", "777"));
    control.appendChild(new Option("999 - Missing", "999"));
    bindResponseKeys(control);
  } else if (item.type === "text") {
    control = document.createElement("textarea");
    control.className = "growing-text";
    control.rows = 1;
  } else {
    control = document.createElement("input");
    control.type = item.type;
    if (item.type === "number") control.min = "0";
  }
  control.id = item.id;
  control.name = item.id;
  control.required = !control.disabled && !control.readOnly && item.id !== `${wave}_Observations`;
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

// Saves wave-prefixed responses and numeric values for Stream A/B QC.
async function submitRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("submitBtn");
  const clearButton = document.getElementById("clearBtn");
  if (button.disabled || !validateRequiredResponses(form)) return;
  const status = document.getElementById("status");
  const serialNo = document.getElementById("serialNo").value.trim();
  const sections = getNsmhpSections(route, wave);
  const payload = { Serial_No: serialNo, project: "nsmhp", route, wave, stream, deo: session.name, deo_id: session.id };
  const numericData = {};
  sections.flatMap((section) => section.fields).forEach((item) => {
    const control = form.elements.namedItem(item.id);
    window.normalizeDesName(control);
    const value = item.id === `${wave}_DOE` ? session.name : control.value.trim();
    payload[item.id] = value;
    // Post class is new metadata. Older Post entries have no comparable numeric field.
    if (item.id !== "t1_Class_Num" && (item.type === "number" || item.type === "select") && value !== "") {
      numericData[item.id] = Number(value);
    }
  });
  const validClasses = route === "ease" ? ["8"] : ["6", "7"];
  if (!validClasses.includes(payload[`${wave}_Class_Num`])) {
    status.textContent = "Select a class for this programme.";
    return;
  }
  payload[`${wave}_Class_Section`] = [payload[`${wave}_Class_Num`], payload[`${wave}_Section`]].filter(Boolean).join("-");
  const expectedGender = route === "mmf_boys" ? "1" : route === "mmf_girls" ? "2" : null;
  if (expectedGender && payload[`${wave}_Child_gender`] !== expectedGender) {
    status.textContent = `Select ${expectedGender === "1" ? "Boy" : "Girl"} for this route.`;
    return;
  }
  button.disabled = true;
  clearButton.disabled = true;
  status.textContent = "Saving...";
  try {
    if (!isSupabaseConfigured) throw new Error("Supabase is not configured.");
    const row = { serial_no: serialNo, route, wave, stream, deo_id: session.id, deo_name: session.name, record_data: payload, numeric_data: numericData };
    const testSaved = await callPortal("des_save_test_submission", { selected_project: "nsmhp", submission: row });
    if (testSaved) {
      finishSave(form, payload);
      status.textContent = "Test entry saved. It is excluded from live reporting.";
      return;
    }
    await checkStreamA("nsmhp", row);
    const { error } = await supabase.from("nsmhp_records").insert(row);
    if (error) throw error;
    finishSave(form, payload);
    status.textContent = "Record submitted to server successfully";
  } catch (error) {
    if (error.details === "DES_STREAM_A_REQUIRED") {
      status.textContent = streamARequiredMessage("nsmhp");
      document.getElementById("serialFlagPanel").hidden = false;
    } else if (error.details === "DES_TEST_STREAM_A_REQUIRED") {
      status.textContent = "Save Stream A in test mode for this serial, programme and wave before submitting test Stream B.";
    } else if (error.code === "23505") {
      status.textContent = "An entry already exists for this serial, programme, wave and stream. The saved entry is unchanged. Check the selected details. If the existing entry needs correction, contact your QC reviewer.";
    } else {
      status.textContent = error.message;
    }
    if (error.code === "42P01" || error.code === "PGRST205") document.getElementById("schemaNotice").hidden = false;
  } finally {
    button.disabled = false;
    clearButton.disabled = false;
  }
}

function bindSerialFlag() {
  const flag = document.getElementById("serialFlagForm");
  const open = document.getElementById("showSerialFlag");
  const correct = document.getElementById("flagCorrect");
  const feedback = document.getElementById("serialFlagStatus");
  open.addEventListener("click", () => {
    flag.hidden = !flag.hidden;
    open.setAttribute("aria-expanded", String(!flag.hidden));
    if (!flag.hidden) {
      correct.value = document.getElementById("serialNo").value.trim();
      correct.focus();
    }
  });
  flag.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = flag.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await callPortal("des_nsmhp_flag_serial", {
        selected_route:route, selected_wave:wave, correct:correct.value.trim(),
        suspected:document.getElementById("flagSuspected").value.trim(),
        explanation:document.getElementById("flagExplanation").value.trim(),
      });
      flag.hidden = true;
      open.setAttribute("aria-expanded", "false");
      feedback.textContent = "Request registered. Your responses remain on this form.";
    } catch (error) {
      feedback.textContent = error.code === "PGRST202" ? "Serial flags require the Supabase migration." : error.message;
    } finally { button.disabled = false; }
  });
}
