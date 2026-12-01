// Merchant reports come from the authenticated, date-bounded server query.
(function initializeDashboardAnalytics(root) {
  'use strict';
  let requestSequence = 0;
  let latestReport = null;
  const copy = {
    es: { from: 'Desde', to: 'Hasta', zone: 'Zona horaria de pedidos', load: 'Ver informe', loading: 'Cargando el periodo completo…', failed: 'No se pudo cargar el informe. Intenta de nuevo.', views: 'Visitas del periodo (UTC)', orders: 'Pedidos del periodo', completed: 'Valor de pedidos completados', average: 'Promedio de pedidos completados', chart: 'Pedidos por día', top: 'Productos en pedidos completados', recent: 'Pedidos recientes del periodo', paid: 'Ingresos cobrados: no disponibles; los pedidos no verifican pagos.', paidVerified: 'Ingresos cobrados (verificados por webhook):', coverage: 'La medición de visitas es parcial o desconocida. Los datos anteriores no se reconstruyen.', legacy: 'Pedidos sin fecha comparable', archive: 'Incluye pedidos archivados. Los pedidos eliminados no están disponibles.', empty: 'Sin datos en este periodo.',
      insightsFunnel: 'Funnel 30 días', insightsPaid: 'pagados', insightsCompleted: 'completados', insightsCancelled: 'cancelados',
      insightsLedger: 'Ingreso verificado por ledger', insightsOrders: 'Ingreso en pedidos (sin verificar)', insightsChannels: 'Ingreso por canal',
      insightsStar: 'Producto estrella', insightsCohorts: 'Compradores (cohortas)', insightsRepeat: 'recurrentes', locale: 'es-MX',
      statuses: { pending: 'Pendientes', processing: 'En proceso', completed: 'Completados', delivered: 'Entregados', cancelled: 'Cancelados', other: 'Otros' } },
    en: { from: 'From', to: 'To', zone: 'Order time zone', load: 'View report', loading: 'Loading the complete period…', failed: 'Could not load the report. Try again.', views: 'Period views (UTC)', orders: 'Period orders', completed: 'Completed order value', average: 'Average completed order value', chart: 'Orders by day', top: 'Products in completed orders', recent: 'Recent orders in this period', paid: 'Paid revenue: unavailable; orders do not verify payment.', paidVerified: 'Paid revenue (webhook-verified):', coverage: 'View measurement is partial or unknown. Earlier history cannot be reconstructed.', legacy: 'Orders without a comparable date', archive: 'Includes archived orders. Deleted orders are unavailable.', empty: 'No data in this period.',
      insightsFunnel: '30-day funnel', insightsPaid: 'paid', insightsCompleted: 'completed', insightsCancelled: 'cancelled',
      insightsLedger: 'Ledger-verified revenue', insightsOrders: 'Order value (unverified)', insightsChannels: 'Revenue by channel',
      insightsStar: 'Star product', insightsCohorts: 'Buyers (cohorts)', insightsRepeat: 'repeat', locale: 'en-US',
      statuses: { pending: 'Pending', processing: 'Processing', completed: 'Completed', delivered: 'Delivered', cancelled: 'Cancelled', other: 'Other' } },
    pt: { from: 'De', to: 'Até', zone: 'Fuso horário dos pedidos', load: 'Ver relatório', loading: 'Carregando o período completo…', failed: 'Não foi possível carregar o relatório. Tente novamente.', views: 'Visitas do período (UTC)', orders: 'Pedidos do período', completed: 'Valor dos pedidos concluídos', average: 'Média dos pedidos concluídos', chart: 'Pedidos por dia', top: 'Produtos em pedidos concluídos', recent: 'Pedidos recentes do período', paid: 'Receita recebida: indisponível; os pedidos não confirmam pagamentos.', paidVerified: 'Receita recebida (verificada por webhook):', coverage: 'A medição de visitas é parcial ou desconhecida. O histórico anterior não pode ser reconstruído.', legacy: 'Pedidos sem data comparável', archive: 'Inclui pedidos arquivados. Pedidos excluídos não estão disponíveis.', empty: 'Sem dados neste período.',
      insightsFunnel: 'Funil 30 dias', insightsPaid: 'pagos', insightsCompleted: 'concluídos', insightsCancelled: 'cancelados',
      insightsLedger: 'Receita verificada por ledger', insightsOrders: 'Valor em pedidos (não verificado)', insightsChannels: 'Receita por canal',
      insightsStar: 'Produto destaque', insightsCohorts: 'Compradores (coortes)', insightsRepeat: 'recorrentes', locale: 'pt-BR',
      statuses: { pending: 'Pendentes', processing: 'Em andamento', completed: 'Concluídos', delivered: 'Entregues', cancelled: 'Cancelados', other: 'Outros' } }
  };
  function locale() { return String(root.currentLanguage || document.documentElement.lang || 'es').slice(0, 2); }
  function labels() { return copy[locale()] || copy.es; }
  function escape(value) { return String(value ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]); }
  function displayMoney(value) { return value === null ? '—' : Number(value).toLocaleString(locale(), { style: 'currency', currency: root.currentStore?.currency || 'MXN' }); }
  function ensureControls() {
    let form = document.getElementById('analytics-period-form');
    if (form) return form;
    const section = document.getElementById('analytics-section');
    if (!section) return null;
    const c = labels();
    const now = new Date();
    const end = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const start = new Date(Date.parse(end) - 29 * 86400000).toISOString().slice(0, 10);
    form = document.createElement('form');
    form.id = 'analytics-period-form';
    form.className = 'analytics-card';
    form.innerHTML = `<div class="form-row"><div class="form-group"><label for="analytics-period-start">${c.from}</label><input id="analytics-period-start" type="date" required value="${start}"></div><div class="form-group"><label for="analytics-period-end">${c.to}</label><input id="analytics-period-end" type="date" required value="${end}"></div><div class="form-group"><label for="analytics-period-zone">${c.zone}</label><input id="analytics-period-zone" required value="${escape(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}"></div></div><button class="btn btn-primary" type="submit">${c.load}</button><p id="analytics-report-status" role="status" aria-live="polite"></p><p id="analytics-report-coverage"></p><p id="analytics-status-counts"></p>`;
    section.querySelector('.section-header').after(form);
    form.addEventListener('submit', event => { event.preventDefault(); loadAnalytics(); });
    return form;
  }
  function clearReport() {
    latestReport = null;
    ['analytics-total-views', 'analytics-total-orders', 'analytics-total-revenue', 'analytics-avg-order'].forEach(id => {
      const element = document.getElementById(id); if (element) element.textContent = '—';
    });
    ['analytics-bar-chart', 'analytics-top-products', 'analytics-recent-activity', 'analytics-report-coverage', 'analytics-status-counts'].forEach(id => {
      const element = document.getElementById(id); if (element) element.textContent = '';
    });
  }
  async function loadAnalytics() {
    const sequence = ++requestSequence;
    const form = ensureControls();
    clearReport();
    if (!form || !root.currentStore?.id) return;
    const storeId = root.currentStore.id;
    const status = document.getElementById('analytics-report-status');
    status.textContent = labels().loading;
    const query = new URLSearchParams({ storeId, start: document.getElementById('analytics-period-start').value,
      end: document.getElementById('analytics-period-end').value, timeZone: document.getElementById('analytics-period-zone').value });
    void loadPremiumInsights(storeId, sequence);
    try {
      const result = await root.StoreApi.authenticatedRequest(`/api/stores/report?${query}`, { method: 'GET' });
      if (sequence !== requestSequence || root.currentStore?.id !== storeId) return;
      if (result.report?.complete !== true) throw new Error(labels().failed);
      latestReport = result.report;
      renderAnalytics(latestReport);
      status.textContent = `${latestReport.range.start} – ${latestReport.range.end} · ${latestReport.range.timeZone}`;
    } catch (error) {
      if (sequence !== requestSequence || root.currentStore?.id !== storeId) return;
      status.textContent = error.message || labels().failed;
    }
  }

  // W11 (premium): insights card from Firestore truth (orders + payment
  // ledger). The gate is server-side — a free store's request answers 403 and
  // the paywall card shows instead; the client never decides premium here.
  async function loadPremiumInsights(storeId, sequence) {
    const card = document.getElementById('analytics-insights-card');
    const paywall = document.getElementById('analytics-insights-paywall');
    const body = document.getElementById('analytics-insights-body');
    if (!card || !paywall || !body) return;
    try {
      const result = await root.StoreApi.authenticatedRequest(`/api/stores/insights?storeId=${encodeURIComponent(storeId)}`, { method: 'GET' });
      if (sequence !== requestSequence) return;
      const insights = result?.insights;
      if (!insights) throw new Error('no data');
      card.hidden = false;
      paywall.hidden = true;
      const money = (value) => new Intl.NumberFormat(labels().locale || 'es-MX', { style: 'currency', currency: insights.revenue.currency || 'MXN', maximumFractionDigits: 2 }).format(Number(value) || 0);
      const channels = Object.entries(insights.revenue.byChannel || {})
        .sort((a, b) => b[1] - a[1])
        .map(([channel, value]) => `<li>${escape(channel)}: ${money(value)}</li>`).join('');
      body.innerHTML = [
        `<p><strong>${labels().insightsFunnel}:</strong> ${insights.funnel.orders} → ${insights.funnel.paid} ${labels().insightsPaid} · ${insights.funnel.completed} ${labels().insightsCompleted} · ${insights.funnel.cancelled} ${labels().insightsCancelled}</p>`,
        `<p><strong>${labels().insightsLedger}:</strong> ${money(insights.revenue.paidRevenueMinor / 100)} · <strong>${labels().insightsOrders}:</strong> ${money(insights.revenue.orderRevenue)}</p>`,
        channels ? `<p><strong>${labels().insightsChannels}:</strong></p><ul>${channels}</ul>` : '',
        insights.starProduct ? `<p><strong>${labels().insightsStar}:</strong> ${escape(insights.starProduct)}</p>` : '',
        `<p><strong>${labels().insightsCohorts}:</strong> ${insights.cohorts.buyers} · ${labels().insightsRepeat}: ${insights.cohorts.repeatBuyers} (${insights.cohorts.repeatRate}%)</p>`
      ].join('');
    } catch (error) {
      if (sequence !== requestSequence) return;
      card.hidden = true;
      const premiumRequired = error?.code === 'premium_required';
      paywall.hidden = !premiumRequired;
      if (!premiumRequired && body) body.innerHTML = '';
    }
  }
  function renderAnalytics(report) {
    const c = labels();
    function metric(id, value, label) {
      const element = document.getElementById(id);
      if (element) { element.textContent = value; if (element.nextElementSibling) element.nextElementSibling.textContent = label; }
    }
    metric('analytics-total-views', report.views.coverage === 'unknown' ? '—' : `${report.views.count}${report.views.coverage === 'partial' ? '+' : ''}`, c.views);
    metric('analytics-total-orders', String(report.totalOrders), c.orders);
    metric('analytics-total-revenue', displayMoney(report.completedOrderValue), c.completed);
    metric('analytics-avg-order', displayMoney(report.averageCompletedOrderValue), c.average);
    // paidRevenue truth (2026-11): only webhook-verified ledgers flip the
    // copy; anything else stays the honest "orders do not verify payment".
    const paidLine = report.paidRevenueStatus === 'verified_ledgers' && report.paidRevenue !== null
      ? `${c.paidVerified} ${displayMoney(report.paidRevenue)}${report.paidRevenueOrderCount ? ` (${report.paidRevenueOrderCount})` : ''}${Object.keys(report.paidRevenueByCurrency || {}).length > 1 ? ' +' : ''}`
      : c.paid;
    document.getElementById('analytics-report-coverage').textContent = `${paidLine} ${report.views.coverage !== 'complete' ? c.coverage : ''} ${c.legacy}: ${report.coverage.ordersWithoutComparableDate}. ${c.archive}`;
    document.getElementById('analytics-status-counts').textContent = Object.entries(report.statuses).map(([key, count]) => `${c.statuses[key] || key}: ${count}`).join(' · ');
    document.querySelector('#analytics-chart-card h3').textContent = c.chart;
    document.querySelector('#analytics-top-products-card h3').textContent = c.top;
    document.querySelector('#analytics-recent-activity-card h3').textContent = c.recent;
    const max = Math.max(1, ...report.dailyOrders.map(day => day.orders));
    document.getElementById('analytics-bar-chart').innerHTML = `<div class="analytics-chart-bars" style="overflow-x:auto">${report.dailyOrders.map(day => `<div class="analytics-bar-col" style="min-width:36px"><span class="analytics-bar-value">${day.orders}</span><div class="analytics-bar" style="height:${Math.max(4, day.orders / max * 100)}%" title="${day.date}: ${day.orders}"></div><span class="analytics-bar-label">${day.date.slice(5)}</span></div>`).join('')}</div>`;
    document.getElementById('analytics-top-products').innerHTML = report.topProducts.length ? `<ol>${report.topProducts.map(item => `<li>${escape(item.name)} · ${item.quantity} · ${displayMoney(item.orderValue)}</li>`).join('')}</ol>` : `<p>${c.empty}</p>`;
    document.getElementById('analytics-recent-activity').innerHTML = report.recentOrders.length ? `<ul>${report.recentOrders.map(order => `<li>${escape(order.orderNumber || order.id)} · ${escape(c.statuses[order.status] || order.status)} · ${displayMoney(order.total)}</li>`).join('')}</ul>` : `<p>${c.empty}</p>`;
  }
  root.loadAnalytics = loadAnalytics;
  root.renderAnalytics = renderAnalytics;
})(window);
