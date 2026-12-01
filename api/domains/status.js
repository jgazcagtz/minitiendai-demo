import {
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';
import { getRequestUrl } from '../lib/request-url.js';
import {
  customDomainErrorResponse,
  customDomainResponse,
  getCustomDomainStatus
} from '../lib/custom-domain-service.js';

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Origin, Host, Authorization');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;
  const url = getRequestUrl(req);
  try {
    const domain = await getCustomDomainStatus(getFirestoreDb(), {
      userId: user.uid,
      hostname: url.searchParams.get('hostname') || '',
      storeId: url.searchParams.get('storeId') || ''
    });
    return sendOk(res, { domain: customDomainResponse(domain) });
  } catch (error) {
    const safeError = customDomainErrorResponse(error);
    if (safeError.status >= 500) console.error('[domains/status]', error);
    return sendError(res, {
      status: safeError.status,
      code: safeError.code,
      message: safeError.message,
      requestId
    });
  }
}
