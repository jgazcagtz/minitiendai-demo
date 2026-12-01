import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectCustomDomain,
  disconnectCustomDomain,
  getCustomDomainStatus,
  reserveCustomDomain
} from '../api/lib/custom-domain-service.js';
import { createCustomDomainOwnershipProof } from '../api/lib/custom-domain-ownership.js';
import { VercelDomainError } from '../api/lib/custom-domain-vercel.js';

function createMemoryDb(seed = {}) {
  const collections = new Map();
  let sequence = 0;

  for (const [name, values] of Object.entries(seed)) {
    collections.set(name, new Map(Object.entries(values)));
  }

  function mapFor(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function snapshot(ref) {
    const value = mapFor(ref.collectionName).get(ref.id);
    return {
      id: ref.id,
      exists: value !== undefined,
      data: () => value
    };
  }

  function querySnapshot(collectionName, field, op, value, limitCount) {
    const docs = [...mapFor(collectionName).entries()]
      .filter(([, data]) => op === '==' && data && data[field] === value)
      .slice(0, limitCount)
      .map(([id, data]) => ({ id, exists: true, data: () => data }));
    return { docs, empty: docs.length === 0, size: docs.length };
  }

  function ref(collectionName, id) {
    return {
      collectionName,
      id,
      async get() {
        return snapshot(this);
      },
      async set(value, options) {
        const current = mapFor(collectionName).get(id) || {};
        mapFor(collectionName).set(id, options?.merge ? { ...current, ...value } : { ...value });
      }
    };
  }

  const db = {
    data: collections,
    collection(name) {
      const collectionRef = {
        doc(id = `auto-${++sequence}`) {
          return ref(name, id);
        },
        where(field, op, value) {
          return {
            collectionName: name,
            __query: [field, op, value],
            limit(limitCount) {
              return {
                collectionName: name,
                __query: [field, op, value, limitCount],
                async get() {
                  return querySnapshot(name, field, op, value, limitCount);
                }
              };
            }
          };
        }
      };
      return collectionRef;
    },
    async runTransaction(callback) {
      const transaction = {
        get: async (target) => (target && target.__query
          ? querySnapshot(target.collectionName, target.__query[0], target.__query[1], target.__query[2], target.__query[3] ?? 100)
          : snapshot(target)),
        set(target, value, options) {
          const current = mapFor(target.collectionName).get(target.id) || {};
          mapFor(target.collectionName).set(
            target.id,
            options?.merge ? { ...current, ...value } : { ...value }
          );
        }
      };
      return callback(transaction);
    }
  };
  return db;
}

function providerState(hostname) {
  const apex = hostname.startsWith('www.') ? hostname.slice(4) : hostname;
  return {
    name: hostname,
    apexName: apex,
    verified: true,
    verification: []
  };
}

function provider() {
  return {
    add: vi.fn(async (hostname) => providerState(hostname)),
    get: vi.fn(async (hostname) => providerState(hostname)),
    verify: vi.fn(async (hostname) => providerState(hostname)),
    config: vi.fn(async (hostname) => hostname.startsWith('www.') ? {
      misconfigured: false,
      configuredBy: 'CNAME',
      recommendedCNAME: [{ rank: 1, value: 'dynamic-cname.vercel-dns-016.com.' }]
    } : {
      misconfigured: false,
      configuredBy: 'A',
      recommendedIPv4: [{ rank: 1, value: ['216.150.1.1', '216.150.16.1'] }]
    }),
    remove: vi.fn(async () => null)
  };
}

function serviceOptions(domainProvider, overrides = {}) {
  return {
    provider: domainProvider,
    verifyOwnership: vi.fn(async () => true),
    ...overrides
  };
}

function publishedStore(owner = 'owner-1') {
  return { userId: owner, publicationStatus: 'published', name: 'Store' };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('custom-domain service', () => {
  let db;
  let vercel;

  beforeEach(() => {
    db = createMemoryDb({ stores: { 'store-1': publishedStore() } });
    vercel = provider();
  });

  it('reserves transactionally, provisions both hosts, and activates only after the expected HTTPS probe', async () => {
    const probe = vi.fn(async () => true);
    const result = await connectCustomDomain(db, {
      userId: 'owner-1',
      storeId: 'store-1',
      hostname: 'Example.com',
      includeWww: true,
      idempotencyKey: 'connect-1234'
    }, serviceOptions(vercel, { probe }));

    expect(result.status).toBe('active');
    expect(result.records).toEqual(expect.arrayContaining([
      { type: 'A', name: '@', value: '216.150.1.1', purpose: 'routing' },
      { type: 'CNAME', name: 'www', value: 'dynamic-cname.vercel-dns-016.com.', purpose: 'routing' }
    ]));
    expect(vercel.add).toHaveBeenNthCalledWith(1, 'example.com', {
      deadline: expect.any(Number)
    });
    expect(vercel.add).toHaveBeenNthCalledWith(2, 'www.example.com', {
      redirect: 'example.com',
      deadline: expect.any(Number)
    });
    expect(probe).toHaveBeenCalledWith('example.com', 'store-1', {
      deadline: expect.any(Number)
    });

    const reconciliationDeadline = vercel.add.mock.calls[0][1].deadline;
    expect(vercel.add.mock.calls[1][1].deadline).toBe(reconciliationDeadline);
    expect(vercel.get.mock.calls.every(([, options]) => options.deadline === reconciliationDeadline)).toBe(true);
    expect(vercel.config.mock.calls.every(([, options]) => options.deadline === reconciliationDeadline)).toBe(true);
    expect(probe.mock.calls[0][2].deadline).toBe(reconciliationDeadline);

    const store = db.data.get('stores').get('store-1');
    expect(store).toMatchObject({
      customDomain: 'example.com',
      customDomainStatus: 'active',
      customDomainPending: null,
      customDomainIncludeWww: true
    });
    expect(db.data.get('custom_domains').get('www.example.com')).toMatchObject({
      role: 'www_redirect',
      canonicalHostname: 'example.com',
      status: 'active'
    });
    expect([...db.data.get('custom_domain_events').values()].map((entry) => entry.event)).toEqual(
      expect.arrayContaining(['domain_connect_started', 'dns_instructions_served', 'domain_active'])
    );
  });

  it('deduplicates a completed connection without repeating provider mutations', async () => {
    const input = {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'connect-duplicate'
    };
    const first = await connectCustomDomain(db, input, serviceOptions(vercel, { probe: async () => true }));
    const second = await connectCustomDomain(db, input, serviceOptions(vercel, { probe: async () => true }));
    expect(vercel.add).toHaveBeenCalledTimes(1);
    expect(second.connectionGeneration).toBe(first.connectionGeneration);
    expect(second.ownershipProof.recordValue).toBe(first.ownershipProof.recordValue);
  });

  it('rejects includeWww changes across same-key and new-key retries', async () => {
    const input = {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'immutable-options'
    };
    await reserveCustomDomain(db, input);

    await expect(reserveCustomDomain(db, {
      ...input,
      includeWww: true
    })).rejects.toMatchObject({ code: 'idempotency_conflict' });
    await expect(reserveCustomDomain(db, {
      ...input,
      includeWww: true,
      idempotencyKey: 'different-key-123'
    })).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it.each(['active', 'dns_required'])(
    'returns an existing same-store %s connection for a new idempotency key without reprovisioning',
    async (status) => {
      db.data.set('custom_domains', new Map([['example.com', {
        hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
        status, includeWww: false, providerDetached: false
      }]]));
      db.data.get('stores').set('store-1', {
        ...publishedStore(),
        ...(status === 'active'
          ? { customDomain: 'example.com', customDomainStatus: status }
          : { customDomainPending: 'example.com', customDomainStatus: status })
      });

      const result = await connectCustomDomain(db, {
        userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
        includeWww: false, idempotencyKey: `new-key-${status}`
      }, serviceOptions(vercel, { probe: async () => true }));

      expect(result.status).toBe(status);
      expect(vercel.add).not.toHaveBeenCalled();
      expect(db.data.get('custom_domains').get('example.com').status).toBe(status);
    }
  );

  it('allows only one provider mutation while a same-key provisioning lease is active', async () => {
    const providerEntered = deferred();
    const providerRelease = deferred();
    vercel.add.mockImplementationOnce(async (hostname) => {
      providerEntered.resolve();
      await providerRelease.promise;
      return providerState(hostname);
    });
    const input = {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'concurrent-key-123'
    };

    const first = connectCustomDomain(db, input, serviceOptions(vercel, { probe: async () => true }));
    await providerEntered.promise;
    const concurrent = await connectCustomDomain(db, input, serviceOptions(vercel, {
      probe: async () => true
    }));

    expect(concurrent.status).toBe('provisioning');
    expect(vercel.add).toHaveBeenCalledTimes(1);
    providerRelease.resolve();
    await expect(first).resolves.toMatchObject({ status: 'active' });
    expect(vercel.add).toHaveBeenCalledTimes(1);
  });

  it('leases same-key provisioning attempts and permits a crash retry only after lease expiry', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    const input = {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'crash-retry-key', now
    };

    const first = await reserveCustomDomain(db, input);
    const duringLease = await reserveCustomDomain(db, { ...input, now: now + 1 });
    const afterLease = await reserveCustomDomain(db, { ...input, now: now + 2 * 60 * 1000 + 1 });

    expect(first).toMatchObject({ leaseOwned: true, returnCurrent: false });
    expect(duringLease).toMatchObject({ leaseOwned: false, returnCurrent: true });
    expect(afterLease).toMatchObject({ leaseOwned: true, returnCurrent: false });
    expect(afterLease.leaseId).not.toBe(first.leaseId);
  });

  it('uses the domain lease to serialize retry attempts across different idempotency keys', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'error', errorCode: 'domain_provider_error', retryable: true,
      includeWww: false, providerDetached: false
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomainPending: 'example.com', customDomainStatus: 'error'
    });

    const firstRetry = await reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'retry-key-a', now
    });
    const concurrentRetry = await reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'retry-key-b', now: now + 1
    });

    expect(firstRetry).toMatchObject({ leaseOwned: true, returnCurrent: false });
    expect(concurrentRetry).toMatchObject({ leaseOwned: false, returnCurrent: true });
    expect(concurrentRetry.domain.provisionLeaseId).toBe(firstRetry.leaseId);
  });

  it('keeps provider conflicts explicitly retryable and accepts a later retry with a new key', async () => {
    vercel.add.mockRejectedValueOnce(new VercelDomainError(
      409,
      'domain_taken',
      'The provider already has this domain'
    ));

    const conflicted = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'conflict-key-1'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(conflicted).toMatchObject({
      status: 'conflict',
      errorCode: 'domain_provider_conflict',
      retryable: true
    });
    expect(db.data.get('custom_domains').get('example.com').retryable).toBe(true);

    const retried = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'conflict-key-2'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(retried).toMatchObject({ status: 'active', retryable: false });
    expect(vercel.add).toHaveBeenCalledTimes(2);
  });

  it('maps provider authorization failures to a stable operator-facing error', async () => {
    vercel.add.mockRejectedValueOnce(new VercelDomainError(
      403,
      'forbidden',
      'Forbidden'
    ));

    const result = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'auth-error-key'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(result).toMatchObject({
      status: 'error',
      errorCode: 'domain_provider_authorization_error'
    });
  });

  it('keeps an active domain routed through all control-plane exceptions', async () => {
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'active', includeWww: false, providerDetached: false,
      consecutiveFailures: 2, connectionGeneration: 'connection-active-1'
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: 'example.com', customDomainStatus: 'active'
    });
    const failures = [
      [new VercelDomainError(503, 'domain_provider_unavailable', 'Provider unavailable'), 'domain_provider_unavailable'],
      [new VercelDomainError(403, 'forbidden', 'Forbidden'), 'domain_provider_authorization_error'],
      [new VercelDomainError(409, 'domain_taken', 'Conflict'), 'domain_provider_conflict'],
      [new Error('unexpected control-plane failure'), 'domain_provider_error']
    ];

    for (const [failure, errorCode] of failures) {
      vercel.get.mockRejectedValueOnce(failure);
      const result = await getCustomDomainStatus(db, {
        userId: 'owner-1', hostname: 'example.com'
      }, { provider: vercel });
      expect(result).toMatchObject({
        status: 'active',
        retryable: true,
        errorCode,
        consecutiveFailures: 2
      });
    }
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: 'example.com',
      customDomainStatus: 'active'
    });
  });

  it('quarantines an active row that lacks a verified current-generation proof', async () => {
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'active', includeWww: false, providerDetached: false,
      consecutiveFailures: 2, connectionGeneration: 'connection-unproven-active-1'
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: 'example.com', customDomainStatus: 'active'
    });
    const probe = vi.fn(async () => true);

    const result = await getCustomDomainStatus(db, {
      userId: 'owner-1', hostname: 'example.com'
    }, { provider: vercel, probe });

    expect(result).toMatchObject({
      status: 'error',
      errorCode: 'domain_ownership_proof_required',
      consecutiveFailures: 3
    });
    expect(probe).not.toHaveBeenCalled();
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: null,
      customDomainPending: null
    });
  });

  it('fails closed when the provider omits an explicit verified=true signal', async () => {
    const ambiguousProvider = provider();
    ambiguousProvider.get = vi.fn(async hostname => ({
      name: hostname,
      apexName: hostname,
      verification: []
    }));
    const probe = vi.fn(async () => true);

    const result = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'connect-unverified'
    }, serviceOptions(ambiguousProvider, { probe }));

    expect(result.status).toBe('ownership_required');
    expect(probe).not.toHaveBeenCalled();
    expect(db.data.get('stores').get('store-1').customDomain).toBeUndefined();
  });

  it('keeps shared-provider verification in ownership_required until the current TXT proof exists', async () => {
    const verifyOwnership = vi.fn(async () => false);
    const probe = vi.fn(async () => true);

    const result = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'missing-current-proof'
    }, { provider: vercel, verifyOwnership, probe });

    expect(result.status).toBe('ownership_required');
    expect(result.providerVerified).toBe(true);
    expect(result.ownershipProofVerified).toBe(false);
    expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'TXT',
      name: '_minitiendai-verify.example.com',
      purpose: 'ownership'
    })]));
    expect(verifyOwnership).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: 'owner-1',
      storeId: 'store-1',
      connectionGeneration: expect.any(String)
    }), { deadline: expect.any(Number) });
    expect(probe).not.toHaveBeenCalled();
    expect(db.data.get('stores').get('store-1').customDomain).toBeUndefined();
  });

  it('issues a fresh challenge for legacy pending state and degrades an unproven active row', async () => {
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'dns_required', includeWww: false, providerDetached: false
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomainPending: 'example.com', customDomainStatus: 'dns_required'
    });

    const pending = await getCustomDomainStatus(db, {
      userId: 'owner-1', hostname: 'example.com'
    }, {
      provider: vercel,
      verifyOwnership: async () => false,
      probe: async () => true
    });
    expect(pending.status).toBe('ownership_required');
    expect(pending.connectionGeneration).toMatch(/^legacy-/);
    expect(pending.ownershipProof).toMatchObject({
      connectionGeneration: pending.connectionGeneration,
      hostname: 'example.com',
      ownerId: 'owner-1',
      storeId: 'store-1'
    });

    db.data.get('custom_domains').set('example.com', {
      ...db.data.get('custom_domains').get('example.com'),
      status: 'active',
      ownershipProof: null,
      ownershipProofVerified: false
    });
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: 'example.com', customDomainStatus: 'active'
    });
    const active = await getCustomDomainStatus(db, {
      userId: 'owner-1', hostname: 'example.com'
    }, { provider: vercel, probe: async () => true });
    expect(active.status).toBe('active');
    expect(active.ownershipProof).toBeNull();
    expect(active.errorCode).toBe('domain_ownership_proof_required');
  });

  it('rejects draft stores, ownership mismatches, and cross-tenant hostname reservations', async () => {
    db.data.get('stores').set('draft', { userId: 'owner-1', publicationStatus: 'draft' });
    await expect(reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'draft', hostname: 'draft-example.com',
      idempotencyKey: 'draft-key-123'
    })).rejects.toMatchObject({ code: 'store_not_published' });

    await expect(reserveCustomDomain(db, {
      userId: 'attacker', storeId: 'store-1', hostname: 'owner-example.com',
      idempotencyKey: 'owner-key-123'
    })).rejects.toMatchObject({ code: 'store_forbidden' });

    db.data.set('custom_domains', new Map([['taken-example.com', {
      hostname: 'taken-example.com', storeId: 'other-store', ownerId: 'other-owner', role: 'primary'
    }]]));
    await expect(reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'taken-example.com',
      idempotencyKey: 'taken-key-123'
    })).rejects.toMatchObject({ code: 'domain_unavailable' });
  });

  it('keeps the registrable apex canonical and reserves www only as its redirect', async () => {
    await expect(reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'shop.example.com',
      idempotencyKey: 'subdomain-key-123'
    })).rejects.toMatchObject({ code: 'domain_apex_required' });
  });

  it('expires stale pending reservations after 72 hours and removes provider assignments', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    const proofSubject = {
      hostname: 'example.com',
      ownerId: 'owner-1',
      storeId: 'store-1',
      connectionGeneration: 'connection-expiry-1'
    };
    const ownershipProof = createCustomDomainOwnershipProof(proofSubject);
    db.data.set('custom_domains', new Map([['example.com', {
      ...proofSubject, role: 'primary', ownershipProof,
      status: 'dns_required', includeWww: true,
      records: [{
        type: 'TXT', name: ownershipProof.recordName,
        value: ownershipProof.recordValue, purpose: 'ownership'
      }],
      expiresAt: new Date(now - 1), createdAt: new Date(now - 72 * 60 * 60 * 1000)
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomainPending: 'example.com', customDomainStatus: 'dns_required'
    });
    vercel.remove.mockImplementation(async () => {
      expect(db.data.get('custom_domains').get('example.com').ownershipProof).toBeNull();
      return null;
    });

    const result = await getCustomDomainStatus(db, {
      userId: 'owner-1', hostname: 'example.com'
    }, { provider: vercel, now });

    expect(result.status).toBe('expired');
    expect(vercel.remove).toHaveBeenNthCalledWith(1, 'www.example.com');
    expect(vercel.remove).toHaveBeenNthCalledWith(2, 'example.com');
    expect(db.data.get('stores').get('store-1').customDomainPending).toBeNull();
    expect(result.ownershipProof).toBeNull();
    expect(result.records).toEqual([]);
  });

  it('allows a detached disconnected reservation to be reclaimed and clears only its old store pointer', async () => {
    db = createMemoryDb({
      stores: {
        'store-1': {
          ...publishedStore('owner-1'),
          customDomain: 'example.com',
          customDomainStatus: 'disconnected'
        },
        'store-2': publishedStore('owner-2')
      },
      custom_domains: {
        'example.com': {
          hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
          status: 'disconnected', includeWww: false, providerDetached: true
        }
      }
    });

    const result = await connectCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'reclaim-disconnected'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(result).toMatchObject({
      status: 'active',
      ownerId: 'owner-2',
      storeId: 'store-2',
      providerDetached: false,
      disconnectedAt: null
    });
    expect(vercel.remove).not.toHaveBeenCalled();
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: null,
      customDomainStatus: null,
      customDomainPending: null
    });
  });

  it('rejects a previous-generation TXT after cross-owner reclaim and activates only with the fresh token', async () => {
    db = createMemoryDb({
      stores: {
        'store-1': publishedStore('owner-1'),
        'store-2': publishedStore('owner-2')
      }
    });
    const oldReservation = await reserveCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'old-owner-reservation'
    });
    const oldToken = oldReservation.domain.ownershipProof.recordValue;
    const oldRow = db.data.get('custom_domains').get('example.com');
    db.data.get('custom_domains').set('example.com', {
      ...oldRow,
      status: 'disconnected',
      providerDetached: true
    });
    db.data.get('stores').set('store-1', {
      ...db.data.get('stores').get('store-1'),
      customDomainStatus: 'disconnected'
    });
    const probe = vi.fn(async () => true);
    const staleDnsOnly = vi.fn(async domain => domain.ownershipProof.recordValue === oldToken);

    const reclaimed = await connectCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'new-owner-reclaim'
    }, { provider: vercel, verifyOwnership: staleDnsOnly, probe });

    expect(reclaimed).toMatchObject({
      status: 'ownership_required',
      ownerId: 'owner-2',
      storeId: 'store-2',
      ownershipProofVerified: false
    });
    expect(reclaimed.connectionGeneration).not.toBe(oldReservation.domain.connectionGeneration);
    expect(reclaimed.ownershipProof.recordValue).not.toBe(oldToken);
    expect(probe).not.toHaveBeenCalled();

    const freshToken = reclaimed.ownershipProof.recordValue;
    const activated = await getCustomDomainStatus(db, {
      userId: 'owner-2', hostname: 'example.com'
    }, {
      provider: vercel,
      verifyOwnership: async domain => domain.ownershipProof.recordValue === freshToken,
      probe
    });
    expect(activated.status).toBe('active');
    expect(probe).toHaveBeenCalledTimes(1);
    expect(db.data.get('stores').get('store-2')).toMatchObject({
      customDomain: 'example.com',
      customDomainStatus: 'active'
    });
  });

  it('cleans an expired provider assignment before a different tenant can reclaim it', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    const callOrder = [];
    db = createMemoryDb({
      stores: {
        'store-1': {
          ...publishedStore('owner-1'),
          customDomainPending: 'example.com',
          customDomainStatus: 'dns_required'
        },
        'store-2': publishedStore('owner-2')
      },
      custom_domains: {
        'example.com': {
          hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
          status: 'dns_required', includeWww: true, providerDetached: false,
          expiresAt: new Date(now - 1)
        },
        'www.example.com': {
          hostname: 'www.example.com', canonicalHostname: 'example.com',
          storeId: 'store-1', ownerId: 'owner-1', role: 'www_redirect',
          status: 'dns_required', includeWww: true, providerDetached: false,
          expiresAt: new Date(now - 1)
        }
      }
    });
    vercel.remove.mockImplementation(async (hostname) => {
      callOrder.push(`remove:${hostname}`);
      return null;
    });
    vercel.add.mockImplementation(async (hostname) => {
      callOrder.push(`add:${hostname}`);
      return providerState(hostname);
    });

    const result = await connectCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: true, idempotencyKey: 'reclaim-expired', now
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(result).toMatchObject({ status: 'active', ownerId: 'owner-2', storeId: 'store-2' });
    expect(callOrder).toEqual([
      'remove:www.example.com',
      'remove:example.com',
      'add:example.com',
      'add:www.example.com'
    ]);
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: null,
      customDomainPending: null,
      customDomainStatus: 'expired'
    });
  });

  it('keeps cleanup failures non-reclaimable and never provisions the new tenant', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    const proofSubject = {
      hostname: 'example.com', ownerId: 'owner-1', storeId: 'store-1',
      connectionGeneration: 'connection-cleanup-failure-1'
    };
    const ownershipProof = createCustomDomainOwnershipProof(proofSubject);
    db = createMemoryDb({
      stores: {
        'store-1': {
          ...publishedStore('owner-1'),
          customDomainPending: 'example.com',
          customDomainStatus: 'dns_required'
        },
        'store-2': publishedStore('owner-2')
      },
      custom_domains: {
        'example.com': {
          ...proofSubject, role: 'primary', ownershipProof,
          status: 'dns_required', includeWww: false, providerDetached: false,
          expiresAt: new Date(now - 1)
        }
      }
    });
    vercel.remove.mockRejectedValue(new Error('provider cleanup unavailable'));

    const reconnect = connectCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'unsafe-reclaim-1', now
    }, serviceOptions(vercel, { probe: async () => true }));

    await expect(reconnect).rejects.toMatchObject({ code: 'domain_unavailable' });
    expect(vercel.add).not.toHaveBeenCalled();
    expect(db.data.get('custom_domains').get('example.com')).toMatchObject({
      ownerId: 'owner-1',
      storeId: 'store-1',
      status: 'error',
      errorCode: 'domain_cleanup_failed',
      retryable: true,
      providerDetached: false,
      ownershipProof: null
    });
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: null,
      customDomainPending: null,
      customDomainStatus: 'error'
    });
    expect(db.data.get('stores').get('store-2').customDomainPending).toBeUndefined();

    await expect(reserveCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'unsafe-reclaim-2', now: now + 1
    })).rejects.toMatchObject({ code: 'domain_unavailable' });
  });

  it('does not clear an old store pointer that changed to another domain during expiry cleanup', async () => {
    const now = Date.parse('2026-08-29T12:00:00.000Z');
    db = createMemoryDb({
      stores: {
        'store-1': {
          ...publishedStore('owner-1'),
          customDomain: 'replacement.example.net',
          customDomainStatus: 'active'
        },
        'store-2': publishedStore('owner-2')
      },
      custom_domains: {
        'example.com': {
          hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
          status: 'dns_required', includeWww: false, providerDetached: false,
          expiresAt: new Date(now - 1)
        }
      }
    });

    await connectCustomDomain(db, {
      userId: 'owner-2', storeId: 'store-2', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'safe-old-pointer', now
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: 'replacement.example.net',
      customDomainStatus: 'active'
    });
  });

  it('disables routing before idempotent provider cleanup and records disconnected state', async () => {
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'active', includeWww: false
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: 'example.com', customDomainStatus: 'active'
    });

    const result = await disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'disconnect-1234'
    }, { provider: vercel });

    expect(result.status).toBe('disconnected');
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: null,
      customDomainStatus: 'disconnected',
      customDomainPending: null
    });
    expect(vercel.remove).toHaveBeenCalledWith('example.com');
  });

  it('serializes disconnect cleanup and blocks reconnection while provider removal is in flight', async () => {
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'active', includeWww: false, connectionGeneration: 'connection-live-1'
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: 'example.com', customDomainStatus: 'active'
    });
    const removeEntered = deferred();
    const removeRelease = deferred();
    vercel.remove.mockImplementationOnce(async () => {
      removeEntered.resolve();
      await removeRelease.promise;
      return null;
    });

    const disconnecting = disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'disconnect-in-flight'
    }, { provider: vercel });
    await removeEntered.promise;

    await expect(connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'reconnect-too-early'
    }, serviceOptions(vercel, { probe: async () => true }))).rejects.toMatchObject({
      code: 'domain_disconnect_in_progress'
    });
    await expect(disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'different-delete-key'
    }, { provider: vercel })).rejects.toMatchObject({ code: 'domain_disconnect_in_progress' });
    expect(vercel.add).not.toHaveBeenCalled();

    removeRelease.resolve();
    await expect(disconnecting).resolves.toMatchObject({ status: 'disconnected' });
  });

  it('cannot activate a stale TXT result after disconnect invalidates the same generation', async () => {
    const ownershipEntered = deferred();
    const ownershipRelease = deferred();
    const verifyOwnership = vi.fn(async () => {
      ownershipEntered.resolve();
      return ownershipRelease.promise;
    });
    const probe = vi.fn(async () => true);
    const connecting = connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'stale-activation-connect'
    }, { provider: vercel, verifyOwnership, probe });
    await ownershipEntered.promise;
    vercel.remove.mockImplementationOnce(async () => {
      expect(db.data.get('custom_domains').get('example.com').ownershipProof).toBeNull();
      return null;
    });

    const disconnected = await disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'stale-activation-disconnect'
    }, { provider: vercel });
    expect(disconnected).toMatchObject({
      status: 'disconnected',
      ownershipProof: null,
      ownershipProofVerified: false
    });

    ownershipRelease.resolve(true);
    await expect(connecting).resolves.toMatchObject({ status: 'disconnected' });
    expect(db.data.get('custom_domains').get('example.com')).toMatchObject({
      status: 'disconnected',
      ownershipProof: null,
      providerDetached: true
    });
    expect(db.data.get('stores').get('store-1').customDomain).toBeNull();
  });

  it('recovers a crashed disconnect after its domain lease expires', async () => {
    const now = Date.now();
    db.data.set('custom_domains', new Map([['example.com', {
      hostname: 'example.com', storeId: 'store-1', ownerId: 'owner-1', role: 'primary',
      status: 'disconnecting', includeWww: false, providerDetached: false,
      connectionGeneration: 'connection-crashed-1', disconnectLeaseId: 'stale-lease',
      disconnectLeaseExpiresAt: new Date(now - 1)
    }]]));
    db.data.get('stores').set('store-1', {
      ...publishedStore(), customDomain: null, customDomainStatus: 'disconnecting'
    });

    const result = await disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'recover-disconnect'
    }, { provider: vercel });

    expect(result).toMatchObject({
      status: 'disconnected',
      providerDetached: true,
      disconnectLeaseId: null,
      disconnectLeaseExpiresAt: null
    });
    expect(vercel.remove).toHaveBeenCalledWith('example.com');
  });

  it('does not let an old disconnect key detach a later reconnection', async () => {
    const first = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'connect-generation-one'
    }, serviceOptions(vercel, { probe: async () => true }));
    const firstToken = first.ownershipProof.recordValue;
    const disconnected = await disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'disconnect-generation'
    }, { provider: vercel });
    expect(disconnected.ownershipProof).toBeNull();
    expect(disconnected.records).toEqual([]);
    const reconnected = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com',
      includeWww: false, idempotencyKey: 'connect-generation-two'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(reconnected.connectionGeneration).not.toBe(first.connectionGeneration);
    expect(reconnected.ownershipProof.recordValue).not.toBe(firstToken);
    vercel.remove.mockClear();
    await expect(disconnectCustomDomain(db, {
      userId: 'owner-1', hostname: 'example.com', idempotencyKey: 'disconnect-generation'
    }, { provider: vercel })).rejects.toMatchObject({ code: 'idempotency_conflict' });
    expect(vercel.remove).not.toHaveBeenCalled();
    expect(db.data.get('stores').get('store-1')).toMatchObject({
      customDomain: 'example.com',
      customDomainStatus: 'active'
    });
  });

  it('caps each account at MAX_DOMAINS_PER_USER reserved domains (audit B4)', async () => {
    db = createMemoryDb({
      stores: {
        'store-1': publishedStore(),
        'store-2': publishedStore(),
        'store-3': publishedStore(),
        'store-4': publishedStore()
      },
      custom_domains: {
        'a.com': { hostname: 'a.com', ownerId: 'owner-1', storeId: 'store-2', status: 'active' },
        'b.com': { hostname: 'b.com', ownerId: 'owner-1', storeId: 'store-3', status: 'pending_dns' },
        'www.b.com': { hostname: 'www.b.com', ownerId: 'owner-1', storeId: 'store-3', status: 'pending_dns', role: 'www_redirect' },
        'c.com': { hostname: 'c.com', ownerId: 'owner-1', storeId: 'store-4', status: 'active' },
        'other.com': { hostname: 'other.com', ownerId: 'owner-2', storeId: 'store-9', status: 'active' }
      }
    });
    vercel = provider();

    await expect(connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'fourth.com',
      includeWww: false, idempotencyKey: 'cap-0001'
    }, serviceOptions(vercel))).rejects.toMatchObject({ code: 'domain_limit_reached' });
    expect(vercel.add).not.toHaveBeenCalled();

    // Re-reserving a hostname the account already holds is never blocked by
    // the cap, even at the limit.
    db.data.get('custom_domains').set('c.com', {
      hostname: 'c.com', ownerId: 'owner-1', storeId: 'store-4',
      status: 'disconnected', providerDetached: true
    });
    const reclaimed = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-4', hostname: 'c.com',
      includeWww: false, idempotencyKey: 'cap-0002'
    }, serviceOptions(vercel, { probe: async () => true }));
    expect(['active', 'ssl_provisioning', 'propagating']).toContain(reclaimed.status);
  });

  it('attaches the hostname to the provider only after the TXT ownership proof verifies (audit B4)', async () => {
    const dnsUnverified = vi.fn(async () => false);
    const first = await connectCustomDomain(db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'Example.com',
      includeWww: true, idempotencyKey: 'txt-first-01'
    }, serviceOptions(vercel, { verifyOwnership: dnsUnverified }));

    // Ownership instructions served, but nothing reached the provider account.
    expect(vercel.add).not.toHaveBeenCalled();
    expect(first.status).not.toBe('active');
    expect(first.ownershipProof?.recordValue).toBeTruthy();

    // Once the TXT record is live, the next reconcile (status poll) attaches.
    const second = await getCustomDomainStatus(db, {
      userId: 'owner-1', storeId: 'store-1'
    }, serviceOptions(vercel, { probe: async () => true }));

    expect(vercel.add).toHaveBeenCalledWith('example.com', expect.anything());
    expect(vercel.add).toHaveBeenCalledWith('www.example.com', expect.anything());
    expect(second.providerAttachedAt).toBeTruthy();
  });
});
