// GET /api/owner/unsubscribe?s=<storeId>&t=<hmac>&lang=<es|en|pt>
//
// One-click opt-out for owner-facing email (nudges + order alerts). The
// click arrives from an email client with no session, so the HMAC token
// (built by api/lib/engagement-emails.js from OWNER_EMAIL_SECRET ||
// CRON_SECRET over `${storeId}:${uid}`) is the authentication. Flips
// ownerEmailOptOut on the store document — every owner sender respects it.
// Idempotent: a second click just renders the confirmation again.
import { timingSafeEqual } from 'node:crypto';
import { checkRateLimit, getRequestId, handleCors } from '../lib/auth-middleware.js';
import { getFirestoreDb, FieldValue } from '../lib/firebase-admin.js';
import { buildUnsubscribeToken } from '../lib/engagement-emails.js';

const COPY = {
    es: {
        title: 'Listo: no te enviaremos más estos correos',
        body: 'Ya no recibirás correos de seguimiento ni avisos de pedidos de MiniTiendAI para esta tienda. Los avisos dentro del panel (pedidos, notificaciones push) no cambian.',
        back: 'Volver a MiniTiendAI',
        invalid: 'El enlace de baja no es válido o expiró. Escribe a hola@minitiendai.com y te damos de baja manualmente.'
    },
    en: {
        title: 'Done: you will not receive these emails anymore',
        body: 'You will no longer receive follow-up or order-alert emails from MiniTiendAI for this store. In-dashboard alerts (orders, push notifications) are unchanged.',
        back: 'Back to MiniTiendAI',
        invalid: 'This unsubscribe link is invalid or expired. Email hola@minitiendai.com and we will opt you out manually.'
    },
    pt: {
        title: 'Pronto: você não receberá mais esses e-mails',
        body: 'Você não receberá mais e-mails de acompanhamento nem avisos de pedidos do MiniTiendAI para esta loja. Os avisos dentro do painel (pedidos, notificações push) não mudam.',
        back: 'Voltar ao MiniTiendAI',
        invalid: 'Este link de descadastro é inválido ou expirou. Escreva para hola@minitiendai.com e faremos o descadastro manualmente.'
    }
};

function pageHtml(locale, { ok = true } = {}) {
    const copy = COPY[locale] || COPY.es;
    const heading = ok ? copy.title : copy.invalid;
    const body = ok ? copy.body : '';
    return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${heading}</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
  font-family: 'Segoe UI', system-ui, sans-serif; background: #f7f8fa; color: #1a202c; }
.card { max-width: 480px; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 40px 32px;
  text-align: center; box-shadow: 0 8px 30px rgba(15, 23, 42, .06); }
.check { font-size: 2.4rem; margin-bottom: 14px; }
h1 { font-size: 1.25rem; margin-bottom: 12px; }
p { color: #4a5568; line-height: 1.6; font-size: .95rem; margin-bottom: 20px; }
a { color: #ff3131; font-weight: 700; text-decoration: none; }
</style>
</head>
<body>
<main class="card">
  <div class="check" aria-hidden="true">${ok ? '✅' : '⚠️'}</div>
  <h1>${heading}</h1>
  ${body ? `<p>${body}</p>` : ''}
  <p><a href="/">${copy.back}</a></p>
</main>
</body>
</html>`;
}

function respondPage(res, status, locale, options) {
    res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.end(pageHtml(locale, options));
}

export default async function handler(req, res) {
    if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
    getRequestId(req, res);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'GET') {
        res.status(405).setHeader('Allow', 'GET');
        return res.end('Method not allowed');
    }

    const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'minitiendai.com'}`);
    const storeId = String(requestUrl.searchParams.get('s') || '').trim();
    const token = String(requestUrl.searchParams.get('t') || '').trim();
    const locale = ['es', 'en', 'pt'].includes(requestUrl.searchParams.get('lang')) ? requestUrl.searchParams.get('lang') : 'es';

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(storeId) || !/^[a-f0-9]{64}$/.test(token)) {
        return respondPage(res, 400, locale, { ok: false });
    }
    // The click comes from an email client: rate-limit per IP, fail-closed.
    if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, failClosed: true }))) return;

    try {
        const db = getFirestoreDb();
        const storeSnap = await db.collection('stores').doc(storeId).get();
        const store = storeSnap.data();
        const uid = store?.userId || store?.ownerId || '';
        const expected = buildUnsubscribeToken(storeId, uid);
        if (!storeSnap.exists || !uid || !expected || expected.length !== token.length ||
            !timingSafeEqual(Buffer.from(expected), Buffer.from(token))) {
            // Deliberately same-page as a wrong-store guess: no store oracle.
            return respondPage(res, 400, locale, { ok: false });
        }
        await db.collection('stores').doc(storeId).set({
            ownerEmailOptOut: true,
            ownerEmailOptOutAt: FieldValue.serverTimestamp()
        }, { merge: true });
        return respondPage(res, 200, locale, { ok: true });
    } catch (error) {
        console.error('[owner-unsubscribe]', error?.message || error);
        return respondPage(res, 500, locale, { ok: false });
    }
}
