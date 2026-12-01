import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from '../api/stores/settings.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

describe('sanitizeSettings (POST /api/stores/settings)', () => {
  it('accepts the real dashboard payload shape', () => {
    const { settings, error, deletes } = sanitizeSettings({
      description: 'Café de especialidad',
      industry: 'Café',
      keywords: ['cafe', 'grano'],
      email: 'owner@example.com',
      phone: '+525500000000',
      address: 'Av. Siempreviva 742, Springfield',
      whatsappNumber: '5215512345678',
      logo: '', logoUrl: '',
      instagram: '', facebook: '', tiktok: '', twitter: '', youtube: '', linkedin: '',
      currency: 'MXN',
      hours: 'Lun-Vie 9-6',
      paypalMeLink: 'https://paypal.me/x',
      mercadoPagoLink: 'https://mp.example/l',
      returnPolicyDays: 15,
      seo: { title: 't', description: 'd' },
      shipping: { enabled: true, flatRate: 50 },
      assistant: { enabled: true, name: 'Ayu' },
      designSettings: { heroMediaUrl: 'https://cdn.example/x.webp' },
      merchandising: { heroHeadline: 'Hola' },
      theme: 'modern',
      designPreset: 'essentials',
      designVersion: 3
    });
    expect(error).toBeUndefined();
    expect(deletes).toEqual([]);
    expect(settings.currency).toBe('MXN');
    expect(settings.address).toBe('Av. Siempreviva 742, Springfield');
    expect(settings.designVersion).toBe(3);
    expect(settings.shipping).toEqual({ enabled: true, flatRate: 50 });
    expect(settings.returnPolicyDays).toBe(15);
  });

  it('fails closed on fields outside the contract (name/updatedAt/storeType included)', () => {
    const { error } = sanitizeSettings({ name: 'Nuevo', updatedAt: 'now', storeType: 'menu', someFutureField: 1 });
    expect(error).toContain('name');
    expect(error).toContain('updatedAt');
    expect(error).toContain('storeType');
    expect(error).toContain('someFutureField');
  });

  it('validates URLs and rejects non-http(s) schemes', () => {
    expect(sanitizeSettings({ logo: 'https://cdn.example/a.webp' }).settings.logo).toBe('https://cdn.example/a.webp');
    expect(sanitizeSettings({ logo: '' }).settings.logo).toBe('');
    expect(sanitizeSettings({ logo: 'javascript:alert(1)' }).error).toContain('logo');
    expect(sanitizeSettings({ mercadoPagoLink: 'not a url' }).error).toContain('mercadoPagoLink');
  });

  it('clamps returnPolicyDays, caps keywords and deep-copies object fields', () => {
    expect(sanitizeSettings({ returnPolicyDays: 999 }).settings.returnPolicyDays).toBe(365);
    expect(sanitizeSettings({ returnPolicyDays: -5 }).settings.returnPolicyDays).toBe(0);
    const keywords = Array.from({ length: 40 }, (_, i) => `k${i}`);
    expect(sanitizeSettings({ keywords }).settings.keywords).toHaveLength(30);
    const assistant = { enabled: true, nested: { deep: true } };
    const result = sanitizeSettings({ assistant });
    expect(result.settings.assistant).toEqual(assistant);
    result.settings.assistant.enabled = false;
    expect(assistant.enabled).toBe(true); // cloned, not shared by reference
    expect(sanitizeSettings({ seo: ['not-an-object'] }).error).toContain('seo');
  });

  it('rejects oversized object payloads', () => {
    const { error } = sanitizeSettings({ designSettings: { blob: 'x'.repeat(21_000) } });
    expect(error).toContain('demasiado grande');
  });

  it('translates an explicit merchandising null into a server-side field delete', () => {
    const { settings, deletes, error } = sanitizeSettings({ merchandising: null });
    expect(error).toBeUndefined();
    expect(settings).toEqual({});
    expect(deletes).toEqual(['merchandising']);
    // FieldValue.delete() sentinels do not survive JSON — the client sends
    // null. Other object fields stay strict: null is not a valid clear.
    expect(sanitizeSettings({ assistant: null }).error).toContain('assistant');
  });

  it('fails closed on unknown currency and invalid designVersion', () => {
    expect(sanitizeSettings({ currency: 'USDT' }).error).toContain('Moneda no admitida');
    expect(sanitizeSettings({ currency: '' }).error).toContain('Moneda no admitida');
    expect(sanitizeSettings({ designVersion: 'x' }).error).toContain('designVersion');
    expect(sanitizeSettings({ designVersion: -1 }).error).toContain('designVersion');
  });
});

describe('client/server settings contract drift (2026-11-11 P0: address+designVersion 400)', () => {
  const OBJECT_KEYS = new Set(['seo', 'shipping', 'assistant', 'designSettings', 'merchandising']);
  const LIST_KEYS = new Set(['keywords']);
  const NUMBER_KEYS = new Set(['designVersion', 'returnPolicyDays']);
  // Removed from the payload client-side before the endpoint call.
  const CLIENT_ONLY_KEYS = new Set(['name', 'updatedAt', 'storeType']);

  function sampleValue(key) {
    if (OBJECT_KEYS.has(key)) return { any: 'value' };
    if (LIST_KEYS.has(key)) return ['k'];
    if (NUMBER_KEYS.has(key)) return 1;
    if (key === 'currency') return 'MXN';
    return 'sample value';
  }

  function saveStoreSettingsKeys() {
    const dashboard = read('js/dashboard.js');
    const start = dashboard.indexOf('async function saveStoreSettings');
    expect(start).toBeGreaterThan(-1);
    const end = dashboard.indexOf('\nasync function ', start + 10);
    const body = dashboard.slice(start, end === -1 ? undefined : end);
    const keys = new Set();
    const literalStart = body.indexOf('const storeData = {');
    const literalEnd = body.indexOf('\n    };', literalStart);
    const literal = body.slice(literalStart, literalEnd);
    for (const match of literal.matchAll(/^ {6}([A-Za-z0-9_]+):/gm)) keys.add(match[1]);
    for (const match of body.matchAll(/\bstoreData\.([A-Za-z0-9_]+) =/g)) keys.add(match[1]);
    return keys;
  }

  function applyDesignFieldsKeys() {
    const registry = read('js/store-design-registry.js');
    const start = registry.indexOf('function applyStoreDesignFields');
    const end = registry.indexOf('\n  function ', start + 10);
    const body = registry.slice(start, end === -1 ? undefined : end);
    const keys = new Set();
    for (const match of body.matchAll(/\btarget\.([A-Za-z0-9_]+) =/g)) keys.add(match[1]);
    return keys;
  }

  it('accepts every key the real client payload sends — no more "Campos no admitidos" 400s', () => {
    const keys = new Set([...saveStoreSettingsKeys(), ...applyDesignFieldsKeys()]);
    expect(keys.size).toBeGreaterThan(15);
    const payload = {};
    for (const key of keys) {
      if (CLIENT_ONLY_KEYS.has(key)) continue;
      payload[key] = sampleValue(key);
    }
    // The two fields whose absence broke every prod settings save.
    expect(payload.address).toBe('sample value');
    expect(payload.designVersion).toBe(1);
    const { error } = sanitizeSettings(payload);
    // A validation error (e.g. URL shape) still proves the field IS in the
    // contract; only "Campos no admitidos" is drift.
    expect(error || '').not.toContain('Campos no admitidos');
  });
});

describe('POST /api/stores/settings source contract', () => {
  const source = read('api/stores/settings.js');

  it('is the single settings writer: auth, transaction, ownership, server timestamp', () => {
    expect(source).toContain("verifyAuth(req, res, { required: true })");
    expect(source).toContain('db.runTransaction');
    expect(source).toContain('store.userId !== user.uid');
    expect(source).toContain('FieldValue.serverTimestamp()');
    // Unknown currency codes are rejected at the contract edge (sanitize), and
    // null merchandising becomes a server-side field delete.
    expect(source).toContain('!GENERATION_CURRENCIES.includes(code)');
    expect(source).toContain('patch[field] = FieldValue.delete()');
  });

  it('keeps the dashboard rewired off direct store writes', () => {
    const dashboard = read('js/dashboard.js');
    expect(dashboard).toContain("'/api/stores/settings'");
    expect(dashboard).toContain('delete settingsPayload.updatedAt');
    expect(dashboard).toContain('delete settingsPayload.storeType');
  });
});
