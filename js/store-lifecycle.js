(function initializeStoreLifecycle(root) {
  'use strict';

  const STORE_LIFECYCLE_STATUS = Object.freeze({
    ACTIVE: 'active',
    ARCHIVED: 'archived',
    DELETING: 'deleting'
  });

  function hasOwn(source, field) {
    return Object.prototype.hasOwnProperty.call(source, field);
  }

  function normalizeStoreLifecycleStatus(value) {
    return Object.values(STORE_LIFECYCLE_STATUS).includes(value) ? value : null;
  }

  function getStoreLifecycleStatus(store) {
    const source = store && typeof store === 'object' ? store : {};

    // Existing stores predate lifecycleStatus and remain active. Once the
    // canonical field exists, unknown values fail closed as archived.
    if (!hasOwn(source, 'lifecycleStatus')) return STORE_LIFECYCLE_STATUS.ACTIVE;
    return normalizeStoreLifecycleStatus(source.lifecycleStatus) || STORE_LIFECYCLE_STATUS.ARCHIVED;
  }

  function isStoreActive(store) {
    return getStoreLifecycleStatus(store) === STORE_LIFECYCLE_STATUS.ACTIVE;
  }

  function filterActiveStores(stores) {
    return Array.isArray(stores) ? stores.filter(isStoreActive) : [];
  }

  const api = Object.freeze({
    STORE_LIFECYCLE_STATUS,
    normalizeStoreLifecycleStatus,
    getStoreLifecycleStatus,
    isStoreActive,
    filterActiveStores
  });

  root.MiniTiendAIStoreLifecycle = api;
  root.StoreLifecycle = api;
})(globalThis);
