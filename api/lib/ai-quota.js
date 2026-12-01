// W2 — Shared AI daily caps: free stays exactly as today, premium ×5.
//
// Single source of truth for the daily ceilings the endpoints apply with the
// fail-closed limiter. Premium multiplies the number — it never removes a cap
// (DO-NOT-REGRESS: "premium SUBE el número, nunca los quita").
//
// The ×5 tier is derived from the OWNER's stores: the wizard, products, seo
// and marketing endpoints carry no storeId in their bodies, so the honest
// gate is "this user owns at least one active premium store". One projected
// query (plan/premiumUntil only) per 60s per user, memoized; lookup failures
// resolve to the free cap — a lost boost never blocks anyone.
import { getFirestoreDb } from './auth-middleware.js';
import { isPremiumStore } from './premium-plan.js';

export const AI_DAILY_CAPS = Object.freeze({
  'ai-wizard': 60,
  'ai-marketing': 100,
  'ai-products': 300,
  'ai-seo': 200
});

export const CHATBOT_USER_DAILY = 400;
export const CHATBOT_ANON_DAILY = 200;
export const CHATBOT_PER_STORE_DAILY = 500;

export const PREMIUM_AI_MULTIPLIER = 5;

export function aiDailyCap(feature) {
  return AI_DAILY_CAPS[feature] ?? 0;
}

export function premiumAiCap(base) {
  return base * PREMIUM_AI_MULTIPLIER;
}

const premiumMemo = new Map(); // uid → { premium, checkedAt }
const storePremiumMemo = new Map(); // storeId → { premium, checkedAt }
const PREMIUM_MEMO_TTL_MS = 60_000;
// A cold instance only ever sees the stores it actually serves; the bound
// just keeps a long-lived one from holding every store it has ever met.
const PREMIUM_MEMO_MAX_ENTRIES = 5000;

function remember(memo, key, premium, now) {
  if (memo.size >= PREMIUM_MEMO_MAX_ENTRIES) memo.clear();
  memo.set(key, { premium, checkedAt: now });
  return premium;
}

export function __resetAiQuotaMemoForTests() {
  premiumMemo.clear();
  storePremiumMemo.clear();
}

export async function userHasPremiumStore(db, uid, now = Date.now()) {
  if (!db || !uid) return false;
  const cached = premiumMemo.get(uid);
  if (cached && now - cached.checkedAt < PREMIUM_MEMO_TTL_MS) return cached.premium;
  try {
    const snap = await db.collection('stores')
      .where('userId', '==', uid)
      .select('plan', 'premiumUntil')
      .limit(5)
      .get();
    const premium = (snap.docs || []).some((doc) => isPremiumStore(doc.data(), now));
    return remember(premiumMemo, uid, premium, now);
  } catch (error) {
    // Fail-open to the free cap: a broken lookup must never widen quotas, and
    // premium only ever ADDS headroom, so the safe fallback is the free number.
    console.warn('[ai-quota] premium lookup failed:', error?.message || error);
    premiumMemo.set(uid, { premium: false, checkedAt: now });
    return false;
  }
}

/**
 * Per-store premium flag for hot paths: the storefront assistant checks it on
 * EVERY buyer message. Memoized for the same 60s, so a busy store costs one
 * read a minute instead of a full store document per message (an upgrade or a
 * lapse applies within the minute). Same fail-closed rule as the owner lookup:
 * a failed read resolves to the free cap, never to a wider one.
 */
export async function storeHasPremium(db, storeId, now = Date.now()) {
  if (!db || !storeId) return false;
  const key = String(storeId);
  const cached = storePremiumMemo.get(key);
  if (cached && now - cached.checkedAt < PREMIUM_MEMO_TTL_MS) return cached.premium;
  try {
    const snap = await db.collection('stores').doc(key).get();
    return remember(storePremiumMemo, key, isPremiumStore(snap.data() || {}, now), now);
  } catch (error) {
    console.warn('[ai-quota] store premium lookup failed:', error?.message || error);
    return remember(storePremiumMemo, key, false, now);
  }
}

/**
 * Daily limit for one feature and caller. The db resolves lazily from the
 * shared middleware; a missing/unavailable db (hand-rolled test mocks,
 * cold-start hiccups) degrades to the free cap instead of failing the request.
 */
export async function aiDailyLimit(feature, uid, { db, now = Date.now() } = {}) {
  const base = aiDailyCap(feature);
  if (!uid) return base;
  let resolved = db;
  try {
    resolved = resolved || getFirestoreDb();
  } catch (error) {
    console.warn('[ai-quota] db unavailable, using free cap:', error?.message || error);
    return base;
  }
  return (await userHasPremiumStore(resolved, uid, now)) ? premiumAiCap(base) : base;
}
