// Daily operations digest for ADMIN_EMAIL (2026-11 growth sprint).
//
// Sent by the existing 14:00 UTC engagement cron after its nudge segments.
// Sources are all server-verifiable:
//   - notification_failures in the last 7 days (bounded 500-doc read, same
//     pattern as api/notifications/health.js), grouped by type;
//   - email provider configuration;
//   - storefront-view writer liveness: stores with any lastViewedAt in the
//     last 24h vs the published-store population — zero views on a non-empty
//     platform means the metrics writer went silent (fail-silent is not
//     allowed to stay invisible).
// Delivery failures are recorded in _notifications and logged; the digest
// never breaks the cron's other segments.
import { FieldValue, getFirestoreDb } from './firebase-admin.js';
import { emailProviderConfigured, sendEmail } from './email-sender.js';

const FAILURE_READ_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

function utcDayStart(now, daysAgo = 1) {
    const day = new Date(now);
    day.setUTCHours(0, 0, 0, 0);
    return new Date(day.getTime() - daysAgo * DAY_MS);
}

export async function collectOpsDigest(db = getFirestoreDb(), now = new Date()) {
    const [failuresSnap, publishedSnap, activeSnap] = await Promise.all([
        db.collection('notification_failures')
            .where('createdAt', '>=', new Date(now.getTime() - 7 * DAY_MS))
            .orderBy('createdAt', 'desc')
            .limit(FAILURE_READ_LIMIT)
            .get(),
        db.collection('stores').where('publicationStatus', '==', 'published').count().get(),
        // Single-field range on the automatic index (api/store-view.js keeps
        // stores.lastViewedAt fresh on every recorded storefront view).
        db.collection('stores').where('lastViewedAt', '>=', utcDayStart(now, 1)).count().get()
    ]);
    const failuresByType = {};
    for (const doc of failuresSnap.docs) {
        const type = String(doc.data()?.type || 'unknown').slice(0, 24);
        failuresByType[type] = (failuresByType[type] || 0) + 1;
    }
    const publishedCount = publishedSnap.data().count;
    const storesWithViews = activeSnap.data().count;
    return {
        generatedAt: now.toISOString(),
        failuresTotal: failuresSnap.size,
        failuresCapped: failuresSnap.size === FAILURE_READ_LIMIT,
        failuresByType,
        emailConfigured: emailProviderConfigured(),
        publishedStores: publishedCount,
        storesWithViewsSinceYesterdayUtc: storesWithViews,
        // The writer-silence alert: a non-empty published population with
        // zero recorded views in >24h cannot be organic (median store has
        // low traffic, but 70+ stores produce SOME views daily).
        metricsWriterSilent: publishedCount > 0 && storesWithViews === 0
    };
}

export function renderOpsDigestHtml(digest) {
    const rows = Object.entries(digest.failuresByType || {})
        .map(([type, count]) => `<li><strong>${type}</strong>: ${count}</li>`)
        .join('');
    const alert = digest.metricsWriterSilent
        ? '<p style="color:#b91c1c;font-weight:700;">⚠ No storefront views recorded in 24h although '
            + `${digest.publishedStores} stores are published — the metrics writer may be silent.</p>`
        : '';
    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Digest operacional MiniTiendAI</title></head>
<body style="font-family:'Segoe UI',Tahoma,sans-serif;background:#f6f6f6;margin:0;padding:24px;">
  <table role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#1e293b,#0f172a);padding:20px 28px;">
      <h1 style="color:#fff;margin:0;font-size:20px;">Digest operacional · MiniTiendAI</h1>
      <p style="color:#94a3b8;margin:4px 0 0;font-size:13px;">${digest.generatedAt}</p>
    </td></tr>
    <tr><td style="padding:24px 28px;">
      ${alert}
      <h2 style="font-size:15px;margin:0 0 8px;">notification_failures (7 días)</h2>
      <p style="margin:0 0 16px;color:#334155;">Total: <strong>${digest.failuresTotal}</strong>${digest.failuresCapped ? ' (límite de lectura 500 alcanzado — el total real puede ser mayor)' : ''}</p>
      ${rows ? `<ul style="margin:0 0 20px;color:#334155;">${rows}</ul>` : '<p style="color:#059669;margin:0 0 20px;">Sin fallos registrados.</p>'}
      <h2 style="font-size:15px;margin:0 0 8px;">Cobertura de medición</h2>
      <p style="margin:0 0 16px;color:#334155;">Tiendas publicadas: <strong>${digest.publishedStores}</strong> · con visitas registradas desde ayer (UTC): <strong>${digest.storesWithViewsSinceYesterdayUtc}</strong></p>
      <h2 style="font-size:15px;margin:0 0 8px;">Transporte de correo</h2>
      <p style="margin:0;color:#334155;">${digest.emailConfigured ? 'Configurado (SMTP/Resend).' : '<span style="color:#b91c1c;font-weight:700;">Sin proveedor de correo configurado.</span>'}</p>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function sendOpsDigest(db = getFirestoreDb(), now = new Date()) {
    const to = String(process.env.ADMIN_EMAIL || '').trim();
    if (!to || !to.includes('@')) {
        await db.collection('_notifications').doc(`ops-digest-${now.toISOString().slice(0, 10)}`)
            .set({ type: 'ops_digest', status: 'skipped', reason: 'admin_email_missing', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
            .catch(() => {});
        return { status: 'skipped', reason: 'admin_email_missing' };
    }
    const digest = await collectOpsDigest(db, now);
    const result = await sendEmail({ to, subject: `Digest operacional MiniTiendAI · ${now.toISOString().slice(0, 10)}`, html: renderOpsDigestHtml(digest) });
    if (!result.ok) {
        // Fail-silent is forbidden: the miss is recorded and logged.
        await db.collection('_notifications').doc(`ops-digest-${now.toISOString().slice(0, 10)}`)
            .set({ type: 'ops_digest', status: 'failed', error: String(result.error || 'send_failed').slice(0, 300), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
            .catch(() => {});
        console.error(JSON.stringify({ event: 'ops_digest_failed', error: String(result.error || '').slice(0, 120) }));
        return { status: 'failed', reason: result.error, digest };
    }
    return { status: 'sent', digest };
}
