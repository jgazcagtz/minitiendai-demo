import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DESIGN_PRESET_IDS,
  MERCHANDISING_LIMITS,
  STORE_TEXT_LIMITS,
  THEME_IDS
} from '../api/lib/store-design.js';
import { STORE_SCHEMA, generateStorePrompt } from '../api/lib/prompts.js';
import { filterSuggestedAnnouncement } from '../api/lib/generated-store-review.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

const LANGUAGES = ['es', 'en', 'pt'];
const STORE_TYPES = ['store', 'menu'];

function promptsFor(language, storeType = 'store') {
  return generateStorePrompt({ language, storeType, currency: 'MXN' });
}

describe('generation prompt ↔ gate contract', () => {
  it.each(LANGUAGES)('tells the model every hard-cut merchandising limit (%s)', (language) => {
    const prompt = promptsFor(language);
    for (const value of [
      MERCHANDISING_LIMITS.heroHeadline,
      MERCHANDISING_LIMITS.heroSubheadline,
      MERCHANDISING_LIMITS.announcement,
      MERCHANDISING_LIMITS.trustBadgeMaxItems,
      MERCHANDISING_LIMITS.trustBadgeMaxLength,
      MERCHANDISING_LIMITS.featuredMaxItems,
      MERCHANDISING_LIMITS.featuredMaxLength
    ]) {
      expect(prompt).toContain(String(value));
    }
  });

  it.each(LANGUAGES)('tells the model the store and catalog text limits (%s)', (language) => {
    const prompt = promptsFor(language);
    for (const value of [
      STORE_TEXT_LIMITS.storeName,
      STORE_TEXT_LIMITS.storeDescription,
      STORE_TEXT_LIMITS.categoryName,
      STORE_TEXT_LIMITS.categoryDescription,
      STORE_TEXT_LIMITS.productName,
      STORE_TEXT_LIMITS.productDescription
    ]) {
      expect(prompt).toContain(String(value));
    }
  });

  it.each(LANGUAGES)('ships the fact rules that keep copy surviving the deterministic filters (%s)', (language) => {
    const prompt = promptsFor(language);
    // The banned claim families must be named so the model does not write copy
    // that filterSuggestedTrustBadges / filterSuggestedAnnouncement will drop.
    const expectations = language === 'en'
      ? ['no delivery, payment, origin, certification or guarantee promises', 'free shipping', 'use 0 only for genuinely free items']
      : language === 'pt'
        ? ['sem promessas de entrega, pagamento, origem, certificacoes ou garantias', 'frete gratis', 'use 0 apenas para itens realmente gratuitos']
        : ['sin promesas de entrega, pago, origen, certificaciones o garantías', 'envío gratis', 'usa 0 solo para artículos realmente gratuitos'];
    for (const fragment of expectations) {
      expect(prompt.toLowerCase()).toContain(fragment.toLowerCase());
    }
  });

  it.each(LANGUAGES)('demands character-exact featuredProductNames (%s)', (language) => {
    const prompt = promptsFor(language);
    const marker = language === 'en' ? 'character-for-character' : language === 'pt' ? 'caractere por caractere' : 'carácter por carácter';
    expect(prompt).toContain(marker);
  });

  it.each(LANGUAGES)('requires one shared photographic style per store (%s)', (language) => {
    const prompt = promptsFor(language);
    const marker = language === 'en' ? 'SAME 2-3 setting/style words' : language === 'pt' ? 'MESMAS 2-3 palavras de cenario/estilo' : 'MISMAS 2-3 palabras de escenario/estilo';
    expect(prompt).toContain(marker);
  });

  it('describes every theme and preset so the model can design by industry', () => {
    for (const language of LANGUAGES) {
      const prompt = promptsFor(language);
      for (const preset of DESIGN_PRESET_IDS) {
        expect(prompt).toContain(`${preset} — `);
      }
      for (const theme of THEME_IDS) {
        expect(prompt).toContain(theme);
      }
    }
  });

  it.each(STORE_TYPES)('adapts copy formulas to the store type (%s)', (storeType) => {
    const prompt = promptsFor('es', storeType);
    if (storeType === 'menu') {
      expect(prompt).toContain('ingredientes + presentación + porción');
    } else {
      expect(prompt).toContain('material/tamaño');
    }
  });
});

describe('STORE_SCHEMA ↔ finalizer contract', () => {
  it('no longer requires fields the finalizer deletes', () => {
    const storeRequired = STORE_SCHEMA.schema.properties.store.required;
    expect(storeRequired).not.toContain('businessHours');
    expect(storeRequired).not.toContain('address');
    expect(STORE_SCHEMA.schema.properties.store.properties).not.toHaveProperty('businessHours');
    expect(STORE_SCHEMA.schema.properties.store.properties).not.toHaveProperty('address');
  });

  it('accepts shortDescription on products', () => {
    const productSchema = STORE_SCHEMA.schema.properties.products.items;
    expect(productSchema.properties).toHaveProperty('shortDescription');
    expect(productSchema.required).toContain('shortDescription');
  });

  it('keeps enums locked to the runtime registry', () => {
    expect(STORE_SCHEMA.schema.properties.store.properties.theme.enum).toEqual(THEME_IDS);
    expect(STORE_SCHEMA.schema.properties.store.properties.designPreset.enum).toEqual(DESIGN_PRESET_IDS);
  });
});

describe('endpoints consume the shared prompt (no drift back to inline copies)', () => {
  it('quick generate and wizard step 4 both build from generateStorePrompt', () => {
    const quick = readRepoFile('api/generate-store.js');
    const wizard = readRepoFile('api/ai-wizard.js');
    expect(quick).toContain('generateStorePrompt(');
    expect(wizard).toContain('generateStorePrompt(');
    // The wizard final step must run the same minimum catalog size as quick mode.
    expect(wizard).toContain('minProducts: 4');
  });

  it('announcement salvage keeps honest sentences and still drops pure offers', () => {
    expect(filterSuggestedAnnouncement('20% de descuento hoy')).toBe('');
    expect(filterSuggestedAnnouncement('Envío gratis en compras mayores')).toBe('');
    expect(filterSuggestedAnnouncement('Bienvenido a nuestra tienda. 10% de descuento hoy')).toBe('Bienvenido a nuestra tienda.');
    expect(filterSuggestedAnnouncement('Nuevo catálogo de temporada')).toBe('Nuevo catálogo de temporada');
  });
});
