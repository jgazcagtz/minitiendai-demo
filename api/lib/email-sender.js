// Shared transactional email transport.
//
// Provider order: RESEND_API_KEY (HTTP API) when present, otherwise SMTP via
// nodemailer — production currently rides the hola@minitiendai.com mailbox on
// smtp.hostinger.com (SPF-aligned; the mailbox doubles as the Hermes
// "minitiendai" agent identity). Callers get { ok, error } results and record
// their own failures — no silent sends, no thrown transport errors.
import nodemailer from 'nodemailer';

const DEFAULT_FROM_EMAIL = process.env.SMTP_FROM_EMAIL || 'hola@minitiendai.com';
const DEFAULT_FROM_NAME = process.env.SMTP_FROM_NAME || 'MiniTiendAI';

export function emailProviderConfigured() {
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.SMTP_USER && process.env.SMTP_PASSWORD) return 'smtp';
  return null;
}

function fromAddress(from) {
  return from || `${DEFAULT_FROM_NAME} <${DEFAULT_FROM_EMAIL}>`;
}

async function sendViaResend(apiKey, { to, subject, html, from, attachments }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    // Bounded: a hung provider connection must not eat the function budget.
    signal: globalThis.AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: fromAddress(from),
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      // Resend takes base64 attachments and infers the type from the filename
      // (its content_type field is deprecated), so a Buffer is converted and
      // callers can pass the same shape to either provider.
      ...(Array.isArray(attachments) && attachments.length ? {
        attachments: attachments.map(({ filename, content }) => ({
          filename,
          content: Buffer.isBuffer(content) ? content.toString('base64') : String(content || '')
        }))
      } : {})
    })
  });
  if (!response.ok) return { ok: false, error: `Resend HTTP ${response.status}` };
  return { ok: true, provider: 'resend' };
}

async function sendViaSmtp({ to, subject, html, from, attachments, transport }) {
  const port = Number(process.env.SMTP_PORT || 465);
  // A fresh transporter per send: serverless invocations never share sockets,
  // and Hostinger's per-connection limits make pooling pointless here.
  const transporter = transport || nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.hostinger.com',
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    // Function budgets (api/notify.js runs on 30s with two sends in sequence).
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 20000
  });
  const info = await transporter.sendMail({
    from: fromAddress(from),
    to: Array.isArray(to) ? to : [to],
    subject,
    html,
    ...(Array.isArray(attachments) && attachments.length ? { attachments } : {})
  });
  return { ok: true, provider: 'smtp', messageId: info?.messageId };
}

export async function sendEmail(payload, { transport } = {}) {
  const provider = emailProviderConfigured();
  if (!provider) return { ok: false, error: 'email_provider_missing' };
  try {
    if (provider === 'resend') return await sendViaResend(process.env.RESEND_API_KEY, payload);
    return await sendViaSmtp({ ...payload, transport });
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 200) };
  }
}
