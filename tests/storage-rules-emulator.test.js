import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
// Storage cross-service rules resolve Firestore in the Firebase CLI project,
// so the test context must use the same local-emulator project id.
const projectId = 'minitiendai';
const emulatorConfigured = Boolean(
  process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST
);
const storageRuleTest = emulatorConfigured ? it : it.skip;
let testEnv;

function storage(context) {
  return context.storage(`gs://${projectId}.appspot.com`);
}

function imageBytes(size = 4) {
  return new Uint8Array(size).fill(1);
}

// Cold emulator boot (Storage jar + cross-service rules load) exceeds vitest's
// 10s default hookTimeout — this suite never ran in CI before 2026-11-21, so
// the first real run surfaced the timeout. 120s matches the emulator spin-up
// budget of test:rules-style suites.
beforeAll(async () => {
  if (!emulatorConfigured) return;
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: readFileSync(join(repoRoot, 'firestore.rules'), 'utf8') },
    storage: { rules: readFileSync(join(repoRoot, 'storage.rules'), 'utf8') }
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection('stores').doc('published-store').set({
      userId: 'owner-1',
      publicationStatus: 'published',
      deployed: true
    });
    await db.collection('stores').doc('draft-store').set({
      userId: 'owner-1',
      publicationStatus: 'draft',
      deployed: false
    });
    await db.collection('stores').doc('legacy-store').set({
      userId: 'owner-2',
      deployed: true
    });

    const files = storage(context);
    await files.ref('stores/published-store/logo.png').put(imageBytes(), { contentType: 'image/png' });
    await files.ref('stores/draft-store/logo.png').put(imageBytes(), { contentType: 'image/png' });
    await files.ref('stores/legacy-store/logo.png').put(imageBytes(), { contentType: 'image/png' });
    await files.ref('users/owner-1/avatar.png').put(imageBytes(), { contentType: 'image/png' });
  });
}, 120_000);

afterAll(async () => {
  await testEnv?.cleanup();
});

describe('Storage publication and ownership rules', () => {
  storageRuleTest('exposes published and legacy-published store assets, but not drafts', async () => {
    const publicFiles = storage(testEnv.unauthenticatedContext());
    await assertSucceeds(publicFiles.ref('stores/published-store/logo.png').getMetadata());
    await assertSucceeds(publicFiles.ref('stores/legacy-store/logo.png').getMetadata());
    await assertFails(publicFiles.ref('stores/draft-store/logo.png').getMetadata());
  });

  storageRuleTest('allows draft preview only to the owner or an admin', async () => {
    await assertSucceeds(
      storage(testEnv.authenticatedContext('owner-1'))
        .ref('stores/draft-store/logo.png')
        .getMetadata()
    );
    await assertFails(
      storage(testEnv.authenticatedContext('stranger'))
        .ref('stores/draft-store/logo.png')
        .getMetadata()
    );
    await assertSucceeds(
      storage(testEnv.authenticatedContext('admin-1', { admin: true }))
        .ref('stores/draft-store/logo.png')
        .getMetadata()
    );
  });

  storageRuleTest('restricts store uploads to owners, images, and the size limit', async () => {
    const ownerFiles = storage(testEnv.authenticatedContext('owner-1'));
    const strangerFiles = storage(testEnv.authenticatedContext('stranger'));

    await assertSucceeds(
      ownerFiles.ref('stores/draft-store/new-image.png').put(imageBytes(), { contentType: 'image/png' })
    );
    await assertFails(
      strangerFiles.ref('stores/draft-store/other.png').put(imageBytes(), { contentType: 'image/png' })
    );
    await assertFails(
      ownerFiles.ref('stores/draft-store/payload.html').put(imageBytes(), { contentType: 'text/html' })
    );
    await assertFails(
      ownerFiles.ref('stores/draft-store/too-large.png').put(imageBytes(5 * 1024 * 1024), { contentType: 'image/png' })
    );
  });

  storageRuleTest('keeps user assets private to their owner and admins', async () => {
    await assertSucceeds(
      storage(testEnv.authenticatedContext('owner-1')).ref('users/owner-1/avatar.png').getMetadata()
    );
    await assertFails(
      storage(testEnv.unauthenticatedContext()).ref('users/owner-1/avatar.png').getMetadata()
    );
    await assertFails(
      storage(testEnv.authenticatedContext('stranger')).ref('users/owner-1/avatar.png').getMetadata()
    );
    await assertSucceeds(
      storage(testEnv.authenticatedContext('admin-1', { admin: true }))
        .ref('users/owner-1/avatar.png')
        .getMetadata()
    );
  });

  storageRuleTest('denies unrecognized storage namespaces', async () => {
    await assertFails(
      storage(testEnv.unauthenticatedContext()).ref('misc/public.txt').getMetadata()
    );
    expect(true).toBe(true);
  });

  storageRuleTest('rejects SVG uploads and only accepts the raster allowlist (audit B3)', async () => {
    const ownerFiles = storage(testEnv.authenticatedContext('owner-1'));

    await assertFails(
      ownerFiles.ref('stores/draft-store/icon.svg').put(imageBytes(), { contentType: 'image/svg+xml' })
    );
    await assertSucceeds(
      ownerFiles.ref('stores/draft-store/photo.avif').put(imageBytes(), { contentType: 'image/avif' })
    );
    await assertSucceeds(
      ownerFiles.ref('stores/draft-store/pic.gif').put(imageBytes(), { contentType: 'image/gif' })
    );
    await assertFails(
      ownerFiles.ref('users/owner-1/icon.svg').put(imageBytes(), { contentType: 'image/svg+xml' })
    );
  });

  storageRuleTest('makes objects immutable — overwriting an existing path is denied (audit B3)', async () => {
    const ownerFiles = storage(testEnv.authenticatedContext('owner-1'));

    await assertFails(
      ownerFiles.ref('stores/draft-store/logo.png').put(imageBytes(), { contentType: 'image/png' })
    );
    await assertFails(
      ownerFiles.ref('users/owner-1/avatar.png').put(imageBytes(), { contentType: 'image/png' })
    );
    // Replacement keeps working through delete + create on a fresh path.
    await assertSucceeds(ownerFiles.ref('stores/draft-store/logo.png').delete());
    await assertSucceeds(
      ownerFiles.ref('stores/draft-store/logo.png').put(imageBytes(), { contentType: 'image/png' })
    );
  });
});
