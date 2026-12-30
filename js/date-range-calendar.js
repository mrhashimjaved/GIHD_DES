import { formatDate, lastSevenWorkingDays, portalDate, shiftDate } from "./date-shortcuts.js?v=activity-range";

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

export function bindRangeCalendar(toggle, onChange, { allDates = false, workingDays = false } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "panel assignment-range-dialog";
  dialog.innerHTML = `
    <h3>Select date range</h3>
    <div class="actions range-month">
      <button class="btn" type="button" data-range-month-step="-1" aria-label="Previous month">‹</button>
      <strong data-range-month aria-live="polite"></strong>
      <button class="btn" type="button" data-range-month-step="1" aria-label="Next month">›</button>
    </div>
    <div class="range-weekdays" aria-hidden="true"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>
    <div class="range-days" data-range-days role="group" aria-label="Days of the month"></div>
    <p class="case-meta" data-range-hint role="status"></p>
    <div class="actions">
      <button class="btn" type="button" data-range-offset="-1">Yesterday</button>
      <button class="btn" type="button" data-range-offset="0">Today</button>
      <button class="btn" type="button" data-range-offset="1">Tomorrow</button>
      <button class="btn" type="button" data-range-working>Last 7 working days</button>
      <button class="btn" type="button" data-range-clear>All dates</button>
      <button class="btn" type="button" data-range-cancel>Cancel</button>
    </div>`;
  dialog.querySelector("h3").id = toggle.id + "CalendarTitle";
  dialog.setAttribute("aria-labelledby", toggle.id + "CalendarTitle");
  document.body.append(dialog);
  const grid = dialog.querySelector("[data-range-days]");
  const heading = dialog.querySelector("[data-range-month]");
  const hint = dialog.querySelector("[data-range-hint]");
  const today = portalDate();
  let range = allDates ? null : orderedDateRange(today, today);
  let first = "";
  let month = "";
  let focusDay = "";

  function updateLabel() {
    toggle.textContent = !range ? "All dates" : range.start === range.end
      ? formatDate(range.start) : `${formatDate(range.start)} – ${formatDate(range.end)}`;
    if (range?.days?.length) toggle.textContent += " · weekdays only";
  }
  updateLabel();

  function commit(value) {
    range = value;
    updateLabel();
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
      const selected = range?.days ? range.days.includes(day) : Boolean(range && day >= range.start && day <= range.end);
      button.setAttribute("aria-pressed", String(first ? day === first : selected));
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
  const working = dialog.querySelector("[data-range-working]");
  working.hidden = !workingDays;
  working.addEventListener("click", () => {
    const days = lastSevenWorkingDays(portalDate());
    commit({ start: days[0], end: days.at(-1), days });
  });
  const clear = dialog.querySelector("[data-range-clear]");
  clear.hidden = !allDates;
  clear.addEventListener("click", () => commit(null));
  dialog.querySelector("[data-range-cancel]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => toggle.focus());
  return { value: () => range, clear: () => commit(null) };
}
