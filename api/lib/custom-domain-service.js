import crypto from 'node:crypto';
import { isStorePublished } from './store-publication.js';
import {
  buildProviderRecords,
  CUSTOM_DOMAIN_PENDING_TTL_MS,
  CUSTOM_DOMAIN_STATUSES,
  CustomDomainError,
  derivePendingDomainStatus,
  hasVerifiedCustomDomainOwnership,
  isApexHostname,
  isPendingDomainExpired,
  normalizeCustomHostname,
  optionalWwwHostname,
  publicCustomDomain,
  storeOwnerId,
  timestampMillis
} from './custom-domain.js';
import {
  createVercelDomainClient,
  isVercelAlreadyAdded,
  isVercelConflict,
  VercelDomainError
} from './custom-domain-vercel.js';
import {
  createCustomDomainOwnershipProof,
  currentOwnershipProof,
  ownershipProofRecord,
  verifyCustomDomainOwnership
} from './custom-domain-ownership.js';
import { probeCustomDomain } from './custom-domain-probe.js';

const MAX_HEALTH_FAILURES = 3;
// Audit B4: hard per-account cap on reserved custom domains, enforced inside
// the reservation transaction so concurrent claims cannot exceed it.
export const MAX_DOMAINS_PER_USER = 3;
const PROVISION_LEASE_MS = 2 * 60 * 1000;
const CLEANUP_LEASE_MS = 2 * 60 * 1000;
const DISCONNECT_LEASE_MS = 2 * 60 * 1000;
export const CUSTOM_DOMAIN_RECONCILIATION_TIMEOUT_MS = 45_000;
const SAFE_RECONNECT_STATUSES = new Set([
  CUSTOM_DOMAIN_STATUSES.ACTIVE,
  CUSTOM_DOMAIN_STATUSES.OWNERSHIP_REQUIRED,
  CUSTOM_DOMAIN_STATUSES.DNS_REQUIRED,
  CUSTOM_DOMAIN_STATUSES.PROPAGATING,
  CUSTOM_DOMAIN_STATUSES.SSL_PROVISIONING
]);
const RETRYABLE_PROVIDER_STATUSES = new Set([
  CUSTOM_DOMAIN_STATUSES.CONFLICT,
  CUSTOM_DOMAIN_STATUSES.ERROR
]);
const RECLAIMABLE_STATUSES = new Set([
  CUSTOM_DOMAIN_STATUSES.DISCONNECTED,
  CUSTOM_DOMAIN_STATUSES.EXPIRED
]);
const OWNERSHIP_PROOF_PENDING_STATUSES = new Set([
  CUSTOM_DOMAIN_STATUSES.PROVISIONING,
  CUSTOM_DOMAIN_STATUSES.OWNERSHIP_REQUIRED,
  CUSTOM_DOMAIN_STATUSES.DNS_REQUIRED,
  CUSTOM_DOMAIN_STATUSES.PROPAGATING,
  CUSTOM_DOMAIN_STATUSES.SSL_PROVISIONING,
  CUSTOM_DOMAIN_STATUSES.CONFLICT,
  CUSTOM_DOMAIN_STATUSES.ERROR
]);

function domainError(status, code, message) {
  throw new CustomDomainError(status, code, message);
}

function safeIdempotencyKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  return /^[a-zA-Z0-9_-]{8,64}$/.test(key) ? key : '';
}

function idempotencyRef(db, userId, operation, key) {
  const digest = crypto.createHash('sha256').update(`${userId}:${operation}:${key}`).digest('hex');
  return db.collection('_idempotency').doc(`domain-${digest}`);
}

function documentData(snapshot) {
  return snapshot?.exists ? snapshot.data() || {} : null;
}

function leaseIsActive(expiresAt, now) {
  return timestampMillis(expiresAt) > now;
}

function reconciliationDeadline(requestedDeadline) {
  const maximum = Date.now() + CUSTOM_DOMAIN_RECONCILIATION_TIMEOUT_MS;
  const requested = Number(requestedDeadline);
  return Number.isFinite(requested) ? Math.min(requested, maximum) : maximum;
}

function connectionGeneration(domain) {
  const explicit = String(domain?.connectionGeneration || '').trim();
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(explicit)) return explicit;
  const legacyIdentity = [
    domain?.ownerId || '',
    domain?.storeId || '',
    domain?.hostname || '',
    timestampMillis(domain?.createdAt) || 0
  ].join(':');
  return `legacy-${crypto.createHash('sha256').update(legacyIdentity).digest('hex').slice(0, 48)}`;
}

function domainRef(db, hostname) {
  return db.collection('custom_domains').doc(hostname);
}

function eventRef(db) {
  return db.collection('custom_domain_events').doc();
}

async function writeEvent(db, event, domain, extra = {}) {
  try {
    await eventRef(db).set({
      event,
      hostname: domain?.hostname || null,
      storeId: domain?.storeId || null,
      ownerId: domain?.ownerId || null,
      status: domain?.status || null,
      occurredAt: new Date(),
      ...extra
    });
  } catch (error) {
    console.warn('[custom-domains] Event write unavailable:', error?.message || error);
  }
}

function assertOwnedPublishedStore(snapshot, userId) {
  if (!snapshot?.exists) domainError(404, 'store_not_found', 'Store not found');
  const store = snapshot.data() || {};
  if (storeOwnerId(store) !== userId) domainError(403, 'store_forbidden', 'You do not own this store');
  if (!isStorePublished(store)) domainError(409, 'store_not_published', 'Publish the store before connecting a domain');
  return store;
}

function sameConnection(domain, { hostname, storeId, ownerId }) {
  return domain?.hostname === hostname && domain?.storeId === storeId && domain?.ownerId === ownerId;
}

function providerErrorStatus(error) {
  if (isVercelConflict(error)) return CUSTOM_DOMAIN_STATUSES.CONFLICT;
  return CUSTOM_DOMAIN_STATUSES.ERROR;
}

function providerErrorCode(error) {
  if (isVercelConflict(error)) return 'domain_provider_conflict';
  if (error instanceof VercelDomainError && [401, 403].includes(error.status)) {
    return 'domain_provider_authorization_error';
  }
  if (error instanceof VercelDomainError) return error.code;
  return 'domain_provider_error';
}

function mergeRecords(primary, alias, localVerification = []) {
  const records = [...localVerification, ...(primary?.records || []), ...(alias?.records || [])];
  const verification = [...localVerification, ...(primary?.verification || []), ...(alias?.verification || [])];
  const unique = (items) => Array.from(new Map(items.map((item) => [
    `${item.type}:${item.name}:${item.value}:${item.purpose}`,
    item
  ])).values());
  return { records: unique(records), verification: unique(verification) };
}

function ownershipProofInvalidation(invalidatedAt = new Date()) {
  return {
    ownershipProof: null,
    ownershipProofVerified: false,
    ownershipProofLastCheckedAt: null,
    ownershipProofVerifiedAt: null,
    ownershipProofInvalidatedAt: invalidatedAt,
    records: [],
    verification: []
  };
}

async function getProviderState(provider, hostname, { tryVerification = false, deadline } = {}) {
  let projectDomain = await provider.get(hostname, { deadline });
  if (!projectDomain) {
    domainError(409, 'domain_provider_missing', 'The domain is no longer assigned to MiniTienda');
  }
  if (tryVerification && projectDomain.verified === false) {
    try {
      projectDomain = await provider.verify(hostname, { deadline });
    } catch (error) {
      if (
        error instanceof VercelDomainError
        && !error.retryable
        && !isVercelConflict(error)
        && ![401, 403].includes(error.status)
      ) {
        // Verification commonly fails until the customer publishes the TXT
        // challenge. Preserve the authoritative challenge returned by GET.
      } else {
        throw error;
      }
    }
  }
  const config = await provider.config(hostname, { deadline });
  const records = buildProviderRecords(hostname, projectDomain, config);
  return {
    projectDomain,
    config,
    // Missing or malformed provider verification state must never advance a
    // hostname toward activation.
    verified: projectDomain?.verified === true,
    misconfigured: config?.misconfigured !== false,
    records: records.records,
    verification: records.verification,
    configuredBy: typeof config?.configuredBy === 'string' ? config.configuredBy : null
  };
}

async function addProviderDomain(provider, hostname, options = {}) {
  try {
    return await provider.add(hostname, options);
  } catch (error) {
    if (!isVercelAlreadyAdded(error)) throw error;
    const current = await provider.get(hostname, { deadline: options.deadline });
    if (!current) throw error;
    return current;
  }
}

async function updateConnectionState(db, primary, alias, next, {
  activate = false,
  requireOwnershipProof = false,
  clearStore = false,
  idempotency = null,
  expectedLeaseId = null,
  expectedConnectionGeneration = null,
  expectedStatus = null,
  expectedDisconnectLeaseId
} = {}) {
  const now = new Date();
  const primaryRef = domainRef(db, primary.hostname);
  const aliasRef = alias ? domainRef(db, alias.hostname) : null;
  const storeRef = db.collection('stores').doc(primary.storeId);

  return db.runTransaction(async (transaction) => {
    const [primarySnapshot, storeSnapshot] = await Promise.all([
      transaction.get(primaryRef),
      transaction.get(storeRef)
    ]);
    const currentPrimary = documentData(primarySnapshot) || primary;
    if (expectedLeaseId && currentPrimary.provisionLeaseId !== expectedLeaseId) {
      return currentPrimary;
    }
    if (
      expectedConnectionGeneration
      && (
        connectionGeneration(currentPrimary) !== expectedConnectionGeneration
        || !sameConnection(currentPrimary, {
          hostname: primary.hostname,
          storeId: primary.storeId,
          ownerId: primary.ownerId
        })
      )
    ) {
      return currentPrimary;
    }
    if (expectedStatus && currentPrimary.status !== expectedStatus) return currentPrimary;
    if (
      expectedDisconnectLeaseId !== undefined
      && (currentPrimary.disconnectLeaseId || null) !== expectedDisconnectLeaseId
    ) {
      return currentPrimary;
    }
    if (
      requireOwnershipProof
      && (
        !expectedConnectionGeneration
        || !currentOwnershipProof(currentPrimary)
        || next.ownershipProofVerified !== true
        || timestampMillis(next.ownershipProofVerifiedAt) <= 0
      )
    ) {
      return currentPrimary;
    }

    const finalIdempotencyState = idempotency?.status && idempotency.status !== 'in_progress';
    const domainUpdate = {
      ...next,
      ...(finalIdempotencyState ? {
        provisionLeaseId: null,
        provisionLeaseExpiresAt: null
      } : {}),
      updatedAt: now
    };
    transaction.set(primaryRef, domainUpdate, { merge: true });
    if (aliasRef) {
      transaction.set(aliasRef, {
        ...domainUpdate,
        hostname: alias.hostname,
        role: 'www_redirect',
        updatedAt: now
      }, { merge: true });
    }

    const store = documentData(storeSnapshot);
    const storeOwned = store && storeOwnerId(store) === primary.ownerId;
    const currentDomain = String(store?.customDomain || '').trim().toLowerCase();
    const pendingDomain = String(store?.customDomainPending || '').trim().toLowerCase();
    const pointsToConnection = currentDomain === primary.hostname || pendingDomain === primary.hostname;
    const clearingSameLifecycle = !currentDomain
      && !pendingDomain
      && [CUSTOM_DOMAIN_STATUSES.DISCONNECTING, CUSTOM_DOMAIN_STATUSES.ERROR].includes(store?.customDomainStatus);

    if (activate && storeOwned && (!currentDomain || currentDomain === primary.hostname)) {
      transaction.set(storeRef, {
        customDomain: primary.hostname,
        customDomainStatus: CUSTOM_DOMAIN_STATUSES.ACTIVE,
        customDomainPending: null,
        customDomainIncludeWww: Boolean(alias),
        customDomainUpdatedAt: now
      }, { merge: true });
    } else if (clearStore && storeOwned && (pointsToConnection || clearingSameLifecycle)) {
      transaction.set(storeRef, {
        customDomain: null,
        customDomainStatus: next.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTED
          ? CUSTOM_DOMAIN_STATUSES.DISCONNECTED
          : (next.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTING ? CUSTOM_DOMAIN_STATUSES.DISCONNECTING : null),
        customDomainPending: null,
        customDomainIncludeWww: false,
        customDomainUpdatedAt: now
      }, { merge: true });
    } else if (!clearStore && !activate && storeOwned && (!currentDomain || currentDomain === primary.hostname)) {
      transaction.set(storeRef, {
        customDomainStatus: next.status,
        customDomainPending: primary.hostname,
        customDomainIncludeWww: Boolean(alias),
        customDomainUpdatedAt: now
      }, { merge: true });
    }

    if (idempotency?.ref) {
      transaction.set(idempotency.ref, {
        status: idempotency.status || 'completed',
        hostname: primary.hostname,
        storeId: primary.storeId,
        ownerId: primary.ownerId,
        connectionGeneration: idempotency.connectionGeneration || connectionGeneration(primary),
        leaseId: finalIdempotencyState ? null : idempotency.leaseId || null,
        leaseExpiresAt: finalIdempotencyState ? null : idempotency.leaseExpiresAt || null,
        updatedAt: now
      }, { merge: true });
    }
    return { ...currentPrimary, ...domainUpdate };
  });
}

async function recordProviderFailure(
  db,
  primary,
  alias,
  error,
  idempotency,
  expectedLeaseId = null,
  expectedConnectionGeneration = null,
  expectedStatus = null
) {
  const status = providerErrorStatus(error);
  const errorCode = providerErrorCode(error);
  const updated = await updateConnectionState(db, primary, alias, {
    status,
    errorCode,
    retryable: true,
    lastProviderErrorAt: new Date()
  }, {
    idempotency: idempotency ? { ref: idempotency, status: 'failed' } : null,
    expectedLeaseId,
    expectedConnectionGeneration,
    expectedStatus
  });
  if (updated.status === status && updated.errorCode === errorCode) {
    await writeEvent(db, status === CUSTOM_DOMAIN_STATUSES.CONFLICT ? 'domain_conflict' : 'domain_failed', updated, {
      errorCode
    });
  }
  return updated;
}

export async function reserveCustomDomain(db, {
  userId,
  storeId,
  hostname,
  includeWww = true,
  idempotencyKey,
  now = Date.now()
}) {
  const normalizedHostname = normalizeCustomHostname(hostname);
  if (!isApexHostname(normalizedHostname)) {
    domainError(400, 'domain_apex_required', 'Connect the apex domain; MiniTienda will configure www as its redirect');
  }
  const cleanStoreId = typeof storeId === 'string' ? storeId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(cleanStoreId)) {
    domainError(400, 'invalid_store_id', 'A valid store id is required');
  }
  const cleanKey = safeIdempotencyKey(idempotencyKey);
  if (!cleanKey) domainError(400, 'missing_idempotency_key', 'A valid idempotencyKey is required');

  const aliasHostname = optionalWwwHostname(normalizedHostname, includeWww);
  const requestedIncludeWww = Boolean(aliasHostname);
  const primaryRef = domainRef(db, normalizedHostname);
  const aliasRef = aliasHostname ? domainRef(db, aliasHostname) : null;
  const storeRef = db.collection('stores').doc(cleanStoreId);
  const operationRef = idempotencyRef(db, userId, 'connect', cleanKey);
  const createdAt = new Date(now);
  const expiresAt = new Date(now + CUSTOM_DOMAIN_PENDING_TTL_MS);
  const leaseId = crypto.randomUUID();
  const newConnectionGeneration = crypto.randomUUID();
  const leaseExpiresAt = new Date(now + PROVISION_LEASE_MS);

  return db.runTransaction(async (transaction) => {
    const snapshots = await Promise.all([
      transaction.get(operationRef),
      transaction.get(storeRef),
      transaction.get(primaryRef),
      ...(aliasRef ? [transaction.get(aliasRef)] : [])
    ]);
    const operation = documentData(snapshots[0]);
    const store = assertOwnedPublishedStore(snapshots[1], userId);
    const existingPrimary = documentData(snapshots[2]);
    const existingAlias = aliasRef ? documentData(snapshots[3]) : null;
    const connectionIdentity = {
      hostname: normalizedHostname,
      storeId: cleanStoreId,
      ownerId: userId
    };
    const primaryMatches = existingPrimary && sameConnection(existingPrimary, connectionIdentity);
    const currentConnectionGeneration = primaryMatches
      ? connectionGeneration(existingPrimary)
      : newConnectionGeneration;
    const aliasMatches = !existingAlias || sameConnection(existingAlias, {
      hostname: aliasHostname,
      storeId: cleanStoreId,
      ownerId: userId
    });

    if (existingPrimary && !primaryMatches && !(
      RECLAIMABLE_STATUSES.has(existingPrimary.status) && existingPrimary.providerDetached === true
    )) {
      domainError(409, 'domain_unavailable', 'This domain is already reserved');
    }
    if (existingAlias && !aliasMatches && !(
      RECLAIMABLE_STATUSES.has(existingAlias.status) && existingAlias.providerDetached === true
    )) {
      domainError(409, 'domain_unavailable', 'The www hostname is already reserved');
    }
    if (
      primaryMatches
      && !(RECLAIMABLE_STATUSES.has(existingPrimary.status) && existingPrimary.providerDetached === true)
      && Boolean(existingPrimary.includeWww) !== requestedIncludeWww
    ) {
      domainError(409, 'idempotency_conflict', 'The connection options do not match the existing domain reservation');
    }
    if (primaryMatches && existingPrimary.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTING) {
      domainError(409, 'domain_disconnect_in_progress', 'Finish disconnecting the existing domain before reconnecting it');
    }
    if (
      primaryMatches
      && existingPrimary.status === CUSTOM_DOMAIN_STATUSES.ERROR
      && existingPrimary.errorCode === 'domain_disconnect_failed'
    ) {
      domainError(409, 'domain_cleanup_required', 'Retry the domain disconnect before reconnecting it');
    }

    // Audit B4: only applies when this call would connect a hostname the
    // account does not already hold — re-reserving or retrying an existing
    // reservation is never blocked by the cap.
    if (!primaryMatches) {
      const ownedSnapshot = await transaction.get(
        db.collection('custom_domains').where('ownerId', '==', userId).limit(MAX_DOMAINS_PER_USER * 3)
      );
      const ownedHostnames = new Set(
        ownedSnapshot.docs
          .map((doc) => documentData(doc))
          .filter((data) => data
            && data.role !== 'www_redirect'
            && data.hostname !== normalizedHostname
            && typeof data.hostname === 'string')
          .map((data) => data.hostname)
      );
      if (ownedHostnames.size >= MAX_DOMAINS_PER_USER) {
        domainError(409, 'domain_limit_reached',
          `Each account can connect up to ${MAX_DOMAINS_PER_USER} custom domains. Disconnect one to connect another.`);
      }
    }

    if (operation) {
      if (operation.storeId !== cleanStoreId || operation.hostname !== normalizedHostname) {
        domainError(409, 'idempotency_conflict', 'The idempotency key was already used for another domain');
      }
      if (
        Object.prototype.hasOwnProperty.call(operation, 'includeWww')
        && Boolean(operation.includeWww) !== requestedIncludeWww
      ) {
        domainError(409, 'idempotency_conflict', 'The idempotency key was already used with different connection options');
      }
      if (existingPrimary && SAFE_RECONNECT_STATUSES.has(existingPrimary.status)) {
        transaction.set(operationRef, {
          status: 'completed',
          includeWww: requestedIncludeWww,
          connectionGeneration: currentConnectionGeneration,
          leaseId: null,
          leaseExpiresAt: null,
          updatedAt: createdAt
        }, { merge: true });
        return {
          domain: existingPrimary,
          alias: existingAlias,
          idempotencyRef: operationRef,
          deduplicated: true,
          leaseOwned: false,
          returnCurrent: true
        };
      }
      if (
        ['in_progress', 'waiting'].includes(operation.status)
        && leaseIsActive(operation.leaseExpiresAt, now)
      ) {
        return {
          domain: existingPrimary || operation,
          alias: existingAlias,
          idempotencyRef: operationRef,
          deduplicated: true,
          leaseOwned: false,
          returnCurrent: true
        };
      }
      if (
        existingPrimary
        && primaryMatches
        && (existingPrimary.status === CUSTOM_DOMAIN_STATUSES.PROVISIONING
          || RETRYABLE_PROVIDER_STATUSES.has(existingPrimary.status))
        && leaseIsActive(existingPrimary.provisionLeaseExpiresAt, now)
      ) {
        transaction.set(operationRef, {
          status: 'waiting',
          includeWww: requestedIncludeWww,
          connectionGeneration: currentConnectionGeneration,
          leaseId: null,
          leaseExpiresAt: existingPrimary.provisionLeaseExpiresAt,
          updatedAt: createdAt
        }, { merge: true });
        return {
          domain: existingPrimary,
          alias: existingAlias,
          idempotencyRef: operationRef,
          deduplicated: true,
          leaseOwned: false,
          returnCurrent: true
        };
      }
      if (
        existingPrimary
        && primaryMatches
        && (existingPrimary.status === CUSTOM_DOMAIN_STATUSES.PROVISIONING
          || RETRYABLE_PROVIDER_STATUSES.has(existingPrimary.status))
      ) {
        transaction.set(operationRef, {
          status: 'in_progress',
          includeWww: requestedIncludeWww,
          connectionGeneration: currentConnectionGeneration,
          leaseId,
          leaseExpiresAt,
          updatedAt: createdAt
        }, { merge: true });
        transaction.set(primaryRef, {
          provisionLeaseId: leaseId,
          provisionLeaseExpiresAt: leaseExpiresAt,
          retryable: false,
          expiresAt,
          updatedAt: createdAt
        }, { merge: true });
        if (aliasRef && aliasMatches) {
          transaction.set(aliasRef, {
            provisionLeaseId: leaseId,
            provisionLeaseExpiresAt: leaseExpiresAt,
            retryable: false,
            expiresAt,
            updatedAt: createdAt
          }, { merge: true });
        }
        return {
          domain: {
            ...existingPrimary,
            provisionLeaseId: leaseId,
            provisionLeaseExpiresAt: leaseExpiresAt,
            retryable: false,
            expiresAt,
            updatedAt: createdAt
          },
          alias: existingAlias,
          idempotencyRef: operationRef,
          deduplicated: true,
          leaseOwned: true,
          leaseId,
          returnCurrent: false
        };
      }
      return {
        domain: existingPrimary || operation,
        alias: existingAlias,
        idempotencyRef: operationRef,
        deduplicated: true,
        leaseOwned: false,
        returnCurrent: true
      };
    }

    const currentStoreDomain = String(store.customDomain || store.customDomainPending || '').trim().toLowerCase();
    if (currentStoreDomain && currentStoreDomain !== normalizedHostname) {
      domainError(409, 'store_domain_exists', 'This store already has a custom domain connection');
    }
    if (primaryMatches && SAFE_RECONNECT_STATUSES.has(existingPrimary.status)) {
      transaction.set(operationRef, {
        operation: 'custom_domain_connect',
        status: 'completed',
        hostname: normalizedHostname,
        storeId: cleanStoreId,
        ownerId: userId,
        includeWww: requestedIncludeWww,
        connectionGeneration: currentConnectionGeneration,
        leaseId: null,
        leaseExpiresAt: null,
        createdAt,
        updatedAt: createdAt,
        expiresAt
      });
      return {
        domain: existingPrimary,
        alias: existingAlias,
        idempotencyRef: operationRef,
        deduplicated: true,
        leaseOwned: false,
        returnCurrent: true
      };
    }

    if (primaryMatches && (
      existingPrimary.status === CUSTOM_DOMAIN_STATUSES.PROVISIONING
      || RETRYABLE_PROVIDER_STATUSES.has(existingPrimary.status)
    )) {
      if (leaseIsActive(existingPrimary.provisionLeaseExpiresAt, now)) {
        transaction.set(operationRef, {
          operation: 'custom_domain_connect',
          status: 'waiting',
          hostname: normalizedHostname,
          storeId: cleanStoreId,
          ownerId: userId,
          includeWww: requestedIncludeWww,
          connectionGeneration: currentConnectionGeneration,
          leaseId: null,
          leaseExpiresAt: existingPrimary.provisionLeaseExpiresAt,
          createdAt,
          updatedAt: createdAt,
          expiresAt
        });
        return {
          domain: existingPrimary,
          alias: existingAlias,
          idempotencyRef: operationRef,
          deduplicated: true,
          leaseOwned: false,
          returnCurrent: true
        };
      }
    }

    if (primaryMatches && (
      existingPrimary.status === CUSTOM_DOMAIN_STATUSES.PROVISIONING
      || RETRYABLE_PROVIDER_STATUSES.has(existingPrimary.status)
    )) {
      transaction.set(primaryRef, {
        provisionLeaseId: leaseId,
        provisionLeaseExpiresAt: leaseExpiresAt,
        retryable: false,
        expiresAt,
        updatedAt: createdAt
      }, { merge: true });
      if (aliasRef && aliasMatches) {
        transaction.set(aliasRef, {
          provisionLeaseId: leaseId,
          provisionLeaseExpiresAt: leaseExpiresAt,
          retryable: false,
          expiresAt,
          updatedAt: createdAt
        }, { merge: true });
      }
      transaction.set(operationRef, {
        operation: 'custom_domain_connect',
        status: 'in_progress',
        hostname: normalizedHostname,
        storeId: cleanStoreId,
        ownerId: userId,
        includeWww: requestedIncludeWww,
        connectionGeneration: currentConnectionGeneration,
        leaseId,
        leaseExpiresAt,
        createdAt,
        updatedAt: createdAt,
        expiresAt
      });
      transaction.set(storeRef, {
        customDomainPending: normalizedHostname,
        customDomainStatus: existingPrimary.status,
        customDomainIncludeWww: Boolean(aliasHostname),
        customDomainUpdatedAt: createdAt
      }, { merge: true });
      return {
        domain: {
          ...existingPrimary,
          provisionLeaseId: leaseId,
          provisionLeaseExpiresAt: leaseExpiresAt,
          retryable: false,
          expiresAt,
          updatedAt: createdAt
        },
        alias: existingAlias,
        idempotencyRef: operationRef,
        deduplicated: true,
        leaseOwned: true,
        leaseId,
        returnCurrent: false
      };
    }

    const reclaiming = existingPrimary && RECLAIMABLE_STATUSES.has(existingPrimary.status);
    if (reclaiming && existingPrimary.providerDetached !== true) {
      domainError(409, 'domain_cleanup_required', 'The previous domain assignment must be cleaned up before reconnecting');
    }
    const oldStoreId = reclaiming && existingPrimary.storeId !== cleanStoreId
      ? existingPrimary.storeId
      : '';
    if (oldStoreId && /^[a-zA-Z0-9_-]{1,200}$/.test(oldStoreId)) {
      const oldStoreRef = db.collection('stores').doc(oldStoreId);
      const oldStoreSnapshot = await transaction.get(oldStoreRef);
      const oldStore = documentData(oldStoreSnapshot);
      const oldCurrent = String(oldStore?.customDomain || '').trim().toLowerCase();
      const oldPending = String(oldStore?.customDomainPending || '').trim().toLowerCase();
      if (oldStore && (oldCurrent === normalizedHostname || oldPending === normalizedHostname)) {
        transaction.set(oldStoreRef, {
          customDomain: null,
          customDomainStatus: null,
          customDomainPending: null,
          customDomainIncludeWww: false,
          customDomainUpdatedAt: createdAt
        }, { merge: true });
      }
    }

    const proofSubject = {
      hostname: normalizedHostname,
      storeId: cleanStoreId,
      ownerId: userId,
      connectionGeneration: newConnectionGeneration
    };
    const ownershipProof = createCustomDomainOwnershipProof(proofSubject, { now: createdAt });
    const localVerification = ownershipProofRecord({ ...proofSubject, ownershipProof });
    const base = {
      ...proofSubject,
      role: 'primary',
      canonicalHostname: normalizedHostname,
      includeWww: requestedIncludeWww,
      status: CUSTOM_DOMAIN_STATUSES.PROVISIONING,
      records: localVerification ? [localVerification] : [],
      verification: localVerification ? [localVerification] : [],
      ownershipProof,
      ownershipProofVerified: false,
      ownershipProofLastCheckedAt: null,
      ownershipProofVerifiedAt: null,
      ownershipProofInvalidatedAt: null,
      provider: 'vercel',
      providerChecks: 0,
      errorCode: null,
      retryable: false,
      providerDetached: false,
      providerDetachedAt: null,
      consecutiveFailures: 0,
      provisionLeaseId: leaseId,
      provisionLeaseExpiresAt: leaseExpiresAt,
      cleanupLeaseId: null,
      cleanupLeaseExpiresAt: null,
      cleanupFinalStatus: null,
      disconnectLeaseId: null,
      disconnectLeaseExpiresAt: null,
      activatedAt: null,
      disconnectedAt: null,
      expiredAt: null,
      suspendedAt: null,
      lastProviderErrorAt: null,
      instructionsServedAt: null,
      createdAt,
      updatedAt: createdAt,
      expiresAt
    };
    transaction.set(primaryRef, base, { merge: true });
    if (aliasRef) {
      transaction.set(aliasRef, {
        ...base,
        hostname: aliasHostname,
        role: 'www_redirect',
        canonicalHostname: normalizedHostname
      }, { merge: true });
    }
    transaction.set(storeRef, {
      customDomainPending: normalizedHostname,
      customDomainStatus: CUSTOM_DOMAIN_STATUSES.PROVISIONING,
      customDomainIncludeWww: Boolean(aliasHostname),
      customDomainUpdatedAt: createdAt
    }, { merge: true });
    transaction.set(operationRef, {
      operation: 'custom_domain_connect',
      status: 'in_progress',
      hostname: normalizedHostname,
      storeId: cleanStoreId,
      ownerId: userId,
      includeWww: requestedIncludeWww,
      connectionGeneration: newConnectionGeneration,
      leaseId,
      leaseExpiresAt,
      createdAt,
      updatedAt: createdAt,
      expiresAt
    });
    transaction.set(eventRef(db), {
      event: 'domain_connect_started',
      hostname: normalizedHostname,
      storeId: cleanStoreId,
      ownerId: userId,
      status: CUSTOM_DOMAIN_STATUSES.PROVISIONING,
      occurredAt: createdAt
    });
    return {
      domain: base,
      alias: aliasHostname ? { ...base, hostname: aliasHostname, role: 'www_redirect' } : null,
      idempotencyRef: operationRef,
      deduplicated: false,
      leaseOwned: true,
      leaseId,
      returnCurrent: false
    };
  });
}

async function ensureCurrentOwnershipProof(db, primary) {
  if (primary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE) return primary;
  if (!OWNERSHIP_PROOF_PENDING_STATUSES.has(primary.status)) {
    domainError(409, 'domain_connection_changed', 'The domain connection changed; refresh its status');
  }
  if (currentOwnershipProof(primary)) return primary;

  const expectedConnectionGeneration = connectionGeneration(primary);
  const expectedIdentity = {
    hostname: primary.hostname,
    storeId: primary.storeId,
    ownerId: primary.ownerId
  };
  const proofSubject = {
    ...expectedIdentity,
    connectionGeneration: expectedConnectionGeneration
  };
  const ownershipProof = createCustomDomainOwnershipProof(proofSubject);
  const localVerification = ownershipProofRecord({ ...proofSubject, ownershipProof });
  const primaryRef = domainRef(db, primary.hostname);
  const aliasHostname = primary.includeWww ? optionalWwwHostname(primary.hostname, true) : null;
  const aliasRef = aliasHostname ? domainRef(db, aliasHostname) : null;

  return db.runTransaction(async (transaction) => {
    const snapshots = await Promise.all([
      transaction.get(primaryRef),
      ...(aliasRef ? [transaction.get(aliasRef)] : [])
    ]);
    const currentPrimary = documentData(snapshots[0]);
    if (
      !currentPrimary
      || !sameConnection(currentPrimary, expectedIdentity)
      || connectionGeneration(currentPrimary) !== expectedConnectionGeneration
    ) {
      domainError(409, 'domain_connection_changed', 'The domain connection changed; refresh its status');
    }
    if (currentPrimary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE) return currentPrimary;
    if (!OWNERSHIP_PROOF_PENDING_STATUSES.has(currentPrimary.status)) {
      domainError(409, 'domain_connection_changed', 'The domain connection changed; refresh its status');
    }
    if (currentOwnershipProof(currentPrimary)) return currentPrimary;

    const issuedAt = new Date();
    const update = {
      connectionGeneration: expectedConnectionGeneration,
      ownershipProof,
      ownershipProofVerified: false,
      ownershipProofLastCheckedAt: null,
      ownershipProofVerifiedAt: null,
      ownershipProofInvalidatedAt: null,
      records: localVerification ? [localVerification] : [],
      verification: localVerification ? [localVerification] : [],
      updatedAt: issuedAt
    };
    transaction.set(primaryRef, update, { merge: true });

    const currentAlias = aliasRef ? documentData(snapshots[1]) : null;
    if (
      aliasRef
      && currentAlias
      && sameConnection(currentAlias, {
        ...expectedIdentity,
        hostname: aliasHostname
      })
      && connectionGeneration(currentAlias) === expectedConnectionGeneration
    ) {
      transaction.set(aliasRef, update, { merge: true });
    }
    return { ...currentPrimary, ...update };
  });
}

export async function reconcileCustomDomain(db, primary, {
  provider = createVercelDomainClient(),
  probe = probeCustomDomain,
  verifyOwnership = verifyCustomDomainOwnership,
  idempotencyRef: operationRef = null,
  leaseId = null,
  provision = false,
  deadline: requestedDeadline
} = {}) {
  primary = await ensureCurrentOwnershipProof(db, primary);
  const currentConnectionGeneration = connectionGeneration(primary);
  const deadline = reconciliationDeadline(requestedDeadline);
  const aliasHostname = primary.includeWww ? optionalWwwHostname(primary.hostname, true) : null;
  const alias = aliasHostname ? { ...primary, hostname: aliasHostname, role: 'www_redirect' } : null;

  let ownershipProofVerified;
  let attached = false;

  try {
    // Audit B4: the hostname may only reach the provider account after the
    // TXT ownership proof verifies. The connect call that issued the challenge
    // therefore serves ownership instructions WITHOUT attaching; the attach
    // runs on the next reconcile (connect retry or status poll) once the
    // record is live. providerAttachedAt/providerDetached make the attach
    // exactly-once per connection.
    ownershipProofVerified = primary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE
      ? hasVerifiedCustomDomainOwnership(primary)
      : await verifyOwnership(primary, { deadline });
    const attachEligible = primary.status !== CUSTOM_DOMAIN_STATUSES.ACTIVE
      && primary.providerAttachedAt == null
      && primary.providerDetached !== true;
    if ((provision || attachEligible) && ownershipProofVerified) {
      await addProviderDomain(provider, primary.hostname, { deadline });
      if (alias) await addProviderDomain(provider, alias.hostname, { redirect: primary.hostname, deadline });
      attached = true;
    }

    const [primaryProvider, aliasProvider] = await Promise.all([
      getProviderState(provider, primary.hostname, { tryVerification: !provision, deadline }),
      alias
        ? getProviderState(provider, alias.hostname, { tryVerification: !provision, deadline })
        : Promise.resolve(null)
    ]);
    const localVerification = ownershipProofRecord(primary);
    const merged = mergeRecords(primaryProvider, aliasProvider, localVerification ? [localVerification] : []);
    const providerVerified = primaryProvider.verified && (!aliasProvider || aliasProvider.verified);
    const misconfigured = primaryProvider.misconfigured || Boolean(aliasProvider?.misconfigured);
    const providerChecks = (Number(primary.providerChecks) || 0) + 1;
    const ownershipProofLastCheckedAt = new Date();
    const baseProviderUpdate = {
      records: merged.records,
      verification: merged.verification,
      providerChecks,
      providerVerified,
      providerMisconfigured: misconfigured,
      configuredBy: primaryProvider.configuredBy,
      lastProviderCheckAt: new Date(),
      ...(attached ? { providerAttachedAt: new Date() } : {}),
      ...(primary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE ? {} : {
        ownershipProofVerified,
        ownershipProofLastCheckedAt,
        ownershipProofVerifiedAt: ownershipProofVerified
          ? (primary.ownershipProofVerifiedAt || ownershipProofLastCheckedAt)
          : null
      })
    };

    if (primary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE) {
      const healthy = ownershipProofVerified
        && providerVerified
        && !misconfigured
        && await probe(primary.hostname, primary.storeId, { deadline });
      if (healthy) {
        return updateConnectionState(db, primary, alias, {
          ...baseProviderUpdate,
          status: CUSTOM_DOMAIN_STATUSES.ACTIVE,
          errorCode: null,
          retryable: false,
          consecutiveFailures: 0,
          expiresAt: null
        }, {
          activate: true,
          expectedConnectionGeneration: currentConnectionGeneration,
          expectedStatus: primary.status
        });
      }

      const failures = (Number(primary.consecutiveFailures) || 0) + 1;
      const healthErrorCode = ownershipProofVerified
        ? 'domain_health_degraded'
        : 'domain_ownership_proof_required';
      if (failures < MAX_HEALTH_FAILURES) {
        return updateConnectionState(db, primary, alias, {
          ...baseProviderUpdate,
          status: CUSTOM_DOMAIN_STATUSES.ACTIVE,
          consecutiveFailures: failures,
          errorCode: healthErrorCode,
          retryable: false,
          expiresAt: null
        }, {
          activate: true,
          expectedConnectionGeneration: currentConnectionGeneration,
          expectedStatus: primary.status
        });
      }

      const suspended = await updateConnectionState(db, primary, alias, {
        ...baseProviderUpdate,
        status: CUSTOM_DOMAIN_STATUSES.ERROR,
        consecutiveFailures: failures,
        errorCode: healthErrorCode === 'domain_ownership_proof_required'
          ? healthErrorCode
          : 'domain_health_failed',
        retryable: true,
        suspendedAt: new Date()
      }, {
        clearStore: true,
        expectedConnectionGeneration: currentConnectionGeneration,
        expectedStatus: primary.status
      });
      await writeEvent(db, 'domain_failed', suspended, { errorCode: suspended.errorCode });
      return suspended;
    }

    let status = derivePendingDomainStatus({
      verified: providerVerified && ownershipProofVerified,
      misconfigured,
      previousChecks: Number(primary.providerChecks) || 0
    });
    const shouldRecordInstructions = merged.records.length > 0 && !primary.instructionsServedAt;
    let activatedNow = false;
    if (status === CUSTOM_DOMAIN_STATUSES.SSL_PROVISIONING) {
      activatedNow = await probe(primary.hostname, primary.storeId, { deadline });
      if (activatedNow) status = CUSTOM_DOMAIN_STATUSES.ACTIVE;
    }
    const next = {
      ...baseProviderUpdate,
      status,
      errorCode: null,
      retryable: false,
      consecutiveFailures: 0,
      ...(activatedNow ? { activatedAt: new Date(), expiresAt: null } : {}),
      ...(shouldRecordInstructions ? { instructionsServedAt: new Date() } : {})
    };

    const updated = await updateConnectionState(db, primary, alias, next, {
      activate: activatedNow,
      requireOwnershipProof: activatedNow,
      idempotency: operationRef ? { ref: operationRef, status: 'completed' } : null,
      expectedLeaseId: leaseId,
      expectedConnectionGeneration: currentConnectionGeneration,
      expectedStatus: primary.status
    });
    if (shouldRecordInstructions) {
      await writeEvent(db, 'dns_instructions_served', updated, { source: 'api_response' });
    }
    if (activatedNow && updated.status === CUSTOM_DOMAIN_STATUSES.ACTIVE) {
      await writeEvent(db, 'domain_active', updated);
    }
    return updated;
  } catch (error) {
    if (primary.status === CUSTOM_DOMAIN_STATUSES.ACTIVE) {
      return updateConnectionState(db, primary, alias, {
        status: CUSTOM_DOMAIN_STATUSES.ACTIVE,
        errorCode: error instanceof CustomDomainError ? error.code : providerErrorCode(error),
        retryable: true,
        expiresAt: null,
        lastProviderErrorAt: new Date()
      }, {
        activate: true,
        expectedConnectionGeneration: currentConnectionGeneration,
        expectedStatus: primary.status
      });
    }
    if (error instanceof CustomDomainError) throw error;
    return recordProviderFailure(
      db,
      primary,
      alias,
      error,
      operationRef,
      leaseId,
      currentConnectionGeneration,
      primary.status
    );
  }
}

async function cleanupExpiredAssignment(db, candidate, {
  provider,
  now = Date.now()
} = {}) {
  const cleanupLeaseId = crypto.randomUUID();
  const cleanupLeaseExpiresAt = new Date(now + CLEANUP_LEASE_MS);
  const primaryRef = domainRef(db, candidate.hostname);
  const aliasHostname = candidate.includeWww ? optionalWwwHostname(candidate.hostname, true) : null;
  const aliasRef = aliasHostname ? domainRef(db, aliasHostname) : null;
  const storeRef = db.collection('stores').doc(candidate.storeId);

  const leased = await db.runTransaction(async (transaction) => {
    const [primarySnapshot, storeSnapshot, aliasSnapshot] = await Promise.all([
      transaction.get(primaryRef),
      transaction.get(storeRef),
      ...(aliasRef ? [transaction.get(aliasRef)] : [])
    ]);
    const current = documentData(primarySnapshot);
    if (!current) return null;
    if (RECLAIMABLE_STATUSES.has(current.status) && current.providerDetached === true) return current;

    const cleanupEligible = isPendingDomainExpired(current, now)
      || RECLAIMABLE_STATUSES.has(current.status)
      || (current.status === CUSTOM_DOMAIN_STATUSES.ERROR && current.errorCode === 'domain_cleanup_failed');
    if (!cleanupEligible) return current;
    if (leaseIsActive(current.cleanupLeaseExpiresAt, now)) {
      domainError(409, 'domain_cleanup_in_progress', 'The previous domain assignment is being cleaned up');
    }

    const store = documentData(storeSnapshot);
    const currentDomain = String(store?.customDomain || '').trim().toLowerCase();
    const pendingDomain = String(store?.customDomainPending || '').trim().toLowerCase();
    const cleanupFinalStatus = current.cleanupFinalStatus === CUSTOM_DOMAIN_STATUSES.DISCONNECTED
      || current.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTED
      ? CUSTOM_DOMAIN_STATUSES.DISCONNECTED
      : CUSTOM_DOMAIN_STATUSES.EXPIRED;
    const aliasDocumentExists = Boolean(documentData(aliasSnapshot));
    const cleanupStartedAt = new Date(now);
    const leaseUpdate = {
      status: CUSTOM_DOMAIN_STATUSES.DISCONNECTING,
      errorCode: null,
      retryable: false,
      providerDetached: false,
      ...ownershipProofInvalidation(cleanupStartedAt),
      cleanupLeaseId,
      cleanupLeaseExpiresAt,
      cleanupFinalStatus,
      updatedAt: cleanupStartedAt
    };
    transaction.set(primaryRef, leaseUpdate, { merge: true });
    if (aliasRef && aliasDocumentExists) {
      transaction.set(aliasRef, leaseUpdate, { merge: true });
    }
    if (store && (currentDomain === current.hostname || pendingDomain === current.hostname)) {
      transaction.set(storeRef, {
        customDomain: null,
        customDomainStatus: CUSTOM_DOMAIN_STATUSES.DISCONNECTING,
        customDomainPending: null,
        customDomainIncludeWww: false,
        customDomainUpdatedAt: new Date(now)
      }, { merge: true });
    }
    return { ...current, ...leaseUpdate, _aliasDocumentExists: aliasDocumentExists };
  });

  if (!leased || leased.providerDetached === true) return leased;
  if (leased.cleanupLeaseId !== cleanupLeaseId) return leased;

  try {
    await removeProviderDomains(provider, leased);
  } catch {
    const failedAt = new Date();
    const failed = await db.runTransaction(async (transaction) => {
      const [snapshot, storeSnapshot] = await Promise.all([
        transaction.get(primaryRef),
        transaction.get(storeRef)
      ]);
      const current = documentData(snapshot) || leased;
      if (current.cleanupLeaseId !== cleanupLeaseId) return current;
      const update = {
        status: CUSTOM_DOMAIN_STATUSES.ERROR,
        errorCode: 'domain_cleanup_failed',
        retryable: true,
        providerDetached: false,
        cleanupLeaseId: null,
        cleanupLeaseExpiresAt: null,
        lastProviderErrorAt: failedAt,
        updatedAt: failedAt
      };
      transaction.set(primaryRef, update, { merge: true });
      if (aliasRef && leased._aliasDocumentExists) transaction.set(aliasRef, update, { merge: true });
      const store = documentData(storeSnapshot);
      if (
        store
        && storeOwnerId(store) === leased.ownerId
        && !store.customDomain
        && !store.customDomainPending
        && store.customDomainStatus === CUSTOM_DOMAIN_STATUSES.DISCONNECTING
      ) {
        transaction.set(storeRef, {
          customDomainStatus: CUSTOM_DOMAIN_STATUSES.ERROR,
          customDomainUpdatedAt: failedAt
        }, { merge: true });
      }
      return { ...current, ...update };
    });
    await writeEvent(db, 'domain_failed', failed, { errorCode: 'domain_cleanup_failed' });
    return failed;
  }

  const detachedAt = new Date();
  const detached = await db.runTransaction(async (transaction) => {
    const [snapshot, storeSnapshot] = await Promise.all([
      transaction.get(primaryRef),
      transaction.get(storeRef)
    ]);
    const current = documentData(snapshot) || leased;
    if (current.cleanupLeaseId !== cleanupLeaseId) return current;
    const finalStatus = leased.cleanupFinalStatus === CUSTOM_DOMAIN_STATUSES.DISCONNECTED
      ? CUSTOM_DOMAIN_STATUSES.DISCONNECTED
      : CUSTOM_DOMAIN_STATUSES.EXPIRED;
    const update = {
      status: finalStatus,
      errorCode: finalStatus === CUSTOM_DOMAIN_STATUSES.EXPIRED ? 'domain_setup_expired' : null,
      retryable: finalStatus === CUSTOM_DOMAIN_STATUSES.EXPIRED,
      providerDetached: true,
      providerDetachedAt: detachedAt,
      cleanupLeaseId: null,
      cleanupLeaseExpiresAt: null,
      cleanupFinalStatus: null,
      expiredAt: finalStatus === CUSTOM_DOMAIN_STATUSES.EXPIRED ? detachedAt : current.expiredAt || null,
      updatedAt: detachedAt
    };
    transaction.set(primaryRef, update, { merge: true });
    if (aliasRef && leased._aliasDocumentExists) transaction.set(aliasRef, update, { merge: true });
    const store = documentData(storeSnapshot);
    if (
      store
      && storeOwnerId(store) === leased.ownerId
      && !store.customDomain
      && !store.customDomainPending
      && store.customDomainStatus === CUSTOM_DOMAIN_STATUSES.DISCONNECTING
    ) {
      transaction.set(storeRef, {
        customDomainStatus: finalStatus,
        customDomainUpdatedAt: detachedAt
      }, { merge: true });
    }
    return { ...current, ...update };
  });
  await writeEvent(db, detached.status === CUSTOM_DOMAIN_STATUSES.EXPIRED ? 'domain_expired' : 'domain_cleanup_completed', detached);
  return detached;
}

async function prepareDomainForReservation(db, input, options) {
  const hostname = normalizeCustomHostname(input.hostname);
  const snapshot = await domainRef(db, hostname).get();
  if (!snapshot.exists) return null;
  const current = snapshot.data() || {};
  if (RECLAIMABLE_STATUSES.has(current.status) && current.providerDetached === true) return current;

  const now = input.now || Date.now();
  const needsCleanup = isPendingDomainExpired(current, now)
    || (RECLAIMABLE_STATUSES.has(current.status) && current.providerDetached !== true)
    || (current.status === CUSTOM_DOMAIN_STATUSES.ERROR && current.errorCode === 'domain_cleanup_failed');
  if (!needsCleanup) return current;
  return cleanupExpiredAssignment(db, current, { provider: options.provider, now });
}

export async function connectCustomDomain(db, input, options = {}) {
  const provider = options.provider || createVercelDomainClient();
  const prepared = await prepareDomainForReservation(db, input, { ...options, provider });
  if (prepared?.status === CUSTOM_DOMAIN_STATUSES.ERROR && prepared.errorCode === 'domain_cleanup_failed') {
    if (sameConnection(prepared, {
      hostname: normalizeCustomHostname(input.hostname),
      storeId: String(input.storeId || '').trim(),
      ownerId: input.userId
    })) return prepared;
    domainError(409, 'domain_unavailable', 'The previous provider assignment could not be cleaned up safely');
  }

  const reservation = await reserveCustomDomain(db, input);
  const current = reservation.domain || {};
  if (!reservation.leaseOwned || reservation.returnCurrent) return current;
  return reconcileCustomDomain(db, current, {
    ...options,
    provider,
    idempotencyRef: reservation.idempotencyRef,
    leaseId: reservation.leaseId,
    provision: true
  });
}

async function ownedDomainByInput(db, { userId, hostname, storeId }) {
  let normalizedHostname = '';
  if (hostname) normalizedHostname = normalizeCustomHostname(hostname);
  if (!normalizedHostname && storeId) {
    const cleanStoreId = String(storeId).trim();
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(cleanStoreId)) {
      domainError(400, 'invalid_store_id', 'A valid store id is required');
    }
    const storeSnap = await db.collection('stores').doc(cleanStoreId).get();
    if (!storeSnap.exists || storeOwnerId(storeSnap.data() || {}) !== userId) {
      domainError(404, 'domain_not_found', 'Domain connection not found');
    }
    const store = storeSnap.data() || {};
    normalizedHostname = String(store.customDomainPending || store.customDomain || '').trim().toLowerCase();
  }
  if (!normalizedHostname) domainError(400, 'domain_lookup_required', 'hostname or storeId is required');
  const snapshot = await domainRef(db, normalizedHostname).get();
  if (!snapshot.exists) domainError(404, 'domain_not_found', 'Domain connection not found');
  const domain = snapshot.data() || {};
  const requestedStoreId = typeof storeId === 'string' ? storeId.trim() : '';
  if (
    domain.ownerId !== userId
    || domain.role !== 'primary'
    || (requestedStoreId && domain.storeId !== requestedStoreId)
  ) {
    domainError(404, 'domain_not_found', 'Domain connection not found');
  }
  return domain;
}

async function removeProviderDomains(provider, primary) {
  const aliasHostname = primary.includeWww ? optionalWwwHostname(primary.hostname, true) : null;
  if (aliasHostname) await provider.remove(aliasHostname);
  await provider.remove(primary.hostname);
}

export async function expireCustomDomain(db, primary, {
  provider = createVercelDomainClient(),
  now = Date.now()
} = {}) {
  return cleanupExpiredAssignment(db, primary, { provider, now });
}

export async function getCustomDomainStatus(db, input, options = {}) {
  const domain = await ownedDomainByInput(db, input);
  const now = options.now || Date.now();
  if (isPendingDomainExpired(domain, now)) {
    return expireCustomDomain(db, domain, options);
  }
  if (
    domain.status === CUSTOM_DOMAIN_STATUSES.ERROR
    && ['domain_cleanup_failed', 'domain_disconnect_failed'].includes(domain.errorCode)
  ) {
    return domain;
  }
  if ([CUSTOM_DOMAIN_STATUSES.DISCONNECTED, CUSTOM_DOMAIN_STATUSES.EXPIRED].includes(domain.status)) {
    if (domain.providerDetached !== true) {
      return cleanupExpiredAssignment(db, domain, {
        provider: options.provider || createVercelDomainClient(),
        now
      });
    }
    return domain;
  }
  return reconcileCustomDomain(db, domain, options);
}

export async function disconnectCustomDomain(db, input, {
  provider = createVercelDomainClient()
} = {}) {
  const now = Date.now();
  const cleanKey = safeIdempotencyKey(input.idempotencyKey);
  if (!cleanKey) domainError(400, 'missing_idempotency_key', 'A valid idempotencyKey is required');
  const primary = await ownedDomainByInput(db, input);
  const operationRef = idempotencyRef(db, input.userId, 'disconnect', cleanKey);
  const operationSnap = await operationRef.get();
  const operation = documentData(operationSnap);
  const currentConnectionGeneration = connectionGeneration(primary);
  if (operation) {
    if (operation.hostname !== primary.hostname || operation.storeId !== primary.storeId) {
      domainError(409, 'idempotency_conflict', 'The idempotency key was already used for another domain');
    }
    const operationGeneration = String(operation.connectionGeneration || '').trim();
    if (!operationGeneration) {
      if (primary.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTED && primary.providerDetached === true) return primary;
      domainError(409, 'idempotency_conflict', 'The idempotency key belongs to an earlier domain connection');
    }
    if (operationGeneration !== currentConnectionGeneration) {
      domainError(409, 'idempotency_conflict', 'The idempotency key belongs to an earlier domain connection');
    }
    if (operation.status === 'completed') return primary;
    if (operation.status === 'in_progress' && leaseIsActive(operation.leaseExpiresAt, now)) return primary;
  }
  if (primary.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTED && primary.providerDetached === true) return primary;
  if (
    primary.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTING
    && leaseIsActive(primary.disconnectLeaseExpiresAt, now)
  ) {
    domainError(409, 'domain_disconnect_in_progress', 'The domain is already being disconnected');
  }

  const aliasHostname = primary.includeWww ? optionalWwwHostname(primary.hostname, true) : null;
  const alias = aliasHostname ? { ...primary, hostname: aliasHostname, role: 'www_redirect' } : null;
  const disconnectLeaseId = crypto.randomUUID();
  const disconnectLeaseExpiresAt = new Date(now + DISCONNECT_LEASE_MS);
  const disconnectStartedAt = new Date(now);
  const disconnecting = await updateConnectionState(db, primary, alias, {
    status: CUSTOM_DOMAIN_STATUSES.DISCONNECTING,
    errorCode: null,
    retryable: false,
    providerDetached: false,
    ...ownershipProofInvalidation(disconnectStartedAt),
    disconnectLeaseId,
    disconnectLeaseExpiresAt,
    disconnectedAt: null
  }, {
    clearStore: true,
    expectedConnectionGeneration: currentConnectionGeneration,
    expectedStatus: primary.status,
    expectedDisconnectLeaseId: primary.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTING
      ? primary.disconnectLeaseId || null
      : undefined,
    idempotency: {
      ref: operationRef,
      status: 'in_progress',
      connectionGeneration: currentConnectionGeneration,
      leaseId: disconnectLeaseId,
      leaseExpiresAt: disconnectLeaseExpiresAt
    }
  });
  if (disconnecting.disconnectLeaseId !== disconnectLeaseId) {
    domainError(409, 'domain_disconnect_in_progress', 'The domain is already being disconnected');
  }

  try {
    await removeProviderDomains(provider, primary);
  } catch {
    const failed = await updateConnectionState(db, disconnecting, alias, {
      status: CUSTOM_DOMAIN_STATUSES.ERROR,
      errorCode: 'domain_disconnect_failed',
      retryable: true,
      providerDetached: false,
      disconnectLeaseId: null,
      disconnectLeaseExpiresAt: null,
      lastProviderErrorAt: new Date()
    }, {
      clearStore: true,
      expectedConnectionGeneration: currentConnectionGeneration,
      expectedDisconnectLeaseId: disconnectLeaseId,
      idempotency: {
        ref: operationRef,
        status: 'failed',
        connectionGeneration: currentConnectionGeneration
      }
    });
    if (failed.errorCode === 'domain_disconnect_failed') {
      await writeEvent(db, 'domain_failed', failed, { errorCode: 'domain_disconnect_failed' });
    }
    throw new CustomDomainError(502, 'domain_disconnect_failed', 'The domain was disabled, but provider cleanup must be retried');
  }

  const disconnected = await updateConnectionState(db, disconnecting, alias, {
    status: CUSTOM_DOMAIN_STATUSES.DISCONNECTED,
    errorCode: null,
    retryable: false,
    providerDetached: true,
    providerDetachedAt: new Date(),
    disconnectLeaseId: null,
    disconnectLeaseExpiresAt: null,
    disconnectedAt: new Date(),
    expiresAt: null
  }, {
    clearStore: true,
    expectedConnectionGeneration: currentConnectionGeneration,
    expectedDisconnectLeaseId: disconnectLeaseId,
    idempotency: {
      ref: operationRef,
      status: 'completed',
      connectionGeneration: currentConnectionGeneration
    }
  });
  if (disconnected.status === CUSTOM_DOMAIN_STATUSES.DISCONNECTED && disconnected.providerDetached === true) {
    await writeEvent(db, 'domain_disconnected', disconnected);
  }
  return disconnected;
}

export function customDomainResponse(domain) {
  return publicCustomDomain(domain);
}

export function customDomainErrorResponse(error) {
  if (error instanceof CustomDomainError) return error;
  if (error instanceof VercelDomainError) {
    return new CustomDomainError(
      error.retryable ? 503 : 502,
      providerErrorCode(error),
      error.message
    );
  }
  return new CustomDomainError(500, 'custom_domain_failed', 'Custom-domain service is temporarily unavailable');
}

export function customDomainAgeMs(domain, now = Date.now()) {
  return Math.max(0, now - timestampMillis(domain?.createdAt));
}
