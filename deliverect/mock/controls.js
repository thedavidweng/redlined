// Filter dropdowns and settings dialog builders shared across views.
(() => {
  function closeDropdowns() {
    for (const dropdown of document.querySelectorAll('.dropdown')) dropdown.hidden = true;
    for (const trigger of document.querySelectorAll('.filter-trigger')) trigger.setAttribute('aria-expanded', 'false');
  }

  function mountFilters(definitions, filters, onChange) {
    for (const { key, placeholder, options } of definitions) {
      const filter = document.createElement('div');
      filter.className = 'filter';
      filter.innerHTML = `<button class="filter-trigger" aria-label="${placeholder}" aria-expanded="false" aria-controls="filter-${key}"><span></span><i class="chevron" aria-hidden="true"></i></button><div class="dropdown" id="filter-${key}" hidden><input type="search" aria-label="Search ${key}" placeholder="Search…"><div class="options"></div></div>`;
      const trigger = filter.querySelector('.filter-trigger');
      const dropdown = filter.querySelector('.dropdown');
      const search = filter.querySelector('input');
      const optionsElement = filter.querySelector('.options');
      function updateLabel() {
        trigger.querySelector('span').textContent = filters[key].length ? `${filters[key].length} selected` : placeholder;
        trigger.classList.toggle('has-selection', filters[key].length > 0);
      }
      function renderOptions() {
        optionsElement.replaceChildren();
        for (const option of options.filter(option => option.toLowerCase().includes(search.value.toLowerCase()))) {
          const label = document.createElement('label');
          label.className = 'option';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = filters[key].includes(option);
          checkbox.addEventListener('change', () => {
            filters[key] = checkbox.checked ? [...filters[key], option] : filters[key].filter(value => value !== option);
            updateLabel();
            onChange();
          });
          label.append(checkbox, document.createTextNode(option));
          optionsElement.append(label);
        }
        if (!optionsElement.children.length) {
          const empty = document.createElement('div');
          empty.className = 'no-options';
          empty.textContent = 'No options';
          optionsElement.append(empty);
        }
      }
      trigger.addEventListener('click', () => {
        const wasOpen = !dropdown.hidden;
        closeDropdowns();
        dropdown.hidden = wasOpen;
        trigger.setAttribute('aria-expanded', String(!wasOpen));
        if (!wasOpen) search.focus();
      });
      // A separate button keeps keyboard access to clearing a selection.
      if (key === 'location') {
        const clear = document.createElement('button');
        clear.className = 'clear-location';
        clear.textContent = '×';
        clear.setAttribute('aria-label', 'Clear locations');
        clear.addEventListener('click', () => {
          filters.location = [];
          renderOptions();
          updateLabel();
          onChange();
        });
        filter.append(clear);
      }
      search.addEventListener('input', renderOptions);
      updateLabel();
      renderOptions();
      document.querySelector('#filters').append(filter);
    }

    document.addEventListener('click', event => {
      if (!event.target.closest('.filter')) closeDropdowns();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeDropdowns();
    });
  }

  function mountSettings(settingDefinitions, settings, dialog, onChange) {
    for (const [key, title, description] of settingDefinitions) {
      const group = document.createElement('div');
      group.className = 'setting-group';
      const row = document.createElement('div');
      row.className = 'setting-row';
      const label = document.createElement('span');
      label.textContent = title;
      const toggle = document.createElement('button');
      toggle.className = 'switch';
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-label', title);
      toggle.setAttribute('aria-checked', String(Boolean(settings[key])));
      if (key === 'checkin') {
        toggle.disabled = true;
        toggle.title = 'Customer check-in requires a backend and is outside this screen mock';
      } else {
        toggle.addEventListener('click', () => {
          settings[key] = !settings[key];
          toggle.setAttribute('aria-checked', String(settings[key]));
          onChange();
        });
      }
      row.append(label, toggle);
      group.append(row);
      if (description) {
        const text = document.createElement('p');
        text.className = 'setting-description';
        text.textContent = description;
        group.append(text);
      }
      document.querySelector('#settings-body').append(group);
    }
    document.querySelector('#settings').addEventListener('click', () => dialog.showModal());
    document.querySelector('#close-settings').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
      }
    });
  }

  globalThis.DeliverectControls = { mountFilters, mountSettings, closeDropdowns };
})();
