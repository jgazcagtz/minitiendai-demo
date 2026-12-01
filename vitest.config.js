import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/e2e/**', '**/.private/**'],
    // Coverage runs only with `vitest run --coverage` (audit W6-8); plain
    // `npm test` stays fast and CI's verify pipeline is unaffected.
    coverage: {
      provider: 'v8',
      include: ['api/lib/**', 'api/payments/**'],
      // Honest floors, set slightly BELOW the 2026-11-21 baseline
      // (lib 86/79/91/90, payments 67/63/79/73) so they guard against
      // regressions without blocking normal drift. Raise them as coverage
      // grows — never lower to make a branch pass.
      thresholds: [
        {
          includes: ['api/lib/**'],
          statements: 84,
          branches: 74,
          functions: 88,
          lines: 88
        },
        {
          includes: ['api/payments/**'],
          statements: 64,
          branches: 58,
          functions: 74,
          lines: 70
        }
      ]
    }
  }
});
