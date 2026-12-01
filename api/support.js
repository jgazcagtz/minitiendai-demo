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
} from './lib/auth-middleware.js';

const SUPPORT_SUBJECTS = new Set([
  'setup', 'domain', 'technical', 'features', 'other', 'upgrade', 'payments', 'privacy'
]);
const SUPPORT_EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

// Validation copy is user-facing, so it ships in all three storefront locales.
const SUPPORT_VALIDATION_COPY = Object.freeze({
  es: Object.freeze('Correo, asunto y mensaje válidos son obligatorios'),
  en: Object.freeze('A valid email, subject and message are required'),
  pt: Object.freeze('Um e-mail, assunto e mensagem válidos são obrigatórios')
});

function supportLanguage(body) {
  return SUPPORT_VALIDATION_COPY[body?.language] ? body.language : 'es';
}

export function normalizeSupportPayload(body = {}) {
  const email = sanitizePrompt(body.email, { maxLength: 200 }).trim().toLowerCase();
  const subject = SUPPORT_SUBJECTS.has(body.subject) ? body.subject : '';
  const message = sanitizePrompt(body.message, { maxLength: 3000 }).trim();
  return {
    email,
    subject,
    message,
    valid: SUPPORT_EMAIL.test(email) && Boolean(subject) && message.length >= 2
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'POST') {
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  const user = await verifyAuth(req, res, { required: false });
  if (!(await checkRateLimit(req, res, {
    maxRequests: 5,
    windowMs: 60 * 60 * 1000,
    failClosed: true,
    ...(user ? { user } : {})
  }))) return;

  const payload = normalizeSupportPayload(req.body);
  if (!payload.valid) {
    return sendError(res, {
      status: 400,
      code: 'invalid_support_message',
      message: SUPPORT_VALIDATION_COPY[supportLanguage(req.body)],
      requestId
    });
  }

  const doc = await getFirestoreDb().collection('support_messages').add({
    userId: user?.uid || null,
    userEmail: payload.email,
    subject: payload.subject,
    message: payload.message,
    status: 'new',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    adminNotes: ''
  });

  return sendOk(res, { messageId: doc.id });
}
