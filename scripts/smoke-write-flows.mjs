#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs';
import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const { FieldValue, getFirebaseAuth, getFirestoreDb } = await import('../api/lib/firebase-admin.js');
const { createPublicationUpdate, PUBLICATION_STATUS } = await import('../api/lib/store-publication.js');

const baseUrl = process.argv.find((arg) => arg.startsWith('--base-url='))?.slice('--base-url='.length)?.replace(/\/$/, '');
if (!baseUrl || !process.argv.includes('--allow-writes')) {
  throw new Error('Pass --base-url=<preview-url> --allow-writes');
}
const cookie = process.argv.find((arg) => arg.startsWith('--cookie='))?.slice('--cookie='.length) || '';
const hostname = new URL(baseUrl).hostname;
if ((hostname === 'minitiendai.com' || hostname === 'www.minitiendai.com') && !process.argv.includes('--allow-production')) {
  throw new Error('Production writes require the separate --allow-production flag');
}
const supportedSources = ['manual', 'template', 'import', 'ai'];
const requestedSources = process.argv.find((arg) => arg.startsWith('--sources='))
  ?.slice('--sources='.length)
  .split(',')
  .map((source) => source.trim())
  .filter(Boolean);
const sources = requestedSources?.length ? requestedSources : supportedSources;
const unsupportedSources = sources.filter((source) => !supportedSources.includes(source));
if (unsupportedSources.length) {
  throw new Error(`Unsupported smoke sources: ${unsupportedSources.join(', ')}`);
}

const firebaseSource = fs.readFileSync(new URL('../js/firebase.js', import.meta.url), 'utf8');
const webApiKey = /apiKey:\s*["']([^"']+)/.exec(firebaseSource)?.[1];
if (!webApiKey) throw new Error('Firebase web API key not found');

const auth = getFirebaseAuth();
const db = getFirestoreDb();
const runId = `smoke-${Date.now()}`;
const createdUsers = [];
const createdStores = [];
const storeOwnerTokens = new Map();
const idempotencyDocs = [];

async function jsonRequest(path, { method = 'GET', token = '', body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(`${path} failed with HTTP ${response.status} (${payload.error?.code || 'unknown'})`);
  }
  return payload;
}

async function expectJsonError(path, expectedStatus, expectedCode, { method = 'POST', token = '', body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status !== expectedStatus || payload.error?.code !== expectedCode) {
    throw new Error(
      `${path} expected HTTP ${expectedStatus} (${expectedCode}), received HTTP ${response.status} (${payload.error?.code || 'unknown'})`
    );
  }
}

async function createDisposableUser(index) {
  const email = `${runId}-${index}@example.com`;
  const record = await auth.createUser({ email, emailVerified: true, displayName: `Smoke User ${index}` });
  createdUsers.push(record.uid);
  await db.collection('users').doc(record.uid).set({
    uid: record.uid,
    email,
    subscriptionStatus: 'free',
    isSuperAdmin: false,
    storeCount: 0,
    storesCreated: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  const customToken = await auth.createCustomToken(record.uid);
  const exchange = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${webApiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true })
  });
  const tokenPayload = await exchange.json();
  if (!exchange.ok || !tokenPayload.idToken) throw new Error('Could not exchange the disposable custom token');
  return { uid: record.uid, email, token: tokenPayload.idToken };
}

function fixture(source, index) {
  return {
    source,
    store: {
      name: `Smoke ${source} ${index}`,
      description: `Disposable ${source} flow verification`,
      storeType: 'store',
      instagram: 'instagram.com/minitiendai_smoke'
    },
    categories: [{ id: 'cat-1', name: 'Smoke Category' }],
    products: [{ name: 'Smoke Product', description: 'Disposable test item', price: 25, categoryId: 'cat-1', stock: 10 }]
  };
}

async function deleteQuery(query) {
  const snapshot = await query.get();
  await Promise.all(snapshot.docs.map((doc) => doc.ref.delete()));
}

async function cleanup() {
  for (const storeId of createdStores) {
    await deleteQuery(db.collection('stores').doc(storeId).collection('reviews'));
    await deleteQuery(db.collection('stores').doc(storeId).collection('coupons'));
    await deleteQuery(db.collection('products').where('storeId', '==', storeId));
    await deleteQuery(db.collection('categories').where('storeId', '==', storeId));
    await deleteQuery(db.collection('orders').where('storeId', '==', storeId));
    await db.collection('stores').doc(storeId).delete();
    await db.collection('_notifications').doc(`new-store-${storeId}`).delete().catch(() => {});
  }
  await deleteQuery(db.collection('leads').where('source', '==', runId));
  await Promise.all(idempotencyDocs.map((id) => db.collection('_idempotency').doc(id).delete().catch(() => {})));
  for (const uid of createdUsers) {
    await db.collection('users').doc(uid).delete().catch(() => {});
    await auth.deleteUser(uid).catch(() => {});
  }
}

try {
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    const user = await createDisposableUser(index + 1);
    let payload = fixture(source, index + 1);

    if (source === 'ai') {
      const generated = await jsonRequest('/api/generate-store', {
        method: 'POST',
        token: user.token,
        body: { prompt: 'Una pequeña tienda mexicana de café artesanal', language: 'es', storeType: 'store' }
      });
      payload = { source, ...generated.data };
    }

    const idempotencyKey = `${runId}-${source}`;
    const created = await jsonRequest('/api/stores/create', {
      method: 'POST',
      token: user.token,
      body: { ...payload, idempotencyKey }
    });
    createdStores.push(created.storeId);
    storeOwnerTokens.set(created.storeId, user.token);
    idempotencyDocs.push(`store-${crypto.createHash('sha256').update(`${user.uid}:${idempotencyKey}`).digest('hex')}`);
    console.log(`[write-smoke] source=${source} store_create=ok`);
  }

  const checkoutStoreId = createdStores[0];
  const productSnapshot = await db.collection('products').where('storeId', '==', checkoutStoreId).limit(1).get();
  const productId = productSnapshot.docs[0]?.id;
  if (!productId) throw new Error('Created store has no product');
  const baseOrderBody = {
    storeId: checkoutStoreId,
    items: [{ id: productId, quantity: 1 }],
    paymentMethod: 'whatsapp',
    deliveryType: 'pickup',
    customerName: 'Smoke Customer',
    customerPhone: '5512345678'
  };

  await expectJsonError('/api/create-order', 409, 'store_not_published', { body: baseOrderBody });
  await db.collection('stores').doc(checkoutStoreId).update(
    createPublicationUpdate(PUBLICATION_STATUS.PUBLISHED, FieldValue.serverTimestamp())
  );

  await db.collection('products').doc(productId).update({ available: false, updatedAt: FieldValue.serverTimestamp() });
  await expectJsonError('/api/create-order', 409, 'product_unavailable', { body: baseOrderBody });
  await db.collection('products').doc(productId).update({ available: true, updatedAt: FieldValue.serverTimestamp() });
  console.log('[write-smoke] draft and unavailable-product order guards=ok');

  if (process.argv.includes('--expect-payments-disabled')) {
    const token = storeOwnerTokens.get(checkoutStoreId);
    const availability = await jsonRequest(`/api/payments/session?storeId=${checkoutStoreId}`);
    if (availability.providers?.length !== 0) throw new Error('Integrated checkout must remain unavailable in this release');
    const connections = await jsonRequest(`/api/payments/connections?storeId=${checkoutStoreId}`, { token });
    if (connections.providers?.length !== 3 || connections.providers.some(provider =>
      provider.available || provider.enabled || provider.mode !== 'live' || provider.reason !== 'provider_disabled')) {
      throw new Error('Production payment flags do not match the disabled-provider release');
    }
    const history = await jsonRequest(`/api/payments/status?storeId=${checkoutStoreId}`, { token });
    if (history.payments?.length !== 0 || history.feeBps !== 100) throw new Error('Disposable store payment report is inconsistent');
    for (const provider of ['stripe', 'mercadopago', 'paypal']) {
      await expectJsonError('/api/payments/connect', 503, 'provider_disabled', {
        token, body: { storeId: checkoutStoreId, provider, country: 'MX', acceptAgreement: true }
      });
    }
    const otherOwnerToken = [...storeOwnerTokens.values()].find(value => value !== token);
    if (otherOwnerToken) {
      await expectJsonError(`/api/payments/connections?storeId=${checkoutStoreId}`, 403, 'payment_store_forbidden', { method: 'GET', token: otherOwnerToken });
      await expectJsonError(`/api/payments/status?storeId=${checkoutStoreId}`, 403, 'payment_forbidden', { method: 'GET', token: otherOwnerToken });
    }
    console.log('[write-smoke] disabled payment providers, owner report, and account isolation=ok');
  }

  await db.collection('stores').doc(checkoutStoreId).collection('coupons').doc('smoke-coupon').set({
    code: 'SMOKE10', active: true, discountType: 'percentage', discountValue: 10, usedCount: 0
  });

  await jsonRequest('/api/coupons/validate', {
    method: 'POST',
    body: { storeId: checkoutStoreId, code: 'SMOKE10', subtotal: 25 }
  });
  const orderKey = `${runId}-order`;
  const order = await jsonRequest('/api/create-order', {
    method: 'POST',
    body: {
      ...baseOrderBody,
      customerEmail: `${runId}@example.com`,
      couponCode: 'SMOKE10',
      shippingMethod: 'pickup',
      idempotencyKey: orderKey
    }
  });
  idempotencyDocs.push(`order-${crypto.createHash('sha256').update(`${checkoutStoreId}:${orderKey}`).digest('hex')}`);
  await jsonRequest(`/api/track-order?orderNumber=${encodeURIComponent(order.orderNumber)}&email=${encodeURIComponent(`${runId}@example.com`)}`);
  await jsonRequest('/api/reviews', {
    method: 'POST',
    body: { storeId: checkoutStoreId, productId, reviewerName: 'Smoke Reviewer', comment: 'Disposable verification review', rating: 5 }
  });
  await jsonRequest('/api/leads', {
    method: 'POST',
    body: { name: 'Smoke Lead', email: `${runId}@example.com`, businessType: 'retail', interest: 'setup', source: runId }
  });
  console.log('[write-smoke] checkout, coupon, tracking, review, and lead flows=ok');
} finally {
  await cleanup();
  console.log('[write-smoke] disposable data cleanup=ok');
}
