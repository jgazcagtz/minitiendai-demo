// Retention P2 (2026-11 sprint) — review CTA, notification health surfaces,
// Despublicar reachability, share events, checklist arithmetic, unverified
// hint. Source-contract pins per the repo's established pattern.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const storeTracking = readFileSync(new URL('../js/store-tracking.js', import.meta.url), 'utf8');
const orderNotifications = readFileSync(new URL('../api/lib/order-notifications.js', import.meta.url), 'utf8');
const trackOrderApi = readFileSync(new URL('../api/track-order.js', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../js/dashboard-deploy.js', import.meta.url), 'utf8');
const qr = readFileSync(new URL('../js/dashboard-qr.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const dashboardJs = readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
const adminStats = readFileSync(new URL('../api/admin/stats.js', import.meta.url), 'utf8');
const pushClient = readFileSync(new URL('../js/push-notifications.js', import.meta.url), 'utf8');
const healthApi = readFileSync(new URL('../api/notifications/health.js', import.meta.url), 'utf8');

describe('delivered-order review loop', () => {
  it('offers a review on delivered/completed tracking results, opening the product sheet', () => {
    expect(storeTracking).toMatch(/data\.status === 'delivered' \|\| data\.status === 'completed'/);
    expect(storeTracking).toContain('review-form-toggle');
    expect(storeTracking).toContain('openProductSheet');
  });

  it('ships the ordered item ids so the review CTA can find the product', () => {
    expect(trackOrderApi).toContain('id: typeof item.id === \'string\' ? item.id : \'\'');
  });

  it('mentions the review in the buyer confirmation email', () => {
    for (const fragment of ['reseña', 'review from you helps', 'sua avaliação ajuda']) {
      expect(orderNotifications).toContain(fragment);
    }
  });
});

describe('notification failure observability', () => {
  it('admin stats summarize notification_failures by type for the last 7 days', () => {
    expect(adminStats).toContain("collection('notification_failures')");
    expect(adminStats).toContain('failuresLast7d');
  });

  it('owner health endpoint is auth-gated, rate-limited and single-index', () => {
    expect(healthApi).toContain("where('createdAt', '>=', since)");
    expect(healthApi).not.toContain("'storeId', 'in'");
    expect(healthApi).toContain('verifyAuth');
    expect(healthApi).toContain('checkRateLimit');
  });

  it('the push settings panel surfaces the owner failure line', () => {
    expect(pushClient).toContain('notification-health-text');
    expect(pushClient).toContain('/api/notifications/health');
    for (const locale of ['es', 'en', 'pt']) {
      expect(pushClient.match(/healthIssues: '/g).length).toBe(3);
      break;
    }
  });
});

describe('unpublish + checklist honesty', () => {
  it('exposes a Despublicar button distinct from Archivar with honest confirm copy', () => {
    expect(dashboard).toContain('id="undeploy-btn"');
    expect(dashboardJs).toContain('undeployStore');
    expect(dashboardJs).toContain('se conservan todos tus productos');
    expect(deploy).toContain("getElementById('undeploy-btn')");
  });

  it('derives the step count from the actual readiness checks', () => {
    expect(deploy).toContain('${readiness.checks.length} pasos');
    expect(deploy).not.toContain('completes 3 pasos');
  });

  it('QR download and native share complete the share step and fire store_shared', () => {
    expect(qr).toContain("record('store_shared', { method: 'qr_download' })");
    expect(qr).toContain("recordQrShare('qr_native')");
    expect(qr).toContain("markOnboardingStep?.('share_whatsapp')");
    expect(deploy).toContain("record('store_shared', { method: 'native' })");
    expect(deploy).toContain("markOnboardingStep?.('share_whatsapp')");
  });

  it('explains what unverified manual-link payments mean', () => {
    expect(storeTracking).toContain('unverifiedHintText');
    expect(storeTracking).toContain('avisa al negocio');
  });
});
