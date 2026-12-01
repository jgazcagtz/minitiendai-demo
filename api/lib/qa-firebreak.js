// api/lib/qa-firebreak.js
// Server-side half of the QA firebreak. The predicate lives in
// js/qa-firebreak.js (shared with the browser); this module adds the
// runtime-side decision of whether the current API instance serves the
// production Firebase project. Fail-closed: an instance that cannot prove
// it is staged (explicit staging project identity) is treated as production.
import '../../js/qa-firebreak.js';

const shared = globalThis.MiniTiendAIQaFirebreak;

export const PRODUCTION_FIREBASE_PROJECT = shared.PRODUCTION_FIREBASE_PROJECT;
export const getEmailDomain = shared.getEmailDomain;
export const isReservedTestEmail = shared.isReservedTestEmail;
export const shouldBlockQaEmail = shared.shouldBlockQaEmail;

function serviceAccountProject(rawValue) {
  if (!rawValue) return '';
  try {
    return String(JSON.parse(rawValue)?.project_id ?? '').trim().toLowerCase();
  } catch {
    return '';
  }
}

/**
 * True when this backend serves production data. VERCEL_ENV=production or a
 * project identity that is missing (default = production) or literally the
 * production project. Staging deployments identify themselves through
 * FIREBASE_SERVICE_ACCOUNT / FIREBASE_PROJECT_ID env vars.
 */
export function isProductionBackend(env = process.env) {
  if (String(env.VERCEL_ENV || '').trim().toLowerCase() === 'production') return true;
  const project = serviceAccountProject(env.FIREBASE_SERVICE_ACCOUNT) ||
    String(env.FIREBASE_PROJECT_ID || '').trim().toLowerCase();
  return !project || project === PRODUCTION_FIREBASE_PROJECT;
}

/**
 * Throws a 403 qa_email_forbidden when a decoded auth token belongs to a
 * reserved `.test` mailbox on a production backend.
 */
export function assertQaEmailAllowed(decodedUser, env = process.env) {
  const email = String(decodedUser?.email ?? '');
  if (!isReservedTestEmail(email) || !isProductionBackend(env)) return;
  const error = new Error('QA test accounts are not allowed on production.');
  error.code = 'qa_email_forbidden';
  error.status = 403;
  throw error;
}
