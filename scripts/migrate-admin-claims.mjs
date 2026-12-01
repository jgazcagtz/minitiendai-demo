#!/usr/bin/env node

import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const { getFirebaseAuth, getFirestoreDb } = await import('../api/lib/firebase-admin.js');

const apply = process.argv.includes('--apply');
const auth = getFirebaseAuth();
const db = getFirestoreDb();

function valuesFromArg(name) {
  const prefix = `--${name}=`;
  return process.argv
    .filter((arg) => arg.startsWith(prefix))
    .flatMap((arg) => arg.slice(prefix.length).split(','))
    .map((value) => value.trim())
    .filter(Boolean);
}

function valuesFromEnv(name) {
  return String(process.env[name] || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

async function resolveCandidates() {
  const uids = new Set([...valuesFromEnv('ADMIN_UIDS'), ...valuesFromArg('uid')]);
  const emails = new Set([...valuesFromEnv('ADMIN_EMAILS'), ...valuesFromArg('email')]);

  const legacySnapshot = await db.collection('users').where('isSuperAdmin', '==', true).get();
  legacySnapshot.docs.forEach((doc) => uids.add(doc.id));

  for (const email of emails) {
    const user = await auth.getUserByEmail(email);
    uids.add(user.uid);
  }

  return [...uids];
}

async function main() {
  const uids = await resolveCandidates();
  if (uids.length === 0) {
    console.log('[admin-claims] No candidate admins found. No changes made.');
    return;
  }

  console.log(`[admin-claims] mode=${apply ? 'apply' : 'dry-run'} candidates=${uids.length}`);
  for (const uid of uids) {
    const user = await auth.getUser(uid);
    const alreadyAdmin = user.customClaims?.admin === true;
    console.log(`[admin-claims] uid=${uid} email=${user.email || 'none'} current_admin=${alreadyAdmin}`);
    if (!apply || alreadyAdmin) continue;

    await auth.setCustomUserClaims(uid, { ...(user.customClaims || {}), admin: true });
    await db.collection('users').doc(uid).set({ isSuperAdmin: true }, { merge: true });
    console.log(`[admin-claims] granted admin claim to uid=${uid}`);
  }

  if (!apply) {
    console.log('[admin-claims] Dry run complete. Re-run with --apply after reviewing the candidates.');
  } else {
    console.log('[admin-claims] Apply complete. Existing sessions must refresh their ID token.');
  }
}

main().catch((error) => {
  console.error('[admin-claims] fatal:', error.message);
  process.exitCode = 1;
});
