import crypto from 'crypto';
import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';
import { applyStoreDesignFields } from '../lib/store-design.js';
import { sanitizeStoreMerchandising } from '../lib/store-merchandising.js';
import { sendAdminNotification } from '../notify.js';
import { normalizeSocialProfile } from '../lib/social-links.js';
import { enrichProductsWithPhotos, normalizeHttpsImageUrl, sanitizeImageSearchQuery } from '../lib/product-images.js';
import { createPublicationUpdate, PUBLICATION_STATUS } from '../lib/store-publication.js';
import { STORE_LIFECYCLE_STATUS } from '../lib/store-lifecycle.js';
import { assertStoreCreationAllowed, assertStoreNameAvailable } from '../lib/store-limits.js';
import { normalizeGrowthContext } from '../lib/growth-context.js';
import { buildCreationReviewState, normalizeGenerationCurrency, PRICE_STATUS } from '../lib/generated-store-review.js';

const SOURCES = new Set(['ai', 'template', 'manual', 'import']);
const LOCALES = new Set(['es', 'en', 'pt']);
const MAX_CATEGORIES = 25;
const MAX_PRODUCTS = 100;
const MAX_ENRICHED_PRODUCTS = 18;

function text(value, maxLength) {
  return sanitizePrompt(value, { maxLength });
}

function list(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, maxItems)
    .map((item) => text(item, maxLength))
    .filter(Boolean);
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : fallback;
}

function normalizeLocales(store) {
  const defaultLocale = LOCALES.has(store?.defaultLocale) ? store.defaultLocale : 'es';
  // Additional languages become public only through reviewed catalog activation.
  // Supplied translations are retained below, but cannot enable themselves.
  return { defaultLocale, enabledLocales: [defaultLocale] };
}

function normalizeTranslations(value, fields) {
  const output = {};
  for (const locale of LOCALES) {
    if (!value?.[locale] || typeof value[locale] !== 'object') continue;
    const translated = {};
    fields.forEach(([field, maxLength]) => {
      const clean = text(value[locale][field], maxLength);
      if (clean) translated[field] = clean;
    });
    if (Object.keys(translated).length > 0) output[locale] = translated;
  }
  return output;
}

function normalizeVariants(value) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 10)
    .map((group) => ({
      name: text(group?.name, 50),
      required: group?.required !== false,
      options: list(group?.options, 30, 100)
    }))
    .filter((group) => group.name && group.options.length > 0);
}

export function normalizeStore(raw, { uid, email, source }) {
  const sourceStore = raw && typeof raw === 'object' ? raw : {};
  const storeType = sourceStore.storeType === 'menu' ? 'menu' : 'store';
  const locales = normalizeLocales(sourceStore);
  const store = {
    userId: uid,
    name: text(sourceStore.name, 120) || (storeType === 'menu' ? 'Mi Menú Digital' : 'Mi Tienda'),
    description: text(sourceStore.description, 1000),
    email: text(sourceStore.email, 200) || email || '',
    phone: text(sourceStore.phone, 40),
    address: text(sourceStore.address, 300),
    industry: text(sourceStore.industry, 100) || (storeType === 'menu' ? 'Gastronomía' : 'Comercio'),
    keywords: Array.isArray(sourceStore.keywords)
      ? list(sourceStore.keywords, 20, 60)
      : list(String(sourceStore.keywords || '').split(','), 20, 60),
    hours: text(sourceStore.hours || sourceStore.businessHours, 500),
    businessHours: text(sourceStore.businessHours || sourceStore.hours, 500),
    theme: text(sourceStore.theme, 40),
    designPreset: text(sourceStore.designPreset, 40),
    designSettings: sourceStore.designSettings,
    storeType,
    // Integrated payments are only activated for MXN in the current rollout;
    // normalization pins the store to that contract (legacy stores default
    // through `store.currency || 'MXN'` reads elsewhere).
    currency: normalizeGenerationCurrency(sourceStore.currency),
    defaultLocale: locales.defaultLocale,
    enabledLocales: locales.enabledLocales,
    translations: normalizeTranslations(sourceStore.translations, [
      ['name', 120],
      ['description', 1000]
    ]),
    creationSource: source,
    isAIGenerated: source === 'ai',
    isTemplateBased: source === 'template',
    templateId: source === 'template' ? text(sourceStore.templateId, 100) || null : null
  };

  for (const field of ['instagram', 'facebook', 'tiktok', 'twitter', 'youtube', 'linkedin']) {
    store[field] = normalizeSocialProfile(field, text(sourceStore[field], 300));
  }
  const merchandising = sanitizeStoreMerchandising(sourceStore.merchandising);
  if (merchandising) store.merchandising = merchandising;
  return applyStoreDesignFields(
    { ...store, ...createPublicationUpdate(PUBLICATION_STATUS.DRAFT) },
    store
  );
}

function normalizeCategories(rawCategories) {
  return rawCategories.map((category, index) => ({
    clientId: text(category?.id, 100) || String(index),
    name: text(category?.name, 120) || `Categoría ${index + 1}`,
    description: text(category?.description, 500),
    translations: normalizeTranslations(category?.translations, [
      ['name', 120],
      ['description', 500]
    ]),
    order: index
  }));
}

function normalizeImageCredit(value) {
  if (!value || typeof value !== 'object') return null;
  const credit = {
    attribution: text(value.attribution, 260),
    creator: text(value.creator, 160),
    creatorUrl: normalizeHttpsImageUrl(value.creatorUrl),
    license: text(value.license, 60),
    licenseUrl: normalizeHttpsImageUrl(value.licenseUrl),
    sourceUrl: normalizeHttpsImageUrl(value.sourceUrl),
    provider: text(value.provider, 60)
  };
  return Object.values(credit).some(Boolean) ? credit : null;
}

export function normalizeProducts(rawProducts, options = {}) {
  const aiSource = options.aiSource === true;
  return rawProducts.map((product, index) => {
    const entry = {
      name: text(product?.name, 120) || `Producto ${index + 1}`,
      description: text(product?.description, 2000),
      shortDescription: text(product?.shortDescription, 240),
      price: number(product?.price),
      originalPrice: product?.originalPrice == null ? null : number(product.originalPrice),
      categoryId: text(product?.categoryId, 100),
      categoryIndex: Number.isInteger(product?.categoryIndex) ? product.categoryIndex : 0,
      image: normalizeHttpsImageUrl(product?.imageUrl || product?.image),
      imageUrl: normalizeHttpsImageUrl(product?.imageUrl || product?.image),
      imageSearchQuery: sanitizeImageSearchQuery(product?.imageSearchQuery),
      imageCredit: normalizeImageCredit(product?.imageCredit),
      available: product?.available !== false,
      stock: typeof product?.stock === 'number' && product.stock >= 0 ? Math.floor(product.stock) : null,
      variants: normalizeVariants(product?.variants),
      translations: normalizeTranslations(product?.translations, [
        ['name', 120],
        ['description', 2000],
        ['shortDescription', 240]
      ])
    };
    if (aiSource) {
      // AI-generated catalogs keep the price provenance decided by the shared
      // finalizer: an invalid generated price stays an explicit null
      // ("unconfirmed") instead of silently becoming a sellable number, and
      // merchant-reviewed entries are preserved as such.
      const rawPrice = typeof product?.price === 'number' ? product.price : parseFloat(product?.price);
      const hasPrice = Number.isFinite(rawPrice) && rawPrice >= 0;
      if (!hasPrice) {
        entry.price = null;
        entry.priceStatus = PRICE_STATUS.UNCONFIRMED;
      } else if (product?.priceStatus === PRICE_STATUS.MERCHANT) {
        entry.priceStatus = PRICE_STATUS.MERCHANT;
      } else {
        entry.priceStatus = PRICE_STATUS.SUGGESTED;
      }
    }
    return entry;
  });
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 4, windowMs: 60_000, user }))) return;

  const body = req.body || {};
  const source = SOURCES.has(body.source) ? body.source : 'manual';
  const rawCategories = Array.isArray(body.categories) ? body.categories : [];
  const rawProducts = Array.isArray(body.products) ? body.products : [];
  if (rawCategories.length > MAX_CATEGORIES || rawProducts.length > MAX_PRODUCTS) {
    return sendError(res, {
      status: 400,
      code: 'creation_payload_too_large',
      message: 'Máximo 25 categorías y 100 productos',
      requestId
    });
  }

  const key =
    typeof body.idempotencyKey === 'string' ? body.idempotencyKey.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64) : '';
  if (!key) {
    return sendError(res, {
      status: 400,
      code: 'missing_idempotency_key',
      message: 'idempotencyKey is required',
      requestId
    });
  }

  const db = getFirestoreDb();
  const store = normalizeStore(body.store, { uid: user.uid, email: user.email, source });
  if (source === 'ai' || source === 'template') {
    // Server-owned review state: the client cannot set or clear it (Firestore
    // rules freeze the field), and publication stays blocked until the
    // merchant confirms the suggested commercial facts through
    // POST /api/stores/review. Template catalogs carry platform-authored
    // example prices and merchandising, exactly like AI packages, so they get
    // the same one-click fact confirmation instead of publishing blind.
    store.aiReview = buildCreationReviewState(body.store?.review);
  }
  const categories = normalizeCategories(rawCategories);
  let products = normalizeProducts(rawProducts, { aiSource: source === 'ai' || source === 'template' });
  const idempotencyId = `store-${crypto.createHash('sha256').update(`${user.uid}:${key}`).digest('hex')}`;
  const idempotencyRef = db.collection('_idempotency').doc(idempotencyId);
  const storeRef = db.collection('stores').doc();
  const userRef = db.collection('users').doc(user.uid);

  try {
    // Reject duplicate/ineligible creation before contacting the external photo
    // provider. The transaction below repeats these checks to preserve race safety.
    const [preflightIdempotencySnap, preflightUserSnap, preflightStoresSnap] = await Promise.all([
      idempotencyRef.get(),
      userRef.get(),
      db.collection('stores').where('userId', '==', user.uid).get()
    ]);
    if (preflightIdempotencySnap.exists) {
      return sendOk(res, { ...preflightIdempotencySnap.data(), deduplicated: true });
    }
    const preflightUserData = preflightUserSnap.exists ? preflightUserSnap.data() : {};
    const preflightStores = preflightStoresSnap.docs.map((doc) => doc.data() || {});
    assertStoreCreationAllowed(user, preflightUserData, preflightStores, store.storeType);
    // Reject duplicate active names before contacting the external photo
    // provider; the transaction below repeats the check for race safety.
    assertStoreNameAvailable(preflightStores, store.name);

    if ((source === 'ai' || source === 'template') && products.some((product) => !product.imageUrl)) {
      products = await enrichProductsWithPhotos(products, categories, {
        storeType: store.storeType,
        industry: store.industry,
        timeoutMs: 2800,
        maxProducts: MAX_ENRICHED_PRODUCTS,
        concurrency: 4,
        maxAttempts: 3
      });
    }

    const categoryRefs = categories.map(() => db.collection('categories').doc());
    const productRefs = products.map(() => db.collection('products').doc());
    const result = await db.runTransaction(async (transaction) => {
      const [idempotencySnap, userSnap, storesSnap] = await Promise.all([
        transaction.get(idempotencyRef),
        transaction.get(userRef),
        transaction.get(db.collection('stores').where('userId', '==', user.uid))
      ]);

      if (idempotencySnap.exists) {
        return { ...idempotencySnap.data(), deduplicated: true };
      }

      const userData = userSnap.exists ? userSnap.data() : {};
      const existingStores = storesSnap.docs.map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
      const limit = assertStoreCreationAllowed(user, userData, existingStores, store.storeType);
      assertStoreNameAvailable(existingStores, store.name);

      const timestamp = FieldValue.serverTimestamp();
      transaction.set(storeRef, {
        ...store,
        ...(normalizeGrowthContext(body.acquisition) ? { acquisition: normalizeGrowthContext(body.acquisition) } : {}),
        ...createPublicationUpdate(PUBLICATION_STATUS.DRAFT, timestamp),
        lifecycleStatus: STORE_LIFECYCLE_STATUS.ACTIVE,
        milestoneSchemaVersion: 1,
        firstPublicationStatus: 'not_yet_published',
        lifecycleStatusUpdatedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp
      });

      const categoryByClientId = new Map();
      categories.forEach((category, index) => {
        categoryByClientId.set(category.clientId, categoryRefs[index].id);
        transaction.set(categoryRefs[index], {
          storeId: storeRef.id,
          ownerId: user.uid,
          userId: user.uid,
          name: category.name,
          description: category.description,
          translations: category.translations,
          order: category.order,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      });

      products.forEach((product, index) => {
        const categoryId =
          categoryByClientId.get(product.categoryId) ||
          categoryRefs[product.categoryIndex]?.id ||
          categoryRefs[0]?.id ||
          null;
        const productDoc = {
          storeId: storeRef.id,
          ownerId: user.uid,
          userId: user.uid,
          name: product.name,
          description: product.description,
          shortDescription: product.shortDescription,
          price: product.price,
          categoryId,
          image: product.image,
          imageUrl: product.imageUrl,
          imageSearchQuery: product.imageSearchQuery,
          available: product.available,
          variants: product.variants,
          translations: product.translations,
          createdAt: timestamp,
          updatedAt: timestamp
        };
        if (product.imageCredit) productDoc.imageCredit = product.imageCredit;
        if (product.originalPrice != null) productDoc.originalPrice = product.originalPrice;
        if (product.stock != null) productDoc.stock = product.stock;
        if (product.priceStatus) productDoc.priceStatus = product.priceStatus;
        transaction.set(productRefs[index], productDoc);
      });

      const storeCount = limit.activeStoreCount + 1;
      const previousLifetimeCount = Math.max(Number(userData.storesCreated) || 0, existingStores.length);
      transaction.set(
        userRef,
        {
          storeCount,
          storesCreated: previousLifetimeCount + 1,
          updatedAt: timestamp
        },
        { merge: true }
      );

      const response = {
        storeId: storeRef.id,
        storeName: store.name,
        storeType: store.storeType,
        categoryCount: categories.length,
        productCount: products.length
      };
      transaction.set(idempotencyRef, { ...response, createdAt: timestamp });
      return response;
    });

    try {
      await sendAdminNotification('new_store', {
        storeName: result.storeName,
        storeType: result.storeType,
        ownerEmail: user.email || ''
      }, { idempotencyKey: `new-store-${result.storeId}` });
    } catch (notificationError) {
      console.warn('[stores/create] notification unavailable:', notificationError.message);
    }

    return sendOk(res, result);
  } catch (error) {
    if (error.status) {
      return sendError(res, { status: error.status, code: error.code, message: error.message, requestId });
    }
    console.error('[stores/create]', error);
    return sendError(res, {
      status: 500,
      code: 'store_creation_failed',
      message: 'No se pudo crear el negocio',
      requestId
    });
  }
}
