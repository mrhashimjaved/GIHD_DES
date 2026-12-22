export const QC_CHOICES = [
  ["", "Select correct value"],
  ["A", "1 · Stream A"],
  ["B", "2 · Stream B"],
  ["manual", "0 · Manual"],
];

export function wireQcChoice(select, manual) {
  select.value = "";
  function update() {
    manual.hidden = select.value !== "manual";
  }
  function nextChoice() {
    const controls = [...select.closest("table").querySelectorAll(".field-actions select")];
    return controls[controls.indexOf(select) + 1];
  }
  function saveButton() {
    return select.closest(".case-card").querySelector("[data-save-case]");
  }
  select.addEventListener("change", () => {
    update();
    if (select.value === "manual") manual.focus();
    else if (select.value && !nextChoice()) saveButton()?.focus();
  });
  manual.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.shiftKey || nextChoice()) return;
    const save = saveButton();
    if (!save) return;
    event.preventDefault();
    save.focus();
  });
  select.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const choice = { "1": "A", "2": "B", "0": "manual" }[event.key];
    if (!choice) return;
    event.preventDefault();
    select.value = choice;
    update();
    if (choice === "manual") manual.focus();
    else (nextChoice() || saveButton())?.focus();
  });
  update();
}
