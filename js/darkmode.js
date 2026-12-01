/**
 * MiniTiendAI theme toggle.
 * Persists one canonical theme and migrates older page-specific keys.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'minitiendai-theme';
  var LEGACY_KEYS = ['minitiendai_store_theme', 'minitiendai_kb_theme'];
  var DARK = 'dark';
  var LIGHT = 'light';
  var TOGGLE_SELECTOR = '.dark-mode-toggle, .store-dark-mode-toggle, .kb-theme-toggle';
  var THEME_COPY = {
    es: { light: 'Cambiar al modo claro', dark: 'Cambiar al modo oscuro' },
    en: { light: 'Switch to light mode', dark: 'Switch to dark mode' },
    pt: { light: 'Mudar para o modo claro', dark: 'Mudar para o modo escuro' }
  };

  function getLocale() {
    var queryLocale = new URLSearchParams(window.location.search).get('lang');
    if (queryLocale === 'en' || queryLocale === 'pt' || queryLocale === 'es') return queryLocale;
    var pathLocale = window.location.pathname.split('/').filter(Boolean)[0];
    if (pathLocale === 'en' || pathLocale === 'pt') return pathLocale;
    var htmlLocale = String(document.documentElement.lang || '').toLowerCase().split('-')[0];
    return htmlLocale === 'en' || htmlLocale === 'pt' ? htmlLocale : 'es';
  }

  function isTheme(value) {
    return value === DARK || value === LIGHT;
  }

  function getStored(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function setStored(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {
      return false;
    }
    return true;
  }

  function hasStoredTheme() {
    if (isTheme(getStored(STORAGE_KEY))) return true;
    return LEGACY_KEYS.some(function (key) {
      return isTheme(getStored(key));
    });
  }

  function getStoredTheme() {
    var saved = getStored(STORAGE_KEY);
    if (isTheme(saved)) return saved;

    for (var i = 0; i < LEGACY_KEYS.length; i += 1) {
      var legacy = getStored(LEGACY_KEYS[i]);
      if (isTheme(legacy)) return legacy;
    }

    return null;
  }

  function getSystemTheme() {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return DARK;
    }
    return LIGHT;
  }

  function getInitialTheme() {
    return getStoredTheme() || getSystemTheme();
  }

  function persistTheme(theme) {
    setStored(STORAGE_KEY, theme);
    LEGACY_KEYS.forEach(function (key) {
      setStored(key, theme);
    });
  }

  function updateToggle(btn, theme) {
    var icon = btn.querySelector('i');
    if (icon) {
      icon.className = theme === DARK ? 'fas fa-sun' : 'fas fa-moon';
    }

    var action = theme === DARK ? 'light' : 'dark';
    var label = THEME_COPY[getLocale()][action];
    btn.setAttribute('title', label);
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', theme === DARK ? 'true' : 'false');
    btn.dataset.themeState = theme;
  }

  function bindToggle(btn) {
    if (btn.dataset.themeBound === 'true') return;
    btn.dataset.themeBound = 'true';
    btn.addEventListener('click', toggle);
  }

  function applyTheme(theme) {
    var normalized = isTheme(theme) ? theme : LIGHT;
    document.documentElement.setAttribute('data-theme', normalized);

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', normalized === DARK ? '#0b1120' : '#ff3131');
    }

    document.querySelectorAll(TOGGLE_SELECTOR).forEach(function (btn) {
      updateToggle(btn, normalized);
      bindToggle(btn);
    });
  }

  function toggle() {
    var current = document.documentElement.getAttribute('data-theme') || getInitialTheme();
    var next = current === DARK ? LIGHT : DARK;
    persistTheme(next);
    applyTheme(next);
  }

  applyTheme(getInitialTheme());

  if (window.matchMedia) {
    var mql = window.matchMedia('(prefers-color-scheme: dark)');
    var mqlHandler = function (e) {
      if (!hasStoredTheme()) {
        applyTheme(e.matches ? DARK : LIGHT);
      }
    };

    if (window.trackListener) {
      window.trackListener(mql, 'change', mqlHandler);
    } else if (mql.addEventListener) {
      mql.addEventListener('change', mqlHandler);
    } else if (mql.addListener) {
      mql.addListener(mqlHandler);
    }
  }

  window.toggleDarkMode = toggle;
  window.applyMiniTiendAITheme = applyTheme;

  document.addEventListener('DOMContentLoaded', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') || getInitialTheme());
  });
})();
