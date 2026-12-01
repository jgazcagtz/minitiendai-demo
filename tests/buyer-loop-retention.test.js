// Buyer retention loop (2026-11 sprint): confirmation email links, tracking
// deep link, channel-flexible lookup, wa.me normalization, coupon error copy.
// Source-contract pins per the repo's established pattern.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const orderNotifications = readFileSync(new URL('../api/lib/order-notifications.js', import.meta.url), 'utf8');
const storeJs = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');
const storeRender = readFileSync(new URL('../js/store-render.js', import.meta.url), 'utf8');
const storeTracking = readFileSync(new URL('../js/store-tracking.js', import.meta.url), 'utf8');
const cartCheckout = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');

describe('buyer confirmation email links', () => {
  it('carries the store link and a prefilled tracking deep link', () => {
    expect(orderNotifications).toContain('/tienda/${encodeURIComponent(storeId)}');
    expect(orderNotifications).toContain('?track=1&orderNumber=');
    // Contact prefill rides the link so one click lands on live status.
    expect(orderNotifications).toMatch(/customerPhone \? `&phone=/);
    expect(orderNotifications).toMatch(/customerEmail \? `&email=/);
    // The linked variant is what actually ships.
    expect(orderNotifications).toMatch(/sendEmail\(\{ to: customerEmail, subject, html: linkedHtml \}\)/);
    for (const label of ['ctaTrack', 'ctaStore']) {
      expect(orderNotifications.match(new RegExp(`${label}: '`, 'g')).length).toBe(3); // es/en/pt
    }
  });

  it('no longer skips the buyer email when the cron reconcile has no request', () => {
    // The old guard (`if (!emailRequest) return false`) is gone; a stub
    // request substitutes and the store+email identity still dedupes.
    expect(orderNotifications).toContain("emailRequest || { url: '/api/payments/reconcile', headers: {} }");
    expect(orderNotifications).not.toContain('if (!emailRequest) return false');
  });
});

describe('storefront tracking deep link', () => {
  it('opens and auto-searches the tracking card from ?track=1', () => {
    expect(storeJs).toContain('function showTrackingDeepLink');
    expect(storeJs).toMatch(/params\.get\('track'\) !== '1'/);
    expect(storeJs).toContain('showTrackingDeepLink();');
    expect(storeJs).toMatch(/setTimeout\(\(\) => window\.trackOrder\?\.\(\), 250\)/);
  });

  it('prefills both stored channels and accepts either as input', () => {
    expect(storeTracking).toContain('lastOrder.email');
    expect(storeTracking).toContain('lastOrder.phone');
    expect(storeTracking).toMatch(/if \(!orderNum \|\| \(!phone && !email\)\) return;/);
    // Query carries whichever channels exist (phone is no longer mandatory).
    expect(storeTracking).toMatch(/if \(phone\) contactQuery \+= '&phone='/);
  });
});

describe('storefront order-channel plumbing', () => {
  it('country-qualifies the header wa.me link through the shared normalizer', () => {
    expect(storeRender).toContain('MiniTiendAIStoreCapabilities?.normalizeWhatsAppPhone');
    expect(storeRender).toMatch(/window\.storeData\.defaultLocale \|\| window\.StoreLocale\?\.getLocale\?\.\(\)/);
  });

  it('maps coupon refusal codes to trilingual reasons', () => {
    for (const code of ['coupon_not_found', 'coupon_invalid', 'coupon_expired', 'coupon_inactive', 'coupon_max_uses', 'coupon_min_order', 'coupon_validation_failed']) {
      expect(cartCheckout).toContain(`${code}:`);
    }
    expect(cartCheckout).toMatch(/couponMessages\[code\]\[locale\] \|\| couponMessages\[code\]\.es/);
  });
});
