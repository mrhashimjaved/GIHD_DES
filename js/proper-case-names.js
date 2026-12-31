(() => {
  const nameField = /^(?:t[01]_)?(?:Child|Father)_Name$/;

  function normalize(control) {
    if (!control || !nameField.test(control.id)) return;
    control.value = control.value.toLowerCase().replace(/\p{L}[\p{L}\p{M}]*/gu,
      (word) => word.replace(/^\p{L}/u, (letter) => letter.toUpperCase()));
  }

  document.addEventListener("focusout", (event) => normalize(event.target));
  window.normalizeDesName = normalize;
})();
