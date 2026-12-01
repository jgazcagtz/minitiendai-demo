import {
  getFirestoreDb,
  getRequestId,
  handleCors,
  checkRateLimit,
  sendError
} from './lib/auth-middleware.js';
import { isStorePublished } from './lib/store-publication.js';
import { getRequestUrl } from './lib/request-url.js';
import { getRequestHostname, isPlatformHostname, resolveCustomDomain } from './lib/custom-domain.js';

const PUBLIC_CACHE = 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400';
const PRIVATE_CACHE = 'private, no-store, max-age=0';
// Same installable fallback icons the platform manifest ships, so a store
// without a logo still satisfies installability requirements.
const FALLBACK_ICONS = Object.freeze([
  Object.freeze({ sizes: '192x192', type: 'image/svg+xml', purpose: 'any', src: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTkyIiBoZWlnaHQ9IjE5MiIgdmlld0JveD0iMCAwIDE5MiAxOTIiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIxOTIiIGhlaWdodD0iMTkyIiByeD0iMjQiIGZpbGw9IiNmZjMxMzEiLz4KPHN2ZyB4PSI0OCIgeT0iNDgiIHdpZHRoPSI5NiIgaGVpZ2h0PSI5NiIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJ3aGl0ZSI+CjxwYXRoIGQ9Ik0xMiAyQzEzLjEgMiAxNCAyLjkgMTQgNFY2QzE1LjEgNiAxNiA2LjkgMTYgOFYxMEMxNy4xIDEwIDE4IDEwLjkgMTggMTJWMTRDMTkuMSAxNCAyMCAxNC45IDIwIDE2VjE4QzIxLjEgMTggMjIgMTguOSAyMiAyMEgyQzIuOSAyMCAyIDE5LjEgMiAxOFYxNkMzIDE2IDQgMTUuMSA0IDE0VjEyQzUgMTIgNiAxMS4xIDYgMTBWOEM3IDggOCA3LjEgOCA2VjRDOSA0IDEwIDMuMSAxMCAySDEyWiIvPgo8L3N2Zz4KPC9zdmc+' }),
  Object.freeze({ sizes: '512x512', type: 'image/svg+xml', purpose: 'any', src: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNTEyIiBoZWlnaHQ9IjUxMiIgdmlld0JveD0iMCAwIDUxMiA1MTIiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSI1MTIiIGhlaWdodD0iNTEyIiByeD0iNjQiIGZpbGw9IiNmZjMxMzEiLz4KPHN2ZyB4PSIxMjgiIHk9IjEyOCIgd2lkdGg9IjI1NiIgaGVpZ2h0PSIyNTYiIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0id2hpdGUiPgo8cGF0aCBkPSJNMTIgMkMxMy4xIDIgMTQgMi45IDE0IDRWNkMxNS4xIDYgMTYgNi45IDE2IDhWMTBDMTcuMSAxMCAxOCAxMC45IDE4IDEyVjE0QzE5LjEgMTQgMjAgMTQuOSAyMCAxNlYxOEMyMS4xIDE4IDIyIDE4LjkgMjIgMjBIMkMyLjkgMjAgMiAxOS4xIDIgMThWMTZDMiAxNiA0IDE1LjEgNCAxNFYxMkM1IDEyIDYgMTEuMSA2IDEwVjhDNyA4IDggNy4xIDggNlY0QzkgNCAxMCAzLjEgMTAgMkgxMloiLz4KPC9zdmc+Cjwvc3ZnPg==' })
]);

function requestedStoreId(req) {
  const value = getRequestUrl(req).searchParams.get('id');
  if (typeof value !== 'string') return '';
  const id = value.trim();
  const hasControlCharacter = Array.from(id).some((character) => character.charCodeAt(0) < 32);
  if (!id || id.length > 200 || id.includes('/') || hasControlCharacter) return '';
  return id;
}

function iconTypeForLogo(url) {
  try {
    const extension = new URL(url).pathname.split('.').pop()?.toLowerCase();
    if (extension === 'png') return 'image/png';
    if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
    if (extension === 'webp') return 'image/webp';
    if (extension === 'svg') return 'image/svg+xml';
  } catch { /* Relative or invalid logo URL. */ }
  return '';
}

function accentColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value).toLowerCase() : '#c81e1e';
}

export function buildStoreManifest({ store, storeId, sameOriginStorefront }) {
  const name = String(store.name || store.storeName || '').trim().slice(0, 120) || 'Tienda MiniTiendAI';
  const description = String(store.description || '').trim().slice(0, 200);
  const startUrl = sameOriginStorefront ? '/' : `/tienda/${encodeURIComponent(storeId)}`;
  // Audit B7: manifest icons must be https — an http/data logo would either
  // break installability or smuggle content into the manifest origin.
  const rawLogo = typeof store.logoUrl === 'string' && store.logoUrl ? store.logoUrl : (typeof store.logo === 'string' ? store.logo : '');
  const logoUrl = rawLogo.startsWith('https://') ? rawLogo : '';
  const icons = [];
  if (logoUrl && logoUrl.length <= 2000) {
    const type = iconTypeForLogo(logoUrl);
    icons.push({ src: logoUrl, sizes: 'any', ...(type ? { type } : {}), purpose: 'any' });
  }
  icons.push(...FALLBACK_ICONS);
  return {
    id: startUrl,
    name,
    short_name: name.slice(0, 12),
    ...(description ? { description } : {}),
    start_url: startUrl,
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#ffffff',
    theme_color: accentColor(store.designSettings?.accentColor),
    icons,
    categories: ['shopping']
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Vary', 'Origin, Host');
  res.setHeader('Cache-Control', PRIVATE_CACHE);

  if (req.method !== 'GET') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  // Distributed per-IP limiter (Firestore backend, memory fallback on
  // error — same backend as store-view.js). Security W7 (2026-11-20): the
  // former useFirestore:false flag made the cap per-instance, i.e. N x the
  // intended budget across Vercel instances. Cost trade-off accepted: one
  // Firestore txn per uncached request; CDN s-maxage=300 below absorbs
  // normal browse traffic.
  if (!(await checkRateLimit(req, res, { maxRequests: 120, windowMs: 60_000 }))) return;

  try {
    const db = getFirestoreDb();
    const requestedId = requestedStoreId(req);
    const hostname = getRequestHostname(req);
    const platformRequest = !hostname || isPlatformHostname(hostname);
    const customDomain = platformRequest ? null : await resolveCustomDomain(db, hostname);
    const storeId = customDomain?.storeId || requestedId;

    if (!storeId || (!platformRequest && !customDomain) || (customDomain && requestedId && requestedId !== customDomain.storeId)) {
      return sendError(res, {
        status: 404,
        code: 'store_not_found',
        message: 'Store not found',
        requestId
      });
    }

    const storeSnap = await db.collection('stores').doc(storeId).get();
    if (!storeSnap.exists) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const store = storeSnap.data() || {};
    // Only published stores expose an installable app identity.
    if (!isStorePublished(store)) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }

    const manifest = buildStoreManifest({ store, storeId, sameOriginStorefront: Boolean(customDomain) });
    res.setHeader('Cache-Control', PUBLIC_CACHE);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-MiniTiendai-Store-Id', storeId);
    // Raw manifest JSON: the browser parses this directly, so the API envelope
    // (ok/requestId) must not wrap it.
    res.setHeader('content-type', 'application/manifest+json; charset=utf-8');
    res.status(200).send(JSON.stringify(manifest));
    return;
  } catch (error) {
    console.error('[store-manifest]', error);
    return sendError(res, {
      status: 500,
      code: 'manifest_unavailable',
      message: 'Manifest is temporarily unavailable',
      requestId
    });
  }
}
