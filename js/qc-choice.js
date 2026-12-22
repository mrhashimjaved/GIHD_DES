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
  select.addEventListener("change", update);
  select.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const choice = { "1": "A", "2": "B", "0": "manual" }[event.key];
    if (!choice) return;
    event.preventDefault();
    select.value = choice;
    update();
    if (choice === "manual") manual.focus();
    else {
      const controls = [...select.closest("table").querySelectorAll(".field-actions select")];
      controls[controls.indexOf(select) + 1]?.focus();
    }
  });
  update();
}
