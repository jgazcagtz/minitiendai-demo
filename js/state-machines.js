// MiniTiendAI — Canonical state-machine declarations (shared browser + server).
// Classic script: attaches to globalThis so api/lib/state-machines.js can
// import this exact file (same pattern as js/store-lifecycle.js). Every status
// vocabulary, transition table, and status set used by more than one file
// lives here exactly once; readers derive from it and writers guard with it.
// docs/state-machines.{md,json} is generated from this module
// (npm run docs:state-machines) and is the machine-facing map of the app.
(function initializeStateMachines(root) {
  'use strict';

  // ── Order fulfillment (orders.status) ────────────────────────────────────
  // api/lib/order-inventory.js derives its STATUSES/TRANSITIONS from this
  // table. `delivered` is terminal with no dashboard-offered inbound edge
  // (manual order creation only), but it is a real state: reports count it
  // and buyer tracking labels it, so every UI label map must include it.
  const ORDER_STATUS = Object.freeze(['pending', 'processing', 'completed', 'delivered', 'cancelled']);
  const ORDER_STATUS_TRANSITIONS = Object.freeze({
    pending: Object.freeze(['processing', 'cancelled']),
    processing: Object.freeze(['completed', 'cancelled']),
    completed: Object.freeze([]),
    delivered: Object.freeze([]),
    cancelled: Object.freeze(['pending'])
  });
  const ORDER_STATUS_I18N_KEYS = Object.freeze({
    pending: 'orders-status-pending',
    processing: 'orders-status-processing',
    completed: 'orders-status-completed',
    delivered: 'orders-status-delivered',
    cancelled: 'orders-status-cancelled'
  });
  const ORDER_STATUS_FALLBACK_LABELS = Object.freeze({
    es: Object.freeze({ pending: 'Pendiente', processing: 'En Proceso', completed: 'Completado', delivered: 'Entregado', cancelled: 'Cancelado' }),
    en: Object.freeze({ pending: 'Pending', processing: 'Processing', completed: 'Completed', delivered: 'Delivered', cancelled: 'Cancelled' }),
    pt: Object.freeze({ pending: 'Pendente', processing: 'Em Processo', completed: 'Concluído', delivered: 'Entregue', cancelled: 'Cancelado' })
  });

  function canTransitionOrderStatus(from, to) {
    const allowed = ORDER_STATUS_TRANSITIONS[from];
    return Array.isArray(allowed) && allowed.includes(to);
  }

  function orderStatusFallbackLabel(status, locale) {
    const language = String(locale || 'es').slice(0, 2);
    const labels = ORDER_STATUS_FALLBACK_LABELS[language] || ORDER_STATUS_FALLBACK_LABELS.es;
    return labels[status] || labels.pending;
  }

  // ── Payment status (paymentLedger.status mirrored onto orders.paymentStatus) ─
  // Ledger states: creating/creation_retry are pre-session, pending is a live
  // session, the rest are provider truths applied by webhook or reconcile.
  const PAYMENT_STATUS = Object.freeze([
    'creating', 'creation_retry', 'pending', 'paid', 'partially_refunded',
    'refund_pending', 'refunded', 'disputed', 'failed', 'expired'
  ]);
  // `unverified` is orders-only (manual/WhatsApp verification), never a ledger
  // status. Wherever it is labeled it means "manual verification required".
  const ORDER_PAYMENT_MIRROR_STATUS = Object.freeze([...PAYMENT_STATUS, 'unverified']);

  // Buyer-facing sets (storefront recovery UI). Processed: the provider moved
  // the money, show receipt copy. Resettable: the buyer may clear the saved
  // payment attempt and start a new order — refund_pending/disputed are
  // included since the 2026-11 state-machine audit so an in-flight refund or
  // dispute cannot dead-end the buyer (their next purchase is independent).
  const BUYER_PROCESSED_PAYMENT_STATUS = Object.freeze([
    'paid', 'partially_refunded', 'refunded', 'refund_pending', 'disputed'
  ]);
  const BUYER_RESETTABLE_PAYMENT_STATUS = Object.freeze([
    'paid', 'partially_refunded', 'refunded', 'failed', 'expired', 'refund_pending', 'disputed'
  ]);
  // Merchant refund form visibility: money captured and still partially
  // refundable. `succeeded` is a refund-response word, never a ledger status.
  const REFUNDABLE_PAYMENT_STATUS = Object.freeze(['paid', 'partially_refunded']);

  function isBuyerProcessedPaymentStatus(status) {
    return BUYER_PROCESSED_PAYMENT_STATUS.includes(status);
  }

  function isBuyerResettablePaymentStatus(status) {
    return BUYER_RESETTABLE_PAYMENT_STATUS.includes(status);
  }

  function isRefundablePaymentStatus(status) {
    return REFUNDABLE_PAYMENT_STATUS.includes(status);
  }

  // ── StoreCraft wizard steps (conversational generator) ───────────────────
  // The server validates the incoming step within 1..4 and MUST answer within
  // 1..4: generation completion is step 4 + type 'generation_complete'
  // (the phantom `step: 5` response was removed by the 2026-11 audit).
  const AI_WIZARD_STEP = Object.freeze({ MIN: 1, MAX: 4, COMPLETE_TYPE: 'generation_complete' });

  // Machine-readable manifest for docs/state-machines.json. Lifecycle and
  // publication machines stay canonically declared in their own modules
  // (js/store-lifecycle.js, js/store-publication.js); the manifest links to
  // them so there is still exactly one declaration per machine.
  function getManifest() {
    const lifecycle = root.MiniTiendAIStoreLifecycle;
    const publication = root.MiniTiendAIStorePublication || root.StorePublication;
    return {
      version: 1,
      generatedFrom: 'js/state-machines.js',
      machines: {
        orderFulfillment: {
          field: 'orders.status',
          states: ORDER_STATUS,
          initial: 'pending',
          transitions: ORDER_STATUS_TRANSITIONS,
          terminal: ['completed', 'delivered'],
          i18nKeys: ORDER_STATUS_I18N_KEYS
        },
        orderPaymentMirror: {
          field: 'orders.paymentStatus',
          states: ORDER_PAYMENT_MIRROR_STATUS,
          readOnlyForMerchants: true,
          note: "'unverified' means manual verification required, never 'not reported'"
        },
        paymentLedger: {
          field: 'paymentLedger.status',
          states: PAYMENT_STATUS,
          owner: 'webhook + reconcile cron (api/lib/payment-state.js)',
          buyerProcessed: BUYER_PROCESSED_PAYMENT_STATUS,
          buyerResettable: BUYER_RESETTABLE_PAYMENT_STATUS,
          refundable: REFUNDABLE_PAYMENT_STATUS
        },
        storeLifecycle: lifecycle ? {
          field: 'stores.lifecycleStatus',
          states: Object.values(lifecycle.STORE_LIFECYCLE_STATUS),
          declaredIn: 'js/store-lifecycle.js',
          note: "'deleted' exists only as an API response string; cleanup tombstones live in _store_deletions"
        } : { declaredIn: 'js/store-lifecycle.js' },
        storePublication: publication ? {
          field: 'stores.publicationStatus',
          states: ['draft', 'published'],
          declaredIn: 'js/store-publication.js',
          note: 'deployed/published booleans are legacy mirrors; every write mirrors all three via createPublicationUpdate'
        } : { declaredIn: 'js/store-publication.js' },
        aiWizardSteps: {
          field: 'wizardState.step (client) / step in api/ai-wizard.js payloads',
          domain: [AI_WIZARD_STEP.MIN, AI_WIZARD_STEP.MAX],
          completeType: AI_WIZARD_STEP.COMPLETE_TYPE
        }
      }
    };
  }

  const api = Object.freeze({
    ORDER_STATUS,
    ORDER_STATUS_TRANSITIONS,
    ORDER_STATUS_I18N_KEYS,
    ORDER_STATUS_FALLBACK_LABELS,
    canTransitionOrderStatus,
    orderStatusFallbackLabel,
    PAYMENT_STATUS,
    ORDER_PAYMENT_MIRROR_STATUS,
    BUYER_PROCESSED_PAYMENT_STATUS,
    BUYER_RESETTABLE_PAYMENT_STATUS,
    REFUNDABLE_PAYMENT_STATUS,
    isBuyerProcessedPaymentStatus,
    isBuyerResettablePaymentStatus,
    isRefundablePaymentStatus,
    AI_WIZARD_STEP,
    getManifest
  });

  root.MiniTiendAIStateMachines = api;
})(globalThis);
