/**
 * GET /api/health
 * Returns platform health status including AI provider availability.
 * No auth required — used for uptime monitoring.
 */

import { probeFirebase } from './lib/firebase-admin.js';
import { checkRateLimit } from './lib/auth-middleware.js';

export default async function handler(req, res) {
    if (req.method !== 'GET') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }

    // Audit B7: cheap anonymous endpoint — memory limiter + a 30s shared cache
    // keep monitors honest without letting health checks be used for load.
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=30');
    if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60_000, useFirestore: false }))) return;

    const providerCount = [
        process.env.CEREBRAS_API_KEY,
        process.env.DEEPSEEK_API_KEY
    ].filter(value => typeof value === 'string' && value.trim().length > 0).length;

    let firebaseReady = false;
    try {
        firebaseReady = await probeFirebase();
    } catch (error) {
        console.error(JSON.stringify({
            event: 'health_check_failed',
            service: 'firebase',
            error: error.message,
            timestamp: new Date().toISOString()
        }));
    }

    // Email send capability: either transport (Resend API or the
    // hola@minitiendai.com SMTP mailbox) counts — see api/lib/email-sender.js.
    const emailConfigured = Boolean(
        process.env.RESEND_API_KEY || (process.env.SMTP_USER && process.env.SMTP_PASSWORD)
    );
    const telegramConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN);
    const serviceCount = [firebaseReady, emailConfigured, telegramConfigured].filter(Boolean).length;
    const ready = firebaseReady && providerCount > 0;

    res.status(ready ? 200 : 503).json({
        status: ready ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        providers: { total: providerCount, ready: providerCount > 0 },
        services: {
            total: serviceCount,
            firebase: firebaseReady,
            emailConfigured,
            telegramConfigured
        }
    });
}
