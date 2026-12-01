import '../../js/store-lifecycle.js';

const lifecycle = globalThis.MiniTiendAIStoreLifecycle;

export const STORE_LIFECYCLE_STATUS = lifecycle.STORE_LIFECYCLE_STATUS;

export function normalizeStoreLifecycleStatus(value) {
  return lifecycle.normalizeStoreLifecycleStatus(value);
}

export function getStoreLifecycleStatus(store) {
  return lifecycle.getStoreLifecycleStatus(store);
}

export function isStoreActive(store) {
  return lifecycle.isStoreActive(store);
}

export function filterActiveStores(stores) {
  return lifecycle.filterActiveStores(stores);
}
