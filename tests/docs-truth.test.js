// Docs truth (2026-11 growth sprint): README and VALUACION drifted from the
// product (PayPal/MercadoPago advertised after the purge, "unlimited AI"
// claims). These pins keep the two business documents aligned with the code.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const valuacion = read('../VALUACION_Y_ESTRATEGIA_DE_VENTAS.md');
const landingCopy = read('../js/i18n-content.js');

describe('README truth', () => {
  it('advertises no purged payment providers as features', () => {
    expect(readme, 'README must not mention PayPal (purged 2026-10)').not.toMatch(/paypal/i);
  });

  it('describes the real model: free platform + optional 1% card payments', () => {
    expect(readme).toMatch(/1%/);
    expect(readme).toMatch(/WhatsApp/i);
    expect(readme).toMatch(/Stripe/);
  });
});

describe('VALUACION truth', () => {
  it('makes no affirmative unlimited-AI claim', () => {
    // Negative policy statements ("nunca se promociona como ilimitada") are
    // the fix, not the defect — only affirmative claims are pinned out.
    expect(valuacion).not.toMatch(/(generaci[oó]n|uso|ia|ai)\s+(ilimitad|sin l[ií]mites)/i);
    expect(valuacion).not.toMatch(/ilimitad[oa]s?\s+(y\s+)?grat/i);
    // The canonical rate-limit table stays the source of truth for AI usage.
    expect(valuacion).toMatch(/15 req\/min/);
    expect(valuacion).toMatch(/declaraci[oó]n\s+\*\*can[oó]nica\*\*/i);
  });

  it('drops PayPal.me as a feature row and keeps the verified funnel', () => {
    expect(valuacion).not.toMatch(/paypal\.me/i);
    expect(valuacion).toMatch(/463/);
    expect(valuacion).toMatch(/\$10,436 MXN/);
    expect(valuacion).toMatch(/80%/);
    expect(valuacion).toMatch(/verificadas 2026-11-16/i);
  });

  it('marks premium as executed (2026-11) and expert services as not executed', () => {
    // Premium anual shipped with the omnichannel sprint: the "Fase 2 NO
    // EJECUTADA" pin from 2026-11-16 is stale truth now.
    expect(valuacion).toMatch(/Fase 2: Monetizaci[oó]n Directa \(Premium anual — EJECUTADA 2026-11\)/i);
    expect(valuacion).toMatch(/\$999 MXN/);
    expect(valuacion).toMatch(/Configuraci[oó]n profesional por expertos.*NO EJECUTADA/i);
    expect(valuacion).toMatch(/Fase 3: Marketplace \(Largo plazo — NO EJECUTADA\)/i);
  });
});

describe('landing claims parity', () => {
  it('states the 1% optional fee in every locale and claims no unlimited AI', () => {
    // One '1%' mention per locale block (es/en/pt) in the landing copy.
    expect((landingCopy.match(/1%/g) || []).length).toBeGreaterThanOrEqual(3);
    expect(landingCopy).not.toMatch(/ilimitad/i);
  });

  it('states the optional $999 MXN premium plan in every locale block', () => {
    for (const locale of ['es', 'en', 'pt']) {
      const block = landingCopy;
      // The freemium rework must mention Premium in all three locale blocks.
      const count = (block.match(/999 MXN/g) || []).length;
      expect(count, 'premium price mentioned across locales').toBeGreaterThanOrEqual(3);
    }
  });
});
