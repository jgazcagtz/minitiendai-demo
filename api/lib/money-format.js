/**
 * Shared server-side money formatting (ui-audit 2026-10-17 Phase 2).
 *
 * One Intl path for the customer confirmation email, Telegram alerts, and
 * web push — locale derived from the order language (pt orders get pt-BR),
 * symbol and precision from the order currency. Zero-decimal currencies
 * (CLP, COP, PYG…) keep their own convention instead of forced ".00".
 */

const LOCALE_BY_LANG = Object.freeze({ es: 'es-MX', en: 'en-US', pt: 'pt-BR' });
const FALLBACK_LOCALE = 'es-MX';

export function localeForLang(lang) {
    const key = String(lang || '').toLowerCase().slice(0, 2);
    return LOCALE_BY_LANG[key] || FALLBACK_LOCALE;
}

export function formatMoneyFor(value, { currency = 'MXN', locale = FALLBACK_LOCALE } = {}) {
    const amount = Number(value);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    try {
        return new Intl.NumberFormat(locale, {
            style: 'currency',
            currency,
            currencyDisplay: 'narrowSymbol'
        }).format(safeAmount);
    } catch {
        return `$${safeAmount.toFixed(2)}`;
    }
}
