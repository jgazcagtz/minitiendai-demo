#!/usr/bin/env node
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnvFileFromArgs } from './lib/load-env.mjs';
import { paymentSandboxEnvironmentPlan, PAYMENT_SANDBOX } from './lib/payment-sandbox.mjs';

if (!process.argv.some(value => value.startsWith('--env-file='))) {
  throw new Error('An explicit private sandbox --env-file is required; production environment files are never loaded implicitly.');
}
loadEnvFileFromArgs();
const plan = paymentSandboxEnvironmentPlan(process.env);
const apply = process.argv.includes('--apply');
console.log(`[sandbox-env] mode=${apply ? 'apply' : 'dry-run'} project=${PAYMENT_SANDBOX.vercelProjectId} team=${PAYMENT_SANDBOX.vercelTeamId} target=preview`);
if (!apply) {
  console.log(`[sandbox-env] Validated ${plan.length} variables; no values displayed and no cloud changes made.`);
} else {
  const cli = join(process.env.APPDATA || '', 'npm', 'node_modules', 'vercel', 'dist', 'vc.js');
  for (const variable of plan) {
    const endpoint = `/v10/projects/${PAYMENT_SANDBOX.vercelProjectId}/env?teamId=${PAYMENT_SANDBOX.vercelTeamId}&upsert=true`;
    const result = spawnSync(process.execPath, [cli, 'api', endpoint, '--method', 'POST', '--input', '-', '--silent'], {
      encoding: 'utf8', input: JSON.stringify(variable)
    });
    if (result.status !== 0) throw new Error(`Sandbox sync stopped while writing ${variable.key}; provider output suppressed to protect credentials.`);
    console.log(`[sandbox-env] configured ${variable.key} for preview`);
  }
}
