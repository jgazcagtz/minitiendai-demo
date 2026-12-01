// Shared, drift-proof base for suites that need to stub api/lib/auth-middleware.
//
// Audit W6-3 (2026-11-20): 37 suites hand-copied this module's surface and the
// copies drifted from the source (sanitizePrompt had degraded to maxLength 500
// vs the real 5000). This helper spreads the REAL module and overrides only
// what each suite genuinely needs (db access, auth identity, request ids).
// Everything else — sanitizePrompt, sendError/sendOk envelopes, escapeHtml,
// checkAiContentSafety — stays the real implementation, so hand-copied mocks
// can no longer silently diverge.
//
// Usage inside a suite:
//
//   const state = vi.hoisted(() => ({ db: null }));
//   vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
//     const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
//     return buildAuthMiddlewareMock(await importOriginal(), {
//       FieldValue: { increment: (v) => ({ increment: v }), serverTimestamp: () => 'ts' },
//       getFirestoreDb: () => state.db
//     });
//   });

// Deterministic stubs every suite wants: no CORS short-circuit, CSRF trusted,
// anonymous caller, rate limiter always green. Overridden by tests that assert
// on them (e.g. verifyAuth: vi.fn() to control the caller per test).
export const AUTH_MIDDLEWARE_STUB_DEFAULTS = {
  handleCors: () => false,
  checkCsrf: () => true,
  verifyAuth: async () => null,
  checkRateLimit: async () => true
};

export function buildAuthMiddlewareMock(realModule, overrides = {}) {
  return {
    ...realModule,
    ...AUTH_MIDDLEWARE_STUB_DEFAULTS,
    ...overrides
  };
}
