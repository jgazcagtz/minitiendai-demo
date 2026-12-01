import io, re

# ============ 1. dashboard.js: email verification banner (non-blocking) ============
p = 'js/dashboard.js'
s = io.open(p, encoding='utf-8').read()

old_caller = """      if (!user.emailVerified) {
        hideLoadingState();
        showEmailVerificationInterstitial(user);
        return;
      }"""
new_caller = """      if (!user.emailVerified) {
        // Never block the whole app on verification: surface a persistent
        // banner and keep loading so the merchant can still work.
        hideLoadingState();
        showEmailVerificationBanner(user);
      }"""
assert s.count(old_caller) == 1
s = s.replace(old_caller, new_caller)

# Replace the interstitial function (from its definition up to the logout wiring end)
start = s.index('function showEmailVerificationInterstitial(user) {')
# find the end: the closing of the function is the line '}\n' right after verification-logout-link handler
end_marker = "  document.getElementById('verification-logout-link').addEventListener('click', function (e) {\n    e.preventDefault();\n    firebase.auth().signOut();\n  });"
end = s.index(end_marker) + len(end_marker)
new_fn = """function showEmailVerificationBanner(user) {
  var container = document.querySelector('.dashboard-container');
  if (!container || document.getElementById('email-verification-banner')) return;

  // The app stays fully usable; this banner just keeps the verification
  // reminder (with resend and re-check actions) in front of the merchant.
  var banner = document.createElement('aside');
  banner.id = 'email-verification-banner';
  banner.className = 'email-verification-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = [
    '<div class="verification-banner-icon"><i class="fas fa-envelope"></i></div>',
    '<div class="verification-banner-copy">',
    '<strong>Verifica tu correo electrónico</strong>',
    '<span>Enviamos un enlace a <strong>' + escapeHtml(user.email) + '</strong>. Puedes seguir usando el panel mientras tanto.</span>',
    '</div>',
    '<div class="verification-banner-actions">',
    '<button id="resend-verification-btn" class="btn btn-outline btn-small" type="button"><i class="fas fa-paper-plane"></i> Reenviar</button>',
    '<button id="verification-check-btn" class="btn btn-primary btn-small" type="button"><i class="fas fa-sync-alt"></i> Ya verifiqué</button>',
    '</div>'
  ].join('');
  container.insertBefore(banner, container.firstChild);

  document.getElementById('resend-verification-btn').addEventListener('click', function () {
    user.sendEmailVerification().then(function () {
      showNotification('Correo de verificación reenviado. Revisa tu bandeja de entrada.', 'success');
    }).catch(function () {
      showNotification('Error al reenviar. Intenta de nuevo en unos segundos.', 'error');
    });
  });

  document.getElementById('verification-check-btn').addEventListener('click', function () {
    user.reload().then(function () {
      if (user.emailVerified) {
        var existing = document.getElementById('email-verification-banner');
        if (existing) existing.remove();
        showNotification('Correo verificado. ¡Gracias!', 'success');
      } else {
        showNotification('Tu correo aún no está verificado. Revisa tu bandeja de entrada y haz clic en el enlace.', 'warning');
      }
    });
  });"""
s = s[:start] + new_fn + s[end:]
print('1. verification banner')

# ============ 2. dashboard.js: section locks -> empty states ============
old_lock = """  if (storeRequiredSections.has(sectionName) && !currentStore) {
    showNotification('Crea o selecciona un negocio para usar esta sección.', 'warning');
    if (sectionName !== 'overview') showSection('overview', options);
    return;
  }"""
new_lock = """  if (storeRequiredSections.has(sectionName) && !currentStore) {
    showNotification('Crea o selecciona un negocio para usar esta sección.', 'warning');
    // The section still opens with an explanatory empty state instead of
    // bouncing the merchant back to overview.
    renderStoreRequiredEmptyState(sectionName);
  }"""
assert s.count(old_lock) == 1
s = s.replace(old_lock, new_lock)

# Insert the empty-state renderer right after showSection's closing? Place before function showSection:
anchor = '// Show section\nfunction showSection(sectionName, options = {}) {'
helper = """function renderStoreRequiredEmptyState(sectionName) {
  const section = document.getElementById(`${sectionName}-section`);
  if (!section || section.querySelector('.store-required-empty-state')) return;
  const card = document.createElement('aside');
  card.className = 'store-required-empty-state';
  card.setAttribute('role', 'status');
  card.innerHTML = [
    '<div class="store-required-icon"><i class="fas fa-store"></i></div>',
    '<h3>Esta sección pertenece a un negocio</h3>',
    '<p>Crea tu primer negocio para gestionar productos, pedidos y más; o selecciona uno existente en el selector de arriba.</p>',
    '<div class="store-required-actions">',
    '<button type="button" class="btn btn-primary" data-cta-name="create_business_empty_state"><i class="fas fa-magic"></i> Crear negocio con IA</button>',
    '</div>'
  ].join('');
  card.querySelector('button').addEventListener('click', () => {
    if (typeof window.showBusinessCreationModal === 'function') window.showBusinessCreationModal();
    else showSection('ai-assistant');
  });
  section.insertBefore(card, section.firstChild);
}

// Show section
function showSection(sectionName, options = {}) {"""
assert s.count(anchor) == 1
s = s.replace(anchor, helper)
print('2. empty states')

# ============ 3. dashboard.js: overview publish progress hook + CTA telemetry ============
old_overview = "    showNotification('Crea o selecciona un negocio para usar esta sección.', 'warning');\n    // The section still opens with an explanatory empty state instead of\n    // bouncing the merchant back to overview.\n    renderStoreRequiredEmptyState(sectionName);\n  }"
# hook overview progress after section activation: find where section becomes active.
old_activate = """  // Hide all sections
  document.querySelectorAll('.content-section').forEach(section => {
    section.classList.remove('active', 'is-entering');
    section.setAttribute('aria-hidden', 'true');
  });"""
new_activate = old_activate + """

  if (sectionName === 'overview' && typeof window.renderOverviewPublishProgress === 'function') {
    window.renderOverviewPublishProgress();
  }"""
assert s.count(old_activate) == 1
s = s.replace(old_activate, new_activate)

telemetry_anchor = "window.openWhatsApp = openWhatsApp;"
telemetry = """window.openWhatsApp = openWhatsApp;

// Dashboard CTA telemetry: every button and link becomes visible in GA4 after
// its first click. Events are consent-gated by trackLandingEvent; names prefer
// an explicit data-cta-name, then the element id, then the visible label.
document.addEventListener('click', (event) => {
  const control = event.target?.closest?.('button, [role="button"], a');
  if (!control) return;
  const activeSection = document.querySelector('.content-section.active');
  window.trackLandingEvent?.('dashboard_cta_click', {
    cta_name: control.dataset.ctaName || control.id || (control.textContent || '').trim().slice(0, 40),
    placement: control.dataset.placement || (activeSection ? (activeSection.id || '').replace('-section', '') : 'dashboard')
  });
});"""
assert s.count(telemetry_anchor) == 1
s = s.replace(telemetry_anchor, telemetry)
print('3. overview hook + telemetry')

io.open(p, 'w', encoding='utf-8', newline='').write(s)

# ============ 4. dashboard-deploy.js: overview publish progress card ============
p = 'js/dashboard-deploy.js'
s = io.open(p, encoding='utf-8').read()
old_export = 'window.evaluatePublishReadiness = evaluatePublishReadiness;'
new_export = """window.evaluatePublishReadiness = evaluatePublishReadiness;

// First-run progress toward 'store fully live': a persistent overview card for
// merchants whose store is not published yet, reusing the deploy checklist.
function renderOverviewPublishProgress(precomputedReadiness = null) {
  const overview = document.getElementById('overview-section');
  if (!overview) return;
  const store = getCurrentStoreForPublish();
  let card = document.getElementById('overview-publish-progress');

  if (!store || window.MiniTiendAIStorePublication?.isStorePublished?.(store) === true) {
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
    '<h3>Tu tienda está lista cuando completes 3 pasos</h3>',
    `<span class="publish-progress-percent">${percent}%</span>`,
    '</div>',
    '<div class="publish-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"',
    ` aria-valuenow="${percent}" aria-label="Progreso de publicación"><span style="width:${percent}%"></span></div>`,
    '<ul class="publish-progress-checks">',
    readiness.checks.map((check) => (
      `<li class="${check.complete ? 'done' : 'pending'}">` +
      `<i class="fas fa-${check.complete ? 'check-circle' : 'circle-notch'}"></i> ` +
      `${publishCopy(check.label, check.labelEn || check.label, check.labelPt || check.label)}`
    ) + '</li>').join(''),
    '</ul>',
    '<button type="button" class="btn btn-primary btn-small" data-cta-name="go_publish_from_overview">',
    publishCopy('Completar y publicar', 'Finish and publish', 'Concluir e publicar'),
    '</button>'
  ].join('');
  card.querySelector('button').addEventListener('click', () => showSection('deploy'));
}
window.renderOverviewPublishProgress = renderOverviewPublishProgress;"""
assert s.count(old_export) == 1
s = s.replace(old_export, new_export)

# refresh the overview card whenever deploy readiness renders
old_render_end = """  if (!panel) return readiness;"""
assert s.count(old_render_end) == 1
s = s.replace(old_render_end, """  if (typeof renderOverviewPublishProgress === 'function') {
    renderOverviewPublishProgress(readiness);
  }

  if (!panel) return readiness;""")
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('4. overview publish progress')

# ============ 5. dashboard-realtime.js: order arrival toast + notification + GA4 ============
p = 'js/dashboard-realtime.js'
s = io.open(p, encoding='utf-8').read()
old_handler = """      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();

      // Update UI if we're on the orders section"""
new_handler = """      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();

      announceNewOrders(orders);

      // Update UI if we're on the orders section"""
assert s.count(old_handler) == 1
s = s.replace(old_handler, new_handler)

helper = """
// Order-arrival awareness: toast, browser notification and one GA4 event per
// new order. The first snapshot is a baseline so a reload never spams.
let knownOrderIds = null;

function announceNewOrders(orders) {
  const currentIds = new Set(orders.map(order => order.id));
  const previousIds = knownOrderIds;
  knownOrderIds = currentIds;
  if (!previousIds) return;

  orders.filter(order => !previousIds.has(order.id)).forEach(order => {
    try {
      window.showNotification?.('Nuevo pedido recibido. Revisa la sección de pedidos.', 'success');
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('MiniTiendAI', { body: 'Nuevo pedido recibido. ¡Revisa tu panel!' });
      }
      window.MiniTiendGrowth?.record('order_received', {
        store_id: currentStore?.id || '', order_id: order.id
      }, `order_received:${order.id}`);
    } catch (_) { /* notifications are best-effort */ }
  });
}
"""
anchor = "    ordersQuery = ordersQuery.onSnapshot((snapshot) => {"
assert s.count(anchor) == 1
s = s.replace(anchor, helper + "\n" + anchor)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('5. order arrival')

# ============ 6. dashboard.html: monetisation cleanup ============
p = 'dashboard.html'
s = io.open(p, encoding='utf-8').read()

# 6a. products premium block: remove unpayable price, soften heading
old_price = """                <div class="upgrade-cta-pricing">
                  <div class="upgrade-cta-price">
                    <span class="price">MXN $999</span>
                    <span class="period">/año</span>
                  </div>
                </div>
"""
assert s.count(old_price) == 1
s = s.replace(old_price, '')
s = s.replace('<h3>¿Necesitas una tienda premium?</h3>', '<h3>¿Quieres que lo armemos por ti?</h3>')

# 6b. delete the duplicate enterprise-upgrade-section (unpayable prices, duplicate of store-section CTA)
start = s.index('          <!-- Enterprise Upgrade CTA -->')
end = s.index('</section>', start)
s = s[:start] + s[end:]

# 6c. delete dead shells
shell_start = s.index('            <!-- Payment Access Subscription Status -->')
promo_end_marker = '<!-- Creation-first status workspace -->'
promo_end = s.index(promo_end_marker)
s = s[:shell_start] + s[promo_end:]
print('6. dashboard.html cleanup')

io.open(p, 'w', encoding='utf-8', newline='').write(s)

# ============ 7. css/dashboard/responsive.css: dead modal CSS ============
p = 'css/dashboard/responsive.css'
s = io.open(p, encoding='utf-8').read()
for rule in [
    """
  #payment-access-modal .payment-access-grid {
    grid-template-columns: 1fr;
  }

  #payment-access-modal .payment-access-card {
    padding: var(--space-6) var(--space-5);
  }
""",
    """
  #payment-access-modal .payment-access-price .amount {
    font-size: var(--text-3xl);
  }

  #payment-access-modal .payment-access-header h4 {
    font-size: var(--text-lg);
  }
""",
]:
    assert s.count(rule) == 1, rule[:60]
    s = s.replace(rule, '')
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('7. dead modal css removed')
