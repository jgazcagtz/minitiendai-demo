(function initializeProductEvents(root) {
  'use strict';

  const ALLOWED_EVENTS = new Set(['affiliate_click', 'dns_instructions_viewed']);
  const ALLOWED_PARTNERS = new Set(['hostinger']);
  const ALLOWED_PLACEMENTS = new Set([
    'landing', 'blog_hub', 'blog_article', 'dashboard_sidebar',
    'dashboard_mobile_help', 'domain_center', 'kb_domain'
  ]);
  const ALLOWED_LOCALES = new Set(['es', 'en', 'pt']);

  function hasAnalyticsConsent() {
    try {
      return root.localStorage?.getItem('minitiendai_cookies_accepted') === 'true';
    } catch {
      return false;
    }
  }

  async function record(detail = {}) {
    if (!ALLOWED_EVENTS.has(detail.event)) return false;
    const isAffiliateClick = detail.event === 'affiliate_click';
    if (isAffiliateClick && !hasAnalyticsConsent()) return false;
    if (isAffiliateClick && (
      !ALLOWED_PARTNERS.has(detail.partner)
      || !ALLOWED_PLACEMENTS.has(detail.placement)
      || !ALLOWED_LOCALES.has(detail.locale)
    )) return false;
    const user = root.currentUser || root.firebase?.auth?.().currentUser;
    if (!user?.getIdToken) return false;
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/product-events', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          event: detail.event,
          storeId: detail.storeId || null,
          partner: detail.partner || null,
          placement: detail.placement || null,
          locale: detail.locale || null,
          consent: isAffiliateClick ? true : null
        }),
        keepalive: true
      });
      return response.ok;
    } catch (error) {
      console.warn('Could not record product event:', error.message);
      return false;
    }
  }

  root.addEventListener?.('minitiendai:product-event', event => {
    void record(event.detail);
  });

  root.MiniTiendaProductEvents = Object.freeze({ hasAnalyticsConsent, record });
})(window);
