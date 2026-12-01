import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout } from '../api/create-order.js';

describe('order notification delivery', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('preserves a successful bounded delivery', async () => {
    const response = new Response('', { status: 202 });
    const fetchMock = vi.fn(async () => response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchWithTimeout('https://example.test', {}, 100)).resolves.toBe(response);
  });

  it('aborts a delivery that exceeds its deadline', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    })));

    const delivery = fetchWithTimeout('https://example.test', {}, 100);
    const assertion = expect(delivery).rejects.toThrow(/delivery_timeout/);
    await vi.advanceTimersByTimeAsync(101);
    await assertion;
  });
});
