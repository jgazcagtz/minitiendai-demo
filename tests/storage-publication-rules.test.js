import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

describe('Storage publication contract', () => {
  const rules = readFileSync(join(root, 'storage.rules'), 'utf8');

  it('removes the broad public-read override', () => {
    expect(rules).toContain('match /{allPaths=**}');
    expect(rules).toContain('allow read: if false;');
    expect(rules).not.toMatch(/match \/\{allPaths=\*\*\}[\s\S]{0,80}allow read: if true/);
  });

  it('uses canonical publication before legacy flags and preserves owner/admin preview', () => {
    expect(rules).toContain("data.publicationStatus == 'published'");
    expect(rules).toContain("!('publicationStatus' in firestore.get");
    expect(rules).toContain('request.auth.uid == userId || isSuperAdmin()');
  });
});
