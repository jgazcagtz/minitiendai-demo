import { describe, expect, it, vi } from 'vitest';
import {
  createVercelDomainClient,
  isVercelConflict,
  VercelDomainError
} from '../api/lib/custom-domain-vercel.js';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function client(fetchImpl) {
  return createVercelDomainClient({
    env: {
      VERCEL_TOKEN: 'server-secret',
      VERCEL_PROJECT_ID: 'prj_test',
      VERCEL_TEAM_ID: 'team_test'
    },
    fetchImpl
  });
}

describe('Vercel project-domain client', () => {
  it('adds primary and redirect domains without force or client credentials', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ verified: true }));
    const provider = client(fetchImpl);

    await provider.add('example.com');
    await provider.add('www.example.com', { redirect: 'example.com' });

    const [primaryUrl, primaryInit] = fetchImpl.mock.calls[0];
    expect(primaryUrl.toString()).toBe('https://api.vercel.com/v10/projects/prj_test/domains?teamId=team_test');
    expect(primaryInit.headers.Authorization).toBe('Bearer server-secret');
    expect(JSON.parse(primaryInit.body)).toEqual({ name: 'example.com' });
    expect(primaryInit.body).not.toContain('force');

    const redirectBody = JSON.parse(fetchImpl.mock.calls[1][1].body);
    expect(redirectBody).toEqual({
      name: 'www.example.com',
      redirect: 'example.com',
      redirectStatusCode: 308
    });
  });

  it('reads project status and dynamic DNS recommendations with no-store caching', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.pathname.endsWith('/config')) {
        return jsonResponse({ recommendedCNAME: [{ rank: 1, value: 'dynamic.vercel-dns.com' }] });
      }
      return jsonResponse({ name: 'shop.example.com', verified: false, verification: [] });
    });
    const provider = client(fetchImpl);

    await provider.get('shop.example.com');
    await provider.config('shop.example.com');

    expect(fetchImpl.mock.calls[0][0].pathname).toBe('/v9/projects/prj_test/domains/shop.example.com');
    expect(fetchImpl.mock.calls[1][0].pathname).toBe('/v6/domains/shop.example.com/config');
    expect(fetchImpl.mock.calls.every(([, init]) => init.cache === 'no-store')).toBe(true);
  });

  it('does not misclassify generic provider authorization failures as customer conflicts', async () => {
    const provider = client(async () => jsonResponse({
      error: { code: 'forbidden', message: 'You do not have access to secret.example' }
    }, 403));

    let thrown;
    try {
      await provider.add('example.com');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(VercelDomainError);
    expect(isVercelConflict(thrown)).toBe(false);
    expect(thrown.message).not.toContain('secret.example');
  });

  it('recognizes explicit provider ownership conflicts', () => {
    expect(isVercelConflict(new VercelDomainError(409, 'domain_already_in_use', 'hidden'))).toBe(true);
    expect(isVercelConflict(new VercelDomainError(403, 'domain_owned_by_another_team', 'hidden'))).toBe(true);
  });

  it('makes provider deletion idempotent on 404', async () => {
    const provider = client(async () => jsonResponse({ error: { code: 'not_found' } }, 404));
    await expect(provider.remove('example.com')).resolves.toBeNull();
  });

  it('fails closed when server-only configuration is absent', () => {
    expect(() => createVercelDomainClient({ env: {}, fetchImpl: vi.fn() })).toThrowError(
      expect.objectContaining({ code: 'domain_provider_not_configured' })
    );
  });
});
