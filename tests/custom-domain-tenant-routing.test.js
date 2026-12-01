import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

describe('custom-host public API tenancy', () => {
  it.each([
    'api/create-order.js',
    'api/reviews.js',
    'api/store-view.js',
    'api/track-order.js',
    'api/coupons/validate.js',
    'api/chatbot.js'
  ])('binds %s to the verified Host reservation', (path) => {
    expect(source(path)).toContain('resolveStoreRequestTenant');
  });

  it('sends plain shopper questions and lets the server build authoritative catalog context', () => {
    const client = source('js/store-chatbot.js');
    const server = source('api/chatbot.js');
    expect(client).toContain('message: text');
    expect(client).toContain('storeId: window.storeData?.id || null');
    expect(client).not.toContain('contextMsg');
    expect(server).toContain('Authoritative store data');
    expect(server).toContain('loadStoreAssistantContext');
    expect(server).toContain('buildStoreContextPayload');
  });
});
