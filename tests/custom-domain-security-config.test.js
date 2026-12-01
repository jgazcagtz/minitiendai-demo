import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

describe('custom-domain security configuration', () => {
  it('keeps domain reservations and lifecycle events server-only', () => {
    const rules = readFileSync(join(repoRoot, 'firestore.rules'), 'utf8');
    expect(rules).toMatch(/match \/custom_domains\/\{hostname\}[\s\S]*?allow read, write: if false;/);
    expect(rules).toMatch(/match \/custom_domain_events\/\{eventId\}[\s\S]*?allow read, write: if false;/);
    // Domain reservation fields are server-only: the stores update rule is an
    // allow-list on changed keys and customDomain* is not in it.
    expect(rules).toContain("'theme', 'designPreset', 'designSettings', 'designVersion'");
    const storesAllowList = rules.slice(rules.indexOf('affectedKeys().hasOnly'), rules.indexOf('allow delete: if false;'));
    expect(storesAllowList).not.toContain('customDomain');
  });

  it('sends unconditional HSTS to every host, custom domains included, without preload (audit B5)', () => {
    const vercel = JSON.parse(readFileSync(join(repoRoot, 'vercel.json'), 'utf8'));
    const hstsEntries = vercel.headers
      .filter((entry) => entry.headers.some((header) => header.key === 'Strict-Transport-Security'));

    // First rule is global — no host scoping, so merchant custom domains get HSTS.
    expect(hstsEntries.length).toBeGreaterThanOrEqual(1);
    expect(hstsEntries[0].source).toBe('/(.*)');
    expect(hstsEntries[0].has).toBeUndefined();
    // max-age two years, includeSubDomains, and explicitly NO preload on the
    // unconditional rule (custom domains must not opt into preload).
    expect(hstsEntries[0].headers[0].value).toBe('max-age=63072000; includeSubDomains');
    expect(hstsEntries[0].headers[0].value).not.toContain('preload');
    // Any additional HSTS rule (platform-preload, audit W7.3) MUST be host-scoped
    // to the platform apex and listed after the global rule (Vercel last-rule-wins),
    // so tenant custom domains can never receive the preload directive.
    const scoped = hstsEntries.slice(1);
    for (const entry of scoped) {
      expect(entry.has).toBeDefined();
      expect(entry.has.some((cond) => cond.type === 'host')).toBe(true);
      expect(vercel.headers.indexOf(entry)).toBeGreaterThan(vercel.headers.indexOf(hstsEntries[0]));
    }
  });

  it('configures bounded domain functions without embedding provider credentials', () => {
    const raw = readFileSync(join(repoRoot, 'vercel.json'), 'utf8');
    const vercel = JSON.parse(raw);
    expect(vercel.functions['api/domains/connect.js'].maxDuration).toBe(60);
    expect(vercel.functions['api/domains/status.js'].maxDuration).toBe(60);
    expect(raw).not.toContain('VERCEL_TOKEN');
  });
});
