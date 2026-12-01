import { describe, expect, it } from 'vitest';

// Classic script: importing installs globalThis.MiniTiendAIImportValidation,
// the exact object js/import.js consumes in the browser.
import '../js/import-validation.js';

const validation = globalThis.MiniTiendAIImportValidation;

describe('parseImportPrice (strict numeric, >= 0, non-empty)', () => {
  it.each([
    ['10.5', 10.5],
    ['10,5', 10.5],
    ['0', 0],
    [' 12 ', 12],
    ['199', 199],
    ['1.20', 1.2]
  ])('accepts %p as %p', (input, expected) => {
    expect(validation.parseImportPrice(input)).toBe(expected);
  });

  it.each([
    [''],            // empty
    ['   '],         // whitespace only
    ['10abc'],       // trailing garbage (old parseFloat silently accepted as 10)
    ['1,000'],       // thousand separator (old parseFloat silently accepted as 1)
    ['1.234'],       // 3 decimals: ambiguous with thousand separators, reject
    ['-5'],          // negative
    ['N/A'],
    ['gratis'],
    ['12.3.4'],
    ['12,345']       // comma with 3 decimals → thousand separator, reject
  ])('rejects %p', (input) => {
    expect(validation.parseImportPrice(input)).toBeNull();
  });

  it('handles numeric cells coming from Excel parsers', () => {
    expect(validation.parseImportPrice(0)).toBe(0);
    expect(validation.parseImportPrice(12.5)).toBe(12.5);
    expect(validation.parseImportPrice(-1)).toBeNull();
    expect(validation.parseImportPrice(Number.NaN)).toBeNull();
    expect(validation.parseImportPrice(Number.POSITIVE_INFINITY)).toBeNull();
    expect(validation.parseImportPrice(null)).toBeNull();
    expect(validation.parseImportPrice(undefined)).toBeNull();
  });
});

describe('findDuplicateImportNames (same-import duplicates)', () => {
  it('reports occurrences past the first, case/space-folded', () => {
    const rows = [
      { name: 'Café  A', _rowNumber: 2 },
      { name: 'Té', _rowNumber: 3 },
      { name: 'café a', _rowNumber: 4 },
      { name: ' CAFÉ  A ', _rowNumber: 5 }
    ];
    const duplicates = validation.findDuplicateImportNames(rows);
    expect(duplicates).toEqual([
      { rowNumber: 4, name: 'café a', firstRowNumber: 2 },
      { rowNumber: 5, name: 'CAFÉ  A', firstRowNumber: 2 }
    ]);
  });

  it('keeps a unique catalog duplicate-free', () => {
    const rows = [
      { name: 'A', _rowNumber: 2 },
      { name: 'B', _rowNumber: 3 }
    ];
    expect(validation.findDuplicateImportNames(rows)).toEqual([]);
  });

  it('ignores empty names and survives missing _rowNumber via position', () => {
    const duplicates = validation.findDuplicateImportNames([
      { name: '', _rowNumber: 2 },
      { name: 'X' }, // index 1 → row 3
      { name: 'x' }  // index 2 → row 4
    ]);
    expect(duplicates).toEqual([{ rowNumber: 4, name: 'x', firstRowNumber: 3 }]);
  });

  it('tolerates non-array input', () => {
    expect(validation.findDuplicateImportNames(null)).toEqual([]);
    expect(validation.findDuplicateImportNames(undefined)).toEqual([]);
  });
});

describe('import size limits', () => {
  it('exposes a hard row cap and a lower warning threshold', () => {
    expect(validation.MAX_IMPORT_ROWS).toBe(1000);
    expect(validation.IMPORT_ROW_WARNING_THRESHOLD).toBe(500);
    expect(validation.IMPORT_ROW_WARNING_THRESHOLD).toBeLessThan(validation.MAX_IMPORT_ROWS);
  });
});
