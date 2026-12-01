(function () {
  'use strict';

  const design = window.StoreDesign;
  const selector = document.getElementById('gallery-theme');
  const grid = document.getElementById('palette-grid');

  function applyPalette(theme) {
    const normalized = design.normalizeTheme(theme);
    document.documentElement.dataset.storeTheme = normalized;
    document.body.classList.remove(...design.THEME_IDS.map((id) => `theme-${id}`));
    document.body.classList.add(`theme-${normalized}`);
    for (const [property, value] of Object.entries(design.getThemeVars(normalized))) {
      document.documentElement.style.setProperty(property, value);
    }
  }

  for (const theme of design.THEME_IDS) {
    const option = document.createElement('option');
    option.value = theme;
    option.textContent = design.THEME_LABELS[theme];
    selector.appendChild(option);

    const swatch = document.createElement('article');
    swatch.className = `palette-swatch theme-${theme}`;
    swatch.textContent = design.THEME_LABELS[theme];
    grid.appendChild(swatch);
  }

  selector.addEventListener('change', () => applyPalette(selector.value));
  document.getElementById('gallery-open-modal').addEventListener('click', (event) => {
    window.openModal('gallery-modal', event.currentTarget);
  });
  document.querySelector('#gallery-modal [data-modal-close]').addEventListener('click', () => window.closeModal('gallery-modal'));
  applyPalette(design.DEFAULT_THEME);
})();
