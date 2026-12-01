/**
 * POST /api/csp-report — Content-Security-Policy report-uri sink.
 *
 * Phase-0 addition (ui-audit 2026-10-17): CSP regressions surface here in
 * Vercel logs instead of silently breaking controls for users. Reports are
 * best-effort: capped, sanitized to a few fields, never echoed back.
 */

import { checkRateLimit } from './lib/auth-middleware.js';

const MAX_REPORT_BYTES = 64 * 1024;

function clamp(value, limit = 180) {
    return String(value || '').slice(0, limit);
}

function extractFields(payload) {
    // Legacy report-uri shape: { "csp-report": { ... } }
    const legacy = payload && payload['csp-report'];
    if (legacy) {
        return {
            directive: legacy['effective-directive'] || legacy['violated-directive'],
            blocked: legacy['blocked-uri'],
            document: legacy['document-uri'],
            status: legacy['status-code']
        };
    }
    // Reporting-API shape: { "body": [ { body: {...}, ... } ] }
    const first = Array.isArray(payload?.body) ? payload.body[0]?.body : null;
    if (first) {
        return {
            directive: first['effective-directive'] || first.directive,
            blocked: first.blockURL,
            document: first.documentURL,
            status: first.status
        };
    }
    return null;
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).end('Method Not Allowed');
    }

    // Security W7 (2026-11-20): this sink is unauthenticated and used to be
    // the only endpoint without a cap, so scripted reports flooded the logs
    // with attacker-controlled strings. Per-IP memory limiter — the same
    // hot-path choice as health.js/storefront.js (no Firestore write per
    // hit, which would itself be a write-amplification vector here). The
    // limiter answers 429 itself; the report body is never read when
    // limited, so blocked floods stay silent.
    if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, useFirestore: false }))) return;

    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_REPORT_BYTES) {
            aborted = true;
            req.destroy();
            return;
        }
        chunks.push(chunk);
    });
    req.on('end', () => {
        if (!aborted) {
            try {
                const fields = extractFields(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                if (fields) {
                    console.warn(JSON.stringify({
                        event: 'csp_violation',
                        directive: clamp(fields.directive, 60),
                        blocked: clamp(fields.blocked),
                        document: clamp(fields.document),
                        status: fields.status
                    }));
                }
            } catch {
                // Malformed report bodies are dropped, never 5xx'd.
            }
        }
        res.status(204).end();
    });
    req.on('error', () => {
        try { res.status(204).end(); } catch { /* already sent */ }
    });
}
