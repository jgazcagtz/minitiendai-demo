/**
 * Parse request URLs without touching Vercel's lazy `req.query` getter, which
 * invokes Node's deprecated legacy URL parser in the serverless runtime.
 */
export function getRequestUrl(req) {
  const host = req?.headers?.host || 'minitiendai.com';
  return new URL(req?.url || '/', `https://${host}`);
}

export function isStreamRequested(req, bodyValue) {
  return bodyValue === true
    || bodyValue === '1'
    || getRequestUrl(req).searchParams.get('stream') === '1';
}
