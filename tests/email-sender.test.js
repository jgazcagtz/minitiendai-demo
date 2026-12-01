// Shared email transport (api/lib/email-sender.js): provider selection and
// the SMTP path (transport injected — no real network in tests).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emailProviderConfigured, sendEmail } from '../api/lib/email-sender.js';

describe('emailProviderConfigured', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('SMTP_USER', '');
    vi.stubEnv('SMTP_PASSWORD', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('reports no provider when nothing is configured', () => {
    expect(emailProviderConfigured()).toBeNull();
  });

  it('selects smtp when only SMTP credentials exist (the hola@ path)', () => {
    vi.stubEnv('SMTP_USER', 'hola@minitiendai.com');
    vi.stubEnv('SMTP_PASSWORD', 'mailbox-password');
    expect(emailProviderConfigured()).toBe('smtp');
  });

  it('prefers resend when both providers exist', () => {
    vi.stubEnv('RESEND_API_KEY', 're_key');
    vi.stubEnv('SMTP_USER', 'hola@minitiendai.com');
    vi.stubEnv('SMTP_PASSWORD', 'mailbox-password');
    expect(emailProviderConfigured()).toBe('resend');
  });
});

describe('sendEmail over SMTP', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('SMTP_USER', 'hola@minitiendai.com');
    vi.stubEnv('SMTP_PASSWORD', 'mailbox-password');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends through the injected transport from hola@minitiendai.com', async () => {
    const sent = [];
    const transport = {
      sendMail: async (mail) => { sent.push(mail); return { messageId: '<test@minitiendai.com>' }; }
    };
    const result = await sendEmail({ to: 'dest@example.com', subject: 'Hola', html: '<b>x</b>' }, { transport });
    expect(result).toMatchObject({ ok: true, provider: 'smtp' });
    expect(sent).toHaveLength(1);
    expect(sent[0].from).toContain('hola@minitiendai.com');
    expect(sent[0].to).toEqual(['dest@example.com']);
    expect(sent[0].subject).toBe('Hola');
  });

  it('maps transport failures to ok:false instead of throwing', async () => {
    const transport = { sendMail: async () => { throw new Error('535 auth failed'); } };
    const result = await sendEmail({ to: 'x@example.com', subject: 's', html: 'h' }, { transport });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('auth failed');
  });

  it('returns email_provider_missing without touching any transport', async () => {
    vi.stubEnv('SMTP_USER', '');
    vi.stubEnv('SMTP_PASSWORD', '');
    const result = await sendEmail({ to: 'x@example.com', subject: 's', html: 'h' }, {
      transport: { sendMail: async () => { throw new Error('must not be called'); } }
    });
    expect(result).toEqual({ ok: false, error: 'email_provider_missing' });
  });
});
