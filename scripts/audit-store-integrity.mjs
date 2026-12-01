#!/usr/bin/env node

import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const { FieldValue, getFirestoreDb } = await import('../api/lib/firebase-admin.js');

const apply = process.argv.includes('--apply');
const db = getFirestoreDb();

async function ownerCandidates(storeId, storeData) {
  const candidates = new Set();
  for (const value of [storeData.userId, storeData.ownerId]) {
    if (typeof value === 'string' && value) candidates.add(value);
  }

  const sameIdUser = await db.collection('users').doc(storeId).get();
  if (sameIdUser.exists) candidates.add(storeId);

  for (const collectionName of ['products', 'categories', 'orders']) {
    const snapshot = await db.collection(collectionName).where('storeId', '==', storeId).get();
    snapshot.docs.forEach((doc) => {
      const data = doc.data() || {};
      for (const value of [data.ownerId, data.userId]) {
        if (typeof value === 'string' && value) candidates.add(value);
      }
    });
  }

  return [...candidates];
}

async function main() {
  const [storesSnapshot, usersSnapshot] = await Promise.all([
    db.collection('stores').get(),
    db.collection('users').get()
  ]);
  const counts = new Map();
  const ownerless = [];

  for (const storeDoc of storesSnapshot.docs) {
    const data = storeDoc.data() || {};
    let ownerId = typeof data.userId === 'string' ? data.userId : '';
    if (!ownerId) {
      const candidates = await ownerCandidates(storeDoc.id, data);
      ownerless.push({ storeId: storeDoc.id, candidates });
      if (candidates.length === 1) {
        ownerId = candidates[0];
        if (apply) {
          await storeDoc.ref.set({ userId: ownerId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
      }
    }
    if (ownerId) counts.set(ownerId, (counts.get(ownerId) || 0) + 1);
  }

  let counterChanges = 0;
  for (const userDoc of usersSnapshot.docs) {
    const data = userDoc.data() || {};
    const expected = counts.get(userDoc.id) || 0;
    if (Number(data.storeCount) === expected) continue;
    counterChanges += 1;
    if (apply) {
      await userDoc.ref.set({
        storeCount: expected,
        storesCreated: Math.max(Number(data.storesCreated) || 0, expected),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }
  }

  const repairable = ownerless.filter((entry) => entry.candidates.length === 1);
  const ambiguous = ownerless.filter((entry) => entry.candidates.length !== 1);
  console.log(JSON.stringify({
    mode: apply ? 'apply' : 'dry-run',
    stores: storesSnapshot.size,
    users: usersSnapshot.size,
    ownerless: ownerless.length,
    repairable: repairable.length,
    ambiguous: ambiguous.map((entry) => ({ storeId: entry.storeId, candidateCount: entry.candidates.length })),
    counterChanges
  }, null, 2));

  if (!apply) console.log('[integrity] Dry run only. Re-run with --apply to perform deterministic repairs.');
}

main().catch((error) => {
  console.error('[integrity] fatal:', error.message);
  process.exitCode = 1;
});
