import { describe, it, expect } from 'vitest';
import { normalizeGrowthContext } from '../api/lib/growth-context.js';

describe('optional content attribution privacy', () => {
  it('keeps consented hardware template attribution in all supported languages', () => {
    for (const locale of ['es', 'en', 'pt']) {
      const context = { consented: true, topic: 'hardware', locale, templateId: 'hardware', method: 'template' };
      expect(normalizeGrowthContext(context)).toEqual(context);
    }
  });
  it('requires consent and known topic/language', () => {
    expect(normalizeGrowthContext({ topic: 'grocery', locale: 'en' })).toBeNull();
    expect(normalizeGrowthContext({ consented: true, topic: 'customer@email.test', locale: 'en' })).toBeNull();
    expect(normalizeGrowthContext({ consented: true, topic: 'grocery', locale: 'invalid' })).toBeNull();
  });
  it('persists only allowlisted context and excludes arbitrary attribution and private inputs', () => {
    expect(normalizeGrowthContext({ consented: true, topic: 'grocery', locale: 'pt', templateId: 'grocery', method: 'template', email: 'private@example.test', prompt: 'private', source: 'private', url: 'https://private.test' }))
      .toEqual({ consented: true, topic: 'grocery', locale: 'pt', templateId: 'grocery', method: 'template' });
  });
});
