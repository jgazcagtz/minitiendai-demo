#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPaymentSandboxFirestoreIndexes, createPaymentSandboxRouting, PAYMENT_SANDBOX } from './lib/payment-sandbox.mjs';

const root = resolve(import.meta.dirname, '..');
const config = createPaymentSandboxRouting(JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8')));
const indexes = createPaymentSandboxFirestoreIndexes(JSON.parse(await readFile(join(root, 'firestore.indexes.json'), 'utf8')));
const directory = join(root, '.private', 'payment-sandbox');
const output = join(directory, 'vercel.json');
// The Firebase CLI resolves paths relative to this private config directory and
// rejects ../ paths. An absolute rules path keeps the root rules authoritative.
const firebaseConfig = { firestore: { rules: join(root, 'firestore.rules'), indexes: 'firestore.indexes.json' } };
console.log(JSON.stringify({ ...PAYMENT_SANDBOX, target: 'preview', configPath: output,
  firestoreConfigPath: join(directory, 'firebase.json'), writes: process.argv.includes('--write-config') }, null, 2));
if (process.argv.includes('--write-config')) {
  await mkdir(directory, { recursive: true });
  await writeFile(output, `${JSON.stringify(config, null, 2)}\n`);
  await writeFile(join(directory, 'firestore.indexes.json'), `${JSON.stringify(indexes, null, 2)}\n`);
  await writeFile(join(directory, 'firebase.json'), `${JSON.stringify(firebaseConfig, null, 2)}\n`);
  console.log('Sandbox routing and Firestore configuration prepared locally. No cloud changes or deployment performed.');
}
