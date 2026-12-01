import { createCustomDomainOwnershipProof } from '../../api/lib/custom-domain-ownership.js';

export function verifiedCustomDomain(overrides = {}) {
  const subject = {
    hostname: 'example.com',
    storeId: 'store-1',
    ownerId: 'owner-1',
    connectionGeneration: 'connection-fixture-1',
    ...overrides
  };
  const ownershipProof = createCustomDomainOwnershipProof(subject, {
    now: new Date('2026-08-30T12:00:00.000Z')
  });
  return {
    ...subject,
    role: 'primary',
    canonicalHostname: subject.hostname,
    status: 'active',
    ownershipProof,
    ownershipProofVerified: true,
    ownershipProofVerifiedAt: new Date('2026-08-30T12:01:00.000Z')
  };
}
