import '../../js/store-publication.js';

const publication = globalThis.MiniTiendAIStorePublication;

export const PUBLICATION_STATUS = publication.PUBLICATION_STATUS;

export function normalizePublicationStatus(value) {
  return publication.normalizePublicationStatus(value);
}

export function getStorePublicationStatus(store, options = {}) {
  return publication.getStorePublicationStatus(store, options);
}

export function isStorePublished(store, options = {}) {
  return publication.isStorePublished(store, options);
}

export function createPublicationUpdate(status, changedAt = null) {
  return publication.createPublicationUpdate(status, changedAt);
}
