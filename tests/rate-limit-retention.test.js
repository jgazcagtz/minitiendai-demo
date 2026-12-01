import { describe, expect, it } from 'vitest';
import { pruneExpiredRateLimitEntries } from '../api/lib/auth-middleware.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

describe('rate-limit retention', () => {
  it('removes expired keys and bounds one-off identities', () => {
    const entries = new Map([
      ['expired', { resetTime: 99 }],
      ['oldest-live', { resetTime: 500 }],
      ['newest-live', { resetTime: 600 }]
    ]);

    expect(pruneExpiredRateLimitEntries(entries, 100, 1)).toBe(1);
    expect([...entries.keys()]).toEqual(['newest-live']);
  });

  it('declares the Firestore TTL policy for distributed counters', () => {
    const indexes = JSON.parse(readFileSync(join(root, 'firestore.indexes.json'), 'utf8'));
    expect(indexes.fieldOverrides).toContainEqual({
      collectionGroup: '_rate_limits',
      fieldPath: 'expiresAt',
      ttl: true,
      indexes: []
    });
  });
});
