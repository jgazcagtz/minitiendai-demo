#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// Initial production provisioning only. Never rotate retained financial secrets
// or overwrite an established provider rollout when this command is rerun.
const expectedProject = 'prj_mno29oTn1ONM3kzAHMrfOtYbaMVX';
const expectedTeam = 'team_J377dyMMrmOFlda51Kxwbwzj';
const project = JSON.parse(fs.readFileSync('.vercel/project.json', 'utf8'));
if (project.projectId !== expectedProject || project.orgId !== expectedTeam) {
  throw new Error('Refusing payment provisioning: the linked production project does not match.');
}
const apply = process.argv.includes('--apply');
const cli = path.join(process.env.APPDATA || '', 'npm/node_modules/vercel/dist/vc.js');
if (!fs.existsSync(cli)) throw new Error('The authenticated Vercel CLI is required.');
function request(endpoint, body) {
  const args = [cli, 'api', endpoint];
  if (body) args.push('--method', 'POST', '--input', '-');
  const result = spawnSync(process.execPath, args, {
    encoding: 'utf8', input: body ? JSON.stringify(body) : undefined
  });
  if (result.status !== 0) throw new Error(`Vercel request failed (exit ${result.status}); secret output suppressed.`);
  return result.stdout ? JSON.parse(result.stdout) : {};
}
const endpoint = `/v10/projects/${expectedProject}/env?teamId=${expectedTeam}`;
const production = request(endpoint).envs.filter((entry) => entry.target?.includes('production'));
const initial = {
  PAYMENT_MODE: 'live',
  PAYMENT_ORIGIN: 'https://minitiendai.com',
  PAYMENT_STRIPE_ENABLED: 'false',
  PAYMENT_MERCADOPAGO_ENABLED: 'false',
  PAYMENT_PAYPAL_ENABLED: 'false',
  PAYMENT_STRIPE_LIVE_APPROVED: 'false',
  PAYMENT_MERCADOPAGO_LIVE_APPROVED: 'false',
  PAYMENT_PAYPAL_LIVE_APPROVED: 'false'
};
for (const [key, value] of Object.entries(initial)) {
  const existing = production.find((entry) => entry.key === key);
  if (existing && (existing.type !== 'plain' || existing.value !== value)) {
    throw new Error(`Refusing to overwrite established production setting ${key}.`);
  }
}
const planned = [...Object.keys(initial), 'PAYMENT_CREDENTIAL_KEY', 'CRON_SECRET']
  .filter((key) => !production.some((entry) => entry.key === key));
console.log(JSON.stringify({ project: expectedProject, target: 'production', apply, missing: planned }));
if (apply) {
  for (const key of planned) {
    const secret = !(key in initial);
    const value = secret ? randomBytes(32).toString(key === 'PAYMENT_CREDENTIAL_KEY' ? 'base64' : 'base64url') : initial[key];
    request(endpoint, { key, value, type: secret ? 'sensitive' : 'plain', target: ['production'] });
    console.log(`[payments] initialized ${key}; value suppressed`);
  }
  console.log('[payments] Production checkout remains disabled for every provider. Existing secrets were preserved.');
}
