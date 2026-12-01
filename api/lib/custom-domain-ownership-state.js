const OWNERSHIP_PROOF_VERSION = 1;
const OWNERSHIP_LABEL = '_minitiendai-verify';
const OWNERSHIP_VALUE_PATTERN = /^minitiendai-domain-verification=[A-Za-z0-9_-]{43}$/;
const CONNECTION_GENERATION_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export function customDomainOwnershipBinding(domain) {
  const hostname = domain?.role === 'www_redirect' && domain?.canonicalHostname
    ? domain.canonicalHostname
    : domain?.hostname;
  return {
    hostname: String(hostname || ''),
    ownerId: String(domain?.ownerId || ''),
    storeId: String(domain?.storeId || ''),
    connectionGeneration: String(domain?.connectionGeneration || '')
  };
}

export function currentOwnershipProof(domain) {
  const proof = domain?.ownershipProof;
  if (!proof || typeof proof !== 'object') return null;
  const binding = customDomainOwnershipBinding(domain);
  if (
    !binding.hostname
    || !binding.ownerId
    || !binding.storeId
    || !CONNECTION_GENERATION_PATTERN.test(binding.connectionGeneration)
    || proof.version !== OWNERSHIP_PROOF_VERSION
    || proof.hostname !== binding.hostname
    || proof.ownerId !== binding.ownerId
    || proof.storeId !== binding.storeId
    || proof.connectionGeneration !== binding.connectionGeneration
    || proof.recordName !== `${OWNERSHIP_LABEL}.${binding.hostname}`
    || !OWNERSHIP_VALUE_PATTERN.test(proof.recordValue)
  ) {
    return null;
  }
  return proof;
}

export const CUSTOM_DOMAIN_OWNERSHIP_PROOF_VERSION = OWNERSHIP_PROOF_VERSION;
export const CUSTOM_DOMAIN_OWNERSHIP_LABEL = OWNERSHIP_LABEL;
