// js/import-validation.js
// Pure validation helpers for the bulk product-import flow (js/import.js).
// Classic script on purpose (js/store-lifecycle.js pattern): the browser loads
// it next to js/import.js, and unit tests import this very module to exercise
// the rules without a DOM. It exists because the 2026-11 audit found imports
// with unvalidated prices ("10abc"-style strings, whole catalogs at price 0),
// duplicated product names inside one file and 1,400-row catalogs.
(function initializeImportValidation(root) {
  'use strict';

  const MAX_IMPORT_ROWS = 1000;
  const IMPORT_ROW_WARNING_THRESHOLD = 500;

  // Strict price literal: digits with an optional single decimal separator
  // ("10.5" and "10,5" → 10.5). Rejects trailing text ("10abc"), thousand
  // separators ("1,000"), empty strings and negatives.
  const PRICE_PATTERN = /^-?\d+(?:[.,]\d{1,2})?$/;

  function parseImportPrice(value) {
    if (typeof value === 'number') {
      return Number.isFinite(value) && value >= 0 ? value : null;
    }
    const raw = String(value ?? '').trim();
    if (!raw || !PRICE_PATTERN.test(raw)) return null;
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  function normalizeImportNameKey(value) {
    return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  // Reports every occurrence past the first of each case-folded product name.
  // Rows are expected in preview shape ({ name, _rowNumber }); falls back to
  // positional row numbers. Returns [{ rowNumber, name, firstRowNumber }].
  function findDuplicateImportNames(rows) {
    const firstSeen = new Map();
    const duplicates = [];
    (Array.isArray(rows) ? rows : []).forEach((row, index) => {
      const name = String(row?.name ?? '').trim();
      const key = normalizeImportNameKey(name);
      if (!key) return;
      const rowNumber = Number(row?._rowNumber) || index + 2;
      const firstRowNumber = firstSeen.get(key);
      if (firstRowNumber === undefined) {
        firstSeen.set(key, rowNumber);
      } else {
        duplicates.push({ rowNumber, name, firstRowNumber });
      }
    });
    return duplicates;
  }

  const api = Object.freeze({
    MAX_IMPORT_ROWS,
    IMPORT_ROW_WARNING_THRESHOLD,
    parseImportPrice,
    normalizeImportNameKey,
    findDuplicateImportNames
  });

  root.MiniTiendAIImportValidation = api;
})(globalThis);
