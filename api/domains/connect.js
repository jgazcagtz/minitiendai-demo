import {
  checkCsrf,
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';
import { requirePremiumStore } from '../lib/premium.js';
import {
  connectCustomDomain,
  customDomainErrorResponse,
  customDomainResponse,
  disconnectCustomDomain
} from '../lib/custom-domain-service.js';

function featureEnabled() {
  return String(process.env.CUSTOM_DOMAINS_ENABLED || '').toLowerCase() === 'true';
}

function bodyValue(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'POST, DELETE, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Origin, Host, Authorization');

  if (!['POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'POST, DELETE, OPTIONS');
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }
  if (!checkCsrf(req, res)) return;

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, {
    maxRequests: req.method === 'POST' ? 6 : 10,
    windowMs: 60_000,
    user
  }))) return;

  // A rollout kill switch may stop new provider mutations, but it must never
  // strand an owner who needs to remove an existing assignment.
  if (req.method === 'POST' && !featureEnabled()) {
    return sendError(res, {
      status: 503,
      code: 'custom_domains_disabled',
      message: 'Custom-domain connections are not enabled yet',
      requestId
    });
  }

  const body = bodyValue(req);
  try {
    const db = getFirestoreDb();
    if (req.method === 'POST') {
      // W3: connecting a custom domain is a Premium capability. Disconnecting
      // stays open for everyone — removing an assignment is always safe.
      const gate = await requirePremiumStore(res, {
        storeId: body.storeId,
        ownerId: user.uid,
        requestId,
        db
      });
      if (!gate) return;
    }
    const domain = req.method === 'POST'
      ? await connectCustomDomain(db, {
          userId: user.uid,
          storeId: body.storeId,
          hostname: body.hostname,
          includeWww: body.includeWww !== false,
          idempotencyKey: body.idempotencyKey
        })
      : await disconnectCustomDomain(db, {
          userId: user.uid,
          storeId: body.storeId,
          hostname: body.hostname,
          idempotencyKey: body.idempotencyKey
        });
    return sendOk(res, { domain: customDomainResponse(domain) });
  } catch (error) {
    const safeError = customDomainErrorResponse(error);
    if (safeError.status >= 500) console.error('[domains/connect]', error);
    return sendError(res, {
      status: safeError.status,
      code: safeError.code,
      message: safeError.message,
      requestId
    });
  }
}
