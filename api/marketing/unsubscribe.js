// GET /api/marketing/unsubscribe — buyer one-click opt-out (W10).
//
// The HMAC token authenticates the click (email clients carry no session);
// the email lands in marketing_unsubscribes (server-only) and every future
// campaign for that store filters it. Idempotent by construction: setting the
// same doc twice changes nothing for the buyer.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { FieldValue, getFirestoreDb } from '../lib/firebase-admin.js';
import { getRequestUrl } from '../lib/request-url.js';
import { escapeHtml } from '../lib/auth-middleware.js';

const CAMPAIGN_UNSUB_COLLECTION = 'marketing_unsubscribes';

function secret() {
    return process.env.OWNER_EMAIL_SECRET || process.env.CRON_SECRET || '';
}

function expectedToken(storeId, email) {
    const key = secret();
    if (!key) return '';
    return createHmac('sha256', key).update(`${storeId}:${String(email).toLowerCase()}`).digest('hex');
}

function page(title, message) {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:'Segoe UI',sans-serif;background:#f4f4f4;display:grid;place-items:center;min-height:100vh;margin:0}.card{background:#fff;border-radius:16px;padding:40px;max-width:480px;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 12px}p{color:#555;margin:0}</style></head><body><div class="card"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div></body></html>`;
}

export default async function handler(req, res) {
    const url = getRequestUrl(req);
    const storeId = String(url.searchParams.get('s') || '');
    const email = String(url.searchParams.get('e') || '').trim().toLowerCase();
    const token = String(url.searchParams.get('t') || '');
    const expected = expectedToken(storeId, email);
    const provided = Buffer.from(token);
    const wanted = Buffer.from(expected);
    if (!expected || provided.length !== wanted.length || !timingSafeEqual(provided, wanted)) {
        return res.status(403).send(page('Enlace no válido', 'Este enlace de baja no es válido o expiró. Contesta a cualquier email anterior para pedir tu baja.'));
    }
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(storeId) || !email.includes('@') || email.length > 320) {
        return res.status(400).send(page('Datos incompletos', 'El enlace de baja está incompleto.'));
    }
    const db = getFirestoreDb();
    const id = `${storeId}_${Buffer.from(email).toString('base64url').slice(0, 80)}`;
    await db.collection(CAMPAIGN_UNSUB_COLLECTION).doc(id).set({
        storeId,
        email,
        unsubscribedAt: FieldValue.serverTimestamp()
    }).catch(() => {});
    return res.status(200).send(page('Suscripción cancelada', 'Ya no recibirás noticias de esta tienda. Tus pedidos y datos de compra no cambian.'));
}
