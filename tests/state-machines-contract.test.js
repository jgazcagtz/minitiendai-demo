import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// The canonical declarations (js/state-machines.js) attach to globalThis; the
// server twin re-exports them. Importing the twin proves both sides share one
// source file.
import * as serverMachines from '../api/lib/state-machines.js';

const machines = globalThis.MiniTiendAIStateMachines;
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const PINNED_ORDER_TABLE = {
  pending: ['processing', 'cancelled'],
  processing: ['completed', 'cancelled'],
  completed: [],
  delivered: [],
  cancelled: ['pending']
};

describe('canonical state-machine declarations', () => {
  it('declares the order fulfillment table once, shared by client and server', () => {
    expect(machines).toBeDefined();
    expect(machines.ORDER_STATUS).toEqual(['pending', 'processing', 'completed', 'delivered', 'cancelled']);
    expect(machines.ORDER_STATUS_TRANSITIONS).toEqual(PINNED_ORDER_TABLE);
    expect(serverMachines.ORDER_STATUS_TRANSITIONS).toEqual(PINNED_ORDER_TABLE);
    expect(machines.canTransitionOrderStatus('pending', 'cancelled')).toBe(true);
    expect(machines.canTransitionOrderStatus('delivered', 'pending')).toBe(false);
  });

  it('labels every order status in all three locales (delivered never falls back)', () => {
    for (const locale of ['es', 'en', 'pt']) {
      for (const status of machines.ORDER_STATUS) {
        expect(machines.orderStatusFallbackLabel(status, locale)).toBeTruthy();
      }
    }
    expect(machines.orderStatusFallbackLabel('delivered', 'es')).toBe('Entregado');
  });

  it('keeps the payment ledger sets coherent (no phantom `succeeded` state)', () => {
    expect(machines.REFUNDABLE_PAYMENT_STATUS).toEqual(['paid', 'partially_refunded']);
    // A refund or dispute in flight must not dead-end the buyer.
    for (const status of ['refund_pending', 'disputed']) {
      expect(machines.isBuyerResettablePaymentStatus(status)).toBe(true);
      expect(machines.isBuyerProcessedPaymentStatus(status)).toBe(true);
    }
    for (const status of machines.BUYER_PROCESSED_PAYMENT_STATUS) {
      expect(machines.isBuyerResettablePaymentStatus(status)).toBe(true);
    }
    expect(machines.PAYMENT_STATUS).not.toContain('succeeded');
  });

  it('derives the server order table from the shared module (no redeclared literal)', () => {
    const source = read('api/lib/order-inventory.js');
    expect(source).toContain("from './state-machines.js'");
    expect(source).not.toMatch(/pending:\s*\[\s*'processing'/);
  });
});

describe('readers derive from the declarations', () => {
  it('dashboard orders: labels, transitions and receipt derive (delivered included)', () => {
    const source = read('js/dashboard-orders.js');
    expect(source).toContain('MiniTiendAIStateMachines');
    expect(source).toContain("'orders-status-delivered'");
    const i18n = read('js/i18n.js');
    expect(i18n.match(/'orders-status-delivered'/g)).toHaveLength(3);
    expect(i18n.match(/'orders-delivered'/g)).toHaveLength(3);
  });

  it('order filter offers every real state', () => {
    expect(read('dashboard.html')).toContain('<option value="delivered" data-i18n="orders-delivered">');
  });

  it('CSV export and admin table label delivered (never "Pendiente")', () => {
    expect(read('js/orders.js')).toContain("orderStatusFallbackLabel(order.status, 'es')");
    const admin = read('js/admin-dashboard.js');
    expect(admin).toContain('orderStatusFallbackLabel');
    expect(admin).toContain("'Entregado'");
  });

  it('storefront payment recovery uses the canonical buyer sets', () => {
    expect(read('js/cart.js')).toContain('isBuyerResettablePaymentStatus');
    expect(read('js/store-tracking.js')).toContain('isBuyerResettablePaymentStatus');
    expect(read('js/store-payment-resume.js')).toContain('isBuyerResettablePaymentStatus');
    expect(read('js/cart-checkout.js')).toContain('isBuyerProcessedPaymentStatus');
  });

  it('payments panel derives the refundable set and keeps `unverified` meaning manual verification', () => {
    const source = read('js/dashboard-payments.js');
    expect(source).toContain('isRefundablePaymentStatus');
    expect(source).not.toContain("'paid', 'succeeded', 'partially_refunded'");
    expect(source).toContain("unverified: 'Verificación manual requerida'");
  });

  it('admin publish chip resolves through the canonical publication module', () => {
    const source = read('js/admin-dashboard.js');
    expect(source).toContain('StorePublication');
    expect(read('admin-dashboard.html')).toContain('js/store-publication.js');
  });

  it('every storefront/dashboard/admin page loads the declarations before readers', () => {
    expect(read('dashboard.html')).toContain('js/state-machines.js');
    expect(read('store.html')).toContain('js/state-machines.js');
    expect(read('admin-dashboard.html')).toContain('js/state-machines.js');
  });

  it('wizard answers stay within the declared 1..4 step domain', () => {
    expect(read('api/ai-wizard.js')).not.toMatch(/step:\s*5\b/);
    const wizardUi = read('js/ai-wizard-ui.js');
    expect(wizardUi).toContain('resetWizardStateAfterSave');
    expect(read('js/ai-assistant.js')).toContain('resetWizardStateAfterSave');
  });
});

describe('writer guards (P2)', () => {
  it('claims the paid-notification flag transactionally', () => {
    expect(read('api/lib/order-notifications.js')).toMatch(/db\.runTransaction/);
  });

  it('renames through a transactional endpoint (client guard + server truth)', () => {
    expect(read('api/stores/rename.js')).toContain('assertStoreNameAvailable');
    expect(read('api/stores/rename.js')).toContain('runTransaction');
    expect(read('js/dashboard.js')).toContain("'/api/stores/rename'");
  });

  it('restore clears admin-cleanup audit fields', () => {
    const source = read('api/stores/lifecycle.js');
    expect(source).toContain('archivedReason: null');
    expect(source).toContain('cleanupBatch: null');
  });

  it('QA firebreak has one implementation and the middleware uses it', () => {
    const middleware = read('api/lib/auth-middleware.js');
    expect(middleware).toContain('assertQaEmailAllowed(decoded)');
    expect(middleware).not.toMatch(/isReservedTestEmail\(decoded\.email\)\s*&&\s*isProductionBackend\(\)/);
  });
});

describe('generated docs stay in sync', () => {
  it('docs/state-machines.json mirrors the declarations', () => {
    const manifest = JSON.parse(read('docs/state-machines.json'));
    expect(manifest.machines.orderFulfillment.transitions).toEqual(PINNED_ORDER_TABLE);
    expect(manifest.machines.paymentLedger.buyerResettable).toEqual([...machines.BUYER_RESETTABLE_PAYMENT_STATUS]);
    expect(manifest.machines.storeLifecycle.states).toEqual(['active', 'archived', 'deleting']);
    expect(read('docs/state-machines.md')).toContain('orders-status-delivered');
    expect(read('docs/state-machines.md')).toContain('| delivered |');
  });
});
