import crypto from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import {
  CUSTOM_DOMAIN_OWNERSHIP_LABEL,
  CUSTOM_DOMAIN_OWNERSHIP_PROOF_VERSION,
  currentOwnershipProof,
  customDomainOwnershipBinding
} from './custom-domain-ownership-state.js';

export { currentOwnershipProof } from './custom-domain-ownership-state.js';

const OWNERSHIP_VALUE_PREFIX = 'minitiendai-domain-verification=';
const DNS_TIMEOUT_MS = 5000;

function boundedDeadline(deadline) {
  const budgetDeadline = Date.now() + DNS_TIMEOUT_MS;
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

export function createCustomDomainOwnershipProof(domain, { now = new Date() } = {}) {
  const binding = customDomainOwnershipBinding(domain);
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    version: CUSTOM_DOMAIN_OWNERSHIP_PROOF_VERSION,
    ...binding,
    recordName: `${CUSTOM_DOMAIN_OWNERSHIP_LABEL}.${binding.hostname}`,
    recordValue: `${OWNERSHIP_VALUE_PREFIX}${token}`,
    issuedAt: now
  };
}

export function ownershipProofRecord(domain) {
  const proof = currentOwnershipProof(domain);
  if (!proof) return null;
  return {
    type: 'TXT',
    name: proof.recordName,
    value: proof.recordValue,
    purpose: 'ownership'
  };
}

export async function verifyCustomDomainOwnership(domain, {
  resolver = { resolveTxt },
  deadline
} = {}) {
  const proof = currentOwnershipProof(domain);
  if (!proof || typeof resolver?.resolveTxt !== 'function') return false;
  let answers;
  try {
    answers = await settleBefore(
      () => resolver.resolveTxt(proof.recordName),
      boundedDeadline(deadline),
      []
    );
  } catch {
    return false;
  }
  if (!Array.isArray(answers)) return false;
  return answers.some((chunks) => (
    Array.isArray(chunks)
    && chunks.every((chunk) => typeof chunk === 'string')
    && chunks.join('') === proof.recordValue
  ));
}
