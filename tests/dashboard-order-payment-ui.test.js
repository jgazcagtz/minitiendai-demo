import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as espree from 'espree';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../js/dashboard-orders.js', import.meta.url), 'utf8');
const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'script', range: true });
const names = new Set(['orderPaymentText', 'orderPaymentMethodLabel', 'canFulfillOrder', 'renderOrderPaymentState', 'renderOrderContact', 'updateOrderStatus']);
const functions = ast.body.filter(node => node.type === 'FunctionDeclaration' && names.has(node.id.name)).map(node => source.slice(...node.range)).join('\n');

function harness(locale = 'en') {
  const elements = [];
  const context = vm.createContext({
    document: { documentElement: { lang: locale }, createElement(tag) {
      const node = { tag, attributes: {}, textContent: '', setAttribute(name, value) { this.attributes[name] = value; }, get outerHTML() { return 'serialized-safe-contact'; } };
      elements.push(node); return node;
    } },
    escapeHtml: value => String(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    orders: [], VALID_STATUS_TRANSITIONS: { pending: ['processing', 'cancelled'], processing: ['completed'] },
    showNotification: vi.fn(), performOwnerOrderMutation: vi.fn(), refreshOrderDependentViews: vi.fn()
  });
  vm.runInContext(functions, context);
  return { context, elements };
}

describe('merchant financial status and contact rendering', () => {
  it.each([
    ['es', 'Pendiente de confirmación', 'Reembolso parcial', 'Ver pago y reembolsos'],
    ['en', 'Awaiting confirmation', 'Partially refunded', 'View payment and refunds'],
    ['pt', 'Aguardando confirmação', 'Reembolso parcial', 'Ver pagamento e reembolsos']
  ])('keeps financial state separate from fulfillment in %s', (locale, pending, partial, manage) => {
    const { context } = harness(locale);
    const order = { status: 'completed', integratedPayment: true, paymentStatus: 'pending' };
    expect(context.renderOrderPaymentState(order, { action: true })).toContain(pending);
    expect(context.renderOrderPaymentState(order, { action: true })).toContain(manage);
    expect(context.renderOrderPaymentState({ ...order, paymentStatus: 'partially_refunded' })).toContain(partial);
  });

  it('requires provider confirmation for fulfillment and keeps manual checks explicit', async () => {
    const { context } = harness();
    for (const paymentStatus of ['pending', 'failed', 'expired', 'refund_pending', 'refunded', 'disputed']) {
      const order = { id: 'order-1', status: 'pending', integratedPayment: true, paymentStatus };
      expect(context.canFulfillOrder(order)).toBe(false);
      context.orders = [order];
      await context.updateOrderStatus('order-1', 'processing');
    }
    expect(context.performOwnerOrderMutation).not.toHaveBeenCalled();
    expect(context.canFulfillOrder({ integratedPayment: true, paymentStatus: 'partially_refunded' })).toBe(true);
    expect(context.canFulfillOrder({ integratedPayment: true, paymentStatus: 'paid', inventoryReviewRequired: true })).toBe(false);
    expect(context.renderOrderPaymentState({ paymentStatus: 'paid' })).toContain('Manual verification required');
  });

  it('routes integrated cancellation to payment management without submitting a fulfillment mutation', async () => {
    const { context } = harness();
    context.orders = [{ id: 'paid-order', status: 'pending', integratedPayment: true, paymentStatus: 'paid' }];
    await context.updateOrderStatus('paid-order', 'cancelled');
    expect(context.performOwnerOrderMutation).not.toHaveBeenCalled();
    expect(context.showNotification).toHaveBeenCalledWith('Manage cancellation and refunds from Payments.', 'warning');
  });

  it.each([
    ['email', 'buyer@example.com"><img src=x onerror="globalThis.audit=true">'],
    ['phone', '5512345678" onclick="globalThis.audit=true'],
    ['email', 'javascript:alert(1)']
  ])('renders historical unsafe %s as text, without an active link', (type, value) => {
    const { context, elements } = harness();
    context.renderOrderContact(value, type);
    expect(elements[0]).toMatchObject({ tag: 'span', textContent: value, attributes: {} });
  });

  it('creates validated contact destinations with DOM attributes', () => {
    const { context, elements } = harness();
    context.renderOrderContact('+52 (55) 1234-5678', 'phone');
    context.renderOrderContact('buyer+tag@example.com', 'email');
    expect(elements[0]).toMatchObject({ tag: 'a', attributes: { href: 'tel:+525512345678' } });
    expect(elements[1]).toMatchObject({ tag: 'a', attributes: { href: 'mailto:buyer%2Btag%40example.com' } });
  });
});
