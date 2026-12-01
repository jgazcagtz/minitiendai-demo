/* global StoreCraftAI, ImportFeature, showSection, currentStore, products, currentUser */
// dashboard.html — externalized initialization logic

function openAIAssistant(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }

  if (typeof StoreCraftAI !== 'undefined' && typeof StoreCraftAI.open === 'function') {
    void StoreCraftAI.open();
    return false;
  }

  if (typeof showSection === 'function') {
    showSection('ai-assistant');
  }

  return false;
}

window.openAIAssistant = openAIAssistant;

// ── "Primeros pasos": first-run onboarding checklist (2026-11 growth fixes) ──
// GA4 30-day funnel: 19 stores created → 10 published, and dashboard.html is
// the stickiest page with no guided path. This widget keeps a visible 4-step
// route until the merchant completes it. Steps 1–2 derive from live data
// (catalog + publication registry); steps 3–4 are interaction flags persisted
// in localStorage per uid, scoped per store.
(function initializeOnboardingChecklist(root) {
  'use strict';

  const STORAGE_PREFIX = 'minitiendai:onboarding:';
  const STEP_IDS = Object.freeze(['add_product', 'publish_store', 'copy_link', 'share_whatsapp']);

  const COPY = Object.freeze({
    es: Object.freeze({
      title: 'Primeros pasos',
      subtitle: 'Completa estos 4 pasos para empezar a recibir clientes.',
      progress: '{done} de {total}',
      progressAria: 'Progreso de primeros pasos',
      steps: Object.freeze({
        add_product: ['Agrega tu primer producto (con foto)', 'Agregar producto'],
        publish_store: ['Publica tu tienda', 'Publicar'],
        copy_link: ['Copia tu enlace público', 'Copiar enlace'],
        share_whatsapp: ['Compártela por WhatsApp', 'Compartir']
      })
    }),
    en: Object.freeze({
      title: 'First steps',
      subtitle: 'Complete these 4 steps to start receiving customers.',
      progress: '{done} of {total}',
      progressAria: 'First steps progress',
      steps: Object.freeze({
        add_product: ['Add your first product (with a photo)', 'Add product'],
        publish_store: ['Publish your store', 'Publish'],
        copy_link: ['Copy your public link', 'Copy link'],
        share_whatsapp: ['Share it on WhatsApp', 'Share']
      })
    }),
    pt: Object.freeze({
      title: 'Primeiros passos',
      subtitle: 'Conclua estas 4 etapas para começar a receber clientes.',
      progress: '{done} de {total}',
      progressAria: 'Progresso dos primeiros passos',
      steps: Object.freeze({
        add_product: ['Adicione seu primeiro produto (com foto)', 'Adicionar produto'],
        publish_store: ['Publique sua loja', 'Publicar'],
        copy_link: ['Copie seu link público', 'Copiar link'],
        share_whatsapp: ['Compartilhe no WhatsApp', 'Compartilhar']
      })
    })
  });

  const CELEBRATION_COPY = Object.freeze({
    es: Object.freeze({
      title: '¡Tu tienda está publicada!',
      copyNote: 'El enlace público se copió a tu portapapeles.',
      copyFailed: 'Copia tu enlace público:',
      viewStore: 'Ver tienda',
      downloadQr: 'Descargar QR',
      downloadShareImage: 'Descargar imagen para compartir',
      shareWhatsapp: 'Compartir por WhatsApp',
      whatsappText: '¡{name} ya está en línea! Haz tu pedido aquí: {url}',
      shareImageWhatsAppCta: 'Pide por WhatsApp',
      shareImageOnlineCta: 'Haz tu pedido en línea',
      shareImageFooter: 'Creado con MiniTiendAI',
      copiedToast: 'Enlace copiado al portapapeles.',
      qrCaption: 'Escanea el código para abrir tu tienda'
    }),
    en: Object.freeze({
      title: 'Your store is published!',
      copyNote: 'The public link was copied to your clipboard.',
      copyFailed: 'Copy your public link:',
      viewStore: 'View store',
      downloadQr: 'Download QR',
      downloadShareImage: 'Download share image',
      shareWhatsapp: 'Share on WhatsApp',
      whatsappText: '{name} is live! Order here: {url}',
      shareImageWhatsAppCta: 'Order on WhatsApp',
      shareImageOnlineCta: 'Order online',
      shareImageFooter: 'Created with MiniTiendAI',
      copiedToast: 'Link copied to your clipboard.',
      qrCaption: 'Scan the code to open your store'
    }),
    pt: Object.freeze({
      title: 'Sua loja está publicada!',
      copyNote: 'O link público foi copiado para sua área de transferência.',
      copyFailed: 'Copie seu link público:',
      viewStore: 'Ver loja',
      downloadQr: 'Baixar QR',
      downloadShareImage: 'Baixar imagem para compartilhar',
      shareWhatsapp: 'Compartilhar no WhatsApp',
      whatsappText: '{name} está no ar! Peça aqui: {url}',
      shareImageWhatsAppCta: 'Peça pelo WhatsApp',
      shareImageOnlineCta: 'Peça online',
      shareImageFooter: 'Criado com MiniTiendAI',
      copiedToast: 'Link copiado para a área de transferência.',
      qrCaption: 'Escaneie o código para abrir sua loja'
    })
  });

  let checklistVisible = false;

  function locale() {
    const value = String(root.I18N?.currentLanguage || document.documentElement?.lang || 'es').slice(0, 2).toLowerCase();
    return COPY[value] ? value : 'es';
  }

  function copyPack() {
    return COPY[locale()];
  }

  function fill(template, replacements) {
    return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
      Object.prototype.hasOwnProperty.call(replacements, name) ? String(replacements[name]) : match
    ));
  }

  function activeStore() {
    return root.currentStore || (typeof currentStore !== 'undefined' ? currentStore : null);
  }

  function activeUid() {
    return root.currentUser?.uid || (typeof currentUser !== 'undefined' ? currentUser?.uid : '') || '';
  }

  function catalogProducts() {
    if (typeof products !== 'undefined' && Array.isArray(products)) return products;
    return Array.isArray(root.products) ? root.products : [];
  }

  function storeKey() {
    const store = activeStore();
    return store?.id ? String(store.id) : '';
  }

  function readRecord(uid) {
    try {
      return JSON.parse(root.localStorage?.getItem(STORAGE_PREFIX + uid) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function writeRecord(uid, record) {
    try {
      root.localStorage?.setItem(STORAGE_PREFIX + uid, JSON.stringify(record));
    } catch (_) { /* storage unavailable — checklist falls back to live data */ }
  }

  function storeProgress() {
    const uid = activeUid();
    const key = storeKey();
    if (!uid || !key) return null;
    const record = readRecord(uid);
    if (!record[key] || typeof record[key] !== 'object') record[key] = {};
    return { uid, key, record, state: record[key] };
  }

  function publicStoreUrl(store, options = {}) {
    const resolved = root.MiniTiendaStoreUrl?.publicStoreUrl?.(store, options);
    if (resolved) return resolved;
    // Fallback shell URL: keep campaign attribution (utm object form of
    // js/store-public-url.js) so growth links stay measurable even without
    // the resolver module.
    const origin = root.location?.origin || '';
    const parameters = new URLSearchParams({ id: store?.id || '' });
    if (options.utm && typeof options.utm === 'object') {
      for (const [key, value] of Object.entries(options.utm)) {
        if (value) parameters.set(`utm_${key}`, String(value));
      }
    }
    return `${origin}/store.html?${parameters.toString()}`;
  }

  // Share-card QRs (printed/status posts) report as utm_source=share_card so
  // they are distinguishable from raw QR downloads and direct visits.
  const SHARE_CARD_UTM = Object.freeze({ source: 'share_card', medium: 'social' });

  function hasProductWithPhoto() {
    return catalogProducts().some(product => product
      && typeof product.name === 'string' && product.name.trim().length > 0
      && Boolean(product.imageUrl || product.image));
  }

  function evaluateSteps() {
    const store = activeStore();
    const progress = storeProgress();
    // Canonical publication status comes from the shared registry — the same
    // source the deploy section and storefront routing use.
    const published = Boolean(store)
      && root.MiniTiendAIStorePublication?.isStorePublished?.(store) === true;
    const done = {
      add_product: hasProductWithPhoto(),
      publish_store: published,
      copy_link: Boolean(progress?.state?.copiedLinkAt),
      share_whatsapp: Boolean(progress?.state?.sharedWhatsappAt)
    };
    return { done, complete: STEP_IDS.every(id => done[id]), progress };
  }

  // Persisted interaction flags (copy/share). Catalog and publication steps
  // are always derived live.
  function markOnboardingStep(stepId) {
    if (!STEP_IDS.includes(stepId) || (stepId !== 'copy_link' && stepId !== 'share_whatsapp')) return false;
    const progress = storeProgress();
    if (!progress) return false;
    progress.state[stepId === 'copy_link' ? 'copiedLinkAt' : 'sharedWhatsappAt'] = new Date().toISOString();
    writeRecord(progress.uid, progress.record);
    renderOnboardingChecklist();
    return true;
  }

  function copyPublicUrlToClipboard(url) {
    const fallbackCopy = () => {
      try {
        const input = document.createElement('input');
        input.value = url;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        const succeeded = document.execCommand('copy');
        input.remove();
        return succeeded;
      } catch (_) {
        return false;
      }
    };
    const attempt = root.navigator?.clipboard?.writeText
      ? root.navigator.clipboard.writeText(url).then(() => true).catch(() => fallbackCopy())
      : Promise.resolve(fallbackCopy());
    return attempt.then(succeeded => {
      if (succeeded) {
        root.showNotification?.(CELEBRATION_COPY[locale()].copiedToast, 'success');
        markOnboardingStep('copy_link');
      } else {
        // A blocked clipboard must not leave a dead CTA: surface the link so
        // the merchant can copy it manually (same honest copy as the
        // celebration dialog).
        root.showNotification?.(`${CELEBRATION_COPY[locale()].copyFailed} ${url}`, 'error');
      }
      return succeeded;
    });
  }

  function shareStoreOnWhatsApp(store, url) {
    const message = fill(CELEBRATION_COPY[locale()].whatsappText, { name: store?.name || '', url });
    root.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    markOnboardingStep('share_whatsapp');
  }

  function renderOnboardingChecklist() {
    const mount = document.getElementById('onboarding-checklist-root');
    if (!mount) return;
    const store = activeStore();
    const evaluation = evaluateSteps();

    // Persist completion exactly once so the widget never comes back.
    if (evaluation.complete && evaluation.progress && !evaluation.progress.state.completedAt) {
      evaluation.progress.state.completedAt = new Date().toISOString();
      writeRecord(evaluation.progress.uid, evaluation.progress.record);
    }

    // completedAt is the completion tombstone: a merchant who later unpublishes
    // must not see the checklist resurrect (live-derived steps would flip back
    // to incomplete without this gate).
    const completedEarlier = Boolean(evaluation.progress?.state?.completedAt);
    checklistVisible = Boolean(store && activeUid() && !evaluation.complete && !completedEarlier);
    if (!checklistVisible) {
      mount.hidden = true;
      mount.textContent = '';
      return;
    }

    const pack = copyPack();
    const doneCount = STEP_IDS.filter(id => evaluation.done[id]).length;
    mount.hidden = false;
    mount.innerHTML = [
      `<h3 class="onboarding-checklist-title"><i class="fas fa-list-check" aria-hidden="true"></i> ${pack.title}</h3>`,
      `<p class="onboarding-checklist-subtitle">${pack.subtitle}</p>`,
      `<span class="onboarding-checklist-progress" role="status">${fill(pack.progress, { done: doneCount, total: STEP_IDS.length })}</span>`,
      '<ul class="onboarding-checklist-steps">',
      STEP_IDS.map(id => {
        const [label, action] = pack.steps[id];
        const isDone = evaluation.done[id];
        return `<li class="onboarding-checklist-step${isDone ? ' done' : ''}" data-step="${id}">` +
          `<i class="fas fa-${isDone ? 'circle-check' : 'circle'}" aria-hidden="true"></i>` +
          `<span class="onboarding-checklist-label">${label}</span>` +
          (isDone ? '' : `<button type="button" class="btn btn-outline btn-small" data-cta-name="onboarding_${id}">${action}</button>`) +
          '</li>';
      }).join(''),
      '</ul>'
    ].join('');

    mount.querySelectorAll('[data-cta-name]').forEach(button => {
      button.addEventListener('click', event => {
        const stepId = button.dataset.ctaName.replace(/^onboarding_/, '');
        if (stepId === 'add_product' || stepId === 'publish_store') {
          showSection(stepId === 'add_product' ? 'products' : 'deploy');
          return;
        }
        const storeRef = activeStore();
        if (!storeRef) return;
        const url = publicStoreUrl(storeRef);
        if (stepId === 'copy_link') {
          // Feedback (success toast or the copyFailed link) comes from
          // copyPublicUrlToClipboard — the button must never stay silently
          // stuck disabled when the clipboard write fails.
          void copyPublicUrlToClipboard(url);
        } else if (stepId === 'share_whatsapp') {
          shareStoreOnWhatsApp(storeRef, url);
        }
      });
    });
  }

  function isOnboardingChecklistActive() {
    return checklistVisible;
  }

  // ── Publish celebration ──
  // One dialog on publish success (hook: deployStore in dashboard-deploy.js):
  // public link copied to the clipboard + Ver tienda / Descargar QR /
  // Compartir por WhatsApp. QR generation and download reuse the existing
  // `qr` dashboard feature (dashboard-qr.js + the qrcode CDN bundle).
  function ensurePublishCelebrationModal() {
    let modal = document.getElementById('publish-celebration-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'publish-celebration-modal';
    modal.className = 'modal hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'publish-celebration-title');
    modal.setAttribute('aria-hidden', 'true');
    modal.setAttribute('inert', '');
    modal.innerHTML = `
      <div class="modal-content publish-celebration-content">
        <div class="modal-header">
          <h2 id="publish-celebration-title">🎉</h2>
          <button type="button" class="close-modal" aria-label="Cerrar" data-i18n-aria-label="btn-close">&times;</button>
        </div>
        <div class="modal-body publish-celebration-body">
          <p class="publish-celebration-store" id="publish-celebration-store"></p>
          <p class="publish-celebration-copynote" id="publish-celebration-copynote"></p>
          <div class="publish-celebration-qr" id="publish-celebration-qr" aria-hidden="true"></div>
          <p class="publish-celebration-qr-caption" id="publish-celebration-qr-caption"></p>
          <div class="publish-celebration-actions">
            <button type="button" class="btn btn-primary" data-cta-name="celebration_view_store">
              <i class="fas fa-external-link-alt" aria-hidden="true"></i> <span></span>
            </button>
            <button type="button" class="btn btn-outline" data-cta-name="celebration_download_qr">
              <i class="fas fa-download" aria-hidden="true"></i> <span></span>
            </button>
            <button type="button" class="btn btn-outline" data-cta-name="celebration_download_share_image" hidden>
              <i class="fas fa-image" aria-hidden="true"></i> <span></span>
            </button>
            <button type="button" class="btn btn-accent publish-celebration-whatsapp" data-cta-name="celebration_share_whatsapp">
              <i class="fab fa-whatsapp" aria-hidden="true"></i> <span></span>
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const buttonFor = name => modal.querySelector(`[data-cta-name="${name}"]`);

    buttonFor('celebration_view_store').addEventListener('click', () => {
      if (typeof root.viewMyStore === 'function') root.viewMyStore();
    });
    buttonFor('celebration_download_qr').addEventListener('click', () => {
      if (typeof root.downloadQRCode === 'function') root.downloadQRCode();
    });
    buttonFor('celebration_download_share_image').addEventListener('click', () => {
      void downloadShareCardImage(activeStore());
    });
    buttonFor('celebration_share_whatsapp').addEventListener('click', () => {
      const storeRef = activeStore();
      if (storeRef) shareStoreOnWhatsApp(storeRef, publicStoreUrl(storeRef));
    });

    return modal;
  }

  // ── Share card (2026-11 growth sprint) ──
  // A downloadable 1080×1080 canvas the merchant can post on WhatsApp status
  // or print: brand header with the store name, the QR (reused from the
  // celebration's existing #qr-canvas) and an order CTA that reflects the
  // store's real order channel — "Pide por WhatsApp" only when the store has
  // a WhatsApp number, "Haz tu pedido en línea" otherwise. Never claims an
  // order channel the store does not have.
  function shareCardOrderCta(store) {
    const pack = CELEBRATION_COPY[locale()];
    return store?.phone ? pack.shareImageWhatsAppCta : pack.shareImageOnlineCta;
  }

  function shareCardWrapText(context, text, maxWidth, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    // Greedy word wrap: fill the current line while it fits, then break.
    const lines = [];
    for (const word of words) {
      const line = lines[lines.length - 1];
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > maxWidth) lines.push(word);
      else lines[lines.length - 1] = candidate;
    }
    const hardTruncate = value => {
      let truncated = value;
      while (truncated.length > 1 && context.measureText(`${truncated}…`).width > maxWidth) {
        truncated = truncated.slice(0, -1);
      }
      return `${truncated}…`;
    };
    if (lines.length > maxLines) {
      lines.length = maxLines;
      lines[maxLines - 1] = hardTruncate(lines[maxLines - 1]);
    }
    // A single word wider than the card (no break opportunity) gets truncated.
    for (let index = 0; index < lines.length; index++) {
      if (context.measureText(lines[index]).width > maxWidth) {
        lines[index] = hardTruncate(lines[index]);
      }
    }
    return lines.filter(Boolean);
  }

  function buildShareCardCanvas(store, url, qrCanvas) {
    const pack = CELEBRATION_COPY[locale()];
    const size = 1080;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;

    // Brand header band.
    const header = context.createLinearGradient(0, 0, size, 360);
    header.addColorStop(0, '#ff5757');
    header.addColorStop(1, '#d31818');
    context.fillStyle = header;
    context.fillRect(0, 0, size, 360);
    context.fillStyle = '#ffffff';
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Store name: try shrinking from 72px until it fits two lines without
    // truncation; the smallest size keeps the ellipsis instead of overflowing.
    const storeName = String(store?.name || '').trim() || 'Mi Tienda';
    const maxWidth = size - 160;
    let fontSize = 72;
    let lines = [];
    for (; fontSize >= 44; fontSize -= 4) {
      context.font = `800 ${fontSize}px 'Outfit', 'Segoe UI', system-ui, sans-serif`;
      lines = shareCardWrapText(context, storeName, maxWidth, 2);
      if (!lines.some(line => line.endsWith('…'))) break;
    }
    const lineHeight = fontSize + 8;
    const nameTop = 180 - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((line, index) => {
      context.fillText(line, size / 2, nameTop + index * lineHeight);
    });

    // White body with the QR.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 360, size, size - 360);
    const qrSize = 520;
    const qrX = (size - qrSize) / 2;
    const qrY = 360 + 70;
    if (qrCanvas) {
      context.fillStyle = '#ffffff';
      context.fillRect(qrX - 24, qrY - 24, qrSize + 48, qrSize + 48);
      context.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
    }

    // Link (without protocol noise) + footer credit.
    context.fillStyle = '#1e293b';
    context.font = "700 40px 'Outfit', 'Segoe UI', system-ui, sans-serif";
    context.fillText(shareCardOrderCta(store), size / 2, qrY + qrSize + 90);
    context.fillStyle = '#64748b';
    context.font = "500 32px 'Outfit', 'Segoe UI', system-ui, sans-serif";
    context.fillText(String(url || '').replace(/^https?:\/\//, ''), size / 2, qrY + qrSize + 150);
    context.fillStyle = '#94a3b8';
    context.font = "500 26px 'Outfit', 'Segoe UI', system-ui, sans-serif";
    context.fillText(pack.shareImageFooter, size / 2, size - 60);
    return canvas;
  }

  // The celebration's visible QR canvas renders at 180px; the share card
  // draws it at 520px, so a dedicated high-resolution render replaces the
  // upscale. Falls back to the display canvas if regeneration fails.
  function renderShareCardQr(url) {
    if (typeof root.QRCode === 'undefined') {
      return Promise.resolve(document.querySelector('#publish-celebration-qr #qr-canvas'));
    }
    return new Promise(resolve => {
      try {
        root.QRCode.toCanvas(url, {
          width: 520,
          margin: 2,
          color: { dark: '#1e293b', light: '#ffffff' },
          errorCorrectionLevel: 'H'
        }, (error, canvas) => {
          resolve(error ? document.querySelector('#publish-celebration-qr #qr-canvas') : canvas);
        });
      } catch (_) {
        resolve(document.querySelector('#publish-celebration-qr #qr-canvas'));
      }
    });
  }

  async function downloadShareCardImage(store) {
    const pack = CELEBRATION_COPY[locale()];
    const url = publicStoreUrl(store || activeStore(), { utm: SHARE_CARD_UTM });
    const qrCanvas = await renderShareCardQr(url);
    const canvas = buildShareCardCanvas(store || activeStore(), url, qrCanvas);
    if (!canvas) {
      root.showNotification?.(pack.copyFailed, 'error');
      return;
    }
    const storeName = String(store?.name || 'mi-tienda');
    const sanitizedName = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'mi-tienda';
    const link = document.createElement('a');
    link.download = `comparte-${sanitizedName}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    // The share card exists to be posted where customers are: count it under
    // the same store_shared umbrella as the QR download.
    root.MiniTiendGrowth?.record?.('store_shared', { method: 'share_card' });
    root.markOnboardingStep?.('share_whatsapp');
    root.showNotification?.(pack.copiedToast, 'success');
    // Dimensions travel back for the e2e share-pack contract without exposing
    // the canvas object itself.
    return { width: canvas.width, height: canvas.height };
  }
  root.downloadShareCardImage = downloadShareCardImage;

  function renderCelebrationQr(container, caption, url) {
    // Honest-UX: the QR area and the "Descargar QR" button only appear once a
    // real canvas exists — a slow or blocked CDN never leaves a blank gap.
    const downloadButton = () => document.querySelector('#publish-celebration-modal [data-cta-name="celebration_download_qr"]');
    const shareImageButton = () => document.querySelector('#publish-celebration-modal [data-cta-name="celebration_download_share_image"]');
    const hideQrSurfaces = () => {
      container.hidden = true;
      caption.hidden = true;
      const button = downloadButton();
      if (button) button.hidden = true;
      // The share card embeds the QR; without a QR canvas there is no card.
      const shareButton = shareImageButton();
      if (shareButton) shareButton.hidden = true;
    };
    container.hidden = true;
    caption.hidden = true;

    const loadQr = root.DashboardFeatures?.load ? root.DashboardFeatures.load('qr').catch(() => null) : Promise.resolve(null);
    void loadQr.then(() => {
      if (typeof root.QRCode === 'undefined') {
        hideQrSurfaces();
        return;
      }
      // The existing downloadQRCode (dashboard-qr.js) reads #qr-canvas; keep a
      // single canvas with that id so the celebration reuses it directly.
      document.getElementById('qr-canvas')?.remove();
      container.textContent = '';
      root.QRCode.toCanvas(url, {
        width: 180,
        margin: 2,
        color: { dark: '#1e293b', light: '#ffffff' },
        errorCorrectionLevel: 'H'
      }, (error, canvas) => {
        if (error) {
          hideQrSurfaces();
          return;
        }
        canvas.id = 'qr-canvas';
        container.appendChild(canvas);
        container.hidden = false;
        caption.hidden = false;
        const button = downloadButton();
        if (button) button.hidden = false;
        const shareButton = shareImageButton();
        if (shareButton) shareButton.hidden = false;
      });
    });
  }

  function showPublishCelebration(store) {
    const storeRef = store || activeStore();
    if (!storeRef) return;
    const modal = ensurePublishCelebrationModal();
    const pack = CELEBRATION_COPY[locale()];
    const url = publicStoreUrl(storeRef);

    document.getElementById('publish-celebration-title').textContent = `🎉 ${pack.title}`;
    document.getElementById('publish-celebration-store').textContent = storeRef.name || '';
    const copyNote = document.getElementById('publish-celebration-copynote');
    copyNote.textContent = pack.copyNote;

    const labels = {
      celebration_view_store: pack.viewStore,
      celebration_download_qr: pack.downloadQr,
      celebration_download_share_image: pack.downloadShareImage,
      celebration_share_whatsapp: pack.shareWhatsapp
    };
    for (const [name, label] of Object.entries(labels)) {
      const span = modal.querySelector(`[data-cta-name="${name}"] span`);
      if (span) span.textContent = label;
    }

    const qrContainer = document.getElementById('publish-celebration-qr');
    const qrCaption = document.getElementById('publish-celebration-qr-caption');
    const downloadQrButton = modal.querySelector('[data-cta-name="celebration_download_qr"]');
    if (downloadQrButton) downloadQrButton.hidden = false;
    qrCaption.textContent = pack.qrCaption;
    renderCelebrationQr(qrContainer, qrCaption, url);

    if (typeof root.openModal === 'function') {
      root.openModal(modal, { initialFocus: '[data-cta-name="celebration_view_store"]' });
    } else {
      // Fallback path: without modal-helpers the inert attribute set at
      // creation must be lifted manually or the dialog renders dead.
      modal.classList.remove('hidden');
      modal.classList.add('show');
      modal.setAttribute('aria-hidden', 'false');
      modal.removeAttribute('inert');
    }

    // The celebration IS the copy moment: the public link lands on the
    // clipboard (or, when blocked, stays visible in the dialog) once.
    void copyPublicUrlToClipboard(url).then(succeeded => {
      if (!succeeded) copyNote.textContent = `${pack.copyFailed} ${url}`;
    });
  }

  root.renderOnboardingChecklist = renderOnboardingChecklist;
  root.markOnboardingStep = markOnboardingStep;
  root.isOnboardingChecklistActive = isOnboardingChecklistActive;
  root.showPublishCelebration = showPublishCelebration;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderOnboardingChecklist, { once: true });
  } else {
    renderOnboardingChecklist();
  }
  root.addEventListener?.('languageChanged', renderOnboardingChecklist);
})(typeof window !== 'undefined' ? window : globalThis);
