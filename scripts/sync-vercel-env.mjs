#!/usr/bin/env node

import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();

const apply = process.argv.includes('--apply');
const vercelCli = path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'vercel', 'dist', 'vc.js');
const project = JSON.parse(fs.readFileSync(path.resolve('.vercel/project.json'), 'utf8'));
const expectedProjectId = String(process.env.VERCEL_PROJECT_ID || '').trim();
const expectedTeamId = String(process.env.VERCEL_TEAM_ID || process.env.VERCEL_ORG_ID || '').trim();
const aiVariables = ['CEREBRAS_API_KEY', 'GLM_API_KEY', 'DEEPSEEK_API_KEY', 'FIRECRAWL_API_KEY']
  .filter(name => typeof process.env[name] === 'string' && process.env[name].trim().length > 0)
  .map(name => [name, process.env[name], true, ['production']]);
function requireAIProvider() {
  const cascadeVariables = aiVariables.filter(([name]) => name !== 'FIRECRAWL_API_KEY');
  if (cascadeVariables.length === 0) throw new Error('Configure CEREBRAS_API_KEY, GLM_API_KEY or DEEPSEEK_API_KEY.');
}
const sharedVariables = [
  // Production credentials must never be copied into a preview environment.
  ['FIREBASE_SERVICE_ACCOUNT', process.env.FIREBASE_SERVICE_ACCOUNT, true, ['production']],
  ...aiVariables,
  ['ALLOWED_ORIGIN', 'https://www.minitiendai.com', false, ['production']]
];

const customDomainsEnabled = String(process.env.CUSTOM_DOMAINS_ENABLED || '').trim().toLowerCase() === 'true';
const disableCustomDomains = ['CUSTOM_DOMAINS_ENABLED', 'false', false, ['production']];
const variables = customDomainsEnabled
  ? [
    // Stage a fail-safe disable before any credential/configuration change.
    // A concurrent build then fails closed until the final true write lands.
    disableCustomDomains,
    ...sharedVariables,
    ['VERCEL_PROJECT_ID', expectedProjectId, false, ['production']],
    ['VERCEL_TEAM_ID', expectedTeamId, false, ['production']],
    ['VERCEL_TOKEN', process.env.VERCEL_TOKEN, true, ['production']],
    // The enable flag is deliberately last: a failed credential/config write
    // must never leave the production API partially enabled.
    ['CUSTOM_DOMAINS_ENABLED', 'true', false, ['production']]
  ]
  : [
    // Disabling is deliberately first so an unrelated environment failure
    // cannot leave a previously enabled production mutation path active.
    disableCustomDomains,
    ...sharedVariables
  ];

if (expectedProjectId && project.projectId !== expectedProjectId) {
  throw new Error(
    `Refusing Vercel environment sync: linked project ${project.projectId} does not match expected ${expectedProjectId}.`
  );
}
if (expectedTeamId && project.orgId !== expectedTeamId) {
  throw new Error(
    `Refusing Vercel environment sync: linked team ${project.orgId} does not match expected ${expectedTeamId}.`
  );
}
if (apply && (!expectedProjectId || !expectedTeamId)) {
  throw new Error('Refusing Vercel environment sync: VERCEL_PROJECT_ID and VERCEL_TEAM_ID (or VERCEL_ORG_ID) are required.');
}

console.log(
  `[vercel-env] mode=${apply ? 'apply' : 'dry-run'} variables=${variables.length} targetProject=${project.projectId} targetTeam=${project.orgId}`
);
if (!apply) {
  requireAIProvider();
  for (const [name, value] of variables) {
    if (!value) throw new Error(`Missing local value for ${name}`);
  }
  console.log('[vercel-env] No changes made. Re-run with --apply to sync verified values.');
  process.exit(0);
}

for (const [name, value, sensitive, targets] of variables) {
  // Apply validates just in time so the leading fail-safe false write cannot
  // be blocked by an unrelated value that is only needed later in the sync.
  if (!value) throw new Error(`Missing local value for ${name}`);
  const body = JSON.stringify({
    key: name,
    value,
    type: sensitive ? 'sensitive' : 'plain',
    target: targets
  });
  const endpoint = `/v10/projects/${project.projectId}/env?teamId=${project.orgId}&upsert=true`;
  const args = [vercelCli, 'api', endpoint, '--method', 'POST', '--input', '-', '--silent'];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', input: body });
  if (result.status !== 0) {
    throw new Error(`Failed to configure ${name}: Vercel CLI exited with status ${result.status ?? 'unknown'}.`);
  }
  console.log(`[vercel-env] configured ${name} for ${targets.join(',')}`);
  // Preserve the leading fail-safe disable even when no supported AI key exists.
  if (name === 'CUSTOM_DOMAINS_ENABLED' && value === 'false') requireAIProvider();
}
