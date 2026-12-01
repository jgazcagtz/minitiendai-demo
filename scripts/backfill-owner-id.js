#!/usr/bin/env node
/**
 * scripts/backfill-owner-id.js
 *
 * One-shot migration that stamps `ownerId` on legacy documents so the new
 * Firestore rules (which authorize writes via `resource.data.ownerId`) can
 * approve updates/deletes on pre-existing rows.
 *
 * Why this is needed:
 *   Our rules used to call `exists()` + `get()` on the parent store per write,
 *   which added two blocking reads to every product/category mutation. We
 *   replaced that with a denormalized `ownerId` field. New writes include it;
 *   legacy writes don't. Until this script runs once, legacy docs become
 *   invisible-to-update under the new rules.
 *
 * Collections migrated:
 *   - products     → ownerId = stores.{storeId}.userId
 *   - categories   → ownerId = stores.{storeId}.userId
 *   - orders       → ownerId = stores.{storeId}.userId
 *
 * Usage (local with a raw service-account JSON file):
 *   node scripts/backfill-owner-id.js --key=./sa.json --dry-run
 *   node scripts/backfill-owner-id.js --key=./sa.json
 *
 * Usage (Vercel: pulled .env.local via `vercel env pull`):
 *   node scripts/backfill-owner-id.js --env-file=.env.local --dry-run
 *   node scripts/backfill-owner-id.js --env-file=.env.local
 *   (this parses the file manually so escaped \n inside the private_key
 *    survives — Node's --env-file flag mangles multi-line quoted values.)
 *
 * Usage (GOOGLE_APPLICATION_CREDENTIALS):
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json
 *   node scripts/backfill-owner-id.js --dry-run
 *
 * Safe to re-run — already-backfilled docs are skipped.
 */

import { applicationDefault, cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'fs';
import path from 'path';

const DRY_RUN = process.argv.includes('--dry-run');
const BATCH_SIZE = 400; // Firestore hard cap is 500; leave headroom.

/**
 * Extract FIREBASE_SERVICE_ACCOUNT from a .env.local file without letting
 * Node's --env-file parser touch it. The private_key field contains escape
 * sequences (\n) that the built-in parser turns into real newlines, which
 * breaks JSON.parse.
 *
 * We find the line, strip the surrounding quotes Vercel writes, and let
 * JSON.parse handle the escape sequences natively.
 */
function readEnvFileValue(envPath, key) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.startsWith(key + '=')) continue;
        let value = line.slice(key.length + 1);

        // Vercel wraps JSON values in double quotes. Some pull outputs span
        // multiple physical lines when the value itself contains a newline —
        // but Vercel writes each real newline as \n, so a single line is the
        // normal case. Handle both just in case.
        if (value.startsWith('"')) {
            // Consume lines until the closing quote (not preceded by backslash).
            while (!/(?:^|[^\\])"$/.test(value) && i + 1 < lines.length) {
                i++;
                value += '\n' + lines[i];
            }
            value = value.slice(1, -1);
        }
        return value;
    }
    return null;
}

function initAdmin() {
    if (getApps().length) return getApp();

    // 1. --env-file=<path> — read the Vercel-pulled file manually.
    const envFileArg = process.argv.find(a => a.startsWith('--env-file='));
    if (envFileArg) {
        const envPath = path.resolve(envFileArg.slice('--env-file='.length));
        const svcJson = readEnvFileValue(envPath, 'FIREBASE_SERVICE_ACCOUNT');
        if (!svcJson) {
            throw new Error(`FIREBASE_SERVICE_ACCOUNT not found in ${envPath}`);
        }
        const creds = JSON.parse(svcJson);
        return initializeApp({ credential: cert(creds) });
    }

    // 2. Inline JSON env var (same var used by api/lib/auth-middleware.js).
    const svcJson = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (svcJson) {
        const creds = JSON.parse(svcJson);
        return initializeApp({ credential: cert(creds) });
    }

    // 3. --key=<path> CLI flag pointing at a service-account JSON file.
    const keyArg = process.argv.find(a => a.startsWith('--key='));
    if (keyArg) {
        const keyPath = path.resolve(keyArg.slice('--key='.length));
        const creds = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
        return initializeApp({ credential: cert(creds) });
    }

    // 4. Falls back to GOOGLE_APPLICATION_CREDENTIALS env var.
    return initializeApp({ credential: applicationDefault() });
}

async function loadStoreOwners(db) {
    console.log('[backfill] loading stores...');
    const snap = await db.collection('stores').get();
    const map = new Map();
    for (const doc of snap.docs) {
        const data = doc.data() || {};
        if (typeof data.userId === 'string' && data.userId) {
            map.set(doc.id, data.userId);
        }
    }
    console.log(`[backfill] resolved owner for ${map.size}/${snap.size} stores`);
    return map;
}

async function backfillCollection(db, collectionName, storeOwners) {
    console.log(`[backfill] scanning ${collectionName}...`);
    const query = db.collection(collectionName);
    let lastDoc = null;
    let scanned = 0;
    let patched = 0;
    let missingStore = 0;
    let alreadyOk = 0;

    // Page through to avoid holding the whole collection in memory.
    for (;;) {
        let pageQuery = query.orderBy('__name__').limit(500);
        if (lastDoc) pageQuery = pageQuery.startAfter(lastDoc);
        const page = await pageQuery.get();
        if (page.empty) break;

        let batch = db.batch();
        let ops = 0;
        for (const doc of page.docs) {
            scanned++;
            const data = doc.data() || {};
            if (typeof data.ownerId === 'string' && data.ownerId) {
                alreadyOk++;
                continue;
            }
            const storeId = typeof data.storeId === 'string' ? data.storeId : '';
            const owner = storeOwners.get(storeId);
            if (!owner) {
                missingStore++;
                continue;
            }

            if (DRY_RUN) {
                patched++;
                continue;
            }
            batch.update(doc.ref, { ownerId: owner });
            patched++;
            ops++;
            if (ops >= BATCH_SIZE) {
                await batch.commit();
                batch = db.batch();
                ops = 0;
            }
        }
        if (!DRY_RUN && ops > 0) await batch.commit();

        lastDoc = page.docs[page.docs.length - 1];
        if (page.size < 500) break;
    }

    console.log(
        `[backfill] ${collectionName}: scanned=${scanned} patched=${patched} ` +
        `already=${alreadyOk} missing_store=${missingStore}` +
        (DRY_RUN ? ' (dry run — no writes)' : '')
    );
    return { scanned, patched, alreadyOk, missingStore };
}

async function main() {
    const app = initAdmin();
    const db = getFirestore(app);
    if (DRY_RUN) console.log('[backfill] *** DRY RUN — no writes will be performed ***');

    const storeOwners = await loadStoreOwners(db);

    const results = {};
    for (const coll of ['products', 'categories', 'orders']) {
        results[coll] = await backfillCollection(db, coll, storeOwners);
    }

    console.log('[backfill] done.');
    console.log(JSON.stringify(results, null, 2));
}

main().catch(err => {
    console.error('[backfill] fatal:', err);
    process.exit(1);
});
