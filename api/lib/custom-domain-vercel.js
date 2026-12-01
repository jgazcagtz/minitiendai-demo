const API_ORIGIN = 'https://api.vercel.com';
const REQUEST_TIMEOUT_MS = 8000;

function remainingRequestTime(deadline) {
  const numericDeadline = Number(deadline);
  if (!Number.isFinite(numericDeadline)) return REQUEST_TIMEOUT_MS;
  return Math.max(1, Math.min(REQUEST_TIMEOUT_MS, Math.floor(numericDeadline - Date.now())));
}

function requestSignal(parentSignal, deadline) {
  const timeoutSignal = globalThis.AbortSignal.timeout(remainingRequestTime(deadline));
  if (!parentSignal) return timeoutSignal;
  return typeof globalThis.AbortSignal.any === 'function'
    ? globalThis.AbortSignal.any([parentSignal, timeoutSignal])
    : parentSignal;
}

export class VercelDomainError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'VercelDomainError';
    this.status = status;
    this.code = code;
    this.retryable = status === 429 || status >= 500;
    this.details = details;
  }
}

function requiredEnv(env, name) {
  const value = String(env?.[name] || '').trim();
  if (!value) {
    throw new VercelDomainError(503, 'domain_provider_not_configured', 'Custom domains are not configured');
  }
  return value;
}

function safeProviderCode(value, fallback = 'provider_error') {
  const code = String(value || '').trim().toLowerCase();
  return /^[a-z0-9_-]{1,80}$/.test(code) ? code : fallback;
}

async function responsePayload(response) {
  const contentType = response.headers?.get?.('content-type') || '';
  if (!contentType.includes('json')) return {};
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function encodePath(value) {
  return encodeURIComponent(String(value || ''));
}

export function createVercelDomainClient({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const token = requiredEnv(env, 'VERCEL_TOKEN');
  const projectId = requiredEnv(env, 'VERCEL_PROJECT_ID');
  const teamId = String(env?.VERCEL_TEAM_ID || env?.VERCEL_ORG_ID || '').trim();
  if (typeof fetchImpl !== 'function') {
    throw new VercelDomainError(503, 'domain_provider_unavailable', 'Custom-domain provider is unavailable');
  }

  async function request(pathname, {
    method = 'GET',
    body,
    allowNotFound = false,
    signal,
    deadline
  } = {}) {
    const url = new URL(pathname, API_ORIGIN);
    if (teamId) url.searchParams.set('teamId', teamId);
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        redirect: 'manual',
        signal: requestSignal(signal, deadline)
      });
    } catch (error) {
      throw new VercelDomainError(503, 'domain_provider_unavailable', 'Custom-domain provider is unavailable', {
        cause: error?.name || 'network_error'
      });
    }

    const payload = await responsePayload(response);
    if (allowNotFound && response.status === 404) return null;
    if (!response.ok) {
      const providerError = payload?.error || {};
      const providerCode = safeProviderCode(providerError.code, `provider_http_${response.status}`);
      const publicCode = providerCode === 'custom_domain_needs_upgrade'
        ? 'domain_plan_upgrade_required'
        : providerCode;
      throw new VercelDomainError(
        response.status,
        publicCode,
        response.status === 429
          ? 'Domain provider is busy. Try again shortly.'
          : 'The domain provider could not complete the request.',
        { providerCode }
      );
    }
    return payload;
  }

  const projectBase = `/v10/projects/${encodePath(projectId)}/domains`;
  const projectDomainBase = `/v9/projects/${encodePath(projectId)}/domains`;

  return Object.freeze({
    projectId,
    async add(hostname, { redirect = null, signal, deadline } = {}) {
      const body = { name: hostname };
      if (redirect) {
        body.redirect = redirect;
        body.redirectStatusCode = 308;
      }
      // Deliberately never sends `force`; a domain assigned elsewhere must be
      // resolved by its owner instead of being silently taken over.
      return request(projectBase, { method: 'POST', body, signal, deadline });
    },
    get(hostname, { signal, deadline } = {}) {
      return request(`${projectDomainBase}/${encodePath(hostname)}`, { allowNotFound: true, signal, deadline });
    },
    verify(hostname, { signal, deadline } = {}) {
      return request(`${projectDomainBase}/${encodePath(hostname)}/verify`, { method: 'POST', signal, deadline });
    },
    config(hostname, { signal, deadline } = {}) {
      const path = `/v6/domains/${encodePath(hostname)}/config`;
      return request(path, { signal, deadline });
    },
    remove(hostname, { signal, deadline } = {}) {
      return request(`${projectDomainBase}/${encodePath(hostname)}`, {
        method: 'DELETE',
        allowNotFound: true,
        signal,
        deadline
      });
    }
  });
}

export function isVercelConflict(error) {
  if (!(error instanceof VercelDomainError)) return false;
  return error.status === 409
    || ['conflict', 'domain_already_in_use', 'domain_taken', 'domain_owned_by_another_team'].includes(error.code);
}

export function isVercelAlreadyAdded(error) {
  return error instanceof VercelDomainError && error.code === 'not_modified';
}
