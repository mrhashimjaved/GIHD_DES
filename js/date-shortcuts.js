const portalDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Karachi" });
export const portalDate = (date = new Date()) => portalDay.format(date);

function shortcutDate(offset, today) {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

export function bindDateShortcuts(input, container, onChange) {
  input.value = portalDate();
  const offsets = new Map([["Yesterday", -1], ["Today", 0], ["Tomorrow", 1]]);
  const buttons = [];
  function update() {
    const today = portalDate();
    for (const [button, offset] of buttons) {
      const active = input.value === shortcutDate(offset, today);
      button.classList.toggle("primary", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }
  for (const [label, offset] of offsets) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = label;
    button.addEventListener("click", () => {
      input.value = shortcutDate(offset, portalDate());
      update();
      onChange();
    });
    buttons.push([button, offset]);
  }
  container.replaceChildren(...buttons.map(([button]) => button));
  input.addEventListener("change", () => {
    update();
    onChange();
  });
  update();
}
