import { describe, expect, it } from 'vitest';
import { normalizeSupportPayload } from '../api/support.js';

describe('support API payload', () => {
  it('accepts the public form contract', () => {
    expect(normalizeSupportPayload({
      email: ' Owner@Example.com ',
      subject: 'technical',
      message: 'Necesito ayuda con mi catálogo.'
    })).toEqual({
      email: 'owner@example.com',
      subject: 'technical',
      message: 'Necesito ayuda con mi catálogo.',
      valid: true
    });
  });

  it('accepts dashboard payment and privacy subjects', () => {
    for (const subject of ['payments', 'privacy']) {
      expect(normalizeSupportPayload({
        email: 'owner@example.com',
        subject,
        message: 'Necesito ayuda con este tema.'
      }).valid).toBe(true);
    }
  });

  it('rejects unknown subjects and attribute-breaking email input', () => {
    expect(normalizeSupportPayload({
      email: 'x" onfocus="bad@example.com',
      subject: '<img>',
      message: 'help'
    }).valid).toBe(false);
  });
});
