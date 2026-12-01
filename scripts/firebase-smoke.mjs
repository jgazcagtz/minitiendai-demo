#!/usr/bin/env node

import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const { probeFirebase } = await import('../api/lib/firebase-admin.js');

try {
  await probeFirebase();
  console.log('[firebase-smoke] modular Firebase Admin read succeeded.');
} catch (error) {
  console.error(`[firebase-smoke] failed: ${error.message}`);
  process.exitCode = 1;
}
