import {
  getFirestoreDb,
  getRequestId,
  handleCors,
  checkRateLimit,
  sendError,
  sendOk,
  verifyAuth
} from './lib/auth-middleware.js';
import { isStorePublished } from './lib/store-publication.js';
import { createStorefrontDto } from './lib/storefront-dto.js';
import { getRequestUrl } from './lib/request-url.js';
import {
  getRequestHostname,
  isPlatformHostname,
  normalizeCustomHostname,
  resolveCustomDomain
} from './lib/custom-domain.js';

const PUBLIC_CACHE = 'public, max-age=0, s-maxage=30, stale-while-revalidate=30';
const PRIVATE_CACHE = 'private, no-store, max-age=0';

function authorizationHeader(req) {
  const value = req.headers?.authorization || req.headers?.Authorization || '';
  return typeof value === 'string' ? value.trim() : '';
}

function requestedStoreId(req) {
  const value = getRequestUrl(req).searchParams.get('id');
  if (typeof value !== 'string') return '';
  const id = value.trim();
  const hasControlCharacter = Array.from(id).some((character) => character.charCodeAt(0) < 32);
  if (!id || id.length > 200 || id.includes('/') || hasControlCharacter) return '';
  return id;
}

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function storefrontRecords(snapshot) {
  return (snapshot?.docs || [])
    .map((doc) => ({ id: doc.id, data: doc.data() || {} }))
    .sort((a, b) => timestampMillis(b.data.createdAt) - timestampMillis(a.data.createdAt));
}

function canPreviewStore(store, user) {
  if (!user?.uid) return false;
  if (user.admin === true) return true;
  if (store.userId === user.uid) return true;
  return !store.userId && store.ownerId === user.uid;
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  const authHeader = authorizationHeader(req);

  res.setHeader('Vary', 'Origin, Host, Authorization');
  res.setHeader('Cache-Control', PRIVATE_CACHE);

  if (req.method !== 'GET') {
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  // Hot anonymous read path: memory-only limiter (no Firestore write per hit)
  // absorbs scrapers and retry loops; CDN caching covers normal traffic.
  if (!(await checkRateLimit(req, res, { maxRequests: 120, windowMs: 60_000, useFirestore: false }))) return;

  try {
    const db = getFirestoreDb();
    const requestUrl = getRequestUrl(req);
    const requestedId = requestedStoreId(req);
    const hostname = getRequestHostname(req);
    const platformRequest = !hostname || isPlatformHostname(hostname);
    const domainProbe = requestUrl.searchParams.get('domainProbe') === '1';
    const customDomain = platformRequest
      ? null
      : await resolveCustomDomain(db, hostname, { allowSslProvisioning: domainProbe });
    const storeId = customDomain?.storeId || requestedId;

    if (!storeId || (!platformRequest && !customDomain) || (customDomain && requestedId && requestedId !== customDomain.storeId)) {
      return sendError(res, {
        status: platformRequest ? 400 : 404,
        code: platformRequest ? 'invalid_store_id' : 'store_not_found',
        message: platformRequest ? 'A valid store id is required' : 'Store not found',
        requestId
      });
    }

    const storeRef = db.collection('stores').doc(storeId);
    const [storeSnap, user] = await Promise.all([
      storeRef.get(),
      authHeader ? verifyAuth(req, res, { required: false }) : Promise.resolve(null)
    ]);

    if (!storeSnap.exists) {
      return sendError(res, {
        status: 404,
        code: 'store_not_found',
        message: 'Store not found',
        requestId
      });
    }

    const store = storeSnap.data() || {};
    const published = isStorePublished(store);
    const privatePreview = !published && canPreviewStore(store, user);
    if (!published && !privatePreview) {
      return sendError(res, {
        status: 404,
        code: 'store_not_found',
        message: 'Store not found',
        requestId
      });
    }

    let activeCustomHostname = '';
    if (published && platformRequest && store.customDomainStatus === 'active' && store.customDomain) {
      try {
        const candidate = normalizeCustomHostname(store.customDomain);
        const verifiedDomain = await resolveCustomDomain(db, candidate);
        if (verifiedDomain?.storeId === storeId && verifiedDomain.role === 'primary') {
          activeCustomHostname = candidate;
        }
      } catch {
        activeCustomHostname = '';
      }
    }

    const [productsSnap, categoriesSnap] = await Promise.all([
      db.collection('products').where('storeId', '==', storeId).limit(200).get(),
      db.collection('categories').where('storeId', '==', storeId).limit(50).get()
    ]);
    const storefront = createStorefrontDto({
      storeId,
      store,
      products: storefrontRecords(productsSnap),
      categories: storefrontRecords(categoriesSnap)
    });

    if (published && !authHeader) {
      res.setHeader('Cache-Control', PUBLIC_CACHE);
    }
    res.setHeader('X-MiniTiendai-Store-Id', storeId);
    if (activeCustomHostname) res.setHeader('X-MiniTiendai-Custom-Domain', activeCustomHostname);

    return sendOk(res, {
      store: storefront.store,
      products: storefront.products,
      categories: storefront.categories,
      preview: privatePreview
    });
  } catch (error) {
    console.error('[storefront]', error);
    return sendError(res, {
      status: 500,
      code: 'storefront_unavailable',
      message: 'Storefront is temporarily unavailable',
      requestId
    });
  }
}
