import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFirebaseAppOptions, parseServiceAccount } from '../api/lib/firebase-admin.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function sourceFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const fullPath = join(directory, name);
    if (statSync(fullPath).isDirectory()) return sourceFiles(fullPath);
    return ['.js', '.mjs'].includes(extname(fullPath)) ? [fullPath] : [];
  });
}

describe('Firebase Admin v14 compatibility', () => {
  it('rejects a production or unidentified preview backend before initializing credentials', () => {
    expect(() => buildFirebaseAppOptions({ VERCEL_ENV: 'preview' })).toThrow('isolated project');
    expect(() => buildFirebaseAppOptions({ VERCEL_ENV: 'preview', FIREBASE_PROJECT_ID: 'minitiendai' })).toThrow('isolated project');
    expect(() => buildFirebaseAppOptions({ VERCEL_ENV: 'preview', FIREBASE_PROJECT_ID: 'sandbox-test', FIREBASE_STORAGE_BUCKET: 'minitiendai.firebasestorage.app' })).toThrow('isolated storage bucket');
    expect(() => buildFirebaseAppOptions({ FIREBASE_PROJECT_ID: 'sandbox-test', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'minitiendai', client_email: 'test@example.test', private_key: 'not-used' }) })).toThrow('identities do not match');
  });
  it('contains no legacy Admin namespace calls in APIs or scripts', () => {
    const files = [...sourceFiles(join(root, 'api')), ...sourceFiles(join(root, 'scripts'))];
    const legacy = /admin\.apps|admin\.auth\(|admin\.firestore\(|import\s+admin\s+from\s+['"]firebase-admin['"]/;
    const offenders = files.filter((file) => legacy.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('validates the service-account JSON contract without exposing values', () => {
    expect(() => parseServiceAccount('{bad')).toThrow('valid JSON');
    expect(() => parseServiceAccount(JSON.stringify({ project_id: 'p' }))).toThrow('client_email, private_key');
    expect(parseServiceAccount(JSON.stringify({
      project_id: 'p',
      client_email: 'service@example.com',
      private_key: 'private-key'
    }))).toMatchObject({ project_id: 'p', client_email: 'service@example.com' });
  });

  it('loads jose dynamically through jwks-rsa for Vercel serverless functions', () => {
    const files = sourceFiles(join(root, 'node_modules', 'jwks-rsa', 'src'));
    const sources = files.map((file) => readFileSync(file, 'utf8'));
    expect(sources.some((source) => source.includes("const jose = require('jose');"))).toBe(false);
    expect(sources.filter((source) => source.includes("const loadJose = () => import('jose');"))).toHaveLength(2);
    expect(sources.filter((source) => source.includes('const jose = await loadJose();'))).toHaveLength(2);
  });

  it('uses the WHATWG URL API in Firebase realtime transport dependencies on Node 24', () => {
    const dependencyFiles = [
      join(root, 'node_modules', 'websocket-driver', 'lib', 'websocket', 'driver', 'client.js'),
      join(root, 'node_modules', 'websocket-driver', 'lib', 'websocket', 'driver', 'proxy.js'),
      join(root, 'node_modules', 'faye-websocket', 'lib', 'faye', 'websocket', 'client.js')
    ];
    const sources = dependencyFiles.map((file) => readFileSync(file, 'utf8'));
    expect(sources.some((source) => source.includes('url.parse('))).toBe(false);
    expect(sources.filter((source) => source.includes('var parsed = new URL(value);'))).toHaveLength(3);
  });
});
