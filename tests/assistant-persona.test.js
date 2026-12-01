import { describe, expect, it } from 'vitest';
import { sanitizeAssistantPublicConfig, sanitizeAssistantAvatar, sanitizeAssistantQuickQuestions } from '../api/lib/storefront-dto.js';

describe('assistant avatar sanitization', () => {
  it('keeps curated single emojis and emoji joiner clusters', () => {
    expect(sanitizeAssistantAvatar('🌮')).toBe('🌮');
    expect(sanitizeAssistantAvatar('❤️')).toBe('❤️');
    expect(sanitizeAssistantAvatar('  🤖 ')).toBe('🤖');
  });

  it('rejects ascii, control, bidi and oversized payloads', () => {
    expect(sanitizeAssistantAvatar('')).toBe('');
    expect(sanitizeAssistantAvatar('A')).toBe('');
    expect(sanitizeAssistantAvatar('<img src=x>')).toBe('');
    expect(sanitizeAssistantAvatar('\u202Eab')).toBe('');
    expect(sanitizeAssistantAvatar('a\u200Db')).toBe('');
    expect(sanitizeAssistantAvatar('🍕🍕🍕🍕')).toBe('');
    expect(sanitizeAssistantAvatar(undefined)).toBe('');
    expect(sanitizeAssistantAvatar(123)).toBe('');
  });
});

describe('assistant quick question sanitization', () => {
  it('trims, caps at 4 strings of 60 chars and drops empties', () => {
    expect(sanitizeAssistantQuickQuestions([
      '  ¿Hacen envíos?  ', '', Array(70).fill('a').join(''), 'ok', 'x', 'y'
    ])).toEqual([
      '¿Hacen envíos?', Array(60).fill('a').join(''), 'ok', 'x'
    ]);
    expect(sanitizeAssistantQuickQuestions('nope')).toEqual([]);
  });
});

describe('public assistant config DTO', () => {
  it('ships avatar and quick questions only when valid', () => {
    const config = sanitizeAssistantPublicConfig({
      enabled: true,
      name: 'Sofi',
      tone: 'friendly',
      greeting: '¡Hola!',
      instructions: 'SERVER SIDE ONLY',
      avatar: '🌮',
      quickQuestions: ['¿Qué tienen?', '']
    });
    expect(config).toEqual({
      enabled: true,
      name: 'Sofi',
      tone: 'friendly',
      greeting: '¡Hola!',
      avatar: '🌮',
      quickQuestions: ['¿Qué tienen?']
    });
    expect(config.instructions).toBeUndefined();
  });

  it('an empty config renders the widget defaults (byte-identical legacy behavior)', () => {
    expect(sanitizeAssistantPublicConfig({ enabled: true })).toEqual({ enabled: true });
    expect(sanitizeAssistantPublicConfig({ enabled: false })).toEqual({ enabled: false });
    expect(sanitizeAssistantPublicConfig(null)).toBeNull();
  });
});
