import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AFFILIATE_LINK_REL,
  AFFILIATE_PARTNER_HOSTINGER,
  AFFILIATE_PLACEMENTS,
  HOSTINGER_AFFILIATE_COPY,
  HOSTINGER_AFFILIATE_URL,
  HOSTINGER_AFFILIATE_ENABLED,
  isHostingerAffiliateReady,
  getHostingerAffiliateCopy,
  renderHostingerAffiliateCard,
  trackHostingerAffiliateClick
} from '../js/affiliate-config.js';
import { renderLandingPage } from '../api/lib/seo-content.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');
const PERSONAL_REFERRAL_URL = 'https://www.hostinger.com/mx?REFERRALCODE=minitiendai';

describe('public Hostinger affiliate contract', () => {
  it('keeps one exact centralized destination and a closed placement registry', () => {
    expect(HOSTINGER_AFFILIATE_URL).toBe('');
    expect(HOSTINGER_AFFILIATE_ENABLED).toBe(false);
    expect(isHostingerAffiliateReady()).toBe(false);
    expect(AFFILIATE_LINK_REL).toBe('sponsored noopener noreferrer');
    expect(AFFILIATE_PARTNER_HOSTINGER).toBe('hostinger');
    expect(Object.values(AFFILIATE_PLACEMENTS)).toEqual([
      'landing',
      'blog_hub',
      'blog_article',
      'dashboard_sidebar',
      'dashboard_mobile_help',
      'domain_center',
      'kb_domain'
    ]);
    expect(() => renderHostingerAffiliateCard('es', { placement: 'unapproved_surface' })).toThrow(
      /Unsupported affiliate placement/
    );
  });

  it.each(['es', 'en', 'pt'])('does not publish an unapproved commercial card in %s', (locale) => {
    const html = renderLandingPage(read('index.html'), locale);
    expect(renderHostingerAffiliateCard(locale)).toBe('');
    expect(html).not.toContain(PERSONAL_REFERRAL_URL);
    expect(html).not.toContain('data-affiliate-partner="hostinger"');
    expect(html).not.toContain('data-affiliate-placement="landing"');
    expect(getHostingerAffiliateCopy(locale).disclosure.toLowerCase()).toMatch(/afiliad|affiliate/);
  });

  it('keeps complete localized disclosures without inheriting another locale', () => {
    expect(Object.keys(HOSTINGER_AFFILIATE_COPY)).toEqual(['es', 'en', 'pt']);
    expect(HOSTINGER_AFFILIATE_COPY.en.disclosure).not.toBe(HOSTINGER_AFFILIATE_COPY.es.disclosure);
    expect(HOSTINGER_AFFILIATE_COPY.pt.disclosure).not.toBe(HOSTINGER_AFFILIATE_COPY.es.disclosure);
  });

  it('records only allowlisted, consent-aware dimensions through the existing tracker', () => {
    const calls = [];
    globalThis.trackLandingEvent = (event, parameters) => {
      calls.push({ event, parameters });
      return true;
    };
    expect(trackHostingerAffiliateClick('landing', 'pt-BR')).toBe(true);
    expect(calls).toEqual([{
      event: 'affiliate_click',
      parameters: { partner: 'hostinger', placement: 'landing', locale: 'pt' }
    }]);
    expect(trackHostingerAffiliateClick('merchant_store', 'es')).toBe(false);
    expect(calls).toHaveLength(1);
    delete globalThis.trackLandingEvent;
  });

  it('places disclosure, not a promotional card, in the legal pages', () => {
    const terms = read('terms.html');
    const privacy = read('privacy.html');
    expect(terms).toContain('<h2 id="afiliados">6. Enlaces de afiliados</h2>');
    expect(terms).toContain('MiniTiendAI puede recibir una comisi&oacute;n');
    expect(privacy).toContain('<strong>Hostinger</strong>');
    expect(privacy).toContain('no acredita una compra ni una conversi&oacute;n');
    for (const html of [terms, privacy]) {
      expect(html).not.toContain(PERSONAL_REFERRAL_URL);
      expect(html).not.toContain('data-affiliate-card="hostinger"');
    }
  });

  it('renders one disclosed card in every localized blog hub and article template', () => {
    const build = read('scripts/build.mjs');
    expect(build).toContain('renderBlogAffiliateCard(locale, AFFILIATE_PLACEMENTS.BLOG_HUB');
    expect(build).toContain('renderBlogAffiliateCard(locale, AFFILIATE_PLACEMENTS.BLOG_ARTICLE');
    expect(build).toContain('<script src="/js/gtag-init.js"></script>');
    expect(build).toContain('<script type="module" src="/js/affiliate-config.js"></script>');
    expect(build).toContain('for (const locale of Object.keys(BLOG_LOCALES))');
    expect(build).toContain('for (const post of BLOG_POSTS)');
    expect(read('css/blog.css')).toContain('.blog-hostinger-affiliate-card');
  });

  it('keeps merchant, admin, offline, and legacy assistant HTML ad-free', () => {
    for (const path of ['store.html', 'admin-dashboard.html', 'offline.html', 'ai-assistant.html']) {
      const html = read(path);
      expect(html, path).not.toContain(PERSONAL_REFERRAL_URL);
      expect(html, path).not.toContain('data-affiliate-partner="hostinger"');
      expect(html, path).not.toContain('data-affiliate-card="hostinger"');
    }
  });

  it('keeps auth, checkout, order tracking, and notification code free of affiliate promotion hooks', () => {
    for (const path of [
      'js/auth.js', 'js/firebase-auth.js',
      'js/cart.js', 'js/cart-checkout.js', 'api/create-order.js', 'api/track-order.js',
      'api/notify.js', 'api/telegram-notify.js', 'js/toast.js', 'js/store.js'
    ]) {
      const source = read(path);
      expect(source, path).not.toContain(PERSONAL_REFERRAL_URL);
      expect(source, path).not.toContain('data-affiliate-card="hostinger"');
      expect(source, path).not.toContain('data-affiliate-partner="hostinger"');
    }
  });
});
