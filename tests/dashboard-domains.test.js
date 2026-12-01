import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { HOSTINGER_AFFILIATE_URL } from '../js/affiliate-config.js';

const source = readFileSync(new URL('../js/dashboard-domains.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
function loadDomainApi() {
  const window = {
    clearTimeout() {},
    document: { documentElement: { dataset: { hostingerAffiliateApproved: 'true' } } },
    MiniTiendAffiliate: { HOSTINGER_AFFILIATE_ENABLED: true, HOSTINGER_AFFILIATE_URL },
    setTimeout() {},
    dispatchEvent() {}
  };
  window.window = window;
  window.globalThis = window;
  window.CustomEvent = class CustomEvent {};
  window.URL = URL;
  vm.runInNewContext(source, window, { filename: 'js/dashboard-domains.js' });
  return window.MiniTiendaDomains;
}

describe('dashboard custom-domain client contract', () => {
  it('normalizes valid apex and IDN hostnames', () => {
    const api = loadDomainApi();
    expect(api.normalizeHostname(' MiTienda.MX. ')).toBe('mitienda.mx');
    expect(api.normalizeHostname('café.mx')).toBe('xn--caf-dma.mx');
  });

  it('rejects paths, protocols, reserved platform domains, and invalid labels', () => {
    const api = loadDomainApi();
    expect(api.normalizeHostname('https://mitienda.mx')).toBe('');
    expect(api.normalizeHostname('mitienda.mx/path')).toBe('');
    expect(api.normalizeHostname('shop.minitiendai.com')).toBe('');
    expect(api.normalizeHostname('-bad.mx')).toBe('');
  });

  it('exposes stable domain state copy', () => {
    const api = loadDomainApi();
    expect(api.stateCopy('active')[0]).toBe('Dominio conectado');
    expect(api.stateCopy('unknown')[0]).toBe('Requiere atención');
  });

  it('provides safe, localized Hostinger DNS guidance without requesting credentials', () => {
    const api = loadDomainApi();
    const guide = api.registrarGuide('hostinger');
    expect(guide.title).toContain('hPanel');
    expect(guide.steps).toHaveLength(4);
    expect(guide.warning).toContain('MX, SPF, DKIM o DMARC');
    expect(guide.warning).toContain('nunca necesita tu token');
    expect(source).not.toContain('registrar: document.getElementById');
  });

  it('keeps the affiliate URL exact and separately approval-gated', () => {
    const api = loadDomainApi();
    expect(api.HOSTINGER_AFFILIATE_URL).toBe('');
    expect(source).toContain('hostingerAffiliateApproved');
    expect(source).toContain('__MINITIENDA_HOSTINGER_AFFILIATE_APPROVED__ === false');
    expect(source).toContain('rel="sponsored noopener noreferrer"');
    expect(source).toContain('data-affiliate-placement="domain_center"');
    expect(source).toContain('id="domain-affiliate-card"');
    expect(source).toContain('card.hidden = !approved');
    expect(source).not.toContain('REFERRALCODE=minitiendai');
  });

  it('integrates the flag-gated Domain Center without the legacy purchase modal', () => {
    expect(dashboard).toContain('data-feature-custom-domains="true"');
    expect(dashboard).toContain('data-hostinger-affiliate-approved="false"');
    expect(dashboard).toContain('data-custom-domains-surface hidden');
    expect(dashboard).toContain('src="js/feature-flags.js"');
    expect(dashboard).toContain('src="js/store-public-url.js"');
    expect(dashboard).toContain('src="js/product-events.js"');
    expect(dashboard).toContain('type="module" src="js/affiliate-config.js"');
    // Domain Center ships behind the feature loader (perf audit 2026-10-18):
    // no eager tag on the page; the loader fetches it on first use.
    expect(dashboard).not.toContain('src="js/dashboard-domains.js"');
    expect(dashboard).toContain('src="js/dashboard-feature-loader.js"');
    expect(dashboard).not.toContain('id="domain-purchase-modal"');
    expect(dashboard).not.toContain('REFERRALCODE=minitiendai');
  });

  it('uses idempotency keys for connect and disconnect and records failed connections honestly', () => {
    expect(source).toContain('idempotencyKey: connectAttempt.key');
    expect(source).toContain('idempotencyKey: disconnectAttempt.key');
    expect(source).toContain('if (Number.isInteger(error.status)) connectAttempt = null');
    expect(source).toContain("result.domain?.status === 'conflict'");
  });

  it('preserves return intent and leaves status/disconnect available when rollout is paused', () => {
    expect(source).toContain('consumeReturnIntent');
    expect(source).toContain('7 * 24 * 60 * 60 * 1000');
    // W3: connections stay visible for the flag or an existing connection,
    // and the premium gate keeps management available to connected stores.
    expect(source).toContain('isFeatureEnabled() || connected');
    expect(source).toContain('gate.hidden = !visible || premium || connected');
    expect(source).toContain('connectForm.hidden = !canConnect');
    expect(source).toContain("const approved = isFeatureEnabled() && isAffiliateApproved()");
  });
});
