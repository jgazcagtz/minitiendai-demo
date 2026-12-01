// Twilio BYO helpers (W15) — the Zentix pattern adapted to commerce.
//
// Each MERCHANT brings their own Twilio account (Account SID + Auth Token +
// WhatsApp number); the webhook resolves the store by the "To" number and
// validates X-Twilio-Signature with THAT channel's auth token. The merchant's
// own WhatsApp business flow (wa.me cart links) is untouched — this channel
// only adds the buyer agent on the merchant's Twilio number.
//
// Security notes (vs. the Zentix reference):
//   - signature validation FAILS CLOSED (403): the reference logged and
//     continued, which accepts spoofed messages when proxies mangle the URL
//   - the webhook URL for signing is the constant public URL
//     (PUBLIC_SITE_ORIGIN + /api/twilio-webhook), so proxy header churn
//     cannot alter the signed string
//   - credentials are stored server-side encrypted (AES-256-GCM, same
//     envelope machinery as payment credentials) — never in client reach
import { createHmac, timingSafeEqual } from 'node:crypto';
import { encryptCredentials } from './payment-config.js';

export function normalizeTwilioPhone(value) {
    return String(value || '')
        .replace(/^whatsapp:/i, '')
        .replace(/[^\d+]/g, '');
}

// The signed URL is the CONSTANT public origin — proxy header churn must not
// alter the signed string. Both the webhook and onboarding import this.
export function twilioWebhookUrl(origin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '')) {
    return `${origin}/api/twilio-webhook`;
}

// Twilio signs the exact URL configured in its console. The onboarding shows
// the configured origin's URL; its apex/www sibling is accepted too, so a
// merchant pasting the other form is not locked out. Both are platform
// constants — never request-derived, unlike the Zentix reference (Host header).
export function twilioWebhookUrlCandidates(origin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '')) {
    const base = new URL(origin);
    const host = base.host;
    const sibling = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    return [...new Set([origin, `${base.protocol}//${sibling}`])].map((candidate) => twilioWebhookUrl(candidate));
}

export function twilioSignatureMatches(authToken, params, signature, origin) {
    return twilioWebhookUrlCandidates(origin).some((url) => twilioSignature(authToken, url, params, signature));
}

// WhatsApp renders plain text: an HTML-looking tag from the model would show
// up literally. Markdown emphasis is left alone (asterisks are WhatsApp's own
// bold syntax).
export function toWhatsAppText(value) {
    return String(value ?? '').replace(/<\/?[a-zA-Z][^>]*>/g, '').trim();
}

// Twilio's spec: HMAC-SHA1 over (full URL + sorted "keyvalue" pairs),
// base64-encoded. Constant-time compare on the decoded digests.
export function twilioSignature(authToken, url, params, signature) {
    if (!authToken || !signature || !url || typeof params !== 'object') return false;
    try {
        const keys = Object.keys(params).filter(key => typeof params[key] === 'string').sort();
        let data = url;
        for (const key of keys) data += key + params[key];
        const computed = createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
        const a = Buffer.from(computed);
        const b = Buffer.from(String(signature));
        return a.length === b.length && timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

const TWILIO_MESSAGES_URL = sid => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
const TWILIO_ACCOUNT_URL = sid => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`;
const TWILIO_NUMBERS_URL = sid => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/IncomingPhoneNumbers.json`;
// WhatsApp accepts up to 1600 characters per message; 1500 leaves room for
// transport overhead. Chunks are capped so one turn can never fan out into a
// burst of messages (and stays inside the webhook function's time budget).
const WHATSAPP_CHUNK_CHARS = 1500;
const WHATSAPP_MAX_CHUNKS = 3;

function basicAuth(accountSid, authToken) {
    return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
}

async function twilioFetch(url, { method = 'GET', headers = {}, body } = {}, timeoutMs = 8_000) {
    const response = await fetch(url, {
        method,
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(body ? { body } : {})
    });
    let data = null;
    try { data = await response.json(); } catch { /* non-JSON error bodies stay null */ }
    return { ok: response.ok, status: response.status, data };
}

// Onboarding validation: the credentials must authenticate their OWN account
// and that account must own the WhatsApp-capable number the merchant claims.
export async function verifyTwilioChannel({ accountSid, authToken, phone }) {
    if (!/^AC[a-f0-9]{32}$/i.test(String(accountSid || ''))) {
        return { ok: false, code: 'twilio_account_sid_invalid' };
    }
    if (!String(authToken || '') || String(authToken).length < 16) {
        return { ok: false, code: 'twilio_auth_token_invalid' };
    }
    const phoneNormalized = normalizeTwilioPhone(phone);
    if (!/^\+\d{8,15}$/.test(phoneNormalized)) {
        return { ok: false, code: 'twilio_phone_invalid' };
    }
    const account = await twilioFetch(TWILIO_ACCOUNT_URL(accountSid), {
        headers: { Authorization: basicAuth(accountSid, authToken) }
    });
    if (!account.ok) return { ok: false, code: account.status === 401 ? 'twilio_credentials_rejected' : 'twilio_unavailable' };
    if (account.data?.status !== 'active') return { ok: false, code: 'twilio_account_inactive' };

    const numbers = await twilioFetch(`${TWILIO_NUMBERS_URL(accountSid)}?PhoneNumber=${encodeURIComponent(phoneNormalized)}`, {
        headers: { Authorization: basicAuth(accountSid, authToken) }
    });
    if (!numbers.ok) return { ok: false, code: 'twilio_unavailable' };
    const owned = (numbers.data?.incoming_phone_numbers || []).some(entry =>
        normalizeTwilioPhone(entry?.phone_number || '') === phoneNormalized);
    if (!owned) return { ok: false, code: 'twilio_phone_not_owned' };
    return { ok: true, phone: phoneNormalized, friendlyName: String(account.data?.friendly_name || '').slice(0, 100) };
}

// Outbound WhatsApp via the REST Messages API. Long texts split on whitespace
// at ~1500 chars (WhatsApp's practical limit is 1600); each chunk sends as its
// own message. Never throws — callers get { ok, sent, error }.
export async function sendTwilioWhatsApp({ accountSid, authToken, from, to, text }) {
    const cleanTo = normalizeTwilioPhone(to);
    const cleanFrom = normalizeTwilioPhone(from);
    const cleanText = toWhatsAppText(text);
    if (!accountSid || !authToken || !cleanFrom || !cleanTo || !cleanText) {
        return { ok: false, sent: 0, error: 'twilio_send_params_invalid' };
    }
    const chunks = [];
    let remaining = cleanText;
    while (remaining.length > WHATSAPP_CHUNK_CHARS) {
        let cut = remaining.lastIndexOf(' ', WHATSAPP_CHUNK_CHARS);
        if (cut < 500) cut = WHATSAPP_CHUNK_CHARS;
        chunks.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut).trimStart();
    }
    if (remaining) chunks.push(remaining);
    let sent = 0;
    let lastError = '';
    for (const chunk of chunks.slice(0, WHATSAPP_MAX_CHUNKS)) {
        const result = await twilioFetch(TWILIO_MESSAGES_URL(accountSid), {
            method: 'POST',
            headers: {
                Authorization: basicAuth(accountSid, authToken),
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({
                From: `whatsapp:${cleanFrom}`,
                To: `whatsapp:${cleanTo}`,
                Body: chunk
            }).toString()
        });
        if (!result.ok) {
            // Never forward provider bodies: they can contain credentials or
            // customer data. Fixed diagnostic only.
            lastError = `twilio_http_${result.status}`;
        } else {
            sent++;
        }
    }
    return sent > 0 ? { ok: true, sent, ...(sent < chunks.length ? { partial: true } : {}) } : { ok: false, sent: 0, error: lastError || 'twilio_send_failed' };
}

// Server-side credential envelope for the channel document (same AES-256-GCM
// machinery as payment credentials, distinct AAD context per channel).
export function sealTwilioCredentials({ accountSid, authToken, phone, storeId }) {
    return encryptCredentials({ accountSid, authToken, phone }, `twilio_channel:${storeId}:${phone}`);
}
