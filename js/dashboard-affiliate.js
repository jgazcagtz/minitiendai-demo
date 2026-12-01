(function initializeDashboardAffiliate(root) {
  'use strict';

  const RETURN_INTENT_KEY = 'minitiendai-domain-return-intent';

  function config() {
    return root.MiniTiendAffiliate || null;
  }

  function locale() {
    const value = root.I18N?.currentLanguage || root.document?.documentElement?.lang || 'es';
    return config()?.normalizeAffiliateLocale?.(value) || 'es';
  }

  function isApproved() {
    if (root.__MINITIENDA_HOSTINGER_AFFILIATE_APPROVED__ === false) return false;
    const configured = root.document?.documentElement?.dataset?.hostingerAffiliateApproved === 'true';
    return configured && config()?.isHostingerAffiliateReady?.() === true;
  }

  function configure() {
    const affiliate = config();
    const approved = isApproved();
    const copy = approved ? affiliate.getHostingerAffiliateCopy(locale()) : null;

    root.document?.querySelectorAll?.('[data-dashboard-affiliate-card]').forEach(card => {
      card.hidden = !approved;
      if (!approved || !copy) return;
      card.querySelectorAll('[data-affiliate-copy]').forEach(element => {
        const key = element.dataset.affiliateCopy;
        if (copy[key]) element.textContent = copy[key];
      });
    });

    root.document?.querySelectorAll?.('[data-dashboard-affiliate-link]').forEach(link => {
      const placement = link.dataset.affiliatePlacement;
      const validPlacement = affiliate?.isApprovedAffiliatePlacement?.(placement) === true;
      if (!approved || !validPlacement) {
        link.removeAttribute('href');
        link.setAttribute('aria-disabled', 'true');
        link.setAttribute('tabindex', '-1');
        return;
      }
      link.href = affiliate.HOSTINGER_AFFILIATE_URL;
      link.target = '_blank';
      link.rel = affiliate.AFFILIATE_LINK_REL;
      link.removeAttribute('aria-disabled');
      link.removeAttribute('tabindex');
    });
  }

  function rememberReturnIntent(placement) {
    const storeId = root.currentStore?.id || null;
    if (!storeId) return;
    try {
      root.sessionStorage?.setItem(RETURN_INTENT_KEY, JSON.stringify({
        storeId,
        createdAt: new Date().toISOString(),
        source: 'hostinger_affiliate',
        placement
      }));
    } catch {
      // Storage can be unavailable; the external link remains usable.
    }
  }

  function handleClick(event) {
    const link = event.target?.closest?.('[data-dashboard-affiliate-link]');
    if (!link) return;
    const affiliate = config();
    const placement = link.dataset.affiliatePlacement;
    const isValid = isApproved()
      && affiliate?.isApprovedAffiliatePlacement?.(placement) === true
      && link.href === affiliate.HOSTINGER_AFFILIATE_URL;
    if (!isValid) {
      event.preventDefault();
      return;
    }

    rememberReturnIntent(placement);
    void root.MiniTiendaProductEvents?.record?.({
      event: 'affiliate_click',
      partner: affiliate.AFFILIATE_PARTNER_HOSTINGER,
      placement,
      locale: locale(),
      storeId: root.currentStore?.id || null
    });
  }

  root.addEventListener?.('minitiendai:affiliate-config-ready', configure);
  root.addEventListener?.('languageChanged', configure);
  root.document?.addEventListener?.('click', handleClick);
  if (root.document?.readyState === 'loading') {
    root.document.addEventListener('DOMContentLoaded', configure, { once: true });
  } else {
    configure();
  }

  root.MiniTiendaDashboardAffiliate = Object.freeze({ configure, isApproved, rememberReturnIntent });
})(window);
