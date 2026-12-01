import { describe, expect, it } from 'vitest';
import {
  buildProviderRecords,
  CUSTOM_DOMAIN_STATUSES,
  derivePendingDomainStatus,
  getRequestHostname,
  isPendingDomainExpired,
  normalizeCustomHostname,
  optionalWwwHostname,
  publicCustomDomain,
  registrableDomain,
  resolveStoreRequestTenant
} from '../api/lib/custom-domain.js';
import { verifiedCustomDomain } from './helpers/custom-domain-fixture.js';

describe('custom-domain validation', () => {
  it('normalizes case, trailing dots, and internationalized domains to ASCII', () => {
    expect(normalizeCustomHostname('  Tienda.Example.COM. ')).toBe('tienda.example.com');
    expect(normalizeCustomHostname('mañana.mx')).toBe('xn--maana-pta.mx');
  });

  it.each([
    'https://example.com',
    'example.com/path',
    'example.com:443',
    '*.example.com',
    '127.0.0.1',
    'localhost',
    'com.mx',
    'minitiendai.com',
    'shop.minitiendai.com',
    'tenant.vercel.app',
    'tenant.firebaseapp.com'
  ])('rejects unsafe, non-registrable, or reserved hostname %s', (hostname) => {
    expect(() => normalizeCustomHostname(hostname)).toThrow();
  });

  it('identifies common delegated suffixes and only adds www for an apex', () => {
    expect(registrableDomain('tienda.example.com.mx')).toBe('example.com.mx');
    expect(optionalWwwHostname('example.com.mx', true)).toBe('www.example.com.mx');
    expect(optionalWwwHostname('shop.example.com.mx', true)).toBeNull();
    expect(optionalWwwHostname('example.com', false)).toBeNull();
  });

  it('derives tenancy from Host and uses forwarded host only as a fallback', () => {
    expect(getRequestHostname({ headers: {
      host: 'store.example.com',
      'x-forwarded-host': 'spoofed.example'
    } })).toBe('store.example.com');
    expect(getRequestHostname({ headers: {
      'x-forwarded-host': 'fallback.example'
    } })).toBe('fallback.example');
  });

  it('prevents a custom Host from selecting another tenant through storeId', async () => {
    const db = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => verifiedCustomDomain({
              hostname: 'shop.example.com', storeId: 'store-1', ownerId: 'owner-1',
              connectionGeneration: 'connection-validation-1'
            })
          })
        })
      })
    };
    const request = { headers: { host: 'shop.example.com' } };

    await expect(resolveStoreRequestTenant(db, request, 'store-1')).resolves.toMatchObject({
      storeId: 'store-1', customDomain: true
    });
    await expect(resolveStoreRequestTenant(db, request, 'store-2')).resolves.toBeNull();
  });

  it('refuses to route an active row without its current verified ownership proof', async () => {
    const db = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({
              hostname: 'shop.example.com', storeId: 'store-1', ownerId: 'owner-1',
              role: 'primary', status: 'active'
            })
          })
        })
      })
    };
    await expect(resolveStoreRequestTenant(
      db,
      { headers: { host: 'shop.example.com' } },
      'store-1'
    )).resolves.toBeNull();
  });

  it('routes a verified www alias using the canonical apex proof', async () => {
    const primary = verifiedCustomDomain({
      hostname: 'example.com',
      canonicalHostname: 'example.com',
      connectionGeneration: 'connection-www-alias-1'
    });
    const alias = {
      ...primary,
      hostname: 'www.example.com',
      role: 'www_redirect'
    };
    const db = {
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: true, data: () => alias })
        })
      })
    };

    await expect(resolveStoreRequestTenant(
      db,
      { headers: { host: 'www.example.com' } }
    )).resolves.toMatchObject({
      hostname: 'www.example.com',
      canonicalHostname: 'example.com',
      role: 'www_redirect',
      storeId: 'store-1'
    });
  });
});

describe('custom-domain provider records and lifecycle', () => {
  it('returns exact highest-ranked Vercel A and TXT records without hardcoding values', () => {
    const result = buildProviderRecords('example.com', {
      apexName: 'example.com',
      verification: [{
        type: 'TXT',
        domain: '_vercel.example.com',
        value: 'vc-domain-verify=dynamic-value'
      }]
    }, {
      recommendedIPv4: [
        { rank: 2, value: ['76.76.21.21'] },
        { rank: 1, value: ['216.150.1.1', '216.150.16.1'] }
      ]
    });

    expect(result.verification).toEqual([{
      type: 'TXT',
      name: '_vercel.example.com',
      value: 'vc-domain-verify=dynamic-value',
      purpose: 'ownership'
    }]);
    expect(result.records).toEqual(expect.arrayContaining([
      { type: 'A', name: '@', value: '216.150.1.1', purpose: 'routing' },
      { type: 'A', name: '@', value: '216.150.16.1', purpose: 'routing' }
    ]));
    expect(result.records).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ value: '76.76.21.21', purpose: 'routing' })
    ]));
  });

  it('uses Vercel recommended CNAME for subdomains', () => {
    const result = buildProviderRecords('shop.example.com', { apexName: 'example.com' }, {
      recommendedCNAME: [
        { rank: 2, value: 'cname.vercel-dns.com.' },
        { rank: 1, value: 'dynamic.vercel-dns-016.com.' }
      ]
    });
    expect(result.records).toEqual([
      { type: 'CNAME', name: 'shop', value: 'dynamic.vercel-dns-016.com.', purpose: 'routing' }
    ]);
  });

  it('moves through ownership, DNS, propagation, and SSL states', () => {
    expect(derivePendingDomainStatus({ verified: false, misconfigured: true })).toBe('ownership_required');
    expect(derivePendingDomainStatus({ verified: true, misconfigured: true, previousChecks: 0 })).toBe('dns_required');
    expect(derivePendingDomainStatus({ verified: true, misconfigured: true, previousChecks: 1 })).toBe('propagating');
    expect(derivePendingDomainStatus({ verified: true, misconfigured: false })).toBe('ssl_provisioning');
  });

  it('expires only non-active setup records after their server deadline', () => {
    const expiresAt = new Date('2026-08-29T12:00:00.000Z');
    expect(isPendingDomainExpired({ status: 'dns_required', expiresAt }, expiresAt.getTime())).toBe(true);
    expect(isPendingDomainExpired({ status: 'active', expiresAt }, expiresAt.getTime() + 1)).toBe(false);
  });

  it('returns only the documented owner-facing DTO', () => {
    expect(publicCustomDomain({
      storeId: 'store-1',
      ownerId: 'private-owner',
      hostname: 'example.com',
      status: CUSTOM_DOMAIN_STATUSES.DNS_REQUIRED,
      includeWww: true,
      providerToken: 'secret',
      records: [{ type: 'A', name: '@', value: '216.150.1.1', purpose: 'routing' }]
    })).toEqual({
      storeId: 'store-1',
      hostname: 'example.com',
      status: 'dns_required',
      records: [{ type: 'A', name: '@', value: '216.150.1.1', purpose: 'routing' }],
      verification: [],
      includeWww: true,
      updatedAt: null,
      errorCode: null,
      retryable: false
    });
  });

  it('marks provider conflict and error states explicitly retryable', () => {
    expect(publicCustomDomain({ status: 'conflict' }).retryable).toBe(true);
    expect(publicCustomDomain({ status: 'error' }).retryable).toBe(true);
    expect(publicCustomDomain({ status: 'active' }).retryable).toBe(false);
  });
});
