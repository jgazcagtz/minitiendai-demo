import { describe, expect, it } from 'vitest';

import {
  extractStructuredProductCopy,
  looksLikeStructuredProductContent,
  normalizeProductCopy
} from '../api/lib/product-copy.js';

describe('product copy normalization', () => {
  it('reads complete structured product copy', () => {
    expect(extractStructuredProductCopy(JSON.stringify({
      description: 'Descripción completa',
      shortDescription: 'Resumen',
      seoKeywords: ['producto'],
      suggestedPrice: { min: 10, max: 20, currency: 'MXN' }
    }))).toEqual({
      description: 'Descripción completa',
      shortDescription: 'Resumen',
      seoKeywords: ['producto'],
      suggestedPrice: { min: 10, max: 20, currency: 'MXN' }
    });
  });

  it('recovers complete copy fields from a later-truncated JSON response', () => {
    const truncated = '{"description":"Texto con \\"comillas\\" y claridad.","shortDescription":"Resumen útil.","suggestedPrice":{"currency';

    expect(normalizeProductCopy(truncated)).toEqual({
      description: 'Texto con "comillas" y claridad.',
      shortDescription: 'Resumen útil.',
      recoveredStructuredCopy: true
    });
  });

  it('keeps ordinary prose unchanged and detects incomplete structured output', () => {
    expect(normalizeProductCopy('Descripción normal', 'Resumen normal')).toEqual({
      description: 'Descripción normal',
      shortDescription: 'Resumen normal',
      recoveredStructuredCopy: false
    });
    expect(looksLikeStructuredProductContent('```json\n{"description":"incomplete"')).toBe(true);
    expect(looksLikeStructuredProductContent('Here is the JSON:\n{"description":')).toBe(true);
    expect(looksLikeStructuredProductContent('Descripción normal')).toBe(false);
  });

  it('never exposes unrecoverable structured copy as customer-facing prose', () => {
    expect(normalizeProductCopy('{"description":', 'Resumen disponible')).toEqual({
      description: 'Resumen disponible',
      shortDescription: 'Resumen disponible',
      recoveredStructuredCopy: false
    });
    expect(normalizeProductCopy('```json\n{"description":')).toEqual({
      description: '',
      shortDescription: '',
      recoveredStructuredCopy: false
    });
    expect(normalizeProductCopy('Here is the JSON:\n{"description":', 'Resumen seguro')).toEqual({
      description: 'Resumen seguro',
      shortDescription: 'Resumen seguro',
      recoveredStructuredCopy: false
    });
  });
});
