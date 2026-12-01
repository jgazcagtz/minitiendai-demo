import { describe, expect, it } from 'vitest';

import {
  BULK_IMPORT_SUSPECT_THRESHOLD,
  buildCleanupManifestCsv,
  classifyStoreCleanup,
  normalizeCleanupNameKey,
  runStoreCleanup
} from '../scripts/lib/store-cleanup.mjs';

const iso = days => new Date(Date.UTC(2026, 10, days)).toISOString();

function store(overrides = {}) {
  return {
    id: overrides.id || `store-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Tienda',
    userId: 'owner-1',
    lifecycleStatus: 'active',
    views: 0,
    createdAt: iso(1),
    ...overrides
  };
}

function classify(stores, { products = new Map(), orders = new Map(), users = new Map() } = {}) {
  return classifyStoreCleanup({
    stores,
    ownerEmailByUserId: users,
    productsByStoreId: products,
    ordersByStoreId: orders
  });
}

describe('classifyStoreCleanup — criterion (a): @minitiendai.test owners', () => {
  it('archives QA-owned stores even when they have content', () => {
    const qaStore = store({
      id: 'URskpRZYlAhuG027L4YR',
      name: 'La Esquina de Oaxaca',
      ownerEmail: 'qa.browser.7@minitiendai.test',
      views: 42
    });
    const result = classify([qaStore, store({ id: 'real', name: 'Real' })], {
      products: new Map([['URskpRZYlAhuG027L4YR', [{ price: 10 }]]])
    });

    expect(result.archive).toHaveLength(1);
    expect(result.archive[0]).toMatchObject({
      action: 'archive',
      docId: 'URskpRZYlAhuG027L4YR',
      motivo: 'qa_owner_minitiendai_test',
      productos: 1,
      vistas: 42
    });
    expect(result.manifestOnly).toEqual([]);
  });

  it('resolves the QA owner through users/{uid}.email too', () => {
    const qaStore = store({ id: 'qa2', userId: 'uid-qa', name: 'QA Store' });
    const result = classify([qaStore], { users: new Map([['uid-qa', 'qa.browser.2@minitiendai.test']]) });
    expect(result.archive.map(row => row.docId)).toEqual(['qa2']);
  });

  it('never touches inactive stores and flags other .test domains as evidence only', () => {
    const archivedQa = store({ id: 'already', name: 'Old', lifecycleStatus: 'archived', ownerEmail: 'x@minitiendai.test' });
    const otherTest = store({ id: 'other-test', name: 'Other', ownerEmail: 'troll@example.test' });
    const result = classify([archivedQa, otherTest]);

    expect(result.archive).toEqual([]);
    expect(result.manifestOnly).toHaveLength(1);
    expect(result.manifestOnly[0]).toMatchObject({ docId: 'other-test', motivo: 'test_domain_owner' });
    expect(result.stats.inactive).toBe(1);
  });
});

describe('classifyStoreCleanup — criterion (b): empty duplicates', () => {
  it('archives the empty copies of a duplicated name and reports the copies with content', () => {
    const stores = [
      store({ id: 'zen1', userId: 'u1', name: 'Zenith Tech Hub', views: 10, createdAt: iso(1) }),
      store({ id: 'zen2', userId: 'u1', name: 'zenith tech hub', createdAt: iso(2) }),
      store({ id: 'zen3', userId: 'u1', name: 'ZENITH  TECH HUB', createdAt: iso(3) })
    ];
    const result = classify(stores, {
      products: new Map([['zen1', [{ price: 5 }]]]),
      orders: new Map([['zen1', 3]])
    });

    expect(result.archive.map(row => row.docId)).toEqual(['zen2', 'zen3']);
    expect(result.archive.every(row => row.motivo === 'duplicate_empty')).toBe(true);
    expect(result.manifestOnly).toEqual([
      expect.objectContaining({ docId: 'zen1', motivo: 'duplicate_with_content', productos: 1, ordenes: 3 })
    ]);
  });

  it('keeps the newest copy when every copy is empty', () => {
    const stores = [
      store({ id: 'old', userId: 'u2', name: 'Dúo', createdAt: iso(1) }),
      store({ id: 'mid', userId: 'u2', name: 'Dúo', createdAt: iso(5) }),
      store({ id: 'new', userId: 'u2', name: 'Dúo', createdAt: iso(9) })
    ];
    const result = classify(stores);

    expect(result.archive.map(row => row.docId)).toEqual(['mid', 'old']);
    expect(result.manifestOnly).toEqual([]);
  });

  it('does not group stores from different owners or single stores', () => {
    const result = classify([
      store({ id: 'a', userId: 'u1', name: 'Unica' }),
      store({ id: 'b', userId: 'u2', name: 'Unica' })
    ]);
    expect(result.archive).toEqual([]);
    expect(result.manifestOnly).toEqual([]);
  });

  it('never archives a duplicate that has any content (products, orders or views)', () => {
    const withOrder = store({ id: 'd1', userId: 'u3', name: 'Dup' });
    const withView = store({ id: 'd2', userId: 'u3', name: 'Dup', views: 1 });
    const empty = store({ id: 'd3', userId: 'u3', name: 'Dup' });
    const result = classify([withOrder, withView, empty], {
      orders: new Map([['d1', 1]])
    });

    expect(result.archive.map(row => row.docId)).toEqual(['d3']);
    expect(result.manifestOnly.map(row => row.docId).sort()).toEqual(['d1', 'd2']);
  });
});

describe('classifyStoreCleanup — evidence-only flags', () => {
  it('flags suspect bulk imports and all-zero-price catalogs without mutating them', () => {
    const bulk = store({ id: 'casa', userId: 'u4', name: 'Casa Catalina' });
    const zeroPrice = store({ id: 'tracto', userId: 'u5', name: 'TractomotoGT' });
    const normal = store({ id: 'ok', userId: 'u6', name: 'OK' });
    const products = new Map([
      ['casa', Array.from({ length: BULK_IMPORT_SUSPECT_THRESHOLD + 1 }, () => ({ price: 10 }))],
      ['tracto', Array.from({ length: 20 }, () => ({ price: 0 }))],
      ['ok', [{ price: 0 }, { price: 5 }]]
    ]);
    const result = classify([bulk, zeroPrice, normal], { products });

    expect(result.archive).toEqual([]);
    const flags = Object.fromEntries(result.manifestOnly.map(row => [row.docId, row.motivo]));
    expect(flags.casa).toBe('bulk_import_suspect');
    expect(flags.tracto).toBe('catalog_zero_price');
    expect(flags.ok).toBeUndefined();
  });

  it('flags ownerless active stores as evidence', () => {
    const result = classify([store({ id: 'lost', userId: '', name: 'Sin dueño' })]);
    expect(result.manifestOnly).toEqual([
      expect.objectContaining({ docId: 'lost', motivo: 'owner_unresolved' })
    ]);
  });
});

describe('buildCleanupManifestCsv', () => {
  it('escapes commas and quotes and lists archive rows first', () => {
    const csv = buildCleanupManifestCsv({
      archive: [{ action: 'archive', docId: 'a1', nombre: 'Coma, S.A.', owner: 'qa@minitiendai.test', motivo: 'qa_owner_minitiendai_test', productos: 0, ordenes: 0, vistas: 0 }],
      manifestOnly: [{ action: 'manifest_only', docId: 'm1', nombre: 'Say "hi"', owner: 'x@example.test', motivo: 'test_domain_owner', productos: 3, ordenes: 1, vistas: 2 }]
    });
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('action,docId,nombre,owner,motivo,productos,ordenes,vistas');
    expect(lines[1]).toBe('archive,a1,"Coma, S.A.",qa@minitiendai.test,qa_owner_minitiendai_test,0,0,0');
    expect(lines[2]).toBe('manifest_only,m1,"Say ""hi""",x@example.test,test_domain_owner,3,1,2');
  });
});

// ─── Tool runner: dry-run mutates nothing, --apply archives only the strict set ──

function createFakeDb(collections) {
  const writes = [];
  const makeCollection = name => {
    const handle = {
      get: async () => ({
        docs: (collections[name] || []).map(({ id, data }) => ({ id, data: () => data }))
      }),
      select() { return handle; },
      doc(id) {
        return {
          set: async (data, opts) => {
            writes.push({ collection: name, id, data, opts });
          }
        };
      }
    };
    return handle;
  };
  return {
    db: { collection: makeCollection },
    writes
  };
}

function prodLikeCollections() {
  return {
    stores: [
      { id: 'qa1', data: { name: 'La Esquina de Oaxaca', userId: 'uid-qa', ownerEmail: 'qa.browser.7@minitiendai.test', views: 3 } },
      { id: 'dup-empty', data: { name: 'Café Luna', userId: 'uid-real', createdAt: iso(1) } },
      { id: 'dup-kept', data: { name: 'café luna', userId: 'uid-real', createdAt: iso(9), views: 4 } },
      { id: 'dup-content', data: { name: 'Café Luna', userId: 'uid-real', createdAt: iso(2), views: 1 } },
      { id: 'clean', data: { name: 'Tienda Serena', userId: 'uid-real2', views: 12 } },
      { id: 'already-archived', data: { name: 'Vieja', userId: 'uid-qa', lifecycleStatus: 'archived' } }
    ],
    users: [
      { id: 'uid-qa', data: { email: 'qa.browser.7@minitiendai.test', storeCount: 2 } },
      { id: 'uid-real', data: { email: 'real@gmail.com', storeCount: 3 } },
      { id: 'uid-real2', data: { email: 'real2@gmail.com', storeCount: 1 } }
    ],
    products: [
      { id: 'p1', data: { storeId: 'clean', price: 10 } },
      { id: 'p2', data: { storeId: 'clean', price: 0 } }
    ],
    orders: [
      { id: 'o1', data: { storeId: 'clean' } }
    ]
  };
}

// Expected strict archive set for prodLikeCollections():
//  - qa1                → owner @minitiendai.test
//  - dup-empty          → duplicate of uid-real/café luna with 0/0/0 (newest empty-kept? No:
//                         dup-kept has views=4 → non-empty; dup-empty archived)
//  NOT dup-content (views 1 → with content, manifest-only)
//  NOT dup-kept (kept non-empty copy)
//  NOT clean, NOT already-archived (inactive).
const EXPECTED_ARCHIVE_IDS = ['dup-empty', 'qa1'];

describe('runStoreCleanup', () => {
  it('dry-run performs zero writes and still reports the full manifest', async () => {
    const { db, writes } = createFakeDb(prodLikeCollections());
    const result = await runStoreCleanup({ db, mode: 'dry-run' });

    expect(writes).toEqual([]);
    expect(result.writes).toEqual([]);
    expect(result.ownerUpdates).toEqual([]);

    const csvArchiveIds = result.csv
      .trim().split('\n').slice(1)
      .filter(line => line.startsWith('archive,'))
      .map(line => line.split(',')[1])
      .sort();
    expect(csvArchiveIds).toEqual(EXPECTED_ARCHIVE_IDS);
    expect(csvArchiveIds).toEqual(result.classification.archive.map(row => row.docId).sort());
    expect(result.csv).toContain('manifest_only,dup-content,');
  });

  it('--apply archives exactly the strict set, never deletes, and mirrors the canonical archive write', async () => {
    const { db, writes } = createFakeDb(prodLikeCollections());
    const fixedNow = new Date('2026-11-07T20:00:00Z');
    const result = await runStoreCleanup({ db, mode: 'apply', now: () => fixedNow });

    const storeWrites = writes.filter(write => write.collection === 'stores');
    const userWrites = writes.filter(write => write.collection === 'users');
    expect(storeWrites.map(write => write.id).sort()).toEqual(EXPECTED_ARCHIVE_IDS);

    for (const write of storeWrites) {
      expect(write.opts).toEqual({ merge: true });
      expect(write.data.lifecycleStatus).toBe('archived');
      expect(write.data.archivedAt).toEqual(fixedNow);
      expect(write.data.archivedBy).toBe('system:admin-cleanup');
      expect(['qa_owner_minitiendai_test', 'duplicate_empty']).toContain(write.data.archivedReason);
      expect(write.data.publicationStatus).toBe('draft');
      // Nothing that looks like a delete ever happens.
      expect(Object.keys(write.data)).not.toContain('deleted');
    }

    // Owner bookkeeping: uid-qa loses its only active store; uid-real loses 1 of 3.
    const userWritesById = new Map(userWrites.map(write => [write.id, write.data]));
    expect(userWritesById.get('uid-qa').storeCount).toBe(0);
    expect(userWritesById.get('uid-real').storeCount).toBe(2);
    expect(userWritesById.has('uid-real2')).toBe(false);

    // Manifest reflects exactly what was touched.
    const manifestArchiveIds = result.csv
      .trim().split('\n').slice(1)
      .filter(line => line.startsWith('archive,'))
      .map(line => line.split(',')[1])
      .sort();
    expect(manifestArchiveIds).toEqual(storeWrites.map(write => write.id).sort());
  });

  it('rejects unknown modes', async () => {
    const { db } = createFakeDb(prodLikeCollections());
    await expect(runStoreCleanup({ db, mode: 'destroy' })).rejects.toThrow('Unknown cleanup mode');
  });

  it('counts orders through both storeId and storeIds references', async () => {
    const collections = prodLikeCollections();
    collections.orders.push({ id: 'o2', data: { storeIds: ['dup-content', 'ghost'] } });
    const { db, writes } = createFakeDb(collections);
    const result = await runStoreCleanup({ db, mode: 'dry-run' });

    const contentRow = result.classification.manifestOnly.find(row => row.docId === 'dup-content');
    expect(contentRow.ordenes).toBe(1); // counted via storeIds — still "with content", evidence-only
    expect(writes).toEqual([]);
  });
});

describe('normalizeCleanupNameKey', () => {
  it('matches the store-name guard normalization (trim, collapse, casefold)', () => {
    expect(normalizeCleanupNameKey('  Combos   Villa Clara ')).toBe('combos villa clara');
    expect(normalizeCleanupNameKey('Combos Villa Clara')).toBe(normalizeCleanupNameKey('combos   villa clara'));
  });
});
