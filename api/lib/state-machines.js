// Server twin of js/state-machines.js — the canonical state-machine
// declarations are imported, never re-declared (same pattern as
// api/lib/store-lifecycle.js). Import this module on the API side.
import '../../js/state-machines.js';

const machines = globalThis.MiniTiendAIStateMachines;

export const ORDER_STATUS = machines.ORDER_STATUS;
export const ORDER_STATUS_TRANSITIONS = machines.ORDER_STATUS_TRANSITIONS;
export const ORDER_STATUS_I18N_KEYS = machines.ORDER_STATUS_I18N_KEYS;
export const canTransitionOrderStatus = machines.canTransitionOrderStatus;
export const orderStatusFallbackLabel = machines.orderStatusFallbackLabel;
export const PAYMENT_STATUS = machines.PAYMENT_STATUS;
export const ORDER_PAYMENT_MIRROR_STATUS = machines.ORDER_PAYMENT_MIRROR_STATUS;
export const BUYER_PROCESSED_PAYMENT_STATUS = machines.BUYER_PROCESSED_PAYMENT_STATUS;
export const BUYER_RESETTABLE_PAYMENT_STATUS = machines.BUYER_RESETTABLE_PAYMENT_STATUS;
export const REFUNDABLE_PAYMENT_STATUS = machines.REFUNDABLE_PAYMENT_STATUS;
export const isBuyerProcessedPaymentStatus = machines.isBuyerProcessedPaymentStatus;
export const isBuyerResettablePaymentStatus = machines.isBuyerResettablePaymentStatus;
export const isRefundablePaymentStatus = machines.isRefundablePaymentStatus;
export const AI_WIZARD_STEP = machines.AI_WIZARD_STEP;
