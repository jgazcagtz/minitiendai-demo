// Activation funnel honesty (retention sprint 2026-11): wizard WhatsApp
// collection, step-4 elapsed feedback, funnel telemetry, and honest server
// error copy. Source-contract pins per the repo's established pattern.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wizard = readFileSync(new URL('../js/ai-wizard-ui.js', import.meta.url), 'utf8');
const assistant = readFileSync(new URL('../js/ai-assistant.js', import.meta.url), 'utf8');
const storeApi = readFileSync(new URL('../js/store-api.js', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../js/dashboard-deploy.js', import.meta.url), 'utf8');

describe('wizard WhatsApp collection (publish channel gate)', () => {
  it('asks once before saving and threads the answer into the creation context', () => {
    expect(wizard).toContain('async function ensureWizardWhatsApp');
    expect(wizard).toContain('await ensureWizardWhatsApp(getWizardCreationContext())');
    expect(wizard).toContain('whatsappNumber: runtime.whatsappNumber || draft.whatsappNumber || wizardState.whatsappNumber');
    // Validation rides the shared capability normalizer (country-qualified).
    expect(wizard).toContain('MiniTiendAIStoreCapabilities?.normalizeWhatsAppPhone');
    // Skip is honored exactly once per session — no nagging.
    expect(wizard).toContain('whatsappDeclined = true');
    expect(wizard).toContain('whatsappNumber: \'\', // collected once before saving (publish channel gate)');
  });

  it('skips the ask when the generated store already has an order channel', () => {
    expect(wizard).toContain('function wizardStoreHasOrderChannel');
    expect(wizard).toMatch(/storeData\?\.phone \|\| storeData\?\.whatsapp \|\| storeData\?\.whatsappNumber/);
    expect(wizard).toMatch(/storeData\?\.paypalMeLink \|\| storeData\?\.mercadoPagoLink/);
  });
});

describe('wizard step-4 honest progress + funnel telemetry', () => {
  it('shows real elapsed seconds during the silent generation call', () => {
    expect(wizard).toContain('function startWizardGenerationFeedback');
    expect(wizard).toMatch(/wizardState\.step >= 4 \? startWizardGenerationFeedback\(\) : null/);
    expect(wizard).toMatch(/stopGenerationFeedback\?\.\(\)/);
  });

  it('records the previously-invisible funnel between started and created', () => {
    for (const event of ['wizard_step_submitted', 'wizard_generation_started', 'wizard_generation_succeeded', 'wizard_generation_failed']) {
      expect(wizard).toContain(`'${event}'`);
    }
    // store-api counterpart: a failed create no longer vanishes from analytics.
    expect(storeApi).toContain("'store_creation_failed'");
    expect(storeApi).toMatch(/record\('store_creation_failed', \{\s*method: payload\.source,/);
    expect(assistant).toContain("'store_save_failed'");
  });
});

describe('honest server error copy (assistant + publish)', () => {
  it('maps server refusal codes to actionable trilingual copy', () => {
    expect(assistant).toContain('function aiServerErrorMessage');
    for (const code of ['store_limit_reached', 'content_policy', 'auth_required', 'rate_limited']) {
      expect(assistant).toContain(`code === '${code}'`);
    }
    for (const key of ['serverStoreLimit', 'serverRateLimited', 'serverDailyCap', 'serverContentPolicy', 'serverAuthRequired']) {
      const occurrences = assistant.match(new RegExp(`${key}:`, 'g')) || [];
      expect(occurrences.length, key).toBe(3); // es + en + pt
    }
    // The HTTP refusal branch reads the body code + Retry-After instead of
    // collapsing to apiUnavailable.
    expect(assistant).toMatch(/failure\?\.error\?\.code/);
    expect(assistant).toMatch(/response\.headers\.get\('Retry-After'\)/);
    // The save catch surfaces the server reason instead of dataUnavailable.
    expect(assistant).toMatch(/saveError', \{ error: aiServerErrorMessage\(error\) \}/);
  });

  it('publish failures surface the server reason and code', () => {
    expect(deploy).toContain("error?.code && error.code !== 'request_failed'");
    expect(deploy).toMatch(/No pudimos publicar la tienda\.\$\{detail\}/);
  });
});

describe('industry example chips (2026-11 growth sprint)', () => {
  it('offers one-tap business descriptions for the top production verticals at step 1', () => {
    expect(wizard).toContain('const WIZARD_INDUSTRY_EXAMPLES = Object.freeze([');
    // Four verticals: comercio, moda, gastronomía, belleza — each with a
    // trilingual label + prompt pair.
    const entries = wizard.match(/label: \[([^\]]+)\]/g) || [];
    expect(entries.length).toBe(4);
    expect(wizard).toContain('function wizardIndustryExample');
    // Rendered exactly at the step-1 conversation greeting…
    expect(wizard).toMatch(/if \(data\.type === 'conversation' && wizardState\.step === 1\) \{\s*\n\s*addWizardIndustryExamples\(\);/);
    // …sending the full prompt as the step-1 answer.
    expect(wizard).toMatch(/chip\.onclick = \(\) => sendWizardMessage\(prompt\)/);
  });

  it('shows the chips once per conversation and resets them with the wizard state', () => {
    expect(wizard).toContain('industryExamplesShown: false');
    expect(wizard).toMatch(/if \(!chatContainer \|\| wizardState\.industryExamplesShown\) return;/);
    // Both state resets restore the chips for the next store.
    const resets = wizard.match(/wizardState\.industryExamplesShown = false;/g) || [];
    expect(resets.length).toBe(2); // startWizard + resetWizardStateAfterSave
  });

  it('no longer advertises purged PayPal/MercadoPago integrations in the currency hint', () => {
    expect(wizard).not.toContain('PayPal/Mercado Pago');
  });
});
