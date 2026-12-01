(function (root) {
  'use strict';

  const DESIGN_VERSION = 3;
  const DEFAULT_THEME = 'red';
  const DEFAULT_PRESET = 'essentials';
  const DEFAULT_LAYOUT = 'market';

  // Single source of truth for every copy limit the generation pipeline
  // enforces. Prompts (api/lib/prompts.js), the server finalizer
  // (api/lib/generated-store-review.js, api/lib/store-merchandising.js) and
  // the client-side preview sanitizer (js/ai-assistant.js) all read these so
  // the model is told the exact number the gate will cut at.
  const MERCHANDISING_LIMITS = Object.freeze({
    heroHeadline: 90,
    heroSubheadline: 180,
    announcement: 120,
    trustBadgeMaxItems: 4,
    trustBadgeMaxLength: 36,
    featuredMaxItems: 6,
    featuredMaxLength: 80
  });

  const STORE_TEXT_LIMITS = Object.freeze({
    storeName: 100,
    storeDescription: 500,
    categoryName: 80,
    categoryDescription: 200,
    productName: 120,
    productDescription: 500,
    shortDescription: 240
  });

  const THEME_IDS = Object.freeze([
    'red',
    'modern',
    'dark',
    'purple',
    'orange',
    'pink',
    'cyan',
    'yellow',
    'lime',
    'rose',
    'indigo'
  ]);

  const LEGACY_THEME_MAP = Object.freeze({
    azul: 'modern',
    blue: 'modern',
    default: DEFAULT_THEME,
    emerald: 'dark',
    green: 'dark',
    primary: DEFAULT_THEME,
    verde: 'dark'
  });

  const THEME_LABELS = Object.freeze({
    red: 'Rojo',
    modern: 'Azul moderno',
    dark: 'Verde esmeralda',
    purple: 'Morado',
    orange: 'Naranja',
    pink: 'Rosa',
    cyan: 'Cian',
    yellow: 'Amarillo',
    lime: 'Lima',
    rose: 'Rosa oscuro',
    indigo: 'Indigo'
  });

  // Locale-aware label tables. The plain THEME_LABELS / DESIGN_PRESET_LABELS
  // exports stay as the Spanish defaults for existing callers; pickers and
  // previews that know the merchant locale use the accessors below.
  const LABEL_LOCALES = Object.freeze(['es', 'en', 'pt']);
  const THEME_LABELS_BY_LOCALE = Object.freeze({
    es: THEME_LABELS,
    en: Object.freeze({
      red: 'Red', modern: 'Modern blue', dark: 'Emerald green', purple: 'Purple',
      orange: 'Orange', pink: 'Pink', cyan: 'Cyan', yellow: 'Yellow',
      lime: 'Lime', rose: 'Deep rose', indigo: 'Indigo'
    }),
    pt: Object.freeze({
      red: 'Vermelho', modern: 'Azul moderno', dark: 'Verde esmeralda', purple: 'Roxo',
      orange: 'Laranja', pink: 'Rosa', cyan: 'Ciano', yellow: 'Amarelo',
      lime: 'Verde lima', rose: 'Rosa escuro', indigo: 'Índigo'
    })
  });

  const THEME_VARS = Object.freeze({
    red: {
      '--primary-color': '#c81e1e',
      '--primary-dark': '#991b1b',
      '--primary-light': '#ff6b6b',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#b91c1c',
      '--store-hero-bg-start': '#b91c1c',
      '--store-hero-bg-end': '#991b1b',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #c81e1e 0%, #991b1b 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #c81e1e 0%, #991b1b 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(255, 49, 49, 0.5)',
      '--primary-glow': 'rgba(255, 49, 49, 0.35)',
      '--primary-color-light': 'rgba(255, 49, 49, 0.1)'
    },
    modern: {
      '--primary-color': '#2563eb',
      '--primary-dark': '#2563eb',
      '--primary-light': '#60a5fa',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#1d4ed8',
      '--store-hero-bg-start': '#1d4ed8',
      '--store-hero-bg-end': '#1e40af',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #2563eb 0%, #1e40af 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #2563eb 0%, #1e40af 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(59, 130, 246, 0.5)',
      '--primary-glow': 'rgba(59, 130, 246, 0.35)',
      '--primary-color-light': 'rgba(59, 130, 246, 0.1)'
    },
    dark: {
      '--primary-color': '#047857',
      '--primary-dark': '#065f46',
      '--primary-light': '#10b981',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#047857',
      '--store-hero-bg-start': '#047857',
      '--store-hero-bg-end': '#065f46',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #047857 0%, #065f46 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #047857 0%, #065f46 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(4, 120, 87, 0.5)',
      '--primary-glow': 'rgba(4, 120, 87, 0.35)',
      '--primary-color-light': 'rgba(4, 120, 87, 0.1)'
    },
    purple: {
      '--primary-color': '#7c3aed',
      '--primary-dark': '#7c3aed',
      '--primary-light': '#a78bfa',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#6d28d9',
      '--store-hero-bg-start': '#6d28d9',
      '--store-hero-bg-end': '#581c87',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #7c3aed 0%, #581c87 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #7c3aed 0%, #581c87 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(139, 92, 246, 0.5)',
      '--primary-glow': 'rgba(139, 92, 246, 0.35)',
      '--primary-color-light': 'rgba(139, 92, 246, 0.1)'
    },
    orange: {
      '--primary-color': '#c2410c',
      '--primary-dark': '#9a3412',
      '--primary-light': '#fb923c',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#9a3412',
      '--store-hero-bg-start': '#f97316',
      '--store-hero-bg-end': '#fb923c',
      '--store-hero-text': '#1e293b',
      '--store-hero-muted': '#334155',
      '--gradient': 'linear-gradient(135deg, #c2410c 0%, #9a3412 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #c2410c 0%, #9a3412 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(249, 115, 22, 0.5)',
      '--primary-glow': 'rgba(249, 115, 22, 0.35)',
      '--primary-color-light': 'rgba(249, 115, 22, 0.1)'
    },
    pink: {
      '--primary-color': '#be185d',
      '--primary-dark': '#9d174d',
      '--primary-light': '#f472b6',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#be185d',
      '--store-hero-bg-start': '#be185d',
      '--store-hero-bg-end': '#9d174d',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #be185d 0%, #9d174d 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #be185d 0%, #9d174d 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(236, 72, 153, 0.5)',
      '--primary-glow': 'rgba(236, 72, 153, 0.35)',
      '--primary-color-light': 'rgba(236, 72, 153, 0.1)'
    },
    cyan: {
      '--primary-color': '#0e7490',
      '--primary-dark': '#155e75',
      '--primary-light': '#06b6d4',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#0e7490',
      '--store-hero-bg-start': '#0e7490',
      '--store-hero-bg-end': '#155e75',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #0e7490 0%, #155e75 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #0e7490 0%, #155e75 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(14, 116, 144, 0.5)',
      '--primary-glow': 'rgba(14, 116, 144, 0.35)',
      '--primary-color-light': 'rgba(14, 116, 144, 0.1)'
    },
    yellow: {
      '--primary-color': '#a16207',
      '--primary-dark': '#854d0e',
      '--primary-light': '#facc15',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#92400e',
      '--store-hero-bg-start': '#eab308',
      '--store-hero-bg-end': '#facc15',
      '--store-hero-text': '#1e293b',
      '--store-hero-muted': '#334155',
      '--gradient': 'linear-gradient(135deg, #a16207 0%, #854d0e 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #a16207 0%, #854d0e 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(202, 138, 4, 0.5)',
      '--primary-glow': 'rgba(202, 138, 4, 0.35)',
      '--primary-color-light': 'rgba(202, 138, 4, 0.1)'
    },
    lime: {
      '--primary-color': '#4d7c0f',
      '--primary-dark': '#3f6212',
      '--primary-light': '#a3e635',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#3f6212',
      '--store-hero-bg-start': '#84cc16',
      '--store-hero-bg-end': '#a3e635',
      '--store-hero-text': '#1e293b',
      '--store-hero-muted': '#334155',
      '--gradient': 'linear-gradient(135deg, #4d7c0f 0%, #3f6212 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #4d7c0f 0%, #3f6212 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(101, 163, 13, 0.5)',
      '--primary-glow': 'rgba(101, 163, 13, 0.35)',
      '--primary-color-light': 'rgba(101, 163, 13, 0.1)'
    },
    rose: {
      '--primary-color': '#be123c',
      '--primary-dark': '#9f1239',
      '--primary-light': '#fb7185',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#be123c',
      '--store-hero-bg-start': '#be123c',
      '--store-hero-bg-end': '#9f1239',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #be123c 0%, #9f1239 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #be123c 0%, #9f1239 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(244, 63, 94, 0.5)',
      '--primary-glow': 'rgba(244, 63, 94, 0.35)',
      '--primary-color-light': 'rgba(244, 63, 94, 0.1)'
    },
    indigo: {
      '--primary-color': '#4f46e5',
      '--primary-dark': '#4f46e5',
      '--primary-light': '#818cf8',
      '--primary-text': '#ffffff',
      '--on-primary': '#ffffff',
      '--primary-text-on-light': '#4338ca',
      '--store-hero-bg-start': '#4338ca',
      '--store-hero-bg-end': '#3730a3',
      '--store-hero-text': '#ffffff',
      '--store-hero-muted': '#f8fafc',
      '--gradient': 'linear-gradient(135deg, #4f46e5 0%, #3730a3 100%)',
      '--primary-gradient': 'linear-gradient(135deg, #4f46e5 0%, #3730a3 100%)',
      '--shadow-primary': '0 10px 40px -10px rgba(99, 102, 241, 0.5)',
      '--primary-glow': 'rgba(99, 102, 241, 0.35)',
      '--primary-color-light': 'rgba(99, 102, 241, 0.1)'
    }
  });

  const DESIGN_PRESET_IDS = Object.freeze([
    'essentials',
    'boutique',
    'catalog',
    'fresh',
    'premium',
    'playful',
    'tech',
    'wellness',
    'abarrotes'
  ]);

  const LAYOUT_IDS = Object.freeze([
    'market',
    'editorial',
    'menu',
    'catalog',
    'showcase'
  ]);

  const LAYOUT_BY_PRESET = Object.freeze({
    essentials: 'market',
    playful: 'market',
    boutique: 'editorial',
    fresh: 'menu',
    catalog: 'catalog',
    tech: 'catalog',
    premium: 'showcase',
    wellness: 'showcase',
    abarrotes: 'market'
  });

  const LEGACY_LAYOUT_MAP = Object.freeze({
    balanced: 'market',
    lively: 'menu'
  });

  const DESIGN_SETTING_OPTIONS = Object.freeze({
    layoutId: LAYOUT_IDS,
    heroStyle: Object.freeze(['centered', 'split', 'compact']),
    cardStyle: Object.freeze(['soft', 'bordered', 'image-led']),
    density: Object.freeze(['comfortable', 'compact']),
    fontPairing: Object.freeze(['modern', 'editorial', 'friendly']),
    radius: Object.freeze(['square', 'soft', 'rounded', 'pill']),
    imageRatio: Object.freeze(['square', 'portrait', 'landscape', 'wide']),
    heroFocalPoint: Object.freeze([
      'center',
      'top',
      'bottom',
      'left',
      'right',
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right'
    ])
  });

  const SECTION_KEYS = Object.freeze([
    'announcement',
    'hero',
    'categories',
    'featured',
    'catalog',
    'trust',
    'testimonials',
    'footer'
  ]);

  const LEGACY_SECTION_MAP = Object.freeze({
    products: 'catalog',
    reviews: 'testimonials'
  });

  const LAYOUT_SECTION_ORDERS = Object.freeze({
    market: Object.freeze(['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer']),
    editorial: Object.freeze(['announcement', 'hero', 'featured', 'categories', 'catalog', 'trust', 'testimonials', 'footer']),
    menu: Object.freeze(['announcement', 'hero', 'categories', 'catalog', 'featured', 'trust', 'testimonials', 'footer']),
    catalog: Object.freeze(['announcement', 'hero', 'categories', 'catalog', 'featured', 'trust', 'testimonials', 'footer']),
    showcase: Object.freeze(['announcement', 'hero', 'trust', 'featured', 'categories', 'catalog', 'testimonials', 'footer'])
  });

  const PRESET_DESIGN_DEFAULTS = Object.freeze({
    essentials: { heroStyle: 'centered', cardStyle: 'soft', density: 'comfortable', fontPairing: 'modern' },
    boutique: { heroStyle: 'split', cardStyle: 'image-led', density: 'comfortable', fontPairing: 'editorial' },
    catalog: { heroStyle: 'compact', cardStyle: 'bordered', density: 'compact', fontPairing: 'modern' },
    fresh: { heroStyle: 'compact', cardStyle: 'soft', density: 'compact', fontPairing: 'friendly' },
    premium: { heroStyle: 'split', cardStyle: 'image-led', density: 'comfortable', fontPairing: 'editorial' },
    playful: { heroStyle: 'centered', cardStyle: 'soft', density: 'comfortable', fontPairing: 'friendly' },
    tech: { heroStyle: 'compact', cardStyle: 'bordered', density: 'compact', fontPairing: 'modern' },
    wellness: { heroStyle: 'centered', cardStyle: 'soft', density: 'comfortable', fontPairing: 'friendly' },
    abarrotes: { heroStyle: 'compact', cardStyle: 'bordered', density: 'compact', fontPairing: 'friendly' }
  });

  const LAYOUT_DESIGN_DEFAULTS = Object.freeze({
    market: Object.freeze({ heroStyle: 'centered', cardStyle: 'soft', density: 'comfortable', fontPairing: 'modern', radius: 'rounded', imageRatio: 'square' }),
    editorial: Object.freeze({ heroStyle: 'split', cardStyle: 'image-led', density: 'comfortable', fontPairing: 'editorial', radius: 'soft', imageRatio: 'portrait' }),
    menu: Object.freeze({ heroStyle: 'compact', cardStyle: 'soft', density: 'compact', fontPairing: 'friendly', radius: 'rounded', imageRatio: 'landscape' }),
    catalog: Object.freeze({ heroStyle: 'compact', cardStyle: 'bordered', density: 'compact', fontPairing: 'modern', radius: 'soft', imageRatio: 'wide' }),
    showcase: Object.freeze({ heroStyle: 'split', cardStyle: 'image-led', density: 'comfortable', fontPairing: 'editorial', radius: 'rounded', imageRatio: 'landscape' })
  });

  const DESIGN_PRESET_LABELS = Object.freeze({
    essentials: 'Esencial',
    boutique: 'Boutique',
    catalog: 'Catalogo',
    fresh: 'Fresh',
    premium: 'Premium',
    playful: 'Playful',
    tech: 'Tech',
    wellness: 'Wellness',
    abarrotes: 'Mercado'
  });

  const DESIGN_PRESET_LABELS_BY_LOCALE = Object.freeze({
    es: DESIGN_PRESET_LABELS,
    en: Object.freeze({
      essentials: 'Essentials', boutique: 'Boutique', catalog: 'Catalog', fresh: 'Fresh',
      premium: 'Premium', playful: 'Playful', tech: 'Tech', wellness: 'Wellness', abarrotes: 'Market stall'
    }),
    pt: Object.freeze({
      essentials: 'Essencial', boutique: 'Boutique', catalog: 'Catálogo', fresh: 'Fresh',
      premium: 'Premium', playful: 'Playful', tech: 'Tech', wellness: 'Wellness', abarrotes: 'Mercearia'
    })
  });

  function normalizeToken(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function textIncludesAny(text, needles) {
    return needles.some((needle) => text.includes(needle));
  }

  const THEME_BY_PRESET = Object.freeze({
    essentials: DEFAULT_THEME,
    boutique: 'pink',
    catalog: 'indigo',
    fresh: 'orange',
    premium: 'dark',
    playful: 'purple',
    tech: 'modern',
    wellness: 'lime',
    abarrotes: 'yellow'
  });

  function inferTheme(context) {
    const preset = inferDesignPreset(context);
    return THEME_BY_PRESET[preset] || DEFAULT_THEME;
  }

  function normalizeTheme(theme, context) {
    const token = normalizeToken(theme);
    if (!token || token === 'auto' || token === 'automatic') return inferTheme(context);
    const mapped = LEGACY_THEME_MAP[token] || token;
    return THEME_IDS.includes(mapped) ? mapped : DEFAULT_THEME;
  }

  function inferDesignPreset(context) {
    const ctx = context || {};
    const haystack = [
      ctx.storeType,
      ctx.industry,
      ctx.name,
      ctx.description,
      ...(Array.isArray(ctx.keywords) ? ctx.keywords : [])
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    // Neighborhood grocery / corner-store family first: it is the most
    // common real business on the platform and must not fall through to the
    // generic default. Keywords cover es/en/pt spellings.
    if (
      textIncludesAny(haystack, [
        'abarrotes', 'despensa', 'tienda de barrio', 'tiendita', 'mercado',
        'grocery', 'corner store', 'convenience store', 'bodega',
        'mercearia', 'armazem', 'loja de bairro', 'mercado de bairro',
        'minimarket', 'supermercado'
      ])
    ) {
      return 'abarrotes';
    }
    if (
      ctx.storeType === 'menu' ||
      textIncludesAny(haystack, [
        'restaurante', 'restaurant', 'gastronomia', 'gastronomy', 'comida', 'food',
        'bebida', 'drink', 'menu', 'pizza', 'sushi', 'cafe', 'coffee', 'cafeteria',
        'bakery', 'panaderia', 'cocina', 'kitchen', 'taqueria', 'cantina',
        'pizzaria', 'lanchonete', 'hamburgueria', 'padaria', 'refeicao'
      ])
    ) {
      return 'fresh';
    }
    if (textIncludesAny(haystack, ['moda', 'ropa', 'boutique', 'joyeria', 'belleza', 'cosmetico', 'skincare', 'perfume',
      'fashion', 'clothing', 'apparel', 'jewelry', 'beauty', 'cosmetics', 'fragrance',
      'roupa', 'joalheria', 'moda feminina', 'cuidado pessoal'])) {
      return 'boutique';
    }
    if (textIncludesAny(haystack, ['premium', 'lujo', 'luxury', 'designer', 'gourmet', 'fine', 'luxo', 'artesanal exclusivo'])) {
      return 'premium';
    }
    if (textIncludesAny(haystack, ['tecnologia', 'tech', 'gadget', 'laptop', 'celular', 'smartphone', 'electronica',
      'technology', 'electronics', 'computadora', 'computer', 'notebook', 'informatica', 'accesorios electronicos'])) {
      return 'tech';
    }
    if (textIncludesAny(haystack, ['salud', 'bienestar', 'wellness', 'natural', 'organico', 'fitness', 'yoga', 'suplemento',
      'health', 'organic', 'supplement', 'saude', 'bem-estar', 'bem estar', 'suplemento', 'natural'])) {
      return 'wellness';
    }
    if (textIncludesAny(haystack, ['juguete', 'regalo', 'souvenir', 'arte', 'manualidad', 'creativo', 'infantil',
      'toy', 'toys', 'gift', 'art', 'craft', 'creative', 'kids',
      'brinquedo', 'presente', 'artesanato', 'infantil'])) {
      return 'playful';
    }
    if (textIncludesAny(haystack, ['catalogo', 'mayoreo', 'ferreteria', 'herramienta', 'refaccion', 'educacion', 'libro',
      'catalog', 'wholesale', 'hardware', 'tools', 'auto parts', 'education', 'books', 'school',
      'catalogo atacadista', 'ferragem', 'ferramentas', 'pecas', 'educacao', 'livro', 'livraria'])) {
      return 'catalog';
    }
    return DEFAULT_PRESET;
  }

  function normalizeDesignPreset(preset, context) {
    const token = normalizeToken(preset);
    return DESIGN_PRESET_IDS.includes(token) ? token : inferDesignPreset(context);
  }

  function normalizeLayoutId(layoutId, preset, context) {
    const token = normalizeToken(layoutId);
    const mapped = LEGACY_LAYOUT_MAP[token] || token;
    if (LAYOUT_IDS.includes(mapped)) return mapped;
    const normalizedPreset = normalizeDesignPreset(preset, context);
    return LAYOUT_BY_PRESET[normalizedPreset] || DEFAULT_LAYOUT;
  }

  function getLayoutFamily(preset, context) {
    const ctx = context && typeof context === 'object' ? context : {};
    const settings = ctx.designSettings && typeof ctx.designSettings === 'object' ? ctx.designSettings : {};
    return normalizeLayoutId(settings.layoutId || ctx.layoutId || ctx.layoutFamily, preset, ctx);
  }

  function normalizeAccentColor(value) {
    const text = String(value || '').trim();
    return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : '';
  }

  function normalizeHeroMediaUrl(value) {
    const text = String(value || '').trim();
    if (!text || text.length > 2000) return '';
    try {
      const parsed = new URL(text);
      return parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function normalizeSectionKey(value) {
    const token = normalizeToken(value);
    return LEGACY_SECTION_MAP[token] || token;
  }

  function normalizeDesignSettings(settings, preset, context) {
    const source = settings && typeof settings === 'object' ? settings : {};
    const normalizedPreset = normalizeDesignPreset(preset, context || {});
    const layoutId = normalizeLayoutId(source.layoutId || source.layoutFamily, normalizedPreset, context || {});
    const presetDefaults = PRESET_DESIGN_DEFAULTS[normalizedPreset] || PRESET_DESIGN_DEFAULTS.essentials;
    const layoutDefaults = LAYOUT_DESIGN_DEFAULTS[layoutId] || LAYOUT_DESIGN_DEFAULTS[DEFAULT_LAYOUT];
    // Preset intent wins the four shared fields; the layout contributes the
    // structural extras (radius, imageRatio). The tables are kept consistent
    // per preset↔layout pair so auto combinations never fight each other.
    const defaults = Object.assign({}, layoutDefaults, presetDefaults);
    const sectionOrder = [];
    const requestedOrder = Array.isArray(source.sectionOrder)
      ? source.sectionOrder
      : (LAYOUT_SECTION_ORDERS[layoutId] || SECTION_KEYS);
    requestedOrder.forEach(key => {
      const normalizedKey = normalizeSectionKey(key);
      if (SECTION_KEYS.includes(normalizedKey) && !sectionOrder.includes(normalizedKey)) sectionOrder.push(normalizedKey);
    });
    SECTION_KEYS.forEach(key => {
      if (!sectionOrder.includes(key)) sectionOrder.push(key);
    });

    const requestedHidden = Array.isArray(source.hiddenSections) ? source.hiddenSections : [];
    const legacyReviewsHidden = requestedHidden.some(key => normalizeToken(key) === 'reviews');
    const hiddenSections = [...new Set(requestedHidden
      .map(normalizeSectionKey)
      .filter(key => SECTION_KEYS.includes(key) && key !== 'catalog' && key !== 'footer'))];
    const reviewsEnabled = typeof source.reviewsEnabled === 'boolean'
      ? source.reviewsEnabled
      : !legacyReviewsHidden;

    return {
      layoutId,
      heroStyle: DESIGN_SETTING_OPTIONS.heroStyle.includes(source.heroStyle) ? source.heroStyle : defaults.heroStyle,
      cardStyle: DESIGN_SETTING_OPTIONS.cardStyle.includes(source.cardStyle) ? source.cardStyle : defaults.cardStyle,
      density: DESIGN_SETTING_OPTIONS.density.includes(source.density) ? source.density : defaults.density,
      fontPairing: DESIGN_SETTING_OPTIONS.fontPairing.includes(source.fontPairing) ? source.fontPairing : defaults.fontPairing,
      radius: DESIGN_SETTING_OPTIONS.radius.includes(source.radius) ? source.radius : defaults.radius,
      imageRatio: DESIGN_SETTING_OPTIONS.imageRatio.includes(source.imageRatio) ? source.imageRatio : defaults.imageRatio,
      accentColor: normalizeAccentColor(source.accentColor),
      heroMediaUrl: normalizeHeroMediaUrl(source.heroMediaUrl),
      heroFocalPoint: DESIGN_SETTING_OPTIONS.heroFocalPoint.includes(source.heroFocalPoint) ? source.heroFocalPoint : 'center',
      reviewsEnabled,
      sectionOrder,
      hiddenSections
    };
  }

  function normalizeStoreDesign(store, context) {
    const source = store || {};
    const ctx = Object.assign({}, context || {}, source);
    const normalizedTheme = normalizeTheme(source.theme, ctx);
    const normalizedPreset = normalizeDesignPreset(
      source.designPreset || source.design || source.layout || source.stylePreset,
      ctx
    );

    const sourceSettings = source.designSettings && typeof source.designSettings === 'object'
      ? Object.assign({}, source.designSettings)
      : {};
    if (!sourceSettings.layoutId && (source.layoutId || source.layoutFamily)) {
      sourceSettings.layoutId = source.layoutId || source.layoutFamily;
    }

    return Object.assign({}, source, {
      theme: normalizedTheme,
      designPreset: normalizedPreset,
      designSettings: normalizeDesignSettings(sourceSettings, normalizedPreset, ctx),
      designVersion: DESIGN_VERSION
    });
  }

  function applyStoreDesignFields(target, context) {
    if (!target || typeof target !== 'object') return normalizeStoreDesign(target, context);
    const normalized = normalizeStoreDesign(target, context);
    target.theme = normalized.theme;
    target.designPreset = normalized.designPreset;
    target.designSettings = normalized.designSettings;
    target.designVersion = normalized.designVersion;
    return target;
  }

  function getThemeVars(theme) {
    return THEME_VARS[normalizeTheme(theme)] || THEME_VARS[DEFAULT_THEME];
  }

  function localizedLabelTable(tableByLocale, locale) {
    const normalized = String(locale || '').trim().toLowerCase().split('-')[0];
    return tableByLocale[LABEL_LOCALES.includes(normalized) ? normalized : 'es'];
  }

  function getThemeLabel(theme, locale) {
    return localizedLabelTable(THEME_LABELS_BY_LOCALE, locale)[normalizeTheme(theme)] || String(theme || '');
  }

  function getDesignPresetLabel(preset, locale) {
    const normalized = normalizeDesignPreset(preset);
    return localizedLabelTable(DESIGN_PRESET_LABELS_BY_LOCALE, locale)[normalized] || normalized;
  }

  const api = Object.freeze({
    DESIGN_VERSION,
    DEFAULT_THEME,
    DEFAULT_PRESET,
    DEFAULT_LAYOUT,
    THEME_IDS,
    THEME_LABELS,
    THEME_LABELS_BY_LOCALE,
    THEME_VARS,
    LEGACY_THEME_MAP,
    MERCHANDISING_LIMITS,
    STORE_TEXT_LIMITS,
    DESIGN_PRESET_IDS,
    DESIGN_PRESET_LABELS,
    DESIGN_PRESET_LABELS_BY_LOCALE,
    LAYOUT_IDS,
    LAYOUT_BY_PRESET,
    LAYOUT_FAMILY_IDS: LAYOUT_IDS,
    LAYOUT_FAMILY_BY_PRESET: LAYOUT_BY_PRESET,
    LEGACY_LAYOUT_MAP,
    DESIGN_SETTING_OPTIONS,
    SECTION_KEYS,
    LEGACY_SECTION_MAP,
    LAYOUT_SECTION_ORDERS,
    PRESET_DESIGN_DEFAULTS,
    LAYOUT_DESIGN_DEFAULTS,
    normalizeTheme,
    normalizeDesignPreset,
    normalizeStoreDesign,
    applyStoreDesignFields,
    inferTheme,
    inferDesignPreset,
    getLayoutFamily,
    normalizeLayoutId,
    normalizeDesignSettings,
    normalizeAccentColor,
    normalizeHeroMediaUrl,
    normalizeSectionKey,
    normalizeToken,
    getThemeVars,
    getThemeLabel,
    getDesignPresetLabel
  });

  root.MiniTiendAIStoreDesign = api;
  root.StoreDesign = api;
})(globalThis);
