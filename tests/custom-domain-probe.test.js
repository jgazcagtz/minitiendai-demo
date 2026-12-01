import { describe, expect, it, vi } from 'vitest';
import {
  isPublicIpAddress,
  probeCustomDomain,
  resolvePublicAddresses
} from '../api/lib/custom-domain-probe.js';

describe('custom-domain HTTPS probe', () => {
  it.each(['127.0.0.1', '10.0.0.5', '172.20.0.1', '192.168.1.2', '169.254.1.1', '::1', 'fd00::1'])(
    'rejects private or local address %s',
    (address) => expect(isPublicIpAddress(address)).toBe(false)
  );

  it('rejects a hostname when any current answer is private', async () => {
    const resolver = {
      resolve4: vi.fn(async () => ['216.150.1.1', '127.0.0.1']),
      resolve6: vi.fn(async () => [])
    };
    await expect(resolvePublicAddresses('example.com', resolver)).resolves.toEqual([]);
  });

  it('requires HTTPS plus the expected store identity header', async () => {
    const resolver = {
      resolve4: vi.fn(async () => ['216.150.1.1']),
      resolve6: vi.fn(async () => [])
    };
    const requestImpl = vi.fn(async ({ storeId }) => storeId === 'store-1');

    await expect(probeCustomDomain('example.com', 'store-1', { resolver, requestImpl })).resolves.toBe(true);
    expect(requestImpl).toHaveBeenCalledWith({
      hostname: 'example.com',
      address: '216.150.1.1',
      storeId: 'store-1',
      timeoutMs: 5000
    });
    await expect(probeCustomDomain('example.com', 'other-store', { resolver, requestImpl })).resolves.toBe(false);
  });

  it('passes only already-validated public addresses to the pinned transport', async () => {
    const resolver = {
      resolve4: vi.fn(async () => ['216.150.1.1', '216.150.16.1']),
      resolve6: vi.fn(async () => [])
    };
    const requestImpl = vi.fn(async ({ address }) => address === '216.150.16.1');

    await expect(probeCustomDomain('example.com', 'store-1', { resolver, requestImpl })).resolves.toBe(true);
    expect(requestImpl.mock.calls.map(([input]) => input.address)).toEqual(['216.150.1.1', '216.150.16.1']);
  });

  it('probes a bounded address set concurrently instead of stacking timeouts', async () => {
    const resolver = {
      resolve4: vi.fn(async () => ['216.150.1.1', '216.150.1.2', '216.150.1.3', '216.150.1.4', '216.150.1.5']),
      resolve6: vi.fn(async () => [])
    };
    const pending = [];
    const requestImpl = vi.fn(() => new Promise(resolve => pending.push(resolve)));
    const probe = probeCustomDomain('example.com', 'store-1', { resolver, requestImpl });
    await vi.waitFor(() => expect(requestImpl).toHaveBeenCalledTimes(4));
    pending.forEach((resolve, index) => resolve(index === 2));
    await expect(probe).resolves.toBe(true);
  });

  it('fails closed within the shared budget when DNS resolution stalls', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-08-29T12:00:00.000Z'));
      const resolver = {
        resolve4: vi.fn(() => new Promise(() => {})),
        resolve6: vi.fn(() => new Promise(() => {}))
      };
      const probe = probeCustomDomain('example.com', 'store-1', {
        resolver,
        totalTimeoutMs: 1000
      });

      await vi.advanceTimersByTimeAsync(1001);
      await expect(probe).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed within the shared budget when a transport ignores its socket timeout', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-08-29T12:00:00.000Z'));
      const resolver = {
        resolve4: vi.fn(async () => ['216.150.1.1']),
        resolve6: vi.fn(async () => [])
      };
      const requestImpl = vi.fn(() => new Promise(() => {}));
      const probe = probeCustomDomain('example.com', 'store-1', {
        resolver,
        requestImpl,
        totalTimeoutMs: 1000
      });

      await vi.advanceTimersByTimeAsync(1001);
      await expect(probe).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
