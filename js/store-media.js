// Shared storefront product-media renderer. Keeps cards, featured products,
// hero merchandising, and the product sheet consistent when a URL is missing
// or stops loading, while preserving image attribution.
(function initStoreMedia() {
  const RESPONSIVE_WIDTHS = Object.freeze([320, 480, 640, 800, 1200, 1600, 2000]);

  function escape(value) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(String(value || ''));
    const node = document.createElement('div');
    node.textContent = String(value || '');
    return node.innerHTML;
  }

  function normalizeUrl(value) {
    if (typeof value !== 'string') return '';
    try {
      const parsed = new URL(value.trim(), window.location.href);
      return parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function getUrl(product) {
    return normalizeUrl(product?.imageUrl || product?.image || '');
  }

  function getInitials(product) {
    const parts = String(product?.name || 'Producto').trim().split(/\s+/).filter(Boolean);
    return (parts.slice(0, 2).map((part) => part.charAt(0)).join('') || 'P').toUpperCase();
  }

  function getResponsiveVariant(url, width) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname !== 'images.unsplash.com') return '';

      const sourceWidth = Number(parsed.searchParams.get('w'));
      const sourceHeight = Number(parsed.searchParams.get('h'));
      parsed.searchParams.set('w', String(width));
      if (Number.isFinite(sourceWidth) && sourceWidth > 0 && Number.isFinite(sourceHeight) && sourceHeight > 0) {
        parsed.searchParams.set('h', String(Math.max(1, Math.round(width * sourceHeight / sourceWidth))));
      }
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function getSrcSet(value, options = {}) {
    const url = normalizeUrl(value);
    if (!url) return '';
    const requestedWidth = Number.isInteger(options.width) && options.width > 0
      ? Math.min(options.width, 2400)
      : 800;
    const maximumWidth = Math.min(Math.max(requestedWidth * 2, 640), 2000);
    const widths = [...new Set([...RESPONSIVE_WIDTHS, requestedWidth, maximumWidth])]
      .filter(width => width <= maximumWidth)
      .sort((first, second) => first - second);
    const candidates = widths
      .map(width => ({ width, url: getResponsiveVariant(url, width) }))
      .filter(candidate => candidate.url);
    return candidates.map(candidate => `${candidate.url} ${candidate.width}w`).join(', ');
  }

  function creditMarkup(product) {
    const credit = product?.imageCredit;
    if (!credit || typeof credit !== 'object') return '';
    const href = normalizeUrl(credit.sourceUrl || credit.creatorUrl || credit.licenseUrl || '');
    if (!href) return '';
    const label = String(credit.attribution || [credit.creator, credit.license].filter(Boolean).join(' · ') || 'Crédito de la foto').trim();
    return `<a class="product-photo-credit" href="${escape(href)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="${escape(label)}" title="${escape(label)}" hidden><i class="fas fa-camera" aria-hidden="true"></i><span>${escape(label)}</span></a>`;
  }

  function render(product, options = {}) {
    const url = getUrl(product);
    const imageClass = options.imageClass ? ` class="${escape(options.imageClass)}"` : '';
    const loading = options.loading === 'eager' ? 'eager' : 'lazy';
    const fetchPriority = loading === 'eager' ? ' fetchpriority="high"' : '';
    const width = Number.isInteger(options.width) && options.width > 0 ? Math.min(options.width, 2400) : 800;
    const height = Number.isInteger(options.height) && options.height > 0 ? Math.min(options.height, 2400) : 800;
    const sizes = String(options.sizes || '(max-width: 768px) 130px, (max-width: 1200px) 40vw, 360px').slice(0, 300);
    const srcset = getSrcSet(url, { width, height });
    const srcsetAttribute = srcset ? ` srcset="${escape(srcset)}"` : '';
    const fallbackLabel = options.fallbackLabel || 'Imagen de producto';
    const photo = url
      ? `<img${imageClass} src="${escape(url)}"${srcsetAttribute} alt="${escape(product?.name || 'Producto')}" width="${width}" height="${height}" sizes="${escape(sizes)}" loading="${loading}" decoding="async"${fetchPriority} data-store-product-photo aria-hidden="true">`
      : '';
    // Products may ship a decorative emoji (template previews without
    // photography): it replaces the initials inside the branded tile and the
    // name caption stays for context.
    const emoji = typeof product?.emoji === 'string' && product.emoji.trim() ? product.emoji.trim().slice(0, 16) : '';
    const badge = emoji
      ? `<span class="product-media-emoji">${escape(emoji)}</span>`
      : `<span>${escape(getInitials(product))}</span>`;
    // Keep the branded fallback visible until the browser confirms that the
    // remote image decoded. A URL can remain pending for a long time without
    // firing `error`; hiding the fallback eagerly leaves an empty media frame.
    const fallback = `<div class="product-media-fallback" data-product-media-fallback role="img" aria-label="${escape(fallbackLabel)}">${badge}<small>${escape(product?.name || 'Producto')}</small></div>`;
    return `${photo}${fallback}${options.showCredit === false ? '' : creditMarkup(product)}`;
  }

  function handleLoad(image) {
    image.hidden = false;
    image.removeAttribute('aria-hidden');
    const container = image.parentElement;
    container?.querySelector('[data-product-media-fallback]')?.classList.add('is-hidden');
    const credit = container?.querySelector('.product-photo-credit');
    if (credit) credit.hidden = false;
  }

  function handleError(image) {
    image.hidden = true;
    image.setAttribute('aria-hidden', 'true');
    const container = image.parentElement;
    container?.querySelector('[data-product-media-fallback]')?.classList.remove('is-hidden');
    const credit = container?.querySelector('.product-photo-credit');
    if (credit) credit.hidden = true;
  }

  document.addEventListener('load', function onProductImageLoad(event) {
    const image = event.target;
    if (image?.tagName === 'IMG' && image.hasAttribute('data-store-product-photo')) {
      handleLoad(image);
    }
  }, true);

  document.addEventListener('error', function onProductImageError(event) {
    const image = event.target;
    if (image?.tagName === 'IMG' && image.hasAttribute('data-store-product-photo')) {
      handleError(image);
    }
  }, true);

  window.StoreMedia = { creditMarkup, getSrcSet, getUrl, handleError, handleLoad, normalizeUrl, render };
})();
