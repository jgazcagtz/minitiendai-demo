function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const MAX_STRUCTURED_COPY_INPUT = 20_000;

function decodeJsonStringField(value, field) {
  if (typeof value !== 'string') return '';
  const pattern = new RegExp(`"${field}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`, 'u');
  const match = pattern.exec(value);
  if (!match) return '';
  try {
    const decoded = JSON.parse(match[1]);
    return typeof decoded === 'string' ? decoded : '';
  } catch {
    return '';
  }
}

/**
 * Recover product copy from structured AI output, including legacy values that
 * were saved after a provider response was truncated later in the JSON object.
 */
export function extractStructuredProductCopy(value) {
  let source = isRecord(value) ? value : null;
  const raw = typeof value === 'string' ? value.trim().slice(0, MAX_STRUCTURED_COPY_INPUT) : '';

  if (!source && raw) {
    try {
      const parsed = JSON.parse(raw);
      if (isRecord(parsed)) source = parsed;
    } catch {
      // A truncated response can still contain complete description fields.
    }
  }

  const description = source && typeof source.description === 'string'
    ? source.description
    : decodeJsonStringField(raw, 'description');
  const shortDescription = source && typeof source.shortDescription === 'string'
    ? source.shortDescription
    : decodeJsonStringField(raw, 'shortDescription');

  if (!description.trim() && !shortDescription.trim()) return null;
  return {
    description: description.trim(),
    shortDescription: shortDescription.trim(),
    seoKeywords: source && Array.isArray(source.seoKeywords)
      ? source.seoKeywords.filter((item) => typeof item === 'string')
      : [],
    suggestedPrice: source?.suggestedPrice ?? null
  };
}

export function normalizeProductCopy(description, shortDescription = '') {
  const structured = extractStructuredProductCopy(description);
  const explicitShortDescription = typeof shortDescription === 'string' ? shortDescription : '';
  const plainDescription = typeof description === 'string' ? description : '';

  if (!structured) {
    const safeDescription = looksLikeStructuredProductContent(plainDescription)
      ? explicitShortDescription
      : plainDescription;
    return {
      description: safeDescription,
      shortDescription: explicitShortDescription,
      recoveredStructuredCopy: false
    };
  }

  return {
    description: structured.description || structured.shortDescription,
    shortDescription: explicitShortDescription.trim()
      ? explicitShortDescription
      : structured.shortDescription,
    recoveredStructuredCopy: true
  };
}

export function looksLikeStructuredProductContent(value) {
  if (typeof value !== 'string') return false;
  const bounded = value.slice(0, MAX_STRUCTURED_COPY_INPUT);
  return /(?:^|\n)\s*```(?:json)?\s*/iu.test(bounded) ||
    /(?:^|\n)\s*\{/u.test(bounded) ||
    /"(?:description|shortDescription|seoKeywords|suggestedPrice)"\s*:/u.test(bounded);
}
