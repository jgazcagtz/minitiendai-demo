// Dashboard Deploy Module — extracted from dashboard.js
// Manages store deployment, URL sharing, QR codes, and domain/payment modals.
// Depends on globals: currentStore, currentUser (from dashboard.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), copyToClipboard (utils.js)
// Depends on registry: MiniTiendAIStorePublication (store-publication.js)

const PUBLISH_READINESS_CHECKS = Object.freeze([
  {
    id: 'identity',
    label: 'Nombre y descripción de la tienda',
    hint: 'Completa la identidad que verán tus clientes.'
  },
  {
    id: 'products',
    label: 'Al menos un producto disponible',
    hint: 'El producto debe estar activo y, si usas inventario, tener existencias.'
  },
  {
    id: 'channel',
    label: 'Un canal para recibir pedidos',
    hint: 'Configura WhatsApp, un enlace de pago o un pago integrado habilitado. El correo y las redes sociales no procesan pedidos.'
  },
  {
    id: 'review',
    label: 'Confirmar los datos sugeridos por la IA',
    hint: 'La IA generó precios y textos ilustrativos. Revísalos y confirma que son correctos antes de publicar.'
  }
]);

let deploymentUpdateInFlight = false;
let verifiedPublicationPaymentState = null;
let publicationPaymentRequest = 0;

function publishCopy(es, en, pt) {
  const lang = (window.I18N?.currentLanguage || document.documentElement?.lang || 'es').slice(0, 2);
  return lang === 'en' ? en : lang === 'pt' ? pt : es;
}

function localizedPublishCheck(check) {
  const copy = {
    identity: [
      publishCopy('Nombre y descripción de la tienda', 'Store name and description', 'Nome e descrição da loja'),
      publishCopy('Completa la identidad que verán tus clientes.', 'Complete the identity your customers will see.', 'Complete a identidade que seus clientes verão.')
    ],
    products: [
      publishCopy('Al menos un producto disponible', 'At least one available product', 'Pelo menos um produto disponível'),
      publishCopy('El producto debe estar activo, tener un precio válido y existencias si usas inventario.', 'The product needs to be active, with a valid price and stock when inventory is tracked.', 'O produto precisa estar ativo, com preço válido e estoque quando houver controle de inventário.')
    ],
    channel: [
      publishCopy('Un canal para recibir pedidos', 'An order channel', 'Um canal para receber pedidos'),
      publishCopy('Configura WhatsApp, un enlace de pago o un pago integrado habilitado. El correo y las redes sociales no procesan pedidos.', 'Set up WhatsApp, a payment link or enabled integrated payments. Email and social profiles do not process orders.', 'Configure WhatsApp, um link de pagamento ou pagamentos integrados habilitados. E-mail e perfis sociais não processam pedidos.')
    ],
    review: [
      publishCopy('Confirmar los datos sugeridos por la IA', 'Confirm the AI-suggested facts', 'Confirmar os dados sugeridos pela IA'),
      publishCopy('La IA generó precios y textos ilustrativos. Revísalos y confirma que son correctos antes de publicar.', 'The AI generated illustrative prices and copy. Review them and confirm they are correct before publishing.', 'A IA gerou preços e textos ilustrativos. Revise-os e confirme que estão corretos antes de publicar.')
    ]
  }[check.id];
  return { ...check, label: copy[0], hint: copy[1] };
}

function hasPublishText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function getCurrentStoreForPublish() {
  if (typeof currentStore !== 'undefined') return currentStore;
  return window.currentStore || null;
}

function getCurrentProductsForPublish() {
  if (typeof products !== 'undefined' && Array.isArray(products)) return products;
  return Array.isArray(window.products) ? window.products : [];
}

function isAvailablePublishProduct(product) {
  if (!product || product.available === false || product.active === false || !hasPublishText(product.name)) {
    return false;
  }
  if (!Number.isFinite(Number(product.price)) || Number(product.price) < 0) return false;

  if (product.stock === null || product.stock === undefined || product.stock === '') return true;
  const stock = Number(product.stock);
  return Number.isFinite(stock) && stock > 0;
}

function hasPublishContactChannel(store) {
  const resolver = window.MiniTiendAIStoreCapabilities;
  if (!store || !resolver?.resolve) return false;
  return resolver.resolve(store).hasOrderChannel;
}

function hasVerifiedPublicationPaymentChannel(store) {
  return Boolean(store?.id && verifiedPublicationPaymentState?.storeId === store.id
    && verifiedPublicationPaymentState.currency === String(store.currency || 'MXN').toUpperCase()
    && Date.now() - verifiedPublicationPaymentState.checkedAt < 60_000
    && verifiedPublicationPaymentState.integratedPaymentsReady === true);
}

async function loadPublicationPaymentReadiness(store) {
  const request = ++publicationPaymentRequest;
  verifiedPublicationPaymentState = null;
  if (!store?.id || hasPublishContactChannel(store)) return false;
  const currency = String(store.currency || 'MXN').toUpperCase();
  const result = await window.StoreApi.authenticatedRequest(`/api/stores/publish?storeId=${encodeURIComponent(store.id)}`, { method: 'GET' });
  if (request !== publicationPaymentRequest) return false;
  verifiedPublicationPaymentState = {
    storeId: store.id, currency, checkedAt: Date.now(),
    integratedPaymentsReady: result.storeId === store.id && result.integratedPaymentsReady === true
  };
  return verifiedPublicationPaymentState.integratedPaymentsReady;
}

function evaluatePublishReadiness(store, storeProducts) {
  const productList = Array.isArray(storeProducts) ? storeProducts : [];
  const results = {
    identity: Boolean(store?.id && hasPublishText(store.name) && hasPublishText(store.description)),
    products: productList.some(isAvailablePublishProduct),
    channel: hasPublishContactChannel(store) || hasVerifiedPublicationPaymentChannel(store),
    // AI-generated stores carry a server-owned review state; merchant-created
    // and legacy stores have no aiReview and pass untouched.
    review: !(store?.aiReview?.required === true && store.aiReview.factsConfirmed !== true)
  };
  const checks = PUBLISH_READINESS_CHECKS.map(check => ({
    ...localizedPublishCheck(check),
    complete: results[check.id]
  }));

  return {
    ready: checks.every(check => check.complete),
    checks,
    missing: checks.filter(check => !check.complete)
  };
}

function ensurePublishReadinessPanel() {
  let panel = document.getElementById('publish-readiness-panel');
  if (panel) return panel;

  const deployButton = document.getElementById('deploy-btn');
  if (!deployButton?.parentNode) return null;

  panel = document.createElement('div');
  panel.id = 'publish-readiness-panel';
  panel.className = 'publish-readiness';
  panel.setAttribute('aria-live', 'polite');
  panel.setAttribute('tabindex', '-1');
  deployButton.parentNode.insertBefore(panel, deployButton);
  return panel;
}

function renderPublishReadiness(readiness) {
  const panel = ensurePublishReadinessPanel();
  const deployButton = document.getElementById('deploy-btn');

  // "Despublicar" is reachable only while the store is actually public —
  // distinct from Archivar: unpublished keeps every product, order and the
  // link configuration, ready to publish again (2026-11 audit).
  const undeployButton = document.getElementById('undeploy-btn');
  if (undeployButton) {
    const published = window.MiniTiendAIStorePublication?.isStorePublished?.(getCurrentStoreForPublish()) === true;
    undeployButton.hidden = !published || deploymentUpdateInFlight;
  }

  if (deployButton) {
    deployButton.disabled = !readiness.ready || deploymentUpdateInFlight;
    deployButton.setAttribute('aria-disabled', deployButton.disabled ? 'true' : 'false');
    deployButton.title = readiness.ready
      ? publishCopy('Publicar esta tienda', 'Publish this store', 'Publicar esta loja')
      : publishCopy('Completa la lista antes de publicar', 'Complete the checklist before publishing', 'Complete a lista antes de publicar');
  }

  if (typeof renderOverviewPublishProgress === 'function') {
    renderOverviewPublishProgress(readiness);
  }

  if (!panel) return readiness;

  panel.textContent = '';
  panel.classList.toggle('is-ready', readiness.ready);
  panel.classList.toggle('has-missing', !readiness.ready);
  panel.setAttribute('data-ready', readiness.ready ? 'true' : 'false');

  const heading = document.createElement('h4');
  heading.textContent = readiness.ready
    ? publishCopy('Lista para publicar', 'Ready to publish', 'Pronta para publicar')
    : publishCopy('Antes de publicar', 'Before publishing', 'Antes de publicar');
  panel.appendChild(heading);

  const summary = document.createElement('p');
  summary.className = 'publish-readiness-summary';
  summary.textContent = readiness.ready
    ? publishCopy('Tu tienda cumple los requisitos esenciales para recibir clientes.', 'Your store meets the essential requirements to welcome customers.', 'Sua loja atende aos requisitos essenciais para receber clientes.')
    : publishCopy(`Requisitos pendientes: ${readiness.missing.length}.`, `Remaining requirements: ${readiness.missing.length}.`, `Requisitos pendentes: ${readiness.missing.length}.`);
  panel.appendChild(summary);

  const list = document.createElement('ul');
  list.className = 'publish-readiness-list';
  readiness.checks.forEach(check => {
    const item = document.createElement('li');
    item.className = check.complete ? 'is-complete' : 'is-missing';

    const marker = document.createElement('span');
    marker.className = 'publish-readiness-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.textContent = check.complete ? '✓' : '!';

    const copy = document.createElement('span');
    const label = document.createElement('strong');
    label.textContent = check.label;
    const hint = document.createElement('small');
    hint.textContent = check.hint;
    copy.appendChild(label);
    copy.appendChild(hint);

    item.appendChild(marker);
    item.appendChild(copy);

    // Readiness issues link straight to the editor that resolves them.
    const fixTargets = { identity: 'store', products: 'products', channel: 'store', review: 'products' };
    if (!check.complete && fixTargets[check.id]) {
      const fix = document.createElement('button');
      fix.type = 'button';
      fix.className = 'btn btn-outline btn-small publish-readiness-fix';
      fix.textContent = publishCopy('Resolver', 'Resolve', 'Resolver');
      fix.addEventListener('click', () => {
        if (typeof showSection === 'function') showSection(fixTargets[check.id]);
      });
      item.appendChild(fix);
    }

    if (check.id === 'review' && !check.complete) {
      const actions = document.createElement('div');
      actions.className = 'publish-readiness-review-actions';
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.className = 'btn btn-primary btn-small';
      confirm.innerHTML = `<i class="fas fa-check" aria-hidden="true"></i> ${publishCopy('Ya revisé mis datos, confirmar', 'I reviewed my facts, confirm', 'Já revisei meus dados, confirmar')}`;
      confirm.addEventListener('click', () => { void confirmGeneratedStoreFacts(); });
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn btn-outline btn-small';
      edit.innerHTML = `<i class="fas fa-pen-to-square" aria-hidden="true"></i> ${publishCopy('Revisar catálogo', 'Review catalog', 'Revisar catálogo')}`;
      edit.addEventListener('click', () => { if (typeof showSection === 'function') showSection('products'); });
      actions.appendChild(confirm);
      actions.appendChild(edit);
      item.appendChild(actions);
    }

    list.appendChild(item);
  });
  panel.appendChild(list);

  const optional = document.createElement('p');
  optional.textContent = publishCopy('Recomendado: revisa fotos, entrega, horarios y vista móvil. Estas mejoras no bloquean la publicación.', 'Recommended: review photos, delivery, opening hours and mobile preview. These improvements do not block publication.', 'Recomendado: revise fotos, entrega, horários e visualização móvel. Essas melhorias não impedem a publicação.');
  panel.appendChild(optional);

  return readiness;
}

function refreshPublishReadiness(store = getCurrentStoreForPublish(), storeProducts = getCurrentProductsForPublish()) {
  return renderPublishReadiness(evaluatePublishReadiness(store, storeProducts));
}

// Merchant confirmation of AI-suggested facts. The server refuses while any
// product still lacks a real price; the message then points at the catalog.
async function confirmGeneratedStoreFacts() {
  const store = getCurrentStoreForPublish();
  if (!store?.id) return;
  try {
    const result = await window.StoreApi.confirmStoreFacts(store.id, 'confirm');
    if (result.factsConfirmed) {
      store.aiReview = { ...(store.aiReview || {}), required: true, factsConfirmed: true };
      showNotification(publishCopy('Datos confirmados. Ya puedes publicar.', 'Facts confirmed. You can publish now.', 'Dados confirmados. Você já pode publicar.'), 'success');
      await refreshVerifiedPublishReadiness(store);
    }
  } catch (error) {
    if (error.code === 'review_prices_pending') {
      showNotification(publishCopy('Aún hay productos sin precio. Asígnalos antes de confirmar.', 'Some products still have no price. Set them before confirming.', 'Ainda há produtos sem preço. Defina-os antes de confirmar.'), 'warning');
      if (typeof showSection === 'function') showSection('products');
    } else {
      showNotification(error.message || publishCopy('No se pudo confirmar la revisión.', 'Could not confirm the review.', 'Não foi possível confirmar a revisão.'), 'error');
    }
  }
}

async function loadProductsForPublishReadiness(store) {
  if (!store?.id || typeof firebase === 'undefined' || typeof firebase.firestore !== 'function') {
    return getCurrentProductsForPublish();
  }

  const snapshot = await firebase.firestore()
    .collection('products')
    .where('storeId', '==', store.id)
    .get();
  return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}

async function refreshVerifiedPublishReadiness(store = getCurrentStoreForPublish()) {
  if (store?.id && getCurrentStoreForPublish()?.id !== store.id) {
    return evaluatePublishReadiness(store, []);
  }
  const initialReadiness = refreshPublishReadiness(store, getCurrentProductsForPublish());
  if (!store?.id) return initialReadiness;

  try {
    const [verifiedProducts] = await Promise.all([
      loadProductsForPublishReadiness(store), loadPublicationPaymentReadiness(store)
    ]);
    if (getCurrentStoreForPublish()?.id !== store.id) return initialReadiness;
    return renderPublishReadiness(evaluatePublishReadiness(store, verifiedProducts));
  } catch (error) {
    console.warn('Could not refresh publish readiness:', error);
    return getCurrentStoreForPublish()?.id === store.id ? refreshPublishReadiness(store) : initialReadiness;
  }
}

async function setStoreDeploymentState(store, deployed) {
  if (deployed && window.MiniTiendAIStoreLifecycle?.isStoreActive(store) === false) {
    throw new Error('Archived stores cannot be published');
  }
  const changedAt = new Date();
  const publication = window.MiniTiendAIStorePublication;
  if (!publication) throw new Error('Store publication registry is unavailable');
  const status = deployed
    ? publication.PUBLICATION_STATUS.PUBLISHED
    : publication.PUBLICATION_STATUS.DRAFT;
  const deploymentData = publication.createPublicationUpdate(status, changedAt);

  const result = await window.StoreApi.authenticatedRequest('/api/stores/publish', {
    body: { storeId: store.id, published: deployed }
  });

  Object.assign(store, deploymentData);
  if (deployed && result.firstPublication) {
    window.MiniTiendGrowth?.record('store_published', {
      store_id: store.id, locale: store.defaultLocale, topic: store.acquisition?.topic,
      method: store.creationSource, store_type: store.storeType
    }, `publish:${store.id}`);
  }
}

// Deploy store
async function deployStore() {
  if (deploymentUpdateInFlight) return false;

  const store = getCurrentStoreForPublish();
  if (!store) {
    refreshPublishReadiness(null, []);
    showNotification(publishCopy('Primero crea o selecciona una tienda.', 'Create or select a store first.', 'Crie ou selecione uma loja primeiro.'), 'error');
    if (typeof showSection === 'function') showSection('deploy');
    return false;
  }
  if (window.MiniTiendAIStoreLifecycle?.isStoreActive(store) === false) {
    showNotification(publishCopy('Restaura el negocio antes de publicarlo.', 'Restore the business before publishing it.', 'Restaure o negócio antes de publicá-lo.'), 'warning');
    if (typeof showSection === 'function') showSection('store');
    return false;
  }

  deploymentUpdateInFlight = true;
  renderPublishReadiness(evaluatePublishReadiness(store, getCurrentProductsForPublish()));
  let verifiedProducts = getCurrentProductsForPublish();

  try {
    [verifiedProducts] = await Promise.all([
      loadProductsForPublishReadiness(store), loadPublicationPaymentReadiness(store)
    ]);
    if (getCurrentStoreForPublish()?.id !== store.id) return false;
    const readiness = renderPublishReadiness(evaluatePublishReadiness(store, verifiedProducts));
    if (!readiness.ready) {
      const missingLabels = readiness.missing.map(check => check.label.toLowerCase()).join(', ');
      showNotification(publishCopy(`Antes de publicar completa: ${missingLabels}.`, `Before publishing, complete: ${missingLabels}.`, `Antes de publicar, complete: ${missingLabels}.`), 'warning');
      if (typeof showSection === 'function') showSection('deploy');
      document.getElementById('publish-readiness-panel')?.focus?.();
      return false;
    }

    await setStoreDeploymentState(store, true);

    updateStoreUrl();
    // One celebration instead of a bare toast: public link copied to the
    // clipboard + Ver tienda / Descargar QR / Compartir por WhatsApp
    // (dashboard-init.js reuses the qr feature and downloadQRCode).
    if (typeof window.showPublishCelebration === 'function') {
      window.showPublishCelebration(store);
    } else {
      showNotification(publishCopy('¡Tu tienda ha sido publicada exitosamente!', 'Your store has been published!', 'Sua loja foi publicada!'), 'success');
    }
    return true;
  } catch (error) {
    console.error('Error deploying store:', error);
    // The server explains refusals (readiness gaps, limits, review gates) via
    // error.code/message — a generic "try again" hid the actual next step
    // (2026-11 audit).
    const reason = String(error?.message || '').trim();
    const detail = reason && error?.code && error.code !== 'request_failed' ? ` ${reason}` : '';
    showNotification(publishCopy(
      `No pudimos publicar la tienda.${detail}`,
      `We could not publish the store.${detail}`,
      `Não foi possível publicar a loja.${detail}`
    ), 'error');
    return false;
  } finally {
    deploymentUpdateInFlight = false;
    if (getCurrentStoreForPublish()?.id === store.id) refreshPublishReadiness(store, verifiedProducts);
    else refreshPublishReadiness();
  }
}

// Readiness applies only when publishing. Unpublishing remains available even
// when a formerly complete store no longer meets the public checklist.
async function undeployStore() {
  const store = getCurrentStoreForPublish();
  if (!store || deploymentUpdateInFlight) return false;

  deploymentUpdateInFlight = true;
  try {
    await setStoreDeploymentState(store, false);
    showNotification(publishCopy('La tienda volvió a borrador.', 'The store is a draft again.', 'A loja voltou a ser um rascunho.'), 'success');
    return true;
  } catch (error) {
    console.error('Error unpublishing store:', error);
    showNotification(publishCopy('Error al volver la tienda a borrador.', 'Could not return the store to draft.', 'Não foi possível voltar a loja para rascunho.'), 'error');
    return false;
  } finally {
    deploymentUpdateInFlight = false;
    refreshPublishReadiness(store, getCurrentProductsForPublish());
  }
}

// View my store in a new tab
function viewMyStore() {
  if (!currentStore) {
    showNotification('Primero configura tu tienda.', 'error');
    return;
  }

  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(currentStore)
    || `${window.location.origin}/store.html?id=${currentStore.id}`;
  window.open(storeUrl, '_blank', 'noopener,noreferrer');
}

// Share my store
async function shareMyStore() {
  if (!currentStore) {
    showNotification('Primero configura tu tienda.', 'error');
    return;
  }

  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(currentStore)
    || `${window.location.origin}/store.html?id=${currentStore.id}`;
  const storeName = currentStore.name || 'Mi Tienda';

  // Check if Web Share API is available
  if (navigator.share) {
    try {
      await navigator.share({
        title: storeName,
        text: `¡Visita mi tienda ${storeName}!`,
        url: storeUrl
      });
      window.MiniTiendGrowth?.record('store_shared', { method: 'native' });
      // A completed native share satisfies the checklist's WhatsApp-share
      // step: the merchant put the link in front of customers (2026-11 audit).
      window.markOnboardingStep?.('share_whatsapp');
      showNotification('¡Enlace compartido exitosamente!', 'success');
    } catch (error) {
      // User cancelled sharing or error occurred
      if (error.name !== 'AbortError') {
        // Fallback to clipboard
        copyStoreUrlToClipboard(storeUrl);
      }
    }
  } else {
    // Fallback for browsers that don't support Web Share API
    copyStoreUrlToClipboard(storeUrl);
  }
}

// Helper function to copy URL to clipboard
function copyStoreUrlToClipboard(url) {
  navigator.clipboard.writeText(url).then(() => {
    window.MiniTiendGrowth?.record('store_shared', { method: 'clipboard' });
    window.markOnboardingStep?.('copy_link');
    showNotification('URL copiada al portapapeles. ¡Compártela con tus clientes!', 'success');
  }).catch(() => {
    // Fallback for older browsers
    const urlInput = document.getElementById('store-url');
    if (urlInput) {
      urlInput.select();
      if (document.execCommand('copy')) window.MiniTiendGrowth?.record('store_shared', { method: 'clipboard' });
      showNotification('URL copiada al portapapeles.', 'success');
    }
  });
}

// Update store URL
function updateStoreUrl() {
  const urlContainer = document.getElementById('store-url-container');
  const urlInput = document.getElementById('store-url');

  const store = getCurrentStoreForPublish();
  if (urlContainer && urlInput && store) {
    const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl(store)
      || `${window.location.origin}/store.html?id=${store.id}`;
    urlInput.value = storeUrl;
    urlContainer.style.display = 'block';
  }

  void refreshVerifiedPublishReadiness(store);
}

// DEAD CODE REMOVED: showPaymentAccessModal() + initializePaymentAccessModalButtons()
// PayPal infrastructure purged — platform is now 100% free
function showPaymentAccessModal() {
  // Redirect to support instead of showing PayPal modal
  showSupportModal('upgrade', 'Me interesa obtener información sobre funcionalidades premium.');
}

// Custom domains remain free; domain purchases happen directly with the registrar.
function showDomainPurchaseModal() {
  if (window.MiniTiendaDomains?.showDomainCenter) {
    return window.MiniTiendaDomains.showDomainCenter();
  }
  showNotification('La conexión de dominios todavía se está cargando. Intenta nuevamente.', 'info');
}

// Contact Expert Function - Shows Support Modal
function contactExpert(type = 'basic') {
  let subject;
  let prefillMessage;

  switch (type) {
    case 'premium':
      subject = 'upgrade';
      prefillMessage = 'Estoy interesado en una Tienda Premium con Carrito de Compras. Me gustaría que un experto me ayude a configurar mi tienda con carrito de compras y pagos automáticos.';
      break;
    case 'enterprise':
      subject = 'upgrade';
      prefillMessage = 'Somos una empresa interesada en una Solución Empresarial para escalar nuestro negocio online. Necesitamos una consulta gratuita para entender mejor las opciones disponibles.';
      break;
    case 'domain':
      subject = 'domain';
      prefillMessage = 'Ya tengo un dominio y necesito ayuda para conectarlo de forma segura a mi tienda.';
      break;
    case 'basic':
    default:
      subject = 'upgrade';
      prefillMessage = 'Me interesa obtener una Tienda Premium con carrito de compras y pagos con tarjeta. ¿Podrían ayudarme a configurarla?';
  }

  showSupportModal(subject, prefillMessage);
}

window.deployStore = deployStore;
window.undeployStore = undeployStore;
window.viewMyStore = viewMyStore;
window.shareMyStore = shareMyStore;
window.updateStoreUrl = updateStoreUrl;
window.evaluatePublishReadiness = evaluatePublishReadiness;
window.hasVerifiedPublicationPaymentChannel = hasVerifiedPublicationPaymentChannel;

// First-run progress toward 'store fully live': a persistent overview card for
// merchants whose store is not published yet, reusing the deploy checklist.
// While it is visible it is the ONLY readiness banner: the capacity banner
// (#store-creation-info) steps aside so the overview shows one clear next
// action instead of three competing ones.
function renderOverviewPublishProgress(precomputedReadiness = null) {
  const overview = document.getElementById('overview-section');
  if (!overview) return;
  const store = getCurrentStoreForPublish();
  let card = document.getElementById('overview-publish-progress');
  const creationInfo = document.getElementById('store-creation-info');
  const published = !store || window.MiniTiendAIStorePublication?.isStorePublished?.(store) === true;

  if (creationInfo && store) creationInfo.hidden = !published;

  // While the 4-step "Primeros pasos" checklist (dashboard-init.js) is
  // visible it owns the overview's first-run guidance; this readiness banner
  // steps aside so the merchant sees one clear path, not two.
  if (!published && store && typeof window.isOnboardingChecklistActive === 'function'
    && window.isOnboardingChecklistActive()) {
    card?.remove();
    return;
  }

  if (published) {
    if (card) card.remove();
    return;
  }

  const readiness = precomputedReadiness || evaluatePublishReadiness(store, getCurrentProductsForPublish());
  const percent = Math.round((readiness.checks.length - readiness.missing.length) / readiness.checks.length * 100);
  if (!card) {
    card = document.createElement('section');
    card.id = 'overview-publish-progress';
    card.className = 'overview-publish-progress';
    card.setAttribute('aria-live', 'polite');
    const header = overview.querySelector('.section-header');
    if (header && header.parentNode === overview) overview.insertBefore(card, header.nextSibling);
    else overview.insertBefore(card, overview.firstChild);
  }
  card.innerHTML = [
    '<div class="publish-progress-header">',
    `<h3>${publishCopy(
      `Tu tienda está lista cuando completes ${readiness.checks.length} pasos`,
      `Your store is ready once you complete ${readiness.checks.length} steps`,
      `Sua loja fica pronta quando você concluir ${readiness.checks.length} passos`
    )}</h3>`,
    `<span class="publish-progress-percent">${percent}%</span>`,
    '</div>',
    '<div class="publish-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"',
    ` aria-valuenow="${percent}" aria-label="${publishCopy('Progreso de publicación', 'Publication progress', 'Progresso de publicação')}"><span style="width:${percent}%"></span></div>`,
    '<ul class="publish-progress-checks">',
    readiness.checks.map((check) => (
      `<li class="${check.complete ? 'done' : 'pending'}">` +
      `<i class="fas fa-${check.complete ? 'check-circle' : 'circle-notch'}" aria-hidden="true"></i> ` +
      `${check.label}`
    ) + '</li>').join(''),
    '</ul>',
    '<button type="button" class="btn btn-primary btn-small" data-cta-name="go_publish_from_overview">',
    publishCopy('Completar y publicar', 'Finish and publish', 'Concluir e publicar'),
    '</button>'
  ].join('');
  card.querySelector('button').addEventListener('click', () => showSection('deploy'));
}
window.renderOverviewPublishProgress = renderOverviewPublishProgress;
window.refreshPublishReadiness = refreshPublishReadiness;
window.refreshVerifiedPublishReadiness = refreshVerifiedPublishReadiness;
window.showPaymentAccessModal = showPaymentAccessModal;
window.showDomainPurchaseModal = showDomainPurchaseModal;
window.contactExpert = contactExpert;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => refreshPublishReadiness());
  } else {
    refreshPublishReadiness();
  }
  // Readiness copy (overview progress card, checklist hints) re-renders in
  // the newly selected language.
  window.addEventListener?.('languageChanged', () => refreshPublishReadiness());
}
