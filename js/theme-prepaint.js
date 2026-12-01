(function () {
  'use strict';
  const allowed = new Set(['light', 'dark']);
  const keys = ['minitiendai-theme', 'minitiendai_store_theme', 'minitiendai_kb_theme'];
  let theme = null;

  try {
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (allowed.has(value)) {
        theme = value;
        break;
      }
    }
  } catch (_) {
    /* Storage is optional; system preference remains available. */
  }

  if (!theme && window.matchMedia?.('(prefers-color-scheme: dark)').matches) theme = 'dark';
  document.documentElement.dataset.theme = theme || 'light';
  document.documentElement.style.colorScheme = theme || 'light';
})();
