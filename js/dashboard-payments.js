(function initializeDashboardPayments(root) {
  'use strict';

  const PROVIDERS = Object.freeze({ stripe: 'Stripe', mercadopago: 'Mercado Pago', paypal: 'PayPal' });
  const COPY = {
    es: {
      title: 'Pagos integrados', intro: 'Conecta tu cuenta de cobro. MiniTiendAI cobra 1% sobre el total cobrado después de descuentos, incluidos envío e impuestos incluidos en el cobro. Las tarifas del proveedor son adicionales. WhatsApp y los enlaces manuales no generan comisión de MiniTiendAI y requieren comprobación manual.',
      open: 'Administrar pagos', select: 'Selecciona una tienda para administrar sus pagos.', country: 'País de la cuenta del vendedor', mexico: 'México (piloto)', agreement: 'Acepto la comisión del 1% de MiniTiendAI en pagos integrados y las tarifas adicionales del proveedor. Los reembolsos revierten proporcionalmente la comisión de la plataforma.',
      connect: 'Conectar', disconnect: 'Desconectar', refresh: 'Actualizar', close: 'Cerrar', loading: 'Consultando al servidor…', error: 'No se pudo consultar el estado. Vuelve a intentar.', unavailable: 'No habilitado para esta cuenta o país.', agreementRequired: 'Acepta la comisión antes de conectar.', ready: 'Listo para cobrar', pending: 'Configuración pendiente', disconnected: 'Sin conexión', restricted: 'Requiere atención', paused: 'Cobros pausados', history: 'Pagos y comisiones', empty: 'Todavía no hay pagos integrados.', order: 'Pedido', amount: 'Importe', fee: 'Comisión original MiniTiendAI', feeReturned: 'Comisión devuelta', feeReview: 'Pendiente de conciliación', reviewRequired: 'Requiere revisión: comprueba el pago, la comisión o el inventario con el proveedor antes de continuar. Actualiza para consultar el resultado.', refunded: 'Reembolsado', providerFee: 'Tarifa del proveedor', status: 'Estado', settlement: 'Liquidación', unknown: 'No informado', unverified: 'Verificación manual requerida', refund: 'Reembolsar', refundAmount: 'Importe a reembolsar', refundHelp: 'El importe se expresa en la moneda del pedido. Confirma únicamente el importe que deseas devolver.', refundSent: 'Solicitud enviada. Actualiza para comprobar el resultado del proveedor.', invalidAmount: 'Indica un importe válido, mayor que cero y no superior al saldo reembolsable.', paid: 'Pago confirmado', processing: 'Pendiente de confirmación', failed: 'Pago fallido', cancelled: 'Cancelado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso en proceso', succeeded: 'Confirmado', pending_provider: 'Pendiente del proveedor'
    },
    en: {
      title: 'Integrated payments', intro: 'Connect your payment account. MiniTiendAI charges 1% of the captured order total after discounts, including shipping and any taxes included in the charge. Provider fees are additional. WhatsApp and manual payment links have no MiniTiendAI commission and require manual verification.',
      open: 'Manage payments', select: 'Select a store to manage its payments.', country: 'Seller account country', mexico: 'Mexico (pilot)', agreement: 'I accept the 1% MiniTiendAI fee on integrated payments and additional provider fees. Refunds reverse the platform commission proportionally.',
      connect: 'Connect', disconnect: 'Disconnect', refresh: 'Refresh', close: 'Close', loading: 'Checking with the server…', error: 'We could not check the status. Try again.', unavailable: 'Not enabled for this account or country.', agreementRequired: 'Accept the fee before connecting.', ready: 'Ready to accept payments', pending: 'Setup pending', disconnected: 'Not connected', restricted: 'Needs attention', paused: 'Payments paused', history: 'Payments and commissions', empty: 'No integrated payments yet.', order: 'Order', amount: 'Amount', fee: 'Original MiniTiendAI fee', feeReturned: 'Commission returned', feeReview: 'Awaiting reconciliation', reviewRequired: 'Review required: check payment, commission or inventory with the provider before proceeding. Refresh for the result.', refunded: 'Refunded', providerFee: 'Provider fee', status: 'Status', settlement: 'Settlement', unknown: 'Not reported', unverified: 'Manual verification required', refund: 'Refund', refundAmount: 'Amount to refund', refundHelp: 'Enter the amount in the order currency. Confirm only the amount you intend to return.', refundSent: 'Request submitted. Refresh to check the provider result.', invalidAmount: 'Enter a valid amount greater than zero and no more than the refundable balance.', paid: 'Payment confirmed', processing: 'Awaiting confirmation', failed: 'Payment failed', cancelled: 'Cancelled', partially_refunded: 'Partially refunded', refund_pending: 'Refund processing', succeeded: 'Confirmed', pending_provider: 'Awaiting provider'
    },
    pt: {
      title: 'Pagamentos integrados', intro: 'Conecte sua conta de pagamentos. A MiniTiendAI cobra 1% do total cobrado após descontos, incluindo frete e impostos incluídos na cobrança. As tarifas do provedor são adicionais. WhatsApp e links manuais não têm comissão da MiniTiendAI e exigem confirmação manual.',
      open: 'Gerenciar pagamentos', select: 'Selecione uma loja para gerenciar os pagamentos.', country: 'País da conta do vendedor', mexico: 'México (piloto)', agreement: 'Aceito a comissão de 1% da MiniTiendAI nos pagamentos integrados e as tarifas adicionais do provedor. Os reembolsos revertem proporcionalmente a comissão da plataforma.',
      connect: 'Conectar', disconnect: 'Desconectar', refresh: 'Atualizar', close: 'Fechar', loading: 'Consultando o servidor…', error: 'Não foi possível consultar o status. Tente novamente.', unavailable: 'Não habilitado para esta conta ou país.', agreementRequired: 'Aceite a comissão antes de conectar.', ready: 'Pronto para receber', pending: 'Configuração pendente', disconnected: 'Não conectado', restricted: 'Requer atenção', paused: 'Pagamentos pausados', history: 'Pagamentos e comissões', empty: 'Ainda não há pagamentos integrados.', order: 'Pedido', amount: 'Valor', fee: 'Comissão original MiniTiendAI', feeReturned: 'Comissão devolvida', feeReview: 'Aguardando conciliação', reviewRequired: 'Revisão necessária: confira pagamento, comissão ou estoque com o provedor antes de continuar. Atualize para consultar o resultado.', refunded: 'Reembolsado', providerFee: 'Tarifa do provedor', status: 'Status', settlement: 'Liquidação', unknown: 'Não informado', unverified: 'Verificação manual necessária', refund: 'Reembolsar', refundAmount: 'Valor a reembolsar', refundHelp: 'Informe o valor na moeda do pedido. Confirme somente o valor que deseja devolver.', refundSent: 'Solicitação enviada. Atualize para verificar o resultado do provedor.', invalidAmount: 'Informe um valor válido, maior que zero e não superior ao saldo reembolsável.', paid: 'Pagamento confirmado', processing: 'Aguardando confirmação', failed: 'Pagamento falhou', cancelled: 'Cancelado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso em processamento', succeeded: 'Confirmado', pending_provider: 'Aguardando provedor'
    }
  };
  const SETUP_COPY = {
    es: {
      launchIntro: 'Elige cómo cobrar: WhatsApp y enlaces manuales sin comisión de MiniTiendAI, o pagos integrados opcionales con una comisión del 1% más las tarifas del proveedor.',
      returnNotice: 'Consulta el estado de tu conexión después de volver del proveedor. La autorización no confirma que tu cuenta esté lista para cobrar.',
      intro: 'Pagos integrados opcionales: 1% del total cobrado, después de descuentos y con envío e impuestos incluidos. Las tarifas del proveedor se cobran por separado.',
      eligibility: 'Conecta una cuenta verificada de México cuando el proveedor esté habilitado. Los cobros en MXN siguen limitados a las tiendas del piloto.',
      onboardingClosed: 'Nuevas conexiones pausadas', onboardingClosedHelp: 'MiniTiendAI aún no habilita nuevas autorizaciones con este proveedor. Puedes seguir usando WhatsApp o enlaces manuales.',
      onboardingOnlyHelp: 'Puedes autorizar tu cuenta. Esto no activa cobros: tu tienda debe estar habilitada en el piloto antes de ofrecer este proveedor al cliente.',
      connectedPausedHelp: 'La cuenta está verificada y conectada. Los cobros siguen pausados hasta que MiniTiendAI habilite este proveedor para tu tienda; no necesitas volver a autorizarla.',
      manualTitle: 'WhatsApp y enlaces manuales', manualPrice: '0% de MiniTiendAI', manualHelp: 'Confirma cada abono con tu proveedor. Sus tarifas pueden aplicar.',
      integratedTitle: 'Pago integrado opcional', integratedPrice: '1% por pago confirmado', integratedHelp: 'Estado del pago y reembolsos comprobados con el proveedor. Tarifas del proveedor adicionales.',
      agreement: 'Acepto la comisión del 1% de MiniTiendAI y las tarifas adicionales del proveedor. Los reembolsos solicitan la devolución proporcional de la comisión; debo comprobar el resultado.',
      secure: 'Autoriza la conexión en la página del proveedor. No necesitas compartir contraseñas ni claves secretas aquí.',
      testMode: 'Modo de prueba', testReady: 'Listo para pagos de prueba', testNotice: 'Este entorno usa pagos de prueba. No acepta dinero real ni confirma que la cuenta esté activada para vender.',
      liveMode: 'Pagos reales', disabled: 'Integración no habilitada', approval: 'Aprobación del proveedor pendiente', pilot: 'Tienda fuera del piloto', configuration: 'Preparación de la integración pendiente',
      disabledHelp: 'Este proveedor aún no está habilitado para tu tienda. Puedes seguir usando WhatsApp o enlaces manuales.',
      approvalHelp: 'La integración necesita la aprobación del proveedor antes de poder conectar cuentas y cobrar.',
      pilotHelp: 'La conexión está limitada a las tiendas incluidas en el piloto de México.',
      configurationHelp: 'MiniTiendAI debe terminar la configuración de este proveedor. No necesitas introducir claves ni cambiar tu país.',
      connectHelp: 'Conecta una cuenta a tu nombre y completa los requisitos del proveedor.',
      readyHelp: 'Tu cuenta está habilitada. El cliente verá este proveedor al pagar en una tienda publicada.',
      testReadyHelp: 'La conexión está lista para probar pedidos y reembolsos con datos de prueba.',
      reviewHelp: 'Completa los requisitos de tu cuenta con el proveedor y después actualiza el estado.',
      pausedHelp: 'La cuenta conserva su historial. Vuelve a conectar para reanudar nuevos pagos cuando la integración esté habilitada.',
      reconnect: 'Volver a conectar', completeSetup: 'Revisar conexión', connectWith: 'Conectar con', disconnectHelp: 'Desconectar detiene nuevos pagos. Los pagos existentes y sus reembolsos siguen en seguimiento.',
      stripeHelp: 'Tarjetas mediante Stripe Checkout. Conecta una cuenta Stripe elegible.',
      mercadopagoHelp: 'Checkout de Mercado Pago, sujeto a la habilitación de Split y de tu cuenta.',
      paypalHelp: 'Checkout de PayPal, sujeto a la aprobación de la plataforma y de la cuenta del vendedor.',
      providerHeading: 'Conecta tu proveedor', historyError: 'No se pudo cargar el historial. Actualiza para volver a consultarlo.', historyHint: 'Los importes desconocidos se muestran como no informados. Una solicitud de reembolso no confirma una devolución.',
      connecting: 'Abriendo la autorización del proveedor…', disconnecting: 'Desconectando la cuenta…', refunding: 'Enviando la solicitud de reembolso…', storeLabel: 'Tienda seleccionada', manualSection: 'Métodos de pago manuales', manualNote: 'Sin comisión de MiniTiendAI. Verifica el abono con el proveedor: abrir un enlace no confirma el pago.',
      currencyLabel: 'Moneda de la tienda', currencyHelp: 'Formatea tus precios y pedidos por WhatsApp. Los pagos integrados siguen en MXN.', manualLink: 'Enlace de pago (PayPal.me u otro)', manualLinkHelp: 'El cliente abre este enlace y tú verificas el pago.', mercadoLink: 'Enlace de Mercado Pago', mercadoLinkHelp: 'Usa un enlace de pago válido de tu cuenta de Mercado Pago.',
      expired: 'Pago vencido', disputed: 'Pago en disputa', consentRevoked: 'Autorización retirada', consentRevokedHelp: 'El proveedor retiró el acceso a esta cuenta. Vuelve a autorizarla para reanudar los pagos.', countryUnavailable: 'País o moneda no admitidos', countryUnavailableHelp: 'El piloto requiere una cuenta de México con moneda MXN. Puedes continuar con WhatsApp y enlaces manuales.'
    },
    en: {
      launchIntro: 'Choose how to get paid: WhatsApp and manual links with no MiniTiendAI commission, or optional integrated payments with a 1% fee plus provider fees.',
      returnNotice: 'Check your connection status after returning from the provider. Authorization does not confirm that your account is ready to accept payments.',
      intro: 'Optional integrated payments: 1% of the captured total, after discounts and including shipping and taxes. Provider fees are charged separately.',
      eligibility: 'Connect a verified Mexican account when the provider is enabled. MXN payments remain limited to pilot stores.',
      onboardingClosed: 'New connections paused', onboardingClosedHelp: 'MiniTiendAI has not enabled new authorizations with this provider. You can keep using WhatsApp or manual links.',
      onboardingOnlyHelp: 'You can authorize your account. This does not enable payments: your store must be in the checkout pilot before buyers can use this provider.',
      connectedPausedHelp: 'Your account is verified and connected. Payments remain paused until MiniTiendAI enables this provider for your store; you do not need to authorize it again.',
      manualTitle: 'WhatsApp and manual links', manualPrice: '0% MiniTiendAI fee', manualHelp: 'Verify each payment with your provider. Its fees may apply.',
      integratedTitle: 'Optional integrated checkout', integratedPrice: '1% per confirmed payment', integratedHelp: 'Payment and refund status checked with the provider. Provider fees are additional.',
      agreement: 'I accept the 1% MiniTiendAI fee and additional provider fees. Refunds request a proportional commission reversal; I must verify the result.',
      secure: 'Authorize the connection on the provider’s website. You do not need to share passwords or secret keys here.',
      testMode: 'Test mode', testReady: 'Ready for test payments', testNotice: 'This environment uses test payments. It does not accept real money or confirm that your account is activated for sales.',
      liveMode: 'Live payments', disabled: 'Integration not enabled', approval: 'Provider approval pending', pilot: 'Store outside the pilot', configuration: 'Integration setup pending',
      disabledHelp: 'This provider is not yet enabled for your store. You can keep using WhatsApp or manual links.',
      approvalHelp: 'The integration needs provider approval before accounts can connect and accept payments.',
      pilotHelp: 'Connections are limited to stores included in the Mexico pilot.',
      configurationHelp: 'MiniTiendAI needs to finish this provider’s setup. You do not need to enter keys or change your country.',
      connectHelp: 'Connect an account you own and complete the provider’s requirements.',
      readyHelp: 'Your account is enabled. Buyers will see this provider at checkout in a published store.',
      testReadyHelp: 'The connection is ready to test orders and refunds using test data.',
      reviewHelp: 'Complete your account requirements with the provider, then refresh the status.',
      pausedHelp: 'Your payment history is retained. Reconnect to resume new payments once the integration is enabled.',
      reconnect: 'Reconnect', completeSetup: 'Review connection', connectWith: 'Connect with', disconnectHelp: 'Disconnecting stops new payments. Existing payments and refunds remain under review.',
      stripeHelp: 'Card payments through Stripe Checkout. Connect an eligible Stripe account.',
      mercadopagoHelp: 'Mercado Pago checkout, subject to Split and seller account eligibility.',
      paypalHelp: 'PayPal checkout, subject to platform approval and seller account eligibility.',
      providerHeading: 'Connect your provider', historyError: 'Payment history could not be loaded. Refresh to try again.', historyHint: 'Unknown amounts are shown as not reported. A refund request does not confirm money was returned.',
      connecting: 'Opening provider authorization…', disconnecting: 'Disconnecting the account…', refunding: 'Submitting the refund request…', storeLabel: 'Selected store', manualSection: 'Manual payment methods', manualNote: 'No MiniTiendAI commission. Verify funds with the provider: opening a link does not confirm payment.',
      currencyLabel: 'Store currency', currencyHelp: 'Formats your prices and WhatsApp orders. Integrated payments stay in MXN.', manualLink: 'Payment link (PayPal.me or another)', manualLinkHelp: 'Buyers open this link and you verify the payment.', mercadoLink: 'Mercado Pago link', mercadoLinkHelp: 'Use a valid payment link from your Mercado Pago account.',
      expired: 'Payment expired', disputed: 'Payment disputed', consentRevoked: 'Authorization revoked', consentRevokedHelp: 'The provider revoked access to this account. Authorize it again to resume payments.', countryUnavailable: 'Country or currency unsupported', countryUnavailableHelp: 'The pilot requires a Mexican account using MXN. You can keep using WhatsApp and manual links.'
    },
    pt: {
      launchIntro: 'Escolha como receber: WhatsApp e links manuais sem comissão da MiniTiendAI, ou pagamentos integrados opcionais com comissão de 1% mais tarifas do provedor.',
      returnNotice: 'Confira o status da conexão ao voltar do provedor. A autorização não confirma que sua conta esteja pronta para receber pagamentos.',
      intro: 'Pagamentos integrados opcionais: 1% do total cobrado, após descontos e incluindo frete e impostos. As tarifas do provedor são cobradas separadamente.',
      eligibility: 'Conecte uma conta verificada do México quando o provedor estiver habilitado. Pagamentos em MXN continuam limitados às lojas do piloto.',
      onboardingClosed: 'Novas conexões pausadas', onboardingClosedHelp: 'A MiniTiendAI ainda não habilitou novas autorizações com este provedor. Você pode continuar usando WhatsApp ou links manuais.',
      onboardingOnlyHelp: 'Você pode autorizar sua conta. Isso não ativa pagamentos: sua loja precisa estar no piloto de checkout antes de oferecer este provedor ao cliente.',
      connectedPausedHelp: 'Sua conta está verificada e conectada. Os pagamentos continuam pausados até a MiniTiendAI habilitar este provedor para sua loja; não é preciso autorizá-la novamente.',
      manualTitle: 'WhatsApp e links manuais', manualPrice: '0% de MiniTiendAI', manualHelp: 'Confirme cada pagamento com seu provedor. As tarifas dele podem ser aplicadas.',
      integratedTitle: 'Pagamento integrado opcional', integratedPrice: '1% por pagamento confirmado', integratedHelp: 'Status de pagamentos e reembolsos verificado com o provedor. Tarifas do provedor adicionais.',
      agreement: 'Aceito a comissão de 1% da MiniTiendAI e as tarifas adicionais do provedor. Os reembolsos solicitam a devolução proporcional da comissão; devo verificar o resultado.',
      secure: 'Autorize a conexão no site do provedor. Você não precisa compartilhar senhas ou chaves secretas aqui.',
      testMode: 'Modo de teste', testReady: 'Pronto para pagamentos de teste', testNotice: 'Este ambiente usa pagamentos de teste. Não aceita dinheiro real nem confirma que sua conta esteja ativada para vendas.',
      liveMode: 'Pagamentos reais', disabled: 'Integração não habilitada', approval: 'Aprovação do provedor pendente', pilot: 'Loja fora do piloto', configuration: 'Configuração da integração pendente',
      disabledHelp: 'Este provedor ainda não está habilitado para sua loja. Você pode continuar usando WhatsApp ou links manuais.',
      approvalHelp: 'A integração precisa da aprovação do provedor antes de conectar contas e receber pagamentos.',
      pilotHelp: 'A conexão é limitada às lojas incluídas no piloto do México.',
      configurationHelp: 'A MiniTiendAI precisa concluir a configuração deste provedor. Você não precisa inserir chaves nem mudar seu país.',
      connectHelp: 'Conecte uma conta em seu nome e conclua os requisitos do provedor.',
      readyHelp: 'Sua conta está habilitada. Os clientes verão este provedor no checkout de uma loja publicada.',
      testReadyHelp: 'A conexão está pronta para testar pedidos e reembolsos com dados de teste.',
      reviewHelp: 'Conclua os requisitos da sua conta com o provedor e atualize o status.',
      pausedHelp: 'O histórico é mantido. Reconecte para retomar novos pagamentos quando a integração estiver habilitada.',
      reconnect: 'Reconectar', completeSetup: 'Revisar conexão', connectWith: 'Conectar com', disconnectHelp: 'Desconectar interrompe novos pagamentos. Os pagamentos existentes e seus reembolsos continuam sendo acompanhados.',
      stripeHelp: 'Cartões pelo Stripe Checkout. Conecte uma conta Stripe elegível.',
      mercadopagoHelp: 'Checkout do Mercado Pago, sujeito à habilitação do Split e da conta do vendedor.',
      paypalHelp: 'Checkout do PayPal, sujeito à aprovação da plataforma e à elegibilidade do vendedor.',
      providerHeading: 'Conecte seu provedor', historyError: 'Não foi possível carregar o histórico. Atualize para tentar novamente.', historyHint: 'Valores desconhecidos aparecem como não informados. Uma solicitação de reembolso não confirma a devolução.',
      connecting: 'Abrindo a autorização do provedor…', disconnecting: 'Desconectando a conta…', refunding: 'Enviando a solicitação de reembolso…', storeLabel: 'Loja selecionada', manualSection: 'Métodos de pagamento manuais', manualNote: 'Sem comissão da MiniTiendAI. Confira o recebimento com o provedor: abrir um link não confirma o pagamento.',
      currencyLabel: 'Moeda da loja', currencyHelp: 'Formata seus preços e pedidos por WhatsApp. Pagamentos integrados continuam em MXN.', manualLink: 'Link de pagamento (PayPal.me ou outro)', manualLinkHelp: 'O cliente abre este link e você confirma o pagamento.', mercadoLink: 'Link do Mercado Pago', mercadoLinkHelp: 'Use um link de pagamento válido da sua conta do Mercado Pago.',
      expired: 'Pagamento expirado', disputed: 'Pagamento em disputa', consentRevoked: 'Autorização revogada', consentRevokedHelp: 'O provedor revogou o acesso a esta conta. Autorize novamente para retomar os pagamentos.', countryUnavailable: 'País ou moeda não aceitos', countryUnavailableHelp: 'O piloto exige uma conta do México em MXN. Você pode continuar usando WhatsApp e links manuais.'
    }
  };
  let storeId = '';
  let generation = 0;
  let busy = false;
  let fetching = false;
  let connections = [];
  const refundAttempts = new Map();

  function locale() { return String(root.document.documentElement.lang || 'es').slice(0, 2); }
  function t(key) {
    // `unverified` keeps its canonical meaning everywhere (2026-11 state-machine
    // audit): manual verification required — never "not reported".
    const aliases = { not_connected: 'disconnected', requirements_due: 'restricted', onboarding: 'pending', creating: 'processing', creation_retry: 'processing', approved: 'processing', unverified: 'unverified' };
    return (SETUP_COPY[locale()] || SETUP_COPY.es)[aliases[key] || key] || (COPY[locale()] || COPY.es)[aliases[key] || key] || (COPY[locale()] || COPY.es).unknown;
  }
  function selectedStoreId() { return root.currentStore?.id || ''; }
  function canOnboard(connection) {
    return typeof connection?.onboardingAvailable === 'boolean' ? connection.onboardingAvailable : connection?.available === true;
  }
  function canCheckout(connection) {
    return typeof connection?.checkoutAvailable === 'boolean' ? connection.checkoutAvailable : connection?.available === true;
  }
  function checkoutReady(connection) { return connection?.enabled === true && canCheckout(connection); }
  function connectionLabel(connection) {
    const reason = connectionReason(connection);
    if (reason) return t(reason);
    if (connection?.status === 'ready') {
      return checkoutReady(connection) ? t(connection.mode === 'test' ? 'testReady' : 'ready') : t('paused');
    }
    return t(connection?.status || 'not_connected');
  }
  function connectionReason(connection) {
    const reasons = { provider_disabled: 'disabled', provider_onboarding_disabled: 'onboardingClosed', provider_approval_required: 'approval', payment_pilot_required: 'pilot',
      provider_credentials_unconfigured: 'configuration', payment_origin_unconfigured: 'configuration', payment_key_unavailable: 'configuration',
      payment_consent_revoked: 'consentRevoked', payment_account_country_unsupported: 'countryUnavailable',
      test_payments_forbidden_in_production: 'configuration', invalid_payment_mode: 'configuration' };
    return reasons[connection?.reason] || '';
  }
  function connectionDescription(connection) {
    const reason = connectionReason(connection);
    if (reason) return t(`${reason}Help`);
    if (['requirements_due', 'onboarding'].includes(connection?.status)) return t('reviewHelp');
    if (connection?.status === 'ready' && checkoutReady(connection)) return t(connection.mode === 'test' ? 'testReadyHelp' : 'readyHelp');
    if (connection?.status === 'ready' && connection.accountReady === true) return t('connectedPausedHelp');
    if (!canOnboard(connection)) return t('disabledHelp');
    if (['ready', 'disconnected'].includes(connection.status)) return t('pausedHelp');
    if (connection.checkoutAvailable === false) return t('onboardingOnlyHelp');
    return t('connectHelp');
  }
  function element(tag, text, className) {
    const node = root.document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function status(message, isError = false) {
    const node = root.document.getElementById('payments-center-status');
    if (node) {
      node.textContent = message; node.dataset.error = String(isError);
      node.setAttribute('role', isError ? 'alert' : 'status');
      node.setAttribute('aria-live', isError ? 'assertive' : 'polite');
    }
  }
  function money(minor, currency) {
    if (!Number.isSafeInteger(minor)) return t('unknown');
    try { return new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(minor / 100); }
    catch { return t('unknown'); }
  }
  function safeProviderUrl(value, provider) {
    try {
      const url = new URL(value);
      const hosts = {
        stripe: ['connect.stripe.com', 'dashboard.stripe.com'],
        mercadopago: ['auth.mercadopago.com.mx', 'auth.mercadopago.com', 'www.mercadopago.com.mx'],
        paypal: ['www.paypal.com', 'www.sandbox.paypal.com']
      };
      return url.protocol === 'https:' && !url.username && !url.password && hosts[provider]?.includes(url.hostname) ? url.href : '';
    } catch { return ''; }
  }
  function ensureModal() {
    let modal = root.document.getElementById('payments-center-modal');
    if (modal) modal.remove();
    modal = element('div', '', 'modal hidden');
    modal.id = 'payments-center-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'payments-center-title');
    modal.setAttribute('aria-describedby', 'payments-center-intro payments-eligibility');
    modal.innerHTML = `<div class="modal-content payments-center">
      <div class="modal-header"><div><p id="payments-store-context" class="payments-store-context"></p><h2 id="payments-center-title"></h2></div><button type="button" class="close-modal" data-modal-close aria-label="${t('close')}">×</button></div>
      <div class="modal-body">
        <p id="payments-center-intro"></p>
        <div class="payments-choice-grid">
          <div class="payments-choice"><h3>${t('manualTitle')}</h3><strong>${t('manualPrice')}</strong><p>${t('manualHelp')}</p></div>
          <div class="payments-choice payments-choice--integrated"><h3>${t('integratedTitle')}</h3><strong>${t('integratedPrice')}</strong><p>${t('integratedHelp')}</p></div>
        </div>
        <p id="payments-eligibility" class="payments-eligibility">${t('eligibility')}</p>
        <p id="payments-test-notice" class="payments-mode-notice" hidden><strong>${t('testMode')}.</strong> ${t('testNotice')}</p>
        <div class="payments-setup"><div><label for="payments-country" id="payments-country-label"></label><select id="payments-country" aria-describedby="payments-eligibility"><option value="MX">${t('mexico')}</option></select></div><p class="payments-security-note">${t('secure')}</p></div>
        <label class="payments-agreement"><input type="checkbox" id="payments-fee-agreement"><span></span></label>
        <p id="payments-center-status" role="status" aria-live="polite" aria-atomic="true"></p>
        <h3 class="payments-section-title">${t('providerHeading')}</h3>
        <div id="payments-provider-list" class="payments-provider-list"></div>
        <p class="payments-disconnect-help">${t('disconnectHelp')}</p>
        <h3 id="payments-history-title" class="payments-section-title"></h3><p class="payments-history-hint">${t('historyHint')}</p>
        <div id="payments-history" class="payments-history"></div>
      </div>
      <div class="modal-footer"><button type="button" class="btn btn-outline" id="payments-refresh">${t('refresh')}</button><button type="button" class="btn btn-secondary" data-modal-close>${t('close')}</button></div>
    </div>`;
    modal.querySelector('#payments-center-title').textContent = t('title');
    modal.querySelector('#payments-center-intro').textContent = t('intro');
    modal.querySelector('#payments-country-label').textContent = t('country');
    modal.querySelector('#payments-store-context').textContent = `${t('storeLabel')}: ${root.currentStore?.name || root.currentStore?.storeName || storeId}`;
    modal.querySelector('.payments-agreement span').textContent = t('agreement');
    modal.querySelector('#payments-fee-agreement').addEventListener('change', event => event.target.removeAttribute('aria-invalid'));
    modal.querySelector('#payments-history-title').textContent = t('history');
    modal.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => root.closeModal?.(modal)));
    modal.querySelector('#payments-refresh').addEventListener('click', () => refresh({ verify: true }));
    root.document.body.appendChild(modal);
    return modal;
  }
  function renderConnections() {
    const list = root.document.getElementById('payments-provider-list');
    if (!list) return;
    list.replaceChildren();
    list.setAttribute('aria-busy', String(fetching));
    const refreshButton = root.document.getElementById('payments-refresh');
    if (refreshButton) refreshButton.disabled = busy || fetching;
    const testNotice = root.document.getElementById('payments-test-notice');
    if (testNotice) testNotice.hidden = !connections.some(connection => connection.mode === 'test');
    for (const provider of Object.keys(PROVIDERS)) {
      const connection = connections.find(entry => entry.provider === provider);
      const card = element('section', '', 'payments-provider-card');
      card.dataset.provider = provider;
      card.dataset.ready = String(checkoutReady(connection));
      const heading = element('h4', PROVIDERS[provider]);
      heading.id = `payments-${provider}-title`;
      card.setAttribute('aria-labelledby', heading.id);
      const mark = element('span', provider === 'stripe' ? 'S' : provider === 'mercadopago' ? 'MP' : 'P', 'payments-provider-mark');
      mark.setAttribute('aria-hidden', 'true');
      const header = element('div', '', 'payments-provider-heading');
      header.append(mark, heading); card.append(header);
      card.append(element('p', t(`${provider}Help`), 'payments-provider-intro'));
      const state = element('p', fetching ? t('loading') : connectionLabel(connection), 'payments-provider-state');
      card.append(state);
      if (connection?.mode === 'test') card.append(element('span', t('testMode'), 'payments-mode-badge'));
      const description = element('p', fetching ? t('loading') : connectionDescription(connection), 'payments-provider-help');
      description.id = `payments-${provider}-help`;
      card.append(description);
      const action = connection?.status === 'requirements_due' || connection?.status === 'onboarding' ? t('completeSetup')
        : ['ready', 'disconnected'].includes(connection?.status) ? t('reconnect') : t('connect');
      const connect = element('button', action, 'btn btn-primary');
      connect.id = `payments-connect-${provider}`;
      connect.type = 'button';
      connect.setAttribute('aria-label', `${action} · ${PROVIDERS[provider]}`);
      connect.setAttribute('aria-describedby', description.id);
      connect.disabled = busy || fetching || !canOnboard(connection);
      connect.addEventListener('click', () => connectProvider(provider));
      card.append(connect);
      if (connection && !['not_connected', 'disconnected', 'unavailable'].includes(connection.status)) {
        const disconnect = element('button', t('disconnect'), 'btn btn-outline');
        disconnect.type = 'button';
        disconnect.id = `payments-disconnect-${provider}`;
        disconnect.setAttribute('aria-label', `${t('disconnect')} · ${PROVIDERS[provider]}`);
        disconnect.disabled = busy || fetching;
        disconnect.addEventListener('click', () => disconnectProvider(provider));
        card.append(disconnect);
      }
      list.append(card);
    }
  }
  function renderPayments(payments) {
    const list = root.document.getElementById('payments-history');
    list.replaceChildren();
    if (!payments.length) { list.append(element('p', t('empty'))); return; }
    for (const payment of payments) {
      const card = element('article', '', 'payments-report-card');
      card.append(element('h4', `${t('order')} ${payment.orderNumber || payment.orderId}`));
      const details = element('dl', '', 'payments-report-values');
      const rows = [
        [t('amount'), money(payment.amountMinor, payment.currency)],
        [t('fee'), money(payment.feeMinor, payment.currency)],
        [t('feeReturned'), payment.feeReconciliationRequired ? t('feeReview') : money(payment.feeRefundedMinor, payment.currency)],
        [t('refunded'), money(payment.refundedMinor, payment.currency)],
        [t('providerFee'), money(payment.providerFeeMinor, payment.currency)],
        [t('status'), t(payment.status === 'pending' ? 'processing' : payment.status)],
        [t('settlement'), t(payment.settlementStatus)]
      ];
      for (const [label, value] of rows) details.append(element('dt', label), element('dd', value));
      card.append(element('p', PROVIDERS[payment.provider] || t('unknown')), details);
      if (payment.reconciliationRequired || payment.inventoryReviewRequired || payment.couponReviewRequired || payment.feeReconciliationRequired || payment.captureReviewRequired) {
        const attention = element('p', t('reviewRequired'), 'payments-review-notice');
        attention.setAttribute('role', 'status');
        card.append(attention);
      }
      const remaining = payment.amountMinor - (payment.refundedMinor || 0);
      // Refundable set derives from js/state-machines.js (`succeeded` is a
      // refund-response word, never a ledger status).
      const refundable = root.MiniTiendAIStateMachines
        ? root.MiniTiendAIStateMachines.isRefundablePaymentStatus(payment.status)
        : ['paid', 'partially_refunded'].includes(payment.status);
      if (refundable && remaining > 0) {
        const form = element('form', '', 'payments-refund-form');
        const label = element('label', `${t('refundAmount')} (${payment.currency})`);
        const input = element('input');
        input.type = 'number'; input.min = '0.01'; input.max = String(remaining / 100); input.step = '0.01'; input.required = true;
        input.inputMode = 'decimal';
        input.id = `payments-refund-amount-${payment.orderId}`;
        input.setAttribute('aria-label', `${t('refundAmount')} ${payment.orderNumber || payment.orderId} (${payment.currency})`);
        label.append(input);
        const button = element('button', t('refund'), 'btn btn-outline'); button.type = 'submit';
        button.id = `payments-refund-${payment.orderId}`;
        button.setAttribute('aria-label', `${t('refund')} · ${payment.orderNumber || payment.orderId}`);
        form.append(label, element('p', t('refundHelp')), button);
        form.addEventListener('submit', event => {
          event.preventDefault();
          void refundPayment(payment, input.value, button);
        });
        card.append(form);
      }
      list.append(card);
    }
  }
  async function refresh({ verify = false } = {}) {
    const requestGeneration = ++generation;
    const requestStoreId = storeId;
    if (!requestStoreId || requestStoreId !== selectedStoreId()) { status(t('select'), true); return; }
    fetching = true; renderConnections();
    status(t('loading'));
    try {
      // Audit A4: passive loads serve the cached verdict; only the explicit
      // "Actualizar" button opts into provider verification (?refresh=1,
      // rate-limited 3/min and 60s/provider server-side).
      const [connectionResult, historyResult] = await Promise.allSettled([
        root.StoreApi.get(`/api/payments/connections?storeId=${encodeURIComponent(requestStoreId)}${verify ? '&refresh=1' : ''}`),
        root.StoreApi.get(`/api/payments/status?storeId=${encodeURIComponent(requestStoreId)}`)
      ]);
      if (requestGeneration !== generation || requestStoreId !== selectedStoreId()) return;
      if (historyResult.status === 'fulfilled') renderPayments(Array.isArray(historyResult.value.payments) ? historyResult.value.payments : []);
      else root.document.getElementById('payments-history').replaceChildren(element('p', t('historyError'), 'payments-review-notice'));
      if (connectionResult.status !== 'fulfilled') throw new Error('Connections unavailable');
      const connectionData = connectionResult.value;
      if (connectionData.feeBps !== 100 || connectionData.agreementVersion !== '2026-09-12-v1') throw new Error('Payment agreement changed');
      connections = Array.isArray(connectionData.providers) ? connectionData.providers : [];
      status(historyResult.status === 'fulfilled' ? '' : t('historyError'), historyResult.status !== 'fulfilled');
    } catch {
      if (requestGeneration === generation && requestStoreId === selectedStoreId()) { connections = []; status(t('error'), true); }
    } finally {
      if (requestGeneration === generation) { fetching = false; renderConnections(); }
    }
  }
  async function mutate(action, message) {
    if (busy || !storeId || storeId !== selectedStoreId()) return;
    const focusId = root.document.activeElement?.id;
    busy = true; renderConnections();
    if (message) status(t(message));
    try { await action(); }
    catch { status(t('error'), true); }
    finally {
      busy = false; renderConnections();
      const target = focusId ? root.document.getElementById(focusId) : null;
      if (target && !target.disabled && !root.document.getElementById('payments-center-modal')?.classList.contains('hidden')) target.focus({ preventScroll: true });
    }
  }
  async function connectProvider(provider) {
    const agreement = root.document.getElementById('payments-fee-agreement');
    if (!agreement?.checked) {
      status(t('agreementRequired'), true);
      agreement?.setAttribute('aria-invalid', 'true');
      agreement?.setAttribute('aria-describedby', 'payments-center-status');
      agreement?.focus();
      return;
    }
    if (!connections.some(entry => entry.provider === provider && canOnboard(entry))) return;
    return mutate(async () => {
      const requestStoreId = storeId;
      const result = await root.StoreApi.authenticatedRequest('/api/payments/connect', {
        body: { storeId: requestStoreId, provider, acceptAgreement: true, country: root.document.getElementById('payments-country').value }
      });
      if (requestStoreId !== selectedStoreId()) return;
      const url = safeProviderUrl(result.url, provider);
      if (!url) throw new Error('Invalid provider URL');
      root.location.assign(url);
    }, 'connecting');
  }
  async function disconnectProvider(provider) {
    return mutate(async () => {
      await root.StoreApi.authenticatedRequest('/api/payments/connections', { body: { storeId, provider, action: 'disconnect' } });
      await refresh();
    }, 'disconnecting');
  }
  async function refundPayment(payment, value, button) {
    const amount = Number(value);
    const amountMinor = Math.round(amount * 100);
    if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - amountMinor) > 0.000001 || amountMinor > payment.amountMinor - (payment.refundedMinor || 0)) { status(t('invalidAmount'), true); return; }
    const attemptKey = `${storeId}:${payment.orderId}:${amountMinor}:${payment.refundedMinor || 0}`;
    if (!refundAttempts.has(attemptKey)) refundAttempts.set(attemptKey, root.crypto.randomUUID());
    button.disabled = true;
    await mutate(async () => {
      await root.StoreApi.authenticatedRequest('/api/payments/refund', { body: { orderId: payment.orderId, amountMinor, operationKey: refundAttempts.get(attemptKey) } });
      await refresh(); status(t('refundSent'));
    }, 'refunding');
    button.disabled = false;
  }
  async function showDashboardPayments() {
    storeId = selectedStoreId();
    if (!storeId) { root.showNotification?.(t('select'), 'warning'); return; }
    connections = []; fetching = true;
    ensureModal(); renderConnections();
    root.openModal?.('payments-center-modal', { initialFocus: '.close-modal' });
    await refresh();
  }
  function localizeLaunch() {
    root.document.querySelectorAll('[data-payments-copy]').forEach(node => { node.textContent = t(node.dataset.paymentsCopy); });
  }
  function connectionReturn(value) {
    try {
      const query = new URL(value).searchParams;
      const provider = query.get('provider');
      const targetStoreId = query.get('storeId');
      if (!Object.hasOwn(PROVIDERS, provider) || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetStoreId || '')
          || !['ready', 'requirements_due', 'onboarding'].includes(query.get('paymentConnection'))) return null;
      // Query parameters only recover navigation. Account readiness comes from the API.
      return { provider, storeId: targetStoreId };
    } catch { return null; }
  }
  function renderConnectionReturn() {
    const returned = connectionReturn(root.location?.href);
    const container = root.document.querySelector?.('.content-wrapper');
    if (!returned || !container) return;
    const notice = element('div', '', 'payments-return-notice');
    const copy = element('p', t('returnNotice'));
    copy.dataset.paymentsCopy = 'returnNotice';
    const button = element('button', t('open'), 'btn btn-primary');
    button.type = 'button'; button.dataset.paymentsCopy = 'open';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        if (selectedStoreId() !== returned.storeId) await root.selectBusiness?.(returned.storeId, { notify: false });
        if (selectedStoreId() !== returned.storeId) { root.showNotification?.(t('select'), 'warning'); return; }
        await showDashboardPayments();
      } catch { root.showNotification?.(t('error'), 'error'); }
      finally { button.disabled = false; }
    });
    notice.append(copy, button); container.prepend(notice);
  }
  root.showDashboardPayments = showDashboardPayments;
  root.MiniTiendaPayments = Object.freeze({ showDashboardPayments, refresh, safeProviderUrl, money, canOnboard, connectionLabel, connectionDescription, connectionReturn });
  renderConnectionReturn();
  localizeLaunch();
  root.addEventListener?.('languageChanged', localizeLaunch);
})(window);
