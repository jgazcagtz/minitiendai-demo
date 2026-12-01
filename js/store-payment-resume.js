(function (root) {
  'use strict';

  const copy = {
    es: { title: 'Retoma tu compra anterior', description: 'Continúa con los productos, datos y entrega del intento original. Los cambios de tu carrito se conservan para otro pedido.', resume: 'Retomar pago', continue: 'Continuar al pago seguro', loading: 'Consultando el pedido…', receipt: 'Pedido registrado: ', pending: 'El pago todavía no está confirmado.', retry: 'El pedido sigue guardado. Reintenta para consultar el mismo pago.', unavailable: 'No pudimos recuperar el pago. Conservamos el intento original para reintentar.', processed: 'Este pago ya fue procesado. Consulta el pedido para verificar su estado.', terminal: 'Este intento terminó. Puedes iniciar otro pedido.', newOrder: 'Iniciar otro pedido', track: 'Consultar pedido', blocked: 'Permite abrir una nueva ventana y vuelve a continuar al pago seguro.' },
    en: { title: 'Resume your earlier checkout', description: 'Continue with the original items, contact details, and delivery. Changes in your cart are kept for another order.', resume: 'Resume payment', continue: 'Continue to secure payment', loading: 'Checking the order…', receipt: 'Order registered: ', pending: 'Payment is not confirmed yet.', retry: 'The order is still saved. Retry to check the same payment.', unavailable: 'We could not recover the payment. The original attempt is saved so you can retry.', processed: 'This payment was already processed. Track the order to verify its status.', terminal: 'This attempt has ended. You can start another order.', newOrder: 'Start a new order', track: 'Track order', blocked: 'Allow a new window and continue to secure payment again.' },
    pt: { title: 'Retome sua compra anterior', description: 'Continue com os produtos, dados e entrega da tentativa original. As alterações do carrinho ficam salvas para outro pedido.', resume: 'Retomar pagamento', continue: 'Continuar para o pagamento seguro', loading: 'Consultando o pedido…', receipt: 'Pedido registrado: ', pending: 'O pagamento ainda não foi confirmado.', retry: 'O pedido continua salvo. Tente novamente para consultar o mesmo pagamento.', unavailable: 'Não foi possível recuperar o pagamento. A tentativa original está salva para tentar novamente.', processed: 'Este pagamento já foi processado. Consulte o pedido para verificar o status.', terminal: 'Esta tentativa terminou. Você pode iniciar outro pedido.', newOrder: 'Iniciar outro pedido', track: 'Consultar pedido', blocked: 'Permita abrir uma nova janela e continue para o pagamento seguro novamente.' }
  };
  let handoff = null;
  let busy = false;
  const element = id => document.getElementById(id);
  const text = key => (copy[root.StoreLocale?.getLocale?.()] || copy.es)[key];

  function readAttempt() {
    try {
      const storeId = String(root.storeData?.id
        || (typeof root.storeIdFromLocation === 'function' ? root.storeIdFromLocation() : '')
        || new URLSearchParams(root.location.search).get('id')
        || '');
      if (!storeId) return null;
      // Durable order state (C5): cart.js keeps the frozen attempt and its
      // idempotency key in localStorage so a hosted-payment return survives
      // the browser discarding the tab session.
      const saved = JSON.parse(localStorage.getItem(`ministore:payment-attempt:${storeId}`) || 'null');
      const payload = saved?.payload;
      if (saved?.version !== 1 || payload?.storeId !== storeId || !payload.idempotencyKey ||
          payload.idempotencyKey !== localStorage.getItem(`ministore:order-key:${storeId}`) ||
          !['stripe_checkout', 'mercadopago_checkout', 'paypal_checkout'].includes(payload.paymentMethod) ||
          !Array.isArray(payload.items) || !payload.items.length) return null;
      return saved;
    } catch { return null; }
  }

  function identity(attempt) {
    return attempt ? `${attempt.payload.storeId}:${attempt.payload.idempotencyKey}` : '';
  }

  function refresh() {
    const panel = element('saved-payment-attempt');
    if (!panel) return;
    const attempt = readAttempt();
    panel.hidden = !attempt;
    if (!attempt) { handoff = null; return; }
    if (handoff?.identity !== identity(attempt)) handoff = null;
    element('saved-payment-title').textContent = text('title');
    element('saved-payment-description').textContent = text('description');
    element('resume-payment-attempt').textContent = text(handoff ? 'continue' : 'resume');
    element('saved-payment-track').textContent = text('track');
    element('saved-payment-new-order').textContent = text('newOrder');
    const tracking = element('saved-payment-track');
    tracking.hidden = !attempt.orderNumber;
    tracking.onclick = async () => {
      await root.ensureStoreCheckout?.();
      root.fillLastOrderTracking?.();
    };
  }

  async function resume() {
    if (busy) return false;
    const attempt = readAttempt();
    if (!attempt) { refresh(); return false; }
    const button = element('resume-payment-attempt');
    const status = element('saved-payment-result');
    const newOrder = element('saved-payment-new-order');
    if (handoff?.identity === identity(attempt)) {
      const url = root.MiniTiendAICheckout?.validateHostedCheckoutUrl(handoff.url, attempt.payload.paymentMethod);
      if (!url) { handoff = null; refresh(); return false; }
      const opened = root.open(url, '_blank');
      if (opened) { try { opened.opener = null; } catch { /* Cross-origin window. */ } }
      if (status) status.textContent = text(opened ? 'pending' : 'blocked');
      return !!opened;
    }
    busy = true;
    if (button) button.disabled = true;
    if (newOrder) newOrder.hidden = true;
    if (status) status.textContent = text('loading');
    try {
      await root.ensureStoreCheckout?.();
      // This action replays the saved request; it does not read or replace the cart.
      const result = await root.resumeSavedPaymentAttempt?.();
      if (identity(readAttempt()) !== identity(attempt)) return false;
      if (!result?.ok || typeof result.orderNumber !== 'string' || !result.orderNumber) {
        if (status) status.textContent = text('unavailable');
        return false;
      }
      refresh();
      const paymentStatus = result.paymentSession?.status;
      // Both sets derive from js/state-machines.js; terminal prefers the
      // module so the panel does not depend on the lazily loaded cart.
      const terminal = root.MiniTiendAIStateMachines
        ? root.MiniTiendAIStateMachines.isBuyerResettablePaymentStatus(paymentStatus)
        : root.canResetVerifiedPaymentStatus?.(paymentStatus) === true;
      const processed = root.MiniTiendAIStateMachines
        ? root.MiniTiendAIStateMachines.isBuyerProcessedPaymentStatus(paymentStatus)
        : ['paid', 'refunded', 'partially_refunded', 'refund_pending', 'disputed'].includes(paymentStatus);
      const url = paymentStatus === 'pending'
        ? root.MiniTiendAICheckout?.validateHostedCheckoutUrl(result.paymentSession?.url, attempt.payload.paymentMethod) : '';
      if (status) status.textContent = `${text('receipt')}${result.orderNumber}. ${text(processed ? 'processed' : terminal ? 'terminal' : url ? 'pending' : 'retry')}`;
      if (url) handoff = { identity: identity(attempt), url };
      if (button) button.textContent = text(url ? 'continue' : 'resume');
      if (newOrder) {
        newOrder.hidden = !terminal;
        newOrder.onclick = () => root.MiniTiendAICheckout?.startNewOrderAfterVerification(result.orderNumber, paymentStatus);
      }
      return result;
    } catch {
      if (status) status.textContent = text('unavailable');
      return false;
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }
  }

  root.MiniTiendAIPaymentResume = Object.freeze({ refresh, resume });
  root.addEventListener('store-products-loaded', refresh);
  root.addEventListener('payment-attempt-updated', refresh);
  document.addEventListener('DOMContentLoaded', refresh, { once: true });
  refresh();
})(window);
