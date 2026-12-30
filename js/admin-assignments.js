import { callPortal, PROJECTS } from "./auth.js?v=usual-imp";
import { ASSIGNMENT_SCHOOLS } from "./assignment-schools.js";
import { assignmentRowTotal, assignmentSectionCounts, loadAssignmentCounts, sectionKey } from "./assignment-progress.js?v=cases-per-row";

import { bindDateShortcuts, formatDate, portalDate } from "./date-shortcuts.js?v=activity-range";
import { bindRangeCalendar } from "./date-range-calendar.js";

function rangeError({ start, end }) {
  if (!start || !end) return "Choose a start date and an end date.";
  return end < start ? "End date must be on or after the start date." : "";
}

export function initAssignments(session) {
  const usersView = document.getElementById("usersView");
  const view = document.getElementById("assignmentsView");
  const usersTab = document.getElementById("usersTab");
  const assignmentsTab = document.getElementById("assignmentsTab");
  const project = document.getElementById("assignmentProject");
  const getProject = () => project.querySelector("input:checked")?.value || "";
  const qcAssignmentLink = document.getElementById("qcAssignmentLink");
  const deo = document.getElementById("assignmentDeo");
  const count = document.getElementById("assignmentCount");
  const rows = document.getElementById("assignmentRows");
  const form = document.getElementById("assignmentForm");
  const status = document.getElementById("assignmentsStatus");
  const feedback = document.getElementById("assignmentMessage");
  const list = document.getElementById("assignmentList");
  const date = document.getElementById("assignmentDate");
  const wave = form.elements.assignmentWave;
  const stream = form.elements.assignmentStream;
  const waveField = document.getElementById("assignmentWaveField");
  const manualTotal = document.getElementById("assignmentManualTotal");
  const rowTotal = document.getElementById("assignmentRowTotal");
  const editor = document.getElementById("assignmentEditor");
  const history = document.getElementById("assignmentHistory");
  const historyBasis = document.getElementById("assignmentHistoryBasis");
  const historyControls = Object.fromEntries(["Project", "Deo", "School", "Wave", "Stream", "State"].map((key) =>
    [key.toLowerCase(), document.getElementById(`assignmentHistory${key}`)]));
  const projects = Object.keys(PROJECTS).filter((key) => session.projects.includes(key));
  const save = form.querySelector("[type=submit]");
  const cancel = document.getElementById("cancelAssignment");
  const historyView = "#assignments-history";
  const schedule = document.getElementById("assignmentSchedule");
  const scheduleDate = document.getElementById("scheduleDate");
  const scheduleStatus = document.getElementById("scheduleStatus");
  const scheduleTable = document.getElementById("scheduleTable");
  const scheduleRows = document.getElementById("scheduleRows");
  const scheduleView = "#assignments-schedule";
  let scheduleRequest = 0;
  let assignmentRequest = 0;
  let historyRequest = 0;
  const scheduleRange = bindDateShortcuts(scheduleDate, document.getElementById("adminScheduleShortcuts"), loadSchedule, {
    endInput: document.getElementById("scheduleEndDate"),
  });
  const historyRange = bindRangeCalendar(document.getElementById("assignmentHistoryCalendar"),
    document.getElementById("assignmentHistoryRange"), renderList);
  for (const control of [historyBasis, ...Object.values(historyControls)]) control.addEventListener("change", renderList);
  historyControls.project.append(...projects.map((key) => new Option(PROJECTS[key], key)));
  document.getElementById("clearAssignmentHistoryFilters").addEventListener("click", () => {
    Object.values(historyControls).forEach((control) => { control.value = ""; });
    historyBasis.value = "created";
    historyRange.clear();
  });
  let accounts = [];
  let assignments = null;
  const schools = ASSIGNMENT_SCHOOLS;
  let editing = null;
  let editingDeo = "";
  let sheetRequest;
  const sheetNotices = new WeakMap();
  const totalSource = document.getElementById("assignmentTotalSource");
  function updateTotal() {
    const total = assignmentRowTotal(readRows());
    rowTotal.value = total ?? "";
    const override = manualTotal.value === "" ? null : Number(manualTotal.value);
    totalSource.textContent = override !== null
      ? (total !== null && override !== total
        ? `Using manual total of ${override} instead of row total of ${total}.`
        : `Using manual total of ${override}.`)
      : (total === null ? "Enter Cases on every row to calculate the total." : "Using the sum of the row counts.");
  }
  manualTotal.addEventListener("input", updateTotal);

  function showCaseSource(cases) {
    cases.parentElement.querySelector("small").textContent = cases.value === "" ? ""
      : cases.dataset.source === "assessment_log" ? "Assessment Log · Students Present" : "Manually entered";
  }

  async function showSheetSections(row, resetCount = false) {
    const notice = row.querySelector(".assignment-sheet-notice");
    const cases = row.querySelector(".assignment-cases");
    if (resetCount) {
      cases.value = "";
      delete cases.dataset.source;
      showCaseSource(cases);
      updateTotal();
    }
    const { school, class: className, section } = readRow(row);
    const selectedWave = wave.value;
    const key = {};
    sheetNotices.set(row, key);
    notice.hidden = getProject() !== "nsmhp" || !school || !className || !selectedWave;
    if (notice.hidden) return;
    notice.textContent = "Checking the private log sheet…";
    try {
      sheetRequest ??= loadAssignmentCounts("nsmhp").catch((error) => {
        sheetRequest = undefined;
        throw error;
      });
      const counts = await sheetRequest;
      if (sheetNotices.get(row) !== key || !row.isConnected) return;
      const matches = assignmentSectionCounts(counts, school, className, selectedWave);
      const named = matches.filter(({ section }) => section);
      const heading = named.length > 1 ? "Multiple sections in the log sheet"
        : named.length === 1 ? "Section listed in the log sheet" : "Only one section in the log sheet";
      if (!matches.length) {
        notice.textContent = "No separate totals found for this school, class and assessment wave. If the log combines classes, enter the file total manually.";
        return;
      }
      const keySection = sectionKey(section);
      const exact = matches.find((item) => item.section === keySection);
      const title = document.createElement("strong");
      title.textContent = exact && keySection ? `Students Present (${selectedWave})`
        : `${heading} · Students Present (${selectedWave})`;
      const matchesList = document.createElement("ul");
      const shown = exact && keySection ? [exact] : matches;
      for (const { section, count, totals, sourcesByTotal } of shown.sort((a, b) => a.section.localeCompare(b.section))) {
        const item = document.createElement("li");
        const label = section ? "Section " + section.toUpperCase() : "One Section Only";
        const values = (totals || [count]).map((value) => {
          const sources = [...new Set(sourcesByTotal.get(value))];
          return sources.length ? `${value} (${sources.join("; ")})` : String(value);
        });
        item.textContent = `${label}: ${values.join(" or ")}`;
        matchesList.append(item);
      }
      notice.replaceChildren(title, matchesList);
      const clearMatch = (keySection || matches.length === 1)
        && Number.isSafeInteger(exact?.count) && exact.count <= 100000;
      if (clearMatch && cases.value === "" && !cases.dataset.source) {
        cases.value = exact.count;
        cases.dataset.source = "assessment_log";
        showCaseSource(cases);
        updateTotal();
      } else if (!clearMatch) {
        notice.append("No single count matches this row. Enter Cases manually if known.");
      }
    } catch {
      if (sheetNotices.get(row) === key) notice.textContent = "Could not read the private log sheet. You can enter the file total manually.";
    }
  }

  for (const [key, name] of Object.entries(PROJECTS)) {
    if (!session.projects.includes(key)) continue;
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "assignmentProject";
    radio.value = key;
    const text = document.createElement("span");
    text.textContent = name;
    label.append(radio, text);
    project.append(label);
  }
  if (!getProject()) {
    status.textContent = "No project is assigned to this Admin account.";
  }

  function show() {
    const active = location.hash;
    const showingSchedule = active === scheduleView;
    const showingHistory = active === historyView;
    const showingEditor = active === "#assignments";
    const selected = showingEditor || showingHistory || showingSchedule;
    const [title, context] = showingSchedule ? ["Case-file schedule", "DEO assignments by file date"]
      : showingHistory ? ["Assigned case files", "Assignment history by project and date range"]
        : showingEditor ? ["Case-file assignments", "Assign assessment files to DEOs"]
          : ["Manage users", "Portal accounts and access"];
    document.getElementById("adminPageTitle").textContent = title;
    document.getElementById("adminPageContext").textContent = context;
    document.title = `${title} | GIHD Data Entry`;
    usersView.hidden = selected;
    view.hidden = !selected;
    editor.hidden = !showingEditor;
    history.hidden = !showingHistory;
    schedule.hidden = !showingSchedule;
    status.hidden = showingSchedule;
    document.getElementById("assignmentProjectToolbar").hidden = !showingEditor;
    for (const [id, visible] of [
      ["assignmentViewLink", showingEditor], ["historyViewLink", showingHistory], ["scheduleViewLink", showingSchedule],
    ]) document.getElementById(id).setAttribute("aria-current", visible ? "page" : "false");
    usersTab?.setAttribute("aria-current", selected ? "false" : "page");
    assignmentsTab?.setAttribute("aria-current", selected ? "page" : "false");
    if (showingSchedule) loadSchedule();
    else if (showingHistory) loadHistory();
    else if (showingEditor && getProject()) load();
    else if (showingEditor) status.textContent = projects.length ? "Select a project to continue." : "No project is assigned to this Admin account.";
  }
  async function loadSchedule() {
    const request = ++scheduleRequest;
    const range = scheduleRange();
    const dateError = rangeError(range);
    scheduleRows.replaceChildren();
    scheduleTable.hidden = true;
    if (dateError || !projects.length) {
      scheduleStatus.textContent = dateError || "No projects are assigned to this account.";
      return;
    }
    scheduleStatus.textContent = "Loading the schedule…";
    try {
      const files = (await Promise.all(projects.map((key) =>
        callPortal("des_case_file_list", { selected_project: key })))).flat();
      if (request !== scheduleRequest || location.hash !== scheduleView) return;
      const matching = files.filter((file) => file.active && file.assigned_date >= range.start && file.assigned_date <= range.end)
        .sort((a, b) => a.assigned_date.localeCompare(b.assigned_date)
          || a.deo_name.localeCompare(b.deo_name) || a.project.localeCompare(b.project));
      for (const file of matching) {
        const row = scheduleRows.insertRow();
        for (const value of [formatDate(file.assigned_date), file.deo_name, PROJECTS[file.project], file.assessment_wave || "—",
          file.assigned_stream ? `Stream ${file.assigned_stream}` : "—"]) row.insertCell().textContent = value;
        const classes = document.createElement("ul");
        for (const item of file.sections) {
          const entry = document.createElement("li");
          entry.textContent = `${item.school} · Class ${item.class}${item.section ? ` · Section ${item.section}` : ""}`;
          classes.append(entry);
        }
        row.insertCell().append(classes);
      }
      scheduleTable.hidden = !matching.length;
      scheduleStatus.textContent = matching.length
        ? `${matching.length} active ${matching.length === 1 ? "assignment" : "assignments"} for the selected dates.`
        : "No active assignments for the selected dates.";
    } catch {
      if (request === scheduleRequest && location.hash === scheduleView) scheduleStatus.textContent = "Could not load the schedule. Try selecting the dates again.";
    }
  }
  function projectChanged() {
    const selectedProject = getProject();
    const query = selectedProject ? `?project=${encodeURIComponent(selectedProject)}` : "";
    qcAssignmentLink.href = `qc-readiness.html${query}#qc-assignment`;
    waveField.hidden = selectedProject !== "nsmhp";
    waveField.disabled = waveField.hidden;
    for (const option of wave) option.required = !waveField.hidden;
    if (waveField.hidden) wave.value = "";
    document.getElementById("assignmentLogHelp").hidden = selectedProject !== "nsmhp";
  }
  projectChanged();
  window.addEventListener("hashchange", show);
  show();

  async function load() {
    const selectedProject = getProject();
    if (!selectedProject) return;
    const request = ++assignmentRequest;
    status.textContent = "Loading assignments…";
    try {
      const allUsers = await callPortal("des_admin_users");
      if (request !== assignmentRequest || getProject() !== selectedProject || location.hash !== "#assignments") return;
      accounts = allUsers.filter((user) => user.active && user.role === "DEO" && user.projects.includes(selectedProject));
      const selectedDeo = editingDeo || deo.value;
      editingDeo = "";
      deo.replaceChildren(new Option("Select DEO", ""), ...accounts.map((user) => new Option(user.name, user.id)));
      if (accounts.some((user) => user.id === selectedDeo)) deo.value = selectedDeo;
      renderSteps();
      status.textContent = accounts.length ? "" : "No active DEOs are available for this project.";
    } catch (error) {
      if (request !== assignmentRequest || location.hash !== "#assignments") return;
      status.textContent = error.code === "PGRST202" || error.code === "42P01"
        ? "Case-file assignments need the Supabase assignment migration."
        : error.message;
    }
  }

  async function loadHistory() {
    const request = ++historyRequest;
    assignments = null;
    list.replaceChildren();
    if (!projects.length) {
      status.textContent = "No projects are assigned to this account.";
      return;
    }
    status.textContent = "Loading assigned files…";
    try {
      const files = (await Promise.all(projects.map((key) =>
        callPortal("des_case_file_list", { selected_project: key })))).flat();
      if (request !== historyRequest || location.hash !== historyView) return;
      assignments = files;
      const people = new Map(files.map((file) => [file.deo_id, file.deo_name]));
      const locations = new Map(files.flatMap((file) => file.sections.map(({ school }) => [school, school])));
      for (const [control, options, label] of [[historyControls.deo, people, "All DEOs"],
        [historyControls.school, locations, "All schools"]]) {
        const previous = control.value;
        control.replaceChildren(new Option(label, ""), ...[...options].sort((a, b) => a[1].localeCompare(b[1]))
          .map(([value, name]) => new Option(name, value)));
        control.value = options.has(previous) ? previous : "";
      }
      renderList();
    } catch {
      if (request === historyRequest && location.hash === historyView) status.textContent = "Could not load assigned files. Refresh to try again.";
    }
  }

  function renderSteps() {
    const selectedProject = getProject();
    const needsWave = selectedProject === "nsmhp";
    const streamOpen = Boolean(selectedProject && (!needsWave || wave.value));
    const detailsOpen = streamOpen && Boolean(stream.value);
    const deoOpen = detailsOpen && Boolean(date.value) && date.validity.valid;
    const rowsOpen = deoOpen && Boolean(deo.value);
    let complete = rowsOpen && count.validity.valid && rows.children.length === Number(count.value);
    function showStep(id, visible) { document.getElementById(id).hidden = !visible; }
    showStep("assignmentWaveStep", needsWave);
    showStep("assignmentStreamStep", streamOpen);
    showStep("assignmentDetailsStep", detailsOpen);
    showStep("assignmentDeoField", deoOpen);
    showStep("assignmentRowsStep", rowsOpen);
    rows.hidden = !complete;
    for (const row of rows.children) {
      const school = row.querySelector(".assignment-school");
      const grade = row.querySelector(".assignment-class");
      row.hidden = !complete;
      grade.parentElement.hidden = !school.value;
      for (const selector of [".assignment-section", ".assignment-cases"]) {
        row.querySelector(selector).parentElement.hidden = !school.value || !grade.value;
      }
      complete = complete && Boolean(school.value && grade.value);
    }
    showStep("assignmentTotalsStep", complete);
    save.disabled = !complete || project.disabled;
    return complete;
  }

  function resetEditor() {
    editing = null;
    editingDeo = "";
    form.reset();
    date.value = portalDate();
    document.getElementById("assignmentFormTitle").textContent = "Assign a case file";
    feedback.textContent = "";
    form.hidden = !getProject();
    renderRows([]);
  }
  function field(label, control) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    wrapper.append(control);
    return wrapper;
  }
  function renderRows(values = readRows()) {
    const total = Math.min(20, Math.max(1, Number(count.value) || 1));
    count.value = total;
    rows.replaceChildren();
    for (let index = 0; index < total; index++) {
      const value = values[index] || {};
      const row = document.createElement("div");
      row.className = "assignment-row";
      const title = document.createElement("strong"); title.textContent = `Row ${index + 1}`;
      const school = document.createElement("select"); school.className = "assignment-school"; school.required = true;
      school.append(new Option("Select school", ""), ...schools.map((item) => new Option(item, item)));
      school.value = value.school || "";
      const classSelect = document.createElement("select"); classSelect.className = "assignment-class"; classSelect.required = true;
      classSelect.append(new Option("Select class", ""), ...["6", "7", "8"].map((item) => new Option(item, item)));
      classSelect.value = value.class || "";
      const section = document.createElement("input"); section.className = "assignment-section";
      section.maxLength = 40; section.value = value.section || ""; section.placeholder = "Leave blank if none";
      const cases = document.createElement("input");
      cases.className = "assignment-cases";
      cases.type = "number"; cases.min = "0"; cases.max = "100000"; cases.step = "1";
      cases.value = value.cases ?? "";
      if (value.cases_source) cases.dataset.source = value.cases_source;
      const caseField = field("Cases", cases);
      caseField.append(document.createElement("small"));
      const notice = document.createElement("div");
      notice.className = "banner assignment-sheet-notice";
      notice.setAttribute("role", "status");
      row.append(title, field("School", school), field("Class", classSelect), field("Section (optional)", section), caseField, notice);
      rows.append(row);
      for (const control of [school, classSelect]) {
        control.addEventListener("change", () => {
          if (control === school && !school.value) classSelect.value = "";
          renderSteps();
          showSheetSections(row, true);
        });
      }
      section.addEventListener("change", () => showSheetSections(row, true));
      cases.addEventListener("input", () => {
        cases.dataset.source = "manual";
        showCaseSource(cases);
        updateTotal();
      });
      showCaseSource(cases);
      showSheetSections(row);
    }
    updateTotal();
    renderSteps();
  }
  function readRow(row) {
    const cases = row.querySelector(".assignment-cases");
    return {
      school: row.querySelector(".assignment-school").value,
      class: row.querySelector(".assignment-class").value,
      section: row.querySelector(".assignment-section").value.trim(),
      cases: cases.value === "" ? null : cases.valueAsNumber,
      cases_source: cases.dataset.source || null,
    };
  }
  function readRows() {
    return [...rows.children].map(readRow);
  }
  waveField.addEventListener("change", () => {
    for (const row of rows.children) showSheetSections(row, true);
  });
  form.addEventListener("change", renderSteps);
  count.addEventListener("input", renderSteps);
  count.addEventListener("change", () => {
    if (count.validity.valid) renderRows();
    else renderSteps();
  });
  project.addEventListener("change", () => {
    projectChanged();
    list.replaceChildren();
    deo.replaceChildren(new Option("Select DEO", ""));
    resetEditor();
    show();
  });
  cancel.addEventListener("click", () => {
    resetEditor();
    project.querySelector("input:checked")?.focus();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (project.disabled || !renderSteps() || !form.reportValidity()) return;
    const sections = readRows().map((row) => ({ ...row, cases_source: row.cases === null ? null : row.cases_source }));
    if (sections.some((item) => !item.school || !item.class)) {
      feedback.textContent = "Complete the school and class on each row."; return;
    }
    const total = assignmentRowTotal(sections);
    if (total > 100000 || (total === null && !manualTotal.value && getProject() === "gihd")) {
      feedback.textContent = total > 100000 ? "The sum of row counts must be 100,000 or less."
        : "Enter Cases on every row or provide a manual file total.";
      return;
    }
    save.disabled = true;
    project.disabled = true;
    cancel.disabled = true;
    feedback.textContent = "Saving assignment…";
    try {
      await callPortal("des_case_file_save", { file_id: editing, selected_project: getProject(),
        assignment_date: date.value, assigned_deo: deo.value, assignment_sections: sections,
        selected_wave: wave.value || null, selected_stream: stream.value,
        total_override: manualTotal.value ? Number(manualTotal.value) : null });
      resetEditor();
      if (location.hash === historyView) await loadHistory();
      else location.hash = historyView;
    } catch (error) { feedback.textContent = error.message; }
    finally {
      project.disabled = false;
      cancel.disabled = false;
      renderSteps();
    }
  });
  function renderList() {
    if (!assignments || location.hash !== historyView) return;
    list.replaceChildren();
    const range = historyRange.value();
    const selected = Object.fromEntries(Object.entries(historyControls).map(([key, control]) => [key, control.value]));
    const matching = assignments.filter((file) => {
      if ((selected.project && file.project !== selected.project)
        || (selected.deo && file.deo_id !== selected.deo)
        || (selected.school && !file.sections.some((row) => row.school === selected.school))
        || (selected.wave && (file.assessment_wave || "overall") !== selected.wave)
        || (selected.stream && file.assigned_stream !== selected.stream)
        || (selected.state && (file.active ? "active" : "archived") !== selected.state)) return false;
      if (!range) return true;
      const day = historyBasis.value === "file" ? file.assigned_date
        : file.created_at && portalDate(new Date(file.created_at));
      return day >= range.start && day <= range.end;
    })
      .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
    for (const file of matching) {
      const card = document.createElement("article"); card.className = "assignment-file";
      const head = document.createElement("div"); head.className = "assignment-file-head";
      const summary = document.createElement("strong");
      summary.textContent = `${file.deo_name} · ${PROJECTS[file.project]} · ${file.assigned_date}${file.assessment_wave ? ` · ${file.assessment_wave}` : ""}${file.assigned_stream ? ` · Stream ${file.assigned_stream}` : ""} · ${file.sections.length} class/section ${file.sections.length === 1 ? "row" : "rows"}${file.active ? "" : " · Archived"}`;
      head.append(summary);
      if (file.active) {
        const edit = document.createElement("button"); edit.type = "button"; edit.className = "btn"; edit.textContent = "Edit";
        edit.addEventListener("click", () => {
          const projectOption = [...project.querySelectorAll("input")].find((option) => option.value === file.project);
          if (!projectOption) return;
          projectOption.checked = true;
          projectChanged();
          editing = file.id;
          editingDeo = file.deo_id;
          form.reset();
          date.value = file.assigned_date;
          deo.replaceChildren(new Option("Select DEO", ""));
          wave.value = file.assessment_wave || ""; stream.value = file.assigned_stream || ""; manualTotal.value = file.manual_total || "";
          count.value = file.sections.length; document.getElementById("assignmentFormTitle").textContent = "Edit case file";
          renderRows(file.sections); form.hidden = false;
          location.hash = "#assignments";
          requestAnimationFrame(() => document.getElementById("assignmentFormTitle").scrollIntoView({ block: "nearest" }));
        });
        const archive = document.createElement("button"); archive.type = "button"; archive.className = "btn"; archive.textContent = "Archive";
        archive.addEventListener("click", async () => {
          if (!confirm(`Archive the case file assigned to ${file.deo_name} on ${file.assigned_date}?`)) return;
          archive.disabled = true;
          try { await callPortal("des_case_file_archive", { file_id: file.id, selected_project: file.project }); await loadHistory(); }
          catch (error) { status.textContent = error.message; archive.disabled = false; }
        });
        head.append(edit, archive);
      }
      const details = document.createElement("p"); details.className = "case-meta";
      const total = assignmentRowTotal(file.sections);
      const totalLabel = file.manual_total != null
        ? `Manual total: ${file.manual_total} cases${total != null && total !== file.manual_total ? ` (row sum: ${total})` : ""}`
        : total == null ? "No saved total" : `Row total: ${total} cases`;
      if (file.created_at) summary.textContent += ` · Assigned ${portalDate(new Date(file.created_at))}`;
      details.textContent = file.sections.map((item) => `${item.school} · Class ${item.class}${item.section ? ` · Section ${item.section}` : ""}${item.cases != null ? ` · ${item.cases} cases` : ""}`).join("; ")
        + ` · ${totalLabel}`;
      card.append(head, details); list.append(card);
    }
    status.textContent = matching.length
      ? `Showing ${matching.length} of ${assignments.length} assigned ${assignments.length === 1 ? "file" : "files"}.`
      : "No assigned files match these filters.";
  }
}
