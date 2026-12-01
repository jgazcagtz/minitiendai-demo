import {
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';

const PRIVATE_CACHE = 'private, no-store, max-age=0';
const OMITTED_EXPORT_KEYS = new Set([
  'adminNotes',
  'adminSettings',
  'customClaims',
  'internalMetadata',
  'internalNotes',
  'providerResponse',
  'rawResponse',
  'serverMetadata',
  'webhookPayload'
]);
const OMITTED_PROFILE_KEYS = new Set([
  'admin',
  'hasMultipleStores',
  'isSuperAdmin',
  'permissions',
  'roles'
]);
const SENSITIVE_KEY_PATTERN = /(password|secret|private.?key|api.?key|access.?token|refresh.?token|id.?token|session.?cookie|authorization|signature)/i;

function shouldOmitKey(key, omittedKeys = OMITTED_EXPORT_KEYS) {
  return key.startsWith('_') || omittedKeys.has(key) || SENSITIVE_KEY_PATTERN.test(key);
}

function safeIsoDate(value) {
  try {
    const date = value instanceof Date ? value : value.toDate();
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  } catch {
    return null;
  }
}

/**
 * Convert Firestore-specific values into portable JSON without walking SDK
 * objects (which can contain credentials, clients and circular references).
 */
export function serializeFirestoreValue(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return null;

  if (value instanceof Date || typeof value.toDate === 'function') {
    return safeIsoDate(value);
  }
  if (typeof value.toBase64 === 'function') {
    return { type: 'base64', data: value.toBase64() };
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return { type: 'base64', data: value.toString('base64') };
  }
  if (value instanceof Uint8Array) {
    return { type: 'base64', data: Buffer.from(value).toString('base64') };
  }
  if (Number.isFinite(value.latitude) && Number.isFinite(value.longitude)) {
    return { latitude: value.latitude, longitude: value.longitude };
  }
  if (typeof value.path === 'string' && value.firestore) {
    return { path: value.path };
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeFirestoreValue(item, seen));
  }
  if (seen.has(value)) return null;
  seen.add(value);

  const output = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    if (shouldOmitKey(key) || nestedValue === undefined || typeof nestedValue === 'function') continue;
    output[key] = serializeFirestoreValue(nestedValue, seen);
  }
  seen.delete(value);
  return output;
}

function exportRecord(snapshot, extra = {}) {
  const data = serializeFirestoreValue(snapshot.data() || {});
  return { ...data, id: snapshot.id, ...extra };
}

function exportRecords(snapshot, predicate = () => true, extra = {}) {
  return (snapshot?.docs || [])
    .filter((doc) => predicate(doc.data() || {}))
    .map((doc) => exportRecord(doc, extra));
}

function exportOptionalDocument(snapshot, extra = {}) {
  return snapshot?.exists ? [exportRecord(snapshot, extra)] : [];
}

function exportProfile(snapshot) {
  if (!snapshot?.exists) return null;
  const data = snapshot.data() || {};
  const profile = {};
  for (const [key, value] of Object.entries(data)) {
    if (shouldOmitKey(key, new Set([...OMITTED_EXPORT_KEYS, ...OMITTED_PROFILE_KEYS]))) continue;
    profile[key] = serializeFirestoreValue(value);
  }
  return { ...profile, id: snapshot.id };
}

function exportSupportTickets(snapshot, uid) {
  return exportRecords(snapshot, (data) => data.userId === uid).map((ticket) => {
    const replies = Array.isArray(ticket.replies)
      ? ticket.replies.map((reply) => ({
        message: typeof reply?.message === 'string' ? reply.message : '',
        sentAt: serializeFirestoreValue(reply?.sentAt)
      }))
      : [];
    return { ...ticket, replies };
  });
}

function accountIdentity(user) {
  return {
    uid: user.uid,
    email: typeof user.email === 'string' ? user.email : null,
    emailVerified: user.email_verified === true,
    displayName: typeof user.name === 'string' ? user.name : null,
    phoneNumber: typeof user.phone_number === 'string' ? user.phone_number : null,
    photoURL: typeof user.picture === 'string' ? user.picture : null
  };
}

async function readStoreCollections(db, storeSnapshots) {
  const children = await Promise.all(storeSnapshots.map(async (storeSnapshot) => {
    const storeId = storeSnapshot.id;
    const storeRef = db.collection('stores').doc(storeId);
    const [products, categories, reviews, coupons] = await Promise.all([
      db.collection('products').where('storeId', '==', storeId).get(),
      db.collection('categories').where('storeId', '==', storeId).get(),
      storeRef.collection('reviews').get(),
      storeRef.collection('coupons').get()
    ]);
    return {
      products: exportRecords(products, (data) => data.storeId === storeId),
      categories: exportRecords(categories, (data) => data.storeId === storeId),
      reviews: exportRecords(reviews, () => true, { storeId }),
      coupons: exportRecords(coupons, () => true, { storeId })
    };
  }));

  return children.reduce((combined, child) => ({
    products: combined.products.concat(child.products),
    categories: combined.categories.concat(child.categories),
    reviews: combined.reviews.concat(child.reviews),
    coupons: combined.coupons.concat(child.coupons)
  }), { products: [], categories: [], reviews: [], coupons: [] });
}

export async function buildAccountExport(db, user, now = new Date()) {
  const uid = user.uid;
  const [
    profileSnapshot,
    storesSnapshot,
    ordersSnapshot,
    paymentsSnapshot,
    subscriptionSnapshot,
    domainPurchaseSnapshot,
    premiumPurchaseSnapshot,
    supportSnapshot
  ] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('stores').where('userId', '==', uid).get(),
    db.collection('orders').where('ownerId', '==', uid).get(),
    db.collection('payments').where('userId', '==', uid).get(),
    db.collection('subscriptions').doc(uid).get(),
    db.collection('domain_purchases').doc(uid).get(),
    db.collection('premium_store_purchases').doc(uid).get(),
    db.collection('support_messages').where('userId', '==', uid).get()
  ]);

  const ownedStores = (storesSnapshot?.docs || []).filter((doc) => doc.data()?.userId === uid);
  const storeCollections = await readStoreCollections(db, ownedStores);
  const data = {
    profile: exportProfile(profileSnapshot),
    stores: ownedStores.map((doc) => exportRecord(doc)),
    products: storeCollections.products,
    categories: storeCollections.categories,
    orders: exportRecords(ordersSnapshot, (record) => record.ownerId === uid),
    payments: exportRecords(paymentsSnapshot, (record) => record.userId === uid),
    subscriptions: exportOptionalDocument(subscriptionSnapshot),
    purchases: {
      domains: exportOptionalDocument(domainPurchaseSnapshot, { type: 'domain' }),
      premiumStores: exportOptionalDocument(premiumPurchaseSnapshot, { type: 'premium_store' })
    },
    supportTickets: exportSupportTickets(supportSnapshot, uid),
    reviews: storeCollections.reviews,
    coupons: storeCollections.coupons
  };
  const counts = {
    stores: data.stores.length,
    products: data.products.length,
    categories: data.categories.length,
    orders: data.orders.length,
    payments: data.payments.length,
    subscriptions: data.subscriptions.length,
    purchases: data.purchases.domains.length + data.purchases.premiumStores.length,
    supportTickets: data.supportTickets.length,
    reviews: data.reviews.length,
    coupons: data.coupons.length
  };

  return {
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    account: accountIdentity(user),
    data,
    counts
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', PRIVATE_CACHE);
  res.setHeader('Pragma', 'no-cache');
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'GET') {
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 3, windowMs: 60 * 60 * 1000, user }))) return;

  try {
    const accountExport = await buildAccountExport(getFirestoreDb(), user);
    const date = accountExport.exportedAt.slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="minitiendai-datos-${date}.json"`);
    return sendOk(res, {
      filename: `minitiendai-datos-${date}.json`,
      export: accountExport
    });
  } catch (error) {
    console.error('[account/export]', error);
    return sendError(res, {
      status: 500,
      code: 'account_export_failed',
      message: 'No se pudo preparar la exportación de datos',
      requestId
    });
  }
}
