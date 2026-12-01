import { describe, expect, it } from 'vitest';
import {
  createPublicationUpdate,
  getStorePublicationStatus,
  isStorePublished,
  PUBLICATION_STATUS
} from '../api/lib/store-publication.js';
import { normalizeStore } from '../api/stores/create.js';

describe('canonical store publication contract', () => {
  it('uses the canonical field when it is present', () => {
    expect(isStorePublished({ publicationStatus: 'published' })).toBe(true);
    expect(isStorePublished({ publicationStatus: 'draft' })).toBe(false);
    expect(isStorePublished({ publicationStatus: 'draft', deployed: true, published: true })).toBe(false);
    expect(isStorePublished({ publicationStatus: 'unknown', deployed: true })).toBe(false);
  });

  it('keeps a pre-migration fallback only for documents without the canonical field', () => {
    expect(getStorePublicationStatus({ deployed: true })).toBe(PUBLICATION_STATUS.PUBLISHED);
    expect(getStorePublicationStatus({ published: true })).toBe(PUBLICATION_STATUS.PUBLISHED);
    expect(getStorePublicationStatus({ deployed: false, published: false })).toBe(PUBLICATION_STATUS.DRAFT);
    expect(getStorePublicationStatus({ deployed: true }, { allowLegacy: false })).toBe(PUBLICATION_STATUS.DRAFT);
  });

  it('writes canonical and compatibility fields together', () => {
    const changedAt = new Date('2026-08-01T12:00:00.000Z');
    expect(createPublicationUpdate(PUBLICATION_STATUS.PUBLISHED, changedAt)).toEqual({
      publicationStatus: 'published',
      publicationStatusUpdatedAt: changedAt,
      deployed: true,
      deployedAt: changedAt,
      published: true,
      publishedAt: changedAt
    });
    expect(createPublicationUpdate(PUBLICATION_STATUS.DRAFT, changedAt)).toEqual({
      publicationStatus: 'draft',
      publicationStatusUpdatedAt: changedAt,
      deployed: false,
      deployedAt: null,
      published: false,
      publishedAt: null
    });
  });

  it('initializes every new store as a canonical draft', () => {
    const store = normalizeStore(
      { name: 'New Store', deployed: true, published: true, publicationStatus: 'published' },
      { uid: 'owner-1', email: 'owner@example.com', source: 'manual' }
    );
    expect(store).toMatchObject({
      publicationStatus: 'draft',
      deployed: false,
      deployedAt: null,
      published: false,
      publishedAt: null
    });
  });

  it.each(['es', 'en', 'pt'])('enables only the %s source language even when creation supplies other translated copies', defaultLocale => {
    const translations = { es: { name: 'Tienda' }, en: { name: 'Store' }, pt: { name: 'Loja' } };
    const store = normalizeStore(
      { name: 'New Store', defaultLocale, enabledLocales: ['es', 'en', 'pt'], translations },
      { uid: 'owner-1', email: 'owner@example.com', source: 'import' }
    );
    expect(store.enabledLocales).toEqual([defaultLocale]);
    expect(store.translations).toEqual(translations);
  });

  it('defaults missing or invalid locale input to a Spanish-only draft', () => {
    for (const raw of [{ name: 'New' }, { name: 'New', defaultLocale: 'invalid', enabledLocales: ['en', 'pt'] }]) {
      expect(normalizeStore(raw, { uid: 'owner-1', source: 'manual' })).toMatchObject({ defaultLocale: 'es', enabledLocales: ['es'] });
    }
  });

  it('rejects unsupported write states', () => {
    expect(() => createPublicationUpdate('live')).toThrow('Unsupported publication status');
  });
});
