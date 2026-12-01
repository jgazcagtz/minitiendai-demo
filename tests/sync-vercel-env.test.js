import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const scriptPath = path.join(projectRoot, 'scripts', 'sync-vercel-env.mjs');
const temporaryDirectories = [];

function fixtureProject() {
  const directory = mkdtempSync(path.join(tmpdir(), 'minitienda-vercel-env-'));
  temporaryDirectories.push(directory);
  mkdirSync(path.join(directory, '.vercel'));
  writeFileSync(
    path.join(directory, '.vercel', 'project.json'),
    JSON.stringify({ projectId: 'prj_fixture', orgId: 'team_fixture' })
  );
  const appData = path.join(directory, 'appdata');
  const cliDirectory = path.join(appData, 'npm', 'node_modules', 'vercel', 'dist');
  const capturePath = path.join(directory, 'vercel-cli-calls.jsonl');
  mkdirSync(cliDirectory, { recursive: true });
  writeFileSync(
    path.join(cliDirectory, 'vc.js'),
    `const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  fs.appendFileSync(process.env.VERCEL_TEST_CAPTURE, JSON.stringify({
    args: process.argv.slice(2),
    body: JSON.parse(input)
  }) + '\\n');
  const body = JSON.parse(input);
  if (process.env.VERCEL_TEST_FAIL === 'true' || process.env.VERCEL_TEST_FAIL_KEY === body.key) {
    process.stderr.write(input);
    process.exitCode = 1;
  }
});
`
  );
  return { appData, capturePath, directory };
}

function runSync(args = [], overrides = {}) {
  const fixture = fixtureProject();
  const env = { ...process.env };
  [
    'CUSTOM_DOMAINS_ENABLED',
    'VERCEL_TOKEN',
    'VERCEL_PROJECT_ID',
    'VERCEL_TEAM_ID',
    'VERCEL_ORG_ID',
    'VERCEL_TEST_FAIL',
    'VERCEL_TEST_FAIL_KEY',
    'CEREBRAS_API_KEY',
    'DEEPSEEK_API_KEY',
    'POE_API_KEY'
  ].forEach(
    name => delete env[name]
  );
  Object.assign(env, {
    APPDATA: fixture.appData,
    FIREBASE_SERVICE_ACCOUNT: '{"project_id":"fixture"}',
    DEEPSEEK_API_KEY: 'fixture-deepseek',
    CEREBRAS_API_KEY: 'fixture-cerebras',
    VERCEL_TEST_CAPTURE: fixture.capturePath,
    ...overrides
  });
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: fixture.directory,
    encoding: 'utf8',
    env,
    timeout: 60_000
  });
  return { capturePath: fixture.capturePath, result };
}

function capturedCalls(capturePath) {
  try {
    return readFileSync(capturePath, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

afterEach(() => {
  temporaryDirectories.splice(0).forEach(directory => rmSync(directory, { recursive: true, force: true }));
});

// Child-process spawns contend for CPU on cold CI runners (root cause of the
// first-run flakes): run sequentially and allow generous spawn timeouts.
describe.sequential('Vercel environment synchronization safety', { timeout: 60_000 }, () => {
  it('prints the exact linked destination during dry-run without mutating it', () => {
    const { capturePath, result } = runSync([], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture'
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('targetProject=prj_fixture targetTeam=team_fixture');
    expect(result.stdout).toContain('No changes made');
    expect(capturedCalls(capturePath)).toEqual([]);
  });

  it('rejects an unexpected project before an apply can start', () => {
    const { capturePath, result } = runSync(['--apply'], {
      VERCEL_PROJECT_ID: 'prj_wrong',
      VERCEL_TEAM_ID: 'team_fixture'
    });
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toContain('does not match expected prj_wrong');
    expect(capturedCalls(capturePath)).toEqual([]);
  });

  it('rejects an unexpected team before an apply can start', () => {
    const { capturePath, result } = runSync(['--apply'], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_wrong'
    });
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toContain('does not match expected team_wrong');
    expect(capturedCalls(capturePath)).toEqual([]);
  });

  it('accepts VERCEL_ORG_ID as the expected team identity', () => {
    const { result } = runSync([], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_ORG_ID: 'team_fixture'
    });
    expect(result.status).toBe(0);
  });

  it('requires explicit expected identities before apply', () => {
    const { capturePath, result } = runSync(['--apply']);
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toContain('VERCEL_PROJECT_ID and VERCEL_TEAM_ID');
    expect(capturedCalls(capturePath)).toEqual([]);
  });

  it('uses target-scoped upsert requests and no destructive removal fallback', () => {
    const { capturePath, result } = runSync(['--apply'], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture'
    });
    expect(result.status).toBe(0);
    const calls = capturedCalls(capturePath);
    expect(calls).toHaveLength(5);
    expect(calls.filter(call => call.body.key.endsWith('_API_KEY')).map(call => call.body.key))
      .toEqual(['CEREBRAS_API_KEY', 'DEEPSEEK_API_KEY']);
    calls.forEach(call => {
      expect(call.args).toContain('/v10/projects/prj_fixture/env?teamId=team_fixture&upsert=true');
      expect(call.args).toContain('POST');
    });
    calls.filter(call => call.body.key !== 'CUSTOM_DOMAINS_ENABLED').forEach(call => {
      expect(call.body.target).toEqual(['production']);
    });
    expect(calls[0]?.body).toMatchObject({
      key: 'CUSTOM_DOMAINS_ENABLED',
      value: 'false',
      target: ['production']
    });
    const source = readFileSync(scriptPath, 'utf8');
    expect(source).not.toContain("'env', 'rm'");
  });

  it('writes a disabled custom-domain kill switch before unrelated environment updates', () => {
    const { capturePath, result } = runSync(['--apply'], {
      CUSTOM_DOMAINS_ENABLED: 'false',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture'
    });
    expect(result.status).toBe(0);
    const calls = capturedCalls(capturePath);
    expect(calls[0]?.body).toMatchObject({
      key: 'CUSTOM_DOMAINS_ENABLED',
      value: 'false',
      type: 'plain',
      target: ['production']
    });
  });

  it('disables production even when a later unrelated environment value is missing', () => {
    const { capturePath, result } = runSync(['--apply'], {
      CUSTOM_DOMAINS_ENABLED: 'false',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      FIREBASE_SERVICE_ACCOUNT: ''
    });
    expect(result.status).toBe(1);
    expect(capturedCalls(capturePath).map(call => call.body)).toEqual([
      expect.objectContaining({
        key: 'CUSTOM_DOMAINS_ENABLED',
        value: 'false',
        target: ['production']
      })
    ]);
  });

  it.each(['CEREBRAS_API_KEY', 'DEEPSEEK_API_KEY'])('syncs %s alone without requiring the other provider', key => {
    const { capturePath, result } = runSync(['--apply'], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      CEREBRAS_API_KEY: '',
      DEEPSEEK_API_KEY: '',
      POE_API_KEY: 'retired-provider-key',
      [key]: 'fixture-supported-key'
    });
    expect(result.status).toBe(0);
    expect(capturedCalls(capturePath).filter(call => call.body.key.endsWith('_API_KEY')).map(call => call.body.key))
      .toEqual([key]);
  });

  it('rejects Poe-only configuration while preserving the leading custom-domain disable', () => {
    const { capturePath, result } = runSync(['--apply'], {
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      CEREBRAS_API_KEY: '',
      DEEPSEEK_API_KEY: '',
      POE_API_KEY: 'retired-provider-key'
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Configure CEREBRAS_API_KEY, GLM_API_KEY or DEEPSEEK_API_KEY.');
    expect(capturedCalls(capturePath).map(call => call.body)).toEqual([
      expect.objectContaining({ key: 'CUSTOM_DOMAINS_ENABLED', value: 'false' })
    ]);
  });

  it('keeps custom-domain authorization production-only', () => {
    const { capturePath, result } = runSync(['--apply'], {
      CUSTOM_DOMAINS_ENABLED: 'true',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      VERCEL_TOKEN: 'fixture-project-token'
    });
    expect(result.status).toBe(0);
    const byKey = new Map(capturedCalls(capturePath).map(call => [call.body.key, call.body]));
    ['CUSTOM_DOMAINS_ENABLED', 'VERCEL_PROJECT_ID', 'VERCEL_TEAM_ID', 'VERCEL_TOKEN'].forEach(key => {
      expect(byKey.get(key)?.target).toEqual(['production']);
    });
    expect(byKey.get('VERCEL_TOKEN')?.type).toBe('sensitive');
    const customDomainCalls = capturedCalls(capturePath).filter(call => (
      ['CUSTOM_DOMAINS_ENABLED', 'VERCEL_PROJECT_ID', 'VERCEL_TEAM_ID', 'VERCEL_TOKEN'].includes(call.body.key)
    ));
    expect(customDomainCalls.map(call => [call.body.key, call.body.value])).toEqual([
      ['CUSTOM_DOMAINS_ENABLED', 'false'],
      ['VERCEL_PROJECT_ID', 'prj_fixture'],
      ['VERCEL_TEAM_ID', 'team_fixture'],
      ['VERCEL_TOKEN', 'fixture-project-token'],
      ['CUSTOM_DOMAINS_ENABLED', 'true']
    ]);
  }, 15_000);

  it('does not write the enable flag when a preceding custom-domain credential write fails', () => {
    const { capturePath, result } = runSync(['--apply'], {
      CUSTOM_DOMAINS_ENABLED: 'true',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      VERCEL_TOKEN: 'fixture-project-token',
      VERCEL_TEST_FAIL_KEY: 'VERCEL_TOKEN'
    });
    expect(result.status).toBe(1);
    const calls = capturedCalls(capturePath);
    const writtenKeys = calls.map(call => call.body.key);
    expect(writtenKeys).toContain('VERCEL_TOKEN');
    expect(calls.filter(call => call.body.key === 'CUSTOM_DOMAINS_ENABLED').map(call => call.body.value)).toEqual(['false']);
  }, 15_000);

  it('never echoes a secret even when the provider writes the request body to stderr', () => {
    const { result } = runSync(['--apply'], {
      CUSTOM_DOMAINS_ENABLED: 'true',
      VERCEL_PROJECT_ID: 'prj_fixture',
      VERCEL_TEAM_ID: 'team_fixture',
      VERCEL_TOKEN: 'fixture-project-token',
      VERCEL_TEST_FAIL_KEY: 'FIREBASE_SERVICE_ACCOUNT'
    });
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).toBe(1);
    expect(output).toContain('Vercel CLI exited with status 1');
    expect(output).not.toContain('fixture-deepseek');
    expect(output).not.toContain('project_id');
  });
});
