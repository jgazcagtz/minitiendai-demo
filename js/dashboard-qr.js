// MiniTiendAI — Dashboard QR/Deploy Module
// Depends on globals: currentStore
// Depends on functions: showNotification

function showQRCodeModal() {
  if (!currentStore) {
    showNotification('Primero configura tu tienda.', 'error');
    return;
  }

  const modal = document.getElementById('qr-code-modal');
  if (!modal) {
    console.error('QR Code modal not found');
    return;
  }

  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(currentStore)
    || `${window.location.origin}/store.html?id=${currentStore.id}`;
  const storeName = currentStore.name || 'Mi Tienda';

  const storeNameEl = document.getElementById('qr-store-name');
  const storeUrlEl = document.getElementById('qr-store-url');
  if (storeNameEl) storeNameEl.textContent = storeName;
  if (storeUrlEl) storeUrlEl.textContent = storeUrl;

  const qrContainer = document.getElementById('qr-code-display');
  if (qrContainer) {
    qrContainer.innerHTML = '';

    if (typeof QRCode !== 'undefined') {
      QRCode.toCanvas(storeUrl, {
        width: 280,
        height: 280,
        margin: 2,
        color: {
          dark: '#1e293b',
          light: '#ffffff'
        },
        errorCorrectionLevel: 'H'
      }, (error, canvas) => {
        if (error) {
          console.error('Error generating QR code:', error);
          qrContainer.innerHTML = '<p style="color: var(--error-color);">Error generando QR</p>';
          return;
        }
        canvas.id = 'qr-canvas';
        canvas.style.borderRadius = '12px';
        canvas.style.boxShadow = '0 4px 20px rgba(0, 0, 0, 0.1)';
        qrContainer.appendChild(canvas);
      });
    } else {
      console.error('QRCode library not loaded');
      qrContainer.innerHTML = '<p style="color: var(--error-color);">Biblioteca QR no disponible</p>';
    }
  }

  if (typeof window.openModal === 'function') {
    window.openModal(modal, {
      initialFocus: '.close-modal',
      restoreFocus: document.activeElement
    });
  } else {
    modal.removeAttribute('hidden');
    modal.removeAttribute('inert');
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
  }
}

function downloadQRCode() {
  const canvas = document.getElementById('qr-canvas');
  if (!canvas) {
    showNotification('Primero genera el código QR.', 'error');
    return;
  }

  const storeName = currentStore?.name || 'mi-tienda';
  const sanitizedName = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const link = document.createElement('a');
  link.download = `qr-${sanitizedName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();

  // The QR exists to be shared (print/WhatsApp): count it and complete the
  // share step of "Primeros pasos" — previously this path fired nothing
  // (2026-11 audit).
  window.MiniTiendGrowth?.record('store_shared', { method: 'qr_download' });
  window.markOnboardingStep?.('share_whatsapp');
  showNotification('¡Código QR descargado!', 'success');
}

// Shared completion hook for every QR/native share success path.
function recordQrShare(method) {
  window.MiniTiendGrowth?.record('store_shared', { method });
  window.markOnboardingStep?.('share_whatsapp');
}

async function shareQRCode() {
  if (!currentStore) {
    showNotification('No hay tienda disponible.', 'error');
    return;
  }

  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(currentStore)
    || `${window.location.origin}/store.html?id=${currentStore.id}`;
  const storeName = currentStore.name || 'Mi Tienda';
  const canvas = document.getElementById('qr-canvas');

  if (navigator.share) {
    try {
      if (canvas && navigator.canShare) {
        canvas.toBlob(async (blob) => {
          const file = new File([blob], `qr-${storeName}.png`, { type: 'image/png' });
          const shareData = {
            title: `${storeName} - Código QR`,
            text: `¡Escanea el código QR para visitar ${storeName}!`,
            url: storeUrl,
            files: [file]
          };

          if (navigator.canShare(shareData)) {
            await navigator.share(shareData);
            recordQrShare('qr_native');
            showNotification('¡Código QR compartido!', 'success');
          } else {
            await navigator.share({
              title: storeName,
              text: `¡Visita mi tienda ${storeName}!`,
              url: storeUrl
            });
            recordQrShare('qr_native');
            showNotification('¡Enlace compartido!', 'success');
          }
        }, 'image/png');
      } else {
        await navigator.share({
          title: storeName,
          text: `¡Visita mi tienda ${storeName}!`,
          url: storeUrl
        });
        recordQrShare('qr_native');
        showNotification('¡Enlace compartido!', 'success');
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error('Error sharing:', error);
        downloadQRCode();
      }
    }
  } else {
    downloadQRCode();
  }
}

function copyStoreUrl() {
  if (!currentStore) {
    showNotification('No hay tienda disponible.', 'error');
    return;
  }

  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(currentStore)
    || `${window.location.origin}/store.html?id=${currentStore.id}`;

  navigator.clipboard.writeText(storeUrl).then(() => {
    window.markOnboardingStep?.('copy_link');
    showNotification('¡URL copiada al portapapeles!', 'success');
  }).catch(() => {
    const input = document.createElement('input');
    input.value = storeUrl;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    document.body.removeChild(input);
    showNotification('¡URL copiada!', 'success');
  });
}

window.showQRCodeModal = showQRCodeModal;
window.downloadQRCode = downloadQRCode;
window.shareQRCode = shareQRCode;
window.copyStoreUrl = copyStoreUrl;
