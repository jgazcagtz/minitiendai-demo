import { checkRateLimit, getFirestoreDb, getRequestId, handleCors, sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';
import { collectStoreReport } from '../lib/store-report.js';
import { getRequestUrl } from '../lib/request-url.js';

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return sendError(res, { status: 405, code: 'method_not_allowed', requestId });
  const user = await verifyAuth(req, res, { required: true });
  if (!user || !(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60000, user }))) return;
  try {
    const params = getRequestUrl(req).searchParams;
    const options = Object.fromEntries(['storeId', 'start', 'end', 'timeZone']
      .filter(key => params.has(key)).map(key => [key, params.get(key)]));
    return sendOk(res, { report: await collectStoreReport(getFirestoreDb(), user, options) });
  }
  catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('[store-report]', { requestId, code: error.code || 'unknown' });
    return sendError(res, { status, code: error.code || 'report_failed',
      message: status < 500 ? error.message : 'No se pudo cargar el informe completo. Intenta de nuevo.', requestId });
  }
}
