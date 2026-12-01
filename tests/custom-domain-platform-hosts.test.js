// Platform hostname classification (2026-11 growth sprint): /api/robots and
// /api/sitemap on every platform host — including the app dashboard host —
// must resolve to the platform sitemap origin instead of attempting
// custom-domain resolution (which 404s). Plain ESM import, no vm.
import { describe, expect, it } from 'vitest';

import { getRequestHostname, isPlatformHostname } from '../api/lib/custom-domain.js';

describe('isPlatformHostname', () => {
  it('classifies every platform host, including the app dashboard host', () => {
    for (const hostname of [
      'minitiendai.com',
      'www.minitiendai.com',
      'app.minitiendai.com',
      'ministoreai.vercel.app',
      'preview-abc.ministoreai.vercel.app',
      'stores.minitiendai.com',
      'localhost',
      '127.0.0.1'
    ]) {
      expect(isPlatformHostname(hostname), hostname).toBe(true);
    }
  });

  it('strips ports before classifying', () => {
    expect(isPlatformHostname('app.minitiendai.com:443')).toBe(true);
    expect(isPlatformHostname('minitiendai.com:8443')).toBe(true);
    expect(getRequestHostname({ headers: { host: 'app.minitiendai.com:3000' } })).toBe('app.minitiendai.com');
  });

  it('keeps customer domains out of the platform set', () => {
    for (const hostname of [
      'shop.example.mx',
      'abarrotes.com.mx',
      'minitiendai.com.evil.example',
      'notminitiendai.com',
      'example.com'
    ]) {
      expect(isPlatformHostname(hostname), hostname).toBe(false);
    }
  });
});
