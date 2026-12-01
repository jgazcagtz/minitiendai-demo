// AI usage analytics (audit A2): users.aiGenerationCount / aiFeatureUsed are
// deny-listed in firestore.rules, so the only writer is the Admin SDK here.
// Shared by every full-catalog generation path (quick generate-store AND the
// wizard's final step) so both count toward the same analytics fields instead
// of only quick mode being metered.
// Analytics only — quotas stay enforced by the per-uid rate limiters in each
// endpoint. Fail-open on tracking errors: a lost counter must not fail a
// paid-for generation.
import { getFirestoreDb, FieldValue } from './auth-middleware.js';

export async function trackGenerationUsage(uid) {
  try {
    const db = getFirestoreDb();
    await db.collection('users').doc(uid).update({
      aiFeatureUsed: true,
      aiGenerationCount: FieldValue.increment(1),
      lastAIGenerationAt: new Date(),
      updatedAt: new Date()
    });
  } catch (error) {
    console.warn('[generation-usage] tracking failed:', error.message);
  }
}
