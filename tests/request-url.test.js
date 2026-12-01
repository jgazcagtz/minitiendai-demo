import { describe, expect, it } from 'vitest';
import { getRequestUrl, isStreamRequested } from '../api/lib/request-url.js';

describe('request URL parsing', () => {
  it('reads query parameters without accessing the legacy req.query getter', () => {
    const req = {
      url: '/api/generate-store?stream=1',
      headers: { host: 'minitiendai.com' },
      get query() {
        throw new Error('legacy query getter accessed');
      }
    };

    expect(getRequestUrl(req).pathname).toBe('/api/generate-store');
    expect(isStreamRequested(req, false)).toBe(true);
  });

  it('accepts explicit body streaming and rejects absent flags', () => {
    const req = { url: '/api/chatbot', headers: { host: 'localhost:3000' } };
    expect(isStreamRequested(req, true)).toBe(true);
    expect(isStreamRequested(req, '1')).toBe(true);
    expect(isStreamRequested(req, false)).toBe(false);
  });
});
