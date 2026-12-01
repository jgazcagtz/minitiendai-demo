import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk
} from './lib/auth-middleware.js';

const BUSINESS_TYPES = new Set(['restaurant', 'retail', 'services', 'other']);
const INTERESTS = new Set(['premium', 'enterprise', 'setup', 'other']);
const EMAIL_LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_{|}~-]+$/i;
const EMAIL_DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isValidLeadEmail(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const parts = value.split('@');
  if (parts.length !== 2) return false;

  const [localPart, domain] = parts;
  if (
    !localPart ||
    localPart.length > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    !EMAIL_LOCAL_PART_PATTERN.test(localPart)
  ) {
    return false;
  }

  const domainLabels = domain.split('.');
  return (
    domain.length <= 253 &&
    domainLabels.length >= 2 &&
    domainLabels.every((label) => EMAIL_DOMAIN_LABEL_PATTERN.test(label))
  );
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'POST')
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  if (!(await checkRateLimit(req, res, { maxRequests: 5, windowMs: 60 * 60 * 1000, failClosed: true }))) return;
  if (req.body?.companyWebsite) return sendOk(res, { accepted: true });
  const name = sanitizePrompt(req.body?.name, { maxLength: 100 });
  const email = sanitizePrompt(req.body?.email, { maxLength: 200 }).toLowerCase();
  const phone = sanitizePrompt(req.body?.phone, { maxLength: 40 });
  const message = sanitizePrompt(req.body?.message, { maxLength: 1000 });
  const businessType = BUSINESS_TYPES.has(req.body?.businessType) ? req.body.businessType : 'other';
  const interest = INTERESTS.has(req.body?.interest) ? req.body.interest : 'other';
  const source = sanitizePrompt(req.body?.source, { maxLength: 100 }) || 'landing';
  if (name.length < 2 || !isValidLeadEmail(email)) {
    return sendError(res, {
      status: 400,
      code: 'invalid_lead',
      message: 'Nombre y correo válidos son obligatorios',
      requestId
    });
  }
  const doc = await getFirestoreDb()
    .collection('leads')
    .add({
      name,
      email,
      phone: phone || null,
      businessType,
      interest,
      message: message || null,
      source,
      status: 'new',
      priority: interest === 'enterprise' ? 'high' : 'medium',
      adminNotes: '',
      convertedUserId: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      lastContactedAt: null
    });
  return sendOk(res, { leadId: doc.id });
}
