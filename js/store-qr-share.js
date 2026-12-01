// Store QR & Share Module — extracted from store.js
// Handles QR code generation, store link sharing, and clipboard operations.
// Depends on globals: window.storeData (from store.js)
// Depends on functions: showNotification (toast.js), copyToClipboard (utils.js)

// Growth attribution: printed QRs and shared links carry UTM parameters so
// they stop landing in GA4 as "direct". The QR on a print surfaces as
// utm_source=qr&utm_medium=print; the Web Share dialog as
// utm_source=store_share&utm_medium=social. Prefer the shared canonical URL
// resolver (js/store-public-url.js, custom-domain aware); without it fall
// back to the current location stripped to origin+path+lang.
function storeGrowthUrl(utm) {
  const resolver = window.MiniTiendaStoreUrl;
  const store = window.storeData;
  if (store && typeof store.id === 'string' && store.id && typeof resolver?.publicStoreUrl === 'function') {
    return resolver.publicStoreUrl(store, { utm });
  }
  try {
    const current = new URL(window.location.href);
    const url = new URL(current.origin + current.pathname);
    const lang = current.searchParams.get('lang');
    if (lang && /^[a-zA-Z-]{2,10}$/.test(lang)) url.searchParams.set('lang', lang);
    for (const [key, value] of Object.entries(utm || {})) {
      if (!value) continue;
      url.searchParams.set(`utm_${key}`, String(value));
    }
    return url.toString();
  } catch (_) {
    return window.location.href;
  }
}

const QR_UTM = Object.freeze({ source: 'qr', medium: 'print' });
const SHARE_UTM = Object.freeze({ source: 'store_share', medium: 'social' });

// Show Store QR Modal
function showStoreQRModal() {
  const modal = document.getElementById('store-qr-modal');
  if (!modal) return;

  const storeUrl = storeGrowthUrl(QR_UTM);
  const storeName = window.storeData?.name || 'Tienda';

  // Update store name
  const nameEl = document.getElementById('store-qr-name');
  if (nameEl) nameEl.textContent = storeName;

  // Generate QR Code
  const qrContainer = document.getElementById('store-qr-display');
  if (qrContainer && typeof QRCode !== 'undefined') {
    qrContainer.innerHTML = '';

    QRCode.toCanvas(storeUrl, {
      width: 220,
      height: 220,
      margin: 2,
      color: {
        dark: '#1e293b',
        light: '#ffffff'
      },
      errorCorrectionLevel: 'H'
    }, (error, canvas) => {
      if (error) {
        console.error('Error generating QR code:', error);
        return;
      }
      canvas.id = 'store-qr-canvas';
      canvas.style.borderRadius = '12px';
      qrContainer.appendChild(canvas);
    });
  }

  // Show modal
  if (typeof window.openModal === 'function') {
    window.openModal(modal);
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    document.body.style.overflow = 'hidden';
  }
}

// Close Store QR Modal
function closeStoreQRModal() {
  const modal = document.getElementById('store-qr-modal');
  if (modal) {
    if (typeof window.closeModal === 'function') {
      window.closeModal(modal);
    } else {
      modal.classList.add('hidden');
      modal.classList.remove('show');
      modal.style.display = 'none';
      modal.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('modal-open');
      document.body.style.overflow = '';
    }
  }
}

// Download Store QR
function downloadStoreQR() {
  const canvas = document.getElementById('store-qr-canvas');
  if (!canvas) {
    showNotification('Error al obtener el código QR.', 'error');
    return;
  }

  const storeName = window.storeData?.name || 'tienda';
  const sanitizedName = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const link = document.createElement('a');
  link.download = `qr-${sanitizedName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();

  showNotification('¡Código QR descargado!', 'success');
}

// Share Store Link
async function shareStoreLink() {
  const storeUrl = storeGrowthUrl(SHARE_UTM);
  const storeName = window.storeData?.name || 'Tienda';

  if (navigator.share) {
    try {
      await navigator.share({
        title: storeName,
        text: `¡Visita ${storeName}!`,
        url: storeUrl
      });
      showNotification('¡Enlace compartido!', 'success');
    } catch (error) {
      if (error.name !== 'AbortError') {
        // Fallback to clipboard
        copyToClipboard(storeUrl);
      }
    }
  } else {
    copyToClipboard(storeUrl);
  }
}

// Make QR functions globally available
window.showStoreQRModal = showStoreQRModal;
window.closeStoreQRModal = closeStoreQRModal;
window.downloadStoreQR = downloadStoreQR;
window.shareStoreLink = shareStoreLink;
