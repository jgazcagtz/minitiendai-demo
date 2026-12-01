import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/firebase-admin.js', () => ({ probeFirebase: vi.fn() }));

import handler from '../api/health.js';
import { probeFirebase } from '../api/lib/firebase-admin.js';

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

describe('/api/health readiness', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CEREBRAS_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', 'configured');
    vi.stubEnv('POE_API_KEY', '');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('ADMIN_EMAIL', '');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('returns 200 only when Firebase and an AI provider are ready', async () => {
    probeFirebase.mockResolvedValue(true);
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', services: { firebase: true } });
  });

  it('returns 503 when Firebase cannot perform a real read', async () => {
    probeFirebase.mockRejectedValue(new Error('credential rejected'));
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', services: { firebase: false } });
  });

  it('returns 503 when no AI provider is configured', async () => {
    probeFirebase.mockResolvedValue(true);
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.providers.ready).toBe(false);
  });

  it('does not count a retired Poe key or whitespace as a configured AI provider', async () => {
    probeFirebase.mockResolvedValue(true);
    vi.stubEnv('CEREBRAS_API_KEY', '   ');
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    vi.stubEnv('POE_API_KEY', 'retired-provider-key');
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.providers).toEqual({ total: 0, ready: false });
  });

  it('counts only the two supported providers when a retired key remains in the environment', async () => {
    probeFirebase.mockResolvedValue(true);
    vi.stubEnv('CEREBRAS_API_KEY', 'configured');
    vi.stubEnv('POE_API_KEY', 'retired-provider-key');
    const res = response();
    await handler({ method: 'GET' }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.providers).toEqual({ total: 2, ready: true });
  });
});
