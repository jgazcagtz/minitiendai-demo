import { describe, expect, it, vi } from 'vitest';
import {
  createCustomDomainOwnershipProof,
  currentOwnershipProof,
  ownershipProofRecord,
  verifyCustomDomainOwnership
} from '../api/lib/custom-domain-ownership.js';

function domain(overrides = {}) {
  const base = {
    hostname: 'example.com',
    ownerId: 'owner-1',
    storeId: 'store-1',
    connectionGeneration: 'connection-generation-1'
  };
  const subject = { ...base, ...overrides };
  return {
    ...subject,
    ownershipProof: createCustomDomainOwnershipProof(subject, {
      now: new Date('2026-08-30T12:00:00.000Z')
    })
  };
}

describe('custom-domain DNS ownership proof', () => {
  it('creates a 256-bit challenge bound to the current connection identity', () => {
    const first = domain();
    const second = domain({ connectionGeneration: 'connection-generation-2' });

    expect(currentOwnershipProof(first)).toMatchObject({
      hostname: 'example.com',
      ownerId: 'owner-1',
      storeId: 'store-1',
      connectionGeneration: 'connection-generation-1',
      recordName: '_minitiendai-verify.example.com'
    });
    expect(ownershipProofRecord(first)).toMatchObject({
      type: 'TXT',
      name: '_minitiendai-verify.example.com',
      purpose: 'ownership'
    });
    expect(first.ownershipProof.recordValue).toMatch(/^minitiendai-domain-verification=[A-Za-z0-9_-]{43}$/);
    expect(second.ownershipProof.recordValue).not.toBe(first.ownershipProof.recordValue);
  });

  it('rejects a proof copied to another owner, store, hostname, or generation', () => {
    const original = domain();
    for (const changed of [
      { ownerId: 'owner-2' },
      { storeId: 'store-2' },
      { hostname: 'other-example.com' },
      { connectionGeneration: 'connection-generation-2' }
    ]) {
      expect(currentOwnershipProof({ ...original, ...changed })).toBeNull();
    }
  });

  it('lets the www redirect share only its canonical apex connection proof', () => {
    const primary = domain();
    const alias = {
      ...primary,
      hostname: 'www.example.com',
      role: 'www_redirect',
      canonicalHostname: 'example.com'
    };

    expect(currentOwnershipProof(alias)).toBe(primary.ownershipProof);
    expect(ownershipProofRecord(alias)).toMatchObject({
      name: '_minitiendai-verify.example.com',
      value: primary.ownershipProof.recordValue
    });
    expect(currentOwnershipProof({ ...alias, canonicalHostname: 'other-example.com' })).toBeNull();
  });

  it('requires one exact TXT record and supports provider-split TXT chunks', async () => {
    const current = domain();
    const value = current.ownershipProof.recordValue;
    const resolver = {
      resolveTxt: vi.fn(async () => [
        ['unrelated-value'],
        [value.slice(0, 24), value.slice(24)]
      ])
    };

    await expect(verifyCustomDomainOwnership(current, { resolver })).resolves.toBe(true);
    expect(resolver.resolveTxt).toHaveBeenCalledWith('_minitiendai-verify.example.com');

    resolver.resolveTxt.mockResolvedValueOnce([['minitiendai-domain-verification=stale']]);
    await expect(verifyCustomDomainOwnership(current, { resolver })).resolves.toBe(false);
  });

  it('fails closed when DNS errors or exceeds the shared deadline', async () => {
    const current = domain();
    await expect(verifyCustomDomainOwnership(current, {
      resolver: { resolveTxt: vi.fn(async () => { throw new Error('ENOTFOUND'); }) }
    })).resolves.toBe(false);

    await expect(verifyCustomDomainOwnership(current, {
      resolver: { resolveTxt: vi.fn(() => new Promise(() => {})) },
      deadline: Date.now() - 1
    })).resolves.toBe(false);
  });
});
