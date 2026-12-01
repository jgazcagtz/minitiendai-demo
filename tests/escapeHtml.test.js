import { describe, it, expect, beforeEach } from 'vitest';

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

describe('escapeHtml', () => {
  it('returns empty string for falsy values', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml(0)).toBe('');
  });

  it('escapes HTML special characters', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
    );
  });

  it('escapes ampersands', () => {
    expect(escapeHtml('a&b')).toBe('a&amp;b');
  });

  it('escapes single quotes', () => {
    expect(escapeHtml("it's")).toBe('it&#039;s');
  });

  it('neutralizes onerror XSS payloads', () => {
    const payload = '<img src=x onerror=alert(1)>';
    const escaped = escapeHtml(payload);
    expect(escaped).not.toContain('<img');
    expect(escaped).toContain('&lt;img');
    expect(escaped).toBe('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('handles nested injection in formatWizardMessage pattern', () => {
    const payload = '**<img src=x onerror=alert(1)>**';
    const escaped = escapeHtml(payload);
    const formatted = escaped
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>');

    expect(formatted).toContain('<strong>');
    expect(formatted).toContain('&lt;img');
    expect(formatted).not.toContain('<img src');
  });

  it('converts numbers to string', () => {
    expect(escapeHtml(42)).toBe('42');
  });
});
