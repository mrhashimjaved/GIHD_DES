const nativeSizing = CSS.supports("field-sizing", "content");

export function fitGrowingText(field) {
  if (nativeSizing || !(field instanceof HTMLTextAreaElement) || !field.clientWidth) return;
  const borderHeight = field.offsetHeight - field.clientHeight;
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight + borderHeight}px`;
}

export function bindGrowingText(container) {
  if (nativeSizing) return;
  const fitAll = () => container.querySelectorAll("textarea.growing-text").forEach(fitGrowingText);
  container.addEventListener("input", ({ target }) => fitGrowingText(target));
  window.addEventListener("resize", fitAll);
  document.fonts.ready.then(fitAll);
  fitAll();
}
