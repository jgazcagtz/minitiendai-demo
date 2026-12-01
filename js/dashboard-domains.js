(function initializeDashboardDomains(root) {
  'use strict';

  const RETURN_INTENT_KEY = 'minitiendai-domain-return-intent';
  const ACTIVE_POLL_MS = 15_000;
  const TERMINAL_STATES = new Set(['active', 'conflict', 'error', 'disconnected', 'expired']);
  const STATE_COPY = Object.freeze({
    es: Object.freeze({
      provisioning: ['Preparando dominio', 'Estamos registrando el dominio de forma segura.'],
      idle: ['Sin conectar', 'Agrega un dominio que ya posees para comenzar.'],
      ownership_required: ['Verifica la propiedad', 'Copia el registro de verificación en tu proveedor de DNS.'],
      dns_required: ['Configura DNS', 'Agrega únicamente los registros indicados abajo.'],
      propagating: ['Propagando DNS', 'La configuración fue detectada parcialmente. Volveremos a comprobarla.'],
      ssl_provisioning: ['Preparando SSL', 'DNS está listo y el certificado HTTPS se está aprovisionando.'],
      active: ['Dominio conectado', 'Tu tienda ya está disponible con HTTPS en este dominio.'],
      conflict: ['Dominio en uso', 'El dominio ya está asociado a otro proyecto o tienda.'],
      error: ['Requiere atención', 'Revisa los registros o intenta nuevamente.'],
      disconnecting: ['Desconectando', 'La ruta está desactivada mientras retiramos el dominio del proveedor.'],
      disconnected: ['Desconectado', 'La ruta personalizada fue desactivada.'],
      expired: ['Configuración vencida', 'La reserva venció después de 72 horas. Inicia una nueva conexión.']
    }),
    en: Object.freeze({
      provisioning: ['Preparing domain', 'We are securely registering this domain.'],
      idle: ['Not connected', 'Add a domain you already own to get started.'],
      ownership_required: ['Verify ownership', 'Copy the verification record to your DNS provider.'],
      dns_required: ['Configure DNS', 'Add only the DNS records shown below.'],
      propagating: ['DNS is propagating', 'Part of the configuration was detected. We will check again.'],
      ssl_provisioning: ['Preparing SSL', 'DNS is ready and the HTTPS certificate is being provisioned.'],
      active: ['Domain connected', 'Your store is now available over HTTPS on this domain.'],
      conflict: ['Domain in use', 'This domain is already assigned to another project or store.'],
      error: ['Needs attention', 'Review the records or try again.'],
      disconnecting: ['Disconnecting', 'Routing is disabled while we remove the provider assignment.'],
      disconnected: ['Disconnected', 'The custom route has been disabled.'],
      expired: ['Setup expired', 'The reservation expired after 72 hours. Start a new connection.']
    }),
    pt: Object.freeze({
      provisioning: ['Preparando domínio', 'Estamos registrando este domínio com segurança.'],
      idle: ['Não conectado', 'Adicione um domínio que você já possui para começar.'],
      ownership_required: ['Verifique a propriedade', 'Copie o registro de verificação para o seu provedor de DNS.'],
      dns_required: ['Configure o DNS', 'Adicione somente os registros DNS exibidos abaixo.'],
      propagating: ['DNS em propagação', 'Parte da configuração foi detectada. Verificaremos novamente.'],
      ssl_provisioning: ['Preparando SSL', 'O DNS está pronto e o certificado HTTPS está sendo provisionado.'],
      active: ['Domínio conectado', 'Sua loja já está disponível com HTTPS neste domínio.'],
      conflict: ['Domínio em uso', 'Este domínio já está associado a outro projeto ou loja.'],
      error: ['Requer atenção', 'Revise os registros ou tente novamente.'],
      disconnecting: ['Desconectando', 'A rota foi desativada enquanto removemos o domínio do provedor.'],
      disconnected: ['Desconectado', 'A rota personalizada foi desativada.'],
      expired: ['Configuração expirada', 'A reserva expirou após 72 horas. Inicie uma nova conexão.']
    })
  });

  const DOMAIN_COPY = Object.freeze({
    es: Object.freeze({
      eyebrow: 'Dominio personalizado · Premium', title: 'Centro de dominios', close: 'Cerrar',
      intro: 'Conecta un dominio que ya posees. MiniTienda configura la ruta, verificación y SSL — la conexión es una función de Premium.',
      publishGate: 'Publica tu tienda antes de conectar el dominio.', ownedTitle: 'Ya tengo un dominio',
      ownedDescription: 'Conserva tus nameservers y correo. Agrega únicamente los registros mostrados aquí para verificar y conectar el dominio.',
      domain: 'Dominio', dnsProvider: 'Proveedor DNS', otherProvider: 'Otro proveedor',
      includeWww: 'Conectar también www y redirigirlo al dominio principal', connect: 'Conectar dominio',
      refresh: 'Comprobar estado', disconnect: 'Desconectar', buyTitle: 'Necesito comprar un dominio',
      buyDescription: 'Compra directamente con Hostinger y vuelve para conectarlo. No necesitas contratar hosting adicional.',
      buyAction: 'Comprar en Hostinger — enlace afiliado', disclosure: 'Si compras mediante este enlace, MiniTienda puede recibir una comisión sin costo adicional para ti.',
      recordsEmpty: 'Los registros aparecerán aquí cuando Vercel los solicite.', recordPurpose: 'Registro requerido',
      recordName: 'Nombre', recordValue: 'Valor', copy: 'Copiar', update: 'Actualizar dominio',
      connectionsPaused: 'Las conexiones nuevas están pausadas. Aún puedes revisar o desconectar un dominio existente.'
    }),
    en: Object.freeze({
      eyebrow: 'Custom domain · Premium', title: 'Domain Center', close: 'Close',
      intro: 'Connect a domain you already own. MiniTienda configures routing, verification, and SSL — connecting is a Premium feature.',
      publishGate: 'Publish your store before connecting a domain.', ownedTitle: 'I already own a domain',
      ownedDescription: 'Keep your nameservers and email. Add only the records shown here to verify and connect the domain.',
      domain: 'Domain', dnsProvider: 'DNS provider', otherProvider: 'Other provider',
      includeWww: 'Also connect www and redirect it to the primary domain', connect: 'Connect domain',
      refresh: 'Check status', disconnect: 'Disconnect', buyTitle: 'I need to buy a domain',
      buyDescription: 'Buy directly from Hostinger, then return to connect it. You do not need an additional hosting plan.',
      buyAction: 'Buy at Hostinger - affiliate link', disclosure: 'If you purchase through this link, MiniTienda may earn a commission at no additional cost to you.',
      recordsEmpty: 'DNS records will appear here when Vercel requests them.', recordPurpose: 'Required record',
      recordName: 'Name', recordValue: 'Value', copy: 'Copy', update: 'Update domain',
      connectionsPaused: 'New connections are paused. You can still review or disconnect an existing domain.'
    }),
    pt: Object.freeze({
      eyebrow: 'Domínio personalizado · Premium', title: 'Central de domínios', close: 'Fechar',
      intro: 'Conecte um domínio que você já possui. A MiniTienda configura roteamento, verificação e SSL — a conexão é um recurso do Premium.',
      publishGate: 'Publique sua loja antes de conectar um domínio.', ownedTitle: 'Já tenho um domínio',
      ownedDescription: 'Mantenha seus nameservers e seu e-mail. Adicione somente os registros exibidos aqui para verificar e conectar o domínio.',
      domain: 'Domínio', dnsProvider: 'Provedor de DNS', otherProvider: 'Outro provedor',
      includeWww: 'Conectar também www e redirecionar para o domínio principal', connect: 'Conectar domínio',
      refresh: 'Verificar status', disconnect: 'Desconectar', buyTitle: 'Preciso comprar um domínio',
      buyDescription: 'Compre diretamente na Hostinger e volte para conectá-lo. Não é necessário contratar hospedagem adicional.',
      buyAction: 'Comprar na Hostinger — link de afiliado', disclosure: 'Se você comprar por este link, a MiniTienda poderá receber uma comissão sem custo adicional para você.',
      recordsEmpty: 'Os registros DNS aparecerão aqui quando forem solicitados pela Vercel.', recordPurpose: 'Registro obrigatório',
      recordName: 'Nome', recordValue: 'Valor', copy: 'Copiar', update: 'Atualizar domínio',
      connectionsPaused: 'Novas conexões estão pausadas. Você ainda pode revisar ou desconectar um domínio existente.'
    })
  });

  const REGISTRAR_GUIDES = Object.freeze({
    es: Object.freeze({
      hostinger: Object.freeze({
        title: 'Configura los registros en hPanel de Hostinger',
        steps: Object.freeze([
          'Abre Dominios, elige tu dominio y entra a DNS / Nameservers.',
          'Conserva tus nameservers y todos los registros de correo existentes.',
          'Agrega únicamente los registros TXT, A o CNAME que MiniTienda muestre arriba.',
          'Guarda los cambios, vuelve aquí y pulsa “Comprobar estado”.'
        ]),
        warning: 'No borres ni reemplaces registros MX, SPF, DKIM o DMARC. MiniTienda nunca necesita tu token de Hostinger.'
      }),
      other: Object.freeze({
        title: 'Configura los registros con tu proveedor DNS',
        steps: Object.freeze([
          'Abre la zona DNS del dominio con tu registrador o proveedor DNS.',
          'Conserva tus nameservers y todos los registros de correo existentes.',
          'Agrega únicamente los registros TXT, A o CNAME que MiniTienda muestre arriba.',
          'Guarda los cambios, vuelve aquí y pulsa “Comprobar estado”.'
        ]),
        warning: 'No borres ni reemplaces registros MX, SPF, DKIM o DMARC. MiniTienda solo necesita los registros mostrados.'
      })
    }),
    en: Object.freeze({
      hostinger: Object.freeze({
        title: 'Configure the records in Hostinger hPanel',
        steps: Object.freeze([
          'Open Domains, choose your domain, and go to DNS / Nameservers.',
          'Keep your nameservers and all existing email records unchanged.',
          'Add only the TXT, A, or CNAME records MiniTienda shows above.',
          'Save the changes, return here, and select “Check status”.'
        ]),
        warning: 'Do not delete or replace MX, SPF, DKIM, or DMARC records. MiniTienda never needs your Hostinger token.'
      }),
      other: Object.freeze({
        title: 'Configure the records with your DNS provider',
        steps: Object.freeze([
          'Open the domain DNS zone with your registrar or DNS provider.',
          'Keep your nameservers and all existing email records unchanged.',
          'Add only the TXT, A, or CNAME records MiniTienda shows above.',
          'Save the changes, return here, and select “Check status”.'
        ]),
        warning: 'Do not delete or replace MX, SPF, DKIM, or DMARC records. MiniTienda only needs the records shown.'
      })
    }),
    pt: Object.freeze({
      hostinger: Object.freeze({
        title: 'Configure os registros no hPanel da Hostinger',
        steps: Object.freeze([
          'Abra Domínios, escolha seu domínio e acesse DNS / Nameservers.',
          'Mantenha seus nameservers e todos os registros de e-mail existentes.',
          'Adicione somente os registros TXT, A ou CNAME exibidos acima pela MiniTienda.',
          'Salve as alterações, volte aqui e selecione “Verificar status”.'
        ]),
        warning: 'Não exclua nem substitua registros MX, SPF, DKIM ou DMARC. A MiniTienda nunca precisa do seu token da Hostinger.'
      }),
      other: Object.freeze({
        title: 'Configure os registros no seu provedor DNS',
        steps: Object.freeze([
          'Abra a zona DNS do domínio no registrador ou provedor DNS.',
          'Mantenha seus nameservers e todos os registros de e-mail existentes.',
          'Adicione somente os registros TXT, A ou CNAME exibidos acima pela MiniTienda.',
          'Salve as alterações, volte aqui e selecione “Verificar status”.'
        ]),
        warning: 'Não exclua nem substitua registros MX, SPF, DKIM ou DMARC. A MiniTienda só precisa dos registros exibidos.'
      })
    })
  });

  let pollingTimer = null;
  let targetStore = null;
  let currentConnection = null;
  let connectAttempt = null;
  let disconnectAttempt = null;
  const viewedDnsInstructions = new Set();

  function getStore() {
    if (targetStore?.id) return targetStore;
    if (typeof currentStore !== 'undefined' && currentStore?.id) return currentStore;
    return root.currentStore?.id ? root.currentStore : null;
  }

  function isFeatureEnabled() {
    return root.MiniTiendaFeatureFlags?.isEnabled?.('customDomains') === true;
  }

  function hasExistingConnection(store = getStore()) {
    if (!store) return false;
    if (store.customDomain || store.customDomainPending) return true;
    return Boolean(store.customDomainStatus && !['disconnected', 'expired'].includes(store.customDomainStatus));
  }

  function syncFeatureSurfaces(store = getStore()) {
    const connected = hasExistingConnection(store);
    const visible = isFeatureEnabled() || connected;
    root.document?.querySelectorAll?.('[data-custom-domains-surface]').forEach(element => {
      element.hidden = !visible;
    });
    // W3: connecting a domain is a Premium capability. Existing connections
    // keep their full management UI regardless of plan state. The check is
    // the always-loaded js/premium-plan.js (expiry included, fail-closed).
    const premium = Boolean(store && root.MiniTiendAIPremiumUi?.isPremium?.(store));
    const gate = root.document?.getElementById?.('domain-premium-gate');
    if (gate) {
      gate.hidden = !visible || premium || connected;
      // The CTA is wired through data-action delegation in the markup
      // (navigateToSection → premium); nothing to bind here.
    }
    // A free store sees the paywall instead of a launcher whose every action
    // would answer 403 — same surfaces, honest entry point.
    root.document?.querySelectorAll?.('[data-custom-domains-surface]').forEach(element => {
      if (gate && !gate.hidden) element.hidden = true;
    });
  }

  function consumeReturnIntent() {
    try {
      const raw = root.sessionStorage?.getItem(RETURN_INTENT_KEY);
      if (!raw) return null;
      const intent = JSON.parse(raw);
      const createdAt = Date.parse(intent?.createdAt || '');
      if (!intent?.storeId || !Number.isFinite(createdAt) || Date.now() - createdAt > 7 * 24 * 60 * 60 * 1000) {
        root.sessionStorage?.removeItem(RETURN_INTENT_KEY);
        return null;
      }
      const stores = typeof allBusinesses !== 'undefined' && Array.isArray(allBusinesses)
        ? allBusinesses
        : (Array.isArray(root.allBusinesses) ? root.allBusinesses : []);
      const store = stores.find(candidate => candidate?.id === intent.storeId) || null;
      if (store) root.sessionStorage?.removeItem(RETURN_INTENT_KEY);
      return store;
    } catch {
      return null;
    }
  }

  function isAffiliateApproved() {
    if (root.__MINITIENDA_HOSTINGER_AFFILIATE_APPROVED__ === false) return false;
    const configured = root.document?.documentElement?.dataset?.hostingerAffiliateApproved;
    return configured === 'true' && root.MiniTiendAffiliate?.isHostingerAffiliateReady?.() === true;
  }

  function currentLocale() {
    const configured = String(root.I18N?.currentLanguage || root.document?.documentElement?.lang || 'es').toLowerCase().split('-')[0];
    return Object.hasOwn(DOMAIN_COPY, configured) ? configured : 'es';
  }

  function domainCopy(key) {
    return DOMAIN_COPY[currentLocale()]?.[key] || DOMAIN_COPY.es[key] || key;
  }

  function registrarGuide(provider = 'other') {
    const locale = currentLocale();
    const guideKey = provider === 'hostinger' ? 'hostinger' : 'other';
    return REGISTRAR_GUIDES[locale]?.[guideKey] || REGISTRAR_GUIDES.es[guideKey];
  }

  function normalizeHostname(value) {
    const raw = String(value || '').trim().toLowerCase().replace(/\.$/, '');
    if (!raw || raw.length > 253 || /[\s/:?#@]/.test(raw)) return '';
    let hostname;
    try {
      hostname = new URL(`https://${raw}`).hostname.toLowerCase().replace(/\.$/, '');
    } catch {
      return '';
    }
    if (hostname !== raw && !raw.includes('xn--')) return hostname;
    const labels = hostname.split('.');
    if (labels.length < 2 || labels.some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
      return '';
    }
    if (hostname === 'minitiendai.com' || hostname.endsWith('.minitiendai.com') || hostname.endsWith('.vercel.app')) {
      return '';
    }
    return hostname;
  }

  function stateCopy(status) {
    const localized = STATE_COPY[currentLocale()] || STATE_COPY.es;
    return localized[status] || localized.error;
  }

  function emitProductEvent(event, detail = {}) {
    root.dispatchEvent?.(new CustomEvent('minitiendai:product-event', {
      detail: { event, ...detail }
    }));
  }

  function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function ensureDomainCenterModal() {
    const existing = document.getElementById('domain-center-modal');
    if (existing?.dataset.locale === currentLocale()) return existing;
    existing?.remove();

    const modal = document.createElement('div');
    modal.id = 'domain-center-modal';
    modal.className = 'modal hidden';
    modal.dataset.locale = currentLocale();
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'domain-center-title');
    modal.innerHTML = `
      <div class="modal-content domain-center-modal-content">
        <div class="modal-header">
          <div>
            <span class="status-eyebrow">${domainCopy('eyebrow')}</span>
            <h2 id="domain-center-title">${domainCopy('title')}</h2>
          </div>
          <button type="button" class="close-modal" data-modal-close aria-label="${domainCopy('close')}">&times;</button>
        </div>
        <div class="modal-body">
          <div class="domain-center-intro">
            <p>${domainCopy('intro')}</p>
            <p id="domain-publish-gate" class="domain-gate-note" role="status" hidden>${domainCopy('publishGate')}</p>
          </div>
          <div class="domain-center-grid">
            <section class="domain-center-card" aria-labelledby="domain-owned-title">
              <div>
                <h3 id="domain-owned-title">${domainCopy('ownedTitle')}</h3>
                <p>${domainCopy('ownedDescription')}</p>
              </div>
              <form id="domain-connect-form" class="domain-connect-form">
                <div class="domain-form-row">
                  <label class="domain-form-field" for="domain-hostname">
                    <span>${domainCopy('domain')}</span>
                    <input id="domain-hostname" name="hostname" type="text" inputmode="url" autocomplete="url" placeholder="mitienda.mx" maxlength="253" required>
                  </label>
                  <label class="domain-form-field" for="domain-registrar">
                    <span>${domainCopy('dnsProvider')}</span>
                    <select id="domain-registrar" name="registrar">
                      <option value="hostinger">Hostinger</option>
                      <option value="other">${domainCopy('otherProvider')}</option>
                    </select>
                  </label>
                </div>
                <label class="domain-www-option" for="domain-include-www">
                  <input id="domain-include-www" type="checkbox" checked>
                  <span>${domainCopy('includeWww')}</span>
                </label>
                <button id="domain-connect-submit" class="btn btn-primary" type="submit">${domainCopy('connect')}</button>
              </form>
              <section id="domain-status-panel" class="domain-status-panel" data-status="idle" aria-live="polite">
                <h3 id="domain-status-title">${stateCopy('idle')[0]}</h3>
                <p id="domain-status-description">${stateCopy('idle')[1]}</p>
                <a id="domain-status-hostname" class="domain-status-hostname" target="_blank" rel="noopener noreferrer"></a>
              </section>
              <div id="domain-dns-records" class="domain-records"></div>
              <section id="domain-registrar-guide" class="domain-registrar-guide" aria-labelledby="domain-registrar-guide-title">
                <h4 id="domain-registrar-guide-title"></h4>
                <ol id="domain-registrar-guide-steps"></ol>
                <p id="domain-registrar-guide-warning"></p>
              </section>
              <div class="domain-center-actions">
                <button id="domain-refresh-status" class="btn btn-outline" type="button" hidden>${domainCopy('refresh')}</button>
                <button id="domain-disconnect" class="btn btn-outline" type="button" hidden>${domainCopy('disconnect')}</button>
              </div>
            </section>
            <aside id="domain-affiliate-card" class="domain-center-card domain-affiliate-card" aria-labelledby="domain-buy-title" hidden>
              <div>
                <h3 id="domain-buy-title">${domainCopy('buyTitle')}</h3>
                <p>${domainCopy('buyDescription')}</p>
              </div>
              <a id="hostinger-affiliate-link" class="btn btn-primary" target="_blank" rel="sponsored noopener noreferrer"
                data-dashboard-affiliate-link data-affiliate-partner="hostinger" data-affiliate-placement="domain_center">${domainCopy('buyAction')}</a>
              <p class="domain-affiliate-disclosure">${domainCopy('disclosure')}</p>
            </aside>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);
    renderRegistrarGuide();
    return modal;
  }

  function clearPolling() {
    if (pollingTimer) root.clearTimeout(pollingTimer);
    pollingTimer = null;
  }

  function renderRecords(records = []) {
    const list = document.getElementById('domain-dns-records');
    if (!list) return;
    list.textContent = '';
    if (!Array.isArray(records) || records.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'domain-records-empty';
      empty.textContent = domainCopy('recordsEmpty');
      list.appendChild(empty);
      return;
    }

    records.forEach((record, index) => {
      const item = document.createElement('article');
      item.className = 'domain-record';

      const summary = document.createElement('div');
      summary.className = 'domain-record-summary';
      const type = document.createElement('strong');
      type.textContent = String(record.type || 'DNS').toUpperCase();
      const purpose = document.createElement('span');
      purpose.textContent = record.purpose === 'ownership'
        ? stateCopy('ownership_required')[0]
        : domainCopy('recordPurpose');
      summary.append(type, purpose);

      const fields = document.createElement('dl');
      fields.className = 'domain-record-fields';
      [[domainCopy('recordName'), record.name], [domainCopy('recordValue'), record.value]].forEach(([label, value]) => {
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        const code = document.createElement('code');
        code.textContent = String(value || '');
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'btn btn-outline btn-small';
        copy.dataset.copyDomainRecord = String(index);
        copy.dataset.copyValue = String(value || '');
        copy.textContent = domainCopy('copy');
        description.append(code, copy);
        fields.append(term, description);
      });
      item.append(summary, fields);
      list.appendChild(item);
    });
  }

  function renderRegistrarGuide() {
    const provider = document.getElementById('domain-registrar')?.value || 'other';
    const guide = registrarGuide(provider);
    setText('domain-registrar-guide-title', guide.title);
    setText('domain-registrar-guide-warning', guide.warning);
    const steps = document.getElementById('domain-registrar-guide-steps');
    if (!steps) return;
    steps.textContent = '';
    guide.steps.forEach(value => {
      const item = document.createElement('li');
      item.textContent = value;
      steps.appendChild(item);
    });
  }

  function renderConnection(domain) {
    currentConnection = domain || null;
    const status = domain?.status || 'idle';
    const [title, description] = stateCopy(status);
    const panel = document.getElementById('domain-status-panel');
    if (panel) panel.dataset.status = status;
    setText('domain-status-title', title);
    setText('domain-status-description', description);
    const hostnameLink = document.getElementById('domain-status-hostname');
    if (hostnameLink) {
      hostnameLink.textContent = domain?.hostname ? `https://${domain.hostname}` : '';
      if (domain?.hostname && status === 'active') hostnameLink.href = `https://${domain.hostname}/`;
      else hostnameLink.removeAttribute('href');
    }
    renderRecords(domain?.records);
    if (domain?.hostname && Array.isArray(domain.records) && domain.records.length > 0 && !viewedDnsInstructions.has(domain.hostname)) {
      viewedDnsInstructions.add(domain.hostname);
      emitProductEvent('dns_instructions_viewed', { storeId: domain.storeId || getStore()?.id || null });
    }

    const refresh = document.getElementById('domain-refresh-status');
    const disconnect = document.getElementById('domain-disconnect');
    const connect = document.getElementById('domain-connect-submit');
    const hostnameInput = document.getElementById('domain-hostname');
    const includeWww = document.getElementById('domain-include-www');
    const connectionLocked = Boolean(domain?.hostname && !['disconnected', 'expired'].includes(status));
    if (hostnameInput) hostnameInput.value = domain?.hostname || '';
    if (hostnameInput) hostnameInput.readOnly = connectionLocked;
    if (includeWww && domain && Object.hasOwn(domain, 'includeWww')) includeWww.checked = domain.includeWww !== false;
    if (includeWww) includeWww.disabled = connectionLocked;
    if (refresh) refresh.hidden = !domain?.hostname || status === 'disconnected';
    if (disconnect) disconnect.hidden = !domain?.hostname || status === 'disconnected';
    if (connect) connect.textContent = domain?.hostname && status !== 'disconnected' ? domainCopy('update') : domainCopy('connect');

    if (domain?.hostname && status === 'active' && targetStore) {
      targetStore.customDomain = domain.hostname;
      targetStore.customDomainStatus = 'active';
    }
  }

  function scheduleStatusPoll() {
    clearPolling();
    if (!currentConnection?.hostname || TERMINAL_STATES.has(currentConnection.status)) return;
    pollingTimer = root.setTimeout(async () => {
      await refreshDomainStatus({ silent: true });
      scheduleStatusPoll();
    }, ACTIVE_POLL_MS);
  }

  async function refreshDomainStatus(options = {}) {
    const store = getStore();
    if (!store?.id || !root.StoreApi?.get) return null;
    const button = document.getElementById('domain-refresh-status');
    if (button && !options.silent) button.disabled = true;
    try {
      const result = await root.StoreApi.get(`/api/domains/status?storeId=${encodeURIComponent(store.id)}`);
      renderConnection(result.domain || null);
      if (!options.silent) root.showNotification?.('Estado del dominio actualizado.', 'success');
      scheduleStatusPoll();
      return result.domain || null;
    } catch (error) {
      if (error.code === 'domain_not_found') {
        renderConnection(null);
        return null;
      }
      if (!options.silent) root.showNotification?.(error.message, 'error');
      return null;
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function handleConnect(event) {
    event.preventDefault();
    if (!isFeatureEnabled()) {
      root.showNotification?.(domainCopy('connectionsPaused'), 'info');
      return;
    }
    const store = getStore();
    const input = document.getElementById('domain-hostname');
    const hostname = normalizeHostname(input?.value);
    if (!store?.id || !hostname) {
      root.showNotification?.('Escribe un dominio válido, por ejemplo mitienda.mx.', 'warning');
      input?.focus();
      return;
    }
    const submit = document.getElementById('domain-connect-submit');
    if (submit) submit.disabled = true;
    if (connectAttempt?.hostname !== hostname) {
      connectAttempt = {
        hostname,
        key: root.crypto?.randomUUID?.() || `${Date.now()}-${store.id}`
      };
    }
    try {
      const result = await root.StoreApi.authenticatedRequest('/api/domains/connect', {
        body: {
          storeId: store.id,
          hostname,
          includeWww: document.getElementById('domain-include-www')?.checked === true,
          idempotencyKey: connectAttempt.key
        }
      });
      connectAttempt = null;
      renderConnection(result.domain);
      if (result.domain?.status === 'conflict' || result.domain?.status === 'error') {
        root.showNotification?.(
          result.domain.status === 'conflict'
            ? 'El dominio ya esta conectado a otro proyecto o tienda.'
            : 'No pudimos preparar el dominio. Revisa el estado e intentalo de nuevo.',
          result.domain.status === 'conflict' ? 'warning' : 'error'
        );
      } else {
        root.showNotification?.('Dominio agregado. Sigue los registros DNS indicados.', 'success');
      }
      scheduleStatusPoll();
    } catch (error) {
      // Keep the key after an ambiguous network failure so a retry cannot
      // duplicate the provider mutation. A server response closes the attempt.
      if (Number.isInteger(error.status)) connectAttempt = null;
      root.showNotification?.(error.message, error.code === 'domain_conflict' ? 'warning' : 'error');
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  async function handleDisconnect() {
    const store = getStore();
    if (!store?.id || !currentConnection?.hostname) return;
    if (!root.confirm?.(`Desconectar ${currentConnection.hostname}? La URL gratuita seguirá funcionando.`)) return;
    const button = document.getElementById('domain-disconnect');
    if (button) button.disabled = true;
    if (disconnectAttempt?.hostname !== currentConnection.hostname) {
      disconnectAttempt = {
        hostname: currentConnection.hostname,
        key: root.crypto?.randomUUID?.() || `${Date.now()}-${store.id}-disconnect`
      };
    }
    try {
      const result = await root.StoreApi.remove('/api/domains/connect', {
        storeId: store.id,
        hostname: currentConnection.hostname,
        idempotencyKey: disconnectAttempt.key
      });
      renderConnection(result.domain || { status: 'disconnected' });
      if (targetStore) {
        targetStore.customDomain = '';
        targetStore.customDomainStatus = 'disconnected';
      }
      root.showNotification?.('Dominio desconectado. Tu URL gratuita sigue activa.', 'success');
      disconnectAttempt = null;
      clearPolling();
    } catch (error) {
      root.showNotification?.(error.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function configureAffiliateButton() {
    const link = document.getElementById('hostinger-affiliate-link');
    const card = document.getElementById('domain-affiliate-card');
    if (!link) return;
    const approved = isFeatureEnabled() && isAffiliateApproved();
    if (card) card.hidden = !approved;
    if (approved) {
      link.href = root.MiniTiendAffiliate.HOSTINGER_AFFILIATE_URL;
      link.removeAttribute('aria-disabled');
      link.removeAttribute('tabindex');
      link.dataset.approved = 'true';
    } else {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
      link.setAttribute('tabindex', '-1');
      link.dataset.approved = 'false';
    }
  }

  function bindControls() {
    const modal = document.getElementById('domain-center-modal');
    if (!modal || modal.dataset.bound === 'true') return;
    const form = document.getElementById('domain-connect-form');
    form?.addEventListener('submit', handleConnect);
    document.getElementById('domain-refresh-status')?.addEventListener('click', () => refreshDomainStatus());
    document.getElementById('domain-disconnect')?.addEventListener('click', handleDisconnect);
    document.getElementById('domain-registrar')?.addEventListener('change', renderRegistrarGuide);
    modal.querySelector('[data-modal-close]')?.addEventListener('click', () => {
      clearPolling();
      root.closeModal?.(modal);
    });
    document.getElementById('domain-dns-records')?.addEventListener('click', async event => {
      const button = event.target.closest('[data-copy-domain-record]');
      if (!button) return;
      await root.navigator?.clipboard?.writeText?.(button.dataset.copyValue || '');
      root.showNotification?.('Registro copiado.', 'success');
    });
    modal.dataset.bound = 'true';
  }

  async function showDomainCenter() {
    targetStore = consumeReturnIntent()
      || (typeof currentStore !== 'undefined' && currentStore ? currentStore : root.currentStore || null);
    if (!isFeatureEnabled() && !hasExistingConnection(targetStore)) {
      root.showNotification?.('La conexión de dominios todavía no está habilitada.', 'info');
      return;
    }
    ensureDomainCenterModal();
    if (!targetStore?.id) {
      root.showNotification?.('Selecciona una tienda antes de conectar un dominio.', 'warning');
      return;
    }
    const published = root.MiniTiendAIStorePublication?.isStorePublished?.(targetStore) === true;
    const submit = document.getElementById('domain-connect-submit');
    const connectForm = document.getElementById('domain-connect-form');
    const publishGate = document.getElementById('domain-publish-gate');
    const canConnect = isFeatureEnabled();
    if (connectForm) connectForm.hidden = !canConnect;
    if (submit) submit.disabled = !published || !canConnect;
    if (publishGate) {
      publishGate.textContent = canConnect ? domainCopy('publishGate') : domainCopy('connectionsPaused');
      publishGate.hidden = canConnect && published;
    }
    connectAttempt = null;
    configureAffiliateButton();
    bindControls();
    renderConnection(targetStore.customDomain ? {
      hostname: targetStore.customDomain,
      status: targetStore.customDomainStatus || 'active',
      records: []
    } : null);
    root.openModal?.('domain-center-modal', { initialFocus: published ? '#domain-hostname' : '.close-modal' });
    await refreshDomainStatus({ silent: true });
  }

  root.MiniTiendaDomains = Object.freeze({
    get HOSTINGER_AFFILIATE_URL() {
      return root.MiniTiendAffiliate?.HOSTINGER_AFFILIATE_URL || '';
    },
    normalizeHostname,
    registrarGuide,
    refreshDomainStatus,
    showDomainCenter,
    syncFeatureSurfaces,
    stateCopy
  });
  root.showDomainCenter = showDomainCenter;
  root.showDomainPurchaseModal = showDomainCenter;
  syncFeatureSurfaces();
})(window);
