// Once-only processing claim for provider webhooks (Telegram update_id,
// Twilio MessageSid). Both providers redeliver an update when the previous
// delivery timed out or failed — and an agent turn can legitimately take
// longer than their delivery timeout (AI call, order creation). Without a
// claim, a redelivery of a "confirmar" turn would run the checkout twice.
//
// The claim is a create-if-absent Firestore transaction in the server-only
// `_idempotency` collection: two concurrent deliveries of the same update
// cannot both win. `createdAt: null` follows the collection's existing
// convention for keys that must outlive its TTL policy.

export async function claimWebhookEvent(db, key) {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(String(key || ''))) {
        throw new Error('webhook_claim_key_invalid');
    }
    const ref = db.collection('_idempotency').doc(String(key));
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (snapshot.exists) return false;
        transaction.set(ref, { kind: 'webhook_event', claimedAt: new Date(), createdAt: null });
        return true;
    });
}
