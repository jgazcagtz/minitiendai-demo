// POST /api/stores/settings — server-mediated owner settings save.
//
// The dashboard used to write the settings form directly to Firestore. That
// made the client payload and the rules allow-list two copies of the same
// contract, and the 2026-11-10 P0 showed what happens when they drift: rules
// denied every save. This endpoint is the single writer for merchant-editable
// store fields (Admin SDK bypasses rules): explicit field allow-list, typed
// validation, server timestamp. `name` stays on /api/stores/rename
// (transactional duplicate-name guard); `storeType` is admin-only; `updatedAt`
// is server-owned.
import { FieldValue, checkCsrf, checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';
import { GENERATION_CURRENCIES } from '../lib/generated-store-review.js';

const STRING_FIELDS = Object.freeze({
  description: 1000,
  industry: 120,
  email: 254,
  phone: 40,
  address: 500,
  whatsappNumber: 20,
  hours: 200,
  logo: 2048,
  logoUrl: 2048,
  paypalMeLink: 2048,
  mercadoPagoLink: 2048,
  theme: 60,
  designPreset: 60,
  instagram: 2048,
  facebook: 2048,
  tiktok: 2048,
  twitter: 2048,
  youtube: 2048,
  linkedin: 2048
});
const OBJECT_FIELDS = Object.freeze(['seo', 'shipping', 'assistant', 'merchandising', 'designSettings']);
const URL_FIELDS = Object.freeze(['logo', 'logoUrl', 'paypalMeLink', 'mercadoPagoLink']);
const SOCIAL_FIELDS = Object.freeze(['instagram', 'facebook', 'tiktok', 'twitter', 'youtube', 'linkedin']);
const MAX_OBJECT_CHARS = 20_000;
const MAX_KEYWORDS = 30;

function cleanUrl(value, field) {
  const text = String(value ?? '').trim().slice(0, STRING_FIELDS[field]);
  if (!text) return '';
  let parsed;
  try { parsed = new URL(text); } catch { return null; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  return text;
}

export function sanitizeSettings(input) {
  const source = input && typeof input === 'object' ? input : {};
  const output = {};
  const rejected = [];

  for (const [field, max] of Object.entries(STRING_FIELDS)) {
    if (!(field in source)) continue;
    const value = String(source[field] ?? '').trim().slice(0, max);
    if (URL_FIELDS.includes(field) || SOCIAL_FIELDS.includes(field)) {
      if (value === '') { output[field] = ''; continue; }
      const url = cleanUrl(value, field);
      if (!url) return { error: `El campo ${field} debe ser una URL válida (http/https).` };
      output[field] = url;
    } else {
      output[field] = value;
    }
  }

  if ('currency' in source) {
    // Fail closed: the dashboard currency picker is already allow-listed
    // client-side, so an unknown code here is a contract drift or a tampered
    // request — reject it instead of silently keeping a different currency
    // than the merchant picked on screen.
    const code = String(source.currency || '').trim().slice(0, 8);
    if (!GENERATION_CURRENCIES.includes(code)) {
      return { error: `Moneda no admitida: ${code}.` };
    }
    output.currency = code;
  }

  if ('designVersion' in source) {
    // Written by StoreDesign.applyStoreDesignFields on every save.
    const version = Number(source.designVersion);
    if (!Number.isInteger(version) || version < 0 || version > 1_000_000) {
      return { error: 'designVersion debe ser un número de versión válido.' };
    }
    output.designVersion = version;
  }

  if ('returnPolicyDays' in source) {
    const days = Number(source.returnPolicyDays);
    if (!Number.isFinite(days)) return { error: 'returnPolicyDays debe ser un número de días.' };
    output.returnPolicyDays = Math.max(0, Math.min(365, Math.round(days)));
  }

  if ('keywords' in source) {
    const keywords = Array.isArray(source.keywords)
      ? source.keywords.slice(0, MAX_KEYWORDS).map(item => String(item ?? '').trim().slice(0, 60)).filter(Boolean)
      : [];
    output.keywords = keywords;
  }

  const deletes = [];
  for (const field of OBJECT_FIELDS) {
    if (!(field in source)) continue;
    const value = source[field];
    if (value === null) {
      // Explicit clear. Firestore FieldValue.delete() sentinels do not
      // survive JSON.stringify, so the client sends null and the endpoint
      // performs the delete server-side. Only merchandising is clearable:
      // seo/shipping/assistant/designSettings always ship as full objects.
      if (field === 'merchandising') {
        deletes.push(field);
        continue;
      }
      return { error: `El campo ${field} debe ser un objeto.` };
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      return { error: `El campo ${field} debe ser un objeto.` };
    }
    const serialized = JSON.stringify(value);
    if (serialized.length > MAX_OBJECT_CHARS) {
      return { error: `El campo ${field} es demasiado grande.` };
    }
    output[field] = JSON.parse(serialized); // plain deep-copy of JSON data only
  }

  // Fail closed on anything the contract does not know: a new form field
  // must be added here deliberately, never written blind.
  const allowed = new Set([...Object.keys(STRING_FIELDS), ...OBJECT_FIELDS, 'currency', 'returnPolicyDays', 'keywords', 'designVersion']);
  for (const key of Object.keys(source)) {
    if (!allowed.has(key)) rejected.push(key);
  }
  if (rejected.length) {
    return { error: `Campos no admitidos: ${rejected.join(', ')}.` };
  }

  return { settings: output, deletes };
}

function cleanStoreId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.trim()) ? value.trim() : '';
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
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

  try {
    const body = req.body || {};
    const storeId = cleanStoreId(body.storeId);
    if (!storeId) return sendError(res, { status: 400, code: 'invalid_store_id', message: 'Tienda no válida.', requestId });

    const { settings, deletes = [], error } = sanitizeSettings(body.settings);
    if (error) return sendError(res, { status: 400, code: 'invalid_store_settings', message: error, requestId });
    if (!Object.keys(settings).length && !deletes.length) {
      return sendError(res, { status: 400, code: 'empty_store_settings', message: 'No hay campos para guardar.', requestId });
    }

    const db = getFirestoreDb();
    const storeRef = db.collection('stores').doc(storeId);
    const result = await db.runTransaction(async (transaction) => {
      const storeSnap = await transaction.get(storeRef);
      if (!storeSnap.exists) {
        const failure = new Error('Tienda no encontrada.');
        failure.status = 404; failure.code = 'store_not_found';
        throw failure;
      }
      const store = storeSnap.data() || {};
      if (user.admin !== true && store.userId !== user.uid) {
        const failure = new Error('No tienes permiso para editar esta tienda.');
        failure.status = 403; failure.code = 'store_forbidden';
        throw failure;
      }
      const patch = { ...settings };
      for (const field of deletes) {
        patch[field] = FieldValue.delete();
      }
      transaction.update(storeRef, { ...patch, updatedAt: FieldValue.serverTimestamp() });
      return { storeId, updatedFields: Object.keys(patch).sort() };
    });
    return sendOk(res, result);
  } catch (error) {
    const status = error.status || 500;
    console.error('[stores/settings]', { requestId, code: error.code || 'unknown' });
    return sendError(res, { status, code: error.code || 'settings_save_failed', requestId,
      message: status < 500 ? error.message : 'No se pudo guardar la configuración. Inténtalo de nuevo.' });
  }
}
