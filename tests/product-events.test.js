import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizeProductEvent } from '../api/product-events.js';

const source = readFileSync(new URL('../api/product-events.js', import.meta.url), 'utf8');
const clientSource = readFileSync(new URL('../js/product-events.js', import.meta.url), 'utf8');

describe('product event allowlist', () => {
  it('accepts only client-observable lifecycle events', () => {
    expect(normalizeProductEvent({
      event: 'affiliate_click', partner: 'hostinger', placement: 'domain_center', locale: 'es', consent: true, storeId: 'store-1'
    })).toEqual({
      event: 'affiliate_click',
      partner: 'hostinger',
      placement: 'domain_center',
      locale: 'es',
      storeId: 'store-1'
    });
    expect(normalizeProductEvent({ event: 'domain_purchase_confirmed', storeId: 'store-1' }).event).toBe('');
    expect(normalizeProductEvent({ event: 'domain_active', storeId: 'store-1' }).event).toBe('');
  });

  it('rejects cross-document store paths and unknown partners', () => {
    expect(normalizeProductEvent({ event: 'dns_instructions_viewed', storeId: '../store', partner: 'other' })).toEqual({
      event: 'dns_instructions_viewed',
      partner: '',
      placement: '',
      locale: '',
      storeId: ''
    });
  });

  it('requires consent and allowlisted partner, placement, and locale for affiliate clicks', () => {
    expect(normalizeProductEvent({ event: 'affiliate_click', partner: 'hostinger', placement: 'domain_center', locale: 'es' }).event).toBe('');
    expect(normalizeProductEvent({ event: 'affiliate_click', partner: 'other', placement: 'domain_center', locale: 'es', consent: true }).event).toBe('');
    expect(normalizeProductEvent({ event: 'affiliate_click', partner: 'hostinger', placement: 'checkout', locale: 'es', consent: true }).event).toBe('');
    expect(normalizeProductEvent({ event: 'affiliate_click', partner: 'hostinger', placement: 'domain_center', locale: 'fr', consent: true }).event).toBe('');
  });

  it('persists allowlisted events without supporting a purchase-confirmation event', () => {
    expect(source).toContain("collection('product_events').add");
    expect(source).not.toContain("'domain_purchase_confirmed',");
  });

  it('drops affiliate telemetry unless analytics consent is present on the client', () => {
    expect(clientSource).toContain("getItem('minitiendai_cookies_accepted') === 'true'");
    expect(clientSource).toContain('if (isAffiliateClick && !hasAnalyticsConsent()) return false');
    expect(clientSource).toContain('ALLOWED_PLACEMENTS.has(detail.placement)');
    expect(clientSource).not.toContain('conversion');
    expect(clientSource).not.toContain('purchase_confirmed');
  });
});
