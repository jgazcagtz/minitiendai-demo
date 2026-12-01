// Web push (FCM) helpers for MiniTiendAI.
// Tokens live in the `fcmTokens` collection and are only written through these
// server-side helpers — Firestore rules forbid direct client access.
// Doc IDs are SHA-256 hashes of the token so raw credentials never appear in
// document paths or logs; the raw token stays in the `token` field for sending.

import { createHash } from 'crypto';
import { FieldValue } from './firebase-admin.js';
import { formatMoneyFor, localeForLang } from './money-format.js';

const TOKEN_COLLECTION = 'fcmTokens';
const MAX_TOKENS_PER_OWNER = 8;

// FCM registration tokens: URL/ID-safe alphabet, a few hundred chars long.
export function isValidFcmToken(token) {
    return typeof token === 'string' && /^[\w:=-]{100,4096}$/.test(token);
}

export function hashPushToken(token) {
    return createHash('sha256').update(String(token)).digest('hex');
}

export async function registerPushToken(db, { uid, token, userAgent = '' }) {
    const docId = hashPushToken(token);
    const ref = db.collection(TOKEN_COLLECTION).doc(docId);
    const snapshot = await ref.get();

    if (!snapshot.exists) {
        await ref.set({
            token,
            uid,
            platform: 'web',
            userAgent: String(userAgent || '').slice(0, 200),
            createdAt: FieldValue.serverTimestamp(),
            lastSeenAt: FieldValue.serverTimestamp()
        });
        await enforceTokenCap(db, uid);
        return 'registered';
    }

    // Audit B7: an existing token is bound to its account — re-binding a
    // token to a different uid would let a second account silently take over
    // (or track) another user's device. The previous owner must unsubscribe it.
    const boundUid = snapshot.data()?.uid;
    if (boundUid && boundUid !== uid) {
        const error = new Error('Push token is bound to another account');
        error.code = 'push_token_bound_elsewhere';
        throw error;
    }

    // The same browser re-subscribing (refreshed token metadata).
    await ref.update({ lastSeenAt: FieldValue.serverTimestamp() });
    return 'refreshed';
}

async function enforceTokenCap(db, uid) {
    const owned = await db.collection(TOKEN_COLLECTION)
        .where('uid', '==', uid)
        .orderBy('createdAt', 'asc')
        .get();
    const overflow = owned.size - MAX_TOKENS_PER_OWNER;
    if (overflow <= 0) return 0;
    const batch = db.batch();
    owned.docs.slice(0, overflow).forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    return overflow;
}

export async function removePushTokens(db, { token = '', uid = '' } = {}) {
  if (token) {
    const ref = db.collection(TOKEN_COLLECTION).doc(hashPushToken(token));
    if (uid) {
      // Audit B7: only the owning account may unsubscribe a device.
      const snapshot = await ref.get();
      const boundUid = snapshot.exists ? snapshot.data()?.uid : null;
      if (boundUid && boundUid !== uid) {
        const error = new Error('Push token belongs to another account');
        error.code = 'push_token_not_owned';
        throw error;
      }
    }
    await ref.delete();
    return 1;
  }
    if (uid) {
        const owned = await db.collection(TOKEN_COLLECTION).where('uid', '==', uid).get();
        if (owned.empty) return 0;
        const batch = db.batch();
        owned.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
        return owned.size;
    }
    return 0;
}

const STALE_TOKEN_CODES = new Set([
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
    'messaging/mismatched-credential'
]);

function orderPushCopy(locale) {
    const normalized = String(locale || '').toLowerCase();
    if (normalized.startsWith('en')) {
        return { locale: 'en', title: 'New order received' };
    }
    if (normalized.startsWith('pt')) {
        return { locale: 'pt', title: 'Novo pedido recebido' };
    }
    return { locale: 'es', title: 'Nuevo pedido recibido' };
}

// Pure builder so copy and payload shape are unit-testable without mocks.
export function buildOrderPushMessage({ locale = 'es', orderNumber = '', storeName = '', itemCount = 0, total = 0, currency = 'MXN', orderId = '', storeId = '' } = {}) {
    const copy = orderPushCopy(locale);
    const safeCurrency = String(currency || 'MXN').toUpperCase();
    const itemWord = itemCount === 1
        ? { es: '1 artículo', en: '1 item', pt: '1 artigo' }[copy.locale]
        : { es: `${itemCount} artículos`, en: `${itemCount} items`, pt: `${itemCount} artigos` }[copy.locale];
    const body = `${itemWord} • ${formatMoneyFor(total, { currency: safeCurrency, locale: localeForLang(copy.locale) })} ${safeCurrency} • ${storeName}`;
    return {
        notification: {
            title: `${copy.title}${orderNumber ? ` — ${orderNumber}` : ''}`,
            body
        },
        webpush: {
            headers: { TTL: '86400' },
            notification: {
                icon: '/logo-minitiendai.webp',
                badge: '/logo-minitiendai.webp',
                tag: `order-${orderId || orderNumber}`
            },
            data: {
                url: '/dashboard.html#orders',
                orderId: String(orderId || ''),
                storeId: String(storeId || '')
            }
        }
    };
}

// Best-effort delivery: prunes tokens FCM reports as unregistered so the next
// order is not slowed down by dead devices.
export async function sendOrderPushToOwner(db, { store, order }) {
    const ownerId = store?.userId || store?.ownerId || '';
    if (!ownerId) return { sent: 0, removed: 0, skipped: 'no_owner' };

    const owned = await db.collection(TOKEN_COLLECTION).where('uid', '==', ownerId).get();
    if (owned.empty) return { sent: 0, removed: 0, skipped: 'no_tokens' };

    const entries = owned.docs
        .map(doc => ({ id: doc.id, token: doc.data()?.token }))
        .filter(entry => isValidFcmToken(entry.token));
    if (entries.length === 0) return { sent: 0, removed: 0, skipped: 'no_valid_tokens' };

    // Imported lazily so unit tests can inject a fake db without loading Firebase.
    const { getFirebaseMessaging } = await import('./firebase-admin.js');
    const messaging = getFirebaseMessaging();

    const message = buildOrderPushMessage({
        locale: order?.locale,
        orderNumber: order?.orderNumber,
        storeName: order?.storeName || store?.name,
        itemCount: Array.isArray(order?.items) ? order.items.length : 0,
        total: order?.total,
        currency: order?.currency || store?.currency,
        orderId: order?.orderId,
        storeId: order?.storeId
    });

    const response = await messaging.sendEachForMulticast({
        tokens: entries.map(entry => entry.token),
        notification: message.notification,
        webpush: message.webpush
    });

    const staleIds = [];
    response.responses.forEach((result, index) => {
        if (!result.success && STALE_TOKEN_CODES.has(result.error?.code || '')) staleIds.push(entries[index].id);
    });
    if (staleIds.length > 0) {
        const batch = db.batch();
        staleIds.forEach(id => batch.delete(db.collection(TOKEN_COLLECTION).doc(id)));
        await batch.commit();
    }

    return { sent: response.successCount, removed: staleIds.length };
}
