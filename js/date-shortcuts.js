const portalDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" });
const readableDay = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
export const portalDate = (date = new Date()) => portalDay.format(date);
export const formatDate = (day) => readableDay.format(new Date(`${day}T00:00:00Z`));

export function shiftDate(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function lastWeek(day) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const monday = shiftDate(day, -((weekday + 6) % 7) - 7);
  return { start: monday, end: shiftDate(monday, 6) };
}

export function bindDateShortcuts(input, container, onChange, { includeLastWeek = false } = {}) {
  input.value = portalDate();
  let end = "";
  const range = () => ({ start: input.value, end: end || input.value });
  const buttons = new Map();
  const offsets = { Yesterday: -1, Today: 0, Tomorrow: 1 };
  const note = document.createElement("small");
  note.className = "date-range-note";
  note.setAttribute("role", "status");
  function update() {
    const today = portalDate();
    const week = lastWeek(today);
    for (const [label, button] of buttons) {
      const active = label === "Last week" ? input.value === week.start && end === week.end :
        !end && input.value === shiftDate(today, offsets[label]);
      button.classList.toggle("primary", active);
      button.setAttribute("aria-pressed", String(active));
    }
    note.hidden = !end;
    note.textContent = end ? `${formatDate(input.value)} to ${formatDate(end)}` : "";
  }
  for (const label of includeLastWeek ? ["Last week", "Yesterday", "Today"] : ["Yesterday", "Today", "Tomorrow"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = label;
    button.addEventListener("click", () => {
      const today = portalDate();
      if (label === "Last week") {
        const week = lastWeek(today);
        input.value = week.start;
        end = week.end;
      } else {
        input.value = shiftDate(today, offsets[label]);
        end = "";
      }
      update();
      onChange();
    });
    buttons.set(label, button);
  }
  container.replaceChildren(...buttons.values(), note);
  input.addEventListener("change", () => {
    end = "";
    update();
    onChange();
  });
  update();
  return range;
}
