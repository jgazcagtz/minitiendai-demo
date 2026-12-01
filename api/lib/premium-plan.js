// Pure premium-plan math (W0/W1): zero dependencies so any module — including
// the storefront DTO sanitizer — can import it without pulling the Firebase
// Admin chain. The owner-facing gate helper lives in api/lib/premium.js,
// which re-exports everything here.
//
// Free tier stays exactly as it is; premium only ADDS capabilities. Every
// check is fail-closed: a missing plan field, an unknown value, an expired
// window or an unreadable store all resolve to free.

export const PREMIUM_PLAN = 'premium';
export const PREMIUM_PRODUCT_NAME = 'MiniTiendAI Premium anual';
// $999 MXN per year. Charged in MXN only; USD/EUR/BRL amounts on the landing
// and dashboard are display-only approximations, never a charge currency.
export const PREMIUM_PRICE_MXN = 999;
export const PREMIUM_PRICE_MXN_MINOR = 99900;
export const PREMIUM_YEAR_DAYS = 365;
// Display-only equivalents for the price card (static copy with a disclaimer,
// per the W0 truth contract — never a selectable charge currency).
export const PREMIUM_DISPLAY_EQUIVALENTS = Object.freeze([
  Object.freeze({ currency: 'USD', label: '≈ US$55' }),
  Object.freeze({ currency: 'EUR', label: '≈ €51' }),
  Object.freeze({ currency: 'BRL', label: '≈ R$290' })
]);

function premiumUntilMillis(value) {
  if (value === undefined || value === null) return null;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

/**
 * plan === 'premium' && (premiumUntil null/absent || still in the future).
 * Absent store data, a missing plan field or an unparseable expiry resolve
 * to free — the premium side always needs affirmative proof.
 */
export function isPremiumStore(store, now = Date.now()) {
  if (!store || typeof store !== 'object' || store.plan !== PREMIUM_PLAN) return false;
  const millis = premiumUntilMillis(store.premiumUntil);
  if (millis === null) return true;
  return Number.isFinite(millis) && millis > now;
}

/**
 * Renewal math for the premium webhook: a purchase extends one year from the
 * current window when it is still active (stacking renewals), otherwise from
 * now. Returns a Date suitable for a Firestore timestamp field.
 */
export function nextPremiumUntil(currentPremiumUntil, now = Date.now(), days = PREMIUM_YEAR_DAYS) {
  const current = premiumUntilMillis(currentPremiumUntil);
  const base = Number.isFinite(current) && current > now ? current : now;
  return new Date(base + days * 24 * 60 * 60 * 1000);
}
