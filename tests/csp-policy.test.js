import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { strictCsp, jsonLdCsp, staticCsp } from '../api/lib/csp.js';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const cspRules = vercel.headers
  .filter((entry) => (entry.headers || []).some((h) => h.key === 'Content-Security-Policy'))
  .map((entry) => ({ source: entry.source, value: entry.headers.find((h) => h.key === 'Content-Security-Policy').value }));

describe('Content-Security-Policy posture', () => {
  it('strict builder stays nonce-only for any future executable inline scripts', () => {
    const csp = strictCsp({ nonce: 'abc123' });
    expect(csp).toContain("'nonce-abc123'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });

  it('jsonLd policy is the inline-allowed variant for legacy landing pages', () => {
    expect(jsonLdCsp()).toMatch(/script-src 'self' 'unsafe-inline'/);
  });

  it('vercel.json: strict CSP on dashboard/admin, lenient catch-all elsewhere (Phase 1b)', () => {
    // Strict routes intersect with the lenient catch-all in browsers, so
    // runtime surfaces are effectively strict while legacy build-time
    // pages (landing/blog/kb with inline structured data + i18n strings)
    // keep the inline-allowed policy.
    const strict = cspRules.filter((rule) => rule.value === staticCsp()).map((rule) => rule.source);
    expect(strict).toEqual(expect.arrayContaining(['/dashboard.html', '/admin-dashboard.html']));
    const global = cspRules.find((rule) => rule.source === '/(.*)');
    expect(global.value).toBe(jsonLdCsp());
    expect(strict).not.toContain('/(.*)');
  });

  it('every policy variant reports violations to /api/csp-report', () => {
    for (const csp of [strictCsp({ nonce: 'abc123' }), jsonLdCsp(), staticCsp()]) {
      expect(csp).toContain('report-uri /api/csp-report');
    }
  });

  it('runtime renderers serve the strict nonce-free policy (Phase 1b)', () => {
    const middleware = readFileSync(new URL('../middleware.js', import.meta.url), 'utf8');
    expect(middleware).toContain("csp: editorPreview ? null : staticCsp()");
    expect(middleware).toContain('csp: staticCsp()');
    expect(middleware).not.toContain('generateNonce');
    const directory = readFileSync(new URL('../api/store-directory.js', import.meta.url), 'utf8');
    expect(directory).toContain("res.setHeader('Content-Security-Policy', staticCsp())");
    expect(directory).not.toContain('directoryNonce');
  });

  it('report-uri sink exists and rejects non-POST methods', () => {
    const sink = readFileSync(new URL('../api/csp-report.js', import.meta.url), 'utf8');
    expect(sink).toContain("req.method !== 'POST'");
    expect(sink).toContain('204');
  });

  it('seo renderer tolerates absent nonce (JSON-LD stamping is optional)', () => {
    const seo = readFileSync(new URL('../api/lib/seo-content.js', import.meta.url), 'utf8');
    expect(seo).toContain('${context.nonce ? ` nonce="${context.nonce}"` : \'\'}');
  });
});
