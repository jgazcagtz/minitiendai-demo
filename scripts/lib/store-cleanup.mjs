// scripts/lib/store-cleanup.mjs
// Classification + execution core for scripts/admin_cleanup_stores.js
// (2026-11-07 misuse audit follow-up). Kept dependency-free and side-effect
// free except for the explicit `db` handles passed in, so unit tests can run
// the whole tool against an in-memory Firestore fake.
//
// Rules (fixed by the audit remediation brief):
//  - --apply ONLY archives (lifecycleStatus='archived'), never deletes.
//  - Strict archive criteria:
//      (a) owner email @minitiendai.test (QA accounts leaked into production)
//      (b) duplicate ACTIVE stores (same owner + case-folded name) that have
//          0 products, 0 orders and 0 views. Within a duplicate group the
//          copies with content (or the single newest copy when every copy is
//          empty) are preserved.
//  - Everything else (duplicates with content, other .test owners, suspect
//    bulk imports, all-zero-price catalogs, ownerless stores) is reported in
//    the manifest CSV without any mutation.

import { isStoreActive } from '../../api/lib/store-lifecycle.js';
import '../../js/qa-firebreak.js';

const QA_FIREBREAK = globalThis.MiniTiendAIQaFirebreak;

/** Strict archive criterion (a). */
export const QA_OWNER_ARCHIVE_DOMAIN = '@minitiendai.test';
/** Evidence-only threshold: Casa Catalina 1,431 / MediJur 508 both exceed it. */
export const BULK_IMPORT_SUSPECT_THRESHOLD = 400;

export function normalizeCleanupNameKey(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function resolveOwnerEmail(store, ownerEmailByUserId = new Map()) {
  const direct = String(store?.ownerEmail ?? '').trim().toLowerCase();
  if (direct) return direct;
  const mapped = ownerEmailByUserId.get(String(store?.userId ?? ''));
  return String(mapped ?? '').trim().toLowerCase();
}

export function createdAtMs(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function storeViews(store) {
  return Math.max(0, Number(store?.views ?? store?.viewCount ?? 0) || 0);
}

function buildRow(store, action, reason, context) {
  const products = context.productsByStoreId.get(store.id) || [];
  return {
    action,
    docId: store.id,
    nombre: String(store.name ?? store.storeName ?? '').trim(),
    owner: resolveOwnerEmail(store, context.ownerEmailByUserId),
    ownerId: String(store.userId ?? ''),
    motivo: reason,
    productos: products.length,
    ordenes: context.ordersByStoreId.get(store.id) || 0,
    vistas: storeViews(store)
  };
}

/**
 * Pure classification. `stores` are raw store documents ({id, ...data}).
 * Returns { archive, manifestOnly, stats }; `archive` rows are exactly the
 * documents an --apply run may archive, `manifestOnly` rows are evidence
 * only.
 */
export function classifyStoreCleanup({
  stores = [],
  ownerEmailByUserId = new Map(),
  productsByStoreId = new Map(),
  ordersByStoreId = new Map()
} = {}) {
  const context = { ownerEmailByUserId, productsByStoreId, ordersByStoreId };
  const archive = [];
  const manifestOnly = [];
  const active = [];
  let inactive = 0;

  for (const store of stores) {
    if (!store || !store.id) continue;
    if (!isStoreActive(store)) {
      inactive += 1;
      continue;
    }
    active.push(store);
  }

  // Criterion (a): QA-owned (@minitiendai.test) stores are archived outright,
  // regardless of content — they must not exist in production at all.
  const qaOwnedIds = new Set();
  for (const store of active) {
    const email = resolveOwnerEmail(store, ownerEmailByUserId);
    if (email.endsWith(QA_OWNER_ARCHIVE_DOMAIN)) {
      qaOwnedIds.add(store.id);
      archive.push(buildRow(store, 'archive', 'qa_owner_minitiendai_test', context));
    } else if (email && QA_FIREBREAK.isReservedTestEmail(email)) {
      manifestOnly.push(buildRow(store, 'manifest_only', 'test_domain_owner', context));
    }
  }

  // Criterion (b): duplicates among the remaining active stores. Only stores
  // with a known owner participate — ownerless documents cannot be safely
  // grouped by owner+name.
  const duplicateGroups = new Map();
  for (const store of active) {
    if (qaOwnedIds.has(store.id)) continue;
    const nameKey = normalizeCleanupNameKey(store.name ?? store.storeName);
    if (!store.userId || !nameKey) continue;
    const key = `${String(store.userId)}|${nameKey}`;
    const group = duplicateGroups.get(key) || [];
    group.push(store);
    duplicateGroups.set(key, group);
  }

  const accounted = new Set([...archive, ...manifestOnly].map(row => row.docId));
  for (const group of duplicateGroups.values()) {
    if (group.length < 2) continue;

    const isEmpty = store => {
      const row = buildRow(store, 'archive', '', context);
      return row.productos === 0 && row.ordenes === 0 && row.vistas === 0;
    };
    const empties = group.filter(isEmpty);
    const withContent = group.filter(store => !empties.includes(store));

    let toArchive = empties;
    if (empties.length === group.length) {
      // Every copy is empty: keep the newest copy so the owner still has one
      // store under that name, archive the rest.
      const keep = empties.reduce((best, current) => (
        createdAtMs(current.createdAt) >= createdAtMs(best.createdAt) ? current : best
      ));
      toArchive = empties.filter(store => store !== keep);
    }

    for (const store of toArchive) {
      accounted.add(store.id);
      archive.push(buildRow(store, 'archive', 'duplicate_empty', context));
    }
    for (const store of withContent) {
      accounted.add(store.id);
      manifestOnly.push(buildRow(store, 'manifest_only', 'duplicate_with_content', context));
    }
  }

  // Evidence flags for everything not already accounted for.
  const ownerless = new Set(
    active.filter(store => !store.userId && !resolveOwnerEmail(store, ownerEmailByUserId)).map(store => store.id)
  );
  for (const store of active) {
    if (accounted.has(store.id)) continue;
    const products = productsByStoreId.get(store.id) || [];
    if (ownerless.has(store.id)) {
      manifestOnly.push(buildRow(store, 'manifest_only', 'owner_unresolved', context));
      continue;
    }
    if (products.length >= BULK_IMPORT_SUSPECT_THRESHOLD) {
      accounted.add(store.id);
      manifestOnly.push(buildRow(store, 'manifest_only', 'bulk_import_suspect', context));
      continue;
    }
    if (products.length > 0 && products.every(product => Number(product?.price ?? NaN) === 0)) {
      accounted.add(store.id);
      manifestOnly.push(buildRow(store, 'manifest_only', 'catalog_zero_price', context));
    }
  }

  archive.sort((a, b) => a.docId.localeCompare(b.docId));
  manifestOnly.sort((a, b) => a.docId.localeCompare(b.docId) || a.motivo.localeCompare(b.motivo));

  return {
    archive,
    manifestOnly,
    stats: {
      stores: stores.filter(Boolean).length,
      active: active.length,
      inactive,
      archiveCandidates: archive.length,
      manifestOnlyRows: manifestOnly.length
    }
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Manifest CSV: exactly what the run saw (and, on --apply, touched). */
export function buildCleanupManifestCsv({ archive = [], manifestOnly = [] } = {}) {
  const header = 'action,docId,nombre,owner,motivo,productos,ordenes,vistas';
  const lines = [header];
  for (const row of [...archive, ...manifestOnly]) {
    lines.push([
      row.action, row.docId, row.nombre, row.owner, row.motivo,
      row.productos, row.ordenes, row.vistas
    ].map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

async function snapshotDocs(db, collection, selectedFields = null) {
  let query = db.collection(collection);
  if (selectedFields) query = query.select(...selectedFields);
  const snapshot = await query.get();
  return snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() || {} }));
}

/**
 * Full tool run against a Firestore-like `db`:
 *   collection(name).get() and collection(name).select(...fields).get()
 *   collection(name).doc(id).set(data, { merge: true })
 * mode 'dry-run' performs zero writes; mode 'apply' archives exactly the
 * classification's `archive` rows and recomputes owner storeCount.
 */
export async function runStoreCleanup({
  db,
  mode = 'dry-run',
  batchId = `admin-cleanup-${new Date().toISOString().slice(0, 10)}`,
  now = () => new Date(),
  resolveMissingOwnerEmail = null
} = {}) {
  if (mode !== 'dry-run' && mode !== 'apply') {
    throw new Error(`Unknown cleanup mode: ${mode}`);
  }

  const [storeDocs, userDocs, productDocs, orderDocs] = await Promise.all([
    snapshotDocs(db, 'stores'),
    snapshotDocs(db, 'users'),
    snapshotDocs(db, 'products', ['storeId', 'price']),
    snapshotDocs(db, 'orders', ['storeId', 'storeIds'])
  ]);

  const stores = storeDocs.map(doc => ({ id: doc.id, ...doc.data }));

  const ownerEmailByUserId = new Map();
  for (const doc of userDocs) {
    const email = String(doc.data.email ?? '').trim().toLowerCase();
    if (email) ownerEmailByUserId.set(doc.id, email);
  }
  if (typeof resolveMissingOwnerEmail === 'function') {
    const missing = stores.filter(store => store.userId && !resolveOwnerEmail(store, ownerEmailByUserId));
    for (const store of missing) {
      try {
        const email = await resolveMissingOwnerEmail(String(store.userId));
        if (email) ownerEmailByUserId.set(String(store.userId), String(email).toLowerCase());
      } catch { /* Best-effort enrichment only. */ }
    }
  }

  const productsByStoreId = new Map();
  for (const doc of productDocs) {
    const storeId = String(doc.data.storeId ?? '');
    if (!storeId) continue;
    const list = productsByStoreId.get(storeId) || [];
    list.push({ price: doc.data.price });
    productsByStoreId.set(storeId, list);
  }

  const ordersByStoreId = new Map();
  for (const doc of orderDocs) {
    const targets = new Set();
    if (doc.data.storeId) targets.add(String(doc.data.storeId));
    if (Array.isArray(doc.data.storeIds)) {
      doc.data.storeIds.filter(Boolean).forEach(id => targets.add(String(id)));
    }
    for (const storeId of targets) {
      ordersByStoreId.set(storeId, (ordersByStoreId.get(storeId) || 0) + 1);
    }
  }

  const classification = classifyStoreCleanup({
    stores,
    ownerEmailByUserId,
    productsByStoreId,
    ordersByStoreId
  });

  const writes = [];
  const ownerUpdates = [];
  if (mode === 'apply' && classification.archive.length > 0) {
    const archivedIds = new Set(classification.archive.map(row => row.docId));
    const stamp = now();

    for (const row of classification.archive) {
      // Mirrors the canonical archive write in api/stores/lifecycle.js
      // (unpublish + lifecycle fields); adds audit-trail fields for this run.
      await db.collection('stores').doc(row.docId).set({
        publicationStatus: 'draft',
        publicationStatusUpdatedAt: stamp,
        deployed: false,
        deployedAt: null,
        published: false,
        lifecycleStatus: 'archived',
        lifecycleStatusUpdatedAt: stamp,
        archivedAt: stamp,
        archivedBy: 'system:admin-cleanup',
        archivedReason: row.motivo,
        cleanupBatch: batchId,
        updatedAt: stamp
      }, { merge: true });
      writes.push({ docId: row.docId, motivo: row.motivo });
    }

    // Recompute active storeCount for every affected owner, matching the
    // canonical archive transaction's owner bookkeeping.
    const activeCountsBefore = new Map();
    for (const store of stores) {
      if (!isStoreActive(store) || !store.userId) continue;
      activeCountsBefore.set(String(store.userId), (activeCountsBefore.get(String(store.userId)) || 0) + 1);
    }
    const affectedOwners = new Set(
      classification.archive.map(row => row.ownerId).filter(Boolean)
    );
    for (const ownerId of affectedOwners) {
      const before = activeCountsBefore.get(ownerId) || 0;
      const archivedForOwner = classification.archive.filter(row => row.ownerId === ownerId).length;
      const count = Math.max(0, before - archivedForOwner);
      await db.collection('users').doc(ownerId).set({
        storeCount: count,
        updatedAt: stamp
      }, { merge: true });
      ownerUpdates.push({ ownerId, storeCount: count });
    }
  }

  return {
    mode,
    batchId,
    classification,
    csv: buildCleanupManifestCsv(classification),
    writes,
    ownerUpdates,
    collections: {
      stores: storeDocs.length,
      users: userDocs.length,
      products: productDocs.length,
      orders: orderDocs.length
    }
  };
}
