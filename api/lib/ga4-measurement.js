// Server-mediated GA4 `purchase` emission (2026-11 growth sprint).
//
// The growth-data contract forbids inferring revenue from order state or
// WhatsApp: a purchase event with a value may only exist when a webhook-
// verified paymentLedger transitioned into a captured-money state. That
// transition happens server-side (api/lib/payment-state.js), so the event is
// emitted from there through the GA4 Measurement Protocol — never from the
// browser, which cannot verify anything.
//
// Activation: set GA4_MP_API_SECRET (GA4 Admin → Data streams → Measurement
// Protocol API secret). Without it this module no-ops with a single log line
// at cold start of the emission path; payment truth never depends on it.
// Test/preview environments are excluded via VERCEL_ENV so sandbox payments
// never pollute the production property.

const MEASUREMENT_ID = 'G-EHLZFT8NY9';
const MP_ENDPOINT = 'https://www.google-analytics.com/mp/collect';
const MP_TIMEOUT_MS = 5000;

export function ga4PurchaseEmissionEnabled() {
    return Boolean(process.env.GA4_MP_API_SECRET) && process.env.VERCEL_ENV === 'production';
}

/**
 * Emit one `purchase` event for a webhook-verified captured payment.
 *
 * The Measurement Protocol requires a client_id; the server has no GA
 * session, so a per-order synthetic id is used. Server-emitted purchases are
 * therefore session-less by design — they report verified revenue, not
 * traffic attribution (documented in docs/seo-growth-operations.md).
 *
 * Best-effort by contract: failures are logged with a fixed code and never
 * thrown — payment reconciliation must not fail because analytics hiccupped.
 */
export async function emitGa4Purchase({ orderId, orderNumber, amountMinor, currency }) {
    return emitGa4Event({ transactionId: String(orderNumber || orderId), amountMinor, currency });
}

/**
 * Premium-subscription purchase (W0): emitted from the premium_ledger-backed
 * webhook transition only — never from the browser, never inferred from plan
 * state. transaction_id is the Stripe session id, unique per purchase.
 */
export async function emitGa4PremiumPurchase({ sessionId, amountMinor }) {
    if (!sessionId || typeof sessionId !== 'string') return { status: 'invalid' };
    return emitGa4Event({ transactionId: `premium-${sessionId}`, amountMinor, currency: 'MXN' });
}

async function emitGa4Event({ transactionId, amountMinor, currency }) {
    if (!ga4PurchaseEmissionEnabled()) return { status: 'disabled' };
    const value = Number.isSafeInteger(amountMinor) ? amountMinor / 100 : null;
    if (!transactionId || value === null || value <= 0) return { status: 'invalid' };
    const clientId = `${transactionId}.${Date.now()}`;
    const body = JSON.stringify({
        client_id: clientId,
        events: [{
            name: 'purchase',
            params: {
                transaction_id: transactionId,
                value: Math.round(value * 100) / 100,
                currency: String(currency || 'MXN').toUpperCase().slice(0, 8)
            }
        }]
    });
    try {
        const response = await fetch(
            `${MP_ENDPOINT}?measurement_id=${MEASUREMENT_ID}&api_secret=${encodeURIComponent(process.env.GA4_MP_API_SECRET)}`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(MP_TIMEOUT_MS) }
        );
        // GA4 MP answers 2xx even for events it drops; a non-2xx is the only
        // actionable failure signal.
        if (!response.ok) {
            console.error(JSON.stringify({ event: 'ga4_purchase_failed', status: response.status, orderId: transactionId.slice(0, 32) }));
            return { status: 'failed', httpStatus: response.status };
        }
        return { status: 'sent' };
    } catch (error) {
        console.error(JSON.stringify({ event: 'ga4_purchase_error', error: String(error?.message || error).slice(0, 120) }));
        return { status: 'error' };
    }
}
