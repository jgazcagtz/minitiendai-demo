// Daily operations digest (2026-11 growth sprint): notification_failures 7d,
// email transport state and metrics-writer liveness to ADMIN_EMAIL. Failures
// of the digest itself are recorded — fail-silent is forbidden.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { collectOpsDigest, renderOpsDigestHtml, sendOpsDigest } from '../api/lib/ops-digest.js';

function digestDb({ failures = [], publishedCount = 12, activeCount = 3 } = {}) {
  const notifications = [];
  const failureQuery = {
    where() { return this; }, orderBy() { return this; }, limit() { return this; },
    async get() { return { size: failures.length, docs: failures.map(row => ({ data: () => row })) }; }
  };
  const countQuery = count => ({ count() { return this; }, async get() { return { data: () => ({ count }) }; } });
  return {
    notifications,
    collection(name) {
      if (name === 'notification_failures') return failureQuery;
      if (name === 'stores') {
        return {
          where(field, operator, value) {
            // publicationStatus equality vs lastViewedAt range on automatic index.
            return field === 'publicationStatus' ? countQuery(publishedCount) : countQuery(activeCount);
          }
        };
      }
      if (name === '_notifications') {
        return {
          doc(id) {
            return {
              set(payload, options) {
                notifications.push({ id, payload, options });
                return Promise.resolve();
              }
            };
          }
        };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };
}

describe('ops digest collection', () => {
  it('groups 7d failures by type and reads published/view-active store counts', async () => {
    const digest = await collectOpsDigest(digestDb({
      failures: [
        { type: 'email' }, { type: 'email' }, { type: 'telegram' }, {}
      ],
      publishedCount: 70,
      activeCount: 9
    }), new Date('2026-11-16T14:00:00Z'));
    expect(digest.failuresTotal).toBe(4);
    expect(digest.failuresByType).toEqual({ email: 2, telegram: 1, unknown: 1 });
    expect(digest.publishedStores).toBe(70);
    expect(digest.storesWithViewsSinceYesterdayUtc).toBe(9);
    expect(digest.metricsWriterSilent).toBe(false);
  });

  it('flags metrics-writer silence only when published stores recorded zero views', async () => {
    const silent = await collectOpsDigest(digestDb({ publishedCount: 70, activeCount: 0 }));
    expect(silent.metricsWriterSilent).toBe(true);
    const emptyPlatform = await collectOpsDigest(digestDb({ publishedCount: 0, activeCount: 0 }));
    expect(emptyPlatform.metricsWriterSilent).toBe(false);
  });
});

describe('ops digest rendering and delivery', () => {
  it('renders the silence alert and failure counts', () => {
    const html = renderOpsDigestHtml({
      generatedAt: '2026-11-16T14:00:00.000Z',
      failuresTotal: 3, failuresCapped: false, failuresByType: { email: 3 },
      emailConfigured: false, publishedStores: 70, storesWithViewsSinceYesterdayUtc: 0,
      metricsWriterSilent: true
    });
    expect(html).toContain('the metrics writer may be silent');
    expect(html).toContain('Total: <strong>3</strong>');
    expect(html).toContain('Sin proveedor de correo');
    const healthy = renderOpsDigestHtml({
      generatedAt: '2026-11-16T14:00:00.000Z',
      failuresTotal: 0, failuresByType: {}, emailConfigured: true,
      publishedStores: 70, storesWithViewsSinceYesterdayUtc: 8, metricsWriterSilent: false
    });
    expect(healthy).toContain('Sin fallos registrados');
    expect(healthy).not.toContain('metrics writer');
  });

  it('skips with a recorded reason when ADMIN_EMAIL is unset', async () => {
    const previous = process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_EMAIL;
    const db = digestDb();
    const result = await sendOpsDigest(db, new Date('2026-11-16T14:00:00Z'));
    expect(result.status).toBe('skipped');
    expect(result.reason).toBe('admin_email_missing');
    expect(db.notifications[0].id).toBe('ops-digest-2026-11-16');
    if (previous !== undefined) process.env.ADMIN_EMAIL = previous;
  });

  it('records a failure doc when the email transport fails (never fail-silent)', async () => {
    process.env.ADMIN_EMAIL = 'ops@example.com';
    const emailModule = await import('../api/lib/email-sender.js');
    const sendSpy = vi.spyOn(emailModule, 'sendEmail').mockResolvedValue({ ok: false, error: 'smtp_down' });
    const db = digestDb({ failures: [{ type: 'email' }] });
    const result = await sendOpsDigest(db, new Date('2026-11-16T14:00:00Z'));
    expect(result.status).toBe('failed');
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0].payload.reason ?? db.notifications[0].payload.error).toBe('smtp_down');
    sendSpy.mockRestore();
    delete process.env.ADMIN_EMAIL;
  });

  it('is wired into the daily engagement cron (source contract)', () => {
    const cron = readFileSync(new URL('../api/crons/engagement.js', import.meta.url), 'utf8');
    expect(cron).toContain("import { sendOpsDigest } from '../lib/ops-digest.js'");
    // Runs in both the email-ready and provider-missing branches; its own
    // failure never masks the segment results.
    expect(cron).toContain('opsDigest');
    expect(cron).toContain('[engagement-cron-digest]');
  });
});
