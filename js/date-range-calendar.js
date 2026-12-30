import { formatDate, portalDate, shiftDate } from "./date-shortcuts.js?v=activity-range";

const title = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const asDate = (day) => new Date(`${day}T00:00:00Z`);
const asDay = (date) => date.toISOString().slice(0, 10);

export function orderedDateRange(first, second) {
  return first <= second ? { start: first, end: second } : { start: second, end: first };
}

export function calendarDays(month) {
  const first = asDate(month);
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: offset + days }, (_, i) => i < offset ? "" : shiftDate(month, i - offset));
}

export function bindRangeCalendar(dialog, toggle, onChange) {
  const grid = dialog.querySelector("[data-range-days]");
  const heading = dialog.querySelector("[data-range-month]");
  const hint = dialog.querySelector("[data-range-hint]");
  let range = null;
  let first = "";
  let month = "";
  let focusDay = "";

  function commit(value) {
    range = value;
    toggle.textContent = !range ? "All dates" : range.start === range.end
      ? formatDate(range.start) : `${formatDate(range.start)} – ${formatDate(range.end)}`;
    if (dialog.open) dialog.close();
    onChange();
  }

  function render(moveFocus = false) {
    heading.textContent = title.format(asDate(month));
    hint.textContent = first ? `Start selected: ${formatDate(first)}. Select the second date.`
      : "Select a start and end date. Select the same day twice for a single day.";
    const today = portalDate();
    grid.replaceChildren(...calendarDays(month).map((day) => {
      if (!day) return document.createElement("span");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.dataset.day = day;
      button.textContent = String(Number(day.slice(-2)));
      button.tabIndex = day === focusDay ? 0 : -1;
      button.setAttribute("aria-label", formatDate(day));
      button.setAttribute("aria-pressed", String(first ? day === first : Boolean(range && day >= range.start && day <= range.end)));
      if (day === today) button.setAttribute("aria-current", "date");
      button.addEventListener("click", () => {
        if (first) commit(orderedDateRange(first, day));
        else {
          first = focusDay = day;
          render(true);
        }
      });
      return button;
    }));
    if (moveFocus) grid.querySelector(`[data-day="${focusDay}"]`)?.focus();
  }

  toggle.addEventListener("click", () => {
    first = "";
    focusDay = range?.start || portalDate();
    month = focusDay.slice(0, 7) + "-01";
    render();
    dialog.showModal();
    grid.querySelector(`[data-day="${focusDay}"]`)?.focus();
  });
  for (const button of dialog.querySelectorAll("[data-range-month-step]")) {
    button.addEventListener("click", () => {
      const date = asDate(month);
      date.setUTCMonth(date.getUTCMonth() + Number(button.dataset.rangeMonthStep));
      focusDay = month = asDay(date);
      render();
    });
  }
  grid.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step || !event.target.dataset.day) return;
    event.preventDefault();
    focusDay = shiftDate(event.target.dataset.day, step);
    month = focusDay.slice(0, 7) + "-01";
    render(true);
  });
  for (const button of dialog.querySelectorAll("[data-range-offset]")) {
    button.addEventListener("click", () => {
      const day = shiftDate(portalDate(), Number(button.dataset.rangeOffset));
      commit({ start: day, end: day });
    });
  }
  dialog.querySelector("[data-range-clear]").addEventListener("click", () => commit(null));
  dialog.querySelector("[data-range-cancel]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => toggle.focus());
  return { value: () => range, clear: () => commit(null) };
}
