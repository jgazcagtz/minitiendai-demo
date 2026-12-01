import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertProductionFeatureParity,
  dashboardCustomDomainsEnabled
} from '../scripts/lib/release-feature-flags.mjs';

const dashboardPath = fileURLToPath(new URL('../dashboard.html', import.meta.url));
const dashboardHtml = readFileSync(dashboardPath, 'utf8');

describe('production feature-flag parity', () => {
  it('recognizes the deployed dashboard custom-domain flag', () => {
    expect(dashboardCustomDomainsEnabled(dashboardHtml)).toBe(true);
  });

  it('rejects a production build when the visible client flag lacks backend enablement', () => {
    expect(() => assertProductionFeatureParity({
      dashboardHtml,
      environment: { VERCEL_ENV: 'production', CUSTOM_DOMAINS_ENABLED: 'false' }
    })).toThrow('Production build refused');
  });

  it('accepts an enabled production backend and does not constrain local builds', () => {
    expect(() => assertProductionFeatureParity({
      dashboardHtml,
      environment: { VERCEL_ENV: 'production', CUSTOM_DOMAINS_ENABLED: 'true' }
    })).not.toThrow();
    expect(() => assertProductionFeatureParity({
      dashboardHtml,
      environment: {}
    })).not.toThrow();
  });
});
