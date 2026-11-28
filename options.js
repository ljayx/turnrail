(() => {
  const { positions, strings, watch } = turnNavSettings;
  const grid = document.querySelector("#positions");
  const input = document.querySelector("#batchSize");
  const language = document.querySelector("#language");
  const status = document.querySelector("#status");
  let labels = strings.en;
  let edit = 0;
  for (const position of positions) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "position";
    radio.value = position;
    const name = document.createElement("span");
    name.dataset.text = position;
    label.append(radio, name);
    grid.append(label);
  }
  function render(settings) {
    labels = strings[settings.language];
    document.documentElement.lang = settings.language;
    document.title = labels.settings;
    for (const node of document.querySelectorAll("[data-text]")) node.textContent = labels[node.dataset.text];
    grid.querySelector('[value="' + settings.position + '"]').checked = true;
    for (const select of document.querySelectorAll("select")) select.value = settings[select.id];
    if (document.activeElement !== input || !edit) {
      input.value = settings.batchSize;
      input.removeAttribute("aria-invalid");
    }
  }
  watch(render);
  async function save(control) {
    const revision = ++edit;
    const key = control.name || control.id;
    if (control === input) {
      input.setAttribute("aria-invalid", String(!input.validity.valid));
      if (!input.validity.valid) { status.textContent = ""; return; }
    }
    try {
      await chrome.storage.local.set({ [key]: control === input ? input.valueAsNumber : control.value });
      if (revision === edit) status.textContent = (control === language ? strings[language.value] : labels).saved;
    } catch {
      if (revision === edit) status.textContent = labels.saveError;
    }
  }
  input.addEventListener("input", () => save(input));
  document.addEventListener("change", event => {
    if (event.target !== input) save(event.target);
  });
})();
