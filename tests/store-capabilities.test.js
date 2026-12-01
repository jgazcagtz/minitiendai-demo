import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/store-capabilities.js', import.meta.url), 'utf8');

function loadResolver() {
  const context = vm.createContext({ URL, window: {} });
  vm.runInContext(source, context, { filename: 'js/store-capabilities.js' });
  return context.window.MiniTiendAIStoreCapabilities;
}

describe('shared store order capability resolver', () => {
  it('accepts only operational WhatsApp, PayPal and Mercado Pago channels', () => {
    const resolver = loadResolver();
    const contactOnly = {
      email: 'ventas@example.com',
      instagram: 'https://instagram.com/store',
      facebook: 'https://facebook.com/store',
      tiktok: 'https://tiktok.com/@store'
    };

    expect(resolver.resolve(contactOnly).hasOrderChannel).toBe(false);
    expect(resolver.resolve({ ...contactOnly, phone: '+52 55 1234 5678' }).hasOrderChannel).toBe(true);
    expect(resolver.resolve({ ...contactOnly, paypalMeLink: 'paypal.me/casa' }).hasOrderChannel).toBe(true);
    expect(resolver.resolve({ ...contactOnly, mercadoPagoLink: 'https://mpago.la/abc' }).hasOrderChannel).toBe(true);
  });

  it('resolves every combination of the three supported order channels', () => {
    const resolver = loadResolver();
    for (let mask = 0; mask < 8; mask += 1) {
      const store = {
        email: 'contact@example.com',
        phone: mask & 1 ? '+52 55 1234 5678' : '',
        paypalMeLink: mask & 2 ? 'https://paypal.me/casa' : '',
        mercadoPagoLink: mask & 4 ? 'https://mpago.la/abc' : ''
      };
      const result = resolver.resolve(store);
      const expected = [
        ...(mask & 1 ? ['whatsapp'] : []),
        ...(mask & 2 ? ['paypal'] : []),
        ...(mask & 4 ? ['mercadopago'] : [])
      ];
      expect(Array.from(result.available).sort()).toEqual(expected.sort());
      expect(result.hasOrderChannel).toBe(mask > 0);
    }
  });

  it('rejects malformed phones, insecure links and lookalike provider domains', () => {
    const resolver = loadResolver();
    const capabilities = resolver.resolve({
      phone: '12345',
      paypalMeLink: 'https://paypal.me.attacker.test/store',
      mercadoPagoLink: 'http://mercadopago.com/pay'
    });

    expect(capabilities.hasOrderChannel).toBe(false);
    expect(Array.from(capabilities.available)).toEqual([]);
  });

  it('normalizes historical field aliases and payment method aliases', () => {
    const resolver = loadResolver();
    const store = {
      whatsappNumber: '+1 (415) 555-2671',
      mercadopagoLink: 'mercadopago.com.mx/checkout'
    };

    expect(resolver.resolve(store).whatsapp.phone).toBe('14155552671');
    expect(resolver.resolveMethod(store, 'mercadolibre').id).toBe('mercadopago');
    expect(resolver.resolveMethod(store, 'whatsapp').available).toBe(true);
  });
});
