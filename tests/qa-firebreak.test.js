import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Shared predicate module (classic script): importing it installs
// globalThis.MiniTiendAIQaFirebreak — same object the browser and the server
// wrapper consume.
import '../js/qa-firebreak.js';
import {
  getEmailDomain,
  isProductionBackend,
  isReservedTestEmail,
  shouldBlockQaEmail
} from '../api/lib/qa-firebreak.js';

const verifyIdToken = vi.fn();
vi.mock('../api/lib/firebase-admin.js', () => ({
  getFirebaseAuth: () => ({ verifyIdToken }),
  getFirestoreDb: () => { throw new Error('not needed in this suite'); },
  getFirebaseApp: () => ({}),
  probeFirebase: async () => ({ ok: true }),
  FieldValue: {},
  getFirebaseAppOptions: () => ({})
}));

const { verifyAuth } = await import('../api/lib/auth-middleware.js');

function mockReqRes(token) {
  const res = {
    headers: {},
    statusCode: null,
    body: null,
    headersSent: false,
    writableEnded: false,
    setHeader(key, value) { this.headers[key] = value; },
    getHeader(key) { return this.headers[key]; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; this.headersSent = true; this.writableEnded = true; return this; },
    end() { this.writableEnded = true; return this; }
  };
  const req = {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    url: '/api/test',
    socket: { remoteAddress: '127.0.0.1' }
  };
  return { req, res };
}

const ENV_KEYS = ['VERCEL_ENV', 'FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT'];
let savedEnv;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
  verifyIdToken.mockReset();
});

afterEach(() => {
  ENV_KEYS.forEach((key) => {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  });
});

describe('shared QA-firebreak predicates', () => {
  it('recognizes the reserved QA domain and the whole .test TLD', () => {
    expect(isReservedTestEmail('qa.browser.1@minitiendai.test')).toBe(true);
    expect(isReservedTestEmail('someone@example.test')).toBe(true);
    expect(isReservedTestEmail('qa.browser.1@MINITIENDAI.TEST')).toBe(true);
    expect(isReservedTestEmail('real@minitiendai.com')).toBe(false);
    expect(isReservedTestEmail('shop@gmail.com')).toBe(false);
    expect(isReservedTestEmail('weird-at-sign@test.test.com')).toBe(false);
    expect(isReservedTestEmail('')).toBe(false);
    expect(isReservedTestEmail(null)).toBe(false);
  });

  it('extracts the email domain case-insensitively', () => {
    expect(getEmailDomain('A@B.Test')).toBe('b.test');
    expect(getEmailDomain('no-at-sign')).toBe('');
  });

  it('blocks .test mailboxes only while riding the production project', () => {
    expect(shouldBlockQaEmail('qa@minitiendai.test', 'minitiendai')).toBe(true);
    expect(shouldBlockQaEmail('qa@minitiendai.test', '')).toBe(true); // fail-closed default
    expect(shouldBlockQaEmail('qa@minitiendai.test', undefined)).toBe(true);
    expect(shouldBlockQaEmail('qa@minitiendai.test', 'MINITIENDAI')).toBe(true);
    expect(shouldBlockQaEmail('qa@minitiendai.test', 'staging-minitiendai')).toBe(false);
    expect(shouldBlockQaEmail('real@minitiendai.com', 'minitiendai')).toBe(false);
  });
});

describe('isProductionBackend (fail-closed)', () => {
  it('treats explicit production markers as production', () => {
    expect(isProductionBackend({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isProductionBackend({ FIREBASE_PROJECT_ID: 'minitiendai' })).toBe(true);
    expect(isProductionBackend({ FIREBASE_PROJECT_ID: 'MinitiendAI' })).toBe(true);
  });

  it('treats missing identity as production (the baked default IS production)', () => {
    expect(isProductionBackend({})).toBe(true);
    expect(isProductionBackend({ FIREBASE_PROJECT_ID: '' })).toBe(true);
  });

  it('accepts an isolated staging project via env vars', () => {
    expect(isProductionBackend({ FIREBASE_PROJECT_ID: 'staging-minitiendai' })).toBe(false);
    expect(isProductionBackend({
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'staging-minitiendai' })
    })).toBe(false);
  });

  it('prefers the service-account project and ignores malformed JSON gracefully', () => {
    expect(isProductionBackend({
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'staging-minitiendai' }),
      FIREBASE_PROJECT_ID: 'staging-minitiendai'
    })).toBe(false);
    expect(isProductionBackend({ FIREBASE_SERVICE_ACCOUNT: 'not-json', FIREBASE_PROJECT_ID: 'staging-minitiendai' })).toBe(false);
    expect(isProductionBackend({ FIREBASE_SERVICE_ACCOUNT: 'not-json' })).toBe(true);
  });
});

describe('verifyAuth QA firebreak', () => {
  it('rejects a .test token on the production project with 403 qa_email_forbidden', async () => {
    process.env.FIREBASE_PROJECT_ID = 'minitiendai';
    delete process.env.VERCEL_ENV;
    verifyIdToken.mockResolvedValue({ uid: 'qa1', email: 'qa.browser.9@minitiendai.test' });

    const { req, res } = mockReqRes('token-qa');
    const decoded = await verifyAuth(req, res);

    expect(decoded).toBeNull();
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('qa_email_forbidden');
  });

  it('rejects a .test token even without any project identity (fail-closed)', async () => {
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    delete process.env.VERCEL_ENV;
    verifyIdToken.mockResolvedValue({ uid: 'qa2', email: 'x@example.test' });

    const { req, res } = mockReqRes('token-qa');
    const decoded = await verifyAuth(req, res, { required: false });

    expect(decoded).toBeNull();
    expect(res.statusCode).toBe(403);
  });

  it('lets a .test token through on a staged backend', async () => {
    process.env.FIREBASE_PROJECT_ID = 'staging-minitiendai';
    delete process.env.VERCEL_ENV;
    const token = { uid: 'qa3', email: 'qa@minitiendai.test' };
    verifyIdToken.mockResolvedValue(token);

    const { req, res } = mockReqRes('token-qa');
    await expect(verifyAuth(req, res)).resolves.toEqual(token);
    expect(res.statusCode).toBeNull();
  });

  it('does not affect regular production users', async () => {
    process.env.FIREBASE_PROJECT_ID = 'minitiendai';
    const token = { uid: 'real', email: 'merchant@gmail.com' };
    verifyIdToken.mockResolvedValue(token);

    const { req, res } = mockReqRes('token-real');
    await expect(verifyAuth(req, res)).resolves.toEqual(token);
    expect(res.statusCode).toBeNull();
  });
});

describe('client contract: guard wired into the signup/login surface', () => {
  const authSource = readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8');
  const dashboardHtml = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');

  it('blocks the register and login handlers before any Firebase call', () => {
    expect(authSource).toContain('function qaFirebreakBlocksEmail(email)');
    const guardCalls = authSource.match(/qaFirebreakBlocksEmail\(String\(email\)\.trim\(\)\)\)/g) || [];
    expect(guardCalls.length).toBeGreaterThanOrEqual(2);
  });

  it('ships localized error copy for the blocked QA mailbox', () => {
    expect(authSource).toContain("qaEmailBlocked: 'Las cuentas de prueba");
    expect(authSource).toContain("qaEmailBlocked: 'Test accounts");
    expect(authSource).toContain("qaEmailBlocked: 'Contas de teste");
  });

  it('loads the shared firebreak module before js/auth.js on the dashboard', () => {
    const firebreakIndex = dashboardHtml.indexOf('js/qa-firebreak.js');
    const authIndex = dashboardHtml.indexOf('js/auth.js"');
    expect(firebreakIndex).toBeGreaterThan(-1);
    expect(authIndex).toBeGreaterThan(firebreakIndex);
  });

  it('loads the shared firebreak module before js/auth.js on the landing (primary signup surface)', () => {
    // 2026-11-11 audit: the landing AUTH_ASSETS had no firebreak entry, so
    // qaFirebreakBlocksEmail failed OPEN where registration happens — a .test
    // account could still be minted in the production Firebase project.
    const runtime = readFileSync(new URL('../js/landing-runtime.js', import.meta.url), 'utf8');
    const firebreakIndex = runtime.indexOf("src: '/js/qa-firebreak.js'");
    const authIndex = runtime.indexOf("src: '/js/auth.js'");
    expect(firebreakIndex).toBeGreaterThan(-1);
    expect(authIndex).toBeGreaterThan(firebreakIndex);
  });
});
