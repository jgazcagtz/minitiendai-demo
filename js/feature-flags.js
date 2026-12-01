(function initializeMiniTiendaFeatureFlags(root) {
  'use strict';

  const FLAG_NAMES = Object.freeze(['storeStudioV3', 'customDomains']);

  function datasetKey(name) {
    return `feature${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  }

  function parseFlag(value, fallback = false) {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return fallback;
  }

  function readConfiguredFlags() {
    const htmlDataset = root.document?.documentElement?.dataset || {};
    const injected = root.__MINITIENDA_FEATURE_FLAGS__ || {};
    return Object.freeze(Object.fromEntries(FLAG_NAMES.map(name => [
      name,
      parseFlag(injected[name], parseFlag(htmlDataset[datasetKey(name)], false))
    ])));
  }

  let flags = readConfiguredFlags();

  const api = Object.freeze({
    FLAG_NAMES,
    all: () => flags,
    isEnabled: name => FLAG_NAMES.includes(name) && flags[name] === true,
    refresh: () => {
      flags = readConfiguredFlags();
      return flags;
    }
  });

  root.MiniTiendaFeatureFlags = api;
})(globalThis);
