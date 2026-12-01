(function exposeSocialLinks(global) {
  const config = {
    instagram: { hosts: ['instagram.com'], base: 'https://instagram.com/' },
    facebook: { hosts: ['facebook.com'], base: 'https://facebook.com/' },
    tiktok: { hosts: ['tiktok.com'], base: 'https://tiktok.com/@' },
    twitter: { hosts: ['twitter.com', 'x.com'], base: 'https://x.com/' },
    youtube: { hosts: ['youtube.com'], base: 'https://youtube.com/' },
    linkedin: { hosts: ['linkedin.com'], base: 'https://linkedin.com/' }
  };

  function cleanSegment(value) {
    return String(value || '').replace(/^@/, '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 100);
  }

  function normalizeSocialProfile(platform, input) {
    const platformConfig = config[platform];
    const raw = typeof input === 'string' ? input.trim() : '';
    if (!platformConfig || !raw) return '';

    let path = raw;
    const looksLikeUrl = /^https?:\/\//i.test(raw) || /^(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}\//i.test(raw);
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) return '';

    if (looksLikeUrl) {
      try {
        const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
        if (!platformConfig.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))) return '';
        path = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '');
      } catch {
        return '';
      }
    }

    path = path.replace(/^\/+|\/+$/g, '');
    if (platform === 'youtube') {
      if (path.startsWith('@')) {
        const handle = cleanSegment(path.split('/')[0]);
        return handle ? `${platformConfig.base}@${handle}` : '';
      }
      const [prefix, value] = path.split('/');
      if (prefix === 'channel' || prefix === 'c') {
        const segment = cleanSegment(value);
        return segment ? `${platformConfig.base}${prefix}/${segment}` : '';
      }
      const handle = cleanSegment(prefix);
      return handle ? `${platformConfig.base}@${handle}` : '';
    }

    if (platform === 'linkedin') {
      const [prefix, value] = path.split('/');
      if (prefix === 'company' || prefix === 'in') {
        const segment = cleanSegment(value);
        return segment ? `${platformConfig.base}${prefix}/${segment}` : '';
      }
      const handle = cleanSegment(prefix);
      return handle ? `${platformConfig.base}company/${handle}` : '';
    }

    const handle = cleanSegment(path.split('/')[0]);
    return handle ? `${platformConfig.base}${handle}` : '';
  }

  global.MiniTiendAISocial = { normalizeSocialProfile };
})(window);
