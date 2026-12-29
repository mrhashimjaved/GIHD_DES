const portalDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" });
const readableDay = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
export const portalDate = (date = new Date()) => portalDay.format(date);
export const formatDate = (day) => readableDay.format(new Date(`${day}T00:00:00Z`));

export function shiftDate(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function lastSevenWorkingDays(day) {
  const days = [];
  for (let offset = -1; days.length < 7; offset--) {
    const date = shiftDate(day, offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday >= 1 && weekday <= 5) days.unshift(date);
  }
  return days;
}
export function bindDateShortcuts(input, container, onChange, { includeWorkingDays = false, endInput } = {}) {
  input.value = portalDate();
  if (endInput) endInput.value = input.value;
  let days = [];
  const range = () => ({ start: input.value, end: endInput ? endInput.value : days.at(-1) || input.value, days });
  const buttons = new Map();
  const offsets = { Yesterday: -1, Today: 0, Tomorrow: 1 };
  const note = document.createElement("small");
  note.className = "date-range-note";
  note.setAttribute("role", "status");
  function update() {
    const today = portalDate();
    const workingDays = lastSevenWorkingDays(today);
    for (const [label, button] of buttons) {
      const active = label === "Last 7 working days" ? days[0] === workingDays[0] && days.at(-1) === workingDays.at(-1) :
        !days.length && range().start === range().end && input.value === shiftDate(today, offsets[label]);
      button.classList.toggle("primary", active);
      button.setAttribute("aria-pressed", String(active));
    }
    note.hidden = !days.length;
    note.textContent = days.length ? `${formatDate(days[0])} to ${formatDate(days.at(-1))} · weekdays only` : "";
  }
  for (const label of includeWorkingDays ? ["Last 7 working days", "Yesterday", "Today"] : ["Yesterday", "Today", "Tomorrow"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = label;
    button.addEventListener("click", () => {
      const today = portalDate();
      if (label === "Last 7 working days") {
        days = lastSevenWorkingDays(today);
        input.value = days[0];
      } else {
        input.value = shiftDate(today, offsets[label]);
        days = [];
      }
      if (endInput) endInput.value = days.at(-1) || input.value;
      update();
      onChange();
    });
    buttons.set(label, button);
  }
  container.replaceChildren(...buttons.values(), note);
  function dateChanged() {
    days = [];
    update();
    onChange();
  }
  input.addEventListener("change", dateChanged);
  endInput?.addEventListener("change", dateChanged);
  update();
  return range;
}
