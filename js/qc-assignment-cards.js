const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const locationKey = (item) => JSON.stringify([item.school, item.className, item.section]);
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return groups;
}

function knownTotal(values) {
  return values.length && values.every(Number.isSafeInteger) ? values.reduce((a, b) => a + b, 0) : null;
}

export function assignmentSchools(groups, pairs, isAssigned) {
  const byLocation = groupBy(pairs, (pair) => locationKey(pair.A));
  return [...groupBy(groups, (row) => row.school)].sort(([a], [b]) => collator.compare(a, b)).map(([school, rows]) => {
    const locations = rows.filter((row) => !row.combined);
    const sections = locations.map((row) => {
      const all = byLocation.get(locationKey(row)) || [];
      const available = all.filter((pair) => !isAssigned(pair));
      return { key: locationKey(row), grade: row.className, section: row.section, assigned: all.length - available.length, available };
    }).sort((a, b) => collator.compare(a.grade, b.grade) || collator.compare(a.section, b.section));
    const log = knownTotal([...groupBy(rows, (row) => row.className).values()].map((grade) => {
      const combined = grade.find((row) => row.combined);
      return combined ? combined.logCount : knownTotal(grade.map((row) => row.logCount));
    }));
    return { school, log, count: sum(locations, "A"), waiting: sum(locations, "waiting"), assigned: sum(sections, "assigned"),
      available: sections.flatMap((section) => section.available), sections };
  });
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function metric(label, count, difference = 0) {
  const tile = node("span", "sc-numbers sc-large");
  const value = node("span", "sc-count");
  value.append(node("strong", "", count ?? "—"));
  if (difference) {
    const badge = node("span", `sc-delta ${difference < 0 ? "sc-short" : "sc-extra"}`,
      `${difference < 0 ? "−" : "+"}${Math.abs(difference)}`);
    badge.setAttribute("aria-label", `${Math.abs(difference)} ${difference < 0 ? "fewer" : "more"} than the Assessment Log`);
    value.append(badge);
  }
  tile.append(node("small", "sc-reference", label), value);
  return tile;
}

function sectionName(section) {
  if (!section.grade) return "Class or section unknown";
  return section.section ? `${section.grade}${section.section.toUpperCase()}` : `Class ${section.grade} · No section`;
}

export function renderAssignmentCards({ container, detail, schools, active, isSelected, onOpen, onToggle, checkbox, disabled, nsmhp }) {
  const focus = document.activeElement?.dataset.batchFocus;
  const grid = node("div", "sc-grid");
  let selectedSection;
  for (const item of schools) {
    const gender = nsmhp ? item.school.match(/^([bg])\d/i)?.[1].toLowerCase() : "";
    const card = node("article", `sc-card qc-school-card sc-gender-${gender || "unknown"}`);
    const header = node("div", "sc-header");
    const title = node("h3", "sc-name", item.school || "School not recorded");
    if (gender) title.append(" ", node("span", "sc-gender", gender === "b" ? "Boys" : "Girls"));
    header.append(title, metric("Available", item.available.length));
    card.append(header);
    if (nsmhp) {
      const counts = node("div", "qc-assignment-counts");
      counts.append(metric("Stream A", item.count, item.log == null ? 0 : item.count - item.log), metric("Assessment Log", item.log));
      card.append(counts);
    }
    const status = node("div", "sc-metrics");
    status.append(node("span", "sc-metric sc-waiting", `${item.waiting} waiting for B`),
      node("span", "sc-metric sc-verified", `${item.assigned} already assigned`));
    card.append(status);
    const sections = node("div", "sc-sections");
    for (const section of item.sections) {
      const button = node("button", "sc-scope", sectionName(section));
      button.type = "button";
      button.dataset.batchFocus = section.key;
      button.setAttribute("aria-pressed", String(active === section.key));
      const count = section.available.filter(isSelected).length;
      button.append(node("span", "qc-section-counts", `${section.available.length} available${count ? ` · ${count} selected` : ""}`));
      button.addEventListener("click", () => onOpen(section.key));
      if (active === section.key) selectedSection = { item, section };
      sections.append(button);
    }
    card.append(sections);
    const all = item.available.length > 0 && item.available.every(isSelected);
    const selectSchool = node("button", "btn", all ? "Clear school selection" : "Select available cases");
    selectSchool.type = "button";
    selectSchool.dataset.batchFocus = `school:${item.school}`;
    selectSchool.disabled = disabled || !item.available.length;
    selectSchool.addEventListener("click", () => onToggle(item.available));
    card.append(selectSchool);
    grid.append(card);
  }
  if (!schools.length) grid.append(node("p", "case-meta", "No school counts are available in this view."));
  container.replaceChildren(grid);
  detail.replaceChildren();
  detail.hidden = !selectedSection;
  if (selectedSection) {
    const { item, section } = selectedSection;
    const title = node("h3", "", `${item.school || "School not recorded"} · ${sectionName(section)}`);
    detail.append(title);
    if (!section.available.length) detail.append(node("p", "case-meta", "No cases are available to assign in this section."));
    else {
      const toggle = node("button", "btn", section.available.every(isSelected) ? "Clear section" : "Select section");
      toggle.type = "button";
      toggle.disabled = disabled;
      toggle.dataset.batchFocus = "section-all";
      toggle.addEventListener("click", () => onToggle(section.available));
      const serials = node("div", "qc-serials");
      for (const pair of section.available) {
        const label = node("label", "");
        label.append(checkbox(pair), node("span", "", pair.routeLabel ? `${pair.serial} · ${pair.routeLabel}` : pair.serial));
        serials.append(label);
      }
      detail.append(toggle, serials);
    }
  }
  if (focus) [...container.querySelectorAll("[data-batch-focus]"), ...detail.querySelectorAll("[data-batch-focus]")]
    .find((element) => element.dataset.batchFocus === focus)?.focus({ preventScroll: true });
}
