import { resolve4, resolve6 } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';

const DNS_TIMEOUT_MS = 5000;
const PROBE_TIMEOUT_MS = 10000;

function boundedDeadline(deadline, budgetMs) {
  const budgetDeadline = Date.now() + Math.max(1, Number(budgetMs) || 1);
  const requestedDeadline = Number(deadline);
  return Number.isFinite(requestedDeadline)
    ? Math.min(requestedDeadline, budgetDeadline)
    : budgetDeadline;
}

async function settleBefore(factory, deadline, fallback) {
  const remaining = Math.floor(Number(deadline) - Date.now());
  if (!Number.isFinite(remaining) || remaining <= 0) return fallback;

  let timeout;
  try {
    return await Promise.race([
      Promise.resolve().then(factory),
      new Promise((resolve) => {
        timeout = setTimeout(() => resolve(fallback), remaining);
        timeout.unref?.();
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function privateIpv4(address) {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b] = octets;
  return a === 0
    || a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || a >= 224;
}

function privateIpv6(address) {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || /^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    return isIP(mapped) !== 4 || privateIpv4(mapped);
  }
  return false;
}

export function isPublicIpAddress(address) {
  const version = isIP(address);
  if (version === 4) return !privateIpv4(address);
  if (version === 6) return !privateIpv6(address);
  return false;
}

export async function resolvePublicAddresses(
  hostname,
  resolver = { resolve4, resolve6 },
  { deadline } = {}
) {
  const resolutionDeadline = boundedDeadline(deadline, DNS_TIMEOUT_MS);
  const [ipv4, ipv6] = await settleBefore(() => Promise.all([
    resolver.resolve4(hostname).catch(() => []),
    resolver.resolve6(hostname).catch(() => [])
  ]), resolutionDeadline, [[], []]);
  const addresses = [...ipv4, ...ipv6];
  if (addresses.length === 0 || addresses.some((address) => !isPublicIpAddress(address))) return [];
  return addresses;
}

export function requestPinnedHttpsIdentity({ hostname, address, storeId, timeoutMs = 5000 }, requestImpl = httpsRequest) {
  return new Promise((resolve) => {
    const family = isIP(address);
    if (!family || !isPublicIpAddress(address)) return resolve(false);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = requestImpl({
      protocol: 'https:',
      hostname,
      servername: hostname,
      port: 443,
      method: 'GET',
      path: '/api/storefront?domainProbe=1',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MiniTiendAI-Domain-Probe/1.0'
      },
      timeout: timeoutMs,
      // Pin the socket to the address that passed the public-IP check. This
      // closes the DNS-rebinding gap between validation and the HTTPS request
      // while TLS still verifies the customer hostname through `servername`.
      lookup(_requestedHostname, options, callback) {
        if (options?.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      }
    }, (response) => {
      const identity = Array.isArray(response.headers?.['x-minitiendai-store-id'])
        ? response.headers['x-minitiendai-store-id'][0]
        : response.headers?.['x-minitiendai-store-id'];
      const healthy = Number(response.statusCode) >= 200
        && Number(response.statusCode) < 300
        && identity === storeId;
      response.resume?.();
      finish(healthy);
    });
    request.once?.('timeout', () => request.destroy?.(new Error('domain_probe_timeout')));
    request.once?.('error', () => finish(false));
    request.end?.();
  });
}

export async function probeCustomDomain(hostname, storeId, {
  resolver,
  timeoutMs = 5000,
  requestImpl = requestPinnedHttpsIdentity,
  maxAddresses = 4,
  totalTimeoutMs = PROBE_TIMEOUT_MS,
  deadline
} = {}) {
  const probeDeadline = boundedDeadline(deadline, totalTimeoutMs);
  const addresses = await resolvePublicAddresses(hostname, resolver, { deadline: probeDeadline });
  if (addresses.length === 0) return false;

  // Probe a bounded set concurrently so one dead IPv6/IPv4 endpoint cannot
  // multiply the entire serverless deadline. Every socket remains DNS-pinned
  // and independently TLS-verifies the requested hostname.
  const results = await Promise.all(addresses.slice(0, Math.max(1, Math.min(maxAddresses, 4))).map(async (address) => {
    try {
      const remaining = Math.max(1, Math.floor(probeDeadline - Date.now()));
      return await settleBefore(
        () => requestImpl({
          hostname,
          address,
          storeId,
          timeoutMs: Math.min(timeoutMs, remaining)
        }),
        probeDeadline,
        false
      );
    } catch {
      return false;
    }
  }));
  return results.some(Boolean);
}
