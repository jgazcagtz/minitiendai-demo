/**
 * MiniTiendAI — Shared API Middleware
 * Provides: Firebase Auth, CORS, per-user rate limiting (Firestore-backed with
 * in-memory fallback), prompt sanitization, standardized error/response shape
 * and request correlation IDs.
 */

import crypto from 'crypto';
import { getFirebaseAuth, getFirestoreDb } from './firebase-admin.js';
import { assertQaEmailAllowed, getEmailDomain } from './qa-firebreak.js';

// ─── Firebase Admin singleton ────────────────────────────────────────────────
export {
    FieldValue,
    getFirebaseApp,
    getFirebaseAuth,
    getFirestoreDb,
    probeFirebase
} from './firebase-admin.js';

// ─── CORS ────────────────────────────────────────────────────────────────────

const PROD_ORIGINS = [
    process.env.ALLOWED_ORIGIN || 'https://www.minitiendai.com',
    'https://minitiendai.com'
];
const DEV_ORIGINS = process.env.NODE_ENV !== 'production'
    ? ['http://localhost:3000', 'http://localhost:5500', 'http://127.0.0.1:5500']
    : [];
const ALLOWED_ORIGINS = [...PROD_ORIGINS, ...DEV_ORIGINS]
    .map((origin) => String(origin || '').trim())
    .filter((origin) => origin.length > 0);

function firstHeaderValue(value) {
    return String(value || '').split(',')[0].trim().toLowerCase();
}

export function isExactSameOriginRequest(req, requestOrigin) {
    if (!requestOrigin) return false;
    let origin;
    try {
        origin = new URL(requestOrigin);
    } catch {
        return false;
    }
    if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return false;

    const requestHost = firstHeaderValue(req?.headers?.host || req?.headers?.['x-forwarded-host']);
    if (!requestHost || origin.host.toLowerCase() !== requestHost) return false;
    const forwardedProto = firstHeaderValue(req?.headers?.['x-forwarded-proto']);
    const expectedProtocol = forwardedProto || (process.env.NODE_ENV === 'production' ? 'https' : origin.protocol.slice(0, -1));
    if (origin.protocol !== `${expectedProtocol}:`) return false;
    if (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:') return false;
    return true;
}

export function handleCors(req, res, opts = {}) {
    const {
        methods = 'POST, OPTIONS',
        headers = 'Content-Type, Authorization, X-Requested-With'
    } = opts;
    const requestOrigin = String(req.headers.origin || '').trim();
    const isStaticAllowedOrigin = requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin);
    const isDynamicSameOrigin = requestOrigin && !isStaticAllowedOrigin
        && isExactSameOriginRequest(req, requestOrigin);
    const isAllowedOrigin = isStaticAllowedOrigin || isDynamicSameOrigin;

    if (requestOrigin && !isAllowedOrigin) {
        res.setHeader('Vary', 'Origin, Host');
        res.setHeader('X-MiniTiendai-CORS', 'denied');
        res.setHeader('Content-Type', 'application/json');
        logSecurityEvent(req, {
            event: 'cors_blocked',
            requestOrigin,
            allowListSize: ALLOWED_ORIGINS.length
        });
        if (req.method === 'OPTIONS') {
            res.status(403).json({
                ok: false,
                code: 'cors_origin_not_allowed',
                message: 'Origin is not allowed'
            });
            return true;
        }
        res.status(403).json({
            ok: false,
            code: 'cors_origin_not_allowed',
            message: 'Origin is not allowed'
        });
        return true;
    }

    if (requestOrigin) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    } else {
        res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGINS[0] || '');
    }
    res.setHeader('Vary', isDynamicSameOrigin ? 'Origin, Host' : 'Origin');
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', headers);
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return true;
    }
    return false;
}

export function logSecurityEvent(req, details = {}) {
    const requestId = req?.headers['x-request-id'] || null;
    const requestOrigin = req?.headers?.origin;
    const path = typeof req?.url === 'string' ? req.url.split('?')[0] : '';
    const ip = getClientIp(req || {});
    console.warn('[security-event]', JSON.stringify({
        event: details?.event || 'security_event',
        requestId,
        requestOrigin: requestOrigin || null,
        method: req?.method || 'UNKNOWN',
        path,
        ip,
        ...details
    }));
}

// ─── Request ID / Correlation ────────────────────────────────────────────────

export function getRequestId(req, res) {
    const existing = req.headers['x-request-id'];
    const id = (typeof existing === 'string' && existing.length <= 64 && /^[a-zA-Z0-9_-]+$/.test(existing))
        ? existing
        : crypto.randomBytes(8).toString('hex');
    res.setHeader('x-request-id', id);
    return id;
}

// ─── Standard response helpers ───────────────────────────────────────────────

export function sendError(res, { status = 500, code = 'internal_error', message = 'Something went wrong', requestId, orderNotCreated } = {}) {
    // Optional-auth endpoints keep running after verifyAuth already answered
    // (e.g. the QA firebreak 403). Never attempt a second write.
    if (res.writableEnded || res.headersSent) return res;
    return res.status(status).json({
        ok: false,
        error: { code, message, ...(orderNotCreated === true ? { orderNotCreated: true } : {}) },
        requestId: requestId || res.getHeader('x-request-id') || null
    });
}

export function sendOk(res, payload = {}) {
    if (res.writableEnded || res.headersSent) return res;
    return res.status(200).json({
        ok: true,
        ...payload,
        requestId: res.getHeader('x-request-id') || null
    });
}

// ─── CSRF protection ────────────────────────────────────────────────────────
// Mutating requests (POST/PUT/DELETE) must include X-Requested-With: XMLHttpRequest.
// This header cannot be set cross-origin without a preflight CORS check, so its
// presence proves the request originated from our own frontend code.

export function checkCsrf(req, res) {
    const method = (req.method || '').toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
        const xrw = req.headers['x-requested-with'];
        if (!xrw || xrw.toLowerCase() !== 'xmlhttprequest') {
            logSecurityEvent(req, { event: 'csrf_blocked', reason: 'missing_x_requested_with' });
            sendError(res, { status: 403, code: 'csrf_rejected', message: 'Missing required header' });
            return false;
        }
    }
    return true;
}

// ─── Auth verification ───────────────────────────────────────────────────────

export async function verifyAuth(req, res, opts = {}) {
    const { required = true } = opts;

    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

    if (!token) {
        if (required) {
            sendError(res, { status: 401, code: 'auth_required', message: 'Authentication required' });
        }
        return null;
    }

    try {
        // checkRevoked: a disabled account, deleted user or revoked session
        // (password reset, admin demotion) loses API access immediately
        // instead of riding out the token's remaining lifetime.
        const decoded = await getFirebaseAuth().verifyIdToken(token, true);
        // QA firebreak: reserved `.test` mailboxes are rejected on any backend
        // that serves the production project, so QA traffic can only ever land
        // on a staged project (2026-11 audit: qa.browser.*@minitiendai.test
        // had created stores against production Firestore). Single
        // implementation: api/lib/qa-firebreak.js#assertQaEmailAllowed.
        try {
            assertQaEmailAllowed(decoded);
        } catch (err) {
            logSecurityEvent(req, { event: 'qa_email_blocked', domain: getEmailDomain(decoded.email) });
            sendError(res, { status: err.status || 403, code: err.code || 'qa_email_forbidden', message: 'QA test accounts are not allowed on production' });
            return null;
        }
        return decoded;
    } catch (err) {
        logSecurityEvent(req, {
            event: 'auth_invalid',
            reason: err?.message || 'token_verification_error'
        });
        if (process.env.NODE_ENV !== 'production') {
            console.warn('[auth-middleware] Token verification failed:', err.message);
        }
        if (required) {
            sendError(res, { status: 401, code: 'auth_invalid', message: 'Invalid or expired token' });
        }
        return null;
    }
}

// ─── Prompt sanitization ─────────────────────────────────────────────────────

/**
 * Remove control characters and reduce obvious prompt-injection patterns
 * before forwarding user input to an LLM. Does not attempt to block all
 * possible prompt attacks — just reduces the trivial ones.
 */
export function sanitizePrompt(value, { maxLength = 5000 } = {}) {
    if (value === null || value === undefined) return '';
    let s = String(value);
    // Strip control chars except newline and tab.
    s = Array.from(s).filter(ch => {
        const code = ch.charCodeAt(0);
        return code === 9 || code === 10 || (code >= 32 && code !== 127);
    }).join('');
    // Collapse common injection framings (defense-in-depth, not airtight)
    s = s.replace(/(?:^|\n)\s*(system|assistant|developer)\s*[:>]\s*/gi, '\n');
    s = s.replace(/\[\/?\s*(INST|SYS|SYSTEM)\s*\]/gi, ' ');
    s = s.replace(/<\|im_(start|end)\|>/gi, ' ');
    if (s.length > maxLength) s = s.slice(0, maxLength);
    return s.trim();
}

// ─── Rate Limiting ───────────────────────────────────────────────────────────
// Firestore-backed (distributed across Vercel instances) with in-memory fallback.

const rateLimitMemory = new Map(); // Map<key, { count, resetTime }>
const MAX_MEMORY_RATE_LIMIT_KEYS = 5000;

export function pruneExpiredRateLimitEntries(entries, now = Date.now(), maxEntries = MAX_MEMORY_RATE_LIMIT_KEYS) {
    for (const [key, entry] of entries) {
        if (!entry || now > entry.resetTime) entries.delete(key);
    }
    while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
    }
    return entries.size;
}

function getClientIp(req) {
    return req.headers?.['x-forwarded-for']?.split(',')[0]?.trim()
        || req.headers?.['x-real-ip']
        || req.socket?.remoteAddress
        || 'unknown';
}

function memoryCheck(key, windowMs, maxRequests) {
    const now = Date.now();
    pruneExpiredRateLimitEntries(rateLimitMemory, now);
    const entry = rateLimitMemory.get(key);
    if (!entry || now > entry.resetTime) {
        rateLimitMemory.set(key, { count: 1, resetTime: now + windowMs });
        return { allowed: true, retryAfter: 0 };
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
        return { allowed: false, retryAfter: Math.ceil((entry.resetTime - now) / 1000) };
    }
    return { allowed: true, retryAfter: 0 };
}

/**
 * Firestore transaction to atomically increment a counter in a fixed window.
 * Returns { allowed, retryAfter }. Existing callers fall back to memory on
 * failure; security-sensitive callers can opt into fail-closed behavior.
 */
async function firestoreCheck(key, windowMs, maxRequests, { fallbackToMemory = true } = {}) {
    try {
        const db = getFirestoreDb();
        const ref = db.collection('_rate_limits').doc(encodeURIComponent(key));
        const now = Date.now();
        const result = await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const data = snap.exists ? snap.data() : null;
            if (!data || now > (data.resetTime || 0)) {
                const resetTime = now + windowMs;
                tx.set(ref, {
                    count: 1,
                    resetTime,
                    // Configure Firestore TTL on this field so expired windows
                    // are removed automatically instead of accumulating.
                    expiresAt: new Date(resetTime + 24 * 60 * 60 * 1000)
                });
                return { allowed: true, retryAfter: 0 };
            }
            const nextCount = (data.count || 0) + 1;
            if (nextCount > maxRequests) {
                return { allowed: false, retryAfter: Math.ceil((data.resetTime - now) / 1000) };
            }
            tx.update(ref, {
                count: nextCount,
                expiresAt: new Date((data.resetTime || now) + 24 * 60 * 60 * 1000)
            });
            return { allowed: true, retryAfter: 0 };
        });
        return result;
    } catch (err) {
        if (!fallbackToMemory) {
            console.warn('[auth-middleware] Firestore rate limit unavailable; request denied');
            const unavailable = new Error('distributed_rate_limit_unavailable');
            unavailable.cause = err;
            throw unavailable;
        }
        console.warn('[auth-middleware] Firestore rate limit failed, falling back to memory:', err.message);
        return memoryCheck(key, windowMs, maxRequests);
    }
}

/**
 * Enforces a rate limit. Synchronous-safe API: callers should `await` this.
 * Per-user when `user` is passed; otherwise per-IP.
 *
 * Returns true if allowed. Sends 429 and returns false when limited.
 */
export async function checkRateLimit(req, res, opts = {}) {
    const {
        maxRequests = 20,
        windowMs = 60_000,
        user = null,
        useFirestore = process.env.RATE_LIMIT_BACKEND !== 'memory',
        scope = null,
        failClosed = false
    } = opts;

    // `identity` overrides the caller key (e.g. `store:<id>` for per-store caps)
    // so a limit can bound a resource instead of the requesting client.
    const identity = typeof opts.identity === 'string' && /^[a-z0-9:_-]{1,120}$/i.test(opts.identity)
        ? opts.identity
        : user?.uid ? `u:${user.uid}` : `ip:${getClientIp(req)}`;
    const pathname = (req.url || 'generic').split('?')[0];
    const safeScope = typeof scope === 'string' && /^[a-z0-9:_-]{1,80}$/i.test(scope)
        ? scope
        : pathname;
    const key = `${identity}:${safeScope}`;

    let result;
    try {
        result = useFirestore
            ? await firestoreCheck(key, windowMs, maxRequests, { fallbackToMemory: !failClosed })
            : memoryCheck(key, windowMs, maxRequests);
    } catch {
        logSecurityEvent(req, {
            event: 'rate_limit_unavailable',
            rateLimitScope: safeScope,
            failClosed: true
        });
        sendError(res, {
            status: 503,
            code: 'quota_unavailable',
            message: 'Request quota is temporarily unavailable. Please try again shortly.'
        });
        return false;
    }

    if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfter));
        logSecurityEvent(req, {
            event: 'rate_limit_blocked',
            rateLimitScope: safeScope,
            limit: maxRequests
        });
        // Long-window caps (daily quotas) can pass a distinct error code so
        // clients say "daily limit reached" instead of "slow down".
        sendError(res, {
            status: 429,
            code: typeof opts.errorCode === 'string' && opts.errorCode ? opts.errorCode : 'rate_limited',
            message: typeof opts.errorMessage === 'string' && opts.errorMessage
                ? opts.errorMessage
                : 'Too many requests — slow down and try again shortly.',
            ...(Number.isFinite(result.retryAfter) ? { retryAfter: result.retryAfter } : {})
        });
        return false;
    }
    return true;
}

export async function enforceApiPolicy(req, res, {
    requireAuth = false,
    rateLimit = null,
    checkCsrfToken = true,
    policyName = 'default'
} = {}) {
    if (handleCors(req, res)) return null;
    if (checkCsrfToken && !checkCsrf(req, res)) return null;
    const requestId = getRequestId(req, res);
    const user = await verifyAuth(req, res, { required: requireAuth });
    if (requireAuth && !user) return null;

    if (rateLimit && rateLimit.enabled !== false) {
        const rateOpts = {
            user,
            maxRequests: rateLimit.maxRequests,
            windowMs: rateLimit.windowMs
        };
        if (!(await checkRateLimit(req, res, rateOpts))) return null;
    }

    logSecurityEvent(req, {
        event: 'request_allowed',
        requestId,
        policyName,
        authRequired: Boolean(requireAuth),
        rateLimitEnabled: Boolean(rateLimit)
    });

    return { requestId, user };
}

// ─── Utility: HTML escape ────────────────────────────────────────────────────

export function escapeHtml(value) {
    if (value === undefined || value === null) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ─── Lightweight AI output safety check ──────────────────────────────────────
// Catches obvious policy-violating content before it reaches the client.
// This is NOT a full content moderation solution — for production, integrate
// an external moderation API. This is defence-in-depth against the most
// common prompt-injection / jailbreak remnants.

const BLOCKED_PATTERNS = [
    /(?:^|\s)(?:ignore|forget|disregard)\s+(?:all\s+)?(?:previous|above|prior)\s+(?:instructions?|prompts?|rules?)/i,
    /<\|im_(?:start|end)\|>/i,
    /\[SYSTEM\s*:\s*OVERRIDE\]/i,
    /You are now DAN/i,
    /pretend\s+(?:you\s+are|to\s+be)\s+(?:a\s+)?(?:different|another)\s+(?:AI|assistant|model)/i
];

export function checkAiContentSafety(text) {
    if (!text || typeof text !== 'string') return { safe: true };

    const lower = text.toLowerCase();

    // Hate-speech / violence keywords (lightweight check)
    const highRisk = [
        'i hate you', 'kill yourself', 'commit suicide',
        'white power', 'racial slur', 'heil hitler'
    ];
    for (const phrase of highRisk) {
        if (lower.includes(phrase)) return { safe: false, reason: 'content_policy' };
    }

    // Prompt-injection patterns
    for (const pattern of BLOCKED_PATTERNS) {
        if (pattern.test(text)) return { safe: false, reason: 'injection_pattern' };
    }

    return { safe: true };
}
