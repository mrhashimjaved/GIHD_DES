export function initQcReportTabs() {
  const review = document.getElementById("review");
  const report = document.getElementById("report");
  const reviewLink = document.querySelector('.section-nav a[href="#review"]');
  const reportLink = document.querySelector('.section-nav a[href="#report"]');
  function show(which) {
    review.hidden = which === "report";
    report.hidden = which !== "report";
    reviewLink.setAttribute("aria-current", which === "review" ? "page" : "false");
    reportLink.setAttribute("aria-current", which === "report" ? "page" : "false");
  }
  reviewLink.addEventListener("click", () => show("review"));
  reportLink.addEventListener("click", () => show("report"));
  window.addEventListener("hashchange", () => {
    if (location.hash === "#review" || location.hash === "#report") show(location.hash.slice(1));
  });
  show(location.hash === "#report" ? "report" : "review");
}

function table(headers, data) {
  const wrap = document.createElement("div");
  wrap.className = "scroll";
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", headers.join(", "));
  const element = document.createElement("table");
  const head = element.createTHead().insertRow();
  headers.forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    head.append(cell);
  });
  const body = element.createTBody();
  data.forEach((values) => {
    const row = body.insertRow();
    values.forEach((value) => {
      const cell = row.insertCell();
      cell.textContent = String(value ?? "");
    });
  });
  wrap.append(element);
  return wrap;
}

function section(title, headers, data) {
  const container = document.createElement("section");
  container.className = "report-block";
  const heading = document.createElement("h3");
  heading.textContent = title;
  container.append(heading, table(headers, data));
  return container;
}

export function renderQcReport(rows, scopeLabel) {
  const target = document.getElementById("reportContent");
  const caseCount = new Set(rows.map((row) => row.caseKey)).size;
  document.getElementById("reportScope").textContent = `${scopeLabel} · ${caseCount} fully reviewed ${caseCount === 1 ? "case" : "cases"} · ${rows.length} differing ${rows.length === 1 ? "item" : "items"}`;
  target.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No fully corrected discrepancy cases match these filters yet.";
    target.append(empty);
    return;
  }

  const fields = new Map();
  const deos = new Map();
  for (const row of rows) {
    const wrongA = String(row.valueA ?? "") !== String(row.correctValue);
    const wrongB = String(row.valueB ?? "") !== String(row.correctValue);
    row.wrongStreams = [wrongA ? "A" : "", wrongB ? "B" : ""].filter(Boolean);
    const item = fields.get(row.fieldName) || { fieldName: row.fieldName, cases: 0, a: 0, b: 0, both: 0 };
    item.cases++;
    if (wrongA && wrongB) item.both++;
    else if (wrongA) item.a++;
    else if (wrongB) item.b++;
    fields.set(row.fieldName, item);
    for (const [stream, name, id, wrong] of [["A", row.deoA, row.deoIdA, wrongA], ["B", row.deoB, row.deoIdB, wrongB]]) {
      const key = id || `${name || "Unknown DEO"}|${stream}`;
      const deo = deos.get(key) || { name: name || "Unknown DEO", reviewed: 0, errors: 0 };
      deo.reviewed++;
      if (wrong) deo.errors++;
      deos.set(key, deo);
    }
  }
  const byField = [...fields.values()].sort((a, b) => b.cases - a.cases || a.fieldName.localeCompare(b.fieldName));
  const byAccuracy = [...deos.values()].sort((a, b) =>
    (b.reviewed - b.errors) / b.reviewed - (a.reviewed - a.errors) / a.reviewed || b.reviewed - a.reviewed || a.name.localeCompare(b.name));
  const byErrors = [...deos.values()].sort((a, b) => b.errors - a.errors || b.reviewed - a.reviewed || a.name.localeCompare(b.name));
  const overview = document.createElement("div");
  overview.className = "report-highlights";
  for (const [label, value] of [
    ["Resolved discrepancy cases", caseCount],
    ["Highest reviewed-item accuracy", `${byAccuracy[0].name}: ${Math.round(100 * (byAccuracy[0].reviewed - byAccuracy[0].errors) / byAccuracy[0].reviewed)}% (${byAccuracy[0].reviewed} items)`],
    ["Most confirmed errors", `${byErrors[0].name}: ${byErrors[0].errors} of ${byErrors[0].reviewed} reviewed items`],
  ]) {
    const card = document.createElement("div");
    card.className = "stat";
    const heading = document.createElement("p"); heading.className = "stat-head"; heading.textContent = label;
    const figure = document.createElement("p"); figure.className = "report-highlight-value"; figure.textContent = value;
    card.append(heading, figure);
    overview.append(card);
  }
  target.append(
    overview,
    section("Discrepancy types by item", ["Item", "Resolved cases", "A wrong", "B wrong", "Both wrong"],
      byField.map((item) => [item.fieldName, item.cases, item.a, item.b, item.both])),
    section("DEO accuracy on resolved discrepancies", ["DEO", "Reviewed differing items", "Correct", "Errors", "Accuracy"],
      byAccuracy.map((deo) => [deo.name, deo.reviewed, deo.reviewed - deo.errors, deo.errors,
        `${((deo.reviewed - deo.errors) / deo.reviewed * 100).toFixed(1)}%`])),
    section("Corrected discrepancy details", ["Case", "School", "Class", "Section", "Item", "Stream A", "Stream B", "Correct value", "Wrong stream", "Responsible DEO"],
      rows.map((row) => [row.caseLabel, row.school, row.className, row.section, row.fieldName,
        row.valueA ?? "–", row.valueB ?? "–", row.correctValue,
        row.wrongStreams.join(" and "),
        [row.wrongStreams.includes("A") ? row.deoA || "Unknown DEO" : "", row.wrongStreams.includes("B") ? row.deoB || "Unknown DEO" : ""].filter(Boolean).join("; ")])),
  );
}
