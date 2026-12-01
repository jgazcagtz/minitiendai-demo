(function initializeStorePublication(root) {
  'use strict';

  const PUBLICATION_STATUS = Object.freeze({
    DRAFT: 'draft',
    PUBLISHED: 'published'
  });

  function normalizePublicationStatus(value) {
    return value === PUBLICATION_STATUS.PUBLISHED
      ? PUBLICATION_STATUS.PUBLISHED
      : value === PUBLICATION_STATUS.DRAFT
        ? PUBLICATION_STATUS.DRAFT
        : null;
  }

  function hasOwn(source, field) {
    return Object.prototype.hasOwnProperty.call(source, field);
  }

  function getStorePublicationStatus(store, options) {
    const source = store && typeof store === 'object' ? store : {};
    const allowLegacy = options?.allowLegacy !== false;

    // Once present, the canonical field is authoritative. Unknown canonical
    // values fail closed instead of reviving a stale legacy boolean.
    if (hasOwn(source, 'publicationStatus')) {
      return normalizePublicationStatus(source.publicationStatus) || PUBLICATION_STATUS.DRAFT;
    }

    if (allowLegacy && (source.deployed === true || source.published === true)) {
      return PUBLICATION_STATUS.PUBLISHED;
    }

    return PUBLICATION_STATUS.DRAFT;
  }

  function isStorePublished(store, options) {
    return getStorePublicationStatus(store, options) === PUBLICATION_STATUS.PUBLISHED;
  }

  function createPublicationUpdate(status, changedAt = null) {
    const normalized = normalizePublicationStatus(status);
    if (!normalized) throw new TypeError(`Unsupported publication status: ${status}`);

    const published = normalized === PUBLICATION_STATUS.PUBLISHED;
    return {
      publicationStatus: normalized,
      publicationStatusUpdatedAt: changedAt,
      deployed: published,
      deployedAt: published ? changedAt : null,
      published,
      publishedAt: published ? changedAt : null
    };
  }

  const api = Object.freeze({
    PUBLICATION_STATUS,
    normalizePublicationStatus,
    getStorePublicationStatus,
    isStorePublished,
    createPublicationUpdate
  });

  root.MiniTiendAIStorePublication = api;
  root.StorePublication = api;
})(globalThis);
