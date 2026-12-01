import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

describe('loading screen performance contract', () => {
  const source = readFileSync(join(root, 'js/loading-screen.js'), 'utf8');

  it('does not block every page entry or download the raster logo', () => {
    expect(source).not.toContain("document.addEventListener('DOMContentLoaded', () => {\n    showIntroLoading();");
    expect(source).not.toContain('/logo-minitiendai.png');
    expect(source).toContain('loading-brand-mark');
  });

  it('keeps explicit auth transitions brief', () => {
    expect(source).toContain('this.minDisplayTime = 150');
    expect(source).toContain('this.fadeOutDuration = 180');
  });

  it('localizes authentication loading copy for every landing locale', () => {
    expect(source).toContain("Entrando…");
    expect(source).toContain("Signing you in…");
    expect(source).toContain("Preparando sua experiência…");
    expect(source).toContain("Criando sua conta…");
  });
});
