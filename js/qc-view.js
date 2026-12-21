const number = new Intl.NumberFormat("en-US");
const readTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi",
});

export function showQcMessage(text, status = "info") {
  const message = document.getElementById("message");
  message.textContent = text;
  message.dataset.state = status;
  message.hidden = !text;
}

export function createQcView() {
  const freshness = document.getElementById("freshness");
  const refresh = document.getElementById("refreshBtn");
  const answer = document.getElementById("answer");
  let lastRead;

  function showRead(status, text) {
    freshness.dataset.state = status;
    freshness.textContent = text;
  }

  return {
    start() {
      if (refresh.disabled) return false;
      refresh.disabled = true;
      refresh.textContent = "Loading…";
      showRead("loading", lastRead ? `Refreshing · Last loaded ${lastRead}` : "Loading data");
      showQcMessage("");
      return true;
    },
    finish() {
      refresh.disabled = false;
      refresh.textContent = "Refresh";
    },
    success() {
      lastRead = `${readTime.format(new Date())}, Pakistan time`;
      showRead("ready", `Loaded ${lastRead}`);
    },
    fail(error) {
      showRead("error", lastRead ? `Refresh failed · Last loaded ${lastRead}` : "Data unavailable");
      const summary = lastRead ? "Refresh failed. Showing the last loaded figures." : "Could not load QC data.";
      if (!lastRead) answer.textContent = summary;
      showQcMessage(`${summary} ${error.message || ""}`.trim(), "error");
    },
    overview({ target, total, validated, open, missing, unit, cards }) {
      const count = (value) => number.format(value);
      answer.textContent = total
        ? `${count(validated)} of ${count(total)} ${unit} validated. ${count(open)} with differences to review and ${count(missing)} missing a stream.`
        : "No Stream A or Stream B records have been loaded for this project.";
      document.getElementById(target).replaceChildren(...cards.map((card) => statCard(card, total)));
    },
  };
}

export function statCard({ label, value, definition, source, link }, total) {
  const card = document.createElement("article");
  card.className = "stat";
  const heading = document.createElement("div");
  heading.className = "stat-head";
  const detail = document.createElement("details");
  detail.className = "definition";
  const toggle = document.createElement("summary");
  toggle.textContent = "i";
  toggle.setAttribute("aria-label", `How this is counted: ${label}`);
  const content = document.createElement("div");
  const explanation = document.createElement("p");
  explanation.textContent = definition;
  const origin = document.createElement("p");
  origin.textContent = `Source: ${source}`;
  content.append(explanation, origin);
  detail.append(toggle, content);
  detail.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !detail.open) return;
    detail.open = false;
    toggle.focus();
  });
  heading.append(label, detail);
  const figure = document.createElement("p");
  figure.className = "stat-value";
  figure.textContent = number.format(value);
  const base = document.createElement("small");
  base.textContent = ` of ${number.format(total)}`;
  figure.append(base);
  card.append(heading, figure);
  if (link) {
    const anchor = document.createElement("a");
    anchor.className = "stat-link";
    anchor.href = link.href;
    anchor.textContent = link.label;
    card.append(anchor);
  }
  return card;
}

// Quote CSV cells and keep entered text from being interpreted as a spreadsheet formula.
export function quoteQcCsv(value) {
  let text = String(value ?? "");
  const isNumeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text);
  if (/^[\t\r\n]/.test(text) || (!isNumeric && /^[\u0000-\u0020]*[=+\-@]/.test(text))) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
