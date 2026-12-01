import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../js/store-api.js', import.meta.url), 'utf8');

function loadApi(fetchMock) {
  const currentUser = { getIdToken: vi.fn().mockResolvedValue('token-1') };
  const context = {
    crypto: { randomUUID: () => 'uuid-1' },
    fetch: fetchMock,
    window: { currentUser }
  };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: 'js/store-api.js' });
  return context.window.StoreApi;
}

describe('StoreApi client', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ ok: true })
    });
  });

  it('does not send a request body for GET status checks', async () => {
    const api = loadApi(fetchMock);
    await api.get('/api/domains/status?storeId=store-1');
    expect(fetchMock).toHaveBeenCalledWith('/api/domains/status?storeId=store-1', expect.objectContaining({
      method: 'GET'
    }));
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('body');
  });

  it('sends authenticated DELETE requests with CSRF headers', async () => {
    const api = loadApi(fetchMock);
    await api.remove('/api/domains/connect', { storeId: 'store-1' });
    expect(fetchMock).toHaveBeenCalledWith('/api/domains/connect', expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ storeId: 'store-1' }),
      headers: expect.objectContaining({
        Authorization: 'Bearer token-1',
        'X-Requested-With': 'XMLHttpRequest'
      })
    }));
  });
});
