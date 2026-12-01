#!/usr/bin/env node
/**
 * scripts/admin_cleanup_stores.js
 *
 * Admin remediation for the 2026-11-07 store-misuse audit (46 flagged
 * stores: QA-owned stores from @minitiendai.test accounts, troll duplicates,
 * re-created stores, unvalidated bulk imports, zero-price catalogs).
 *
 * Modes:
 *   --dry-run (default)  Read-only. Produces the manifest CSV, touches nothing.
 *   --apply              Archives ONLY the strict criteria (never deletes):
 *                          (a) stores whose owner email is @minitiendai.test
 *                          (b) duplicate active stores (same owner + casefolded
 *                              name) with 0 products, 0 orders and 0 views
 *                        Everything else is manifest-only evidence.
 *   --manifest=<path>    Where to write the CSV manifest (default: stdout).
 *   --env-file=<path>    Load env vars (FIREBASE_SERVICE_ACCOUNT / project).
 *   --key=<path>         Service-account JSON path (alternative to env).
 *
 * Usage:
 *   node scripts/admin_cleanup_stores.js --env-file=.env.prod --dry-run \
 *     --manifest=docs/admin-cleanup-manifest-2026-11-07.csv
 *   node scripts/admin_cleanup_stores.js --env-file=.env.prod --apply
 *
 * Safety: no document is ever deleted; --apply writes lifecycleStatus
 * 'archived' (+ unpublished + archivedReason/cleanupBatch audit fields) and
 * recomputes owner storeCount, mirroring api/stores/lifecycle.js.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const hasFlag = name => args.includes(name);
const optionValue = name => {
  const match = args.find(arg => arg.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
};

const apply = hasFlag('--apply');
const dryRun = hasFlag('--dry-run');
if (apply && dryRun) {
  console.error('Choose either --apply or --dry-run, not both.');
  process.exit(2);
}
const mode = apply ? 'apply' : 'dry-run';
const manifestPath = optionValue('--manifest');
const keyPath = optionValue('--key');

// Environment first (audit-script pattern), then explicit --key override.
const { loadEnvFileFromArgs } = await import('./lib/load-env.mjs');
loadEnvFileFromArgs();
if (keyPath) {
  process.env.FIREBASE_SERVICE_ACCOUNT = fs.readFileSync(keyPath, 'utf8');
}

const { getFirebaseApp, getFirestoreDb, getFirebaseAuth } = await import('../api/lib/firebase-admin.js');
const { runStoreCleanup } = await import('./lib/store-cleanup.mjs');

const projectId = String(getFirebaseApp().options.projectId || '');
if (!projectId) {
  console.error('Refusing to run without an explicit Firebase project identity (set FIREBASE_SERVICE_ACCOUNT or FIREBASE_PROJECT_ID).');
  process.exit(2);
}
if (apply && projectId === 'minitiendai') {
  console.warn(`WARNING: --apply against PRODUCTION project ${projectId}. Only strict-criteria stores will be archived.`);
}

// Owner emails primarily come from store.ownerEmail / users docs; fall back
// to Firebase Auth for owners whose user document carries no email.
const auth = getFirebaseAuth();
const resolveMissingOwnerEmail = async uid => {
  try {
    return (await auth.getUser(uid)).email || '';
  } catch {
    return '';
  }
};

const db = getFirestoreDb();
const result = await runStoreCleanup({ db, mode, resolveMissingOwnerEmail });

if (manifestPath) {
  fs.writeFileSync(manifestPath, result.csv, 'utf8');
}

const summary = {
  mode: result.mode,
  batchId: result.batchId,
  projectId,
  manifest: manifestPath || '(stdout)',
  collections: result.collections,
  stats: result.classification.stats,
  archived: result.writes,
  ownerUpdates: result.ownerUpdates,
  manifestOnly: result.classification.manifestOnly.map(row => ({
    docId: row.docId, nombre: row.nombre, owner: row.owner, motivo: row.motivo
  }))
};
if (manifestPath) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(JSON.stringify({ ...summary, manifestOnly: `[${summary.manifestOnly.length} rows]` }, null, 2));
  console.log('--- manifest.csv ---');
  console.log(result.csv);
}
