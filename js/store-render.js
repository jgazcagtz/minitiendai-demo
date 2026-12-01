// Store Render Module — extracted from store.js
// Handles store header rendering, product grid, category navigation.
// Depends on globals: window.storeData, window.products, window.categories, window.currentCategory (from store.js)
// Depends on functions: escapeHtml (utils.js), showNotification (toast.js), applyStoreDesign (store-theme.js)
// Depends on functions: runCheckoutAction (cart.js — lazy-loaded before any buy-now click resolves)
/* global runCheckoutAction */

function storeRenderText(key, replacements) {
  return window.StoreLocale?.t(key, replacements) || key;
}

function formatStoreMoney(value, entity) {
  return window.StoreFormat?.formatMoney(value, { entity }) || `$${Number(value || 0).toFixed(2)}`;
}

// ── Search highlight (C4) ──
// store-search.js publishes the active normalized terms on
// window.__storeSearchHighlight; each card name wraps matching words in
// <mark>. Every chunk is escaped before/after so names stay XSS-safe.
function highlightSearchMatches(name) {
  const terms = Array.isArray(window.__storeSearchHighlight) ? window.__storeSearchHighlight : [];
  if (!terms.length) return escapeHtml(name);
  const normalize = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const withinOneEdit = (a, b) => {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return true;
  };
  return String(name ?? '').split(/(\s+)/).map((chunk) => {
    if (!chunk || /^\s+$/.test(chunk)) return escapeHtml(chunk);
    const word = chunk.replace(/[.,;:!?()¿¡"'-]+$/, '');
    const trailing = chunk.slice(word.length);
    const wordNorm = normalize(word);
    if (!wordNorm) return escapeHtml(chunk);
    const hit = terms.some((term) => (
      wordNorm.includes(term) ||
      (term.length >= 4 && wordNorm.length >= 4 && withinOneEdit(wordNorm, term))
    ));
    return hit
      ? `<mark class="search-hit">${escapeHtml(word)}</mark>${escapeHtml(trailing)}`
      : escapeHtml(chunk);
  }).join('');
}

function updateStoreMetaTags() {
  if (!window.storeData) return;
  const name = window.storeData.name || 'Mi Tienda';
  const seo = window.storeData.seo || {};
  const desc = seo.metaDescription || window.storeData.description || 'Tienda en línea creada con MiniTiendAI';
  const logoUrl = window.storeData.logoUrl || window.storeData.logo || '';
  document.title = seo.metaTitle || `${name} - MiniTiendAI`;
  const updates = {
    'meta[property="og:title"]': seo.metaTitle || `${name} - MiniTiendAI`,
    'meta[property="og:description"]': desc,
    'meta[name="description"]': desc,
    'meta[name="twitter:title"]': seo.metaTitle || `${name} - MiniTiendAI`,
    'meta[name="twitter:description"]': desc,
  };
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) {
    const url = new URL(canonical.href);
    const locale = window.StoreLocale?.getLocale() || window.storeData.defaultLocale || 'es';
    const defaultLocale = window.storeData.defaultLocale || 'es';
    url.searchParams.delete('lang');
    if (locale !== defaultLocale && window.storeData.enabledLocales?.includes(locale) && window.storeData.translations?.[locale]) url.searchParams.set('lang', locale);
    canonical.href = url.href;
    updates['meta[property="og:url"]'] = url.href;
  }
  for (const [sel, content] of Object.entries(updates)) {
    const el = document.querySelector(sel);
    if (el) el.setAttribute('content', content);
  }

  // Set og:image and twitter:image for social sharing previews
  if (logoUrl) {
    const absoluteLogo = logoUrl.startsWith('http') ? logoUrl : `${window.location.origin}${logoUrl}`;
    const ogImage = document.querySelector('meta[property="og:image"]');
    if (ogImage) {
      ogImage.setAttribute('content', absoluteLogo);
    } else {
      const meta = document.createElement('meta');
      meta.setAttribute('property', 'og:image');
      meta.setAttribute('content', absoluteLogo);
      document.head.appendChild(meta);
    }
    const twImage = document.querySelector('meta[name="twitter:image"]');
    if (twImage) {
      twImage.setAttribute('content', absoluteLogo);
    } else {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'twitter:image');
      meta.setAttribute('content', absoluteLogo);
      document.head.appendChild(meta);
    }
  }
}

function normalizeStoreMerchandising(store) {
  const merchandising = store?.merchandising;
  if (!merchandising || typeof merchandising !== 'object') return null;
  const normalized = {
    heroHeadline: String(merchandising.heroHeadline || '').trim(),
    heroSubheadline: String(merchandising.heroSubheadline || '').trim(),
    announcement: String(merchandising.announcement || '').trim(),
    trustBadges: Array.isArray(merchandising.trustBadges)
      ? merchandising.trustBadges.map(function (badge) { return String(badge || '').trim(); }).filter(Boolean).slice(0, 4)
      : [],
    featuredProductNames: Array.isArray(merchandising.featuredProductNames)
      ? merchandising.featuredProductNames.map(function (name) { return String(name || '').trim(); }).filter(Boolean).slice(0, 6)
      : []
  };
  const hasContent = normalized.heroHeadline ||
    normalized.heroSubheadline ||
    normalized.announcement ||
    normalized.trustBadges.length > 0 ||
    normalized.featuredProductNames.length > 0;
  return hasContent ? normalized : null;
}

function normalizeFeaturedName(name) {
  const design = window.StoreDesign || window.MiniTiendAIStoreDesign;
  // Accent/case-insensitive compare: the generated hero name must survive
  // "Tacos al pastor" vs "Tacos Al Pastor" without silently falling back to
  // an arbitrary hero product.
  const raw = String(name || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return design?.normalizeToken ? design.normalizeToken(raw) : raw.replace(/\s+/g, ' ');
}

function getStoreHeroProduct(merchandising) {
  const productList = Array.isArray(window.products) ? window.products : [];
  if (productList.length === 0) return null;

  const desiredNames = (merchandising?.featuredProductNames || [])
    .map(normalizeFeaturedName)
    .filter(Boolean);

  return productList.find(function (product) {
    return desiredNames.includes(normalizeFeaturedName(product.name));
  }) || productList.find(function (product) {
    return product.imageUrl || product.image;
  }) || productList[0] || null;
}

function renderStoreMerchandising() {
  const merchandising = normalizeStoreMerchandising(window.storeData);
  document.querySelectorAll('.store-merchandising-copy, .store-hero-featured-product').forEach(function (node) {
    node.remove();
  });

  const storeDescriptionEl = document.getElementById('store-description');
  const storeInfo = document.querySelector('.store-info');
  const heroProduct = getStoreHeroProduct(merchandising);
  const storeName = window.storeData?.name || 'Mi Tienda';
  const settings = window.storeData?.designSettings || {};
  const announcement = document.getElementById('announcement-section');
  const trustSection = document.getElementById('trust-section');
  const trustBadges = document.getElementById('store-trust-badges');
  const heroMediaProduct = settings.heroMediaUrl
    ? Object.assign({}, heroProduct || {}, { name: storeName, imageUrl: settings.heroMediaUrl })
    : heroProduct;

  if (storeInfo && heroMediaProduct) {
    const heroProductEl = document.createElement('div');
    heroProductEl.className = 'store-hero-featured-product';
    heroProductEl.innerHTML = `
      <div class="store-hero-product-media">
        ${window.StoreMedia.render(heroMediaProduct, {
          loading: 'eager',
          showCredit: false,
          fallbackLabel: storeRenderText('featuredProduct'),
          width: 1200,
          height: 900,
          sizes: '(max-width: 720px) 88vw, 42vw'
        })}
      </div>
      <div class="store-hero-product-copy">
        <span>${escapeHtml(storeRenderText('featuredBadge'))}</span>
        <strong>${escapeHtml(heroProduct?.name || storeName)}</strong>
        ${heroProduct?.price ? `<small>${escapeHtml(formatStoreMoney(heroProduct.price, heroProduct))}</small>` : ''}
      </div>
    `;
    storeInfo.insertAdjacentElement('afterbegin', heroProductEl);
  }

  if (announcement) {
    announcement.innerHTML = '';
    announcement.classList.add('hidden');
  }
  if (trustBadges) trustBadges.innerHTML = '';
  if (trustSection) trustSection.classList.add('hidden');
  if (!merchandising) return;

  if (announcement && merchandising.announcement) {
    announcement.innerHTML = `<i class="fas fa-bolt"></i><span>${escapeHtml(merchandising.announcement)}</span>`;
    announcement.classList.remove('hidden');
  }

  if (storeDescriptionEl && (merchandising.heroHeadline || merchandising.heroSubheadline)) {
    const copy = document.createElement('div');
    copy.className = 'store-merchandising-copy';
    copy.innerHTML = `
      ${merchandising.heroHeadline ? `<p class="store-hero-headline">${escapeHtml(merchandising.heroHeadline)}</p>` : ''}
      ${merchandising.heroSubheadline ? `<p class="store-hero-subheadline">${escapeHtml(merchandising.heroSubheadline)}</p>` : ''}
    `;
    storeDescriptionEl.insertAdjacentElement('afterend', copy);
  }

  if (trustSection && trustBadges && merchandising.trustBadges.length > 0) {
    trustBadges.innerHTML = merchandising.trustBadges.map(function (badge) {
      return `<span><i class="fas fa-check"></i>${escapeHtml(badge)}</span>`;
    }).join('');
    trustSection.classList.remove('hidden');
  }
}

function normalizeStoreTestimonials(store) {
  if (!Array.isArray(store?.testimonials)) return [];
  return store.testimonials.slice(0, 6).map(function (item) {
    if (typeof item === 'string') return { quote: item.trim(), name: '', role: '', rating: 0 };
    if (!item || typeof item !== 'object') return null;
    return {
      quote: String(item.quote || '').trim(),
      name: String(item.name || '').trim(),
      role: String(item.role || '').trim(),
      rating: Number.isInteger(item.rating) ? Math.min(5, Math.max(1, item.rating)) : 0
    };
  }).filter(function (item) { return item?.quote; });
}

function renderStoreTestimonials() {
  const section = document.getElementById('testimonials-section');
  const grid = document.getElementById('store-testimonials-grid');
  if (!section || !grid) return;
  const testimonials = normalizeStoreTestimonials(window.storeData);
  grid.innerHTML = '';
  section.classList.toggle('hidden', testimonials.length === 0);
  if (testimonials.length === 0) return;
  grid.innerHTML = testimonials.map(function (item) {
    const stars = item.rating > 0
      ? `<span class="store-testimonial-rating" aria-label="${item.rating} de 5">${'★'.repeat(item.rating)}${'☆'.repeat(5 - item.rating)}</span>`
      : '';
    return `<figure class="store-testimonial-card">
      ${stars}
      <blockquote>${escapeHtml(item.quote)}</blockquote>
      ${(item.name || item.role) ? `<figcaption><strong>${escapeHtml(item.name)}</strong>${item.role ? `<span>${escapeHtml(item.role)}</span>` : ''}</figcaption>` : ''}
    </figure>`;
  }).join('');
}

function injectJsonLd() {
  if (!window.storeData) return;
  // Remove any previously injected JSON-LD to avoid duplicates
  document.querySelectorAll('script[data-minitiendai-jsonld]').forEach(el => el.remove());

  const store = window.storeData;
  const storeSchema = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: store.name || 'Mi Tienda',
    description: store.description || '',
    url: document.querySelector('link[rel="canonical"]')?.href || window.location.href
  };
  if (store.logoUrl || store.logo) storeSchema.image = store.logoUrl || store.logo;
  if (store.address) storeSchema.address = { '@type': 'PostalAddress', streetAddress: store.address };
  if (store.phone) storeSchema.telephone = store.phone;

  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.setAttribute('data-minitiendai-jsonld', 'store');
  script.textContent = JSON.stringify(storeSchema);
  document.head.appendChild(script);

  // BreadcrumbList schema — Home > Store
  const storeName = (store.name || 'Mi Tienda').replace(/[<>"]/g, '');
  const storeUrl = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'MiniTiendAI', item: 'https://minitiendai.com' },
      { '@type': 'ListItem', position: 2, name: storeName, item: storeUrl }
    ]
  };
  const bcScript = document.createElement('script');
  bcScript.type = 'application/ld+json';
  bcScript.setAttribute('data-minitiendai-jsonld', 'breadcrumb');
  bcScript.textContent = JSON.stringify(breadcrumb);
  document.head.appendChild(bcScript);

  const prods = (window.storeProducts || window.products || []).slice(0, 30);
  if (prods.length > 0) {
    const merchant = window.MerchantSchema || {};
    const offerCurrencyOf = function (p) {
      const raw = String(p.currency || window.storeData?.currency || 'MXN').toUpperCase();
      return /^[A-Z]{3}$/.test(raw) ? raw : 'MXN';
    };
    const productItem = function (p) {
      const brand = typeof merchant.buildProductBrand === 'function' ? merchant.buildProductBrand(store.name) : null;
      const extensions = typeof merchant.buildMerchantOfferFields === 'function' ? merchant.buildMerchantOfferFields(window.storeData, offerCurrencyOf(p)) : {};
      return {
        '@type': 'Product',
        name: p.name || '',
        description: (p.description || '').slice(0, 200),
        image: p.imageUrl || p.image || undefined,
        ...(brand ? { brand: brand } : {}),
        offers: Object.assign({
          '@type': 'Offer',
          price: p.price || 0,
          priceCurrency: offerCurrencyOf(p),
          availability: (p.available === false || (typeof p.stock === 'number' && p.stock === 0)) ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock'
        }, extensions)
      };
    };
    const itemList = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: (store.name || 'Tienda') + ' — Productos',
      numberOfItems: prods.length,
      itemListElement: prods.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: productItem(p)
      }))
    };
    const prodScript = document.createElement('script');
    prodScript.type = 'application/ld+json';
    prodScript.setAttribute('data-minitiendai-jsonld', 'products');
    prodScript.textContent = JSON.stringify(itemList);
    document.head.appendChild(prodScript);
  }
}

function renderStore() {
  if (!window.storeData) {
    showError('not-found');
    return;
  }

  if (typeof window.applyStoreDesign === 'function') {
    window.storeData = window.applyStoreDesign(window.storeData) || window.storeData;
  } else if (window.storeData.theme && typeof window.applyTheme === 'function') {
    window.storeData.theme = window.applyTheme(window.storeData.theme);
  }

  updateStoreMetaTags();
  injectJsonLd();

  // Update store header
  const storeLogo = document.getElementById('store-logo');
  if (storeLogo) {
    if (window.storeData.logoUrl || window.storeData.logo) {
      storeLogo.src = window.storeData.logoUrl || window.storeData.logo;
      storeLogo.width = 320;
      storeLogo.height = 160;
      storeLogo.decoding = 'async';
      storeLogo.style.display = 'block';
      storeLogo.classList.remove('hidden');
    } else {
      storeLogo.style.display = 'none';
    }
  }

  storeName.textContent = window.storeData.name || 'Mi Tienda';
  storeDescription.textContent = window.storeData.description || '';
  storeAddress.textContent = window.storeData.address || '';
  renderStoreMerchandising();
  renderStoreTestimonials();

  // Helper to get social media value (supports both nested and direct fields)
  const getSocialValue = (key) => {
    return window.storeData.socialMedia?.[key] || window.storeData[key] || '';
  };

  // Build business info section
  let businessInfo = '';

  // Business hours - handle both "hours" and "businessHours" fields
  const businessHours = window.storeData.businessHours || window.storeData.hours;
  if (businessHours) {
    businessInfo += `
      <div class="business-info business-hours">
        <i class="fas fa-clock"></i>
        <span>${escapeHtml(businessHours)}</span>
      </div>`;
  }

  // Industry
  if (window.storeData.industry) {
    businessInfo += `
      <div class="business-info">
        <i class="fas fa-store"></i>
        <span>${escapeHtml(window.storeData.industry)}</span>
      </div>`;
  }

  // Build social media links section
  let socialLinks = '';
  const socialPlatforms = [
    ['instagram', 'Instagram', 'instagram', 'fab fa-instagram'],
    ['facebook', 'Facebook', 'facebook', 'fab fa-facebook-f'],
    ['tiktok', 'TikTok', 'tiktok', 'fab fa-tiktok'],
    ['twitter', 'X / Twitter', 'twitter', 'fab fa-twitter'],
    ['youtube', 'YouTube', 'youtube', 'fab fa-youtube'],
    ['linkedin', 'LinkedIn', 'linkedin', 'fab fa-linkedin-in']
  ];

  for (const [field, label, cssName, icon] of socialPlatforms) {
    const href = window.MiniTiendAISocial.normalizeSocialProfile(field, getSocialValue(field));
    if (!href) continue;
    socialLinks += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="social-link social-${cssName}" title="${label}" aria-label="${label}">
      <i class="${icon}"></i>
    </a>`;
  }

  if (socialLinks) {
    businessInfo += `<div class="social-links">${socialLinks}</div>`;
  }

  // Build payment integrations section
  let integrationsHtml = '';
  const hasPayPal = window.storeData.paypalMeLink;
  const hasMercadoPago = window.storeData.mercadoPagoLink;
  const hasWhatsApp = window.storeData.phone;

  if (hasPayPal || hasMercadoPago || hasWhatsApp) {
    integrationsHtml = '<div class="store-integrations">';
    integrationsHtml += `<p class="integrations-title"><i class="fas fa-credit-card"></i> ${escapeHtml(storeRenderText('paymentMethodsAvailable'))}</p>`;
    integrationsHtml += '<div class="integration-badges">';

    if (hasWhatsApp) {
      integrationsHtml += `
        <div class="integration-badge integration-whatsapp" title="${escapeHtml(storeRenderText('whatsappOrder'))}">
          <i class="fab fa-whatsapp"></i>
          <span>WhatsApp</span>
        </div>`;
    }

    if (hasPayPal) {
      integrationsHtml += `
        <div class="integration-badge integration-paypal" title="${escapeHtml(storeRenderText('acceptsPaypal'))}">
          <i class="fab fa-paypal"></i>
          <span>PayPal</span>
        </div>`;
    }

    if (hasMercadoPago) {
      integrationsHtml += `
        <div class="integration-badge integration-mercadopago" title="${escapeHtml(storeRenderText('acceptsMercado'))}">
          <i class="fas fa-handshake"></i>
          <span>Mercado Pago</span>
        </div>`;
    }

    // Always show cash option if WhatsApp is available
    if (hasWhatsApp) {
      integrationsHtml += `
        <div class="integration-badge integration-cash" title="${escapeHtml(storeRenderText('cashPayment'))}">
          <i class="fas fa-money-bill-wave"></i>
          <span>${escapeHtml(storeRenderText('cash'))}</span>
        </div>`;
    }

    integrationsHtml += '</div></div>';
  }

  // Replacing the preview must also remove details the merchant has cleared.
  document.querySelector('.store-info .business-details')?.remove();
  document.querySelector('.store-info .store-integrations')?.remove();

  if (businessInfo || integrationsHtml) {
    const storeInfo = document.querySelector('.store-info');
    if (storeInfo) {
      if (businessInfo) {
        const businessInfoContainer = document.createElement('div');
        businessInfoContainer.className = 'business-details';
        // These are local templates: every data value is escaped above and
        // social URLs are normalized. A missing remote sanitizer must not turn
        // our own markup into customer-visible HTML source.
        businessInfoContainer.innerHTML = businessInfo;
        storeInfo.appendChild(businessInfoContainer);
      }

      if (integrationsHtml) {
        const integrationsContainer = document.createElement('div');
        integrationsContainer.innerHTML = integrationsHtml;
        const integrationsElement = integrationsContainer.firstElementChild;
        if (integrationsElement) storeInfo.appendChild(integrationsElement);
      }
    }
  }

  // Update WhatsApp link - make it more prominent
  if (window.storeData.phone) {
    // A bare 10-digit number opens Brazil (+55) on wa.me — qualify it with
    // the store's market through the shared normalizer before linking
    // (misrouted WhatsApp = lost orders, 2026-11 audit).
    const waPhone = window.MiniTiendAIStoreCapabilities?.normalizeWhatsAppPhone?.(
      window.storeData.phone,
      window.storeData.defaultLocale || window.StoreLocale?.getLocale?.()
    ) || window.storeData.phone.replace(/\D/g, '');
    const whatsappUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(storeRenderText('whatsappInterest'))}`;
    whatsappLink.href = whatsappUrl;
    whatsappLink.style.display = 'flex';
    // Make WhatsApp button more noticeable
    whatsappLink.classList.add('whatsapp-prominent');
  } else {
    whatsappLink.style.display = 'none';
  }

  // Add email contact if available (don't duplicate)
  const existingEmailLink = document.querySelector('.store-contact .contact-link-email');
  if (existingEmailLink) existingEmailLink.remove();

  if (window.storeData.email) {
    const emailLink = document.createElement('a');
    emailLink.href = `mailto:${window.storeData.email}?subject=${encodeURIComponent(storeRenderText('productList'))}`;
    emailLink.className = 'contact-link contact-link-email';
    emailLink.innerHTML = `
      <i class="fas fa-envelope"></i>
      <span>Email</span>
    `;

    const contactContainer = document.querySelector('.store-contact');
    if (contactContainer) {
      contactContainer.appendChild(emailLink);
    }
  }

  // Render categories navigation
  renderCategoriesNav();

  // Render products
  renderProducts();

  // Setup event delegation AFTER rendering products
  setupProductEventDelegation();

  // Ensure order tracking link is present in footer
  ensureOrderTrackingLink();
  window.applyStoreSectionLayout?.(window.storeData.designSettings || {});
  if (window.StoreLocale) window.StoreLocale.applyUi();
}

function renderCategoriesNav() {
  // Clear existing categories
  categoriesNav.innerHTML = '';
  // Server HTML uses ordinary jump links; filtering adds tab semantics only
  // once the interactive controls and their product panel are available.
  categoriesNav.setAttribute('role', 'tablist');
  if (productsGrid) {
    productsGrid.setAttribute('role', 'tabpanel');
    productsGrid.removeAttribute('aria-label');
    productsGrid.setAttribute('aria-labelledby', 'tab-all');
  }
  const activeCategory = String(window.currentCategory || 'all');

  // Add "All" button first
  const allButton = document.createElement('button');
  allButton.className = `category-btn${activeCategory === 'all' ? ' active' : ''}`;
  allButton.setAttribute('data-category', 'all');
  allButton.setAttribute('role', 'tab');
  allButton.setAttribute('aria-selected', activeCategory === 'all' ? 'true' : 'false');
  allButton.setAttribute('aria-controls', 'products-grid');
  allButton.tabIndex = activeCategory === 'all' ? 0 : -1;
  allButton.id = 'tab-all';
  allButton.type = 'button';
  allButton.innerHTML = `
    <i class="fas fa-th"></i>
    <span>${escapeHtml(window.StoreLocale?.t('all') || 'Todos')}</span>
  `;

  categoriesNav.appendChild(allButton);

  // Add category buttons
  categories.forEach((category, index) => {
    const categoryBtn = document.createElement('button');
    const categoryId = String(category.id);
    categoryBtn.className = `category-btn${activeCategory === categoryId ? ' active' : ''}`;
    categoryBtn.setAttribute('data-category', categoryId);
    categoryBtn.setAttribute('role', 'tab');
    categoryBtn.setAttribute('aria-selected', activeCategory === categoryId ? 'true' : 'false');
    categoryBtn.setAttribute('aria-controls', 'products-grid');
    categoryBtn.tabIndex = activeCategory === categoryId ? 0 : -1;
    categoryBtn.id = `tab-category-${index}`;
    categoryBtn.type = 'button';
    categoryBtn.innerHTML = `
      <i class="fas fa-tag"></i>
      <span>${escapeHtml(category.name)}</span>
    `;

    categoriesNav.appendChild(categoryBtn);
  });

  // Setup event delegation for category buttons
  const selectedTab = categoriesNav.querySelector('[aria-selected="true"]');
  if (productsGrid && selectedTab) productsGrid.setAttribute('aria-labelledby', selectedTab.id);
  setupCategoryEventDelegation();
}

function setupCategoryEventDelegation() {
  if (categoriesNav.dataset.categoryDelegationReady === 'true') return;
  categoriesNav.dataset.categoryDelegationReady = 'true';

  categoriesNav.addEventListener('click', (e) => {
    const button = e.target.closest('.category-btn');
    if (!button) return;

    const categoryId = button.dataset.category;
    if (categoryId) {
      filterByCategory(categoryId);
    }
  });

  categoriesNav.addEventListener('keydown', (event) => {
    const current = event.target.closest('.category-btn');
    if (!current) return;
    const tabs = [...categoriesNav.querySelectorAll('.category-btn')];
    const currentIndex = tabs.indexOf(current);
    let nextIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    const next = tabs[nextIndex];
    next?.focus();
    if (next?.dataset.category) filterByCategory(next.dataset.category);
  });
}

function renderProducts(filteredProducts = null) {
  const productsToShow = filteredProducts || products;

  // Hide skeleton loading
  const loadingStateEl = document.getElementById('loading-state');
  if (loadingStateEl) {
    loadingStateEl.style.display = 'none';
  }

  if (productsToShow.length === 0) {
    productsGrid.innerHTML = '';
    emptyState.classList.remove('hidden');
    const hasCatalogProducts = (products || []).length > 0;
    const title = emptyState.querySelector('h2');
    const copy = emptyState.querySelector('p');
    const reset = document.getElementById('empty-state-reset');
    if (title) title.textContent = storeRenderText(hasCatalogProducts ? 'noMatchingProducts' : 'noProducts');
    if (copy) copy.textContent = storeRenderText(hasCatalogProducts ? 'noProductsFiltered' : 'noProductsStore');
    reset?.classList.toggle('hidden', !hasCatalogProducts);
    if (window.updateProductsCount) window.updateProductsCount(0);
    return;
  }

  emptyState.classList.add('hidden');
  document.getElementById('empty-state-reset')?.classList.add('hidden');
  productsGrid.innerHTML = '';

  productsToShow.forEach((product, index) => {
    const productCard = createProductCard(product, index);
    productsGrid.appendChild(productCard);
  });

  // Apply view mode if available
  if (window.applyViewMode) {
    window.applyViewMode();
  }

  // Update products count
  if (window.updateProductsCount) {
    window.updateProductsCount(productsToShow.length);
  }

  // Render featured products on first load
  if (!filteredProducts && window.renderFeaturedProducts) {
    window.renderFeaturedProducts();
  }

  // Dispatch event for premium features
  window.dispatchEvent(new CustomEvent('products-loaded', {
    detail: { count: productsToShow.length }
  }));

  // Product cards use local CSS transitions; no external scroll animation
  // runtime is required for visible storefront content.
}

function createProductCard(product, index = 0) {
  const card = document.createElement('article');
  card.className = 'product-card';
  const productId = String(product.id ?? '');
  const titleId = `product-title-${index}`;
  card.setAttribute('aria-labelledby', titleId);
  card.style.setProperty('--product-card-index', String(index % 6));
  card.style.animationDelay = `${(index % 6) * 0.1}s`;

  const category = categories.find(c => c.id === product.categoryId);
  const categoryName = category ? category.name : storeRenderText('uncategorized');

  // Build badges HTML - only sale and stock badges (not nuevo/popular which block mobile images)
  let badgesHtml = '<div class="product-badges">';

  // Sale badge if has original price
  if (product.originalPrice && product.originalPrice > product.price) {
    const discount = Math.round((1 - product.price / product.originalPrice) * 100);
    badgesHtml += `<span class="product-badge badge-discount">-${discount}%</span>`;
  }

  // Stock badges
  const soldOutLabel = window.StoreLocale?.t('soldOut') || 'Agotado';
  const detailsLabel = window.StoreLocale?.t('details') || 'Detalles';
  const addLabel = window.StoreLocale?.t('add') || 'Agregar';
  const buyNowLabel = window.StoreLocale?.t('buyNow') || 'Comprar ahora';
  if (product.stock !== undefined && product.stock <= 5 && product.stock > 0) {
    badgesHtml += `<span class="product-badge badge-low-stock">${escapeHtml(storeRenderText('lastUnits'))}</span>`;
  } else if (product.stock === 0) {
    badgesHtml += `<span class="product-badge badge-sold-out">${escapeHtml(soldOutLabel)}</span>`;
  }

  badgesHtml += '</div>';

  // Price display with potential discount. A price the merchant has not set
  // (AI-suggested package preview) renders as "price pending" and cannot be
  // added to the cart — it must never display as a free item.
  const pricePendingLabel = window.StoreLocale?.t('pricePending') || 'Precio por confirmar';
  const isPriceUnconfirmed = product.price == null || product.priceStatus === 'unconfirmed'
    || !(Number.isFinite(Number(product.price)) && Number(product.price) >= 0);
  let priceHtml;
  if (isPriceUnconfirmed) {
    priceHtml = `<div class="product-price product-price-pending"><i class="fas fa-hourglass-half" aria-hidden="true"></i> ${escapeHtml(pricePendingLabel)}</div>`;
  } else if (product.originalPrice && product.originalPrice > product.price) {
    priceHtml = `
      <div class="price-container">
        <span class="product-price has-discount">${escapeHtml(formatStoreMoney(product.price, product))}</span>
        <span class="original-price">${escapeHtml(formatStoreMoney(product.originalPrice, product))}</span>
      </div>
    `;
  } else {
    priceHtml = `<div class="product-price">${escapeHtml(formatStoreMoney(product.price, product))}</div>`;
  }

  // Determine if product is out of stock (stock field is a number and equals 0)
  const isOutOfStock = (typeof product.stock === 'number' && product.stock === 0) || isPriceUnconfirmed;
  const blocksPurchase = isOutOfStock || isPriceUnconfirmed;

  // Stock info line for the card
  let stockHtml = '';
  if (typeof product.stock === 'number') {
    if (product.stock === 0) {
      stockHtml = `<div class="product-stock-label stock-out"><i class="fas fa-times-circle"></i> ${escapeHtml(soldOutLabel)}</div>`;
    } else if (product.stock <= 5) {
      stockHtml = `<div class="product-stock-label stock-low"><i class="fas fa-exclamation-triangle"></i> ${escapeHtml(storeRenderText('lowStock', { count: product.stock }))}</div>`;
    }
  }

  const mediaSizes = document.body.classList.contains('layout-menu')
    ? '(max-width: 640px) 116px, (max-width: 900px) 34vw, 220px'
    : '(max-width: 640px) calc(100vw - 32px), (max-width: 1200px) 44vw, 600px';

  card.innerHTML = `
    <div class="product-image">
      ${window.StoreMedia.render(product, { sizes: mediaSizes })}
      ${badgesHtml}
    </div>
    <div class="product-info">
      <div class="product-category">${escapeHtml(categoryName)}</div>
      <h3 class="product-name" id="${titleId}">${highlightSearchMatches(product.name)}</h3>
      ${(product.shortDescription || product.description) ? `<p class="product-description">${escapeHtml(product.shortDescription || product.description)}</p>` : ''}
      ${priceHtml}
      ${stockHtml}
      ${Array.isArray(product.variants) && product.variants.length > 0 ? `<div style="font-size:0.78em;margin-bottom:6px;"><span style="display:inline-block;padding:2px 8px;border-radius:10px;background:var(--badge-strong-bg,#1e293b);color:var(--badge-strong-text,#fff);font-weight:600;"><i class="fas fa-layer-group"></i> ${escapeHtml(storeRenderText(product.variants.length === 1 ? 'variantsCountOne' : 'variantsCountMany', { count: product.variants.length }))}</span></div>` : ''}
      <div class="product-actions">
        <button type="button" class="btn btn-outline view-product-btn" data-product-id="" aria-label="${escapeHtml(`${detailsLabel}: ${product.name || ''}`)}">
          <i class="fas fa-eye" aria-hidden="true"></i><span>${escapeHtml(detailsLabel)}</span>
        </button>
        <button type="button" class="btn btn-primary add-to-cart-btn${blocksPurchase ? ' btn-disabled' : ''}" data-product-id=""${blocksPurchase ? ` disabled title="${escapeHtml(isPriceUnconfirmed ? pricePendingLabel : soldOutLabel)}"` : ''}>
          <i class="fas fa-${blocksPurchase ? 'ban' : 'shopping-cart'}" aria-hidden="true"></i>
          <span>${escapeHtml(isOutOfStock && !isPriceUnconfirmed ? soldOutLabel : addLabel)}</span>
        </button>
        <button type="button" class="btn btn-accent buy-now-btn${blocksPurchase ? ' btn-disabled' : ''}" data-product-id=""${blocksPurchase ? ` disabled title="${escapeHtml(isPriceUnconfirmed ? pricePendingLabel : soldOutLabel)}"` : ''}>
          <i class="fas fa-bolt" aria-hidden="true"></i>
          <span>${escapeHtml(buyNowLabel)}</span>
        </button>
        ${(window.storeData?.phone) ? `<button type="button" class="btn btn-accent whatsapp-order-btn" data-product-id="" title="${escapeHtml(storeRenderText('whatsappOrder'))}" aria-label="${escapeHtml(storeRenderText('whatsappOrder'))}">
          <i class="fab fa-whatsapp" aria-hidden="true"></i>
        </button>` : ''}
      </div>
    </div>
  `;

  // Assign document IDs through the DOM API so legacy IDs containing HTML
  // metacharacters remain exact data values instead of becoming markup.
  card.querySelectorAll('[data-product-id]').forEach((control) => {
    control.dataset.productId = productId;
  });
  card.dataset.productId = productId;
  card.dataset.productData = JSON.stringify(product);

  return card;
}

// Store handler function reference to properly remove listeners
let productActionsHandler = null;

function setupProductEventDelegation() {
  // Remove existing event listener if it exists
  if (productActionsHandler && productsGrid) {
    productsGrid.removeEventListener('click', productActionsHandler);
  }

  // Event delegation for product actions
  productActionsHandler = async function (e) {
    const button = e.target.closest('.btn');
    if (!button) return;

    const productCard = button.closest('.product-card');
    if (!productCard) return;

    const productId = productCard.dataset.productId;
    const productData = JSON.parse(productCard.dataset.productData);
    // Handle different button actions
    if (button.classList.contains('view-product-btn')) {
      e.preventDefault();
      e.stopPropagation();
      try {
        await window.ensureStoreProductSheet?.();
      } catch (error) {
        showNotification(error.message, 'error');
        return;
      }
      if (typeof window.openProductSheet === 'function') window.openProductSheet(productData);
    } else if (button.classList.contains('add-to-cart-btn')) {
      e.preventDefault();
      e.stopPropagation(); // Prevent event bubbling
      if (Array.isArray(productData.variants) && productData.variants.length > 0) {
        try {
          await window.ensureStoreProductSheet?.();
        } catch (error) {
          showNotification(error.message, 'error');
          return;
        }
        if (typeof window.openProductSheet === 'function') window.openProductSheet(productData);
        return;
      }
      try {
        await window.ensureStoreCart?.();
      } catch (error) {
        showNotification(error.message, 'error');
        return;
      }
      if (window.addToCart) {
        window.addToCart(productData);
      } else {
        console.error('addToCart function not available');
        showNotification(storeRenderText('cartUnavailable'), 'error');
      }
    } else if (button.classList.contains('buy-now-btn')) {
      e.preventDefault();
      e.stopPropagation();
      // Express purchase: add to the cart and open the checkout in one action.
      // Products with variants still need the sheet so the buyer picks options
      // first — the sheet's own add-to-cart closes this gap.
      if (Array.isArray(productData.variants) && productData.variants.length > 0) {
        try {
          await window.ensureStoreProductSheet?.();
        } catch (error) {
          showNotification(error.message, 'error');
          return;
        }
        if (typeof window.openProductSheet === 'function') window.openProductSheet(productData);
        return;
      }
      try {
        await window.ensureStoreCart?.();
      } catch (error) {
        showNotification(error.message, 'error');
        return;
      }
      const added = window.addToCart ? window.addToCart(productData) : null;
      if (added?.ok && typeof runCheckoutAction === 'function') {
        void runCheckoutAction('openCustomerInfoModal');
      } else if (added && added.ok === false) {
        // Stock race / cart limit: the express click must never fail silently.
        showNotification(added.message || storeRenderText('cartUnavailable'), 'error');
      }
    } else if (button.classList.contains('whatsapp-order-btn')) {
      e.preventDefault();
      e.stopPropagation();
      orderViaWhatsApp(productData);
    } else if (button.classList.contains('share-btn')) {
      e.preventDefault();
      e.stopPropagation();
      shareProduct(productData);
    }
  };

  // Add event listener with the stored handler reference
  if (productsGrid) {
    productsGrid.addEventListener('click', productActionsHandler);
  }
}

function filterByCategory(categoryId) {
  currentCategory = categoryId;

  // Update active category button
  document.querySelectorAll('.category-btn').forEach(btn => {
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
    btn.tabIndex = -1;
  });

  const activeBtn = [...document.querySelectorAll('.category-btn')]
    .find(button => button.dataset.category === String(categoryId));
  if (activeBtn) {
    activeBtn.classList.add('active');
    activeBtn.setAttribute('aria-selected', 'true');
    activeBtn.tabIndex = 0;
    if (productsGrid && activeBtn.id) {
      productsGrid.setAttribute('aria-labelledby', activeBtn.id);
    }
  }

  // Filter products
  if (typeof window.filterProducts === 'function') {
    window.filterProducts();
  } else {
    let filteredProducts;
    if (categoryId === 'all') {
      filteredProducts = products;
    } else {
      filteredProducts = products.filter(product => product.categoryId === categoryId);
    }

    renderProducts(filteredProducts);
  }

  // Re-setup event delegation after re-rendering products (only if not already set up)
  // The handler is already attached, but we ensure it's still working
  if (!productActionsHandler) {
    setupProductEventDelegation();
  }
}

// ─── Order Tracking Footer Link ─────────────────────────────────────────────
// Ensures the "Rastrear mi pedido" link is present in the store footer after
// the store finishes rendering. The link is already in the static HTML, but this
// guarantees it exists even if the footer markup changes in the future.

function ensureOrderTrackingLink() {
  const footer = document.querySelector('.store-footer');
  if (!footer) return;
  if (footer.querySelector('#track-order-footer-link')) return; // already present

  const link = document.createElement('a');
  link.href = '#';
  link.id = 'track-order-footer-link';
  link.className = 'track-order-footer-link';
  link.style.cssText = 'display:inline-block;margin-top:8px;font-size:0.85rem;color:var(--text-secondary,#888);text-decoration:underline;cursor:pointer;';
  link.innerHTML = `<i class="fas fa-truck"></i> ${escapeHtml(storeRenderText('trackMyOrder'))}`;
  link.addEventListener('click', function (e) {
    e.preventDefault();
    if (typeof window.toggleOrderTracking === 'function') {
      window.toggleOrderTracking();
    }
  });
  footer.appendChild(link);
}

// Window global exports for functions called from other files or HTML onclick
window.renderStore = renderStore;
window.renderCategoriesNav = renderCategoriesNav;
window.setupCategoryEventDelegation = setupCategoryEventDelegation;
window.renderProducts = renderProducts;
window.createProductCard = createProductCard;
window.setupProductEventDelegation = setupProductEventDelegation;
window.filterByCategory = filterByCategory;
window.ensureOrderTrackingLink = ensureOrderTrackingLink;
