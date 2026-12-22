export const QC_CHOICES = [
  ["A", "1 · Stream A"],
  ["B", "2 · Stream B"],
  ["manual", "0 · Manual"],
];

// A is preselected for review, but the choice is not saved until Save is pressed.
export function wireQcChoice(select, manual) {
  select.value = "A";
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
  });
  update();
}
