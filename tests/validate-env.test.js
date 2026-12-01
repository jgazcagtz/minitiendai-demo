import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

function runValidation(overrides = {}) {
  const env = { ...process.env };
  [
    'FIREBASE_SERVICE_ACCOUNT',
    'FIREBASE_PROJECT_ID',
    'CEREBRAS_API_KEY',
    'DEEPSEEK_API_KEY',
    'POE_API_KEY',
    'CUSTOM_DOMAINS_ENABLED',
    'VERCEL_TOKEN',
    'VERCEL_PROJECT_ID',
    'VERCEL_TEAM_ID',
    'VERCEL_ORG_ID'
  ].forEach(name => delete env[name]);
  Object.assign(env, {
    FIREBASE_PROJECT_ID: 'fixture-project',
    CEREBRAS_API_KEY: 'fixture-provider-key',
    ...overrides
  });
  return spawnSync(process.execPath, ['scripts/validate-env.mjs'], {
    cwd: projectRoot,
    encoding: 'utf8',
    env,
    timeout: 60_000
  });
}

// Child-process spawns contend for CPU on cold CI runners: sequential + generous
// timeouts keep the first run as deterministic as the following ones.
describe.sequential('deployment environment validation', { timeout: 60_000 }, () => {
  it('does not accept a retired Poe key as the only AI provider', () => {
    const result = runValidation({ CEREBRAS_API_KEY: '', POE_API_KEY: 'retired-provider-key' });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('[env] AI providers configured: 0');
    expect(result.stderr).toContain('Configure CEREBRAS_API_KEY, GLM_API_KEY or DEEPSEEK_API_KEY.');
  });

  it.each(['CEREBRAS_API_KEY', 'DEEPSEEK_API_KEY'])('accepts %s as the sole supported AI provider', key => {
    const result = runValidation({ CEREBRAS_API_KEY: '', [key]: 'fixture-provider-key' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('[env] AI providers configured: 1');
  });

  it('fails closed when custom domains are enabled without Vercel authorization', () => {
    const result = runValidation({ CUSTOM_DOMAINS_ENABLED: 'true' });
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toContain(
      'CUSTOM_DOMAINS_ENABLED requires: VERCEL_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID or VERCEL_ORG_ID.'
    );
  });

  it('accepts complete server-only custom-domain configuration', () => {
    const result = runValidation({
      CUSTOM_DOMAINS_ENABLED: 'true',
      VERCEL_TOKEN: 'fixture-project-token',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture'
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('[env] Custom domains: enabled');
  });
});
