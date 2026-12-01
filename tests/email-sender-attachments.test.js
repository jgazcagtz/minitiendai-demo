// Email transport attachments (W8): one payload shape for both providers.
// SMTP takes the nodemailer shape untouched; Resend gets base64 content and
// no deprecated content_type field. Without attachments the wire format of
// both providers is byte-for-byte what it was before attachments existed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendEmail, emailProviderConfigured } = await import('../api/lib/email-sender.js');

const CSV = Buffer.from('\uFEFForderNumber,total\r\nPED-1,150\r\n', 'utf8');
const ATTACHMENT = { filename: 'pedidos-2026-11-16.csv', content: CSV, contentType: 'text/csv; charset=utf-8' };
const MESSAGE = { to: 'owner@example.com', subject: 'Resumen semanal', html: '<p>Hola</p>' };

function fetchCapture(responder = async () => ({ ok: true, status: 200 })) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    calls.push({ url: String(url), init });
    return responder(url, init);
  }));
  return calls;
}

beforeEach(() => {
  vi.stubEnv('SMTP_USER', 'smtp-user');
  vi.stubEnv('SMTP_PASSWORD', 'smtp-pass');
  delete process.env.RESEND_API_KEY;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SMTP attachments', () => {
  it('passes attachments to nodemailer exactly as given', async () => {
    const transport = { sendMail: vi.fn(async () => ({ messageId: '<m1>' })) };
    const result = await sendEmail({ ...MESSAGE, attachments: [ATTACHMENT] }, { transport });
    expect(result).toMatchObject({ ok: true, provider: 'smtp', messageId: '<m1>' });
    const mail = transport.sendMail.mock.calls[0][0];
    expect(mail.attachments).toEqual([ATTACHMENT]);
    expect(Buffer.isBuffer(mail.attachments[0].content)).toBe(true);
    expect(mail.attachments[0].content.equals(CSV)).toBe(true);
  });

  it('sends no attachments key when there are none (unchanged wire format)', async () => {
    const transport = { sendMail: vi.fn(async () => ({ messageId: '<m2>' })) };
    await sendEmail(MESSAGE, { transport });
    expect(transport.sendMail.mock.calls[0][0]).not.toHaveProperty('attachments');
  });
});

describe('Resend attachments', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 'resend-placeholder-key');
  });

  it('converts the attachment to base64 and sends no deprecated content_type', async () => {
    const calls = fetchCapture();
    expect(emailProviderConfigured()).toBe('resend');
    const result = await sendEmail({ ...MESSAGE, attachments: [ATTACHMENT] });
    expect(result).toMatchObject({ ok: true, provider: 'resend' });
    const body = JSON.parse(calls[0].init.body);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(body.attachments).toEqual([{ filename: 'pedidos-2026-11-16.csv', content: CSV.toString('base64') }]);
    expect(Object.keys(body.attachments[0])).toEqual(['filename', 'content']);
    expect(Buffer.from(body.attachments[0].content, 'base64').equals(CSV)).toBe(true);
    expect(body).toMatchObject({ to: ['owner@example.com'], subject: 'Resumen semanal', html: '<p>Hola</p>' });
  });

  it('accepts plain string content', async () => {
    const calls = fetchCapture();
    await sendEmail({ ...MESSAGE, attachments: [{ filename: 'nota.txt', content: 'hola' }] });
    expect(JSON.parse(calls[0].init.body).attachments).toEqual([{ filename: 'nota.txt', content: 'hola' }]);
  });

  it('sends no attachments key when there are none (unchanged wire format)', async () => {
    const calls = fetchCapture();
    await sendEmail(MESSAGE);
    expect(JSON.parse(calls[0].init.body)).not.toHaveProperty('attachments');
  });

  it('reports a provider rejection without leaking the response', async () => {
    fetchCapture(async () => ({ ok: false, status: 422 }));
    const result = await sendEmail({ ...MESSAGE, attachments: [ATTACHMENT] });
    expect(result).toEqual({ ok: false, error: 'Resend HTTP 422' });
  });
});
