import { getNsmhpSections, NSMHP_ROUTES } from "./nsmhp-fields.js?v=spss";

const group = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
};
const caseKey = (row) => JSON.stringify([row.serial_no, row.route, row.wave]);
const operatorKey = (row) => row.deo_id || row.deo_name || "";
const operatorName = (row) => row.deo_name || "Operator not recorded";
const waveName = (wave) => ({ t0: "Pre", t1: "Post" })[wave] || "Wave not recorded";
const format = (count) => count.toLocaleString("en-US");
const dictionaries = new Map();

export function describeErrorItem(row) {
  const key = JSON.stringify([row.route, row.wave]);
  if (!dictionaries.has(key)) {
    const fields = new Map();
    for (const section of getNsmhpSections(row.route, row.wave)) {
      const tool = section.title.split(":")[0];
      for (const field of section.fields) fields.set(field.id, { label: field.label, tool });
    }
    dictionaries.set(key, fields);
  }
  const code = String(row.field_name || "");
  const item = dictionaries.get(key).get(code);
  if (item) return item;
  const label = code.replace(/^t[01]_/, "").replace(/[_]+/g, " ").trim();
  return { label: label ? label[0].toUpperCase() + label.slice(1) : "Item not recorded", tool: "Legacy item" };
}

export function summarizeEntryErrors(rows) {
  const cases = group(rows, caseKey);
  const operators = [...group(rows, operatorKey).values()].map((entries) => ({
    name: operatorName(entries[0]), count: entries.length, cases: group(entries, caseKey).size,
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const items = [...group(rows, (row) => {
    const { label, tool } = describeErrorItem(row);
    return JSON.stringify([row.field_name, row.wave, label, tool]);
  }).values()].map((entries) => ({
    ...describeErrorItem(entries[0]), wave: waveName(entries[0].wave), count: entries.length,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || a.wave.localeCompare(b.wave));
  return { cases, operators, items, count: rows.length };
}

export function initEntryErrors(root) {
  const operator = root.querySelector("#errorOperator");
  const wave = root.querySelector("#errorWave");
  const caseList = root.querySelector("#errorCases");
  let source = [];
  const visible = () => source.filter((row) => (!operator.value || operatorKey(row) === operator.value) &&
    (!wave.value || row.wave === wave.value));

  function fill(body, cells, blank) {
    body.replaceChildren();
    for (const values of cells) {
      const row = body.insertRow();
      values.forEach((value, index) => {
        const cell = index ? row.insertCell() : document.createElement("th");
        if (!index) { cell.scope = "row"; row.prepend(cell); }
        if (value instanceof HTMLElement) cell.append(value);
        else cell.textContent = value;
      });
    }
    if (!cells.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = body.closest("table").tHead.rows[0].cells.length;
      cell.textContent = blank;
    }
  }

  function render() {
    const summary = summarizeEntryErrors(visible());
    root.querySelector("#errorAffectedCount").textContent = format(summary.cases.size);
    root.querySelector("#errorAnswerCount").textContent = format(summary.count);
    fill(root.querySelector("#errorOperatorRows"), summary.operators.map((item) => [item.name, format(item.cases), format(item.count)]),
      "No flagged answers match these filters.");
    fill(root.querySelector("#errorItemRows"), summary.items.map((item) => {
      const label = document.createElement("span");
      const meta = document.createElement("small");
      meta.className = "tracking-meta";
      meta.textContent = `${item.wave} · ${item.tool}`;
      label.append(item.label, meta);
      return [label, format(item.count)];
    }), "No items to show.");
    const opened = new Set([...caseList.querySelectorAll("details[open]")].map((item) => item.dataset.key));
    caseList.replaceChildren();
    const cases = [...summary.cases].sort(([, a], [, b]) => b.length - a.length ||
      String(a[0].serial_no).localeCompare(String(b[0].serial_no), undefined, { numeric: true }));
    for (const [key, entries] of cases) {
      const [first] = entries;
      const panel = document.createElement("details");
      panel.className = "tracking-case";
      panel.dataset.key = key;
      panel.open = opened.has(key);
      const heading = document.createElement("summary");
      heading.textContent = `${first.serial_no} · ${waveName(first.wave)} · ${format(entries.length)} incorrect`;
      const route = document.createElement("p");
      route.className = "case-meta";
      route.textContent = NSMHP_ROUTES[first.route] || "Programme not recorded";
      const list = document.createElement("ul");
      for (const item of entries) {
        const li = document.createElement("li");
        li.textContent = `${describeErrorItem(item).label} · ${operatorName(item)} · ${item.stream ? `Stream ${item.stream}` : "Stream not recorded"}`;
        list.append(li);
      }
      panel.append(heading, route, list);
      caseList.append(panel);
    }
    if (!cases.length) caseList.textContent = "No affected cases match these filters.";
  }

  operator.addEventListener("change", render);
  wave.addEventListener("change", render);
  return {
    visible,
    load(rows) {
      source = rows;
      const previous = operator.value;
      const names = new Map(rows.map((row) => [operatorKey(row), operatorName(row)]));
      operator.replaceChildren(new Option("All operators", ""), ...[...names]
        .filter(([key]) => key).sort((a, b) => a[1].localeCompare(b[1]))
        .map(([key, name]) => new Option(name, key)));
      operator.value = names.has(previous) ? previous : "";
      render();
    },
  };
}
