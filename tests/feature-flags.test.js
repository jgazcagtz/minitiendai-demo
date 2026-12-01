import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/feature-flags.js', import.meta.url), 'utf8');

function loadFlags({ dataset = {}, injected = undefined } = {}) {
  const document = { documentElement: { dataset } };
  const context = { document };
  context.globalThis = context;
  if (injected) context.__MINITIENDA_FEATURE_FLAGS__ = injected;
  vm.runInNewContext(source, context, { filename: 'js/feature-flags.js' });
  return context.MiniTiendaFeatureFlags;
}

describe('MiniTienda feature flags', () => {
  it('fails closed when no rollout configuration is present', () => {
    const flags = loadFlags();
    expect(flags.isEnabled('storeStudioV3')).toBe(false);
    expect(flags.isEnabled('customDomains')).toBe(false);
    expect(flags.isEnabled('unknown')).toBe(false);
  });

  it('reads the dashboard data attributes', () => {
    const flags = loadFlags({
      dataset: { featureStoreStudioV3: 'true', featureCustomDomains: '1' }
    });
    expect({ ...flags.all() }).toEqual({ storeStudioV3: true, customDomains: true });
  });

  it('lets an injected runtime flag override static markup', () => {
    const flags = loadFlags({
      dataset: { featureStoreStudioV3: 'true', featureCustomDomains: 'true' },
      injected: { customDomains: false }
    });
    expect(flags.isEnabled('storeStudioV3')).toBe(true);
    expect(flags.isEnabled('customDomains')).toBe(false);
  });
});
