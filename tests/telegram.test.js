import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  formatNewOrderMessage,
  formatOrderStatusMessage,
  formatTestMessage,
  getTelegramChat
} from '../api/lib/telegram.js';

describe('formatNewOrderMessage', () => {
  const baseData = {
    orderNumber: 'PED-20260506-120000-001',
    customerName: 'Juan Pérez',
    customerPhone: '+52 55 1234 5678',
    items: [
      { name: 'Tacos', quantity: 3, price: 25 },
      { name: 'Refresco', quantity: 2, price: 15 }
    ],
    total: 105,
    storeName: 'Mi Tienda',
    paymentMethod: 'whatsapp',
    deliveryType: 'delivery',
    customerAddress: 'Av. Reforma 123',
    customerNotes: 'Sin cebolla'
  };

  it('includes order number', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('#PED-20260506-120000-001');
  });

  it('includes customer name', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('Juan Pérez');
  });

  it('includes store name', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('Mi Tienda');
  });

  it('includes item list with quantities and line totals', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('Tacos x3');
    expect(msg).toContain('$75.00');
    expect(msg).toContain('Refresco x2');
    expect(msg).toContain('$30.00');
  });

  it('includes total', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('$105.00 MXN');
  });

  it('shows delivery label for delivery type', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('A Domicilio');
  });

  it('shows pickup label for pickup type', () => {
    const msg = formatNewOrderMessage({ ...baseData, deliveryType: 'pickup' });
    expect(msg).toContain('Recoger en Local');
  });

  it('uses the customer order locale for English notifications', () => {
    const msg = formatNewOrderMessage({ ...baseData, locale: 'en' });
    expect(msg).toContain('NEW ORDER!');
    expect(msg).toContain('Home delivery');
    expect(msg).toContain('Products:');
    expect(msg).not.toContain('NUEVO PEDIDO');
  });

  it('includes address for delivery orders', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('Av. Reforma 123');
  });

  it('omits address for pickup orders', () => {
    const msg = formatNewOrderMessage({ ...baseData, deliveryType: 'pickup', customerAddress: '123 St' });
    expect(msg).not.toContain('Dirección');
  });

  it('includes customer notes', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('Sin cebolla');
  });

  it('omits notes section when empty', () => {
    const msg = formatNewOrderMessage({ ...baseData, customerNotes: '' });
    expect(msg).not.toContain('Notas:');
  });

  it('includes phone number', () => {
    const msg = formatNewOrderMessage(baseData);
    expect(msg).toContain('+52 55 1234 5678');
  });

  it('omits phone section when empty', () => {
    const msg = formatNewOrderMessage({ ...baseData, customerPhone: '' });
    expect(msg).not.toContain('Tel:');
  });

  it('escapes HTML in customer-provided fields', () => {
    const msg = formatNewOrderMessage({
      ...baseData,
      customerName: '<script>alert(1)</script>',
      storeName: 'Store & More'
    });
    expect(msg).toContain('&lt;script&gt;');
    expect(msg).not.toContain('<script>');
    expect(msg).toContain('Store &amp; More');
  });

  it('handles missing data with defaults', () => {
    const msg = formatNewOrderMessage({});
    expect(msg).toContain('N/A');
    expect(msg).toContain('Cliente');
    expect(msg).toContain('Tu Tienda');
    expect(msg).toContain('$0.00 MXN');
  });

  it('handles items with missing fields', () => {
    const msg = formatNewOrderMessage({
      items: [{ name: null, quantity: null, price: null }]
    });
    expect(msg).toContain('x0');
    expect(msg).toContain('$0.00');
  });
});

describe('formatOrderStatusMessage', () => {
  it('includes order number and customer name', () => {
    const msg = formatOrderStatusMessage({
      orderNumber: 'PED-001',
      customerName: 'Ana García',
      oldStatus: 'pending',
      newStatus: 'processing',
      storeName: 'Tienda X'
    });
    expect(msg).toContain('#PED-001');
    expect(msg).toContain('Ana García');
    expect(msg).toContain('Tienda X');
  });

  it('maps known statuses to labels', () => {
    const msg = formatOrderStatusMessage({
      oldStatus: 'pending',
      newStatus: 'completed'
    });
    expect(msg).toContain('Pendiente');
    expect(msg).toContain('Completado');
  });

  it('shows processing status', () => {
    const msg = formatOrderStatusMessage({
      oldStatus: 'pending',
      newStatus: 'processing'
    });
    expect(msg).toContain('En Proceso');
  });

  it('shows cancelled status', () => {
    const msg = formatOrderStatusMessage({
      oldStatus: 'processing',
      newStatus: 'cancelled'
    });
    expect(msg).toContain('Cancelado');
  });

  it('escapes unknown status values', () => {
    const msg = formatOrderStatusMessage({
      oldStatus: '<b>hack</b>',
      newStatus: 'custom_status'
    });
    expect(msg).toContain('&lt;b&gt;hack&lt;/b&gt;');
    expect(msg).not.toContain('<b>hack</b>');
  });

  it('handles defaults for missing data', () => {
    const msg = formatOrderStatusMessage({});
    expect(msg).toContain('N/A');
    expect(msg).toContain('Cliente');
    expect(msg).toContain('Tu Tienda');
  });
});

describe('formatTestMessage', () => {
  it('includes store name', () => {
    const msg = formatTestMessage({ storeName: 'Mi Negocio' });
    expect(msg).toContain('Mi Negocio');
  });

  it('escapes HTML in store name', () => {
    const msg = formatTestMessage({ storeName: 'A & B <Store>' });
    expect(msg).toContain('A &amp; B &lt;Store&gt;');
    expect(msg).not.toContain('<Store>');
  });

  it('uses default store name', () => {
    const msg = formatTestMessage({});
    expect(msg).toContain('Tu Tienda');
  });

  it('contains success confirmation text', () => {
    const msg = formatTestMessage({ storeName: 'Test' });
    expect(msg).toContain('prueba exitosa');
    expect(msg).toContain('MiniTiendAI');
  });
});

describe('getTelegramChat (audit A3 bind validation)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns ok for a chat the bot knows', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ ok: true, result: { id: 123456789 } })
    })));
    const result = await getTelegramChat({ botToken: 't', chatId: '123456789' });
    expect(result.ok).toBe(true);
    expect(result.chat.id).toBe(123456789);
  });

  it('returns the Telegram description for unknown chats', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ ok: false, description: 'Bad Request: chat not found' })
    })));
    const result = await getTelegramChat({ botToken: 't', chatId: '42' });
    expect(result.ok).toBe(false);
    expect(result.description).toContain('chat not found');
  });

  it('never throws on network errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('ECONNRESET');
    }));
    const result = await getTelegramChat({ botToken: 't', chatId: '123456789' });
    expect(result.ok).toBe(false);
    expect(result.description).toBe('ECONNRESET');
  });

  it('fails fast on missing inputs', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect((await getTelegramChat({ botToken: '', chatId: '1' })).ok).toBe(false);
    expect((await getTelegramChat({ botToken: 't', chatId: '' })).ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
