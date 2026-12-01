import { currentOwnershipProof } from './custom-domain-ownership-state.js';

export const CUSTOM_DOMAIN_STATUSES = Object.freeze({
  PROVISIONING: 'provisioning',
  OWNERSHIP_REQUIRED: 'ownership_required',
  DNS_REQUIRED: 'dns_required',
  PROPAGATING: 'propagating',
  SSL_PROVISIONING: 'ssl_provisioning',
  ACTIVE: 'active',
  CONFLICT: 'conflict',
  ERROR: 'error',
  DISCONNECTING: 'disconnecting',
  DISCONNECTED: 'disconnected',
  EXPIRED: 'expired'
});

export const CUSTOM_DOMAIN_PENDING_TTL_MS = 72 * 60 * 60 * 1000;

const TERMINAL_STATUSES = new Set([
  CUSTOM_DOMAIN_STATUSES.DISCONNECTED,
  CUSTOM_DOMAIN_STATUSES.EXPIRED
]);

const PLATFORM_HOSTS = new Set([
  'minitiendai.com',
  'www.minitiendai.com',
  // Dashboard/app host: /api/robots and /api/sitemap on it must keep serving
  // the platform sitemap origin, never attempt custom-domain resolution.
  'app.minitiendai.com',
  'ministoreai.vercel.app'
]);

const RESERVED_SUFFIXES = Object.freeze([
  'minitiendai.com',
  'vercel.app',
  'firebaseapp.com',
  'web.app'
]);

// A deliberately small, conservative list covering MiniTienda's primary
// markets and the most common delegated public suffixes. It prevents accepting
// a suffix such as `com.mx` as a customer-owned registrable domain without
// adding a large runtime dependency. Vercel performs the authoritative domain
// validation as a second boundary.
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  'ac.uk', 'co.uk', 'gov.uk', 'ltd.uk', 'me.uk', 'net.uk', 'org.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'edu.au',
  'com.br', 'net.br', 'org.br',
  'com.mx', 'net.mx', 'org.mx', 'edu.mx', 'gob.mx',
  'com.ar', 'net.ar', 'org.ar',
  'com.co', 'net.co', 'nom.co', 'org.co',
  'co.nz', 'net.nz', 'org.nz',
  'co.jp', 'ne.jp', 'or.jp',
  'co.kr', 'ne.kr', 'or.kr',
  'com.sg', 'net.sg', 'org.sg',
  'com.tr', 'net.tr', 'org.tr',
  'com.pe', 'net.pe', 'org.pe',
  'com.ve', 'net.ve', 'org.ve',
  'com.ec', 'net.ec', 'org.ec',
  'com.uy', 'net.uy', 'org.uy'
]);
const COMMON_CCTLD_SECOND_LEVELS = new Set([
  'ac', 'co', 'com', 'edu', 'gov', 'gob', 'mil', 'net', 'nom', 'org'
]);

const RECORD_TYPES = new Set(['A', 'AAAA', 'CNAME', 'TXT']);

export class CustomDomainError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'CustomDomainError';
    this.status = status;
    this.code = code;
  }
}

function fail(code, message) {
  throw new CustomDomainError(400, code, message);
}

function stripPort(host) {
  const value = String(host || '').trim().toLowerCase();
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end === -1 ? value : value.slice(1, end);
  }
  return value.replace(/:\d+$/, '');
}

export function getRequestHostname(request) {
  const headers = request?.headers;
  const direct = typeof headers?.get === 'function' ? headers.get('host') : headers?.host;
  const forwarded = typeof headers?.get === 'function'
    ? headers.get('x-forwarded-host')
    : headers?.['x-forwarded-host'];
  // Tenancy is derived from the concrete Host header. x-forwarded-host is a
  // compatibility fallback only for runtimes that omit Host entirely.
  const host = direct || forwarded;
  return stripPort(String(host || '').split(',')[0]);
}

export function isPlatformHostname(hostname) {
  const value = stripPort(hostname);
  return PLATFORM_HOSTS.has(value)
    || value.endsWith('.minitiendai.com')
    || value.endsWith('.vercel.app')
    || value === 'localhost'
    || value === '127.0.0.1';
}

function isReservedHostname(hostname) {
  if (['localhost', 'local', 'internal', 'invalid', 'test', 'example'].includes(hostname)) return true;
  return RESERVED_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

function validateLabels(hostname) {
  const labels = hostname.split('.');
  if (labels.length < 2) fail('domain_not_registrable', 'Enter a registrable domain name');
  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
      fail('invalid_domain', 'Enter a valid domain name');
    }
  }
  if (!/^[a-z][a-z0-9-]{1,62}$/i.test(labels.at(-1))) {
    fail('invalid_domain', 'Enter a valid public domain name');
  }
  if (isDelegatedPublicSuffix(hostname)) {
    fail('domain_not_registrable', 'Enter a domain below the public suffix');
  }
}

function isDelegatedPublicSuffix(hostname) {
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(hostname)) return true;
  const labels = hostname.split('.');
  return labels.length === 2
    && labels[1].length === 2
    && COMMON_CCTLD_SECOND_LEVELS.has(labels[0]);
}

function toAsciiHostname(hostname) {
  try {
    return new URL(`http://${hostname}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isIpv4(value) {
  const octets = String(value || '').split('.');
  return octets.length === 4 && octets.every((octet) => {
    if (!/^\d{1,3}$/.test(octet)) return false;
    const number = Number(octet);
    return number >= 0 && number <= 255;
  });
}

export function normalizeCustomHostname(value) {
  if (typeof value !== 'string') fail('invalid_domain', 'Domain is required');
  const input = value.trim().toLowerCase();
  if (!input || input.length > 253) fail('invalid_domain', 'Enter a valid domain name');
  if (
    input.includes('://')
    || /[/?#@\\]/.test(input)
    || input.includes('*')
    || input.includes(':')
    || input.startsWith('.')
  ) {
    fail('invalid_domain', 'Enter only the hostname, without a URL, path, port, or wildcard');
  }

  const withoutTrailingDot = input.endsWith('.') ? input.slice(0, -1) : input;
  const ascii = toAsciiHostname(withoutTrailingDot);
  if (!ascii || ascii.length > 253 || isIpv4(ascii)) fail('invalid_domain', 'Enter a valid public domain name');
  validateLabels(ascii);
  if (isReservedHostname(ascii)) fail('reserved_domain', 'This hostname is reserved and cannot be connected');
  return ascii;
}

export function registrableDomain(hostname) {
  const normalized = normalizeCustomHostname(hostname);
  const labels = normalized.split('.');
  const suffix = labels.slice(-2).join('.');
  if (isDelegatedPublicSuffix(suffix) && labels.length >= 3) {
    return labels.slice(-3).join('.');
  }
  return labels.slice(-2).join('.');
}

export function isApexHostname(hostname) {
  return normalizeCustomHostname(hostname) === registrableDomain(hostname);
}

export function optionalWwwHostname(hostname, includeWww) {
  const normalized = normalizeCustomHostname(hostname);
  return includeWww && isApexHostname(normalized) ? `www.${normalized}` : null;
}

export function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isPendingDomainExpired(domain, now = Date.now()) {
  if (!domain || domain.status === CUSTOM_DOMAIN_STATUSES.ACTIVE || TERMINAL_STATUSES.has(domain.status)) {
    return false;
  }
  const expiry = timestampMillis(domain.expiresAt);
  return expiry > 0 && now >= expiry;
}

export function storeOwnerId(store) {
  const userId = typeof store?.userId === 'string' ? store.userId.trim() : '';
  if (userId) return userId;
  return typeof store?.ownerId === 'string' ? store.ownerId.trim() : '';
}

function cleanRecordType(value) {
  const type = String(value || '').trim().toUpperCase();
  return RECORD_TYPES.has(type) ? type : '';
}

function cleanRecordValue(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 2048 || Array.from(text).some((character) => character.charCodeAt(0) < 32)) return '';
  return text;
}

function recordName(hostname, apexName) {
  if (hostname === apexName) return '@';
  const suffix = `.${apexName}`;
  return hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : hostname;
}

export function sanitizeVerificationRecords(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap((entry) => {
    const type = cleanRecordType(entry?.type);
    const name = cleanRecordValue(entry?.domain || entry?.name);
    const recordValue = cleanRecordValue(entry?.value);
    if (!type || !name || !recordValue) return [];
    return [{
      type,
      name,
      value: recordValue,
      purpose: 'ownership'
    }];
  });
}

function bestRanked(value) {
  if (!Array.isArray(value)) return null;
  return [...value]
    .filter((entry) => Number.isFinite(Number(entry?.rank)))
    .sort((a, b) => Number(a.rank) - Number(b.rank))[0] || null;
}

export function buildProviderRecords(hostname, projectDomain = {}, config = {}) {
  const normalized = normalizeCustomHostname(hostname);
  const apexName = typeof projectDomain?.apexName === 'string'
    ? projectDomain.apexName.trim().toLowerCase()
    : registrableDomain(normalized);
  const verification = sanitizeVerificationRecords(projectDomain?.verification);
  const routingName = recordName(normalized, apexName);
  const routing = [];

  if (normalized === apexName) {
    const recommended = bestRanked(config?.recommendedIPv4);
    const values = Array.isArray(recommended?.value) ? recommended.value : [];
    for (const value of values.slice(0, 4)) {
      const cleanValue = cleanRecordValue(value);
      if (cleanValue && isIpv4(cleanValue)) {
        routing.push({ type: 'A', name: routingName, value: cleanValue, purpose: 'routing' });
      }
    }
  } else {
    const recommended = bestRanked(config?.recommendedCNAME);
    const cleanValue = cleanRecordValue(recommended?.value);
    if (cleanValue) routing.push({ type: 'CNAME', name: routingName, value: cleanValue, purpose: 'routing' });
  }

  return { verification, records: [...verification, ...routing] };
}

export function derivePendingDomainStatus({ verified, misconfigured, previousChecks = 0 }) {
  if (verified === false) return CUSTOM_DOMAIN_STATUSES.OWNERSHIP_REQUIRED;
  if (misconfigured !== false) {
    return previousChecks > 0 ? CUSTOM_DOMAIN_STATUSES.PROPAGATING : CUSTOM_DOMAIN_STATUSES.DNS_REQUIRED;
  }
  return CUSTOM_DOMAIN_STATUSES.SSL_PROVISIONING;
}

function isoTimestamp(value) {
  const millis = timestampMillis(value);
  return millis ? new Date(millis).toISOString() : null;
}

export function publicCustomDomain(domain = {}) {
  const retryable = domain.retryable === true
    || domain.status === CUSTOM_DOMAIN_STATUSES.CONFLICT
    || domain.status === CUSTOM_DOMAIN_STATUSES.ERROR;
  return {
    storeId: String(domain.storeId || ''),
    hostname: String(domain.hostname || ''),
    status: String(domain.status || CUSTOM_DOMAIN_STATUSES.ERROR),
    records: Array.isArray(domain.records) ? domain.records.map((record) => ({
      type: String(record.type || ''),
      name: String(record.name || ''),
      value: String(record.value || ''),
      purpose: String(record.purpose || 'routing')
    })) : [],
    verification: Array.isArray(domain.verification) ? domain.verification.map((record) => ({
      type: String(record.type || ''),
      name: String(record.name || ''),
      value: String(record.value || ''),
      purpose: 'ownership'
    })) : [],
    includeWww: domain.includeWww === true,
    updatedAt: isoTimestamp(domain.updatedAt),
    errorCode: typeof domain.errorCode === 'string' ? domain.errorCode : null,
    retryable
  };
}

export function hasVerifiedCustomDomainOwnership(domain) {
  return Boolean(
    currentOwnershipProof(domain)
    && domain.ownershipProofVerified === true
    && timestampMillis(domain.ownershipProofVerifiedAt) > 0
  );
}

export async function resolveCustomDomain(db, hostname, { allowSslProvisioning = false } = {}) {
  let normalized;
  try {
    normalized = normalizeCustomHostname(hostname);
  } catch {
    return null;
  }
  const snapshot = await db.collection('custom_domains').doc(normalized).get();
  if (!snapshot.exists) return null;
  const domain = snapshot.data() || {};
  const allowedStatus = domain.status === CUSTOM_DOMAIN_STATUSES.ACTIVE
    || (allowSslProvisioning && domain.status === CUSTOM_DOMAIN_STATUSES.SSL_PROVISIONING);
  const allowed = allowedStatus && hasVerifiedCustomDomainOwnership(domain);
  if (!allowed || !domain.storeId || !domain.ownerId) return null;
  return {
    hostname: normalized,
    storeId: domain.storeId,
    ownerId: domain.ownerId,
    role: domain.role === 'www_redirect' ? 'www_redirect' : 'primary',
    canonicalHostname: domain.canonicalHostname || normalized,
    status: domain.status
  };
}

export async function resolveStoreRequestTenant(db, request, requestedStoreId = '') {
  const hostname = getRequestHostname(request);
  const submittedStoreId = typeof requestedStoreId === 'string' ? requestedStoreId.trim() : '';
  if (!hostname || isPlatformHostname(hostname)) {
    return {
      storeId: submittedStoreId,
      hostname: hostname || '',
      customDomain: false,
      role: 'platform'
    };
  }

  const domain = await resolveCustomDomain(db, hostname);
  if (!domain || (submittedStoreId && submittedStoreId !== domain.storeId)) return null;
  return {
    storeId: domain.storeId,
    hostname: domain.hostname,
    canonicalHostname: domain.canonicalHostname,
    customDomain: true,
    role: domain.role
  };
}
