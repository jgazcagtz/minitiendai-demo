const OPENVERSE_IMAGES_ENDPOINT = 'https://api.openverse.org/v1/images/';
const DEFAULT_TIMEOUT_MS = 2800;
const MAX_QUERY_LENGTH = 160;
const DEFAULT_MAX_SEARCH_ATTEMPTS = 3;
const DEFAULT_MAX_ENRICHED_PRODUCTS = 18;
const DEFAULT_ENRICHMENT_CONCURRENCY = 4;
const GENERIC_SEARCH_WORDS = new Set([
  'background', 'catalog', 'catalogue', 'clean', 'commercial', 'ecommerce',
  'image', 'images', 'online', 'photo', 'photograph', 'photography', 'photos',
  'picture', 'product', 'products', 'shop', 'studio', 'store'
]);

export function normalizeHttpsImageUrl(value) {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  if (!candidate || candidate.length > 2000) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function sanitizeImageSearchQuery(value) {
  if (typeof value !== 'string') return '';
  return Array.from(value)
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : character;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

function normalizeImageCredit(result) {
  const creator = typeof result?.creator === 'string' ? result.creator.trim().slice(0, 160) : '';
  const license = typeof result?.license === 'string' ? result.license.trim().toUpperCase().slice(0, 40) : '';
  const licenseVersion = typeof result?.license_version === 'string' ? result.license_version.trim().slice(0, 20) : '';
  const licenseLabel = [license, licenseVersion].filter(Boolean).join(' ');
  const attribution = [creator ? `Foto: ${creator}` : 'Foto con licencia abierta', licenseLabel].filter(Boolean).join(' · ');

  return {
    attribution,
    creator,
    creatorUrl: normalizeHttpsImageUrl(result?.creator_url),
    license: licenseLabel,
    licenseUrl: normalizeHttpsImageUrl(result?.license_url),
    sourceUrl: normalizeHttpsImageUrl(result?.foreign_landing_url || result?.url),
    provider: 'Openverse'
  };
}

function chooseOpenverseResult(results, excludeUrls) {
  if (!Array.isArray(results)) return null;
  const excluded = excludeUrls instanceof Set ? excludeUrls : null;
  const usable = results.filter((result) => {
    if (!result || result.mature === true) return false;
    const thumbnail = normalizeHttpsImageUrl(result.thumbnail);
    if (!thumbnail) return false;
    if (excluded && excluded.has(thumbnail)) return false;
    const width = Number(result.width || 0);
    const height = Number(result.height || 0);
    return !width || !height || (width >= 500 && height >= 350);
  });
  return usable[0] || null;
}

function buildOpenverseQueryCandidates(query) {
  const safeQuery = sanitizeImageSearchQuery(query);
  if (!safeQuery) return [];

  const meaningfulWords = safeQuery
    .split(' ')
    .filter(Boolean)
    .filter((word) => !GENERIC_SEARCH_WORDS.has(word.toLocaleLowerCase('en-US')));
  const candidates = [];
  const addCandidate = (value) => {
    const candidate = sanitizeImageSearchQuery(value);
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  };

  // Openverse treats long phrases narrowly. Start with concrete product nouns,
  // then progressively relax the phrase before giving up.
  addCandidate((meaningfulWords.length ? meaningfulWords : safeQuery.split(' ')).slice(0, 6).join(' '));
  if (meaningfulWords.length > 2) addCandidate(meaningfulWords.slice(0, 2).join(' '));
  if (meaningfulWords.length > 1) addCandidate(meaningfulWords[0]);
  addCandidate(safeQuery);

  return candidates;
}

export async function searchOpenverseImage(query, options = {}) {
  const safeQuery = sanitizeImageSearchQuery(query);
  if (!safeQuery) return null;

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return null;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(250, options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const maxAttempts = Number.isInteger(options.maxAttempts)
    ? Math.max(1, Math.min(options.maxAttempts, DEFAULT_MAX_SEARCH_ATTEMPTS))
    : DEFAULT_MAX_SEARCH_ATTEMPTS;
  const excludeUrls = options.excludeUrls instanceof Set ? options.excludeUrls : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (const candidate of buildOpenverseQueryCandidates(safeQuery).slice(0, maxAttempts)) {
      const params = new URLSearchParams({
        q: candidate,
        page_size: '10',
        categories: 'photograph',
        license_type: 'commercial',
        mature: 'false'
      });
      const response = await fetchImpl(`${OPENVERSE_IMAGES_ENDPOINT}?${params}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response?.ok) continue;
      const payload = await response.json();
      const result = chooseOpenverseResult(payload?.results, excludeUrls);
      if (!result) continue;
      const imageUrl = normalizeHttpsImageUrl(result.thumbnail);
      if (!imageUrl) continue;
      return {
        image: imageUrl,
        imageUrl,
        imageSearchQuery: safeQuery,
        imageCredit: normalizeImageCredit(result)
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function categoryNameForProduct(product, categories) {
  if (!Array.isArray(categories)) return '';
  if (product?.categoryId) {
    const byId = categories.find((category) => String(category?.id || category?.clientId || '') === String(product.categoryId));
    if (byId?.name) return byId.name;
  }
  const index = Number.isInteger(product?.categoryIndex) ? product.categoryIndex : 0;
  return categories[index]?.name || '';
}

function buildImageQuery(product, categories) {
  const explicit = sanitizeImageSearchQuery(product?.imageSearchQuery);
  if (explicit) return explicit;
  const categoryName = categoryNameForProduct(product, categories);
  return sanitizeImageSearchQuery([
    product?.name,
    categoryName
  ].filter(Boolean).join(' '));
}

// Deterministic photographic style anchors per industry. Every product in a
// store gets the same suffix so the catalog reads as one coherent photoshoot
// even when each image comes from a different Openverse creator. The LLM is
// also instructed to bake a shared style into imageSearchQuery (see
// api/lib/prompts.js); this server-side anchor guarantees it regardless of
// model compliance.
const INDUSTRY_STYLE_TOKENS = Object.freeze([
  // Word choices deliberately avoid GENERIC_SEARCH_WORDS (clean, background,
  // studio, …) so the style anchor survives query relaxation.
  { token: 'rustic wooden table', match: /comida|food|restaur|menu|taquer|pizzer|caf[eé]|cocina|kitchen|panader|bakery|postre|dessert|gastronom|bebida|drink/i },
  { token: 'neutral seamless backdrop', match: /moda|fashion|ropa|clothing|apparel|belleza|beauty|cosmet|joyer|jewel|perfume|fragrance|skincare|calzado|shoes|boutique/i },
  { token: 'tidy desk setup', match: /tecnolog|technolog|electr[oó]nic|gadget|laptop|celular|smartphone|comput|tech|gaming/i },
  { token: 'bright natural light', match: /salud|health|bienestar|wellness|natural|org[aá]nic|fitness|yoga|suplement|flor|plant/i },
  { token: 'wooden workshop bench', match: /ferreter|hardware|herramient|tool|refaccion|auto part|madera|wood|construcc|plomer|plumb/i },
  { token: 'soft pastel backdrop', match: /juguete|toy|regalo|gift|arte|art|manualidad|craft|infantil|kids|souvenir/i },
  { token: 'marble surface', match: /premium|lujo|luxury|gourmet|dise[nñ]o|designer|lujo|fine/i }
]);

function buildStyleToken(context = {}) {
  const haystack = [
    context.storeType,
    context.industry
  ].filter(Boolean).join(' ');
  if (!haystack) return 'plain backdrop surface';
  const entry = INDUSTRY_STYLE_TOKENS.find(candidate => candidate.match.test(haystack));
  return entry ? entry.token : 'plain backdrop surface';
}

function appendStyleToken(query, styleToken) {
  if (!query || !styleToken) return query;
  if (query.toLowerCase().includes(styleToken)) return query;
  return sanitizeImageSearchQuery(`${query} ${styleToken}`);
}

export async function enrichProductsWithPhotos(products, categories = [], context = {}) {
  if (!Array.isArray(products)) return [];
  const enriched = products.map((product) => ({ ...product }));
  const pending = [];
  enriched.forEach((product, index) => {
    const existing = context.replaceExisting ? '' : normalizeHttpsImageUrl(product.imageUrl || product.image);
    if (existing) {
      product.image = existing;
      product.imageUrl = existing;
      return;
    }

    product.image = '';
    product.imageUrl = '';
    delete product.imageCredit;

    pending.push(index);
  });

  const maxProducts = Number.isInteger(context.maxProducts)
    ? Math.max(0, Math.min(context.maxProducts, DEFAULT_MAX_ENRICHED_PRODUCTS))
    : DEFAULT_MAX_ENRICHED_PRODUCTS;
  const concurrency = Number.isInteger(context.concurrency)
    ? Math.max(1, Math.min(context.concurrency, DEFAULT_ENRICHMENT_CONCURRENCY))
    : DEFAULT_ENRICHMENT_CONCURRENCY;
  const queue = pending.slice(0, maxProducts);
  const queryCache = new Map();
  const usedImageUrls = new Set();
  const styleToken = buildStyleToken(context);
  let cursor = 0;

  async function enrichNext() {
    while (cursor < queue.length) {
      const productIndex = queue[cursor];
      cursor += 1;
      const product = enriched[productIndex];
      const query = appendStyleToken(buildImageQuery(product, categories), styleToken);
      if (!query) continue;

      if (!queryCache.has(query)) {
        queryCache.set(query, searchOpenverseImage(query, {
          fetchImpl: context.fetchImpl,
          timeoutMs: context.timeoutMs,
          maxAttempts: context.maxAttempts,
          excludeUrls: usedImageUrls
        }));
      }
      const match = await queryCache.get(query);
      if (match) {
        Object.assign(product, match);
        if (match.imageUrl) usedImageUrls.add(match.imageUrl);
      }
    }
  }

  const workerCount = Math.min(concurrency, queue.length);
  await Promise.allSettled(Array.from({ length: workerCount }, () => enrichNext()));
  return enriched;
}
