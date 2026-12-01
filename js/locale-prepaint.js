(function () {
  document.documentElement.classList.add('js');
  const path = location.pathname.replace(/\/{2,}/g, '/');
  const isStaticLanding = path === '/' || path === '/index.html' ||
    path === '/en' || path === '/en/' || path === '/pt' || path === '/pt/';
  let locale;
  if (path === '/en' || path === '/en/') locale = 'en';
  else if (path === '/pt' || path === '/pt/') locale = 'pt';
  else if (path === '/' || path === '/index.html') locale = 'es';
  else {
    try {
      locale = localStorage.getItem('minitiendai_language');
    } catch (_) {
      /* blocked */
    }
    if (locale !== 'es' && locale !== 'en' && locale !== 'pt') {
      const browserLocale = (navigator.language || 'es').toLowerCase();
      locale = browserLocale.startsWith('pt') ? 'pt' : (browserLocale.startsWith('en') ? 'en' : 'es');
    }
  }
  document.documentElement.lang = locale === 'pt' ? 'pt-BR' : (locale === 'es' ? 'es-MX' : 'en');
  document.documentElement.dataset.locale = locale;
  if (isStaticLanding) {
    document.documentElement.classList.remove('locale-pending');
  } else {
    document.documentElement.classList.add('locale-pending');
    setTimeout(() => document.documentElement.classList.remove('locale-pending'), 1500);
  }
})();
